import { expect, test } from "vitest";
// @ts-expect-error plain browser module without type declarations
import { RADAR_MAX_METERS, estimateDistance, radarFraction } from "../public/signal.js";

test("uses a Bluetooth reference level for Bluetooth devices", () => {
  expect(estimateDistance({ protocol: "bluetooth", rssi: -59 })).toBeCloseTo(1, 5);
  expect(estimateDistance({ protocol: "wifi", band: "2.4GHz", rssi: -40 })).toBeCloseTo(1, 5);
});

test("stronger advertised BLE power means a longer distance at the same RSSI", () => {
  const base = { protocol: "bluetooth", rssi: -70 };
  expect(estimateDistance({ ...base, metadata: { txPower: 12 } })).toBeGreaterThan(estimateDistance(base));
});

test("prefers smoothed RSSI, and has no distance without a signal", () => {
  expect(estimateDistance({ protocol: "bluetooth", rssi: -90, rssiAvg: -59 })).toBeCloseTo(1, 5);
  expect(estimateDistance({ protocol: "network" })).toBeNull();
});

test("the radar gives near devices more room, and clamps at the edge", () => {
  expect(radarFraction(0)).toBe(0);
  expect(radarFraction(RADAR_MAX_METERS / 4)).toBe(0.5);
  expect(radarFraction(RADAR_MAX_METERS * 5)).toBe(1);
});
