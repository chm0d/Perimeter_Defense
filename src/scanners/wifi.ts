import path from "node:path";
import { commandExists, runCommand } from "../utils/command";
import { runMacApp } from "../utils/macApp";
import type { ScanResult, ScannerState } from "../types";

const AIRPORT_PATH =
  "/System/Library/PrivateFrameworks/Apple80211.framework/Versions/Current/Resources/airport";

const SCRIPTS_DIR = path.resolve(__dirname, "../../scripts");
const WIFI_APP_PATH = path.join(SCRIPTS_DIR, "RadioScope Wi-Fi.app");
const BUILD_WIFI_APP = path.join(SCRIPTS_DIR, "build-wifi-app.sh");

function normalizeMac(value: string): string {
  return value.trim().toUpperCase().replace(/-/g, ":");
}

/**
 * Uses the frequency when known, because channel numbers repeat across bands.
 * From the channel alone, 1-14 and 149-177 could also be 6GHz; they resolve to the
 * older, far more common band.
 */
export function resolveBand(channel: string | undefined, frequencyMhz?: number): string | undefined {
  if (frequencyMhz) {
    if (frequencyMhz < 2500) return "2.4GHz";
    return frequencyMhz < 5925 ? "5GHz" : "6GHz";
  }
  const number = parseInt(channel ?? "", 10);
  if (!(number >= 1)) return undefined;
  if (number <= 14) return "2.4GHz";
  const is5GHz = (number >= 32 && number <= 144 && number % 4 === 0) || (number >= 149 && number <= 177);
  return is5GHz ? "5GHz" : "6GHz";
}

/** Without Location access macOS still lists networks, but blanks every name and address. */
export function wifiPermissionWarning(devices: ScanResult[]): string | undefined {
  const allHidden = devices.length > 0 && devices.every((d) => d.id.startsWith("<hidden>"));
  return allHidden
    ? "macOS is hiding network names and addresses. Run \"./perimeter-defense restart\" and allow the Location request, or turn on \"RadioScope Wi-Fi\" in System Settings > Privacy & Security > Location Services."
    : undefined;
}

/** Splits nmcli terse output, where ":" separates fields and "\\" escapes. */
function splitTerse(row: string): string[] {
  return (row.match(/(?:\\.|[^:\\])*(?::|$)/g) ?? [])
    .map((field) => field.replace(/:$/, "").replace(/\\(.)/g, "$1"));
}

export function parseAirportOutput(output: string, now = Date.now()): ScanResult[] {
  const lines = output
    .split("\n")
    .map((line) => line.trimEnd())
    .filter((line) => line.length > 0);

  const records: ScanResult[] = [];
  const dataLines = lines.filter((line) => !line.startsWith("SSID "));

  for (const line of dataLines) {
    const match = line.match(
      /^(.*?)\s+([0-9a-fA-F:]{17})\s+(-?\d+)\s+([0-9,\+\-]+)\s+[YN]\s+[A-Z]{2}\s+(.+)$/,
    );

    if (!match) {
      continue;
    }

    const [, ssidRaw, bssid, rssiRaw, channelRaw, securityRaw] = match;
    const name = ssidRaw.trim() || "<hidden>";
    const channel = channelRaw.trim();
    records.push({
      protocol: "wifi",
      id: normalizeMac(bssid),
      mac: normalizeMac(bssid),
      name,
      rssi: Number(rssiRaw),
      channel,
      band: resolveBand(channel),
      security: securityRaw.trim(),
      source: "airport",
      seenAt: now,
    });
  }

  return records;
}

export function parseNmcliOutput(output: string, now = Date.now()): ScanResult[] {
  const rows = output
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);

  const records: ScanResult[] = [];
  for (const row of rows) {
    const [ssid, bssid, channel, freqRaw, signalRaw, security] = splitTerse(row);
    if (!bssid) {
      continue;
    }

    const normalized = normalizeMac(bssid);
    const signal = Number(signalRaw);
    const rssi = Number.isFinite(signal) ? Math.round(signal / 2 - 100) : undefined;
    const freq = parseInt(freqRaw ?? "", 10); // "5745 MHz"

    records.push({
      protocol: "wifi",
      id: normalized,
      mac: normalized,
      name: ssid?.trim() || "<hidden>",
      rssi,
      channel: channel?.trim(),
      frequencyMhz: Number.isFinite(freq) ? freq : undefined,
      band: resolveBand(channel, freq),
      security: security?.trim() || "open",
      source: "nmcli",
      seenAt: now,
    });
  }

  return records;
}

export function parseCoreWlanJson(output: string, now = Date.now()): ScanResult[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(output);
  } catch {
    return [];
  }

  if (!Array.isArray(parsed)) {
    return [];
  }

  // Strongest first, so the numbering of networks without a BSSID ignores scan order.
  const strength = (entry: unknown) => Number((entry as { rssi?: unknown } | null)?.rssi ?? -999);
  const entries = [...parsed].sort((a, b) => strength(b) - strength(a));
  const unidentified = new Map<string, number>();

  const records: ScanResult[] = [];
  for (const entry of entries) {
    if (!entry || typeof entry !== "object") continue;
    const e = entry as Record<string, unknown>;
    const ssid = typeof e.ssid === "string" ? e.ssid : "";
    const bssid = typeof e.bssid === "string" && e.bssid.length > 0 ? e.bssid : undefined;
    const rssi = typeof e.rssi === "number" ? e.rssi : undefined;
    const channel = typeof e.channel === "number" ? String(e.channel) : undefined;
    const band = typeof e.band === "string" && e.band !== "unknown" ? e.band : resolveBand(channel);
    const security = typeof e.security === "string" ? e.security : undefined;

    // Without a BSSID, number the networks that share an ssid+channel+band.
    let id: string;
    if (bssid) {
      id = normalizeMac(bssid);
    } else {
      const base = `${ssid || "<hidden>"}::ch${channel || "?"}::${band || "?"}`;
      const index = (unidentified.get(base) ?? 0) + 1;
      unidentified.set(base, index);
      id = index === 1 ? base : `${base}::${index}`;
    }

    records.push({
      protocol: "wifi",
      id,
      mac: bssid ? normalizeMac(bssid) : undefined,
      name: ssid || `Network (ch${channel || "?"} ${band || ""})`.trim(),
      rssi,
      channel,
      band,
      security,
      source: "corewlan",
      seenAt: now,
    });
  }

  return records;
}

export async function scanWifi(now = Date.now()): Promise<{ devices: ScanResult[]; state: ScannerState }> {
  if (process.platform === "darwin") {
    // Try CoreWLAN Swift scanner first (works on modern macOS where airport is removed)
    let coreWlanError: string;
    try {
      await runCommand("bash", [BUILD_WIFI_APP], 60_000); // does nothing when up to date
      const output = await runMacApp(WIFI_APP_PATH, 20_000);
      const devices = parseCoreWlanJson(output, now);
      return {
        devices,
        state: {
          protocol: "wifi",
          source: "corewlan",
          healthy: true,
          lastError: wifiPermissionWarning(devices),
          lastScanAt: now,
          lastCount: devices.length,
        },
      };
    } catch (error) {
      // Fall through to airport, which only exists on older macOS versions
      coreWlanError = (error as Error).message;
    }

    try {
      const output = await runCommand(AIRPORT_PATH, ["-s"], 12000);
      const devices = parseAirportOutput(output, now);
      return {
        devices,
        state: {
          protocol: "wifi",
          source: "airport",
          healthy: true,
          lastScanAt: now,
          lastCount: devices.length,
        },
      };
    } catch {
      return {
        devices: [],
        state: {
          protocol: "wifi",
          source: "corewlan",
          healthy: false,
          lastScanAt: now,
          lastError: coreWlanError,
          lastCount: 0,
        },
      };
    }
  }

  if (await commandExists("nmcli")) {
    try {
      const output = await runCommand(
        "nmcli",
        [
          "-t",
          "-f",
          "SSID,BSSID,CHAN,FREQ,SIGNAL,SECURITY",
          "device",
          "wifi",
          "list",
          "--rescan",
          "yes",
        ],
        12000,
      );
      const devices = parseNmcliOutput(output, now);
      return {
        devices,
        state: {
          protocol: "wifi",
          source: "nmcli",
          healthy: true,
          lastScanAt: now,
          lastCount: devices.length,
        },
      };
    } catch (error) {
      return {
        devices: [],
        state: {
          protocol: "wifi",
          source: "nmcli",
          healthy: false,
          lastScanAt: now,
          lastError: (error as Error).message,
          lastCount: 0,
        },
      };
    }
  }

  return {
    devices: [],
    state: {
      protocol: "wifi",
      source: "unsupported",
      healthy: false,
      lastScanAt: now,
      lastError: "No supported Wi-Fi scanner found",
      lastCount: 0,
    },
  };
}
