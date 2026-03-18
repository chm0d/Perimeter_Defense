import fs from "node:fs";
import path from "node:path";
import { commandExists, runCommand } from "../utils/command";
import type { ScanResult, ScannerState } from "../types";

const AIRPORT_PATH =
  "/System/Library/PrivateFrameworks/Apple80211.framework/Versions/Current/Resources/airport";

const SCRIPTS_DIR = path.resolve(__dirname, "../../scripts");
const COREWLAN_SCANNER_PATH = path.join(SCRIPTS_DIR, "wifi-scan");
const COREWLAN_SWIFT_SRC = path.join(SCRIPTS_DIR, "wifi-scan.swift");

async function ensureCoreWlanBinary(): Promise<boolean> {
  if (fs.existsSync(COREWLAN_SCANNER_PATH)) return true;
  if (!fs.existsSync(COREWLAN_SWIFT_SRC)) return false;
  try {
    await runCommand("swiftc", ["-O", "-framework", "CoreWLAN", "-framework", "CoreLocation", COREWLAN_SWIFT_SRC, "-o", COREWLAN_SCANNER_PATH], 60000);
    return true;
  } catch {
    return false;
  }
}

function normalizeMac(value: string): string {
  return value.trim().toUpperCase().replace(/-/g, ":");
}

function bandFromChannel(channel: string): string | undefined {
  const first = Number(channel.split(",")[0]);
  if (!Number.isFinite(first)) {
    return undefined;
  }
  if (first >= 1 && first <= 14) {
    return "2.4GHz";
  }
  if (first >= 32 && first <= 177) {
    return "5GHz";
  }
  if (first >= 178) {
    return "6GHz";
  }
  return undefined;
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
      band: bandFromChannel(channel),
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
    const [ssid, bssid, channel, freqRaw, signalRaw, security] = row.split("|");
    if (!bssid) {
      continue;
    }

    const normalized = normalizeMac(bssid);
    const signal = Number(signalRaw);
    const rssi = Number.isFinite(signal) ? Math.round(signal / 2 - 100) : undefined;
    const freq = Number(freqRaw);

    records.push({
      protocol: "wifi",
      id: normalized,
      mac: normalized,
      name: ssid?.trim() || "<hidden>",
      rssi,
      channel: channel?.trim(),
      frequencyMhz: Number.isFinite(freq) ? freq : undefined,
      band: bandFromChannel(channel ?? ""),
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

  const records: ScanResult[] = [];
  for (const entry of parsed) {
    if (!entry || typeof entry !== "object") continue;
    const e = entry as Record<string, unknown>;
    const ssid = typeof e.ssid === "string" ? e.ssid : "";
    const bssid = typeof e.bssid === "string" && e.bssid.length > 0 ? e.bssid : undefined;
    const rssi = typeof e.rssi === "number" ? e.rssi : undefined;
    const channel = typeof e.channel === "number" ? String(e.channel) : undefined;
    const band = typeof e.band === "string" ? e.band : channel ? bandFromChannel(channel) : undefined;
    const security = typeof e.security === "string" ? e.security : undefined;

    // Use bssid if available, otherwise build composite id from ssid+channel+band
    const id = bssid
      ? normalizeMac(bssid)
      : `${ssid || "<hidden>"}::ch${channel || "?"}::${band || "?"}`;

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
    const hasCoreWlan = await ensureCoreWlanBinary();
    if (hasCoreWlan) try {
      const output = await runCommand(COREWLAN_SCANNER_PATH, [], 15000);
      const devices = parseCoreWlanJson(output, now);
      return {
        devices,
        state: {
          protocol: "wifi",
          source: "corewlan",
          healthy: true,
          lastScanAt: now,
          lastCount: devices.length,
        },
      };
    } catch {
      // Fall through to airport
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
    } catch (error) {
      return {
        devices: [],
        state: {
          protocol: "wifi",
          source: "airport",
          healthy: false,
          lastScanAt: now,
          lastError: (error as Error).message,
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
          "--separator",
          "|",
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
