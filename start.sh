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

# --- Compile Swift scanners (macOS) ---
compile_scanner() {
    local name="$1"; shift
    local src="$DIR/scripts/$name.swift" bin="$DIR/scripts/$name"
    if [ ! -f "$bin" ] || [ "$src" -nt "$bin" ]; then
        log "Compiling $name..."
        swiftc -O "$@" "$src" -o "$bin" || fail "Failed to compile $name.swift"
    fi
    ok "$name ready"
}

if [[ "$(uname)" == "Darwin" ]]; then
    bash "$DIR/scripts/build-wifi-app.sh" || fail "Failed to build the Wi-Fi scanner"
    ok "wifi-scan ready"
    compile_scanner ble-scan -framework CoreBluetooth

    log "Checking Location access (click Allow if macOS asks)..."
    LOCATION_RESULT="$(mktemp)"
    open -W -n --stdout "$LOCATION_RESULT" "$DIR/scripts/RadioScope Wi-Fi.app" --args --request-location || true
    if [ "$(cat "$LOCATION_RESULT")" = "authorized" ]; then
        ok "Location access granted"
    else
        warn "No Location access: Wi-Fi names and addresses will be hidden"
    fi
    rm -f "$LOCATION_RESULT"

    # Check Bluetooth
    if system_profiler SPBluetoothDataType -json >/dev/null 2>&1; then
        ok "Bluetooth scanner available (system_profiler)"
    else
        warn "Bluetooth scanning unavailable"
    fi
fi

# --- Stop a previous instance of this dashboard ---
PORT="${PORT:-4020}"
# Listeners only: a plain port match would also include connected browsers
for pid in $(lsof -nP -tiTCP:"$PORT" -sTCP:LISTEN 2>/dev/null || true); do
    cwd="$(lsof -a -p "$pid" -d cwd -Fn 2>/dev/null | sed -n 's/^n//p')"
    if [ "$cwd" != "$DIR" ]; then
        fail "Port $PORT is used by another program (pid $pid). Set PORT to use a different one."
    fi
    warn "Stopping previous instance (pid $pid)..."
    kill "$pid" 2>/dev/null || true
    for _ in 1 2 3 4 5; do
        kill -0 "$pid" 2>/dev/null || break
        sleep 1
    done
    if kill -0 "$pid" 2>/dev/null; then fail "Could not stop pid $pid"; fi
done

# --- Start server ---
echo ""
log "Starting dashboard on http://localhost:$PORT"
echo ""
exec npx tsx src/server.ts
