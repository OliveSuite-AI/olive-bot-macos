#!/usr/bin/env bash
set -euo pipefail

MACOS_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
SOURCE_ROOT="${RAG_SOURCE_ROOT:-$MACOS_ROOT/../qvac-fabric-llm.cpp}"
BUILD_ROOT="${RAG_BUILD_ROOT:-$MACOS_ROOT/build/rag-arm64}"
OUT="$BUILD_ROOT/libpocketpal-rag.a"

for source in ggml/src/ggml-vector-index.cpp ggml/src/ggml-vector-index-turbovec.cpp \
  ggml/src/ggml-vector-index-search.cpp ggml/src/ggml-vector-index-persistence.cpp; do
  test -f "$SOURCE_ROOT/$source" || { echo "TurboVec source missing: $SOURCE_ROOT/$source" >&2; exit 1; }
done
mkdir -p "$BUILD_ROOT"
if [[ "${RAG_SKIP_SOURCE_VERIFY:-0}" != 1 ]]; then
  (cd "$SOURCE_ROOT" && /usr/bin/shasum -a 256 -c "$MACOS_ROOT/PocketPal/rag/vendor/SOURCE-SHA256SUMS")
fi
CXXFLAGS=(-O3 -std=c++17 -arch arm64 -mmacosx-version-min=14.0
  -I"$SOURCE_ROOT/ggml/include" -I"$SOURCE_ROOT/ggml/src")
for source in ggml-vector-index.cpp ggml-vector-index-turbovec.cpp ggml-vector-index-search.cpp ggml-vector-index-persistence.cpp; do
  /usr/bin/clang++ "${CXXFLAGS[@]}" -c "$SOURCE_ROOT/ggml/src/$source" -o "$BUILD_ROOT/${source%.cpp}.o"
done
/usr/bin/libtool -static -o "$OUT" "$BUILD_ROOT"/*.o
echo "Built $OUT from $SOURCE_ROOT"
