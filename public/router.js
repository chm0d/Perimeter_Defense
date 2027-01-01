// The Router tab. It asks for data only while it is open, because that keeps the
// dashboard signed in to the router.

const REFRESH_MS = 5000;
// The router needs many requests for these, and the dashboard keeps them for five minutes
const DETAILS_REFRESH_MS = 5 * 60 * 1000;
const MAX_APPS = 10;

function element(tag, className, ...children) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  node.append(...children);
  return node;
}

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

const percent = (value) => (typeof value === "number" ? `${value}%` : "-");

function table(title, headings, rows, count = ` (${rows.length})`) {
  const head = element("tr", "", ...headings.map((heading) => element("th", "", heading)));
  const body = rows.map((cells) => element("tr", "", ...cells.map((cell) => element("td", "", cell ?? "-"))));
  return element(
    "section",
    "router-section",
    element("h3", "", `${title}${count}`),
    element("div", "router-table", element("table", headings.length <= 4 ? "compact" : "", element("thead", "", head), element("tbody", "", ...body))),
  );
}

/** Our own Wi-Fi scan knows the real channel; the router only reports "auto". */
function describeRadio(radio, devices) {
  const channel = devices.get(`wifi:${radio.bssid}`)?.channel;
  return channel ? `${radio.label} ch ${channel}` : radio.label;
}

function section(title, text) {
  return element("section", "router-section", element("h3", "", title), element("p", "router-note", text));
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
  const temperature = details.temperatureC === undefined ? [] : [["Processor temperature", `${details.temperatureC} °C`]];
  const reconnecting = details.reconnecting.map((device) => [
    device.name, `Rejoined Wi-Fi ${device.count} times in 24 hours (last ${device.lastAt})`,
  ]);
  return table("Connection health", ["Item", "Status"], [...links, ...ports, ...temperature, ...reconnecting], "");
}

function drawSettings(settings) {
  const rows = settings.map((setting) => [
    setting.label,
    setting.value,
    setting.risks.length > 0 ? element("span", "router-flag", "Check this") : setting.known ? "OK" : "-",
  ]);
  return table("Security settings", ["Setting", "Now", "Assessment"], rows, "");
}

function drawUsage({ enabled, total, devices, apps }) {
  if (enabled === undefined) return [];
  if (!enabled) {
    return [section("Usage", "To see usage per device and app, turn on Traffic Analyzer in the router. It shares data with Trend Micro.")];
  }
  const totalBytes = total ? total.downBytes + total.upBytes : 0;
  const headings = ["Name", "Downloaded", "Uploaded", "Share"];
  return [
    table("Internet use by device, last 24 hours", headings, usageRows(devices, totalBytes)),
    table("Internet use by app, last 24 hours", headings, usageRows(apps, totalBytes).slice(0, MAX_APPS), ""),
  ];
}

function draw(content, status, devices, details) {
  const { internet } = status;
  const facts = [
    ["Internet", internet.connected === undefined ? "-" : internet.connected ? "Connected" : "Disconnected"],
    ["Download", formatSpeed(internet.downBps)],
    ["Upload", formatSpeed(internet.upBps)],
    ["Received", formatBytes(internet.receivedBytes)],
    ["Sent", formatBytes(internet.sentBytes)],
    ["Processor", percent(status.cpuPercent)],
    ["Memory", percent(status.memoryPercent)],
    ["Uptime", formatUptime(status.uptimeSeconds)],
    ["Firmware", status.firmware || "-"],
  ].map(([label, value]) => element("div", "router-fact", element("span", "card-label", label), element("strong", "", value)));

  const clients = [...status.clients].sort((a, b) => a.name.localeCompare(b.name));
  content.replaceChildren(
    element("div", "router-facts", ...facts),
    ...(details
      ? [drawHealth(status, details), drawSettings(details.settings), ...drawUsage(details.usage)]
      : []),
    table("Mesh units", ["Name", "Model", "Status", "Address", "Radios", "Firmware"], status.nodes.map((node) => [
      node.name, node.model, node.online ? "Online" : "Offline", node.ip,
      node.radios.map((radio) => describeRadio(radio, devices)).join(", ") || "-",
      node.updateAvailable ? `${node.firmware} (update available)` : node.firmware,
    ])),
    table("Wi-Fi networks", ["Name", "Band", "Security", "Type"], status.networks.map((network) => [
      network.ssid, network.band, network.security, network.guest ? "Guest" : "Main",
    ])),
    table("Connected devices", ["Name", "Address", "Connection", "Signal", "Link down / up", "Connected to"], clients.map((client) => [
      client.guest ? `${client.name} (guest)` : client.name,
      client.ip || client.mac,
      client.connection,
      client.rssi ? `${client.rssi} dBm` : "-",
      client.downMbps || client.upMbps ? `${client.downMbps ?? "-"} / ${client.upMbps ?? "-"} Mbps` : "-",
      client.node ?? "-",
    ])),
  );
}

/** Returns a function that turns updates on or off. */
export function createRouterView(message, content, devices) {
  let active = false;
  let timer;
  let details;
  let detailsAt = 0;
  let detailsMessage = "";

  async function loadDetails() {
    if (Date.now() - detailsAt < DETAILS_REFRESH_MS) return;
    detailsAt = Date.now();
    if (!details) detailsMessage = "Collecting usage, connection health and security settings...";
    try {
      const response = await fetch("/api/router/details");
      const body = await response.json();
      if (!response.ok) throw new Error(body.error);
      details = body;
      detailsMessage = "";
    } catch (error) {
      detailsMessage = `Could not update usage, health and security settings: ${error.message}`;
      detailsAt = Date.now() - DETAILS_REFRESH_MS + 30_000; // try again in half a minute
    }
  }

  async function refresh() {
    try {
      const response = await fetch("/api/router");
      const body = await response.json();
      if (!active) return;
      if (response.ok) {
        void loadDetails();
        const unavailable = [...body.unavailable, ...(details?.unavailable ?? [])];
        const missing = unavailable.length > 0 ? `This router did not provide: ${unavailable.join(", ")}.` : "";
        message.textContent = [detailsMessage, missing].filter(Boolean).join(" ");
        draw(content, body, devices, details);
      } else {
        message.textContent = body.configured === false
          ? "To see your ASUS router here, run ./perimeter-defense router-login in a terminal on this Mac."
          : body.error;
        content.replaceChildren();
        if (response.status === 403) return; // will not change while this page is open
      }
    } catch {
      message.textContent = "Could not reach the dashboard. Trying again.";
    }
    if (active) timer = setTimeout(refresh, REFRESH_MS);
  }

  return (on) => {
    if (on === active) return;
    active = on;
    clearTimeout(timer);
    if (on) refresh();
  };
}
