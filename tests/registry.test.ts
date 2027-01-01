import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { DeviceRegistry } from "../src/registry";
import type { ScanResult } from "../src/types";
import { resetVendorCacheForTests } from "../src/utils/vendor";

afterEach(() => {
  delete process.env.OUI_DB_PATH;
  resetVendorCacheForTests();
});

function bt(fields: Partial<ScanResult>): ScanResult {
  return { protocol: "bluetooth", id: "A0:BB:CC:00:00:01", name: "Device", seenAt: 1, ...fields };
}

function makeRegistry() {
  return new DeviceRegistry({
    staleAfterMs: 1000,
    lostAfterMs: 3000,
    pruneLostAfterMs: 5000,
    rssiWindowSize: 3,
  });
}

describe("device registry", () => {
  test("dedupes and keeps strongest signal in same batch", () => {
    const registry = makeRegistry();
    registry.ingest(
      [
        {
          protocol: "wifi",
          id: "AA:AA:AA:AA:AA:01",
          name: "Office",
          rssi: -70,
          seenAt: 1000,
        },
        {
          protocol: "wifi",
          id: "AA:AA:AA:AA:AA:01",
          name: "Office",
          rssi: -40,
          seenAt: 1000,
        },
      ],
      1000,
    );

    const snapshot = registry.getSnapshot();
    expect(snapshot).toHaveLength(1);
    expect(snapshot[0]?.rssi).toBe(-40);
  });

  test("tracks status transitions with time", () => {
    const registry = makeRegistry();
    registry.ingest(
      [
        {
          protocol: "bluetooth",
          id: "AA:BB:CC:DD:EE:FF",
          name: "Tracker",
          rssi: -50,
          seenAt: 0,
        },
      ],
      0,
    );

    registry.age(500);
    expect(registry.getSnapshot()[0]?.status).toBe("active");

    registry.age(1500);
    expect(registry.getSnapshot()[0]?.status).toBe("stale");

    registry.age(3500);
    expect(registry.getSnapshot()[0]?.status).toBe("lost");
  });

  test("ingests network protocol devices", () => {
    const registry = makeRegistry();
    registry.ingest(
      [
        {
          protocol: "network",
          id: "AA:BB:CC:DD:EE:FF",
          name: "192.168.1.1",
          mac: "AA:BB:CC:DD:EE:FF",
          metadata: { ip: "192.168.1.1", interface: "en0" },
          seenAt: 1000,
        },
      ],
      1000,
    );

    const snapshot = registry.getSnapshot();
    expect(snapshot).toHaveLength(1);
    expect(snapshot[0]?.protocol).toBe("network");
    expect(snapshot[0]?.name).toBe("192.168.1.1");
    expect(snapshot[0]?.metadata?.ip).toBe("192.168.1.1");
  });

  test("smooths RSSI with rolling average", () => {
    const registry = makeRegistry();
    registry.ingest(
      [
        {
          protocol: "wifi",
          id: "AA:AA:AA:AA:AA:22",
          name: "Lab",
          rssi: -60,
          seenAt: 100,
        },
      ],
      100,
    );
    registry.ingest(
      [
        {
          protocol: "wifi",
          id: "AA:AA:AA:AA:AA:22",
          name: "Lab",
          rssi: -50,
          seenAt: 200,
        },
      ],
      200,
    );
    registry.ingest(
      [
        {
          protocol: "wifi",
          id: "AA:AA:AA:AA:AA:22",
          name: "Lab",
          rssi: -40,
          seenAt: 300,
        },
      ],
      300,
    );

    const snapshot = registry.getSnapshot()[0];
    expect(snapshot?.rssiAvg).toBe(-50);
  });

  test("does not derive a vendor from a BLE UUID", () => {
    const dbPath = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "oui-db-")), "oui.tsv");
    fs.writeFileSync(dbPath, "A1B2C3\tWrong Vendor\n", "utf8");
    process.env.OUI_DB_PATH = dbPath;
    resetVendorCacheForTests();
    const registry = makeRegistry();
    registry.ingest([bt({ id: "A1B2C3D4-E5F6-7890-ABCD-EF1234567890" })], 1);
    registry.ingest([bt({ id: "A1B2C3D4-E5F6-7890-ABCD-EF1234567890" })], 2);
    expect(registry.getSnapshot()[0]?.vendor).toBeUndefined();
  });

  test("a placeholder name does not replace a known name", () => {
    const registry = makeRegistry();
    registry.ingest([bt({ name: "AirPods Pro" })], 1);
    registry.ingest([bt({ name: "BLE Device" })], 2);
    expect(registry.getSnapshot()[0]?.name).toBe("AirPods Pro");
  });

  test("merges fields when two sources report one device", () => {
    const registry = makeRegistry();
    registry.ingest(
      [
        bt({ name: "Mouse", deviceType: "Mouse", metadata: { a: 1 } }),
        bt({ name: "Unknown BLE Device", rssi: -40, deviceType: undefined, metadata: { b: 2 } }),
      ],
      1,
    );
    expect(registry.getSnapshot()[0]).toMatchObject({ name: "Mouse", deviceType: "Mouse", rssi: -40, metadata: { a: 1, b: 2 } });
  });

  test.each([127, 0])("ignores the invalid RSSI reading %s", (rssi) => {
    const registry = makeRegistry();
    registry.ingest([bt({ rssi: -60 })], 1);
    registry.ingest([bt({ rssi })], 2);
    expect(registry.getSnapshot()[0]).toMatchObject({ rssi: -60, rssiAvg: -60 });
  });
});
