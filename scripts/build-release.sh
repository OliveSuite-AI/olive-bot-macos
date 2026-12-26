#!/bin/bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DERIVED_DATA_DIR="$ROOT_DIR/build/DerivedData"
PRODUCTS_DIR="$DERIVED_DATA_DIR/Build/Products"
APP_PATH="$PRODUCTS_DIR/Release/PocketPal.app"

# Rebuilding and signing in place can invalidate a running copy's mapped code.
if [[ -f "$APP_PATH/Contents/MacOS/PocketPal" ]] &&
  /usr/sbin/lsof -nP -a -d txt -t "$APP_PATH/Contents/MacOS/PocketPal" >/dev/null; then
  echo "Quit the running Release PocketPal app before rebuilding: $APP_PATH" >&2
  exit 1
fi

if [[ ! -d "$ROOT_DIR/Pods/Pods.xcodeproj" ]]; then
  echo "Missing CocoaPods project. Run npm run generate before building Release." >&2
  exit 1
fi

cd "$ROOT_DIR"

# The app project links static libraries produced by CocoaPods. Build the
# aggregate pod scheme into the same products directory that the app project
# will use; this keeps a clean local Release build reproducible without relying
# on Xcode's workspace discovery.
bash "$ROOT_DIR/scripts/generate-app-icon.sh" --check
xcodebuild \
  -project "$ROOT_DIR/Pods/Pods.xcodeproj" \
  -scheme Pods-PocketPal \
  -configuration Release \
  ARCHS=arm64 \
  -destination 'platform=macOS,arch=arm64' \
  -derivedDataPath "$DERIVED_DATA_DIR" \
  BUILD_DIR="$PRODUCTS_DIR" \
  build

xcodebuild \
  -project "$ROOT_DIR/PocketPal.xcodeproj" \
  -scheme PocketPal \
  -configuration Release \
  ARCHS=arm64 \
  -destination 'platform=macOS,arch=arm64' \
  -derivedDataPath "$DERIVED_DATA_DIR" \
  build

test -d "$APP_PATH"
test -s "$APP_PATH/Contents/Resources/main.jsbundle"
test -f "$APP_PATH/Contents/Resources/AppIcon.icns"

# CocoaPods ships Hermes with its own ad-hoc signature. A local ad-hoc app has
# no team identifier to satisfy Hardened Runtime library validation, so make
# every nested binary use the same runtime flags and add the bypass only to
# this generated test artifact. Production signing should use a real team
# identity and the source entitlements instead.
LOCAL_ENTITLEMENTS="$(mktemp "${TMPDIR:-/tmp}/pocketpal-release-entitlements.XXXXXX")"
trap 'rm -f -- "$LOCAL_ENTITLEMENTS"' EXIT
cp "$ROOT_DIR/PocketPal/PocketPal.entitlements" "$LOCAL_ENTITLEMENTS"
/usr/libexec/PlistBuddy \
  -c 'Add :com.apple.security.cs.disable-library-validation bool true' \
  "$LOCAL_ENTITLEMENTS"
/usr/bin/codesign \
  --force \
  --deep \
  --sign - \
  --options runtime \
  --entitlements "$LOCAL_ENTITLEMENTS" \
  --timestamp=none \
  "$APP_PATH"
/usr/bin/codesign --verify --deep --strict --verbose=2 "$APP_PATH"

echo "Release app built and signed for local testing: $APP_PATH"
