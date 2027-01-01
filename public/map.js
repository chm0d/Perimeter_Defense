// A plan of your network: its devices inside the boundary, and what is around it outside.
import { $, el, redraw } from "./dom.js";
import { icon } from "./icons.js";
import { deviceLink, displayName, distanceLabel, flaggedAddresses, iconFor, perimeter } from "./model.js";
import { estimateDistance, radarFraction } from "./signal.js";

function link(className, device, ...children) {
  const node = el("a", className, ...children);
  node.href = deviceLink(device.key);
  node.title = [device.name, device.metadata?.ip].filter(Boolean).join(", ");
  return el("li", "", node);
}

function insideItem(device, isNew) {
  return link(
    `map-device ${device.status}`, device, icon(iconFor(device), "network"),
    el("span", "map-label", el("span", "map-name", displayName(device)), el("span", "map-note", device.metadata?.ip ?? "")),
    isNew ? el("span", "new-mark", "New") : "",
  );
}

const reach = (device) => radarFraction(estimateDistance(device) ?? Infinity).toFixed(1);

function outsideItem(device) {
  const item = link(
    `map-nearby ${device.protocol}`, device,
    el("span", "map-label", el("span", "map-name", displayName(device)), el("span", "map-note", distanceLabel(device) || "Distance unknown")),
    el("span", "map-dot"),
    el("span", "map-leader"),
  );
  item.style.setProperty("--reach", reach(device));
  return item;
}

function drawOutside(list, devices, emptyText) {
  redraw(list, devices.map((d) => [d.key, d.name, reach(d), distanceLabel(d)]), () =>
    devices.length > 0 ? devices.map(outsideItem) : [el("li", "map-note", emptyText)],
  );
}

export function drawMap(devices, alerts) {
  const plan = perimeter(devices);
  const flagged = flaggedAddresses(alerts);
  $("mapCount").textContent = plan.inside.length;
  $("ownWifi").textContent = plan.ownWifi.length > 0 ? `Your Wi-Fi: ${plan.ownWifi.join(", ")}` : "";
  redraw($("inside"), plan.inside.map((d) => [d.key, displayName(d), d.metadata?.ip, d.status, iconFor(d), flagged.has(d.mac)]), () =>
    plan.inside.length > 0
      ? plan.inside.map((device) => insideItem(device, flagged.has(device.mac)))
      : [el("li", "map-note", "Looking for devices...")],
  );
  drawOutside($("nearbyBluetooth"), plan.bluetooth, "Nothing in range");
  drawOutside($("nearbyWifi"), plan.wifi, "Nothing in range");
}
