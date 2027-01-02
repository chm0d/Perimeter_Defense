// The list of all devices. Each row leads to the page about that device.
import { $, el, redraw } from "./dom.js";
import { icon } from "./icons.js";
import { countGroups, deviceLink, filterDevices, iconFor, sortDevices, statusLabel, whereLabel } from "./model.js";

const WEAKEST_DBM = -100;
const SIGNAL_RANGE_DB = 80;

const rows = new Map();
let group = "all";

export function signalBar(rssi) {
  const percent = Math.max(3, Math.min(100, ((rssi - WEAKEST_DBM) / SIGNAL_RANGE_DB) * 100));
  const fill = el("div", `signal-bar-fill ${percent > 65 ? "strong" : percent > 35 ? "medium" : "weak"}`);
  fill.style.width = `${percent}%`;
  return el("div", "signal-bar", el("div", "signal-bar-track", fill), `${rssi} dBm`);
}

function detailLabel(device) {
  const { metadata } = device;
  if (device.protocol === "wifi") return device.security ?? "";
  if (device.protocol === "network") return metadata?.self ? "Runs this dashboard" : metadata?.services ?? "";
  return device.deviceType && device.deviceType !== "Unknown" ? device.deviceType : "";
}

function createRow(key) {
  const name = el("a", "device-link");
  name.href = deviceLink(key);
  const cells = ["", "cell-where", "cell-signal", "cell-detail", "cell-status"].map((className) => el("td", className));
  cells[0].append(name);
  const row = el("tr", "", ...cells);
  row.addEventListener("click", (event) => {
    // The link handles its own clicks, including opening in a new tab
    if (!event.target.closest("a")) name.click();
  });
  rows.set(key, { row, name, cells });
  return rows.get(key);
}

function updateRow({ name, cells }, device, now) {
  const maker = device.vendor || "Unknown maker";
  redraw(name, [device.name, maker, iconFor(device)], () => [
    icon(iconFor(device), device.protocol),
    el("span", "device-text", el("span", "device-name", device.name || "Unnamed"), el("span", "device-maker", maker)),
  ]);
  cells[1].textContent = whereLabel(device) || "-";
  const rssi = device.rssiAvg ?? device.rssi;
  redraw(cells[2], rssi ?? "none", () => [typeof rssi === "number" ? signalBar(rssi) : "-"]);
  cells[3].textContent = detailLabel(device) || "-";
  cells[3].title = cells[3].textContent;
  const status = statusLabel(device, now);
  redraw(cells[4], [device.status, status], () => [el("span", `badge ${device.status}`, status)]);
}

export function setGroup(name) {
  group = name;
}

export function drawTable(all) {
  const counts = countGroups(all);
  for (const button of $("groupFilter").children) {
    button.setAttribute("aria-pressed", String(button.dataset.group === group));
    button.querySelector("span").textContent = counts[button.dataset.group];
  }

  const filter = { group, status: $("statusFilter").value, query: $("searchInput").value };
  const shown = sortDevices(filterDevices(all, filter), $("sortField").value);
  $("emptyState").classList.toggle("hidden", shown.length > 0);
  const keep = new Set(shown.map((device) => device.key));
  const known = new Set(all.map((device) => device.key));
  for (const [key, { row }] of rows) {
    if (!keep.has(key)) row.remove();
    if (!known.has(key)) rows.delete(key);
  }

  // Walk the table alongside the sorted list and only move rows that are out of place
  const now = Date.now();
  let cursor = $("deviceRows").firstElementChild;
  for (const device of shown) {
    const entry = rows.get(device.key) ?? createRow(device.key);
    updateRow(entry, device, now);
    if (entry.row === cursor) cursor = cursor.nextElementSibling;
    else $("deviceRows").insertBefore(entry.row, cursor);
  }
}
