import { expect, test } from "vitest";
// @ts-expect-error plain browser module without type declarations
import { formatBytes, formatSpeed, deviceRows, formatUptime, signalQuality, usageRows } from "../public/router.js";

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

test("one row per device joins its connection with its internet use", () => {
  const clients = [
    { mac: "A", name: "phone", connection: "5GHz", rssi: -50, downMbps: 800, upMbps: 700, node: "Hall", guest: false },
    { mac: "B", name: "nas", connection: "Wired", node: "Hall", guest: false },
    { mac: "C", name: "visitor", connection: "2.4GHz", guest: true },
  ];
  const usage = { total: { downBytes: 90, upBytes: 10 }, devices: [
    { mac: "B", name: "nas", downBytes: 70, upBytes: 5 },
    { mac: "D", name: "away", downBytes: 20, upBytes: 5 },
    { mac: "E", name: "idle and gone", downBytes: 0, upBytes: 0 },
  ] };
  const rows = deviceRows(clients, usage);
  expect(rows.map((r) => [r.name, r.share, r.connection])).toEqual([
    ["nas", 75, "Wired to Hall"],
    ["away", 25, "Not connected"],
    ["phone", 0, "5GHz to Hall, excellent"],
    ["visitor (guest)", 0, "2.4GHz"],
  ]);
  expect(rows[0]).toMatchObject({ mac: "B", linkSpeed: "" });
  // Without Traffic Analyzer there is no usage to show, which is not the same as none
  expect(deviceRows(clients, undefined).map((r) => r.share)).toEqual([undefined, undefined, undefined]);
});
