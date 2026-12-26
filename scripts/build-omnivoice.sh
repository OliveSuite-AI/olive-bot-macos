#!/bin/bash
set -euo pipefail
MACOS_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
SOURCE_ROOT="${OMNIVOICE_SOURCE_ROOT:-$MACOS_ROOT/vendor/omnivoice}"
BUILD_ROOT="$MACOS_ROOT/build/omnivoice"
mkdir -p "$BUILD_ROOT"
test -d "$SOURCE_ROOT" || { echo "OmniVoice source not found: $SOURCE_ROOT" >&2; exit 1; }
# Export only the public C ABI. llama.rn bundles another GGML version;
# its internal quantization symbols must never bind to OmniVoice's copy.
sed -nE 's/^OV_API .* (ov_[a-zA-Z0-9_]+)\(.*/_\1/p' \
  "$SOURCE_ROOT/src/omnivoice.h" > "$BUILD_ROOT/exports.txt"
if [[ "${NATIVE_SOURCE_VERIFY:-1}" != 0 && -f "$SOURCE_ROOT/SOURCE-SHA256SUMS" ]]; then
  (cd "$SOURCE_ROOT" && /usr/bin/shasum -a 256 -c SOURCE-SHA256SUMS)
fi
cmake -S "$SOURCE_ROOT" -B "$BUILD_ROOT" \
  -DCMAKE_BUILD_TYPE=Release -DCMAKE_OSX_ARCHITECTURES=arm64 -DCMAKE_OSX_DEPLOYMENT_TARGET=14.0 \
  -DCMAKE_AR:FILEPATH=/usr/bin/ar -DCMAKE_RANLIB:FILEPATH=/usr/bin/ranlib \
  -DBUILD_SHARED_LIBS=OFF -DOMNIVOICE_SHARED=ON -DGGML_METAL=ON -DGGML_METAL_EMBED_LIBRARY=ON \
  -DGGML_VULKAN=OFF -DGGML_CUDA=OFF -DGGML_NATIVE=OFF -DGGML_BACKEND_DL=OFF \
  -DCMAKE_INSTALL_NAME_DIR=@rpath -DCMAKE_BUILD_WITH_INSTALL_NAME_DIR=ON \
  "-DCMAKE_SHARED_LINKER_FLAGS=-Wl,-exported_symbols_list,$BUILD_ROOT/exports.txt"
cmake --build "$BUILD_ROOT" --target omnivoice omnivoice-tts-server --parallel 6
STAGING="$MACOS_ROOT/src/native-macos/vendor"
mkdir -p "$STAGING"
cp "$BUILD_ROOT/libomnivoice.dylib" "$STAGING/"
cp "$BUILD_ROOT/omnivoice-tts-server" "$STAGING/"
