# Wi-Fi + Bluetooth Local Dashboard

Local real-time dashboard for nearby Wi-Fi and Bluetooth devices with fast UI updates.

## Stack

- Backend: Node.js + TypeScript + Express + WebSocket
- Frontend: static HTML/CSS/JS with incremental row updates
- Scanners:
  - Wi-Fi: `airport` (macOS), `nmcli` (Linux)
  - Bluetooth: `blueutil` or `system_profiler` (macOS), `bluetoothctl` (Linux)
  - Mock mode for hardware-free dev

## Run

```bash
npm install
npm run dev
```

Open `http://localhost:4020`.

## Environment

- `PORT` default: `4020`
- `SCAN_INTERVAL_MS` default: `3000`
- `STALE_AFTER_MS` default: `15000`
- `LOST_AFTER_MS` default: `45000`
- `PRUNE_LOST_AFTER_MS` default: `600000`
- `RSSI_WINDOW_SIZE` default: `5`
- `MOCK_MODE=1` enables synthetic nearby devices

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
- Bluetooth nearby discovery on macOS is most accurate with `blueutil`; `system_profiler` fallback can be less complete.
- Vendor names are derived from scanner output when available, or from `data/oui.tsv` by MAC OUI prefix.
