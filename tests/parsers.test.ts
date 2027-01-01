import { describe, expect, test } from "vitest";
import { parseBleJson, parseBlueutilJson, parseSystemProfilerJson, summarizeBluetooth } from "../src/scanners/bluetooth";
import { arpPermissionWarning, parseArpOutput } from "../src/scanners/network";
import { parseAirportOutput, parseCoreWlanJson, parseNmcliOutput, resolveBand, wifiPermissionWarning } from "../src/scanners/wifi";

describe("wifi parser", () => {
  test("parses airport output", () => {
    const raw = `SSID BSSID             RSSI CHANNEL HT CC SECURITY (auth/unicast/group)\nOfficeWiFi 00:11:22:33:44:55 -49 149 Y US WPA2(PSK/AES/AES)\nGuest 66:77:88:99:AA:BB -72 1 Y US WPA2(PSK/AES/AES)`;
    const parsed = parseAirportOutput(raw, 1_700_000_000_000);

    expect(parsed).toHaveLength(2);
    expect(parsed[0]?.id).toBe("00:11:22:33:44:55");
    expect(parsed[0]?.band).toBe("5GHz");
    expect(parsed[1]?.band).toBe("2.4GHz");
  });

  test("parseCoreWlanJson handles 6GHz band", () => {
    const input = JSON.stringify([
      { ssid: "WiFi6E", bssid: "00:11:22:33:44:66", rssi: -55, channel: 37, band: "6GHz", security: "WPA3" },
    ]);
    const parsed = parseCoreWlanJson(input, 1_700_000_000_000);
    expect(parsed).toHaveLength(1);
    expect(parsed[0]?.band).toBe("6GHz");
  });

  test("airport parser assigns 6GHz band for high channels", () => {
    const raw = `WiFi6E 00:11:22:33:44:66 -55 197 Y US WPA3(SAE/AES/AES)`;
    const parsed = parseAirportOutput(raw, 1_700_000_000_000);
    expect(parsed).toHaveLength(1);
    expect(parsed[0]?.band).toBe("6GHz");
  });

  test("parses nmcli output", () => {
    const raw = [
      String.raw`Office\: HQ:00\:11\:22\:33\:44\:55:149:5745 MHz:78:WPA2`,
      String.raw`Guest:66\:77\:88\:99\:AA\:BB:1:2412 MHz:40:WPA2`,
      String.raw`SixE:66\:77\:88\:99\:AA\:CC:5:5975 MHz:40:WPA3`,
    ].join("\n");
    const parsed = parseNmcliOutput(raw, 1_700_000_000_000);

    expect(parsed).toHaveLength(3);
    expect(parsed[0]?.name).toBe("Office: HQ");
    expect(parsed[0]?.id).toBe("00:11:22:33:44:55");
    expect(parsed[0]?.frequencyMhz).toBe(5745);
    expect(parsed[0]?.rssi).toBe(-61);
    expect(parsed[1]?.band).toBe("2.4GHz");
    expect(parsed[2]?.band).toBe("6GHz");
  });

  test.each([
    ["1", undefined, "2.4GHz"],
    ["36", undefined, "5GHz"],
    ["37", undefined, "6GHz"],
    ["93", undefined, "6GHz"],
    ["149,+1", undefined, "5GHz"],
    ["149", 6695, "6GHz"],
    ["1", 5955, "6GHz"],
  ])("resolves channel %s at %s MHz to %s", (channel, mhz, band) => {
    expect(resolveBand(channel, mhz)).toBe(band);
  });

  test("CoreWLAN band 'unknown' falls back to the channel", () => {
    const parsed = parseCoreWlanJson(JSON.stringify([{ ssid: "A", bssid: "", rssi: -50, channel: 36, band: "unknown" }]));
    expect(parsed[0]?.band).toBe("5GHz");
  });

  test("networks without BSSIDs on one channel stay distinct", () => {
    const entry = { ssid: "", bssid: "", channel: 36, band: "5GHz" };
    const parsed = parseCoreWlanJson(JSON.stringify([{ ...entry, rssi: -80 }, { ...entry, rssi: -50 }]));
    expect(new Set(parsed.map((d) => d.id)).size).toBe(2);
    // Strongest always takes the first slot, so ids do not depend on scan order.
    const reversed = parseCoreWlanJson(JSON.stringify([{ ...entry, rssi: -50 }, { ...entry, rssi: -80 }]));
    const idOf = (list: typeof parsed, rssi: number) => list.find((d) => d.rssi === rssi)?.id;
    expect(idOf(parsed, -50)).toBe(idOf(reversed, -50));
  });

  test("warns when macOS hides every network identity", () => {
    const hidden = parseCoreWlanJson(JSON.stringify([{ ssid: "", bssid: "", rssi: -50, channel: 36 }]));
    const visible = parseCoreWlanJson(JSON.stringify([{ ssid: "A", bssid: "00:11:22:33:44:55", rssi: -50, channel: 36 }]));
    expect(wifiPermissionWarning(hidden)).toMatch(/Location/);
    expect(wifiPermissionWarning(visible)).toBeUndefined();
    expect(wifiPermissionWarning([])).toBeUndefined();
  });
});

describe("bluetooth parser", () => {
  test("parses blueutil output", () => {
    const raw = JSON.stringify([
      { address: "aa-bb-cc-dd-ee-01", name: "Headphones", rssi: -51, connectable: 1 },
      { address: "aa-bb-cc-dd-ee-02", name: "Keyboard", rssi: -63, connectable: 0 },
    ]);

    const parsed = parseBlueutilJson(raw, 1_700_000_000_000);
    expect(parsed).toHaveLength(2);
    expect(parsed[0]?.id).toBe("AA:BB:CC:DD:EE:01");
    expect(parsed[0]?.connectable).toBe(true);
    expect(parsed[1]?.connectable).toBe(false);
  });
});

describe("system_profiler parser", () => {
  test("ignores paired devices that are not connected", () => {
    const raw = JSON.stringify({
      SPBluetoothDataType: [
        {
          device_connected: [{ Mouse: { device_address: "AA:BB:CC:DD:EE:01", device_minorType: "Mouse" } }],
          device_not_connected: [{ "Old Headset": { device_address: "AA:BB:CC:DD:EE:02" } }],
        },
      ],
    });
    expect(parseSystemProfilerJson(raw).map((d) => d.name)).toEqual(["Mouse"]);
  });
});

describe("bluetooth source summary", () => {
  const device = parseBlueutilJson(JSON.stringify([{ address: "aa-bb-cc-dd-ee-01", name: "K" }]), 1);

  test("is unhealthy when every source fails", () => {
    const { state } = summarizeBluetooth(
      [
        { source: "ble", devices: [], error: "powered off" },
        { source: "blueutil", devices: [], error: "not installed" },
      ],
      1,
    );
    expect(state.healthy).toBe(false);
    expect(state.lastError).toBe("ble: powered off; blueutil: not installed");
  });

  test("stays healthy but reports a partial failure", () => {
    const { state, devices } = summarizeBluetooth(
      [{ source: "ble", devices: [], error: "denied" }, { source: "blueutil", devices: device }],
      1,
    );
    expect(devices).toHaveLength(1);
    expect(state).toMatchObject({ healthy: true, source: "blueutil", lastError: "ble: denied" });
  });

  test("is healthy when sources succeed but find nothing", () => {
    const { state } = summarizeBluetooth([{ source: "ble", devices: [] }], 1);
    expect(state.healthy).toBe(true);
    expect(state.lastError).toBeUndefined();
  });
});

describe("BLE parser", () => {
  test("names the vendor from the Bluetooth company id", () => {
    const parsed = parseBleJson(JSON.stringify([{ id: "X", rssi: -50, manufacturerId: 76 }, { id: "Y", rssi: -50, manufacturerId: 65000 }]));
    expect(parsed[0]?.vendor).toBe("Apple, Inc.");
    expect(parsed[1]?.vendor).toBeUndefined();
  });

  test("parses ble-scan JSON output", () => {
    const raw = JSON.stringify([
      { id: "A1B2C3D4-E5F6-7890-ABCD-EF1234567890", name: "AirPods Pro", rssi: -45, connectable: true },
      { id: "DEADBEEF-0000-1111-2222-333344445555", name: "", rssi: -78, connectable: false, manufacturerId: 76 },
    ]);
    const parsed = parseBleJson(raw, 1_700_000_000_000);
    expect(parsed).toHaveLength(2);
    expect(parsed[0]?.protocol).toBe("bluetooth");
    expect(parsed[0]?.id).toBe("A1B2C3D4-E5F6-7890-ABCD-EF1234567890");
    expect(parsed[0]?.name).toBe("AirPods Pro");
    expect(parsed[0]?.rssi).toBe(-45);
    expect(parsed[0]?.connectable).toBe(true);
    expect(parsed[0]?.source).toBe("ble");
    expect(parsed[1]?.name).toBe("BLE Device");
    expect(parsed[1]?.metadata?.manufacturerId).toBe(76);
  });
});

describe("network parser", () => {
  test("parses macOS arp -a output", () => {
    const raw = [
      "? (192.168.1.1) at aa:bb:cc:dd:ee:01 on en0 ifscope [ethernet]",
      "? (192.168.1.42) at 10:22:33:44:55:66 on en0 ifscope [ethernet]",
      "? (192.168.1.100) at (incomplete) on en0 ifscope [ethernet]",
      "? (224.0.0.251) at 01:00:5e:00:00:fb on en0 ifscope permanent [ethernet]",
    ].join("\n");

    const parsed = parseArpOutput(raw, 1_700_000_000_000);
    expect(parsed).toHaveLength(2);
    expect(parsed[0]?.protocol).toBe("network");
    expect(parsed[0]?.id).toBe("AA:BB:CC:DD:EE:01");
    expect(parsed[0]?.name).toBe("192.168.1.1");
    expect(parsed[0]?.mac).toBe("AA:BB:CC:DD:EE:01");
    expect(parsed[0]?.metadata?.ip).toBe("192.168.1.1");
    expect(parsed[0]?.metadata?.interface).toBe("en0");
  });

  test("warns when macOS returns a completely empty ARP table", () => {
    expect(arpPermissionWarning("\n", "darwin")).toMatch(/Homebrew.*Local Network/);
    expect(arpPermissionWarning("", "linux")).toBeUndefined();
    expect(arpPermissionWarning("? (10.0.0.3) at a0:bb:cc:dd:ee:07 on en0 ifscope [ethernet]", "darwin")).toBeUndefined();
  });

  test("keeps devices with resolved hostnames", () => {
    const parsed = parseArpOutput("router.lan (192.168.1.1) at a0:b:cc:dd:ee:1 on en0 ifscope [ethernet]");
    expect(parsed).toHaveLength(1);
    expect(parsed[0]).toMatchObject({ name: "router.lan", id: "A0:0B:CC:DD:EE:01", metadata: { ip: "192.168.1.1" } });
  });

  test("parses Linux arp -a output", () => {
    const parsed = parseArpOutput("? (192.168.1.7) at a0:bb:cc:dd:ee:07 [ether] on eth0");
    expect(parsed[0]?.metadata).toMatchObject({ ip: "192.168.1.7", interface: "eth0" });
  });

  test("flags randomized private MAC addresses", () => {
    const parsed = parseArpOutput(
      "? (10.0.0.2) at 02:bb:cc:dd:ee:07 on en0 ifscope [ethernet]\n? (10.0.0.3) at a0:bb:cc:dd:ee:07 on en0 ifscope [ethernet]",
    );
    expect(parsed[0]?.metadata?.privateMac).toBe(true);
    expect(parsed[1]?.metadata?.privateMac).toBeUndefined();
  });

  test("skips broadcast and zero MACs", () => {
    const raw = [
      "? (192.168.1.255) at ff:ff:ff:ff:ff:ff on en0 ifscope [ethernet]",
      "? (192.168.1.50) at 00:00:00:00:00:00 on en0 ifscope [ethernet]",
    ].join("\n");
    const parsed = parseArpOutput(raw, 1_700_000_000_000);
    expect(parsed).toHaveLength(0);
  });
});
