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

# --- Choose Node ---
# macOS can hide the ARP table from Homebrew's Node, leaving the Network tab empty.
# If that happens here, use a Node installed by nvm that can read it.
node_reads_arp() {
    [ -n "$("$1" -p 'require("child_process").execFileSync("/usr/sbin/arp", ["-an"]).toString().trim()' 2>/dev/null)" ]
}
if [[ "$(uname)" == "Darwin" ]] && [ -n "$(arp -an)" ] && ! node_reads_arp node; then
    for candidate in $(ls -d "$HOME"/.nvm/versions/node/*/bin/node 2>/dev/null | sort -rV); do
        if node_reads_arp "$candidate"; then
            export PATH="$(dirname "$candidate"):$PATH"
            break
        fi
    done
    node_reads_arp node || warn "This Node cannot list network devices. Install Node from nodejs.org or nvm."
fi
ok "Using Node $(node -v)"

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
export PORT="${PORT:-4020}"
"$DIR/perimeter-defense" stop || exit 1

# --- Start server ---
echo ""
log "Starting dashboard on http://localhost:$PORT"
echo ""
# Not through the tsx command: it ends the server before it can sign out of the router
exec node --import tsx src/server.ts
