#!/usr/bin/env bash
set -euo pipefail

DIR="$(cd "$(dirname "$0")" && pwd)"
cd "$DIR"

# --- Colors ---
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
CYAN='\033[0;36m'
NC='\033[0m'

log()  { echo -e "${CYAN}[start]${NC} $*"; }
ok()   { echo -e "${GREEN}[  ok ]${NC} $*"; }
warn() { echo -e "${YELLOW}[warn]${NC} $*"; }
fail() { echo -e "${RED}[fail]${NC} $*"; exit 1; }

# --- Node modules ---
if [ ! -d node_modules ]; then
    log "Installing dependencies..."
    npm install || fail "npm install failed"
    ok "Dependencies installed"
fi

# --- Compile Wi-Fi scanner (macOS) ---
if [[ "$(uname)" == "Darwin" ]]; then
    SWIFT_SRC="$DIR/scripts/wifi-scan.swift"
    SWIFT_BIN="$DIR/scripts/wifi-scan"

    if [ -f "$SWIFT_SRC" ]; then
        if [ ! -f "$SWIFT_BIN" ] || [ "$SWIFT_SRC" -nt "$SWIFT_BIN" ]; then
            log "Compiling CoreWLAN Wi-Fi scanner..."
            swiftc -O -framework CoreWLAN -framework CoreLocation "$SWIFT_SRC" -o "$SWIFT_BIN" \
                || fail "Failed to compile wifi-scan.swift"
            ok "Wi-Fi scanner compiled"
        else
            ok "Wi-Fi scanner binary up to date"
        fi
    fi

    # Test scanner
    if [ -f "$SWIFT_BIN" ]; then
        COUNT=$("$SWIFT_BIN" 2>/dev/null | python3 -c "import json,sys; print(len(json.load(sys.stdin)))" 2>/dev/null || echo "0")
        if [ "$COUNT" -gt 0 ] 2>/dev/null; then
            ok "Wi-Fi scanner working ($COUNT networks found)"
        else
            warn "Wi-Fi scanner returned 0 networks (Location Services may not be enabled)"
        fi
    fi

    # Check Bluetooth
    if system_profiler SPBluetoothDataType -json >/dev/null 2>&1; then
        ok "Bluetooth scanner available (system_profiler)"
    else
        warn "Bluetooth scanning unavailable"
    fi
fi

# --- Kill existing instance on the same port ---
PORT="${PORT:-4020}"
EXISTING=$(lsof -ti:"$PORT" 2>/dev/null || true)
if [ -n "$EXISTING" ]; then
    warn "Port $PORT in use (pid $EXISTING), stopping..."
    kill -9 $EXISTING 2>/dev/null || true
    # Wait until port is actually free (up to 5s)
    for i in 1 2 3 4 5; do
        if ! lsof -ti:"$PORT" >/dev/null 2>&1; then
            break
        fi
        sleep 1
    done
    if lsof -ti:"$PORT" >/dev/null 2>&1; then
        fail "Could not free port $PORT"
    fi
    ok "Port $PORT freed"
fi

# --- Start server ---
echo ""
log "Starting dashboard on http://localhost:$PORT"
echo ""
exec npx tsx src/server.ts
