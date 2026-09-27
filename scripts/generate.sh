#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
xcodegen generate --spec project.yml
pod install
mkdir -p PocketPal.xcworkspace/xcshareddata/xcschemes
cp PocketPal.xcodeproj/xcshareddata/xcschemes/PocketPal.xcscheme PocketPal.xcworkspace/xcshareddata/xcschemes/PocketPal.xcscheme
