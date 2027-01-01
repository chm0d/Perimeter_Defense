import { expect, test } from "vitest";
// @ts-expect-error plain browser module without type declarations
import { formatBytes, formatSpeed, formatUptime, signalQuality, usageRows } from "../public/router.js";

test("formats router figures, with a dash for missing ones", () => {
  expect([formatSpeed(12_340_000), formatSpeed(56_000), formatSpeed(undefined)]).toEqual(["12.3 Mbps", "56 kbps", "-"]);
  expect([formatBytes(0), formatBytes(2_500_000_000), formatBytes(undefined)]).toEqual(["0 B", "2.5 GB", "-"]);
  expect([formatUptime(93_784), formatUptime(3_700), formatUptime(undefined)]).toEqual(["1d 2h", "1h 1m", "-"]);
});

test("describes the mesh link in words", () => {
  expect([-50, -66, -75, -85].map(signalQuality)).toEqual(["Excellent", "Good", "Fair", "Weak"]);
});

test("usage lists the biggest first, leaves out idle devices and shows the share", () => {
  const device = (name, downBytes, upBytes) => ({ name, downBytes, upBytes });
  expect(usageRows([device("a", 10, 0), device("idle", 0, 0), device("b", 80, 10)], 100)).toEqual([
    ["b", "80 B", "10 B", "90%"],
    ["a", "10 B", "0 B", "10%"],
  ]);
  expect(usageRows([device("a", 1, 0)], 1000)[0][3]).toBe("<1%");
});
