import path from "node:path";
import { vendorFromCompanyId } from "../utils/bleVendor";
import { commandExists, runCommand } from "../utils/command";
import { ensureSwiftBinary } from "../utils/swift";
import type { ScanResult, ScannerState } from "../types";

const SCRIPTS_DIR = path.resolve(__dirname, "../../scripts");
const BLE_SCANNER_PATH = path.join(SCRIPTS_DIR, "ble-scan");
const BLE_SWIFT_SRC = path.join(SCRIPTS_DIR, "ble-scan.swift");

function normalizeAddress(value: string): string {
  return value.trim().toUpperCase().replace(/-/g, ":");
}

function parseNumberish(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === "string") {
    const found = value.match(/-?\d+/);
    if (found) {
      return Number(found[0]);
    }
  }
  return undefined;
}

export function parseBlueutilJson(output: string, now = Date.now()): ScanResult[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(output);
  } catch {
    return [];
  }

  if (!Array.isArray(parsed)) {
    return [];
  }

  const items: ScanResult[] = [];
  for (const entry of parsed) {
    if (!entry || typeof entry !== "object") {
      continue;
    }

    const candidate = entry as Record<string, unknown>;
    const address = candidate.address ?? candidate.mac ?? candidate.id;
    if (typeof address !== "string") {
      continue;
    }

    const id = normalizeAddress(address);
    const name =
      typeof candidate.name === "string" && candidate.name.trim().length > 0
        ? candidate.name
        : "Unknown BLE Device";

    items.push({
      protocol: "bluetooth",
      id,
      mac: id,
      name,
      rssi: parseNumberish(candidate.rssi),
      vendor: typeof candidate.vendor === "string" ? candidate.vendor : undefined,
      deviceType: typeof candidate.type === "string" ? candidate.type : undefined,
      connectable:
        typeof candidate.connectable === "boolean"
          ? candidate.connectable
          : typeof candidate.connectable === "number"
            ? Boolean(candidate.connectable)
            : undefined,
      source: "blueutil",
      seenAt: now,
    });
  }

  return items;
}

function collectProfilerDevices(node: unknown, out: Record<string, unknown>[]): void {
  if (!node || typeof node !== "object") {
    return;
  }
  if (Array.isArray(node)) {
    for (const child of node) {
      collectProfilerDevices(child, out);
    }
    return;
  }

  // Paired devices that are not connected may be nowhere nearby
  const { device_not_connected: _ignored, ...obj } = node as Record<string, unknown>;

  // system_profiler nests BT devices as { "DeviceName": { device_address: ... } }
  // Detect this pattern and inject device_title from the key
  for (const [key, value] of Object.entries(obj)) {
    if (value && typeof value === "object" && !Array.isArray(value)) {
      const inner = value as Record<string, unknown>;
      if (typeof inner.device_address === "string") {
        if (typeof inner.device_title !== "string") {
          inner.device_title = key;
        }
        out.push(inner);
        continue;
      }
    }
  }

  // Also handle flat objects with device_address directly
  if (
    typeof obj.device_address === "string" ||
    typeof obj.address === "string"
  ) {
    // Only add if not already added via parent key pattern
    if (!out.includes(obj)) {
      out.push(obj);
    }
  }

  for (const value of Object.values(obj)) {
    if (value && typeof value === "object") {
      collectProfilerDevices(value, out);
    }
  }
}

export function parseSystemProfilerJson(output: string, now = Date.now()): ScanResult[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(output);
  } catch {
    return [];
  }

  const collected: Record<string, unknown>[] = [];
  collectProfilerDevices(parsed, collected);

  const deduped = new Map<string, ScanResult>();
  for (const item of collected) {
    const rawAddress = item.device_address ?? item.address;
    if (typeof rawAddress !== "string") {
      continue;
    }

    const id = normalizeAddress(rawAddress);
    const record: ScanResult = {
      protocol: "bluetooth",
      id,
      mac: id,
      name:
        (typeof item.device_title === "string" && item.device_title) ||
        (typeof item.name === "string" && item.name) ||
        "Bluetooth Device",
      rssi: parseNumberish(item.device_rssi ?? item.rssi),
      deviceType:
        (typeof item.device_minorType === "string" && item.device_minorType) ||
        (typeof item.device_type === "string" && item.device_type) ||
        undefined,
      connectable:
        typeof item.device_connectable === "string"
          ? item.device_connectable.toLowerCase() === "yes"
          : undefined,
      source: "system_profiler",
      seenAt: now,
    };

    const previous = deduped.get(id);
    if (!previous || (record.rssi ?? -999) > (previous.rssi ?? -999)) {
      deduped.set(id, record);
    }
  }

  return [...deduped.values()];
}

function parseBluetoothCtlDevices(output: string, now = Date.now()): ScanResult[] {
  const lines = output
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);

  const items: ScanResult[] = [];
  for (const line of lines) {
    const match = line.match(/^Device\s+([0-9A-Fa-f:]{17})\s+(.+)$/);
    if (!match) {
      continue;
    }

    const [, address, name] = match;
    const id = normalizeAddress(address);
    items.push({
      protocol: "bluetooth",
      id,
      mac: id,
      name: name.trim(),
      source: "bluetoothctl",
      seenAt: now,
    });
  }

  return items;
}

export function parseBleJson(output: string, now = Date.now()): ScanResult[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(output);
  } catch {
    return [];
  }

  if (!Array.isArray(parsed)) {
    return [];
  }

  const items: ScanResult[] = [];
  for (const entry of parsed) {
    if (!entry || typeof entry !== "object") continue;
    const e = entry as Record<string, unknown>;

    const id = typeof e.id === "string" ? e.id : undefined;
    if (!id) continue;

    const name =
      typeof e.name === "string" && e.name.trim().length > 0
        ? e.name.trim()
        : "BLE Device";

    const metadata: Record<string, string | number | boolean | null> = {};
    if (typeof e.manufacturerId === "number") metadata.manufacturerId = e.manufacturerId;
    if (typeof e.txPower === "number") metadata.txPower = e.txPower;
    if (Array.isArray(e.serviceUUIDs)) metadata.serviceUUIDs = (e.serviceUUIDs as string[]).join(",");

    items.push({
      protocol: "bluetooth",
      id,
      name,
      rssi: parseNumberish(e.rssi),
      connectable: typeof e.connectable === "boolean" ? e.connectable : undefined,
      vendor: typeof e.manufacturerId === "number" ? vendorFromCompanyId(e.manufacturerId) : undefined,
      source: "ble",
      metadata: Object.keys(metadata).length > 0 ? metadata : undefined,
      seenAt: now,
    });
  }

  return items;
}

type SourceResult = { source: string; devices: ScanResult[]; error?: string };

async function runSource(source: string, scan: () => Promise<ScanResult[]>): Promise<SourceResult> {
  try {
    return { source, devices: await scan() };
  } catch (error) {
    return { source, devices: [], error: (error as Error).message };
  }
}

/** Healthy if any source worked; failures of the others are still reported in lastError. */
export function summarizeBluetooth(
  results: SourceResult[],
  now: number,
): { devices: ScanResult[]; state: ScannerState } {
  const devices = results.flatMap((result) => result.devices);
  const errors = results.filter((result) => result.error).map((result) => `${result.source}: ${result.error}`);
  const contributing = results.filter((result) => result.devices.length > 0).map((result) => result.source);

  return {
    devices,
    state: {
      protocol: "bluetooth",
      source: contributing.join("+") || "none",
      healthy: results.some((result) => !result.error),
      lastScanAt: now,
      lastError: errors.join("; ") || undefined,
      lastCount: devices.length,
    },
  };
}

export async function scanBluetooth(
  now = Date.now(),
  bleScanDurationMs = 8000,
): Promise<{ devices: ScanResult[]; state: ScannerState }> {
  if (process.platform !== "darwin") {
    // Linux path — bluetoothctl only
    if (await commandExists("bluetoothctl")) {
      try {
        const output = await runCommand("bluetoothctl", ["devices"], 10000);
        const devices = parseBluetoothCtlDevices(output, now);
        return {
          devices,
          state: {
            protocol: "bluetooth",
            source: "bluetoothctl",
            healthy: true,
            lastScanAt: now,
            lastCount: devices.length,
          },
        };
      } catch (error) {
        return {
          devices: [],
          state: {
            protocol: "bluetooth",
            source: "bluetoothctl",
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
        protocol: "bluetooth",
        source: "unsupported",
        healthy: false,
        lastScanAt: now,
        lastError: "No supported Bluetooth scanner found",
        lastCount: 0,
      },
    };
  }

  // macOS: run all available sources in parallel and merge the results.
  // BLE devices have CoreBluetooth UUIDs while classic ones have MAC addresses, so a
  // device that uses both can still appear twice.
  const seconds = String(Math.max(1, Math.round(bleScanDurationMs / 1000)));
  const commandTimeoutMs = bleScanDurationMs + 5000;

  const results = await Promise.all([
    runSource("ble", async () => {
      await ensureSwiftBinary(BLE_SWIFT_SRC, BLE_SCANNER_PATH, ["CoreBluetooth"]);
      return parseBleJson(await runCommand(BLE_SCANNER_PATH, [seconds], commandTimeoutMs), now);
    }),
    // blueutil is optional, so its absence is not reported as a failure
    (await commandExists("blueutil")) &&
      runSource("blueutil", async () =>
        parseBlueutilJson(
          await runCommand("blueutil", ["--inquiry", seconds, "--format", "json"], commandTimeoutMs),
          now,
        ),
      ),
    runSource("system_profiler", async () =>
      parseSystemProfilerJson(await runCommand("system_profiler", ["SPBluetoothDataType", "-json"], 16000), now),
    ),
  ]);

  return summarizeBluetooth(results.filter((result) => result !== false), now);
}
