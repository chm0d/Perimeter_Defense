import type { DashboardStats, DeviceStatus, Protocol, ScanResult, TrackedDevice } from "./types";
import { inferCategoryFromVendor } from "./utils/deviceCategory";
import { lookupVendorByMac } from "./utils/vendor";

type RegistryOptions = {
  staleAfterMs: number;
  lostAfterMs: number;
  pruneLostAfterMs: number;
  rssiWindowSize: number;
};

type InternalDevice = {
  tracked: TrackedDevice;
  rssiHistory: number[];
};

function normalizeId(id: string): string {
  return id.trim().toUpperCase();
}

function buildKey(protocol: Protocol, id: string): string {
  return `${protocol}:${normalizeId(id)}`;
}

function nextStatus(lastSeen: number, now: number, staleAfterMs: number, lostAfterMs: number): DeviceStatus {
  const delta = now - lastSeen;
  if (delta >= lostAfterMs) {
    return "lost";
  }
  if (delta >= staleAfterMs) {
    return "stale";
  }
  return "active";
}

const PLACEHOLDER_NAMES = new Set(["BLE Device", "Unknown BLE Device", "Bluetooth Device", "<hidden>"]);

/** Prefers the newer name unless it is only a stand-in for "no name". */
function pickName(next: string, previous: string): string {
  return !next || PLACEHOLDER_NAMES.has(next) ? previous || next : next;
}

/** Scanners report 0 or 127 when they could not measure the signal. */
function validRssi(rssi: number | undefined): number | undefined {
  return typeof rssi === "number" && rssi < 0 ? rssi : undefined;
}

/** BLE UUIDs and composite Wi-Fi ids are not MACs, so they must not reach the vendor lookup. */
function macOf(record: ScanResult): string | undefined {
  if (record.mac) return record.mac;
  return /^[0-9A-F]{2}(?:[:-][0-9A-F]{2}){5}$/i.test(record.id.trim()) ? record.id : undefined;
}

function knownType(type: string | undefined): string | undefined {
  return type === "Unknown" ? undefined : type;
}

/** Overlays the defined fields of `winner` on `base`. */
function mergeRecords(base: ScanResult, winner: ScanResult): ScanResult {
  const defined = Object.fromEntries(Object.entries(winner).filter(([, value]) => value !== undefined));
  return {
    ...base,
    ...defined,
    name: pickName(winner.name, base.name),
    metadata: base.metadata || winner.metadata ? { ...base.metadata, ...winner.metadata } : undefined,
  };
}

function dedupeBatch(results: ScanResult[]): ScanResult[] {
  const deduped = new Map<string, ScanResult>();
  for (const result of results) {
    if (!result.id) {
      continue;
    }
    const record: ScanResult = {
      ...result,
      id: normalizeId(result.id),
      mac: result.mac ? normalizeId(result.mac) : undefined,
      rssi: validRssi(result.rssi),
    };
    const key = buildKey(record.protocol, record.id);
    const previous = deduped.get(key);
    if (!previous) {
      deduped.set(key, record);
    } else if ((record.rssi ?? -999) > (previous.rssi ?? -999)) {
      deduped.set(key, mergeRecords(previous, record));
    } else {
      deduped.set(key, mergeRecords(record, previous));
    }
  }
  return [...deduped.values()];
}

export class DeviceRegistry {
  private readonly options: RegistryOptions;
  private readonly devices = new Map<string, InternalDevice>();

  constructor(options: RegistryOptions) {
    this.options = options;
  }

  ingest(results: ScanResult[], now = Date.now()): string[] {
    const changedKeys = new Set<string>();
    const deduped = dedupeBatch(results);

    for (const record of deduped) {
      const key = buildKey(record.protocol, record.id);
      const existing = this.devices.get(key);
      if (!existing) {
        const history = typeof record.rssi === "number" ? [record.rssi] : [];
        const inferredVendor = lookupVendorByMac(macOf(record));
        const tracked: TrackedDevice = {
          ...record,
          key,
          id: normalizeId(record.id),
          mac: record.mac ? normalizeId(record.mac) : undefined,
          firstSeen: now,
          lastSeen: now,
          seenCount: 1,
          status: "active",
          vendor: record.vendor ?? inferredVendor,
          deviceType: record.deviceType ?? inferCategoryFromVendor(record.vendor ?? inferredVendor, record.protocol),
          rssiAvg: history.length ? history[0] : undefined,
          updatedAt: now,
        };
        this.devices.set(key, { tracked, rssiHistory: history });
        changedKeys.add(key);
        continue;
      }

      const tracked = existing.tracked;
      const wasStatus = tracked.status;
      tracked.name = pickName(record.name, tracked.name);
      tracked.mac = record.mac ? normalizeId(record.mac) : tracked.mac;
      tracked.rssi = record.rssi ?? tracked.rssi;
      tracked.channel = record.channel ?? tracked.channel;
      tracked.frequencyMhz = record.frequencyMhz ?? tracked.frequencyMhz;
      tracked.band = record.band ?? tracked.band;
      tracked.security = record.security ?? tracked.security;
      tracked.vendor = record.vendor ?? tracked.vendor ?? lookupVendorByMac(macOf(tracked));
      tracked.deviceType =
        knownType(record.deviceType) ?? knownType(tracked.deviceType) ?? inferCategoryFromVendor(tracked.vendor, tracked.protocol);
      tracked.connectable = record.connectable ?? tracked.connectable;
      tracked.source = record.source ?? tracked.source;
      tracked.metadata = record.metadata ?? tracked.metadata;
      tracked.lastSeen = now;
      tracked.seenCount += 1;
      tracked.status = "active";

      if (typeof record.rssi === "number") {
        existing.rssiHistory.push(record.rssi);
        if (existing.rssiHistory.length > this.options.rssiWindowSize) {
          existing.rssiHistory.shift();
        }
        const sum = existing.rssiHistory.reduce((acc, value) => acc + value, 0);
        tracked.rssiAvg = Math.round(sum / existing.rssiHistory.length);
      }

      if (wasStatus !== tracked.status || tracked.updatedAt !== now) {
        tracked.updatedAt = now;
      }
      changedKeys.add(key);
    }

    return [...changedKeys];
  }

  age(now = Date.now()): string[] {
    const changedKeys: string[] = [];
    for (const [key, internal] of this.devices.entries()) {
      const next = nextStatus(
        internal.tracked.lastSeen,
        now,
        this.options.staleAfterMs,
        this.options.lostAfterMs,
      );
      if (next !== internal.tracked.status) {
        internal.tracked.status = next;
        internal.tracked.updatedAt = now;
        changedKeys.push(key);
      }
    }
    return changedKeys;
  }

  prune(now = Date.now()): string[] {
    const removedKeys: string[] = [];
    for (const [key, internal] of this.devices.entries()) {
      if (internal.tracked.status !== "lost") {
        continue;
      }
      if (now - internal.tracked.lastSeen >= this.options.pruneLostAfterMs) {
        this.devices.delete(key);
        removedKeys.push(key);
      }
    }
    return removedKeys;
  }

  getSnapshot(): TrackedDevice[] {
    return [...this.devices.values()]
      .map((entry) => ({ ...entry.tracked }))
      .sort((a, b) => b.lastSeen - a.lastSeen);
  }

  getByKeys(keys: string[]): TrackedDevice[] {
    return keys
      .map((key) => this.devices.get(key)?.tracked)
      .filter((device): device is TrackedDevice => Boolean(device))
      .map((device) => ({ ...device }));
  }

  getStats(now = Date.now()): DashboardStats {
    const list = [...this.devices.values()].map((entry) => entry.tracked);
    const active = list.filter((item) => item.status === "active");
    const wifiActive = active.filter((item) => item.protocol === "wifi");
    const bluetoothActive = active.filter((item) => item.protocol === "bluetooth");

    return {
      totalSeen: list.length,
      activeCount: active.length,
      wifiActiveCount: wifiActive.length,
      bluetoothActiveCount: bluetoothActive.length,
      strongestWifiRssi: wifiActive.reduce<number | undefined>((best, current) => {
        if (typeof current.rssiAvg !== "number" && typeof current.rssi !== "number") {
          return best;
        }
        const value = current.rssiAvg ?? current.rssi ?? -999;
        return typeof best === "number" ? Math.max(best, value) : value;
      }, undefined),
      strongestBluetoothRssi: bluetoothActive.reduce<number | undefined>((best, current) => {
        if (typeof current.rssiAvg !== "number" && typeof current.rssi !== "number") {
          return best;
        }
        const value = current.rssiAvg ?? current.rssi ?? -999;
        return typeof best === "number" ? Math.max(best, value) : value;
      }, undefined),
      newLast5Min: list.filter((item) => now - item.firstSeen <= 5 * 60 * 1000).length,
    };
  }
}

export function keyFor(protocol: Protocol, id: string): string {
  return buildKey(protocol, id);
}
