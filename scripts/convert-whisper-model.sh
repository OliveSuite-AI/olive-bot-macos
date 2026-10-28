#!/usr/bin/env bash
set -euo pipefail

MACOS_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
MODEL_ROOT="${1:-${WHISPER_MODEL_ROOT:-}}"
OPENAI_ROOT="${2:-${OPENAI_WHISPER_SOURCE_ROOT:-$MACOS_ROOT/vendor/openai-whisper}}"
OUTPUT_ROOT="${3:-${WHISPER_MODEL_OUTPUT_ROOT:-$MACOS_ROOT/build/models}}"
WHISPER_SOURCE_ROOT="${WHISPER_SOURCE_ROOT:-$MACOS_ROOT/vendor/whisper.cpp}"
CONVERTER="${WHISPER_CONVERTER:-$WHISPER_SOURCE_ROOT/models/convert-h5-to-ggml.py}"
MODEL_NAME="${WHISPER_MODEL_NAME:-whisper-small-or}"

if [[ -z "$MODEL_ROOT" ]]; then
  echo "Usage: $0 <Transformers checkpoint directory> [OpenAI whisper source] [output directory]" >&2
  exit 2
fi
test -d "$MODEL_ROOT" || { echo "Whisper model directory not found: $MODEL_ROOT" >&2; exit 1; }
test -f "$MODEL_ROOT/config.json" || { echo "Transformers config.json not found: $MODEL_ROOT" >&2; exit 1; }
test -d "$OPENAI_ROOT" || { echo "OpenAI whisper source not found: $OPENAI_ROOT" >&2; exit 1; }
test -f "$OPENAI_ROOT/whisper/model.py" || { echo "OpenAI whisper model.py not found: $OPENAI_ROOT" >&2; exit 1; }
test -d "$WHISPER_SOURCE_ROOT" || { echo "whisper.cpp source not found: $WHISPER_SOURCE_ROOT" >&2; exit 1; }
test -f "$CONVERTER" || { echo "Official converter not found: $CONVERTER" >&2; exit 1; }
command -v python3 >/dev/null || { echo "python3 is required" >&2; exit 1; }

if [[ -n "${OPENAI_WHISPER_REVISION:-}" ]]; then
  test -d "$OPENAI_ROOT/.git" || { echo "OPENAI_WHISPER_REVISION requires a git checkout: $OPENAI_ROOT" >&2; exit 1; }
  ACTUAL_REVISION="$(git -C "$OPENAI_ROOT" rev-parse HEAD)"
  test "$ACTUAL_REVISION" = "$OPENAI_WHISPER_REVISION" || {
    echo "OpenAI whisper revision mismatch: expected $OPENAI_WHISPER_REVISION, got $ACTUAL_REVISION" >&2
    exit 1
  }
fi

mkdir -p "$OUTPUT_ROOT"
test -d "$OUTPUT_ROOT"
python3 "$CONVERTER" "$MODEL_ROOT" "$OPENAI_ROOT" "$OUTPUT_ROOT"
test -f "$OUTPUT_ROOT/ggml-model.bin" || { echo "Converter did not produce ggml-model.bin" >&2; exit 1; }
mv -f "$OUTPUT_ROOT/ggml-model.bin" "$OUTPUT_ROOT/ggml-$MODEL_NAME.bin"
echo "Wrote $OUTPUT_ROOT/ggml-$MODEL_NAME.bin"
