import { createRouterView } from "./router.js";
import { RADAR_MAX_METERS, estimateDistance, radarFraction } from "./signal.js";

const socketUrl = `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws`;

const $ = (id) => document.getElementById(id);
const connectionState = $("connectionState");
const scannerState = $("scannerState");
const scannerAlerts = $("scannerAlerts");
const rowsRoot = $("deviceRows");
const emptyState = $("emptyState");
const statTotalSeen = $("statTotalSeen");
const statActiveCount = $("statActiveCount");
const statStrongest = $("statStrongest");
const statNew = $("statNew");
const searchInput = $("searchInput");
const statusFilter = $("statusFilter");
const sortField = $("sortField");
const tableShell = document.querySelector(".table-shell");
const tableControls = $("tableControls");
const proximityView = $("proximityView");
const radarView = $("radarView");
const routerView = $("routerView");
const securityView = $("securityView");
const securityCount = $("securityCount");
const securitySummary = $("securitySummary");
const securityList = $("securityList");
const radarCanvas = $("radarCanvas");
const radarDevices = $("radarDevices");
const radarSidebar = $("radarSidebar");
const proximityList = $("proximityList");
const tabButtons = [...document.querySelectorAll(".tab")];

const devices = new Map();
const rows = new Map();
const showRouter = createRouterView($("routerMessage"), $("routerContent"), devices);
let visibleTab = "all";
let queuedRender = false;

// ---- Helpers ----

function formatTime(ts) {
  if (!ts) return "-";
  return new Date(ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

function signalStrength(rssi) {
  if (typeof rssi !== "number") return { pct: 0, cls: "weak" };
  // Map -100..-20 → 0..100
  const pct = Math.max(0, Math.min(100, ((rssi + 100) / 80) * 100));
  const cls = pct > 65 ? "strong" : pct > 35 ? "medium" : "weak";
  return { pct, cls };
}

function signalLabel(device) {
  const v = device.rssiAvg ?? device.rssi;
  return typeof v === "number" ? `${v} dBm` : "-";
}

function detailLabel(device) {
  if (device.protocol === "wifi") {
    return [device.channel ? `Ch ${device.channel}` : "", device.band, device.security, device.vendor].filter(Boolean).join(" / ") || "-";
  }
  if (device.protocol === "network") {
    return [device.metadata?.self ? "This computer" : "", device.metadata?.ip, device.metadata?.interface, device.vendor, device.metadata?.services, device.metadata?.privateMac ? "Private address" : ""].filter(Boolean).join(" / ") || "-";
  }
  return [device.vendor, device.deviceType, typeof device.connectable === "boolean" ? (device.connectable ? "Connectable" : "Passive") : ""].filter(Boolean).join(" / ") || "-";
}

function distanceLabel(m) {
  if (m == null) return "?";
  if (m < 0.5) return "<0.5m";
  if (m < 10) return m.toFixed(1) + "m";
  return Math.round(m) + "m";
}

function hashCode(str) {
  let h = 0;
  for (let i = 0; i < str.length; i++) h = (Math.imul(31, h) + str.charCodeAt(i)) | 0;
  return Math.abs(h);
}

const CATEGORY_ICONS = {
  "Router/AP": "AP", "Phone/Tablet": "PH", Computer: "PC", Audio: "AU",
  Peripheral: "IO", Wearable: "WR", IoT: "HM",
  Headphones: "AU", Keyboard: "KB", Mouse: "MS",
  "Magic Trackpad": "TP", Unknown: "?",
};

function escapeHtml(s) {
  const d = document.createElement("div");
  d.textContent = s;
  return d.innerHTML;
}

// ---- Table rendering ----

function createRow(device) {
  const tr = document.createElement("tr");
  tr.dataset.key = device.key;
  tr.innerHTML = "<td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td>";
  rows.set(device.key, tr);
  return tr;
}

function patchRow(tr, device) {
  if (tr.dataset.updatedAt === String(device.updatedAt)) return;
  const c = tr.children;
  const pClass = device.protocol === "wifi" ? "wifi" : device.protocol === "network" ? "net" : "bt";
  const protoLabel = device.protocol === "wifi" ? "WiFi" : device.protocol === "network" ? "NET" : "BT";
  c[0].innerHTML = `<span class="proto-badge ${pClass}"><span class="proto-dot"></span>${protoLabel}</span>`;
  c[1].textContent = device.name || "Unnamed";
  c[2].className = "cell-dim";
  c[2].textContent = device.mac || device.id;
  const sig = signalStrength(device.rssiAvg ?? device.rssi);
  c[3].innerHTML = `<div class="signal-bar"><div class="signal-bar-track"><div class="signal-bar-fill ${sig.cls}" style="width:${sig.pct}%"></div></div><span class="cell-dim">${signalLabel(device)}</span></div>`;
  c[4].className = "cell-dim";
  c[4].textContent = detailLabel(device);
  c[5].innerHTML = `<span class="badge ${device.status}">${device.status}</span>`;
  c[6].className = "cell-dim";
  c[6].textContent = formatTime(device.lastSeen);
  c[7].className = "cell-dim";
  c[7].textContent = String(device.seenCount);
  tr.dataset.updatedAt = String(device.updatedAt);
}

// ---- Stats ----

function updateStats(stats) {
  statTotalSeen.textContent = String(stats.totalSeen ?? 0);
  statActiveCount.textContent = String(stats.activeCount ?? 0);
  const w = typeof stats.strongestWifiRssi === "number" ? `W ${stats.strongestWifiRssi}` : "W -";
  const b = typeof stats.strongestBluetoothRssi === "number" ? `B ${stats.strongestBluetoothRssi}` : "B -";
  statStrongest.textContent = `${w} / ${b} dBm`;
  statNew.textContent = String(stats.newLast5Min ?? 0);
}

let shownAlerts = "";

function renderScannerAlerts(scanners) {
  // Scanners start out unhealthy with no error until their first scan finishes
  const problems = scanners.filter((s) => s.lastError);
  const key = JSON.stringify(problems.map((s) => [s.protocol, s.healthy, s.lastError]));
  if (key === shownAlerts) return;
  shownAlerts = key;
  scannerAlerts.replaceChildren(...problems.map((s) => {
    const alert = document.createElement("p");
    alert.className = `scanner-alert ${s.healthy ? "degraded" : "failed"}`;
    const label = { wifi: "Wi-Fi", bluetooth: "Bluetooth", network: "Network" }[s.protocol] ?? s.protocol;
    alert.textContent = `${label} ${s.healthy ? "limited" : "unavailable"}: ${s.lastError}`;
    return alert;
  }));
}

function updateScannerState(scanners) {
  const parts = (scanners || []).map((s) => {
    const st = !s.healthy ? "err" : s.lastError ? "degraded" : "ok";
    return `${s.protocol}:${s.source}:${st}[${s.lastCount}]`;
  });
  scannerState.textContent = parts.join("  ") || "awaiting scan...";

  renderScannerAlerts(scanners || []);

  const healthy = (scanners || []).filter((s) => s.healthy).length;
  if (healthy > 0) {
    connectionState.innerHTML = '<span class="pulse-dot"></span>Live';
    connectionState.className = "connection ok";
  } else {
    connectionState.innerHTML = '<span class="pulse-dot"></span>No feed';
    connectionState.className = "connection warn";
  }
}

// ---- Security ----

const SEVERITY_LABELS = { high: "High", medium: "Medium", notice: "Notice" };
let shownSecurity = "";

function element(tag, className, text) {
  const node = document.createElement(tag);
  node.className = className;
  node.textContent = text;
  return node;
}

async function trustAlert(alert, button, message) {
  button.disabled = true;
  try {
    const response = await fetch("/api/security/trust", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: alert.id }),
    });
    if (response.ok) return; // the live feed removes it from the list
    message.textContent = (await response.json()).error;
  } catch {
    message.textContent = "Could not reach the dashboard. Try again.";
  }
  button.disabled = false;
}

function createAlertCard(alert) {
  const card = element("article", `security-alert ${alert.severity}`, "");
  const body = element("div", "security-body", "");
  const message = element("p", "security-message", "");
  const button = element("button", "trust-button", alert.kind === "new-device" ? "I know this device" : "This is expected");
  button.type = "button";
  button.addEventListener("click", () => trustAlert(alert, button, message));
  body.append(
    element("h3", "security-title", alert.title),
    element("p", "security-detail", alert.detail),
    element("p", "security-time", `First seen ${new Date(alert.firstSeen).toLocaleString()}`),
    message,
  );
  card.append(element("span", "severity", SEVERITY_LABELS[alert.severity]), body, button);
  return card;
}

function updateSecurity(security) {
  const alerts = security?.alerts ?? [];
  const learningUntil = security?.learningUntil;
  // Leave the cards alone unless something visible changed, so buttons stay clickable
  const key = JSON.stringify([learningUntil, alerts.map((a) => [a.id, a.title, a.detail])]);
  if (key === shownSecurity) return;
  shownSecurity = key;

  securityCount.textContent = String(alerts.length);
  securityCount.className = `tab-count ${alerts[0]?.severity ?? "hidden"}`;
  const learning = learningUntil ? `Learning what is normal until ${formatTime(learningUntil)}; new devices are accepted until then. ` : "";
  securitySummary.textContent = learning + (alerts.length ? "Check each item, and mark the ones you recognise." : "Nothing suspicious found.");
  securityList.replaceChildren(...alerts.map(createAlertCard));
}

// ---- Sorting / Filtering ----

function bySort(key, list) {
  const arr = [...list];
  if (key === "name") return arr.sort((a, b) => a.name.localeCompare(b.name));
  if (key === "rssi") return arr.sort((a, b) => (b.rssiAvg ?? b.rssi ?? -999) - (a.rssiAvg ?? a.rssi ?? -999));
  if (key === "seenCount") return arr.sort((a, b) => b.seenCount - a.seenCount);
  // Devices from one scan share a timestamp; the name keeps their order steady
  return arr.sort((a, b) => b.lastSeen - a.lastSeen || a.name.localeCompare(b.name));
}

function matchesFilters(device) {
  if (visibleTab !== "all" && device.protocol !== visibleTab) return false;
  const ss = statusFilter.value;
  if (ss !== "all" && device.status !== ss) return false;
  const q = searchInput.value.trim().toLowerCase();
  if (!q) return true;
  return [device.name, device.id, device.mac, device.vendor, device.deviceType, device.security, device.channel, device.band, device.metadata?.ip, device.metadata?.services]
    .filter(Boolean).join(" ").toLowerCase().includes(q);
}

// ---- Canvas Radar ----

const RADAR_MARGIN_PX = 8;
const RADAR_RINGS_METERS = [3, 6, 9, RADAR_MAX_METERS];
const SWEEP_RADIANS_PER_MS = 0.0009;

let radarAnimFrame = null;

function radarRadius(size) {
  return size / 2 - RADAR_MARGIN_PX;
}

// The grid never changes, so it is drawn once and copied on every frame.
function drawRadarGrid(size, dpr) {
  const grid = document.createElement("canvas");
  grid.width = grid.height = size * dpr;
  const ctx = grid.getContext("2d");
  ctx.scale(dpr, dpr);
  const c = size / 2, r = radarRadius(size);

  ctx.fillStyle = "#0c1018";
  ctx.beginPath();
  ctx.arc(c, c, r, 0, Math.PI * 2);
  ctx.fill();

  ctx.lineWidth = 1;
  ctx.font = "10px JetBrains Mono, monospace";
  ctx.textAlign = "center";
  for (const meters of RADAR_RINGS_METERS) {
    const ringRadius = r * radarFraction(meters);
    ctx.strokeStyle = "rgba(34, 211, 167, 0.1)";
    ctx.beginPath();
    ctx.arc(c, c, ringRadius, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = "rgba(34, 211, 167, 0.3)";
    ctx.fillText(`${meters}m${meters === RADAR_MAX_METERS ? "+" : ""}`, c, c - ringRadius + 13);
  }

  ctx.strokeStyle = "rgba(34, 211, 167, 0.06)";
  ctx.beginPath();
  ctx.moveTo(c - r, c); ctx.lineTo(c + r, c);
  ctx.moveTo(c, c - r); ctx.lineTo(c, c + r);
  ctx.stroke();

  for (const [radius, color] of [[6, "rgba(34, 211, 167, 0.2)"], [3, "#22d3a7"]]) {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(c, c, radius, 0, Math.PI * 2);
    ctx.fill();
  }
  return grid;
}

function drawRadarFrame(ctx, grid, size, angle) {
  const c = size / 2, r = radarRadius(size);
  ctx.clearRect(0, 0, size, size);
  ctx.drawImage(grid, 0, 0, size, size);

  const sweep = ctx.createConicGradient(angle, c, c);
  sweep.addColorStop(0, "rgba(34, 211, 167, 0.12)");
  sweep.addColorStop(0.08, "rgba(34, 211, 167, 0.0)");
  sweep.addColorStop(1, "rgba(34, 211, 167, 0.0)");
  ctx.fillStyle = sweep;
  ctx.beginPath();
  ctx.arc(c, c, r, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = "rgba(34, 211, 167, 0.5)";
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(c, c);
  ctx.lineTo(c + r * Math.cos(angle), c + r * Math.sin(angle));
  ctx.stroke();
}

function startRadarAnimation() {
  if (radarAnimFrame) return;
  const ctx = radarCanvas.getContext("2d");
  let size = 0;
  let grid;

  function loop(time) {
    // Resize with the layout, so dots and rings stay aligned
    if (radarCanvas.clientWidth !== size && radarCanvas.clientWidth > 0) {
      const dpr = window.devicePixelRatio || 1;
      size = radarCanvas.clientWidth;
      radarCanvas.width = radarCanvas.height = size * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      grid = drawRadarGrid(size, dpr);
      scheduleRender();
    }
    if (grid) drawRadarFrame(ctx, grid, size, (time * SWEEP_RADIANS_PER_MS) % (Math.PI * 2));
    radarAnimFrame = requestAnimationFrame(loop);
  }
  radarAnimFrame = requestAnimationFrame(loop);
}

function stopRadarAnimation() {
  if (radarAnimFrame) {
    cancelAnimationFrame(radarAnimFrame);
    radarAnimFrame = null;
  }
}

// ---- Proximity rendering ----

function getActiveDevicesWithSignal() {
  return [...devices.values()]
    .filter((d) => d.status === "active" && (typeof d.rssiAvg === "number" || typeof d.rssi === "number"))
    .sort((a, b) => (estimateDistance(a) ?? 999) - (estimateDistance(b) ?? 999));
}

function renderProximity() {
  const active = getActiveDevicesWithSignal();
  proximityList.innerHTML = "";

  if (active.length === 0) {
    proximityList.innerHTML = '<div class="prox-empty">No active devices with signal data.</div>';
    return;
  }

  for (const device of active) {
    const dist = estimateDistance(device);
    const rssi = device.rssiAvg ?? device.rssi;
    const pClass = device.protocol === "wifi" ? "wifi" : device.protocol === "network" ? "net" : "bt";
    const icon = CATEGORY_ICONS[device.deviceType] || CATEGORY_ICONS.Unknown;
    const barPct = Math.max(5, Math.min(100, ((rssi + 100) / 80) * 100));

    const item = document.createElement("div");
    item.className = "prox-item";
    item.innerHTML = `
      <div class="prox-icon ${pClass}">${escapeHtml(icon)}</div>
      <div class="prox-info">
        <div class="prox-name">${escapeHtml(device.name || "Unnamed")}</div>
        <div class="prox-meta">${escapeHtml(device.vendor || "")}${device.deviceType && device.deviceType !== "Unknown" ? " / " + escapeHtml(device.deviceType) : ""}</div>
      </div>
      <div class="prox-distance">
        <div class="prox-dist-value">${escapeHtml(distanceLabel(dist))}</div>
        <div class="prox-dist-signal">${rssi} dBm</div>
      </div>
      <div class="prox-bar-wrap"><div class="prox-bar ${pClass}" style="width:${barPct}%"></div></div>`;
    proximityList.appendChild(item);
  }
}

// ---- Radar rendering ----

function renderRadar() {
  const active = getActiveDevicesWithSignal();

  // Position dots
  const existingDots = new Map();
  for (const dot of radarDevices.children) existingDots.set(dot.dataset.key, dot);
  const activeKeys = new Set(active.map((d) => d.key));
  for (const [key, dot] of existingDots) {
    if (!activeKeys.has(key)) dot.remove();
  }

  const size = radarDevices.clientWidth || 1;
  const edgePct = (radarRadius(size) / size) * 100;
  for (const device of active) {
    const dist = estimateDistance(device);
    const radiusPct = radarFraction(dist) * edgePct;
    const angle = (hashCode(device.key) % 360) * (Math.PI / 180);
    const cx = 50 + radiusPct * Math.cos(angle);
    const cy = 50 + radiusPct * Math.sin(angle);

    let dot = existingDots.get(device.key);
    if (!dot) {
      dot = document.createElement("div");
      dot.className = `radar-dot ${device.protocol === "wifi" ? "wifi" : device.protocol === "network" ? "net" : "bt"}`;
      dot.dataset.key = device.key;
      dot.innerHTML = '<span class="radar-tooltip"></span>';
      radarDevices.appendChild(dot);
    }

    dot.style.left = cx + "%";
    dot.style.top = cy + "%";
    dot.querySelector(".radar-tooltip").textContent =
      `${device.name}  ${distanceLabel(dist)}  ${device.rssiAvg ?? device.rssi} dBm`;
  }

  // Sidebar list
  radarSidebar.innerHTML = "";
  for (const device of active) {
    const dist = estimateDistance(device);
    const pClass = device.protocol === "wifi" ? "wifi" : device.protocol === "network" ? "net" : "bt";
    const div = document.createElement("div");
    div.className = "rsb-item";
    div.innerHTML = `<span class="rsb-dot ${pClass}"></span><span class="rsb-name">${escapeHtml(device.name || "Unnamed")}</span><span class="rsb-dist">${escapeHtml(distanceLabel(dist))}</span>`;
    radarSidebar.appendChild(div);
  }
}

// ---- Main render ----

function render() {
  queuedRender = false;

  if (visibleTab === "proximity") { renderProximity(); return; }
  if (visibleTab === "radar") { renderRadar(); return; }
  if (visibleTab === "security" || visibleTab === "router") return; // drawn when its data changes

  const filtered = bySort(sortField.value, [...devices.values()].filter(matchesFilters));
  emptyState.classList.toggle("hidden", filtered.length !== 0);

  const keepKeys = new Set(filtered.map((d) => d.key));
  for (const [key, tr] of rows.entries()) {
    if (!keepKeys.has(key)) tr.remove();
    if (!devices.has(key)) rows.delete(key);
  }

  // Walk the table alongside the sorted list and only move rows that are out of place
  let cursor = rowsRoot.firstElementChild;
  for (const device of filtered) {
    const tr = rows.get(device.key) || createRow(device);
    patchRow(tr, device);
    if (tr === cursor) {
      cursor = cursor.nextElementSibling;
    } else {
      rowsRoot.insertBefore(tr, cursor);
    }
  }
}

function scheduleRender() {
  if (queuedRender) return;
  queuedRender = true;
  requestAnimationFrame(render);
}

// ---- WebSocket ----

function handlePayload(payload) {
  if (payload.type === "snapshot") {
    devices.clear();
    for (const d of payload.devices || []) devices.set(d.key, d);
  } else if (payload.type === "delta") {
    for (const d of payload.updates || []) devices.set(d.key, d);
    for (const key of payload.removedKeys || []) {
      devices.delete(key);
    }
  }
  updateStats(payload.stats || {});
  updateScannerState(payload.scanners || []);
  updateSecurity(payload.security);
  scheduleRender();
}

function connect() {
  const socket = new WebSocket(socketUrl);

  socket.addEventListener("open", () => {
    connectionState.innerHTML = '<span class="pulse-dot"></span>Connected';
    connectionState.className = "connection";
    socket.send("snapshot");
  });

  socket.addEventListener("message", (e) => {
    try { handlePayload(JSON.parse(e.data)); } catch {}
  });

  socket.addEventListener("close", () => {
    connectionState.innerHTML = '<span class="pulse-dot"></span>Reconnecting';
    connectionState.className = "connection warn";
    setTimeout(connect, 1200);
  });

  socket.addEventListener("error", () => {
    connectionState.innerHTML = '<span class="pulse-dot"></span>Error';
    connectionState.className = "connection warn";
  });
}

// ---- Tab switching ----

for (const button of tabButtons) {
  button.addEventListener("click", () => {
    for (const b of tabButtons) b.classList.remove("active");
    button.classList.add("active");
    visibleTab = button.dataset.tab || "all";

    const isTable = !["proximity", "radar", "router", "security"].includes(visibleTab);
    tableShell.classList.toggle("hidden", !isTable);
    tableControls.classList.toggle("hidden", !isTable);
    routerView.classList.toggle("hidden", visibleTab !== "router");
    showRouter(visibleTab === "router");
    securityView.classList.toggle("hidden", visibleTab !== "security");
    proximityView.classList.toggle("hidden", visibleTab !== "proximity");
    radarView.classList.toggle("hidden", visibleTab !== "radar");

    if (visibleTab === "radar") startRadarAnimation();
    else stopRadarAnimation();

    scheduleRender();
  });
}

// Pairing a device ends at /#router
if (location.hash === "#router") document.querySelector('[data-tab="router"]').click();

searchInput.addEventListener("input", scheduleRender);
statusFilter.addEventListener("change", scheduleRender);
sortField.addEventListener("change", scheduleRender);

connect();
