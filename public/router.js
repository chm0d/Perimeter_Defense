// The router's own figures. They are asked for only while they are shown, because that
// keeps the dashboard signed in to the router.
import { $, el, redraw } from "./dom.js";
import { deviceLink } from "./model.js";

const REFRESH_MS = 5000;
// The router needs many requests for these, and the dashboard keeps them for five minutes
const DETAILS_REFRESH_MS = 5 * 60 * 1000;
const DETAILS_RETRY_MS = 30 * 1000;
const MAX_APPS = 10;
const MAX_DEVICES = 10;

export function formatSpeed(bitsPerSecond) {
  if (typeof bitsPerSecond !== "number") return "-";
  if (bitsPerSecond >= 1e6) return `${(bitsPerSecond / 1e6).toFixed(1)} Mbps`;
  return `${Math.round(bitsPerSecond / 1e3)} kbps`;
}

export function formatBytes(bytes) {
  if (typeof bytes !== "number") return "-";
  const units = ["B", "KB", "MB", "GB", "TB"];
  const unit = Math.min(units.length - 1, Math.floor(Math.log10(Math.max(bytes, 1)) / 3));
  return `${(bytes / 1000 ** unit).toFixed(unit > 1 ? 1 : 0)} ${units[unit]}`;
}

export function formatUptime(seconds) {
  if (typeof seconds !== "number") return "-";
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  return days > 0 ? `${days}d ${hours}h` : `${hours}h ${Math.floor((seconds % 3600) / 60)}m`;
}

export function signalQuality(rssi) {
  if (rssi >= -55) return "Excellent";
  if (rssi >= -67) return "Good";
  return rssi >= -78 ? "Fair" : "Weak";
}

/** Table rows of name, downloaded, uploaded and share of the total, biggest first. */
export function usageRows(items, totalBytes) {
  const size = (item) => item.downBytes + item.upBytes;
  return items
    .filter((item) => size(item) > 0)
    .sort((a, b) => size(b) - size(a))
    .map((item) => {
      const share = totalBytes > 0 ? (size(item) / totalBytes) * 100 : undefined;
      return [
        item.name, formatBytes(item.downBytes), formatBytes(item.upBytes),
        share === undefined ? "-" : share < 1 ? "<1%" : `${Math.round(share)}%`,
      ];
    });
}

/** One row per device: how it is connected, joined with what it used. Heaviest users first. */
export function deviceRows(clients, usage) {
  const used = new Map((usage?.devices ?? []).map((device) => [device.mac, device]));
  const online = new Set(clients.map((client) => client.mac));
  const total = usage?.total ? usage.total.downBytes + usage.total.upBytes : 0;
  const size = (device) => (device ? device.downBytes + device.upBytes : 0);
  const row = (mac, name, connection, linkSpeed) => ({
    mac, name, connection, linkSpeed,
    downBytes: used.get(mac)?.downBytes,
    upBytes: used.get(mac)?.upBytes,
    share: usage ? (total > 0 ? (size(used.get(mac)) / total) * 100 : 0) : undefined,
  });
  const connected = clients.map((client) => {
    const place = client.node ? `${client.connection} to ${client.node}` : client.connection;
    const quality = client.rssi ? `, ${signalQuality(client.rssi).toLowerCase()}` : "";
    const speed = client.downMbps || client.upMbps ? `${client.downMbps ?? "-"} / ${client.upMbps ?? "-"} Mbps` : "";
    return row(client.mac, client.guest ? `${client.name} (guest)` : client.name, place + quality, speed);
  });
  const gone = [...used.values()]
    .filter((device) => !online.has(device.mac) && size(device) > 0)
    .map((device) => row(device.mac, device.name, "Not connected", ""));
  return [...connected, ...gone].sort((a, b) => (b.share ?? 0) - (a.share ?? 0) || a.name.localeCompare(b.name));
}

const percent = (value) => (typeof value === "number" ? `${value}%` : "-");

function table(title, headings, rows, count = ` (${rows.length})`) {
  const head = el("tr", "", ...headings.map((heading) => el("th", "", heading)));
  const body = rows.map((cells) => el("tr", "", ...cells.map((cell) => el("td", "", cell ?? "-"))));
  return el(
    "section",
    "router-section",
    el("h3", "", `${title}${count}`),
    el("div", "router-table", el("table", headings.length <= 4 ? "compact" : "", el("thead", "", head), el("tbody", "", ...body))),
  );
}

/** Our own Wi-Fi scan knows the real channel; the router only reports "auto". */
function describeRadio(radio, devices) {
  const channel = devices.get(`wifi:${radio.bssid}`)?.channel;
  return channel ? `${radio.label} ch ${channel}` : radio.label;
}

function section(title, text) {
  return el("section", "router-section", el("h3", "", title), el("p", "router-note", text));
}

function describePort(port) {
  if (port.connected === undefined) return "Unknown";
  if (!port.connected) return "Nothing connected";
  return port.mbps >= 1000 ? `${port.mbps / 1000} Gbps` : `${port.mbps} Mbps`;
}

function drawHealth(status, details) {
  const links = status.nodes
    .filter((node) => node.uplinkRssi)
    .map((node) => [`Mesh link to ${node.name}`, `${signalQuality(node.uplinkRssi)} (${node.uplinkRssi} dBm)`]);
  const ports = details.ports.map((port) => [`${port.name} port`, describePort(port)]);
  const reconnecting = details.reconnecting.map((device) => [
    device.name, `Rejoined Wi-Fi ${device.count} times in 24 hours (last ${device.lastAt})`,
  ]);
  return table("Connection health", ["Item", "Status"], [...links, ...ports, ...reconnecting], "");
}

function drawSettings(settings) {
  const rows = settings.map((setting) => [
    setting.label,
    setting.value,
    setting.risks.length > 0 ? el("span", "router-flag", "Check this") : setting.known ? "OK" : "-",
  ]);
  return table("Security settings", ["Setting", "Now", "Assessment"], rows, "");
}

function shareBar(share) {
  const fill = el("div", "signal-bar-fill strong");
  fill.style.width = `${share}%`;
  const text = share === 0 ? "0%" : share < 1 ? "<1%" : `${Math.round(share)}%`;
  return el("div", "signal-bar", el("div", "signal-bar-track", fill), text);
}

function facts(items) {
  return el("div", "router-facts", ...items.map(([label, value]) =>
    el("div", "router-fact", el("span", "card-label", label), el("strong", "", value)),
  ));
}

function drawTraffic({ internet }) {
  return [facts([
    ["Internet", internet.connected === undefined ? "-" : internet.connected ? "Connected" : "Disconnected"],
    ["Download", formatSpeed(internet.downBps)],
    ["Upload", formatSpeed(internet.upBps)],
    ["Received", formatBytes(internet.receivedBytes)],
    ["Sent", formatBytes(internet.sentBytes)],
  ])];
}

function drawLoad(status, details) {
  return [facts([
    ["Processor", percent(status.cpuPercent)],
    ["Memory", percent(status.memoryPercent)],
    ["Temperature", details?.temperatureC === undefined ? "-" : `${details.temperatureC} °C`],
    ["Uptime", formatUptime(status.uptimeSeconds)],
    ["Firmware", status.firmware || "-"],
  ])];
}

/** Connection and internet use of every device. */
function drawClients(rows, usage, showAll, toggle, links) {
  const shown = showAll ? rows : rows.slice(0, MAX_DEVICES);
  const list = table(
    usage ? "Devices and their internet use, last 24 hours" : "Connected devices",
    ["Name", ...(usage ? ["Downloaded", "Uploaded", "Share"] : []), "Connection", "Link down / up"],
    shown.map((row) => [
      links.has(row.mac) ? Object.assign(el("a", "text-link", row.name), { href: links.get(row.mac) }) : row.name,
      ...(usage ? [formatBytes(row.downBytes), formatBytes(row.upBytes), shareBar(row.share)] : []),
      row.connection, row.linkSpeed || "-",
    ]),
    ` (${rows.length})`,
  );
  if (rows.length > MAX_DEVICES) {
    const button = el("button", "button", showAll ? "Show fewer" : `Show all ${rows.length}`);
    button.type = "button";
    button.addEventListener("click", toggle);
    list.append(button);
  }
  return [list];
}

function drawApps({ enabled, total, apps }) {
  if (enabled === undefined) return [];
  if (!enabled) {
    return [section("Internet use", "To see use per device and app, turn on Traffic Analyzer in the router. It shares data with Trend Micro.")];
  }
  const rows = usageRows(apps, total ? total.downBytes + total.upBytes : 0).slice(0, MAX_APPS);
  return [table("Internet use by app, last 24 hours", ["Name", "Downloaded", "Uploaded", "Share"], rows, "")];
}

async function getJson(path) {
  const response = await fetch(path).catch(() => {
    throw new Error("Could not reach the dashboard.");
  });
  const body = await response.json();
  if (response.ok) return body;
  const text = body.configured === false
    ? "To see your ASUS router here, run ./perimeter-defense router-login in a terminal on the computer running this dashboard."
    : body.error;
  throw Object.assign(new Error(text), { forbidden: response.status === 403 });
}

/** Figures from the router, shown by section ("usage" or "health"), and looked up by device. */
export function createRouterView(devices) {
  let shown;
  let timer;
  let status;
  let details;
  let detailsDue = 0;
  let detailsError = "";
  let collecting;
  let showAll = false;

  function draw() {
    if (!status) return;
    const usage = details?.usage.enabled ? details.usage : undefined;
    if (shown === "usage") {
      const rows = deviceRows(status.clients, usage);
      const links = new Map(rows.filter((row) => devices.has(`network:${row.mac}`)).map((row) => [row.mac, deviceLink(`network:${row.mac}`)]));
      const toggle = () => {
        showAll = !showAll;
        draw();
      };
      redraw($("routerTraffic"), status.internet, () => drawTraffic(status));
      redraw($("routerClients"), [rows, showAll, [...links]], () => drawClients(rows, usage, showAll, toggle, links));
      if (details) redraw($("routerApps"), details.usage, () => drawApps(details.usage));
    } else {
      const nodes = status.nodes.map((node) => [
        node.name, node.model, node.online ? "Online" : "Offline", node.ip,
        node.radios.map((radio) => describeRadio(radio, devices)).join(", ") || "-",
        node.updateAvailable ? `${node.firmware} (update available)` : node.firmware,
      ]);
      const networks = status.networks.map((network) => [network.ssid, network.band, network.security, network.guest ? "Guest" : "Main"]);
      redraw($("routerLoad"), [status.cpuPercent, status.memoryPercent, status.uptimeSeconds, details?.temperatureC], () => drawLoad(status, details));
      redraw($("routerNetworks"), networks, () => [table("Wi-Fi networks", ["Name", "Band", "Security", "Type"], networks, "")]);
      redraw($("routerNodes"), nodes, () => [table("Mesh units", ["Name", "Model", "Status", "Address", "Radios", "Firmware"], nodes, "")]);
      if (details) {
        redraw($("routerSettings"), details.settings, () => [drawSettings(details.settings)]);
        redraw($("routerHealth"), [status.nodes, details.ports, details.reconnecting], () => [drawHealth(status, details)]);
      }
    }
  }

  /** Collects the slower figures, unless the ones we have are recent. */
  function loadDetails() {
    if (Date.now() < detailsDue) return details ? Promise.resolve() : Promise.reject(new Error(detailsError));
    collecting ??= getJson("/api/router/details")
      .then((body) => {
        details = body;
        detailsDue = Date.now() + DETAILS_REFRESH_MS;
        detailsError = "";
      })
      .catch((error) => {
        detailsDue = Date.now() + DETAILS_RETRY_MS;
        detailsError = error.message;
        throw error;
      })
      .finally(() => (collecting = undefined));
    return collecting;
  }

  function describeState() {
    if (detailsError) return `Could not update usage, health and security settings: ${detailsError}`;
    if (!details) return "Collecting usage, connection health and security settings...";
    const missing = [...status.unavailable, ...details.unavailable];
    return missing.length > 0 ? `This router did not provide: ${missing.join(", ")}.` : "";
  }

  async function refresh() {
    let retry = true;
    try {
      status = await getJson("/api/router");
      loadDetails().then(draw, () => {}); // describeState reports failures
      $("routerMessage").textContent = describeState();
    } catch (error) {
      $("routerMessage").textContent = error.message;
      retry = !error.forbidden; // that will not change while this page is open
    }
    $("routerFigures").classList.toggle("hidden", !status);
    draw();
    clearTimeout(timer);
    if (shown && retry) timer = setTimeout(refresh, REFRESH_MS);
  }

  return {
    /** Starts showing a section, or stops asking the router when there is none. */
    show(section) {
      const wasShown = shown;
      shown = section;
      if (!section) clearTimeout(timer);
      else if (wasShown) draw();
      else refresh();
    },
    async lookUp(mac) {
      const [body] = await Promise.all([getJson("/api/router"), loadDetails()]);
      status = body;
      return deviceRows(status.clients, details.usage.enabled ? details.usage : undefined).find((row) => row.mac === mac);
    },
  };
}
