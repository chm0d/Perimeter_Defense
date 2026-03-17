import Foundation
import CoreWLAN
import CoreLocation

class LocationDelegate: NSObject, CLLocationManagerDelegate {
    let semaphore = DispatchSemaphore(value: 0)
    func locationManager(_ manager: CLLocationManager, didChangeAuthorization status: CLAuthorizationStatus) {
        semaphore.signal()
    }
}

let locationManager = CLLocationManager()
let locationDelegate = LocationDelegate()
locationManager.delegate = locationDelegate

// Request location access (needed for SSID/BSSID visibility)
if CLLocationManager.authorizationStatus() == .notDetermined {
    locationManager.requestAlwaysAuthorization()
    _ = locationDelegate.semaphore.wait(timeout: .now() + 2)
}

let client = CWWiFiClient.shared()
guard let iface = client.interface() else {
    fputs("ERROR: no Wi-Fi interface found\n", stderr)
    exit(1)
}

do {
    let networks = try iface.scanForNetworks(withSSID: nil)
    var results: [[String: Any]] = []
    for n in networks {
        var entry: [String: Any] = [:]
        entry["ssid"] = n.ssid ?? ""
        entry["bssid"] = n.bssid ?? ""
        entry["rssi"] = n.rssiValue
        entry["noise"] = n.noiseMeasurement
        entry["channel"] = n.wlanChannel?.channelNumber ?? 0
        let band = n.wlanChannel?.channelBand
        if band == .band2GHz {
            entry["band"] = "2.4GHz"
        } else if band == .band5GHz {
            entry["band"] = "5GHz"
        } else {
            entry["band"] = "unknown"
        }
        if #available(macOS 13.0, *) {
            if band == .band6GHz {
                entry["band"] = "6GHz"
            }
        }
        var secStr = "unknown"
        if n.supportsSecurity(.wpa3Personal) || n.supportsSecurity(.wpa3Enterprise) {
            secStr = "WPA3"
        } else if n.supportsSecurity(.wpa2Personal) || n.supportsSecurity(.wpa2Enterprise) {
            secStr = "WPA2"
        } else if n.supportsSecurity(.wpaPersonal) || n.supportsSecurity(.wpaEnterprise) {
            secStr = "WPA"
        } else if n.supportsSecurity(.dynamicWEP) {
            secStr = "WEP"
        } else if n.supportsSecurity(.none) {
            secStr = "open"
        }
        entry["security"] = secStr
        results.append(entry)
    }
    let data = try JSONSerialization.data(withJSONObject: results, options: [])
    if let json = String(data: data, encoding: .utf8) {
        print(json)
    }
} catch {
    fputs("ERROR: \(error.localizedDescription)\n", stderr)
    exit(1)
}
