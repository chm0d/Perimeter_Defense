# Wi-Fi + Bluetooth Dashboard Context

> This is a log of the original build session. Scanners, defaults and host settings have changed since; see `README.md` for current behaviour.

## Original Request

Build a lightweight, highly accurate, fast-rendering web dashboard that shows active nearby Wi-Fi and Bluetooth devices with a modern professional UI.

## Agreed Technical Direction

- Not browser-only device discovery.
- Use a local scanner backend + web UI.
- macOS-first scanning support, Linux fallbacks.
- Real-time updates via WebSocket deltas.
- Keep implementation lightweight and fast.

## What Was Implemented

### Project scaffold

- Created a new TypeScript Node project from an empty repo.
- Added scripts for dev/build/start/test.
- Added strict TypeScript config and gitignore.

### Backend services

- `src/server.ts`
  - Express static server + APIs:
    - `GET /api/health`
    - `GET /api/snapshot`
  - WebSocket endpoint at `/ws`.
  - Scan loop + aging loop + delta broadcasting.
  - Supports normal mode and `MOCK_MODE=1`.

- `src/registry.ts`
  - Device deduplication by `protocol:id`.
  - RSSI rolling average smoothing.
  - Status lifecycle:
    - `active`
    - `stale`
    - `lost`
  - Lost-device pruning.
  - Stats aggregation:
    - total seen
    - active counts
    - strongest Wi-Fi/Bluetooth
    - new in last 5 min

- `src/scanners/wifi.ts`
  - macOS: `airport -s` parser.
  - Linux: `nmcli` parser.
  - Normalized fields (SSID, BSSID, RSSI, channel/band/security, etc.).

- `src/scanners/bluetooth.ts`
  - macOS: `blueutil` parser, fallback `system_profiler`.
  - Linux: `bluetoothctl` parser.
  - Normalized fields (name, MAC, RSSI, type, connectable, etc.).

- `src/scanners/mock.ts`
  - Synthetic Wi-Fi + Bluetooth devices for demo/dev mode.

- `src/utils/command.ts`
  - Command execution helpers + command existence checks.

- `src/types.ts`, `src/config.ts`
  - Shared payload/models + runtime config.

### Frontend dashboard

- `public/index.html`, `public/styles.css`, `public/app.js`
  - Real-time live table with delta patching.
  - Summary cards.
  - Search, status filter, protocol filters, sort controls.
  - Responsive modern visual design.
  - Fast rendering behavior:
    - keyed row patching
    - requestAnimationFrame batching
    - avoid full-table redraw per message

### Testing

- `tests/parsers.test.ts`
  - Wi-Fi parser coverage (`airport`, `nmcli`).
  - Bluetooth parser coverage (`blueutil` JSON).

- `tests/registry.test.ts`
  - Deduping.
  - Status transitions over time.
  - RSSI smoothing behavior.

## Vendor/OUI Enhancements Added

- Added MAC OUI vendor lookup support:
  - `src/utils/vendor.ts`
  - Loads optional `data/oui.tsv` or `OUI_DB_PATH`.
  - Registry now infers vendor when scanner vendor is missing.

- Added OUI update script:
  - `scripts/update-oui-db.mjs`
  - Downloads IEEE OUI CSV and writes `data/oui.tsv`.

- Added macOS prerequisites script:
  - `scripts/install-macos-prereqs.sh`
  - Installs `blueutil` via Homebrew and checks Wi-Fi scanner path.

- Added npm scripts:
  - `npm run update:oui-db`
  - `npm run install:macos-prereqs`

- Added vendor tests:
  - `tests/vendor.test.ts`

- Added generated OUI DB ignore:
  - `.gitignore` includes `data/oui.tsv`
  - `data/.gitkeep` added

## Validation and Execution Results

- `npm run build` passed.
- `npm test` passed (all test files).
- `npm run install:macos-prereqs` succeeded (installed `blueutil`).
- `npm run update:oui-db` succeeded and wrote ~39k OUI entries.
- Server health checks succeeded in mock mode.

## Runtime Findings / Constraints

- On this machine:
  - Wi-Fi `airport` binary was not found at:
    - `/System/Library/PrivateFrameworks/Apple80211.framework/Versions/Current/Resources/airport`
  - Bluetooth scanning via `blueutil` fails when Bluetooth power is off.
- In non-mock mode, scanners report unhealthy until these host conditions are fixed.
- In mock mode, scanners are healthy and dashboard data streams normally.

## URLs Verified During Session

- `http://localhost:4020`
- `http://127.0.0.1:3000`
- `http://192.168.50.101:3000` (LAN IP at verification time)

## Files Added/Changed (session scope)

- `package.json`
- `tsconfig.json`
- `.gitignore`
- `README.md`
- `src/types.ts`
- `src/config.ts`
- `src/server.ts`
- `src/registry.ts`
- `src/utils/command.ts`
- `src/utils/vendor.ts`
- `src/scanners/wifi.ts`
- `src/scanners/bluetooth.ts`
- `src/scanners/mock.ts`
- `public/index.html`
- `public/styles.css`
- `public/app.js`
- `tests/parsers.test.ts`
- `tests/registry.test.ts`
- `tests/vendor.test.ts`
- `scripts/install-macos-prereqs.sh`
- `scripts/update-oui-db.mjs`
- `data/.gitkeep`
- `context.md` (this file)

## Current Goals (Next Steps)

1. Verify browser access path and settle on one stable URL/port for your environment.
2. Enable real hardware scanning (non-mock):
   - restore/confirm macOS Wi-Fi scan capability, or add alternate macOS Wi-Fi scanner path.
   - turn Bluetooth power on and verify `blueutil --inquiry`.
3. Improve operational robustness:
   - add explicit scanner error banners in UI.
   - add process manager/dev start script for persistent local runs.
4. Optional quality upgrades:
   - richer vendor enrichment and caching strategy.
   - device history/trend view.
   - export snapshot (CSV/JSON).
