import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, test } from "vitest";
import { PairedDevices } from "../src/router/pairing";
import { canViewRouter } from "../src/security/access";

const tmp = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), "pair-")), "paired.json");
const MIN = 60_000;

describe("pairing", () => {
  test("a code works once and gives lasting access", () => {
    const file = tmp();
    const code = new PairedDevices(file).createCode(0);
    const server = new PairedDevices(file); // the command and the server are separate programs
    const token = server.redeem(code.toLowerCase(), MIN)!;
    expect(server.isPaired(`other=1; radioscope_router=${token}`)).toBe(true);
    expect(server.redeem(code, MIN)).toBeUndefined();
    expect(fs.statSync(file).mode & 0o777).toBe(0o600);
    expect(fs.readFileSync(file, "utf8")).not.toContain(token);
  });

  test("a code expires", () => {
    const devices = new PairedDevices(tmp());
    expect(devices.redeem(devices.createCode(0), 11 * MIN)).toBeUndefined();
  });

  test("guessing cancels the code", () => {
    const devices = new PairedDevices(tmp());
    const code = devices.createCode(0);
    for (let i = 0; i < 5; i++) expect(devices.redeem("WRONGONE", 1)).toBeUndefined();
    expect(devices.redeem(code, 1)).toBeUndefined();
  });

  test("a second device can be added, and all can be removed", () => {
    const devices = new PairedDevices(tmp());
    const tokens = [1, 2].map(() => devices.redeem(devices.createCode(0), 1));
    expect(tokens.every((t) => devices.isPaired(`radioscope_router=${t}`))).toBe(true);
    devices.removeAll();
    expect(tokens.some((t) => devices.isPaired(`radioscope_router=${t}`))).toBe(false);
  });

  test.each([undefined, "", "radioscope_router=", "radioscope_router=guess"])("cookie %s gives no access", (cookie) => {
    expect(new PairedDevices(tmp()).isPaired(cookie)).toBe(false);
  });
});

const HOST = "192.168.1.5:4020";
test.each([
  ["this computer", "192.168.1.5", `http://${HOST}`, HOST, false, true],
  ["a paired laptop", "192.168.1.77", undefined, HOST, true, true],
  ["another device", "192.168.1.77", undefined, HOST, false, false],
  ["a paired laptop visiting another site", "192.168.1.77", "https://evil.example", HOST, true, false],
  ["a paired laptop through a hijacked name", "192.168.1.77", "http://evil.example:4020", "evil.example:4020", true, false],
])("router statistics for %s", (_label, remote, origin, host, paired, allowed) => {
  expect(canViewRouter(remote, origin, host, paired, ["127.0.0.1", "192.168.1.5"])).toBe(allowed);
});
