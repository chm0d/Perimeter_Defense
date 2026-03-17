import type { Protocol, ScanResult } from "../types";

const mockWifi = [
  {
    id: "B8:01:02:03:04:01",
    name: "Office-North",
    vendor: "Cisco",
    security: "WPA2",
    channel: "11",
    band: "2.4GHz",
    baseRssi: -46,
  },
  {
    id: "B8:01:02:03:04:02",
    name: "Office-5G",
    vendor: "Cisco",
    security: "WPA3",
    channel: "149",
    band: "5GHz",
    baseRssi: -54,
  },
  {
    id: "B8:01:02:03:04:03",
    name: "Guest",
    vendor: "Ubiquiti",
    security: "WPA2",
    channel: "1",
    band: "2.4GHz",
    baseRssi: -68,
  },
] as const;

const mockBluetooth = [
  {
    id: "7C:8A:1D:AA:BB:01",
    name: "Logitech MX Mouse",
    deviceType: "Peripheral",
    vendor: "Logitech",
    connectable: true,
    baseRssi: -43,
  },
  {
    id: "7C:8A:1D:AA:BB:02",
    name: "Sony WH-1000XM5",
    deviceType: "Audio",
    vendor: "Sony",
    connectable: true,
    baseRssi: -58,
  },
  {
    id: "7C:8A:1D:AA:BB:03",
    name: "Phone Beacon",
    deviceType: "Phone",
    vendor: "Unknown",
    connectable: false,
    baseRssi: -71,
  },
] as const;

function withJitter(base: number, seed: number): number {
  return Math.round(base + Math.sin(seed / 3.2) * 4 + Math.cos(seed / 5.4) * 2);
}

export function scanMock(protocol: Protocol, now = Date.now()): ScanResult[] {
  const tick = Math.floor(now / 3000);
  if (protocol === "wifi") {
    return mockWifi.map((item, idx) => ({
      protocol,
      id: item.id,
      mac: item.id,
      name: item.name,
      rssi: withJitter(item.baseRssi, tick + idx * 7),
      channel: item.channel,
      band: item.band,
      security: item.security,
      vendor: item.vendor,
      source: "mock",
      seenAt: now,
    }));
  }

  return mockBluetooth.map((item, idx) => ({
    protocol,
    id: item.id,
    mac: item.id,
    name: item.name,
    rssi: withJitter(item.baseRssi, tick + idx * 5),
    vendor: item.vendor,
    deviceType: item.deviceType,
    connectable: item.connectable,
    source: "mock",
    seenAt: now,
  }));
}
