# Maximize Device Detection — Implementation Plan

> **For agentic workers:** REQUIRED: Use superpowers:subagent-driven-development (if subagents available) or superpowers:executing-plans to implement this plan. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Maximize the number of devices detected by adding a CoreBluetooth BLE scanner, merging all Bluetooth sources, adding ARP network scanning, fixing 6GHz band detection, and tuning timing parameters.

**Architecture:** Add two new scanner sources (CoreBluetooth BLE Swift binary, ARP table reader). Change Bluetooth scanning from fallback chain to parallel merge of all available sources. Add `network` as a third protocol type. Widen stale/lost timing windows to retain more intermittent devices.

**Tech Stack:** Swift (CoreBluetooth framework), TypeScript/Node.js, Express, WebSocket, vitest

---

## File Structure

| File | Action | Responsibility |
|------|--------|----------------|
| `scripts/ble-scan.swift` | Create | CoreBluetooth BLE scanner binary — discovers nearby BLE peripherals and outputs JSON |
| `src/scanners/bluetooth.ts` | Modify | Change from fallback chain to parallel merge of blueutil + system_profiler + BLE scanner |
| `src/scanners/network.ts` | Create | ARP table scanner — reads `arp -a` output, returns network devices |
| `src/scanners/wifi.ts` | Modify | Fix `bandFromChannel()` to recognize 6GHz channels |
| `src/types.ts` | Modify | Add `"network"` to Protocol union |
| `src/config.ts` | Modify | Increase stale/lost defaults, add BLE scan duration config |
| `src/server.ts` | Modify | Integrate network scanner into scan loop |
| `src/utils/deviceCategory.ts` | Modify | Add protocol-aware handling for `"network"` |
| `public/app.js` | Modify | Handle `network` protocol in rendering (badge, detail label, filter tab) |
| `public/index.html` | Modify | Add Network tab button |
| `public/styles.css` | Modify | Add `.net` protocol badge color |
| `tests/parsers.test.ts` | Modify | Add BLE JSON parser and ARP parser tests |
| `tests/registry.test.ts` | Modify | Add test for network protocol devices |

---

### Task 1: Fix 6GHz Band Detection in Wi-Fi Scanner

**Files:**
- Modify: `src/scanners/wifi.ts:28-39`
- Modify: `tests/parsers.test.ts`

- [ ] **Step 1: Write the failing test for 6GHz channels**

Add to `tests/parsers.test.ts` inside the `wifi parser` describe block:

```typescript
test("recognizes 6GHz channels", () => {
  // Channel 1 in 6GHz band (UNII-5) — airport format
  const raw = `WiFi6E 00:11:22:33:44:66 -55 5 Y US WPA3(SAE/AES/AES)`;
  const parsed = parseAirportOutput(raw, 1_700_000_000_000);
  // Channel 5 is 2.4GHz by range. Test with a true 6GHz channel number:
  // 6GHz channels: 1,5,9,...,233 but numbering overlaps 2.4GHz in airport.
  // Instead test bandFromChannel directly.
});
```

Actually, `bandFromChannel` is not exported. We'll test via `parseCoreWlanJson` which uses band from JSON directly. The fix is to update `bandFromChannel` for the internal code path.

```typescript
import { parseCoreWlanJson } from "../src/scanners/wifi";

test("parseCoreWlanJson handles 6GHz band", () => {
  const input = JSON.stringify([
    { ssid: "WiFi6E", bssid: "00:11:22:33:44:66", rssi: -55, channel: 37, band: "6GHz", security: "WPA3" },
  ]);
  const parsed = parseCoreWlanJson(input, 1_700_000_000_000);
  expect(parsed).toHaveLength(1);
  expect(parsed[0]?.band).toBe("6GHz");
});
```

- [ ] **Step 2: Run test to verify it passes (band comes from JSON, not bandFromChannel)**

Run: `cd /Users/admin/Documents/claude_repo/wifi_scanner && npx vitest run tests/parsers.test.ts`
Expected: PASS (band is passed through from JSON)

- [ ] **Step 3: Fix bandFromChannel to recognize 6GHz channels**

In `src/scanners/wifi.ts`, update the `bandFromChannel` function:

```typescript
function bandFromChannel(channel: string): string | undefined {
  const first = Number(channel.split(",")[0]);
  if (!Number.isFinite(first)) {
    return undefined;
  }
  if (first >= 1 && first <= 14) {
    return "2.4GHz";
  }
  if (first >= 32 && first <= 177) {
    return "5GHz";
  }
  if (first >= 1 && first <= 233 && first % 4 === 1 && first > 14) {
    // 6GHz band channels: 1,5,9,...,233 but we already matched 1-14 above
    // This catches channels like 17,21,...,233 that are in 6GHz UNII bands
    return "6GHz";
  }
  return undefined;
}
```

Wait — 6GHz channels can be 1-233 with various step sizes, but channels 1-14 overlap 2.4GHz numbering. The CoreWLAN scanner already provides band as a string, so `bandFromChannel` is only used for airport/nmcli fallback. For airport, 6GHz channels are numbered differently in the UNII-5 through UNII-8 bands (channels like 1, 5, 9, ..., 229, 233 in 6GHz or equivalently starting from channel 191+). Let's use a simpler approach — channels above 177 are 6GHz:

```typescript
function bandFromChannel(channel: string): string | undefined {
  const first = Number(channel.split(",")[0]);
  if (!Number.isFinite(first)) {
    return undefined;
  }
  if (first >= 1 && first <= 14) {
    return "2.4GHz";
  }
  if (first >= 32 && first <= 177) {
    return "5GHz";
  }
  if (first >= 178) {
    return "6GHz";
  }
  return undefined;
}
```

- [ ] **Step 4: Write test for bandFromChannel via airport parser with high channel**

```typescript
test("airport parser assigns 6GHz band for high channels", () => {
  const raw = `WiFi6E 00:11:22:33:44:66 -55 197 Y US WPA3(SAE/AES/AES)`;
  const parsed = parseAirportOutput(raw, 1_700_000_000_000);
  expect(parsed).toHaveLength(1);
  expect(parsed[0]?.band).toBe("6GHz");
});
```

- [ ] **Step 5: Run tests**

Run: `cd /Users/admin/Documents/claude_repo/wifi_scanner && npx vitest run tests/parsers.test.ts`
Expected: ALL PASS

- [ ] **Step 6: Commit**

```bash
git add src/scanners/wifi.ts tests/parsers.test.ts
git commit -m "feat: add 6GHz band detection for Wi-Fi 6E channels"
```

---

### Task 2: Widen Timing Parameters

**Files:**
- Modify: `src/config.ts`

- [ ] **Step 1: Update default timing values**

In `src/config.ts`, change:

```typescript
export const config = {
  port: Number(process.env.PORT ?? 4020),
  scanIntervalMs: Number(process.env.SCAN_INTERVAL_MS ?? 3000),
  staleAfterMs: Number(process.env.STALE_AFTER_MS ?? 30000),
  lostAfterMs: Number(process.env.LOST_AFTER_MS ?? 120000),
  pruneLostAfterMs: Number(process.env.PRUNE_LOST_AFTER_MS ?? 30 * 60 * 1000),
  rssiWindowSize: Number(process.env.RSSI_WINDOW_SIZE ?? 5),
  bleScanDurationMs: Number(process.env.BLE_SCAN_DURATION_MS ?? 8000),
  mockMode: process.env.MOCK_MODE === "1",
};
```

Changes: `staleAfterMs` 15s→30s, `lostAfterMs` 45s→120s, `pruneLostAfterMs` 10m→30m, added `bleScanDurationMs` 8s.

- [ ] **Step 2: Verify build**

Run: `cd /Users/admin/Documents/claude_repo/wifi_scanner && npx tsc --noEmit`
Expected: No errors

- [ ] **Step 3: Commit**

```bash
git add src/config.ts
git commit -m "feat: widen stale/lost timing to retain more intermittent devices"
```

---

### Task 3: Add `network` Protocol Type

**Files:**
- Modify: `src/types.ts:1`
- Modify: `src/utils/deviceCategory.ts:71-96`

- [ ] **Step 1: Update Protocol union**

In `src/types.ts` line 1, change:

```typescript
export type Protocol = "wifi" | "bluetooth" | "network";
```

- [ ] **Step 2: Update deviceCategory for network protocol**

In `src/utils/deviceCategory.ts`, update the function signature to use the `Protocol` type. Add import at top:

```typescript
import type { Protocol } from "../types";
```

Change line 73:

```typescript
export function inferCategoryFromVendor(
  vendor?: string,
  protocol?: Protocol,
): DeviceCategory {
```

No other changes needed — the function already returns `"Unknown"` at the end for unmatched vendors.

- [ ] **Step 3: Verify build**

Run: `cd /Users/admin/Documents/claude_repo/wifi_scanner && npx tsc --noEmit`
Expected: No errors

- [ ] **Step 4: Commit**

```bash
git add src/types.ts src/utils/deviceCategory.ts
git commit -m "feat: add 'network' protocol type for ARP-discovered devices"
```

---

### Task 4: Create ARP Network Scanner

**Files:**
- Create: `src/scanners/network.ts`
- Modify: `tests/parsers.test.ts`

- [ ] **Step 1: Write failing tests for ARP parser**

Add to `tests/parsers.test.ts`:

```typescript
import { parseArpOutput } from "../src/scanners/network";

describe("network parser", () => {
  test("parses macOS arp -a output", () => {
    const raw = [
      "? (192.168.1.1) at aa:bb:cc:dd:ee:01 on en0 ifscope [ethernet]",
      "? (192.168.1.42) at 11:22:33:44:55:66 on en0 ifscope [ethernet]",
      "? (192.168.1.100) at (incomplete) on en0 ifscope [ethernet]",
      "? (224.0.0.251) at 01:00:5e:00:00:fb on en0 ifscope permanent [ethernet]",
    ].join("\n");

    const parsed = parseArpOutput(raw, 1_700_000_000_000);
    // Should skip incomplete entries and multicast (01:00:5e prefix)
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
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd /Users/admin/Documents/claude_repo/wifi_scanner && npx vitest run tests/parsers.test.ts`
Expected: FAIL — `parseArpOutput` does not exist

- [ ] **Step 3: Implement ARP scanner**

Create `src/scanners/network.ts`:

```typescript
import { runCommand } from "../utils/command";
import type { ScanResult, ScannerState } from "../types";

function normalizeMac(value: string): string {
  return value
    .trim()
    .toUpperCase()
    .split(/[:\-]/)
    .map((octet) => octet.padStart(2, "0"))
    .join(":");
}

function isMulticast(mac: string): boolean {
  const firstOctet = parseInt(mac.split(":")[0], 16);
  return (firstOctet & 0x01) !== 0;
}

function isBroadcast(mac: string): boolean {
  return mac === "FF:FF:FF:FF:FF:FF";
}

function isZero(mac: string): boolean {
  return mac === "00:00:00:00:00:00";
}

export function parseArpOutput(output: string, now = Date.now()): ScanResult[] {
  const lines = output.split("\n").filter((l) => l.trim().length > 0);
  const results: ScanResult[] = [];

  for (const line of lines) {
    // macOS format: ? (IP) at MAC on IFACE ifscope [ethernet]
    const match = line.match(
      /\?\s+\(([^)]+)\)\s+at\s+([0-9a-fA-F:]+)\s+on\s+(\S+)/,
    );
    if (!match) continue;

    const [, ip, macRaw, iface] = match;
    // Note: "incomplete" entries won't match the hex-only MAC regex above, so no extra check needed

    const mac = normalizeMac(macRaw);
    if (isBroadcast(mac) || isZero(mac) || isMulticast(mac)) continue;

    results.push({
      protocol: "network",
      id: mac,
      mac,
      name: ip,
      source: "arp",
      metadata: { ip, interface: iface },
      seenAt: now,
    });
  }

  return results;
}

export async function scanNetwork(
  now = Date.now(),
): Promise<{ devices: ScanResult[]; state: ScannerState }> {
  try {
    const output = await runCommand("arp", ["-a"], 5000);
    const devices = parseArpOutput(output, now);
    return {
      devices,
      state: {
        protocol: "network",
        source: "arp",
        healthy: true,
        lastScanAt: now,
        lastCount: devices.length,
      },
    };
  } catch (error) {
    return {
      devices: [],
      state: {
        protocol: "network",
        source: "arp",
        healthy: false,
        lastScanAt: now,
        lastError: (error as Error).message,
        lastCount: 0,
      },
    };
  }
}
```

- [ ] **Step 4: Run tests**

Run: `cd /Users/admin/Documents/claude_repo/wifi_scanner && npx vitest run tests/parsers.test.ts`
Expected: ALL PASS

- [ ] **Step 5: Commit**

```bash
git add src/scanners/network.ts tests/parsers.test.ts
git commit -m "feat: add ARP table scanner for network device discovery"
```

---

### Task 5: Create CoreBluetooth BLE Swift Scanner

**Files:**
- Create: `scripts/ble-scan.swift`

- [ ] **Step 1: Create the BLE scanner Swift source**

Create `scripts/ble-scan.swift`:

```swift
import Foundation
import CoreBluetooth

class BLEScanner: NSObject, CBCentralManagerDelegate {
    var centralManager: CBCentralManager!
    var discovered: [[String: Any]] = []
    var seen = Set<String>()
    let scanDuration: TimeInterval
    let semaphore = DispatchSemaphore(value: 0)

    init(scanDuration: TimeInterval) {
        self.scanDuration = scanDuration
        super.init()
        let queue = DispatchQueue(label: "ble-scan-queue")
        centralManager = CBCentralManager(delegate: self, queue: queue)
        self.btQueue = queue
    }

    private var btQueue: DispatchQueue!

    func centralManagerDidUpdateState(_ central: CBCentralManager) {
        if central.state == .poweredOn {
            central.scanForPeripherals(withServices: nil, options: [
                CBCentralManagerScanOptionAllowDuplicatesKey: false,
            ])
            btQueue.asyncAfter(deadline: .now() + scanDuration) {
                central.stopScan()
                self.semaphore.signal()
            }
        } else {
            fputs("ERROR: Bluetooth not available (state: \(central.state.rawValue))\n", stderr)
            semaphore.signal()
        }
    }

    func centralManager(_ central: CBCentralManager, didDiscover peripheral: CBPeripheral,
                         advertisementData: [String: Any], rssi RSSI: NSNumber) {
        let id = peripheral.identifier.uuidString
        guard !seen.contains(id) else { return }
        seen.insert(id)

        var entry: [String: Any] = [:]
        entry["id"] = id
        entry["name"] = peripheral.name ?? ""
        entry["rssi"] = RSSI.intValue

        if let txPower = advertisementData[CBAdvertisementDataTxPowerLevelKey] as? NSNumber {
            entry["txPower"] = txPower.intValue
        }
        if let connectable = advertisementData[CBAdvertisementDataIsConnectable] as? NSNumber {
            entry["connectable"] = connectable.boolValue
        }
        if let serviceUUIDs = advertisementData[CBAdvertisementDataServiceUUIDsKey] as? [CBUUID] {
            entry["serviceUUIDs"] = serviceUUIDs.map { $0.uuidString }
        }
        if let mfgData = advertisementData[CBAdvertisementDataManufacturerSpecificDataKey] as? Data {
            if mfgData.count >= 2 {
                let companyId = UInt16(mfgData[0]) | (UInt16(mfgData[1]) << 8)
                entry["manufacturerId"] = companyId
            }
        }

        discovered.append(entry)
    }

    func run() {
        _ = semaphore.wait(timeout: .now() + scanDuration + 2)
    }

    func outputJSON() {
        do {
            let data = try JSONSerialization.data(withJSONObject: discovered, options: [])
            if let json = String(data: data, encoding: .utf8) {
                print(json)
            }
        } catch {
            fputs("ERROR: \(error.localizedDescription)\n", stderr)
            exit(1)
        }
    }
}

// Parse scan duration from args (seconds), default 8
var duration: TimeInterval = 8
if CommandLine.arguments.count > 1, let d = TimeInterval(CommandLine.arguments[1]) {
    duration = d
}

let scanner = BLEScanner(scanDuration: duration)
scanner.run()
scanner.outputJSON()
```

- [ ] **Step 2: Verify Swift compilation**

Run: `cd /Users/admin/Documents/claude_repo/wifi_scanner && swiftc -O -framework CoreBluetooth scripts/ble-scan.swift -o scripts/ble-scan 2>&1`
Expected: Compiles successfully (warnings OK)

- [ ] **Step 3: Add compiled binary to .gitignore**

Add `scripts/ble-scan` to `.gitignore` (keep only the `.swift` source).

- [ ] **Step 4: Commit**

```bash
git add scripts/ble-scan.swift .gitignore
git commit -m "feat: add CoreBluetooth BLE scanner Swift source"
```

---

### Task 6: Integrate BLE Scanner into Bluetooth Module + Merge All Sources

**Files:**
- Modify: `src/scanners/bluetooth.ts`
- Modify: `tests/parsers.test.ts`

- [ ] **Step 1: Write tests for BLE JSON parser**

Add to `tests/parsers.test.ts`:

```typescript
import { parseBleJson } from "../src/scanners/bluetooth";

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
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd /Users/admin/Documents/claude_repo/wifi_scanner && npx vitest run tests/parsers.test.ts`
Expected: FAIL — `parseBleJson` is not exported

- [ ] **Step 3: Add `parseBleJson` function**

Add to `src/scanners/bluetooth.ts`:

```typescript
export function parseBleJson(output: string, now = Date.now()): ScanResult[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(output);
  } catch {
    return [];
  }

  if (!Array.isArray(parsed)) {
    return [];
  }

  const items: ScanResult[] = [];
  for (const entry of parsed) {
    if (!entry || typeof entry !== "object") continue;
    const e = entry as Record<string, unknown>;

    const id = typeof e.id === "string" ? e.id : undefined;
    if (!id) continue;

    const name =
      typeof e.name === "string" && e.name.trim().length > 0
        ? e.name.trim()
        : "BLE Device";

    const metadata: Record<string, string | number | boolean | null> = {};
    if (typeof e.manufacturerId === "number") metadata.manufacturerId = e.manufacturerId;
    if (typeof e.txPower === "number") metadata.txPower = e.txPower;
    if (Array.isArray(e.serviceUUIDs)) metadata.serviceUUIDs = (e.serviceUUIDs as string[]).join(",");

    items.push({
      protocol: "bluetooth",
      id,
      name,
      rssi: parseNumberish(e.rssi),
      connectable: typeof e.connectable === "boolean" ? e.connectable : undefined,
      source: "ble",
      metadata: Object.keys(metadata).length > 0 ? metadata : undefined,
      seenAt: now,
    });
  }

  return items;
}
```

- [ ] **Step 4: Run tests**

Run: `cd /Users/admin/Documents/claude_repo/wifi_scanner && npx vitest run tests/parsers.test.ts`
Expected: ALL PASS

- [ ] **Step 5: Refactor `scanBluetooth` to merge all sources in parallel**

Replace the `scanBluetooth` function in `src/scanners/bluetooth.ts`:

```typescript
import fs from "node:fs";
import path from "node:path";
import { commandExists, runCommand } from "../utils/command";
import type { ScanResult, ScannerState } from "../types";

const SCRIPTS_DIR = path.resolve(__dirname, "../../scripts");
const BLE_SCANNER_PATH = path.join(SCRIPTS_DIR, "ble-scan");
const BLE_SWIFT_SRC = path.join(SCRIPTS_DIR, "ble-scan.swift");

async function ensureBleBinary(): Promise<boolean> {
  if (fs.existsSync(BLE_SCANNER_PATH)) return true;
  if (!fs.existsSync(BLE_SWIFT_SRC)) return false;
  try {
    await runCommand("swiftc", ["-O", "-framework", "CoreBluetooth", BLE_SWIFT_SRC, "-o", BLE_SCANNER_PATH], 60000);
    return true;
  } catch {
    return false;
  }
}

// ... existing parser functions stay ...

export async function scanBluetooth(
  now = Date.now(),
  bleScanDurationMs = 8000,
): Promise<{ devices: ScanResult[]; state: ScannerState }> {
  if (process.platform !== "darwin") {
    // Linux path unchanged — bluetoothctl only
    if (await commandExists("bluetoothctl")) {
      try {
        const output = await runCommand("bluetoothctl", ["devices"], 10000);
        const devices = parseBluetoothCtlDevices(output, now);
        return {
          devices,
          state: {
            protocol: "bluetooth",
            source: "bluetoothctl",
            healthy: true,
            lastScanAt: now,
            lastCount: devices.length,
          },
        };
      } catch (error) {
        return {
          devices: [],
          state: {
            protocol: "bluetooth",
            source: "bluetoothctl",
            healthy: false,
            lastScanAt: now,
            lastError: (error as Error).message,
            lastCount: 0,
          },
        };
      }
    }
    return {
      devices: [],
      state: {
        protocol: "bluetooth",
        source: "unsupported",
        healthy: false,
        lastScanAt: now,
        lastError: "No supported Bluetooth scanner found",
        lastCount: 0,
      },
    };
  }

  // macOS: run all available sources in parallel, merge results
  // Note: BLE devices use CoreBluetooth UUIDs while classic BT uses MAC addresses,
  // so the same physical device may appear as separate entries from different sources.
  const sources: Promise<{ devices: ScanResult[]; source: string }>[] = [];

  // BLE scanner (CoreBluetooth) — compilation folded into the promise to avoid blocking other sources
  const bleDurationSec = String(Math.round(bleScanDurationMs / 1000));
  sources.push(
    ensureBleBinary()
      .then((ok) => {
        if (!ok) return { devices: [] as ScanResult[], source: "ble" };
        return runCommand(BLE_SCANNER_PATH, [bleDurationSec], bleScanDurationMs + 5000)
          .then((output) => ({ devices: parseBleJson(output, now), source: "ble" }));
      })
      .catch(() => ({ devices: [] as ScanResult[], source: "ble" })),
  );

  // blueutil (classic Bluetooth inquiry)
  sources.push(
    commandExists("blueutil")
      .then((exists) => {
        if (!exists) return { devices: [] as ScanResult[], source: "blueutil" };
        return runCommand("blueutil", ["--inquiry", "--format", "json"], 15000)
          .then((output) => ({ devices: parseBlueutilJson(output, now), source: "blueutil" }));
      })
      .catch(() => ({ devices: [] as ScanResult[], source: "blueutil" })),
  );

  // system_profiler (paired/connected devices)
  sources.push(
    runCommand("system_profiler", ["SPBluetoothDataType", "-json"], 16000)
      .then((output) => ({ devices: parseSystemProfilerJson(output, now), source: "system_profiler" }))
      .catch(() => ({ devices: [], source: "system_profiler" })),
  );

  const results = await Promise.all(sources);
  const allDevices = results.flatMap((r) => r.devices);
  const activeSources = results.filter((r) => r.devices.length > 0).map((r) => r.source);

  return {
    devices: allDevices,
    state: {
      protocol: "bluetooth",
      source: activeSources.length > 0 ? activeSources.join("+") : "none",
      healthy: allDevices.length > 0 || sources.length > 0,
      lastScanAt: now,
      lastCount: allDevices.length,
    },
  };
}
```

- [ ] **Step 6: Verify build**

Run: `cd /Users/admin/Documents/claude_repo/wifi_scanner && npx tsc --noEmit`
Expected: No errors

- [ ] **Step 7: Run all tests**

Run: `cd /Users/admin/Documents/claude_repo/wifi_scanner && npx vitest run`
Expected: ALL PASS

- [ ] **Step 8: Commit**

```bash
git add src/scanners/bluetooth.ts tests/parsers.test.ts
git commit -m "feat: add BLE scanner + merge all Bluetooth sources in parallel"
```

---

### Task 7: Integrate Network Scanner into Server

**Files:**
- Modify: `src/server.ts`

- [ ] **Step 1: Import network scanner and wire into scan loop**

Add import at top of `src/server.ts`:

```typescript
import { scanNetwork } from "./scanners/network";
```

Update `scannerStates` initialization to include network:

```typescript
let scannerStates: ScannerState[] = [
  { protocol: "wifi", source: "boot", healthy: false, lastCount: 0 },
  { protocol: "bluetooth", source: "boot", healthy: false, lastCount: 0 },
  { protocol: "network", source: "boot", healthy: false, lastCount: 0 },
];
```

Update `scanOnce` mock mode to include network mock (empty — no mock network devices needed, or optionally add a few):

In the non-mock path, update `Promise.all` to include network:

```typescript
const [wifiResult, bluetoothResult, networkResult] = await Promise.all([
  scanWifi(now),
  scanBluetooth(now, config.bleScanDurationMs),
  scanNetwork(now),
]);
scannerStates = [wifiResult.state, bluetoothResult.state, networkResult.state];

const changed = [
  ...registry.ingest(wifiResult.devices, now),
  ...registry.ingest(bluetoothResult.devices, now),
  ...registry.ingest(networkResult.devices, now),
];
```

- [ ] **Step 2: Pass BLE scan duration config to scanBluetooth**

In the non-mock scan path, the call already uses `config.bleScanDurationMs` as shown above.

- [ ] **Step 3: Verify build**

Run: `cd /Users/admin/Documents/claude_repo/wifi_scanner && npx tsc --noEmit`
Expected: No errors

- [ ] **Step 4: Run all tests**

Run: `cd /Users/admin/Documents/claude_repo/wifi_scanner && npx vitest run`
Expected: ALL PASS

- [ ] **Step 5: Commit**

```bash
git add src/server.ts
git commit -m "feat: integrate network scanner and BLE config into scan loop"
```

---

### Task 8: Update Frontend for Network Protocol

**Files:**
- Modify: `public/index.html`
- Modify: `public/styles.css`
- Modify: `public/app.js`

- [ ] **Step 1: Add Network tab to HTML**

In `public/index.html`, add after the Bluetooth tab button:

```html
<button data-tab="network" class="tab" type="button">Network</button>
```

- [ ] **Step 2: Add network protocol badge color to CSS**

In `public/styles.css`, add after the `.proto-badge.bt` rules:

```css
.proto-badge.net .proto-dot { background: var(--blue); box-shadow: 0 0 4px var(--blue-dim); }
```

And add after `.radar-dot.bt`:

```css
.radar-dot.net {
  background: var(--blue);
  box-shadow: 0 0 8px var(--blue-dim), 0 0 2px var(--blue);
}
```

And add after `.prox-icon.bt`:

```css
.prox-icon.net { background: var(--blue); }
```

And add after `.prox-bar.bt`:

```css
.prox-bar.net { background: var(--blue); }
```

And add after `.rsb-dot.bt`:

```css
.rsb-dot.net { background: var(--blue); box-shadow: 0 0 4px var(--blue-dim); }
```

- [ ] **Step 3: Update app.js for network protocol**

In `public/app.js`, update the `patchRow` function's protocol class logic. Change line 101:

```javascript
const pClass = device.protocol === "wifi" ? "wifi" : device.protocol === "network" ? "net" : "bt";
```

Update the badge label in the same function (line 102):

```javascript
const protoLabel = device.protocol === "wifi" ? "WiFi" : device.protocol === "network" ? "NET" : "BT";
c[0].innerHTML = `<span class="proto-badge ${pClass}"><span class="proto-dot"></span>${protoLabel}</span>`;
```

Update `detailLabel` to handle network protocol:

```javascript
function detailLabel(device) {
  if (device.protocol === "wifi") {
    return [device.channel ? `Ch ${device.channel}` : "", device.band, device.security, device.vendor].filter(Boolean).join(" / ") || "-";
  }
  if (device.protocol === "network") {
    return [device.metadata?.ip, device.metadata?.interface, device.vendor].filter(Boolean).join(" / ") || "-";
  }
  return [device.vendor, device.deviceType, typeof device.connectable === "boolean" ? (device.connectable ? "Connectable" : "Passive") : ""].filter(Boolean).join(" / ") || "-";
}
```

Update the proximity/radar rendering similarly — `pClass` variable:

In `renderProximity` (line 283):
```javascript
const pClass = device.protocol === "wifi" ? "wifi" : device.protocol === "network" ? "net" : "bt";
```

In `renderRadar` (line 329):
```javascript
dot.className = `radar-dot ${device.protocol === "wifi" ? "wifi" : device.protocol === "network" ? "net" : "bt"}`;
```

In radar sidebar (line 345):
```javascript
const pClass = device.protocol === "wifi" ? "wifi" : device.protocol === "network" ? "net" : "bt";
```

- [ ] **Step 4: Test manually in mock mode**

Run: `cd /Users/admin/Documents/claude_repo/wifi_scanner && MOCK_MODE=1 npx tsx src/server.ts`
Open `http://localhost:4020`, verify the UI loads without errors and the Network tab appears.

- [ ] **Step 5: Commit**

```bash
git add public/index.html public/styles.css public/app.js
git commit -m "feat: add network protocol support to frontend UI"
```

---

### Task 9: Add Network Devices to Mock Mode

**Files:**
- Modify: `src/scanners/mock.ts`

- [ ] **Step 1: Add mock network devices**

In `src/scanners/mock.ts`, add a mock network array and update `scanMock`:

```typescript
const mockNetwork = [
  { id: "D4:01:02:03:04:01", name: "192.168.1.1", vendor: "Netgear", baseRssi: -30, ip: "192.168.1.1", iface: "en0" },
  { id: "D4:01:02:03:04:02", name: "192.168.1.42", vendor: "Apple", baseRssi: -35, ip: "192.168.1.42", iface: "en0" },
  { id: "D4:01:02:03:04:03", name: "192.168.1.100", vendor: "Samsung", baseRssi: -40, ip: "192.168.1.100", iface: "en0" },
  { id: "D4:01:02:03:04:04", name: "192.168.1.55", vendor: "Espressif", baseRssi: -45, ip: "192.168.1.55", iface: "en0" },
] as const;
```

Update the `scanMock` function to handle the `"network"` protocol:

```typescript
export function scanMock(protocol: Protocol, now = Date.now()): ScanResult[] {
  const tick = Math.floor(now / 3000);
  if (protocol === "wifi") {
    // ... existing wifi mock ...
  }

  if (protocol === "network") {
    return mockNetwork.map((item) => ({
      protocol,
      id: item.id,
      mac: item.id,
      name: item.name,
      vendor: item.vendor,
      source: "mock",
      metadata: { ip: item.ip, interface: item.iface },
      seenAt: now,
    }));
  }

  // bluetooth
  return mockBluetooth.map((item, idx) => ({
    // ... existing bluetooth mock ...
  }));
}
```

- [ ] **Step 2: Update server mock mode to include network**

In `src/server.ts` inside `scanOnce`, update the mock mode block:

```typescript
if (config.mockMode) {
  const wifi = scanMock("wifi", now);
  const bluetooth = scanMock("bluetooth", now);
  const network = scanMock("network", now);
  scannerStates = [
    { protocol: "wifi", source: "mock", healthy: true, lastScanAt: now, lastCount: wifi.length },
    { protocol: "bluetooth", source: "mock", healthy: true, lastScanAt: now, lastCount: bluetooth.length },
    { protocol: "network", source: "mock", healthy: true, lastScanAt: now, lastCount: network.length },
  ];

  const changed = [
    ...registry.ingest(wifi, now),
    ...registry.ingest(bluetooth, now),
    ...registry.ingest(network, now),
  ];
  const aged = registry.age(now);
  const removed = registry.prune(now);
  emitDelta([...new Set([...changed, ...aged])], removed, now);
  return;
}
```

- [ ] **Step 3: Verify build and tests**

Run: `cd /Users/admin/Documents/claude_repo/wifi_scanner && npx tsc --noEmit && npx vitest run`
Expected: No errors, ALL PASS

- [ ] **Step 4: Test mock mode manually**

Run: `cd /Users/admin/Documents/claude_repo/wifi_scanner && MOCK_MODE=1 npx tsx src/server.ts`
Open `http://localhost:4020` — verify network devices appear in the All Devices table and under the Network tab.

- [ ] **Step 5: Commit**

```bash
git add src/scanners/mock.ts src/server.ts
git commit -m "feat: add mock network devices and integrate into mock scan loop"
```

---

### Task 10: Registry Test for Network Protocol

**Files:**
- Modify: `tests/registry.test.ts`

- [ ] **Step 1: Add test for network protocol ingestion**

```typescript
test("ingests network protocol devices", () => {
  const registry = makeRegistry();
  registry.ingest(
    [
      {
        protocol: "network",
        id: "AA:BB:CC:DD:EE:FF",
        name: "192.168.1.1",
        mac: "AA:BB:CC:DD:EE:FF",
        metadata: { ip: "192.168.1.1", interface: "en0" },
        seenAt: 1000,
      },
    ],
    1000,
  );

  const snapshot = registry.getSnapshot();
  expect(snapshot).toHaveLength(1);
  expect(snapshot[0]?.protocol).toBe("network");
  expect(snapshot[0]?.name).toBe("192.168.1.1");
  expect(snapshot[0]?.metadata?.ip).toBe("192.168.1.1");
});
```

- [ ] **Step 2: Run tests**

Run: `cd /Users/admin/Documents/claude_repo/wifi_scanner && npx vitest run tests/registry.test.ts`
Expected: ALL PASS

- [ ] **Step 3: Commit**

```bash
git add tests/registry.test.ts
git commit -m "test: add registry test for network protocol devices"
```

---

### Task 11: Final Build Verification

- [ ] **Step 1: Full build**

Run: `cd /Users/admin/Documents/claude_repo/wifi_scanner && npm run build`
Expected: Success, no errors

- [ ] **Step 2: Full test suite**

Run: `cd /Users/admin/Documents/claude_repo/wifi_scanner && npm test`
Expected: ALL PASS

- [ ] **Step 3: Update .gitignore for compiled binaries**

Verify `.gitignore` includes:
```
scripts/ble-scan
scripts/wifi-scan
```

- [ ] **Step 4: Final commit if any remaining changes**

```bash
git add -A
git commit -m "chore: final build verification for device detection maximization"
```
