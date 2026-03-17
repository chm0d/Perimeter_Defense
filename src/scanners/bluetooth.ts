import { commandExists, runCommand } from "../utils/command";
import type { ScanResult, ScannerState } from "../types";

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

  const obj = node as Record<string, unknown>;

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

export async function scanBluetooth(
  now = Date.now(),
): Promise<{ devices: ScanResult[]; state: ScannerState }> {
  if (process.platform === "darwin") {
    if (await commandExists("blueutil")) {
      try {
        const output = await runCommand("blueutil", ["--inquiry", "--format", "json"], 12000);
        const devices = parseBlueutilJson(output, now);
        return {
          devices,
          state: {
            protocol: "bluetooth",
            source: "blueutil",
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
            source: "blueutil",
            healthy: false,
            lastScanAt: now,
            lastError: (error as Error).message,
            lastCount: 0,
          },
        };
      }
    }

    try {
      const output = await runCommand("system_profiler", ["SPBluetoothDataType", "-json"], 16000);
      const devices = parseSystemProfilerJson(output, now);
      return {
        devices,
        state: {
          protocol: "bluetooth",
          source: "system_profiler",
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
          source: "system_profiler",
          healthy: false,
          lastScanAt: now,
          lastError: (error as Error).message,
          lastCount: 0,
        },
      };
    }
  }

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
