#!/usr/bin/env bash
# Builds the Wi-Fi scanner as an app bundle if it is missing or out of date. macOS only
# shows Wi-Fi names to programs with Location access, and only an app can ask for it.
set -euo pipefail

DIR="$(cd "$(dirname "$0")" && pwd)"
APP="$DIR/RadioScope Wi-Fi.app"
BIN="$APP/Contents/MacOS/wifi-scan"
SRC="$DIR/wifi-scan.swift"
PLIST="$DIR/wifi-scan-Info.plist"

# Rebuilding changes the signature, which can make macOS ask for permission again
if [ -f "$BIN" ] && [ ! "$SRC" -nt "$BIN" ] && [ ! "$PLIST" -nt "$BIN" ]; then
    exit 0
fi

mkdir -p "$APP/Contents/MacOS"
cp "$PLIST" "$APP/Contents/Info.plist"
swiftc -O -framework CoreWLAN -framework CoreLocation "$SRC" -o "$BIN"
codesign --force --sign - "$APP"
