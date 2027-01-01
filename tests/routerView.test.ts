import { expect, test } from "vitest";
// @ts-expect-error plain browser module without type declarations
import { formatBytes, formatSpeed, formatUptime } from "../public/router.js";

test("formats router figures, with a dash for missing ones", () => {
  expect([formatSpeed(12_340_000), formatSpeed(56_000), formatSpeed(undefined)]).toEqual(["12.3 Mbps", "56 kbps", "-"]);
  expect([formatBytes(0), formatBytes(2_500_000_000), formatBytes(undefined)]).toEqual(["0 B", "2.5 GB", "-"]);
  expect([formatUptime(93_784), formatUptime(3_700), formatUptime(undefined)]).toEqual(["1d 2h", "1h 1m", "-"]);
});
