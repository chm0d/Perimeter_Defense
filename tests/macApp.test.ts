import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, test } from "vitest";
import { runMacApp } from "../src/utils/macApp";

/** Stands in for /usr/bin/open: receives --stdout FILE --stderr FILE among its arguments. */
function fakeOpen(body: string): string {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "open-")), "open");
  const parse = 'while [ $# -gt 0 ]; do case "$1" in --stdout) out="$2"; shift;; --stderr) err="$2"; shift;; esac; shift; done\n';
  fs.writeFileSync(file, `#!/bin/bash\n${parse}${body}\n`, { mode: 0o755 });
  return file;
}

test("returns what the app printed", async () => {
  expect(await runMacApp("X.app", 5000, fakeOpen(`echo '[1]' > "$out"`))).toBe("[1]\n");
});

test("rejects with the app's error when it printed no result", async () => {
  await expect(runMacApp("X.app", 5000, fakeOpen(`echo 'no interface' > "$err"`))).rejects.toThrow("no interface");
});

test("rejects when the app produced nothing at all", async () => {
  await expect(runMacApp("X.app", 5000, fakeOpen("true"))).rejects.toThrow("X.app produced no output");
});
