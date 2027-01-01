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

/** Locally administered: usually a randomized privacy address, so it has no real vendor. */
function isPrivate(mac: string): boolean {
  return (parseInt(mac.split(":")[0], 16) & 0x02) !== 0;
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
    // macOS: HOST (IP) at MAC on IFACE ifscope [ethernet]
    // Linux: HOST (IP) at MAC [ether] on IFACE
    // HOST is "?" when the address has no hostname.
    const match = line.match(
      /^(\S+)\s+\(([^)]+)\)\s+at\s+([0-9a-fA-F:]+)\s+(?:\[\w+\]\s+)?on\s+(\S+)/,
    );
    if (!match) continue;

    const [, host, ip, macRaw, iface] = match;

    const mac = normalizeMac(macRaw);
    if (isBroadcast(mac) || isZero(mac) || isMulticast(mac)) continue;

    results.push({
      protocol: "network",
      id: mac,
      mac,
      name: host === "?" ? ip : host,
      source: "arp",
      metadata: { ip, interface: iface, ...(isPrivate(mac) ? { privateMac: true } : {}) },
      seenAt: now,
    });
  }

  return results;
}

/**
 * macOS returns an empty table, without an error, to some programs. Seen with
 * Homebrew's ad-hoc signed Node, while the officially signed build (nodejs.org, nvm) works. A connected Mac otherwise lists at least its own address.
 */
export function arpPermissionWarning(output: string, platform: string = process.platform): string | undefined {
  return platform === "darwin" && output.trim() === ""
    ? "the ARP table came back empty. macOS can hide it from Homebrew's Node; try Node from nodejs.org or nvm. Also check that your terminal is allowed in System Settings > Privacy & Security > Local Network."
    : undefined;
}

export async function scanNetwork(
  now = Date.now(),
): Promise<{ devices: ScanResult[]; state: ScannerState }> {
  try {
    // -a resolves hostnames, which can hang on slow DNS; -an skips that.
    const output = await runCommand("arp", ["-a"], 5000).catch(() => runCommand("arp", ["-an"], 5000));
    const devices = parseArpOutput(output, now);
    return {
      devices,
      state: {
        protocol: "network",
        source: "arp",
        healthy: true,
        lastError: arpPermissionWarning(output),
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
