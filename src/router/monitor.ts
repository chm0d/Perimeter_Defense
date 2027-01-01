import type { RouterStatus } from "../types";
import { type Endpoint, request } from "./connection";
import { NETWORK_SETTINGS, cpuPercent, parseClients, parseNetworks, parseNodes, parseUptime, toNumber, trafficRate } from "./parse";

export type RouterAccount = Endpoint & { username: string };

export class NotConfiguredError extends Error {}
class SignInRejectedError extends Error {}
class SessionEndedError extends Error {}

type Counters = { at: number; cpu: unknown; received?: number; sent?: number };

// The router only offers its data interface to clients that identify as the ASUS app
const USER_AGENT = "asusrouter-Android-DUTUtil-1.0.0.245";
const SIGN_OUT_AFTER_IDLE_MS = 60_000;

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
    clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => void this.signOut(), SIGN_OUT_AFTER_IDLE_MS).unref();
    const account = this.options.account();
    if (!account) throw new NotConfiguredError("No router is set up.");
    if (this.cached && Date.now() - this.cached.at < this.options.cacheMs) return this.cached.status;
    this.pending ??= this.refresh(account).finally(() => (this.pending = undefined));
    return this.pending;
  }

  async signOut(): Promise<void> {
    clearTimeout(this.idleTimer);
    const token = this.token;
    this.token = undefined;
    this.cached = undefined;
    this.previous = undefined;
    if (!token) return;
    await request(token.account, { method: "GET", path: "/Logout.asp", headers: this.headers(token.value) }).catch(() => {});
  }

  private async refresh(account: RouterAccount): Promise<RouterStatus> {
    let status: RouterStatus;
    try {
      status = await this.read(account);
    } catch (error) {
      if (!(error instanceof SessionEndedError)) throw error;
      // Expired, or someone else signed in
      this.token = undefined;
      status = await this.read(account);
    }
    this.cached = { at: Date.now(), status };
    return status;
  }

  private async signIn(account: RouterAccount): Promise<string> {
    if (this.token?.account === account) return this.token.value;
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
        `${SIGN_IN_ERRORS[code] ?? `The router did not accept the sign-in${code ? ` (code ${code})` : ""}.`} Run ./radioscope router-login to try again.`,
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
    if (parseJson(answer)?.error_status !== undefined || answer.includes("Main_Login.asp")) {
      throw new SessionEndedError("The router ended the session.");
    }
    return answer;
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
