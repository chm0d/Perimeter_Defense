// The radar: what is in radio range, by rough distance, with the same devices as a list.
import { $, el, redraw } from "./dom.js";
import { icon } from "./icons.js";
import { deviceLink, displayName, distanceLabel, iconFor } from "./model.js";
import { RADAR_MAX_METERS, estimateDistance, radarFraction } from "./signal.js";
import { signalBar } from "./table.js";

const radarCanvas = $("radarCanvas");
const radarDevices = $("radarDevices");

const RADAR_MARGIN_PX = 8;
const RADAR_RINGS_METERS = [1, 3, 6, RADAR_MAX_METERS];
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

/** `resized` is called when the radar has a new size, so that its dots can be placed. */
export function startRadar(resized) {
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
      resized();
    }
    if (grid) drawRadarFrame(ctx, grid, size, (time * SWEEP_RADIANS_PER_MS) % (Math.PI * 2));
    radarAnimFrame = requestAnimationFrame(loop);
  }
  radarAnimFrame = requestAnimationFrame(loop);
}

export function stopRadar() {
  if (radarAnimFrame) {
    cancelAnimationFrame(radarAnimFrame);
    radarAnimFrame = null;
  }
}

/** Nothing measures direction, so each device gets a fixed but arbitrary one. */
function bearing(key) {
  let hash = 0;
  for (let i = 0; i < key.length; i++) hash = (Math.imul(31, hash) + key.charCodeAt(i)) | 0;
  return (Math.abs(hash) % 360) * (Math.PI / 180);
}

function placeDots(devices) {
  const old = new Map([...radarDevices.children].map((dot) => [dot.dataset.key, dot]));
  const size = radarDevices.clientWidth || 1;
  const edge = (radarRadius(size) / size) * 100;
  const dots = new Map();
  for (const device of devices) {
    const dot = old.get(device.key) ?? el("a", `radar-dot ${device.protocol}`, el("span", "radar-tooltip"));
    dot.dataset.key = device.key;
    dot.href = deviceLink(device.key);
    const radius = radarFraction(estimateDistance(device)) * edge;
    dot.style.left = `${50 + radius * Math.cos(bearing(device.key))}%`;
    dot.style.top = `${50 + radius * Math.sin(bearing(device.key))}%`;
    dot.firstChild.textContent = `${displayName(device)}, ${distanceLabel(device)}`;
    dots.set(device.key, dot);
    if (!old.has(device.key)) radarDevices.append(dot);
  }
  for (const [key, dot] of old) if (!dots.has(key)) dot.remove();
  return dots;
}

function listItem(device, dot) {
  const item = el(
    "a", "nearby-item",
    icon(iconFor(device), device.protocol),
    el("span", "device-text", el("span", "device-name", displayName(device)), el("span", "device-maker", device.vendor || "Unknown maker")),
    el("span", "nearby-reading", el("strong", "", distanceLabel(device)), signalBar(device.rssiAvg ?? device.rssi)),
  );
  item.href = deviceLink(device.key);
  const highlight = (on) => dot.classList.toggle("highlight", on);
  item.addEventListener("mouseenter", () => highlight(true));
  item.addEventListener("mouseleave", () => highlight(false));
  return item;
}

export function drawRadar(all) {
  const devices = all
    .filter((device) => device.status === "active" && estimateDistance(device) !== null)
    .sort((a, b) => estimateDistance(a) - estimateDistance(b));
  const dots = placeDots(devices);
  redraw($("radarSidebar"), devices.map((d) => [d.key, d.name, d.rssiAvg ?? d.rssi]), () => {
    for (const dot of dots.values()) dot.classList.remove("highlight");
    return devices.length > 0
      ? devices.map((device) => listItem(device, dots.get(device.key)))
      : [el("p", "empty", "No active devices with a signal reading.")];
  });
}
