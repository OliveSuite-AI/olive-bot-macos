#!/bin/bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
MASTER="$ROOT_DIR/PocketPal/Assets/PocketPal-AppIcon-Master.png"
ICON_DIR="$ROOT_DIR/PocketPal/Assets.xcassets/AppIcon.appiconset"
MODE="generate"

case "${1:-}" in
  "") ;;
  --check) MODE="check" ;;
  *)
    echo "Usage: $0 [--check]" >&2
    exit 2
    ;;
esac

if ! command -v sips >/dev/null 2>&1; then
  echo "sips is required to generate the macOS app icon." >&2
  exit 1
fi

if [[ ! -f "$MASTER" ]]; then
  echo "Missing app icon master: $MASTER" >&2
  exit 1
fi

read_dimension() {
  local dimension="$1"
  local file="$2"
  sips -g "$dimension" "$file" 2>/dev/null \
    | awk -v key="$dimension:" '$1 == key { print $2; exit }'
}

assert_dimensions() {
  local file="$1"
  local expected_width="$2"
  local expected_height="$3"
  local actual_width
  local actual_height

  if [[ ! -f "$file" ]]; then
    echo "Missing icon asset: $file" >&2
    exit 1
  fi

  actual_width="$(read_dimension pixelWidth "$file")"
  actual_height="$(read_dimension pixelHeight "$file")"
  if [[ "$actual_width" != "$expected_width" || "$actual_height" != "$expected_height" ]]; then
    echo "Unexpected dimensions for $file: ${actual_width}x${actual_height}; expected ${expected_width}x${expected_height}." >&2
    exit 1
  fi
}

assert_dimensions "$MASTER" 1024 1024

ICON_SPECS=(
  "icon_16x16.png 16"
  "icon_16x16@2x.png 32"
  "icon_32x32.png 32"
  "icon_32x32@2x.png 64"
  "icon_128x128.png 128"
  "icon_128x128@2x.png 256"
  "icon_256x256.png 256"
  "icon_256x256@2x.png 512"
  "icon_512x512.png 512"
  "icon_512x512@2x.png 1024"
)

if [[ "$MODE" == "generate" ]]; then
  for spec in "${ICON_SPECS[@]}"; do
    read -r filename pixels <<< "$spec"
    sips -s format png -z "$pixels" "$pixels" "$MASTER" \
      --out "$ICON_DIR/$filename" >/dev/null
  done
fi

for spec in "${ICON_SPECS[@]}"; do
  read -r filename pixels <<< "$spec"
  assert_dimensions "$ICON_DIR/$filename" "$pixels" "$pixels"
done

if [[ "$MODE" == "generate" ]]; then
  echo "App icon generation and validation passed: ${#ICON_SPECS[@]} assets plus a 1024x1024 master."
else
  echo "App icon validation passed: ${#ICON_SPECS[@]} assets plus a 1024x1024 master."
fi
