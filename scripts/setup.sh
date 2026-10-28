#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
if [[ "$(uname -s)" != Darwin || "$(uname -m)" != arm64 ]]; then
  echo 'Olive requires an Apple Silicon Mac running macOS 14 or newer.' >&2
  exit 1
fi
if (( $(sw_vers -productVersion | cut -d. -f1) < 14 )); then
  echo 'macOS 14 or newer is required.' >&2
  exit 1
fi
for tool in node npm xcodebuild xcodegen pod cmake; do
  command -v "$tool" >/dev/null || { echo "Missing $tool. See README.md prerequisites." >&2; exit 1; }
done
node -e 'const [major,minor]=process.versions.node.split(".").map(Number); if(major<22 || major===22 && minor<21) throw Error("Node >=22.21 is required")'
xcodebuild -version
npm ci
npm run build:llama
npm run build:whisper
npm run native
npm run generate
npm run build:release
