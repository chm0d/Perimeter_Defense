# Wi-Fi + Bluetooth Local Dashboard

Local real-time dashboard for nearby Wi-Fi and Bluetooth devices with fast UI updates.

## Stack

- Backend: Node.js + TypeScript + Express + WebSocket
- Frontend: static HTML/CSS/JS with incremental row updates
- Scanners:
  - Wi-Fi: CoreWLAN Swift helper, falling back to `airport` (macOS); `nmcli` (Linux)
  - Bluetooth: CoreBluetooth Swift helper, `blueutil` and `system_profiler`, merged (macOS); `bluetoothctl` (Linux)
  - Network: a regular sweep of your own subnet, read back from the ARP table (`arp -a`), with names from Bonjour
  - Mock mode for hardware-free dev

## Run

```bash
./radioscope start     # start in the background
./radioscope stop      # stop it
./radioscope status    # is it running, and where?
```

Also available: `restart` and `logs`. The first start installs dependencies, and on macOS compiles the scanners (needs the Xcode command line tools) and asks for Location access.

Open `http://localhost:4020`, or from another device on your network, the LAN address that `start` prints. The dashboard keeps running after you close the terminal, until you stop it or restart the computer.

For development, `npm install` and then `npm run dev` runs it in the foreground.

## Environment

- `HOST` default: `0.0.0.0` (anyone on your network can open the dashboard, without a login). `127.0.0.1` restricts it to this computer
- `PORT` default: `4020`
- `SCAN_INTERVAL_MS` default: `3000` (pause between the end of a scan and the next one, per scanner)
- `BLE_SCAN_DURATION_MS` default: `8000`
- `DISCOVERY_INTERVAL_MS` default: `60000` (pause between network sweeps)
- `DISCOVERY=0` turns the sweeps off. They send one small packet to every address, which a workplace network may flag as scanning
- `STALE_AFTER_MS` default: `30000`
- `LOST_AFTER_MS` default: `120000`
- `PRUNE_LOST_AFTER_MS` default: `1800000`
- `RSSI_WINDOW_SIZE` default: `5`
- `MOCK_MODE=1` enables synthetic nearby devices

## Security alerts

The Security tab flags:

- **High:** your router's hardware address changed (possible traffic interception), or a known Wi-Fi name is broadcast with weaker security (possible fake hotspot)
- **Medium:** an unfamiliar access point uses the name of a known secured network
- **Notice:** a device never seen before joined your network

For the first 10 minutes on a network, everything present is accepted as normal (`SECURITY_LEARNING_MS`). Alerts stay until you mark them as expected, which only works on the computer running the dashboard. What it has learned is kept in `data/security.json` (`SECURITY_FILE`); delete that file to start over.

These are hints, not proof, and no alerts does not mean the network is safe. It does not inspect traffic, and cannot tell whether something already present during learning is malicious.

## Validate

```bash
npm run build
npm test
```

## Optional setup

- macOS scanner prerequisites (installs `blueutil` via Homebrew):

```bash
npm run install:macos-prereqs
```

- Build local OUI vendor database for MAC-to-vendor lookup:

```bash
npm run update:oui-db
```

This writes `data/oui.tsv`. You can also set a custom path with `OUI_DB_PATH=/path/to/oui.tsv`.

## Notes on accuracy

- Browser-only discovery is not used; scanning is done via local OS tools.
- Discovery quality depends on platform permissions and hardware support.
- macOS hides Wi-Fi names and addresses unless the scanner app, "RadioScope Wi-Fi", has Location access. `./radioscope start` asks for it. Without it, networks are numbered by signal strength and cannot be tracked reliably.
- A device using both classic Bluetooth and BLE can appear twice, because macOS gives BLE devices random IDs instead of addresses.
- If the Network tab is empty on macOS, check which Node you use (`./radioscope` picks a working one automatically): Homebrew's build can get an empty ARP table where the one from nodejs.org or nvm works. Also allow your terminal in System Settings > Privacy & Security > Local Network.
- Network discovery covers private IPv4 networks this computer is directly on (only the surrounding /24 if larger than a /22). It cannot see guest networks, other VLANs, or devices that are asleep or isolated by the router. Devices can stay listed for some minutes after they leave.
- Distances are rough estimates from signal strength. Radar angles are arbitrary.
- 6GHz channel numbers overlap with other bands. The band is exact when the scanner reports it or the frequency, and a best guess otherwise.
- Vendor names are derived from scanner output when available, or from `data/oui.tsv` by MAC OUI prefix.
