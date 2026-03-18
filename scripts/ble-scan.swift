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
        if let mfgData = advertisementData[CBAdvertisementDataManufacturerDataKey] as? Data {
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
