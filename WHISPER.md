# Whisper build and model conversion

For quantizing the converted model and importing it into Olive, see the
[model quantization guide](docs/MODEL_QUANTIZATION.md#2-quantize-a-whisper-speech-recognition-model).

Build the Apple Silicon server from the included `vendor/whisper.cpp` snapshot:

```sh
npm run build:whisper
```

The script uses a Release arm64 macOS 14 build with Metal embedded in the
binary and stages `src/native-macos/vendor/whisper-server`. It does not fetch
source or binaries.

To convert `sam2ai/whisper-small-or` (or another compatible Hugging Face
Transformers Whisper checkpoint), first clone/export that checkpoint locally,
then run:

```sh
npm run convert:whisper -- /path/to/whisper-small-or
```

The wrapper invokes whisper.cpp's official `models/convert-h5-to-ggml.py`.
That converter loads `WhisperForConditionalGeneration` through Transformers;
install its Python dependencies in the environment used for conversion. The
optional second directory overrides the included minimal OpenAI `whisper`
converter sources under `vendor/openai-whisper`. It must be the OpenAI Python
source checkout, not whisper.cpp. Keep an override at the revision expected by the selected
whisper.cpp converter (record and, when reproducibility matters, enforce its
full SHA with `OPENAI_WHISPER_REVISION=...`). Do not mix an unrelated fork or
revision: changes to `whisper/model.py` can make conversion fail or produce an
incompatible model. The default output is
`build/models/ggml-whisper-small-or.bin`; the generated GGML file remains a
local build artifact.

Build and run the macOS app after staging both artifacts:

  npm run pods
  npm run build

The app copies whisper-server into the app bundle, starts it from the Models
screen on 127.0.0.1:8092, and the Chat screen's Record button captures and
transcribes microphone audio through that sidecar. Do not expose this server
on the LAN.

The current upstream whisper.cpp language table does not define the or
language id. Olive therefore starts the sidecar with language auto-detection
and omits or from the request. Confirm the converted checkpoint and real Odia
audio on the target model before shipping; adding a native Odia tokenizer or
language id requires a matching upstream whisper.cpp change.
