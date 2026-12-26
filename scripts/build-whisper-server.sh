#!/usr/bin/env bash
set -euo pipefail

MACOS_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
SOURCE_ROOT="${WHISPER_SOURCE_ROOT:-$MACOS_ROOT/vendor/whisper.cpp}"
BUILD_ROOT="${WHISPER_BUILD_ROOT:-$MACOS_ROOT/build/whisper-server-arm64}"
STAGING="$MACOS_ROOT/src/native-macos/vendor"

test -d "$SOURCE_ROOT" || { echo "Whisper source not found: $SOURCE_ROOT" >&2; exit 1; }
test -f "$SOURCE_ROOT/CMakeLists.txt" || { echo "Not a whisper.cpp source root: $SOURCE_ROOT" >&2; exit 1; }
if [[ "${NATIVE_SOURCE_VERIFY:-1}" != 0 && -f "$SOURCE_ROOT/SOURCE-SHA256SUMS" ]]; then
  (cd "$SOURCE_ROOT" && /usr/bin/shasum -a 256 -c SOURCE-SHA256SUMS)
fi
mkdir -p "$STAGING"
test -d "$STAGING"

cmake -S "$SOURCE_ROOT" -B "$BUILD_ROOT" \
  -DCMAKE_BUILD_TYPE=Release \
  -DCMAKE_OSX_ARCHITECTURES=arm64 \
  -DCMAKE_OSX_DEPLOYMENT_TARGET=14.0 \
  -DCMAKE_AR:FILEPATH=/usr/bin/ar -DCMAKE_RANLIB:FILEPATH=/usr/bin/ranlib \
  -DGGML_METAL=ON \
  -DGGML_METAL_EMBED_LIBRARY=ON \
  -DWHISPER_BUILD_SERVER=ON \
  -DWHISPER_BUILD_TESTS=OFF \
  -DWHISPER_BUILD_EXAMPLES=ON \
  -DBUILD_SHARED_LIBS=OFF
cmake --build "$BUILD_ROOT" --config Release --target whisper-server --parallel "${CMAKE_BUILD_PARALLEL_LEVEL:-6}"
test -d "$BUILD_ROOT"

SERVER="$BUILD_ROOT/bin/whisper-server"
if [[ ! -x "$SERVER" ]]; then
  SERVER="$BUILD_ROOT/whisper-server"
fi
test -x "$SERVER" || { echo "whisper-server was not produced in $BUILD_ROOT" >&2; exit 1; }
cp -f "$SERVER" "$STAGING/whisper-server"
chmod +x "$STAGING/whisper-server"
echo "Staged $STAGING/whisper-server"
