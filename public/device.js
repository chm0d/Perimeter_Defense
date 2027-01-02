// The page about one device.
import { $, el, redraw } from "./dom.js";
import { table } from "./figures.js";
import { icon } from "./icons.js";
import { GROUPS, deviceFacts, displayName, iconFor, statusLabel } from "./model.js";
import { formatBytes, usageRows } from "./router.js";
import { alertCard } from "./security.js";

let shownKey;
/** What the router knows about the device: undefined while asking. */
let router;

function factGrid(facts) {
  return el("dl", "facts", ...facts.map(([label, value]) => el("div", "fact", el("dt", "", label), el("dd", "", value))));
}

function appTable({ row, apps, appsError }) {
  if (appsError) return [el("p", "note", `Could not get internet use by app: ${appsError}`)];
  if (!apps) return []; // the router does not collect this
  if (apps.length === 0) return [el("p", "note", "No internet use by app in the last 24 hours.")];
  const rows = usageRows(apps, row.downBytes + row.upBytes);
  return [table("Internet use by app, last 24 hours", ["Name", "Downloaded", "Uploaded", "Share"], rows)];
}

function routerFacts() {
  if (router === undefined) return [el("p", "note", "Asking the router...")];
  if (router.error) return [el("p", "note", router.error)];
  const { row } = router;
  if (!row) return [el("p", "note", "The router does not list this device.")];
  return [factGrid([
    ["Connection", row.connection],
    ["Link down / up", row.linkSpeed || "-"],
    ["Downloaded in 24 hours", formatBytes(row.downBytes)],
    ["Uploaded in 24 hours", formatBytes(row.upBytes)],
    ["Share of all internet use", row.share === undefined ? "-" : row.share > 0 && row.share < 1 ? "<1%" : `${Math.round(row.share)}%`],
  ]), ...appTable(router)];
}

/** `lookUp` asks the router about a hardware address, and `changed` is called when it has answered. */
export function drawDevice(key, devices, alerts, lookUp, changed) {
  const device = devices.get(key);
  if (key !== shownKey) {
    shownKey = key;
    router = undefined;
  }
  $("deviceMissing").classList.toggle("hidden", device !== undefined);
  $("devicePanels").classList.toggle("hidden", device === undefined);
  if (!device) return;

  const isNetwork = device.protocol === "network";
  if (isNetwork && router === undefined && !lookUp.pending) {
    lookUp.pending = true;
    lookUp(device.mac)
      .catch((error) => ({ error: error.message }))
      .then((answer) => {
        lookUp.pending = false;
        if (shownKey === key) router = answer;
        changed();
      });
  }

  redraw($("deviceTitle"), [displayName(device), iconFor(device), device.vendor, device.status], () => [
    icon(iconFor(device), device.protocol),
    el("div", "", el("h2", "", displayName(device)), el("p", "note", [GROUPS[device.protocol], device.vendor].filter(Boolean).join(", "))),
    el("span", `badge ${device.status}`, device.status === "active" ? "Here now" : device.status === "lost" ? "Left" : "Not seen just now"),
  ]);
  $("deviceSeen").textContent = device.status === "active" ? "" : `Last seen: ${statusLabel(device, Date.now()).replace("Left ", "")}`;
  const alert = alerts.find((candidate) => device.mac && candidate.id.includes(device.mac));
  redraw($("deviceAlert"), alert && [alert.id, alert.title, alert.detail], () => (alert ? [alertCard(alert)] : []));
  redraw($("deviceFacts"), deviceFacts(device), () => [factGrid(deviceFacts(device))]);
  $("deviceRouterPanel").classList.toggle("hidden", !isNetwork);
  redraw($("deviceRouter"), router ?? "asking", routerFacts);
}
