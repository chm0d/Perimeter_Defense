import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, test } from "vitest";
import { SecurityMonitor } from "../src/security/monitor";
import { parseDefaultGateway } from "../src/security/gateway";
import { isLocalRequest } from "../src/security/access";
import type { RouterSetting, ScanResult } from "../src/types";

const MIN = 60_000;
const LEARNING = 10 * MIN;
const mac = (n: number) => `A0:BB:CC:00:00:${String(n).padStart(2, "0")}`;
const device = (n: number, extra: Partial<ScanResult> = {}): ScanResult => ({
  protocol: "network", id: mac(n), mac: mac(n), name: `dev${n}`, metadata: { ip: `192.168.1.${n}` }, seenAt: 0, ...extra,
});
const ap = (bssid: string, name = "Home", security = "WPA2"): ScanResult => ({
  protocol: "wifi", id: bssid, mac: bssid, name, security, seenAt: 0,
});
const GATEWAY = "192.168.1.1";
const home = [device(1), device(2), device(3)];

function learned(file?: string): SecurityMonitor {
  const monitor = new SecurityMonitor({ learningMs: LEARNING, file });
  monitor.observeNetwork(home, GATEWAY, 0);
  monitor.observeWifi([ap("10:20:30:00:00:01"), ap("50:60:70:00:00:01", "Cafe", "open")], 0);
  return monitor;
}
const kinds = (monitor: SecurityMonitor) => monitor.status(0).alerts.map((a) => `${a.severity}:${a.kind}`);

describe("new devices", () => {
  test("are learned silently at first", () => {
    const monitor = learned();
    monitor.observeNetwork([...home, device(4)], GATEWAY, 5 * MIN);
    expect(kinds(monitor)).toEqual([]);
    expect(monitor.status(5 * MIN).learningUntil).toBe(LEARNING);
    expect(monitor.status(11 * MIN).learningUntil).toBeUndefined();
  });

  test("raise one notice after learning, which picks up a later name", () => {
    const monitor = learned();
    expect(monitor.observeNetwork([...home, device(9, { name: "192.168.1.9" })], GATEWAY, 11 * MIN)).toBe(true);
    monitor.observeNetwork([...home, device(9, { name: "Camera" })], GATEWAY, 12 * MIN);
    expect(kinds(monitor)).toEqual(["notice:new-device"]);
    expect(monitor.status(0).alerts[0]).toMatchObject({ firstSeen: 11 * MIN, lastSeen: 12 * MIN });
    expect(monitor.status(0).alerts[0]?.title).toContain("Camera");
  });

  test("never include this computer", () => {
    const monitor = learned();
    monitor.observeNetwork([...home, device(8, { metadata: { ip: "192.168.1.8", self: true } })], GATEWAY, 11 * MIN);
    expect(kinds(monitor)).toEqual([]);
  });

  test("stay quiet once trusted", () => {
    const monitor = learned();
    monitor.observeNetwork([...home, device(9)], GATEWAY, 11 * MIN);
    expect(monitor.trust(monitor.status(0).alerts[0]!.id)).toBe(true);
    monitor.observeNetwork([...home, device(9)], GATEWAY, 12 * MIN);
    expect(kinds(monitor)).toEqual([]);
    expect(monitor.trust("nope")).toBe(false);
  });
});

describe("router address", () => {
  const hijacked = [device(1, { id: mac(3), mac: mac(3) }), device(2), device(3)];

  test("a change is high severity and names the device that took over", () => {
    const monitor = learned();
    monitor.observeNetwork(hijacked, GATEWAY, 11 * MIN);
    expect(kinds(monitor)).toEqual(["high:router-changed"]);
    expect(monitor.status(0).alerts[0]?.detail).toContain("dev3");
  });

  test("is checked during learning too", () => {
    const monitor = learned();
    monitor.observeNetwork(hijacked, GATEWAY, 2 * MIN);
    expect(kinds(monitor)).toEqual(["high:router-changed"]);
  });

  test("joining a different network starts learning instead of alerting, and so does nothing on return", () => {
    const monitor = learned();
    const office = [11, 12, 13].map((n) => device(n, { metadata: { ip: `192.168.1.${n - 10}` } }));
    monitor.observeNetwork(office, GATEWAY, 60 * MIN);
    expect(kinds(monitor)).toEqual([]);
    expect(monitor.status(60 * MIN).learningUntil).toBe(70 * MIN);
    monitor.observeNetwork(home, GATEWAY, 90 * MIN);
    expect(kinds(monitor)).toEqual([]);
  });

  test("many newcomers behind the trusted router still alert", () => {
    const monitor = learned();
    monitor.observeNetwork([device(1), device(21), device(22)], GATEWAY, 11 * MIN);
    expect(kinds(monitor)).toEqual(["notice:new-device", "notice:new-device"]);
  });
});

describe("Wi-Fi impersonation", () => {
  test("a known name with weaker security is high severity", () => {
    const monitor = learned();
    monitor.observeWifi([ap("99:88:77:00:00:01", "Home", "open")], 11 * MIN);
    expect(kinds(monitor)).toEqual(["high:weaker-wifi"]);
  });

  test("an unfamiliar access point with a known name is medium severity", () => {
    const monitor = learned();
    monitor.observeWifi([ap("99:88:77:00:00:01")], 11 * MIN);
    expect(kinds(monitor)).toEqual(["medium:unfamiliar-ap"]);
  });

  test.each([
    ["another radio of the same router", ap("12:20:30:00:00:09")],
    ["a brand new network name", ap("99:88:77:00:00:01", "Neighbour")],
    ["another open hotspot of a public network", ap("99:88:77:00:00:01", "Cafe", "open")],
    ["unknown security", ap("10:20:30:00:00:01", "Home", "unknown")],
    ["a hidden network", { ...ap("99:88:77:00:00:01", "Network (ch1 2.4GHz)", "open") }],
  ])("ignores %s", (_label, network) => {
    const monitor = learned();
    monitor.observeWifi([network], 11 * MIN);
    expect(kinds(monitor)).toEqual([]);
  });
});

test("Wi-Fi learning ends even if the network scanner never works", () => {
  const monitor = new SecurityMonitor({ learningMs: LEARNING });
  monitor.observeWifi([ap("10:20:30:00:00:01")], 0);
  monitor.observeWifi([ap("99:88:77:00:00:01", "Home", "open")], 11 * MIN);
  expect(kinds(monitor)).toEqual(["high:weaker-wifi"]);
});

test("a flood of fake devices cannot grow the list forever or hide serious alerts", () => {
  const monitor = learned();
  const flood = Array.from({ length: 500 }, (_, n) => device(1000 + n));
  monitor.observeNetwork([...home, ...flood], GATEWAY, 11 * MIN);
  monitor.observeWifi([ap("99:88:77:00:00:01", "Home", "open")], 11 * MIN);
  expect(kinds(monitor)[0]).toBe("high:weaker-wifi");
  expect(kinds(monitor).length).toBeLessThanOrEqual(201);
});

test("lists the most severe alerts first", () => {
  const monitor = learned();
  monitor.observeNetwork([...home, device(9)], GATEWAY, 11 * MIN);
  monitor.observeWifi([ap("99:88:77:00:00:01", "Home", "open")], 11 * MIN);
  expect(kinds(monitor)).toEqual(["high:weaker-wifi", "notice:new-device"]);
});

describe("router settings", () => {
  const setting = (risk: boolean, known = true): RouterSetting => ({
    id: "dmz", label: "DMZ", value: "x", known,
    risks: risk ? [{ id: "dmz 1", severity: "high", title: "DMZ is on", detail: "d" }] : [],
  });
  const ROUTER = "AA:BB";

  test("alert until switched off, and again if switched back on", () => {
    const monitor = new SecurityMonitor({ learningMs: LEARNING });
    monitor.observeRouter(ROUTER, [setting(true)], 0);
    expect(kinds(monitor)).toEqual(["high:router-setting"]);
    monitor.trust(monitor.status(0).alerts[0]!.id);
    monitor.observeRouter(ROUTER, [setting(true)], 1);
    expect(kinds(monitor)).toEqual([]);
    monitor.observeRouter(ROUTER, [setting(false)], 2);
    monitor.observeRouter(ROUTER, [setting(true)], 3);
    expect(kinds(monitor)).toEqual(["high:router-setting"]);
    monitor.observeRouter(ROUTER, [setting(false)], 4);
    expect(kinds(monitor)).toEqual([]);
  });

  test("an unreadable setting neither raises nor clears an alert", () => {
    const monitor = new SecurityMonitor({ learningMs: LEARNING });
    monitor.observeRouter(ROUTER, [setting(true)], 0);
    monitor.observeRouter(ROUTER, [setting(false, false)], 1);
    expect(kinds(monitor)).toEqual(["high:router-setting"]);
  });

  test("another router does not clear them", () => {
    const monitor = new SecurityMonitor({ learningMs: LEARNING });
    monitor.observeRouter(ROUTER, [setting(true)], 0);
    monitor.observeRouter("CC:DD", [setting(false)], 1);
    expect(kinds(monitor)).toEqual(["high:router-setting"]);
  });

  test("are left out for devices that may not see the router", () => {
    const monitor = learned();
    monitor.observeNetwork([...home, device(9)], GATEWAY, 11 * MIN);
    monitor.observeRouter(ROUTER, [setting(true)], 12 * MIN);
    expect(monitor.status(12 * MIN, { router: false }).alerts.map((a) => a.kind)).toEqual(["new-device"]);
  });
});

describe("saved state", () => {
  const tmp = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), "sec-")), "security.json");

  test("alerts and trusted devices survive a restart", () => {
    const file = tmp();
    learned(file).observeNetwork([...home, device(9)], GATEWAY, 11 * MIN);
    const restarted = new SecurityMonitor({ learningMs: LEARNING, file });
    restarted.observeNetwork([...home, device(10)], GATEWAY, 12 * MIN);
    expect(kinds(restarted)).toEqual(["notice:new-device", "notice:new-device"]);
    expect(fs.statSync(file).mode & 0o777).toBe(0o600);
  });

  test("a damaged file starts a new learning period", () => {
    const file = tmp();
    fs.writeFileSync(file, "{oops");
    const monitor = new SecurityMonitor({ learningMs: LEARNING, file });
    monitor.observeNetwork(home, GATEWAY, 0);
    expect(kinds(monitor)).toEqual([]);
  });
});

test("reads the default gateway on macOS and Linux", () => {
  expect(parseDefaultGateway("   route to: default\n    gateway: 192.168.1.1\n  interface: en0")).toBe("192.168.1.1");
  expect(parseDefaultGateway("default via 10.0.0.1 dev eth0 proto dhcp")).toBe("10.0.0.1");
  expect(parseDefaultGateway("   route to: default\n  interface: utun4")).toBeUndefined();
});

test.each([
  ["127.0.0.1", "http://localhost:4020", "localhost:4020", true],
  ["::ffff:192.168.1.5", "http://192.168.1.5:4020", "192.168.1.5:4020", true],
  ["192.168.1.77", "http://192.168.1.5:4020", "192.168.1.5:4020", false], // another device
  ["127.0.0.1", "https://evil.example", "localhost:4020", false],
  ["127.0.0.1", "http://evil.example:4020", "evil.example:4020", false], // DNS rebinding
  ["127.0.0.1", undefined, "localhost:4020", true],
])("trusting alerts from %s (origin %s, host %s) -> %s", (remote, origin, host, allowed) => {
  expect(isLocalRequest(remote, origin, host, ["127.0.0.1", "192.168.1.5"])).toBe(allowed);
});
