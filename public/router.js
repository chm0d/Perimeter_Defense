// The Router tab. It asks for data only while it is open, because that keeps the
// dashboard signed in to the router.

const REFRESH_MS = 5000;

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

const percent = (value) => (typeof value === "number" ? `${value}%` : "-");

function table(title, headings, rows) {
  const head = element("tr", "", ...headings.map((heading) => element("th", "", heading)));
  const body = rows.map((cells) => element("tr", "", ...cells.map((cell) => element("td", "", cell ?? "-"))));
  return element(
    "section",
    "router-section",
    element("h3", "", `${title} (${rows.length})`),
    element("div", "router-table", element("table", "", element("thead", "", head), element("tbody", "", ...body))),
  );
}

/** Our own Wi-Fi scan knows the real channel; the router only reports "auto". */
function describeRadio(radio, devices) {
  const channel = devices.get(`wifi:${radio.bssid}`)?.channel;
  return channel ? `${radio.label} ch ${channel}` : radio.label;
}

function draw(content, status, devices) {
  const { internet } = status;
  const facts = [
    ["Internet", internet.connected === undefined ? "-" : internet.connected ? "Connected" : "Disconnected"],
    ["Download", formatSpeed(internet.downBps)],
    ["Upload", formatSpeed(internet.upBps)],
    ["Received / sent", `${formatBytes(internet.receivedBytes)} / ${formatBytes(internet.sentBytes)}`],
    ["Processor", percent(status.cpuPercent)],
    ["Memory", percent(status.memoryPercent)],
    ["Uptime", formatUptime(status.uptimeSeconds)],
    ["Firmware", status.firmware || "-"],
  ].map(([label, value]) => element("div", "router-fact", element("span", "card-label", label), element("strong", "", value)));

  const clients = [...status.clients].sort((a, b) => a.name.localeCompare(b.name));
  content.replaceChildren(
    element("div", "router-facts", ...facts),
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

  async function refresh() {
    try {
      const response = await fetch("/api/router");
      const body = await response.json();
      if (!active) return;
      if (response.ok) {
        message.textContent = body.unavailable.length > 0 ? `This router did not provide: ${body.unavailable.join(", ")}.` : "";
        draw(content, body, devices);
      } else {
        message.textContent = body.configured === false
          ? "To see your ASUS router here, run ./radioscope router-login in a terminal on this Mac."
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
