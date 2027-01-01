import type { RouterClient, RouterNetwork, RouterNode, RouterPort, RouterRisk, RouterSetting, Transferred } from "../types";

// ASUS does not document these formats, so nothing here assumes a field is present.
type Fields = Record<string, unknown>;

const isObject = (value: unknown): value is Fields => typeof value === "object" && value !== null && !Array.isArray(value);
const text = (value: unknown): string => (typeof value === "string" || typeof value === "number" ? String(value).trim() : "");

/** Accepts decimal and 0x-prefixed numbers; blank means unknown. */
export function toNumber(value: unknown): number | undefined {
  const number = text(value) === "" ? NaN : Number(text(value));
  return Number.isFinite(number) ? number : undefined;
}

const CONNECTIONS: Record<string, string> = { "0": "Wired", "1": "2.4GHz", "2": "5GHz", "3": "5GHz (2nd radio)" };

const RADIOS: [field: string, label: string][] = [
  ["ap2g", "2.4GHz"],
  ["ap5g", "5GHz"],
  ["ap5g1", "5GHz (2nd radio)"],
  ["ap6g", "6GHz"],
  ["apdwb", "Mesh link"],
];

export function parseNodes(raw: unknown): RouterNode[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter(isObject).map((node) => {
    const mac = text(node.mac).toUpperCase();
    const model = text(node.ui_model_name) || text(node.model_name) || "Unknown model";
    const alias = text(node.alias);
    return {
      mac,
      // An unnamed unit has its own address as alias
      name: alias && alias.toUpperCase() !== mac ? alias : model,
      model,
      ip: text(node.ip),
      online: text(node.online) === "1",
      firmware: text(node.fwver),
      updateAvailable: text(node.newfwver) !== "",
      radios: RADIOS.map(([field, label]) => ({ label, bssid: text(node[field]).toUpperCase() })).filter((radio) => radio.bssid),
      uplinkRssi: [node.rssi6g, node.rssi5g, node.rssi2g].map(toNumber).find((rssi) => rssi),
    };
  });
}

/** Names of all devices the router remembers, including those that are offline. */
export function parseClientNames(raw: unknown): Map<string, string> {
  const clients = isObject(raw) ? Object.values(raw).filter(isObject) : [];
  return new Map(
    clients
      .filter((client) => text(client.mac))
      .map((client) => [text(client.mac).toUpperCase(), text(client.nickName) || text(client.name) || text(client.mac)]),
  );
}

/** Online clients only. The first mesh unit is the main router. */
export function parseClients(raw: unknown, nodes: RouterNode[]): RouterClient[] {
  if (!isObject(raw)) return [];
  return Object.values(raw)
    .filter(isObject)
    .filter((client) => text(client.isOnline) === "1" && text(client.mac))
    .map((client) => {
      const nodeMac = text(client.amesh_papMac).toUpperCase();
      return {
        mac: text(client.mac).toUpperCase(),
        name: text(client.nickName) || text(client.name) || text(client.mac),
        ip: text(client.ip),
        connection: CONNECTIONS[text(client.isWL)] ?? "Unknown",
        rssi: toNumber(client.rssi) || undefined,
        downMbps: toNumber(client.curTx),
        upMbps: toNumber(client.curRx),
        node: (nodeMac ? nodes.find((node) => node.mac === nodeMac) : nodes[0])?.name,
        guest: !["", "0"].includes(text(client.isGN)),
      };
    });
}

function securityName(mode: string): string {
  if (mode === "") return "Unknown";
  if (mode === "open") return "Open";
  if (mode === "owe") return "Encrypted open";
  if (/sae|suite-b|wpa3/.test(mode)) return /psk2/.test(mode) ? "WPA2/WPA3" : "WPA3";
  return /2/.test(mode) ? "WPA2" : "WPA";
}

const BANDS = ["2.4GHz", "5GHz", "5GHz (2nd radio)"];

/** The settings to ask for. Wi-Fi passwords are stored next to these and are never requested. */
export const NETWORK_SETTINGS = BANDS.flatMap((_band, unit) => [
  `wl${unit}_ssid`,
  `wl${unit}_auth_mode_x`,
  ...[1, 2, 3].flatMap((guest) => ["ssid", "auth_mode_x", "bss_enabled"].map((field) => `wl${unit}.${guest}_${field}`)),
]);

export function parseNetworks(raw: unknown): RouterNetwork[] {
  if (!isObject(raw)) return [];
  const read = (prefix: string, band: string, guest: boolean): RouterNetwork[] => {
    const ssid = text(raw[`${prefix}_ssid`]);
    if (!ssid || (guest && text(raw[`${prefix}_bss_enabled`]) !== "1")) return [];
    return [{ ssid, band, security: securityName(text(raw[`${prefix}_auth_mode_x`])), guest }];
  };
  return [
    ...BANDS.flatMap((band, unit) => read(`wl${unit}`, band, false)),
    ...BANDS.flatMap((band, unit) => [1, 2, 3].flatMap((guest) => read(`wl${unit}.${guest}`, band, true))),
  ];
}

/** Average load between two readings of the cumulative counters of every core. */
export function cpuPercent(before: unknown, after: unknown): number | undefined {
  if (!isObject(before) || !isObject(after)) return undefined;
  let used = 0;
  let total = 0;
  for (let core = 1; `cpu${core}_total` in after; core++) {
    const change = (field: string) => (toNumber(after[`cpu${core}_${field}`]) ?? 0) - (toNumber(before[`cpu${core}_${field}`]) ?? 0);
    used += change("usage");
    total += change("total");
  }
  return total > 0 && used >= 0 ? Math.round((used / total) * 100) : undefined;
}

/** Bits per second between two byte counters, or undefined if the counter restarted. */
export function trafficRate(before: number | undefined, after: number | undefined, elapsedMs: number): number | undefined {
  if (before === undefined || after === undefined || after < before || elapsedMs <= 0) return undefined;
  return Math.round(((after - before) * 8 * 1000) / elapsedMs);
}

/** The uptime answer is not valid JSON, so it is read as text. */
export function parseUptime(answer: string): number | undefined {
  return toNumber(/\((\d+) secs since boot/.exec(answer)?.[1]);
}

/** The usage answers are scripts that assign a JSON list. */
function parseStatistics(answer: string): unknown[][] | undefined {
  try {
    const rows: unknown = JSON.parse(/array_statistics = (\[.*\]);/s.exec(answer)?.[1] ?? "");
    return Array.isArray(rows) ? rows.filter(Array.isArray) : undefined;
  } catch {
    return undefined;
  }
}

/** Total of [uploaded, downloaded] bytes per hour. */
export function parseHourly(answer: string): Transferred | undefined {
  return parseStatistics(answer)?.reduce<Transferred>(
    (sum, [up, down]) => ({ upBytes: sum.upBytes + (toNumber(up) ?? 0), downBytes: sum.downBytes + (toNumber(down) ?? 0) }),
    { upBytes: 0, downBytes: 0 },
  );
}

export function parseApps(answer: string): ({ name: string } & Transferred)[] {
  return (parseStatistics(answer) ?? [])
    .map(([name, up, down]) => ({ name: text(name), upBytes: toNumber(up) ?? 0, downBytes: toNumber(down) ?? 0 }))
    .filter((app) => app.name && app.upBytes + app.downBytes > 0)
    .sort((a, b) => b.upBytes + b.downBytes - a.upBytes - a.downBytes);
}

const PORT_SPEEDS: Record<string, number> = { M: 100, G: 1000, Q: 2500, F: 5000, T: 10000 };

export function parsePorts(raw: unknown): RouterPort[] {
  if (!isObject(raw) || !isObject(raw.portSpeed)) return [];
  return Object.entries(raw.portSpeed).map(([port, code]) => {
    const name = port === "WAN 0" ? "WAN" : port;
    if (code === "X") return { name, connected: false };
    const mbps = PORT_SPEEDS[text(code)];
    return mbps ? { name, connected: true, mbps } : { name };
  });
}

export function parseTemperature(answer: string): number | undefined {
  const celsius = toNumber(/curr_cpuTemp = "([\d.]+)"/.exec(answer)?.[1]);
  return celsius === undefined ? undefined : Math.round(celsius);
}

const DAY_MS = 86_400_000;
const FREQUENT_PER_DAY = 10;
const WIFI_EVENT = /(\w{3} [ \d]\d \d\d:\d\d:\d\d) wlceventd: .*?: (\w+) ((?:[0-9A-F]{2}:){5}[0-9A-F]{2})/gi;

/** Devices that joined the Wi-Fi many times in the last 24 hours. Moving between radios is logged differently. */
export function parseReconnects(log: string, now: number): { mac: string; count: number; lastAt: string }[] | undefined {
  const events = [...log.matchAll(WIFI_EVENT)];
  if (events.length === 0) return undefined;
  const year = new Date(now).getFullYear();
  const joins = new Map<string, { count: number; lastAt: string }>();
  for (const [, time = "", event, address = ""] of events) {
    if (event !== "Assoc") continue;
    // The log is in local time and leaves out the year
    const inYear = (y: number) => Date.parse(`${time.slice(0, 6)} ${y}${time.slice(6)}`);
    const at = inYear(year) > now + DAY_MS ? inYear(year - 1) : inYear(year);
    if (!(now - at <= DAY_MS)) continue;
    const mac = address.toUpperCase();
    joins.set(mac, { count: (joins.get(mac)?.count ?? 0) + 1, lastAt: time.slice(0, 12) });
  }
  return [...joins]
    .map(([mac, seen]) => ({ mac, ...seen }))
    .filter((device) => device.count >= FREQUENT_PER_DAY)
    .sort((a, b) => b.count - a.count);
}

type Reading = { value: string; risks?: RouterRisk[] } | undefined;

/** A setting that is either on (1) or off (0), one of which is a risk. */
function toggle(raw: unknown, riskyWhen: "0" | "1", risk: RouterRisk): Reading {
  const state = text(raw);
  if (state !== "0" && state !== "1") return undefined;
  return { value: state === "1" ? "On" : "Off", risks: state === riskyWhen ? [risk] : [] };
}

function readPortForwards(raw: Fields): Reading {
  if (text(raw.vts_enable_x) === "0") return { value: "Off" };
  if (text(raw.vts_enable_x) !== "1" || raw.vts_rulelist === undefined) return undefined;
  const rules = text(raw.vts_rulelist)
    .replace(/&#60;?/g, "<")
    .replace(/&#62;?/g, ">")
    .split("<")
    .filter(Boolean)
    .map((rule) => {
      const [name, port, ip, localPort, protocol] = rule.split(">");
      const target = localPort ? `${ip}:${localPort}` : ip;
      return {
        id: `port-forward ${port} ${target} ${protocol}`,
        severity: "medium" as const,
        title: `Port ${port} is open to the internet`,
        detail: `Your router forwards it to ${target} (${protocol}${name ? `, named "${name}"` : ""}). Anyone online can reach that device on this port. Remove the rule if you did not add it.`,
      };
    });
  return { value: `${rules.length} ${rules.length === 1 ? "rule" : "rules"}`, risks: rules };
}

function readDmz(raw: Fields): Reading {
  if (raw.dmz_ip === undefined) return undefined;
  const ip = text(raw.dmz_ip);
  if (!ip) return { value: "Off" };
  return {
    value: ip,
    risks: [{ id: `dmz ${ip}`, severity: "high", title: `${ip} is fully exposed to the internet`, detail: "It is set as the DMZ device, so the router's firewall does not protect it." }],
  };
}

function readSsh(raw: Fields): Reading {
  const mode = text(raw.sshd_enable);
  if (mode === "0") return { value: "Off" };
  if (mode === "2") return { value: "Local network only" };
  if (mode !== "1") return undefined;
  return {
    value: "Open to the internet",
    risks: [{ id: "ssh", severity: "high", title: "Your router accepts SSH sign-ins from the internet", detail: "Limit SSH to the local network, or turn it off if you do not use it." }],
  };
}

function readOpenVpn(raw: Fields): Reading {
  const enabled = text(raw.VPNServer_enable);
  const state = text(raw.vpn_server1_state);
  if (enabled === "0") return { value: "Off" };
  if (enabled !== "1" || !state) return undefined;
  return state === "2" ? { value: "On", risks: [vpnRisk("openvpn", "OpenVPN")] } : { value: "Not running" };
}

function vpnRisk(id: string, name: string): RouterRisk {
  return { id: `vpn-${id}`, severity: "notice", title: `The router's ${name} server is on`, detail: "It lets people with a profile or password into your network from the internet. Turn it off if you did not set it up." };
}

const SETTINGS: { id: string; label: string; read: (raw: Fields) => Reading }[] = [
  {
    id: "firewall", label: "Firewall",
    read: (raw) => toggle(raw.fw_enable_x, "0", { id: "firewall", severity: "high", title: "Your router's firewall is off", detail: "Turn it on in the router under Firewall." }),
  },
  {
    id: "remote-admin", label: "Remote administration",
    read: (raw) => toggle(raw.misc_http_x, "1", { id: "remote-admin", severity: "high", title: "Your router's admin page is open to the internet", detail: "Turn off web access from WAN in the router under Administration > System, unless you rely on it." }),
  },
  { id: "port-forward", label: "Port forwarding", read: readPortForwards },
  { id: "dmz", label: "Fully exposed device (DMZ)", read: readDmz },
  {
    id: "upnp", label: "Automatic port opening (UPnP)",
    read: (raw) => toggle(raw.wan0_upnp_enable, "1", { id: "upnp", severity: "notice", title: "Devices can open ports to the internet by themselves", detail: "UPnP is on. Games and consoles often use it, but so can malware." }),
  },
  {
    id: "wps", label: "WPS",
    read: (raw) => toggle(raw.wps_enable, "1", { id: "wps", severity: "notice", title: "WPS is on", detail: "It lets devices join your Wi-Fi without the password, and can be attacked. Turn it off when you are not using it." }),
  },
  { id: "ssh", label: "SSH", read: readSsh },
  {
    id: "telnet", label: "Telnet",
    read: (raw) => toggle(raw.telnetd_enable, "1", { id: "telnet", severity: "medium", title: "Telnet is on", detail: "It sends the router password unencrypted over your network. Turn it off if you do not use it." }),
  },
  { id: "openvpn", label: "OpenVPN server", read: readOpenVpn },
  { id: "wireguard", label: "WireGuard server", read: (raw) => toggle(raw.wgs_enable, "1", vpnRisk("wireguard", "WireGuard")) },
  { id: "ipsec", label: "IPSec VPN server", read: (raw) => toggle(raw.ipsec_server_enable, "1", vpnRisk("ipsec", "IPSec VPN")) },
  {
    id: "pptp", label: "PPTP VPN server",
    read: (raw) => toggle(raw.pptpd_enable, "1", { id: "vpn-pptp", severity: "medium", title: "The router's PPTP VPN server is on", detail: "PPTP encryption is broken. Use WireGuard or OpenVPN instead, or turn it off." }),
  },
];

export const SECURITY_SETTINGS = [
  "fw_enable_x", "misc_http_x", "vts_enable_x", "vts_rulelist", "dmz_ip", "wan0_upnp_enable", "wps_enable", "sshd_enable",
  "telnetd_enable", "VPNServer_enable", "vpn_server1_state", "wgs_enable", "ipsec_server_enable", "pptpd_enable",
];

export function parseSettings(raw: unknown): RouterSetting[] {
  const fields = isObject(raw) ? raw : {};
  return SETTINGS.map(({ id, label, read }) => {
    const reading = read(fields);
    return { id, label, value: reading?.value ?? "Unknown", known: reading !== undefined, risks: reading?.risks ?? [] };
  });
}
