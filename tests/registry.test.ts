import { describe, expect, test } from "vitest";
import { DeviceRegistry } from "../src/registry";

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
});
