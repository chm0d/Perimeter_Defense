import { describe, expect, test } from "vitest";
// @ts-expect-error plain browser module without type declarations
import { countGroups, deviceLink, displayName, filterDevices, flaggedAddresses, iconFor, parseRoute, perimeter, sortDevices, statusLabel, whereLabel } from "../public/model.js";

const net = (mac: string, name: string, extra = {}) => ({ key: `network:${mac}`, protocol: "network", mac, name, status: "active", metadata: { ip: "192.168.1.2" }, lastSeen: 1, ...extra });
const wifi = (mac: string, name: string, rssi = -60, extra = {}) => ({ key: `wifi:${mac}`, protocol: "wifi", mac, name, rssi, band: "5GHz", channel: "44", security: "WPA2", status: "active", lastSeen: 1, ...extra });
const ble = (id: string, rssi: number, extra = {}) => ({ key: `bluetooth:${id}`, protocol: "bluetooth", id, name: id, rssi, status: "active", lastSeen: 1, ...extra });

const ROUTER = net("E8:00:5E:00:53:60", "router"); // the scanner does not always know it is one
const all = [
  net("A0:00:00:00:00:01", "zebra"), ROUTER, net("A0:00:00:00:00:02", "apple"), net("A0:00:00:00:00:03", "left", { status: "lost" }),
  wifi("EA:00:5E:00:53:64", "home"), wifi("E8:00:5E:00:53:68", "home"), wifi("E8:00:5E:00:53:69", "<hidden>"),
  wifi("50:60:70:00:00:01", "Cafe", -80), wifi("50:60:70:00:00:02", "Neighbour", -50),
  ble("far", -90), ble("near", -50),
];
const names = (list: { name: string }[]) => list.map((d) => d.name);

describe("perimeter", () => {
  test("puts the network inside and everything else outside, nearest first", () => {
    const plan = perimeter(all);
    expect(names(plan.inside)).toEqual(["router", "apple", "zebra"]);
    expect(names(plan.wifi)).toEqual(["Neighbour", "Cafe"]);
    expect(names(plan.bluetooth)).toEqual(["near", "far"]);
  });

  test("recognises the radios of your own router by its hardware address", () => {
    expect(perimeter(all).ownWifi).toEqual(["home"]);
    // The same name on other hardware could be an imitation, so it stays outside
    expect(names(perimeter([ROUTER, wifi("50:60:70:00:00:09", "home")]).wifi)).toEqual(["home"]);
  });

  test("devices known only by address come last, and are called by their maker", () => {
    const plain = net("A0:00:00:00:00:05", "192.168.1.5", { vendor: "Espressif Inc." });
    expect(names(perimeter([plain, ...all]).inside).at(-1)).toBe("192.168.1.5");
    expect(names(sortDevices([plain, ROUTER], "name"))).toEqual(["router", "192.168.1.5"]);
    expect(displayName(plain)).toBe("Espressif Inc.");
    expect(displayName({ name: "192.168.1.6" })).toBe("192.168.1.6");
    expect(displayName(ROUTER)).toBe("router");
  });

  test("marks only devices that an alert is about", () => {
    const flagged = flaggedAddresses([{ id: "new-device A0:00:00:00:00:02", kind: "new-device" }, { id: "router-setting x", kind: "router-setting" }]);
    expect([...flagged]).toEqual(["A0:00:00:00:00:02"]);
  });
});

describe("addresses within the page", () => {
  test("each screen has one, and the map is the start", () => {
    expect(parseRoute("")).toEqual({ tab: "router", section: "map" });
    expect(parseRoute("#health")).toEqual({ tab: "router", section: "health" });
    expect(parseRoute("#firewall")).toEqual({ tab: "router", section: "firewall" });
    expect(parseRoute("#packets")).toEqual({ tab: "router", section: "packets" });
    expect(parseRoute("#security")).toEqual({ tab: "security" });
    expect(parseRoute("#nonsense")).toEqual({ tab: "router", section: "map" });
  });

  test("pairing ends at the router's own figures, which is what it unlocks", () => {
    expect(parseRoute("#router")).toEqual({ tab: "router", section: "usage" });
  });

  test("a device's address survives any characters in its key", () => {
    const key = "wifi:AA:BB #1/2%";
    expect(parseRoute(deviceLink(key))).toEqual({ tab: "device", key });
    expect(parseRoute("#device/%")).toEqual({ tab: "router", section: "map" });
  });
});

test("picks an icon from what is known, and falls back to how it was found", () => {
  expect(iconFor({ protocol: "network", deviceType: "Phone/Tablet", metadata: { self: true } })).toBe("computer");
  expect(iconFor({ protocol: "network", name: "[LG] webOS TV", deviceType: "Unknown" })).toBe("tv");
  expect(iconFor({ protocol: "bluetooth", name: "x", deviceType: "Audio" })).toBe("audio");
  const named = (name: string, deviceType = "Unknown") => iconFor({ protocol: "network", name, deviceType });
  expect(["iphone", "MacBook", "watch", "ZenWiFi_XT9-0001", "Cameras"].map((name) => named(name))).toEqual(["phone", "computer", "watch", "router", "camera"]);
  // On the network these are smart plugs and the like, not keyboards
  expect(named("wemo", "Peripheral")).toBe("home");
  expect(["network", "wifi", "bluetooth"].map((protocol) => iconFor({ protocol, name: "x" }))).toEqual(["device", "wifi", "bluetooth"]);
});

describe("device list", () => {
  const filter = (change: object) => names(filterDevices(all, { group: "all", status: "all", query: "", ...change }));

  test("filters by group, status and text", () => {
    expect(countGroups(all)).toEqual({ all: 11, network: 4, wifi: 5, bluetooth: 2 });
    expect(filter({ group: "bluetooth" })).toEqual(["far", "near"]);
    expect(filter({ status: "lost" })).toEqual(["left"]);
    expect(filter({ query: "  CAFE " })).toEqual(["Cafe"]);
    expect(filter({ query: "192.168.1.2", group: "network", status: "active" })).toHaveLength(3);
  });

  test("sorts without changing the original", () => {
    expect(names(sortDevices(all, "rssi")).slice(0, 2)).toEqual(["near", "Neighbour"]); // equally strong, so by name
    expect(names(sortDevices(all, "name"))[1]).toBe("apple");
    expect(all[0]?.name).toBe("zebra");
  });

  test("describes where a device is and when it was seen", () => {
    expect(whereLabel(ROUTER)).toBe("192.168.1.2");
    expect(whereLabel(wifi("x", "y"))).toBe("5GHz, channel 44");
    expect(whereLabel(ble("x", -50))).toBe("Under 1 m");
    expect(whereLabel(ble("x", -75))).toBe("About 4 m");
    expect(statusLabel({ status: "active" }, 0)).toBe("Here now");
    expect(statusLabel({ status: "stale", lastSeen: 0 }, 45_000)).toBe("45 s ago");
    expect(statusLabel({ status: "lost", lastSeen: 0 }, 180_000)).toBe("Left 3 min ago");
  });
});
