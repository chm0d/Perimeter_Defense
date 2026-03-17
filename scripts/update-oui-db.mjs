#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";

const SOURCE_URL = "https://standards-oui.ieee.org/oui/oui.csv";
const OUTPUT_PATH = path.join(process.cwd(), "data", "oui.tsv");

function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = "";
  let quoted = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    const next = text[i + 1];

    if (quoted) {
      if (ch === '"' && next === '"') {
        field += '"';
        i += 1;
        continue;
      }
      if (ch === '"') {
        quoted = false;
        continue;
      }
      field += ch;
      continue;
    }

    if (ch === '"') {
      quoted = true;
      continue;
    }
    if (ch === ",") {
      row.push(field);
      field = "";
      continue;
    }
    if (ch === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
      continue;
    }
    if (ch === "\r") {
      continue;
    }
    field += ch;
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  return rows;
}

function normalizePrefix(value) {
  const cleaned = value.toUpperCase().replace(/[^0-9A-F]/g, "");
  if (cleaned.length < 6) {
    return undefined;
  }
  return cleaned.slice(0, 6);
}

async function main() {
  const response = await fetch(SOURCE_URL);
  if (!response.ok) {
    throw new Error(`Failed to download ${SOURCE_URL} (${response.status})`);
  }

  const csv = await response.text();
  const rows = parseCsv(csv);
  if (rows.length < 2) {
    throw new Error("Unexpected OUI CSV format.");
  }

  const header = rows[0].map((item) => item.trim().toLowerCase());
  const assignmentIndex = header.indexOf("assignment");
  const orgIndex = header.indexOf("organization name");

  if (assignmentIndex < 0 || orgIndex < 0) {
    throw new Error("Required columns not found in OUI CSV.");
  }

  const map = new Map();
  for (let i = 1; i < rows.length; i += 1) {
    const row = rows[i];
    const assignment = row[assignmentIndex];
    const organization = row[orgIndex]?.trim();
    const prefix = assignment ? normalizePrefix(assignment) : undefined;
    if (!prefix || !organization) {
      continue;
    }
    map.set(prefix, organization);
  }

  const lines = [...map.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([prefix, vendor]) => `${prefix}\t${vendor}`);

  fs.mkdirSync(path.dirname(OUTPUT_PATH), { recursive: true });
  fs.writeFileSync(OUTPUT_PATH, `${lines.join("\n")}\n`, "utf8");
  console.log(`Wrote ${lines.length} OUI entries to ${OUTPUT_PATH}`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
