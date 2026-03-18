const socketUrl = `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws`;

const $ = (id) => document.getElementById(id);
const connectionState = $("connectionState");
const scannerState = $("scannerState");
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
const radarCanvas = $("radarCanvas");
const radarDevices = $("radarDevices");
const radarSidebar = $("radarSidebar");
const proximityList = $("proximityList");
const tabButtons = [...document.querySelectorAll(".tab")];

const devices = new Map();
const rows = new Map();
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
    return [device.metadata?.ip, device.metadata?.interface, device.vendor].filter(Boolean).join(" / ") || "-";
  }
  return [device.vendor, device.deviceType, typeof device.connectable === "boolean" ? (device.connectable ? "Connectable" : "Passive") : ""].filter(Boolean).join(" / ") || "-";
}

function rssiToDistance(rssi) {
  if (typeof rssi !== "number") return null;
  return Math.pow(10, (-40 - rssi) / (10 * 2.7));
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

function updateScannerState(scanners) {
  const parts = (scanners || []).map((s) => {
    const st = s.healthy ? "ok" : "err";
    return `${s.protocol}:${s.source}:${st}[${s.lastCount}]`;
  });
  scannerState.textContent = parts.join("  ") || "awaiting scan...";

  const healthy = (scanners || []).filter((s) => s.healthy).length;
  if (healthy > 0) {
    connectionState.innerHTML = '<span class="pulse-dot"></span>Live';
    connectionState.className = "connection ok";
  } else {
    connectionState.innerHTML = '<span class="pulse-dot"></span>No feed';
    connectionState.className = "connection warn";
  }
}

// ---- Sorting / Filtering ----

function bySort(key, list) {
  const arr = [...list];
  if (key === "name") return arr.sort((a, b) => a.name.localeCompare(b.name));
  if (key === "rssi") return arr.sort((a, b) => (b.rssiAvg ?? b.rssi ?? -999) - (a.rssiAvg ?? a.rssi ?? -999));
  if (key === "seenCount") return arr.sort((a, b) => b.seenCount - a.seenCount);
  return arr.sort((a, b) => b.lastSeen - a.lastSeen);
}

function matchesFilters(device) {
  if (visibleTab !== "all" && device.protocol !== visibleTab) return false;
  const ss = statusFilter.value;
  if (ss !== "all" && device.status !== ss) return false;
  const q = searchInput.value.trim().toLowerCase();
  if (!q) return true;
  return [device.name, device.id, device.mac, device.vendor, device.deviceType, device.security, device.channel, device.band]
    .filter(Boolean).join(" ").toLowerCase().includes(q);
}

// ---- Canvas Radar ----

let sweepAngle = 0;
let radarAnimFrame = null;

function drawRadar(ctx, w, h, deviceList) {
  const cx = w / 2, cy = h / 2, r = Math.min(cx, cy) - 8;
  const dpr = window.devicePixelRatio || 1;

  ctx.clearRect(0, 0, w, h);

  // Background
  ctx.fillStyle = "#0c1018";
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fill();

  // Grid rings
  const rings = [0.25, 0.5, 0.75, 1.0];
  const labels = ["1m", "3m", "5m", "10m"];
  ctx.strokeStyle = "rgba(34, 211, 167, 0.1)";
  ctx.lineWidth = 1;
  for (let i = 0; i < rings.length; i++) {
    const rr = r * rings[i];
    ctx.beginPath();
    ctx.arc(cx, cy, rr, 0, Math.PI * 2);
    ctx.stroke();
    // Label
    ctx.fillStyle = "rgba(34, 211, 167, 0.3)";
    ctx.font = `${10 * dpr}px JetBrains Mono, monospace`;
    ctx.textAlign = "center";
    ctx.fillText(labels[i], cx, cy - rr + 13 * dpr);
  }

  // Cross lines
  ctx.strokeStyle = "rgba(34, 211, 167, 0.06)";
  ctx.beginPath();
  ctx.moveTo(cx - r, cy); ctx.lineTo(cx + r, cy);
  ctx.moveTo(cx, cy - r); ctx.lineTo(cx, cy + r);
  ctx.stroke();

  // Sweep
  const sweepGrad = ctx.createConicGradient(sweepAngle, cx, cy);
  sweepGrad.addColorStop(0, "rgba(34, 211, 167, 0.12)");
  sweepGrad.addColorStop(0.08, "rgba(34, 211, 167, 0.0)");
  sweepGrad.addColorStop(1, "rgba(34, 211, 167, 0.0)");
  ctx.fillStyle = sweepGrad;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fill();

  // Sweep line
  ctx.strokeStyle = "rgba(34, 211, 167, 0.5)";
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(cx, cy);
  ctx.lineTo(cx + r * Math.cos(sweepAngle), cy + r * Math.sin(sweepAngle));
  ctx.stroke();

  // Center dot
  ctx.fillStyle = "var(--green)";
  ctx.beginPath();
  ctx.arc(cx, cy, 3, 0, Math.PI * 2);
  ctx.fillStyle = "#22d3a7";
  ctx.fill();
  ctx.beginPath();
  ctx.arc(cx, cy, 6, 0, Math.PI * 2);
  ctx.fillStyle = "rgba(34, 211, 167, 0.2)";
  ctx.fill();

  sweepAngle += 0.015;
  if (sweepAngle > Math.PI * 2) sweepAngle -= Math.PI * 2;
}

function startRadarAnimation() {
  if (radarAnimFrame) return;
  const ctx = radarCanvas.getContext("2d");
  const dpr = window.devicePixelRatio || 1;
  const rect = radarCanvas.getBoundingClientRect();
  radarCanvas.width = rect.width * dpr;
  radarCanvas.height = rect.height * dpr;
  ctx.scale(dpr, dpr);

  function loop() {
    drawRadar(ctx, rect.width, rect.height);
    radarAnimFrame = requestAnimationFrame(loop);
  }
  loop();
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
    .sort((a, b) => (rssiToDistance(a.rssiAvg ?? a.rssi) ?? 999) - (rssiToDistance(b.rssiAvg ?? b.rssi) ?? 999));
}

function renderProximity() {
  const active = getActiveDevicesWithSignal();
  proximityList.innerHTML = "";

  if (active.length === 0) {
    proximityList.innerHTML = '<div class="prox-empty">No active devices with signal data.</div>';
    return;
  }

  for (const device of active) {
    const dist = rssiToDistance(device.rssiAvg ?? device.rssi);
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

  const maxDist = 12;
  for (const device of active) {
    const dist = rssiToDistance(device.rssiAvg ?? device.rssi) ?? maxDist;
    const clamped = Math.min(dist, maxDist);
    const radiusPct = (clamped / maxDist) * 46;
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
    const dist = rssiToDistance(device.rssiAvg ?? device.rssi);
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

  const filtered = bySort(sortField.value, [...devices.values()].filter(matchesFilters));
  emptyState.classList.toggle("hidden", filtered.length !== 0);

  const keepKeys = new Set(filtered.map((d) => d.key));
  for (const [key, tr] of rows.entries()) {
    if (!keepKeys.has(key)) tr.remove();
  }

  const frag = document.createDocumentFragment();
  for (const device of filtered) {
    const tr = rows.get(device.key) || createRow(device);
    patchRow(tr, device);
    frag.appendChild(tr);
  }
  rowsRoot.appendChild(frag);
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
      const tr = rows.get(key);
      if (tr) tr.remove();
    }
  }
  updateStats(payload.stats || {});
  updateScannerState(payload.scanners || []);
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

    const isTable = visibleTab !== "proximity" && visibleTab !== "radar";
    tableShell.classList.toggle("hidden", !isTable);
    tableControls.classList.toggle("hidden", !isTable);
    proximityView.classList.toggle("hidden", visibleTab !== "proximity");
    radarView.classList.toggle("hidden", visibleTab !== "radar");

    if (visibleTab === "radar") startRadarAnimation();
    else stopRadarAnimation();

    scheduleRender();
  });
}

searchInput.addEventListener("input", scheduleRender);
statusFilter.addEventListener("change", scheduleRender);
sortField.addEventListener("change", scheduleRender);

connect();
