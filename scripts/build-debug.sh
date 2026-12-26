#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DERIVED_DATA_DIR="$ROOT_DIR/build/DerivedData"
PRODUCTS_DIR="$DERIVED_DATA_DIR/Build/Products"
APP_PATH="$PRODUCTS_DIR/Debug/PocketPal.app"

# Rebuilding and signing in place can invalidate a running copy's mapped code.
if [[ -f "$APP_PATH/Contents/MacOS/PocketPal" ]] &&
  /usr/sbin/lsof -nP -a -d txt -t "$APP_PATH/Contents/MacOS/PocketPal" >/dev/null; then
  echo "Quit the running Debug PocketPal app before rebuilding: $APP_PATH" >&2
  exit 1
fi

if [[ ! -d "$ROOT_DIR/Pods/Pods.xcodeproj" ]]; then
  echo "Missing CocoaPods project. Run npm run generate before building Debug." >&2
  exit 1
fi

cd "$ROOT_DIR"
bash "$ROOT_DIR/scripts/generate-app-icon.sh" --check

# Build Pods explicitly so configuration-specific artifacts such as Hermes
# match Debug before the app project links the static pod libraries.
xcodebuild \
  -project "$ROOT_DIR/Pods/Pods.xcodeproj" \
  -scheme Pods-PocketPal \
  -configuration Debug \
  ARCHS=arm64 \
  -destination 'platform=macOS,arch=arm64' \
  -derivedDataPath "$DERIVED_DATA_DIR" \
  BUILD_DIR="$PRODUCTS_DIR" \
  build

xcodebuild \
  -project "$ROOT_DIR/PocketPal.xcodeproj" \
  -scheme PocketPal \
  -configuration Debug \
  ARCHS=arm64 \
  -destination 'platform=macOS,arch=arm64' \
  -derivedDataPath "$DERIVED_DATA_DIR" \
  build

test -d "$APP_PATH"
test -s "$APP_PATH/Contents/Resources/main.jsbundle"
test -f "$APP_PATH/Contents/Resources/AppIcon.icns"
echo "Debug app built: $APP_PATH"
