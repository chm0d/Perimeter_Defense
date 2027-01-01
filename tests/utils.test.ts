import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, test } from "vitest";
import { config, readNumber } from "../src/config";
import { inferCategoryFromVendor } from "../src/utils/deviceCategory";
import { dashboardUrls } from "../src/utils/lan";
import { isAllowedOrigin } from "../src/utils/origin";
import { needsBuild } from "../src/utils/swift";

describe("category inference", () => {
  test.each([
    ["Precision Engineering Ltd", "Unknown"], // contains "ring"
    ["Intelligent Systems", "Unknown"], // contains "intel"
    ["Ring LLC", "IoT"],
    ["Intel Corporate", "Computer"],
    ["Routerboard.com", "Router/AP"],
    ["TP-LINK TECHNOLOGIES CO.,LTD.", "Router/AP"],
  ])("%s is %s", (vendor, category) => {
    expect(inferCategoryFromVendor(vendor, "network")).toBe(category);
  });

  test("Apple over Bluetooth is not assumed to be a phone", () => {
    // Could equally be AirPods, a watch, a Mac or an AirTag
    expect(inferCategoryFromVendor("Apple, Inc.", "bluetooth")).toBe("Unknown");
    expect(inferCategoryFromVendor("Apple, Inc.", "network")).toBe("Phone/Tablet");
  });

  test("ASUSTek is still recognised per protocol", () => {
    expect(inferCategoryFromVendor("ASUSTek COMPUTER INC.", "wifi")).toBe("Router/AP");
    expect(inferCategoryFromVendor("ASUSTek COMPUTER INC.", "bluetooth")).toBe("Computer");
  });
});

describe("WebSocket origin check", () => {
  test.each([
    ["http://localhost:4020", "localhost:4020", true],
    [undefined, "localhost:4020", true], // non-browser client
    ["https://evil.example", "localhost:4020", false],
    ["null", "localhost:4020", false],
  ])("origin %s to host %s -> %s", (origin, host, allowed) => {
    expect(isAllowedOrigin(origin, host)).toBe(allowed);
  });
});

describe("LAN access", () => {
  const interfaces = {
    lo0: [{ address: "127.0.0.1", family: "IPv4", internal: true }],
    en0: [
      { address: "fe80::1", family: "IPv6", internal: false },
      { address: "192.168.1.20", family: "IPv4", internal: false },
    ],
  };

  test.skipIf(process.env.HOST)("listens on all interfaces by default", () => {
    expect(config.host).toBe("0.0.0.0");
  });

  test("lists the LAN address when listening on all interfaces", () => {
    expect(dashboardUrls("0.0.0.0", 4020, interfaces)).toEqual(["http://localhost:4020", "http://192.168.1.20:4020"]);
  });

  test("lists only localhost when restricted to this computer", () => {
    expect(dashboardUrls("127.0.0.1", 4020, interfaces)).toEqual(["http://localhost:4020"]);
  });

  test("the page opened from a LAN address may connect", () => {
    expect(isAllowedOrigin("http://192.168.1.20:4020", "192.168.1.20:4020")).toBe(true);
  });
});

describe("numeric settings", () => {
  test.each([
    [undefined, 3000],
    ["500", 500],
    ["abc", 3000],
    ["-5", 3000],
    ["", 3000],
  ])("%s -> %s", (raw, expected) => {
    expect(readNumber(raw, 3000)).toBe(expected);
  });
});

test("Swift helpers rebuild when missing or older than their source", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "swift-"));
  const src = path.join(dir, "a.swift");
  const bin = path.join(dir, "a");
  fs.writeFileSync(src, "");
  expect(needsBuild(src, bin)).toBe(true);
  fs.writeFileSync(bin, "");
  fs.utimesSync(src, 100, 100);
  fs.utimesSync(bin, 200, 200);
  expect(needsBuild(src, bin)).toBe(false);
  fs.utimesSync(src, 300, 300);
  expect(needsBuild(src, bin)).toBe(true);
});
