import type { RouterDetails, RouterFirewall, RouterPackets, RouterStatus } from "../types";
import { type Endpoint, request } from "./connection";
import {
  FIREWALL_SETTINGS, type KnownDevices, type ThreatType, groupThreats, parseConnections, parseOpenPorts, parseProtections, parseThreats,
} from "./firewall";
import { parsePackets } from "./packets";
import {
  NETWORK_SETTINGS, SECURITY_SETTINGS, cpuPercent, parseApps, parseClientNames, parseClients, parseHourly, parseNetworks,
  parseNodes, parsePorts, parseReconnects, parseSettings, parseTemperature, parseUptime, toNumber, trafficRate,
} from "./parse";

export type RouterAccount = Endpoint & { username: string };

export class NotConfiguredError extends Error {}
class SignInRejectedError extends Error {}
class SessionEndedError extends Error {
  constructor(readonly token: string) {
    super("The router ended the session.");
  }
}

type Counters = { at: number; cpu: unknown; received?: number; sent?: number };

// The router only offers its data interface to clients that identify as the ASUS app
const USER_AGENT = "asusrouter-Android-DUTUtil-1.0.0.245";
const SIGN_OUT_AFTER_IDLE_MS = 60_000;
/** Collecting details takes dozens of requests. */
const DETAILS_CACHE_MS = 5 * 60_000;
/** Live, but it takes several requests. */
const FIREWALL_CACHE_MS = 10_000;
const MAX_USAGE_DEVICES = 100;
const SYSTEM_LOG = 'nvram_dump("syslog.log","syslog.sh")';

const SIGN_IN_ERRORS: Record<string, string> = {
  "3": "The router rejected the username or password.",
  "7": "The router has temporarily locked sign-ins after too many wrong passwords.",
  "9": "Someone else is signed in to the router.",
  "10": "The router asks for a captcha. Sign in once on its web page first.",
};

/**
 * Reads statistics from an ASUS router. It signs in on demand and out again when nobody is
 * looking, because some firmware allows a single administrator session.
 */
export class RouterMonitor {
  private token?: { value: string; account: RouterAccount };
  private rejected?: { account: RouterAccount; error: Error };
  private previous?: Counters;
  private cached?: { at: number; status: RouterStatus };
  private pending?: Promise<RouterStatus>;
  private cachedDetails?: RouterDetails;
  private pendingDetails?: Promise<RouterDetails>;
  private cachedFirewall?: RouterFirewall;
  private pendingFirewall?: Promise<RouterFirewall>;
  private cachedPackets?: RouterPackets;
  private pendingPackets?: Promise<RouterPackets>;
  private signingIn?: { account: RouterAccount; token: Promise<string> };
  private idleTimer?: NodeJS.Timeout;

  constructor(
    private readonly options: {
      /** Returns the same object until the settings change. */
      account: () => RouterAccount | undefined;
      password: (account: RouterAccount) => Promise<string>;
      cacheMs: number;
    },
  ) {}

  /** The latest status. Simultaneous callers share one round of requests. */
  async status(): Promise<RouterStatus> {
    const account = this.use();
    if (this.cached && Date.now() - this.cached.at < this.options.cacheMs) return this.cached.status;
    this.pending ??= this.refresh(account).finally(() => (this.pending = undefined));
    return this.pending;
  }

  /** Slower figures: usage, connection health and security settings. */
  async details(): Promise<RouterDetails> {
    const account = this.use();
    if (this.cachedDetails && Date.now() - this.cachedDetails.generatedAt < DETAILS_CACHE_MS) return this.cachedDetails;
    this.pendingDetails ??= this.inSession(() => this.readDetails(account))
      .then((details) => (this.cachedDetails = details))
      .finally(() => (this.pendingDetails = undefined));
    return this.pendingDetails;
  }

  /** What the firewall allows now and has blocked. */
  async firewall(): Promise<RouterFirewall> {
    const account = this.use();
    if (this.cachedFirewall && Date.now() - this.cachedFirewall.generatedAt < FIREWALL_CACHE_MS) return this.cachedFirewall;
    this.pendingFirewall ??= this.inSession(() => this.readFirewall(account))
      .then((firewall) => (this.cachedFirewall = firewall))
      .finally(() => (this.pendingFirewall = undefined));
    return this.pendingFirewall;
  }

  /** The log of individual packets, if the router keeps one. */
  async packets(): Promise<RouterPackets> {
    const account = this.use();
    if (this.cachedPackets && Date.now() - this.cachedPackets.generatedAt < FIREWALL_CACHE_MS) return this.cachedPackets;
    this.pendingPackets ??= this.inSession(() => this.readPackets(account))
      .then((packets) => (this.cachedPackets = packets))
      .finally(() => (this.pendingPackets = undefined));
    return this.pendingPackets;
  }

  /** What one device used in the last 24 hours, by app. Empty if the router does not collect this. */
  async deviceApps(mac: string): Promise<RouterDetails["usage"]["apps"]> {
    if (!/^([0-9a-f]{2}:){5}[0-9a-f]{2}$/i.test(mac)) throw new Error("That is not a hardware address.");
    const { usage } = await this.details();
    if (!usage.enabled) return [];
    const account = this.use();
    return parseApps(await this.inSession(() => this.getUsage(account, mac.toUpperCase(), "detail", Date.now())));
  }

  /** Returns the account, and keeps the session open a little longer. */
  private use(): RouterAccount {
    clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => void this.signOut(), SIGN_OUT_AFTER_IDLE_MS).unref();
    const account = this.options.account();
    if (!account) throw new NotConfiguredError("No router is set up.");
    return account;
  }

  async signOut(): Promise<void> {
    clearTimeout(this.idleTimer);
    const token = this.token;
    this.token = undefined;
    this.cached = undefined;
    this.cachedDetails = undefined;
    this.cachedFirewall = undefined;
    this.cachedPackets = undefined;
    this.previous = undefined;
    if (!token) return;
    await request(token.account, { method: "GET", path: "/Logout.asp", headers: this.headers(token.value) }).catch(() => {});
  }

  private async refresh(account: RouterAccount): Promise<RouterStatus> {
    const status = await this.inSession(() => this.read(account));
    this.cached = { at: Date.now(), status };
    return status;
  }

  private async inSession<T>(read: () => Promise<T>): Promise<T> {
    try {
      return await read();
    } catch (error) {
      if (!(error instanceof SessionEndedError)) throw error;
      // Expired, or someone else signed in
      if (this.token?.value === error.token) this.token = undefined;
      return read();
    }
  }

  private signIn(account: RouterAccount): Promise<string> {
    if (this.token?.account === account) return Promise.resolve(this.token.value);
    // Status and details start together, and a second sign-in would end the first
    if (this.signingIn?.account !== account) {
      const attempt = { account, token: this.requestToken(account) };
      this.signingIn = attempt;
      const done = () => {
        if (this.signingIn === attempt) this.signingIn = undefined;
      };
      attempt.token.then(done, done);
    }
    return this.signingIn.token;
  }

  private async requestToken(account: RouterAccount): Promise<string> {
    // Repeating a wrong password would lock the user out of their own router
    if (this.rejected?.account === account) throw this.rejected.error;

    const credentials = Buffer.from(`${account.username}:${await this.options.password(account)}`).toString("base64");
    const answer = await request(account, {
      method: "POST",
      path: "/login.cgi",
      headers: this.headers(),
      body: new URLSearchParams({ login_authorization: credentials }).toString(),
    });
    const result = parseJson(answer);
    const value = result?.asus_token;
    if (typeof value !== "string" || !value) {
      const code = String(result?.error_status ?? "");
      const error = new SignInRejectedError(
        `${SIGN_IN_ERRORS[code] ?? `The router did not accept the sign-in${code ? ` (code ${code})` : ""}.`} Run ./perimeter-defense router-login to try again.`,
      );
      this.rejected = { account, error };
      throw error;
    }
    this.token = { value, account };
    return value;
  }

  private headers(token?: string): Record<string, string> {
    return {
      "User-Agent": USER_AGENT,
      "Content-Type": "application/x-www-form-urlencoded",
      ...(token ? { Cookie: `asus_token=${token}` } : {}),
    };
  }

  /** Asks the router's read-only data interface. */
  private async ask(account: RouterAccount, hooks: string[]): Promise<string> {
    const token = await this.signIn(account);
    const answer = await request(account, {
      method: "POST",
      path: "/appGet.cgi",
      headers: this.headers(token),
      // Must be escaped: the router drops everything after a bare ";"
      body: new URLSearchParams({ hook: hooks.join(";") }).toString(),
    });
    return this.checkSession(answer, token);
  }

  private async getPage(account: RouterAccount, path: string): Promise<string> {
    const token = await this.signIn(account);
    return this.checkSession(await request(account, { method: "GET", path, headers: this.headers(token) }), token);
  }

  private checkSession(answer: string, token: string): string {
    if (parseJson(answer)?.error_status !== undefined || answer.includes("Main_Login.asp")) throw new SessionEndedError(token);
    return answer;
  }

  private async readDetails(account: RouterAccount): Promise<RouterDetails> {
    const now = Date.now();
    const raw = parseJson(await this.ask(account, [...SECURITY_SETTINGS, "bwdpi_db_enable"].map((name) => `nvram_get(${name})`)));
    const settings = parseSettings(raw);
    const ports = parsePorts(parseJson(await this.ask(account, ["get_wan_lan_status()"]))?.get_wan_lan_status);
    const temperatureC = parseTemperature(await this.getPage(account, "/ajax_coretmp.asp"));
    const names = parseClientNames(parseJson(await this.ask(account, ["get_clientlist()"]))?.get_clientlist);
    const reconnects = parseReconnects(await this.ask(account, [SYSTEM_LOG]), now);
    const analyzer = raw?.bwdpi_db_enable;
    const usage = analyzer === "1"
      ? await this.readUsage(account, names, now)
      : { enabled: analyzer === undefined ? undefined : false, devices: [], apps: [] };

    const missing: [string, boolean][] = [
      ["security settings", settings.every((setting) => !setting.known)],
      ["port speeds", ports.length === 0],
      ["temperature", temperatureC === undefined],
      ["reconnections", reconnects === undefined],
      ["usage", usage.enabled === undefined || (usage.enabled && !usage.total)],
    ];
    return {
      generatedAt: Date.now(),
      temperatureC,
      ports,
      settings,
      reconnecting: (reconnects ?? []).map((device) => ({ ...device, name: names.get(device.mac) ?? device.mac })),
      usage,
      unavailable: missing.filter(([, isMissing]) => isMissing).map(([label]) => label),
    };
  }

  private async readKnownDevices(account: RouterAccount): Promise<KnownDevices> {
    const clientData = parseJson(await this.ask(account, ["get_clientlist()"]))?.get_clientlist;
    const known: KnownDevices = new Map();
    for (const [mac, name] of parseClientNames(clientData)) known.set(mac, { mac, name });
    for (const { ip, mac, name } of parseClients(clientData, [])) if (ip) known.set(ip, { mac, name });
    return known;
  }

  private async readPackets(account: RouterAccount): Promise<RouterPackets> {
    const raw = parseJson(await this.ask(account, ["nvram_get(fw_log_x)", "nvram_get(wan0_ipaddr)"]));
    const known = await this.readKnownDevices(account);
    for (const address of [raw?.wan0_ipaddr, account.host]) {
      if (typeof address === "string" && address) known.set(address, { mac: "", name: "Your router" });
    }
    const packets = parsePackets(await this.ask(account, [SYSTEM_LOG]), known);
    const logging = raw?.fw_log_x;
    return {
      generatedAt: Date.now(),
      logging: typeof logging === "string" && logging ? logging : undefined,
      ...(packets ?? { dropped: 0, allowed: 0, attempts: 0, sources: [], ports: [], latest: [] }),
      unavailable: packets ? [] : ["packet log"],
    };
  }

  private async readFirewall(account: RouterAccount): Promise<RouterFirewall> {
    const raw = parseJson(await this.ask(account, FIREWALL_SETTINGS.map((name) => `nvram_get(${name})`)));
    const known = await this.readKnownDevices(account);

    const readThreats = async (type: ThreatType) =>
      parseThreats(await this.getPage(account, `/getIPSDetailEvent.asp?type=${type}&event=all`), type, known);
    const threats = [await readThreats("mals"), await readThreats("cc"), await readThreats("vp")];
    const connections = parseConnections(await this.getPage(account, "/Main_ConnStatus_Content.asp"), known);
    const openPorts = parseOpenPorts(await this.getPage(account, "/Main_IPTStatus_Content.asp"), known);

    const protections = parseProtections(raw);
    const since = [raw?.wrs_mals_t, raw?.wrs_cc_t, raw?.wrs_vp_t].map(toNumber).filter((seconds) => seconds !== undefined && seconds > 0) as number[];
    const missing: [string, boolean][] = [
      ["protection settings", protections.every((protection) => protection.value === "Unknown")],
      ["blocked threats", threats.includes(undefined)],
      ["connections", connections === undefined],
      ["open ports", openPorts === undefined],
    ];
    return {
      generatedAt: Date.now(),
      protections,
      threats: threats.every((list) => list === undefined) ? undefined : groupThreats(threats.flatMap((list) => list ?? [])),
      threatsSince: since.length > 0 ? Math.min(...since) * 1000 : undefined,
      connections,
      openPorts,
      unavailable: missing.filter(([, isMissing]) => isMissing).map(([label]) => label),
    };
  }

  /** The 24 hours before `now`, per hour or per app, for one device or "all". */
  private getUsage(account: RouterAccount, client: string, mode: "hour" | "detail", now: number): Promise<string> {
    return this.getPage(account, `/getWanTraffic.asp?client=${encodeURIComponent(client)}&mode=${mode}&dura=24&date=${Math.floor(now / 1000)}`);
  }

  private async readUsage(account: RouterAccount, names: Map<string, string>, now: number): Promise<RouterDetails["usage"]> {
    const ask = (client: string, mode: "hour" | "detail") => this.getUsage(account, client, mode, now);
    const total = parseHourly(await ask("all", "hour"));
    const apps = parseApps(await ask("all", "detail"));
    const devices: RouterDetails["usage"]["devices"] = [];
    for (const [mac, name] of [...names].slice(0, MAX_USAGE_DEVICES)) {
      const used = parseHourly(await ask(mac, "hour"));
      if (used) devices.push({ mac, name, ...used });
    }
    return { enabled: true, total, devices, apps };
  }

  private async read(account: RouterAccount): Promise<RouterStatus> {
    const unavailable: string[] = [];
    // One at a time: the router's web server is small
    const section = async <T>(label: string, hooks: string[], parse: (answer: string) => T | undefined): Promise<T | undefined> => {
      const value = parse(await this.ask(account, hooks));
      if (value === undefined) unavailable.push(label);
      return value;
    };

    const system = await section(
      "system",
      ["productid", "firmver", "buildno", "wan0_state_t", ...NETWORK_SETTINGS].map((name) => `nvram_get(${name})`),
      parseJson,
    );
    const load = await section("load and traffic", ["cpu_usage(appobj)", "memory_usage(appobj)", "netdev(appobj)"], parseJson);
    const readAt = Date.now();
    const uptimeSeconds = await section("uptime", ["uptime()"], parseUptime);
    const nodeData = await section("mesh units", ["get_cfg_clientlist()"], (answer) => parseJson(answer)?.get_cfg_clientlist);
    const clientData = await section("clients", ["get_clientlist()"], (answer) => parseJson(answer)?.get_clientlist);

    const traffic = (load?.netdev ?? {}) as Record<string, unknown>;
    const memory = (load?.memory_usage ?? {}) as Record<string, unknown>;
    const counters: Counters = {
      at: readAt,
      cpu: load?.cpu_usage,
      received: toNumber(traffic.INTERNET_rx),
      sent: toNumber(traffic.INTERNET_tx),
    };
    const before = this.previous;
    this.previous = counters;
    const elapsed = before ? counters.at - before.at : 0;
    const memoryTotal = toNumber(memory.mem_total);
    const memoryUsed = toNumber(memory.mem_used);
    const nodes = parseNodes(nodeData);
    const networks = parseNetworks(system);
    const missing: [string, boolean][] = [
      ["Wi-Fi networks", networks.length === 0],
      ["internet status", system?.wan0_state_t === undefined],
      ["memory", memoryTotal === undefined],
      ["traffic", counters.received === undefined],
    ];
    unavailable.unshift(...missing.filter(([, isMissing]) => isMissing).map(([label]) => label));

    return {
      generatedAt: readAt,
      // The product id is an internal name, so prefer the one on the box
      model: nodes[0]?.model ?? String(system?.productid ?? "ASUS router"),
      firmware: [system?.firmver, system?.buildno].filter(Boolean).join("."),
      uptimeSeconds,
      cpuPercent: cpuPercent(before?.cpu, counters.cpu),
      memoryPercent: memoryTotal && memoryUsed !== undefined ? Math.round((memoryUsed / memoryTotal) * 100) : undefined,
      internet: {
        connected: system?.wan0_state_t === undefined ? undefined : String(system.wan0_state_t) === "2",
        receivedBytes: counters.received,
        sentBytes: counters.sent,
        downBps: trafficRate(before?.received, counters.received, elapsed),
        upBps: trafficRate(before?.sent, counters.sent, elapsed),
      },
      networks,
      nodes,
      clients: parseClients(clientData, nodes),
      unavailable,
    };
  }
}

function parseJson(answer: string): Record<string, unknown> | undefined {
  try {
    const value: unknown = JSON.parse(answer);
    return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
}
