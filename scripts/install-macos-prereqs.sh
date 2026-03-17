#!/usr/bin/env bash
set -euo pipefail

if [[ "$(uname -s)" != "Darwin" ]]; then
  echo "This script is for macOS only."
  exit 1
fi

if ! command -v brew >/dev/null 2>&1; then
  echo "Homebrew is required. Install it from https://brew.sh and rerun this script."
  exit 1
fi

echo "Checking blueutil..."
if brew list --versions blueutil >/dev/null 2>&1; then
  echo "blueutil already installed."
else
  echo "Installing blueutil..."
  brew install blueutil
fi

AIRPORT_PATH="/System/Library/PrivateFrameworks/Apple80211.framework/Versions/Current/Resources/airport"
if [[ -x "$AIRPORT_PATH" ]]; then
  echo "Wi-Fi scanner binary found at:"
  echo "  $AIRPORT_PATH"
else
  echo "Wi-Fi scanner binary not found at:"
  echo "  $AIRPORT_PATH"
  echo "The dashboard can still run, but Wi-Fi discovery may not be available."
fi

echo "macOS prerequisites are ready."
