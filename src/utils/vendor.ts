import fs from "node:fs";
import path from "node:path";

const bundledVendors = new Map<string, string>([]);

let cacheLoaded = false;
const externalVendors = new Map<string, string>();

function normalizePrefix(value: string): string | undefined {
  const cleaned = value.toUpperCase().replace(/[^0-9A-F]/g, "");
  if (cleaned.length < 6) {
    return undefined;
  }
  return cleaned.slice(0, 6);
}

function parseVendorFile(content: string): Map<string, string> {
  const out = new Map<string, string>();
  const lines = content.split("\n").map((line) => line.trim());

  for (const line of lines) {
    if (!line || line.startsWith("#")) {
      continue;
    }

    const [prefixRaw, ...vendorParts] = line.split("\t");
    const prefix = prefixRaw ? normalizePrefix(prefixRaw) : undefined;
    const vendor = vendorParts.join("\t").trim();
    if (!prefix || !vendor) {
      continue;
    }
    out.set(prefix, vendor);
  }

  return out;
}

function loadExternalVendorsOnce(): void {
  if (cacheLoaded) {
    return;
  }
  cacheLoaded = true;

  const candidates = [
    process.env.OUI_DB_PATH,
    path.join(process.cwd(), "data", "oui.tsv"),
  ].filter((item): item is string => Boolean(item));

  for (const candidate of candidates) {
    try {
      if (!fs.existsSync(candidate)) {
        continue;
      }
      const content = fs.readFileSync(candidate, "utf8");
      const parsed = parseVendorFile(content);
      for (const [prefix, vendor] of parsed.entries()) {
        externalVendors.set(prefix, vendor);
      }
      if (externalVendors.size > 0) {
        return;
      }
    } catch {
      // Ignore invalid or unreadable optional vendor database files.
    }
  }
}

export function lookupVendorByMac(mac?: string): string | undefined {
  if (!mac) {
    return undefined;
  }
  loadExternalVendorsOnce();
  const prefix = normalizePrefix(mac);
  if (!prefix) {
    return undefined;
  }
  return externalVendors.get(prefix) ?? bundledVendors.get(prefix);
}

export function resetVendorCacheForTests(): void {
  cacheLoaded = false;
  externalVendors.clear();
}
