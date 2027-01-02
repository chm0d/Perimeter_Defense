// What the page says about devices, separate from how it is drawn.
import { estimateDistance } from "./signal.js";

export const GROUPS = { network: "On your network", wifi: "Wi-Fi nearby", bluetooth: "Bluetooth nearby" };

const isAddress = (name) => /^\d+\.\d+\.\d+\.\d+$/.test(name);
/** Devices known only by their address come last, because they say the least. */
const byName = (a, b) => isAddress(a.name) - isAddress(b.name) || a.name.localeCompare(b.name, undefined, { numeric: true });
const signal = (device) => device.rssiAvg ?? device.rssi;
const isUnnamed = (name) => !name || name === "<hidden>" || name.startsWith("Network (ch");

/** The radios of one router differ only in the first and last part of their address. */
const hardware = (mac) => mac?.split(":").slice(1, 5).join(":");

/** Sorts present devices into those inside your network and those around it, nearest first. */
export function perimeter(devices) {
  const present = devices.filter((device) => device.status !== "lost");
  const inside = present.filter((device) => device.protocol === "network");
  const ownHardware = new Set(inside.map((device) => hardware(device.mac)));
  const isOwn = (device) => device.protocol === "wifi" && ownHardware.has(hardware(device.mac));
  const nearby = (protocol) =>
    present
      .filter((device) => device.protocol === protocol && !isOwn(device))
      .sort((a, b) => (estimateDistance(a) ?? Infinity) - (estimateDistance(b) ?? Infinity) || byName(a, b));
  const wifiHardware = new Set(present.filter(isOwn).map((device) => hardware(device.mac)));
  const isRouter = (device) => wifiHardware.has(hardware(device.mac));
  return {
    inside: inside.sort((a, b) => isRouter(b) - isRouter(a) || byName(a, b)),
    ownWifi: [...new Set(present.filter(isOwn).map((device) => device.name))].filter((name) => !isUnnamed(name)).sort(),
    wifi: nearby("wifi"),
    bluetooth: nearby("bluetooth"),
  };
}

/** What to call a device. A maker says more than a bare address. */
export function displayName(device) {
  return (isAddress(device.name ?? "") && device.vendor) || device.name || "Unnamed";
}

/** Addresses of devices with an open "new device" alert. */
export function flaggedAddresses(alerts) {
  return new Set(alerts.filter((alert) => alert.kind === "new-device").map((alert) => alert.id.replace("new-device ", "")));
}

const ROUTER_SECTIONS = ["map", "usage", "firewall", "packets", "health"];
const START = { tab: "router", section: "map" };

export const deviceLink = (key) => `#device/${encodeURIComponent(key)}`;

/** Which screen a page address stands for. */
export function parseRoute(hash) {
  const name = hash.replace(/^#/, "");
  if (name === "router") return { tab: "router", section: "usage" }; // pairing a device ends here
  if (ROUTER_SECTIONS.includes(name)) return { tab: "router", section: name };
  if (["devices", "radar", "security"].includes(name)) return { tab: name };
  if (name.startsWith("device/")) {
    try {
      return { tab: "device", key: decodeURIComponent(name.slice("device/".length)) };
    } catch {
      return START; // cut off or mistyped
    }
  }
  return START;
}

const ICONS = {
  "Router/AP": "router", "Phone/Tablet": "phone", Computer: "computer", Audio: "audio", Headphones: "audio",
  Wearable: "watch", IoT: "home", Peripheral: "keyboard", Keyboard: "keyboard", Mouse: "keyboard", "Magic Trackpad": "keyboard",
};
/** A name often says more than the maker, which is all that the device type goes by. */
const NAME_ICONS = [
  [/\b(tv|shield|roku|chromecast)\b/i, "tv"],
  [/iphone|ipad|pixel|galaxy/i, "phone"],
  [/macbook|imac|mac-?mini|laptop|desktop/i, "computer"],
  [/watch/i, "watch"],
  [/zenwifi|router/i, "router"],
  [/camera/i, "camera"],
];
const PROTOCOL_ICONS = { network: "device", wifi: "wifi", bluetooth: "bluetooth" };

export function iconFor(device) {
  if (device.metadata?.self) return "computer";
  const byName = NAME_ICONS.find(([pattern]) => pattern.test(device.name ?? ""));
  if (byName) return byName[1];
  if (device.protocol === "network" && device.deviceType === "Peripheral") return "home";
  return ICONS[device.deviceType] ?? PROTOCOL_ICONS[device.protocol];
}

export function countGroups(devices) {
  const counts = { all: devices.length, network: 0, wifi: 0, bluetooth: 0 };
  for (const device of devices) counts[device.protocol]++;
  return counts;
}

export function filterDevices(devices, { group, status, query }) {
  const text = query.trim().toLowerCase();
  return devices.filter((device) => {
    if (group !== "all" && device.protocol !== group) return false;
    if (status !== "all" && device.status !== status) return false;
    const { metadata } = device;
    return !text || [device.name, device.id, device.mac, device.vendor, device.deviceType, device.security, device.channel, device.band, metadata?.ip, metadata?.services]
      .filter(Boolean).join(" ").toLowerCase().includes(text);
  });
}

export function sortDevices(devices, field) {
  const compare = {
    name: byName,
    rssi: (a, b) => (signal(b) ?? -999) - (signal(a) ?? -999) || byName(a, b),
    // Devices from one scan share a timestamp; the name keeps their order steady
    lastSeen: (a, b) => b.lastSeen - a.lastSeen || byName(a, b),
  }[field];
  return [...devices].sort(compare);
}

/** Signal strength is a poor ruler, so this never claims precision. */
export function distanceLabel(device) {
  const meters = estimateDistance(device);
  if (meters === null) return "";
  return meters < 1 ? "Under 1 m" : `About ${Math.round(meters)} m`;
}

export function whereLabel(device) {
  if (device.protocol === "network") return device.metadata?.ip ?? "";
  if (device.protocol === "wifi") return [device.band, device.channel && `channel ${device.channel}`].filter(Boolean).join(", ");
  return distanceLabel(device);
}

export function statusLabel(device, now) {
  if (device.status === "active") return "Here now";
  const seconds = Math.max(0, Math.round((now - device.lastSeen) / 1000));
  const ago = seconds < 60 ? `${seconds} s ago` : `${Math.round(seconds / 60)} min ago`;
  return device.status === "lost" ? `Left ${ago}` : ago;
}

/** Everything known about a device, as label and value pairs. */
export function deviceFacts(device) {
  const { metadata = {} } = device;
  const yesNo = (value) => (typeof value === "boolean" ? (value ? "Yes" : "No") : undefined);
  return [
    ["Maker", device.vendor],
    ["Kind", device.deviceType !== "Unknown" && !metadata.self ? device.deviceType : undefined],
    ["IP address", metadata.ip],
    ["Hardware address", device.mac],
    ["Private address", metadata.privateMac ? "Yes, so it may change" : undefined],
    ["Services", metadata.services],
    ["Security", device.security],
    ["Band", device.band],
    ["Channel", device.channel],
    ["Estimated distance", distanceLabel(device)],
    ["Accepts connections", yesNo(device.connectable)],
    ["Identifier", device.mac ? undefined : device.id],
    ["Tracked since", new Date(device.firstSeen).toLocaleString()],
    ["Last seen", new Date(device.lastSeen).toLocaleTimeString()],
    ["Times seen", String(device.seenCount)],
  ].filter(([, value]) => value);
}
