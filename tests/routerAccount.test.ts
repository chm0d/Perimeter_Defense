import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, test } from "vitest";
import { AccountStore } from "../src/router/account";

const account = { host: "192.168.50.1", port: 8443, username: "admin", fingerprint: "AA:BB" };
const tmp = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), "acct-")), "router.json");

test("has no account until one is saved", () => {
  expect(new AccountStore(tmp()).load()).toBeUndefined();
});

test("returns the same object until the settings are saved again", () => {
  const file = tmp();
  const store = new AccountStore(file);
  store.save(account);
  const first = store.load();
  expect(first).toEqual(account);
  expect(store.load()).toBe(first);
  // Saving the same details again means the password may have changed
  fs.utimesSync(file, 100, 100);
  expect(store.load()).not.toBe(first);
  expect(fs.statSync(file).mode & 0o777).toBe(0o600);
});

test("removing forgets the account", () => {
  const store = new AccountStore(tmp());
  store.save(account);
  store.remove();
  expect(store.load()).toBeUndefined();
});

test("ignores a damaged or incomplete file", () => {
  const file = tmp();
  fs.writeFileSync(file, '{"host":"x"}');
  expect(new AccountStore(file).load()).toBeUndefined();
});
