import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { lookupVendorByMac, resetVendorCacheForTests } from "../src/utils/vendor";

afterEach(() => {
  delete process.env.OUI_DB_PATH;
  resetVendorCacheForTests();
});

describe("vendor lookup", () => {
  test("loads vendor from OUI database file", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "oui-db-"));
    const dbPath = path.join(tmpDir, "oui.tsv");
    fs.writeFileSync(
      dbPath,
      [
        "# prefix<TAB>vendor",
        "AABBCC\tContoso Wireless",
        "DDEEFF\tNorthwind Audio",
      ].join("\n"),
      "utf8",
    );

    process.env.OUI_DB_PATH = dbPath;
    resetVendorCacheForTests();

    expect(lookupVendorByMac("aa:bb:cc:01:02:03")).toBe("Contoso Wireless");
    expect(lookupVendorByMac("dd-ee-ff-03-04-05")).toBe("Northwind Audio");
  });

  test("returns undefined for unknown prefix", () => {
    // Use a fixture so the result does not depend on a downloaded data/oui.tsv.
    const dbPath = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "oui-db-")), "oui.tsv");
    fs.writeFileSync(dbPath, "AABBCC\tContoso Wireless\n", "utf8");
    process.env.OUI_DB_PATH = dbPath;
    resetVendorCacheForTests();

    expect(lookupVendorByMac("00:00:00:11:22:33")).toBeUndefined();
  });
});
