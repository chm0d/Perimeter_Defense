import { runCommand } from "../utils/command";
import type { ScanResult, ScannerState } from "../types";

function normalizeMac(value: string): string {
  return value
    .trim()
    .toUpperCase()
    .split(/[:\-]/)
    .map((octet) => octet.padStart(2, "0"))
    .join(":");
}

function isMulticast(mac: string): boolean {
  const firstOctet = parseInt(mac.split(":")[0], 16);
  return (firstOctet & 0x01) !== 0;
}

function isBroadcast(mac: string): boolean {
  return mac === "FF:FF:FF:FF:FF:FF";
}

function isZero(mac: string): boolean {
  return mac === "00:00:00:00:00:00";
}

export function parseArpOutput(output: string, now = Date.now()): ScanResult[] {
  const lines = output.split("\n").filter((l) => l.trim().length > 0);
  const results: ScanResult[] = [];

  for (const line of lines) {
    // macOS format: ? (IP) at MAC on IFACE ifscope [ethernet]
    const match = line.match(
      /\?\s+\(([^)]+)\)\s+at\s+([0-9a-fA-F:]+)\s+on\s+(\S+)/,
    );
    if (!match) continue;

    const [, ip, macRaw, iface] = match;

    const mac = normalizeMac(macRaw);
    if (isBroadcast(mac) || isZero(mac) || isMulticast(mac)) continue;

    results.push({
      protocol: "network",
      id: mac,
      mac,
      name: ip,
      source: "arp",
      metadata: { ip, interface: iface },
      seenAt: now,
    });
  }

  return results;
}

export async function scanNetwork(
  now = Date.now(),
): Promise<{ devices: ScanResult[]; state: ScannerState }> {
  try {
    const output = await runCommand("arp", ["-a"], 5000);
    const devices = parseArpOutput(output, now);
    return {
      devices,
      state: {
        protocol: "network",
        source: "arp",
        healthy: true,
        lastScanAt: now,
        lastCount: devices.length,
      },
    };
  } catch (error) {
    return {
      devices: [],
      state: {
        protocol: "network",
        source: "arp",
        healthy: false,
        lastScanAt: now,
        lastError: (error as Error).message,
        lastCount: 0,
      },
    };
  }
}
