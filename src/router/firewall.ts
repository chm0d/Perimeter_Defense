import type { FirewallConnection, FirewallPort, FirewallProtection, FirewallThreat } from "../types";

// Like the rest of the router's answers these formats are undocumented, so anything
// unrecognised is reported as unknown instead of as "nothing happened".

/** Devices by hardware address and by IP address. The router itself has a name only. */
export type KnownDevices = Map<string, { mac: string; name: string }>;
export type ThreatType = "mals" | "vp" | "cc";
type ThreatEvent = Omit<FirewallThreat, "count">;

export const FIREWALL_SETTINGS = [
  "fw_enable_x", "fw_log_x", "fw_dos_x", "misc_ping_x", "ipv6_service", "ipv6_fw_enable",
  "wrs_protect_enable", "wrs_mals_enable", "wrs_vp_enable", "wrs_cc_enable", "wrs_mals_t", "wrs_vp_t", "wrs_cc_t",
];

/** The router's own names for its site categories. */
const CATEGORIES: Record<string, string> = {
  "2": "Illegal content", "39": "Proxy avoidance", "73": "Malicious software", "74": "Spyware", "75": "Phishing", "76": "Spam",
  "77": "Adware", "78": "Malware accomplice", "79": "Disease vector", "80": "Cookies", "81": "Dialers", "82": "Hacking",
  "83": "Joke program", "84": "Password cracking", "85": "Remote access", "86": "Made for ads", "91": "Malware control server",
  "92": "Malicious domain", "94": "Scam", "95": "Ransomware",
};

export const identify = (address: string, known: KnownDevices): { mac?: string; device: string } => {
  const device = known.get(address.toUpperCase());
  if (!device) return { device: address };
  return device.mac ? { mac: device.mac, device: device.name } : { device: device.name };
};

/** Events of one kind: sites (mals), infected devices calling out (cc) or intrusions (vp). */
export function parseThreats(answer: string, type: ThreatType, known: KnownDevices): ThreatEvent[] | undefined {
  let rows: unknown;
  try {
    rows = JSON.parse(/data = '(\[.*\])';/s.exec(answer)?.[1] ?? "");
  } catch {
    return undefined;
  }
  if (!Array.isArray(rows)) return undefined;
  return rows.filter(Array.isArray).map((row) => {
    const [at = "", kind = "", source = "", target = "", threat = ""] = row.map(String);
    if (type === "vp") {
      // The target is the device under attack, or a server that an infected device attacked
      return { at, kind: threat || "Intrusion", ...identify(source, known), target: identify(target, known).device };
    }
    const fallback = type === "cc" ? "Malware control server" : "Malicious site";
    const mac = /^([0-9a-f]{2}:){5}[0-9a-f]{2}$/i.test(source) ? { mac: source.toUpperCase() } : {};
    return { at, kind: CATEGORIES[kind] ?? fallback, ...mac, ...identify(source, known), target };
  });
}

function groupBy<T, R extends { count: number }>(items: T[], keyOf: (item: T) => unknown[], start: (item: T) => R): Map<string, R> {
  const groups = new Map<string, R>();
  for (const item of items) {
    const key = JSON.stringify(keyOf(item));
    const group = groups.get(key) ?? start(item);
    group.count++;
    groups.set(key, group);
  }
  return groups;
}

/** One row for the same device and target, with the time of the latest event. */
export function groupThreats(events: ThreatEvent[]): FirewallThreat[] {
  const latestFirst = [...events].sort((a, b) => b.at.localeCompare(a.at));
  return [...groupBy(latestFirst, (e) => [e.kind, e.mac ?? e.device, e.target], (e) => ({ ...e, count: 0 })).values()];
}

/** The lines of the text box that the router's log pages put their table in. */
function tableLines(html: string, heading: string): string[] | undefined {
  const lines = (/<textarea[^>]*>([\s\S]*?)<\/textarea>/.exec(html)?.[1] ?? "").split("\n").map((line) => line.replace(/\r$/, ""));
  const start = lines.findIndex((line) => line.startsWith(heading));
  return start < 0 ? undefined : lines.slice(start).filter((line) => line.trim());
}

const OPEN = new Set(["ESTABLISHED", "ASSURED", ""]);
const UNANSWERED = new Set(["SYN_SENT", "SYN_RECV", "UNREPLIED"]);

/** What passes through the router now. Connections that are closing are left out. */
export function parseConnections(html: string, known: KnownDevices): FirewallConnection[] | undefined {
  const lines = tableLines(html, "Proto");
  if (!lines) return undefined;
  const rows = lines.slice(1).flatMap((line) => {
    const [protocol = "", source = "", destination = "", state = ""] = line.trim().split(/\s+/);
    if (!destination || !(OPEN.has(state) || UNANSWERED.has(state))) return [];
    const split = (address: string): [string, string?] => {
      const end = /^(tcp|udp)/i.test(protocol) ? address.lastIndexOf(":") : -1;
      return end < 0 ? [address] : [address.slice(0, end), address.slice(end + 1)];
    };
    const [target, port] = split(destination);
    return [{
      ...identify(split(source)[0], known),
      target,
      ...(Number(port) ? { port: Number(port) } : {}),
      protocol: protocol.toUpperCase(),
      answered: OPEN.has(state),
    }];
  });
  const groups = groupBy(rows, (r) => [r.device, r.target, r.port, r.protocol, r.answered], (r) => ({ ...r, count: 0 }));
  return [...groups.values()].sort((a, b) => b.count - a.count);
}

/** Redirects the router makes for its own features. They open nothing to the internet. */
const INTERNAL = new Set(["DNSFILTER", "PCREDIRECT"]);

/** Ports that lead from the internet to a device, including those opened through UPnP. */
export function parseOpenPorts(html: string, known: KnownDevices): FirewallPort[] | undefined {
  const lines = tableLines(html, "Source");
  const header = lines?.[0];
  if (!lines || !header) return undefined;
  // Cells can be empty, so they are found by the position of their heading
  const headings = ["Proto", "Port range", "Open by", "Redirect to", "Client name", "Local port"];
  const starts = headings.map((heading) => header.indexOf(heading));
  if (starts.includes(-1)) return undefined;
  return lines.slice(1).flatMap((line) => {
    const [protocol = "", port = "", openedBy = "", target = "", , localPort = ""] = starts.map((at, i) => line.slice(at, starts[i + 1]).trim());
    if (!target || INTERNAL.has(openedBy)) return [];
    return [{ port: port || "All", protocol, openedBy, ...identify(target, known), localPort }];
  });
}

export function parseProtections(raw: unknown): FirewallProtection[] {
  const fields = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
  const read = (name: string, on = "On", off = "Off") => (fields[name] === "1" ? on : fields[name] === "0" ? off : "Unknown");
  const aiProtection = (name: string) => (fields.wrs_protect_enable === "0" ? "Off" : read(name));
  const log = fields.fw_log_x;
  return [
    { id: "firewall", label: "Firewall", value: read("fw_enable_x") },
    { id: "sites", label: "Malicious site blocking", value: aiProtection("wrs_mals_enable") },
    { id: "intrusions", label: "Intrusion prevention", value: aiProtection("wrs_vp_enable") },
    { id: "infected", label: "Infected device blocking", value: aiProtection("wrs_cc_enable") },
    { id: "dos", label: "Flood (DoS) protection", value: read("fw_dos_x") },
    { id: "ping", label: "Ping from the internet", value: read("misc_ping_x", "Answered", "Ignored") },
    { id: "ipv6", label: "IPv6 firewall", value: fields.ipv6_service === "disabled" ? "IPv6 not in use" : read("ipv6_fw_enable") },
    { id: "log", label: "Log of individual packets", value: typeof log !== "string" || !log ? "Unknown" : log === "none" ? "Off" : "On" },
  ];
}
