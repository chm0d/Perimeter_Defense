import type { RouterClient, RouterNetwork, RouterNode } from "../types";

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
    };
  });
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
