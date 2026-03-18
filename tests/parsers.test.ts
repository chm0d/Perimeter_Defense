import { describe, expect, test } from "vitest";
import { parseBleJson, parseBlueutilJson } from "../src/scanners/bluetooth";
import { parseArpOutput } from "../src/scanners/network";
import { parseAirportOutput, parseCoreWlanJson, parseNmcliOutput } from "../src/scanners/wifi";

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
    const raw = "Office|00:11:22:33:44:55|149|5745|78|WPA2\nGuest|66:77:88:99:AA:BB|1|2412|40|WPA2";
    const parsed = parseNmcliOutput(raw, 1_700_000_000_000);

    expect(parsed).toHaveLength(2);
    expect(parsed[0]?.rssi).toBe(-61);
    expect(parsed[1]?.band).toBe("2.4GHz");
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

describe("BLE parser", () => {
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

  test("skips broadcast and zero MACs", () => {
    const raw = [
      "? (192.168.1.255) at ff:ff:ff:ff:ff:ff on en0 ifscope [ethernet]",
      "? (192.168.1.50) at 00:00:00:00:00:00 on en0 ifscope [ethernet]",
    ].join("\n");
    const parsed = parseArpOutput(raw, 1_700_000_000_000);
    expect(parsed).toHaveLength(0);
  });
});
