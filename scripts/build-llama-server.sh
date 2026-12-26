#!/usr/bin/env bash
set -euo pipefail

MACOS_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
SOURCE_ROOT="${LLAMA_SOURCE_ROOT:-$MACOS_ROOT/vendor/llama.cpp}"
BUILD_ROOT="${LLAMA_BUILD_ROOT:-$MACOS_ROOT/build/llama-server-arm64}"
STAGING="$MACOS_ROOT/src/native-macos/vendor"

test -d "$SOURCE_ROOT" || { echo "llama.cpp source not found: $SOURCE_ROOT" >&2; exit 1; }
if [[ "${NATIVE_SOURCE_VERIFY:-1}" != 0 && -f "$SOURCE_ROOT/SOURCE-SHA256SUMS" ]]; then
  (cd "$SOURCE_ROOT" && /usr/bin/shasum -a 256 -c SOURCE-SHA256SUMS)
fi
cmake -S "$SOURCE_ROOT" -B "$BUILD_ROOT" \
  -DCMAKE_BUILD_TYPE=Release -DCMAKE_OSX_ARCHITECTURES=arm64 -DCMAKE_OSX_DEPLOYMENT_TARGET=14.0 \
  -DCMAKE_AR:FILEPATH=/usr/bin/ar -DCMAKE_RANLIB:FILEPATH=/usr/bin/ranlib \
  -DGGML_METAL=ON -DGGML_METAL_EMBED_LIBRARY=ON \
  -DLLAMA_BUILD_SERVER=ON -DLLAMA_BUILD_TESTS=OFF -DLLAMA_BUILD_EXAMPLES=OFF \
  -DBUILD_SHARED_LIBS=OFF -DLLAMA_OPENSSL=OFF
cmake --build "$BUILD_ROOT" --config Release --target llama-server --parallel "${CMAKE_BUILD_PARALLEL_LEVEL:-6}"
mkdir -p "$STAGING"
cp "$BUILD_ROOT/bin/llama-server" "$STAGING/llama-server"
chmod +x "$STAGING/llama-server"
echo "Staged $STAGING/llama-server"
