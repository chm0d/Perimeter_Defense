import { drawDevice } from "./device.js";
import { $, el, redraw } from "./dom.js";
import { drawMap } from "./map.js";
import { countGroups, parseRoute } from "./model.js";
import { drawRadar, startRadar, stopRadar } from "./radar.js";
import { createRouterView } from "./router.js";
import { drawSecurity } from "./security.js";
import { drawTable, setGroup } from "./table.js";

const RECONNECT_MS = 1200;
const SCANNER_LABELS = { wifi: "Wi-Fi", bluetooth: "Bluetooth", network: "Network" };

const devices = new Map();
const router = createRouterView(devices);
let security = {};
let route = parseRoute(location.hash);
let renderQueued = false;

// ---- Screens ----

function markCurrent(links, isCurrent) {
  for (const link of document.querySelectorAll(links)) {
    if (isCurrent(link)) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }
}

function showRoute() {
  const previous = route;
  route = parseRoute(location.hash);
  const { tab, section } = route;
  if (tab === "device" && previous.tab !== "device") {
    // A page opened from elsewhere goes back there; one opened directly goes to the list
    $("deviceBack").href = `#${previous.section ?? previous.tab}`;
  }
  for (const view of document.querySelectorAll("[data-view]")) view.classList.toggle("hidden", view.dataset.view !== tab);
  for (const view of document.querySelectorAll("[data-section]")) view.classList.toggle("hidden", view.dataset.section !== section);
  markCurrent("[data-tab]", (link) => link.dataset.tab === tab);
  markCurrent("#subtabs a", (link) => link.hash === `#${section}`);
  $("summary").classList.toggle("hidden", tab === "device");
  $("routerLive").classList.toggle("hidden", section === "map");
  router.show(section === "map" ? undefined : section);
  if (tab === "radar") startRadar(scheduleRender);
  else stopRadar();
  if (tab === "device") window.scrollTo(0, 0);
  render();
}

function drawSummary(all) {
  const active = countGroups(all.filter((device) => device.status === "active"));
  const alerts = security.alerts ?? [];
  $("statActive").textContent = active.all;
  $("statTotal").textContent = all.length > active.all ? `of ${all.length} found` : "";
  $("statNetwork").textContent = active.network;
  $("statNearby").textContent = active.wifi + active.bluetooth;
  $("statNearbyKinds").textContent = `${active.wifi} Wi-Fi, ${active.bluetooth} Bluetooth`;
  $("statAlerts").textContent = alerts.length;
  $("statAlerts").className = alerts[0]?.severity ?? "";
  $("statAlertsNote").textContent = alerts.length ? "" : "all clear";
  $("securityCount").textContent = alerts.length || "";
  $("securityCount").className = `tab-count ${alerts[0]?.severity ?? ""}`;
}

function render() {
  renderQueued = false;
  const all = [...devices.values()];
  const alerts = security.alerts ?? [];
  drawSummary(all);
  if (route.section === "map") drawMap(all, alerts);
  else if (route.tab === "devices") drawTable(all);
  else if (route.tab === "radar") drawRadar(all);
  else if (route.tab === "security") drawSecurity(security, devices);
  else if (route.tab === "device") drawDevice(route.key, devices, alerts, router.lookUp, scheduleRender);
}

function scheduleRender() {
  if (renderQueued) return;
  renderQueued = true;
  requestAnimationFrame(render);
}

// ---- Scanners and live feed ----

function setConnection(text, state) {
  $("connectionState").replaceChildren(el("span", "pulse-dot"), text);
  $("connectionState").className = `connection ${state}`;
}

function drawScanners(scanners) {
  const scans = scanners.filter((scanner) => scanner.lastScanAt).map((scanner) => {
    const time = new Date(scanner.lastScanAt).toLocaleTimeString();
    return `${SCANNER_LABELS[scanner.protocol]} ${scanner.healthy ? `found ${scanner.lastCount}` : "failed"} at ${time}`;
  });
  $("scannerState").textContent = scans.length ? `Last scans: ${scans.join(", ")}` : "Waiting for the first scan...";

  // Scanners start out unhealthy with no error until their first scan finishes
  const problems = scanners.filter((scanner) => scanner.lastError);
  redraw($("scannerAlerts"), problems.map((s) => [s.protocol, s.healthy, s.lastError]), () =>
    problems.map((s) => el("p", `scanner-alert ${s.healthy ? "degraded" : "failed"}`, `${SCANNER_LABELS[s.protocol]} ${s.healthy ? "limited" : "unavailable"}: ${s.lastError}`)),
  );
  if (scanners.some((scanner) => scanner.healthy)) setConnection("Live", "ok");
  else setConnection("No feed", "warn");
}

function receive(payload) {
  if (payload.type === "snapshot") devices.clear();
  for (const device of payload.devices ?? payload.updates ?? []) devices.set(device.key, device);
  for (const key of payload.removedKeys ?? []) devices.delete(key);
  security = payload.security ?? {};
  drawScanners(payload.scanners ?? []);
  scheduleRender();
}

function connect() {
  const socket = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws`);
  socket.addEventListener("message", (event) => receive(JSON.parse(event.data)));
  socket.addEventListener("close", () => {
    setConnection("Reconnecting", "warn");
    setTimeout(connect, RECONNECT_MS);
  });
}

// ---- Controls ----

document.addEventListener("click", (event) => {
  const choice = event.target.closest("[data-group]");
  if (!choice) return;
  setGroup(choice.dataset.group);
  scheduleRender();
});
$("searchInput").addEventListener("input", scheduleRender);
$("statusFilter").addEventListener("change", scheduleRender);
$("sortField").addEventListener("change", scheduleRender);
window.addEventListener("hashchange", showRoute);

showRoute();
connect();
