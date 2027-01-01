import os from "node:os";
import { knownIdentities } from "../discovery";
import type { DeviceIdentity } from "../discovery/mdns";
import { type LocalSubnet, localSubnets } from "../discovery/subnet";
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

/** Adds the names and services that devices announce over Bonjour. */
export function applyIdentities(devices: ScanResult[], identities: Map<string, DeviceIdentity>): ScanResult[] {
  return devices.map((device) => {
    const identity = identities.get(String(device.metadata?.ip));
    if (!identity) return device;
    const services = identity.services.join(", ");
    return {
      ...device,
      name: identity.name || device.name,
      metadata: { ...device.metadata, ...(services ? { services } : {}) },
    };
  });
}

/** Lists this computer by its own name, whether or not the ARP table includes it. */
export function withThisComputer(
  devices: ScanResult[],
  interfaces: Pick<LocalSubnet, "name" | "address" | "mac">[],
  hostname: string,
  now: number,
): ScanResult[] {
  const name = hostname.replace(/\.local$/, "");
  const own = interfaces.map((nic): ScanResult => {
    // The ARP table has the address other devices see, which can differ from the one
    // the system reports when a private Wi-Fi address is in use
    const listed = devices.find((device) => device.metadata?.ip === nic.address);
    const mac = listed?.id ?? normalizeMac(nic.mac);
    return {
      protocol: "network",
      id: mac,
      mac,
      name,
      source: "local",
      metadata: { ...listed?.metadata, ip: nic.address, interface: nic.name, self: true },
      seenAt: now,
    };
  });
  const ownIds = new Set(own.map((device) => device.id));
  return [...own, ...devices.filter((device) => !ownIds.has(device.id))];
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
    const devices = withThisComputer(
      applyIdentities(parseArpOutput(output, now), knownIdentities()),
      localSubnets(),
      os.hostname(),
      now,
    );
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
