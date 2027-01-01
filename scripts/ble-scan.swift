import Foundation
import CoreBluetooth

struct Peripheral {
    var name = ""
    var rssi: [Int] = []
    var fields: [String: Any] = [:]
}

/// Listens for BLE advertisements for a fixed time. Repeat advertisements are kept so
/// that the reported RSSI is a median rather than a single noisy reading.
class BLEScanner: NSObject, CBCentralManagerDelegate {
    private var centralManager: CBCentralManager!
    private let queue = DispatchQueue(label: "ble-scan-queue")
    private let semaphore = DispatchSemaphore(value: 0)
    private let scanDuration: TimeInterval
    private var found: [String: Peripheral] = [:]
    private var started = false
    private var failure: String?

    init(scanDuration: TimeInterval) {
        self.scanDuration = scanDuration
        super.init()
        centralManager = CBCentralManager(delegate: self, queue: queue)
    }

    private func fail(_ message: String) {
        failure = message
        semaphore.signal()
    }

    func centralManagerDidUpdateState(_ central: CBCentralManager) {
        switch central.state {
        case .poweredOn:
            guard !started else { return }
            started = true
            central.scanForPeripherals(withServices: nil, options: [
                CBCentralManagerScanOptionAllowDuplicatesKey: true,
            ])
            queue.asyncAfter(deadline: .now() + scanDuration) {
                central.stopScan()
                self.semaphore.signal()
            }
        case .poweredOff:
            fail("Bluetooth is turned off")
        case .unauthorized:
            fail("Bluetooth permission denied (System Settings > Privacy & Security > Bluetooth)")
        case .unsupported:
            fail("Bluetooth LE is not supported on this Mac")
        default:
            break // .unknown and .resetting are transient; wait for the next update
        }
    }

    func centralManager(_ central: CBCentralManager, didDiscover peripheral: CBPeripheral,
                        advertisementData: [String: Any], rssi RSSI: NSNumber) {
        let id = peripheral.identifier.uuidString
        var entry = found[id] ?? Peripheral()

        // 127 means the RSSI could not be read
        if RSSI.intValue < 0 { entry.rssi.append(RSSI.intValue) }

        let advertised = advertisementData[CBAdvertisementDataLocalNameKey] as? String
        if let name = advertised ?? peripheral.name, !name.isEmpty { entry.name = name }

        if let txPower = advertisementData[CBAdvertisementDataTxPowerLevelKey] as? NSNumber {
            entry.fields["txPower"] = txPower.intValue
        }
        if let connectable = advertisementData[CBAdvertisementDataIsConnectable] as? NSNumber {
            entry.fields["connectable"] = connectable.boolValue
        }
        if let uuids = advertisementData[CBAdvertisementDataServiceUUIDsKey] as? [CBUUID] {
            entry.fields["serviceUUIDs"] = uuids.map { $0.uuidString }
        }
        if let data = advertisementData[CBAdvertisementDataManufacturerDataKey] as? Data, data.count >= 2 {
            entry.fields["manufacturerId"] = Int(data[0]) | (Int(data[1]) << 8)
        }
        found[id] = entry
    }

    func run() throws -> Data {
        let timedOut = semaphore.wait(timeout: .now() + scanDuration + 2) == .timedOut
        return try queue.sync {
            if let message = failure ?? (timedOut ? "Bluetooth did not become ready" : nil) {
                throw NSError(domain: "ble-scan", code: 1, userInfo: [NSLocalizedDescriptionKey: message])
            }
            let output = found.map { id, entry -> [String: Any] in
                var json = entry.fields
                json["id"] = id
                json["name"] = entry.name
                if !entry.rssi.isEmpty {
                    json["rssi"] = entry.rssi.sorted()[entry.rssi.count / 2]
                }
                return json
            }
            return try JSONSerialization.data(withJSONObject: output)
        }
    }
}

// Usage: ble-scan [seconds]
let duration = CommandLine.arguments.dropFirst().first.flatMap(TimeInterval.init) ?? 8

do {
    print(String(decoding: try BLEScanner(scanDuration: duration).run(), as: UTF8.self))
} catch {
    fputs("\(error.localizedDescription)\n", stderr)
    exit(1)
}
