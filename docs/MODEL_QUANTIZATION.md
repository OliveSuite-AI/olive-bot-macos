# Model conversion and quantization for Olive

[Product overview](../README.md) · [Build guide](BUILDING.md) · [Whisper guide](../WHISPER.md)

This guide takes a **compatible model checkpoint** through conversion,
quantization, validation, and import into Olive on Apple Silicon. Run commands
from the repository root unless a section says otherwise.

Quantization reduces the precision of model weights to save storage and memory.
It does not add support for an unsupported architecture, turn a chat model into
a speech model, or guarantee that a model fits your Mac. A `.gguf` extension alone
does not establish compatibility.

## Choose the right path

| Model role | Olive input | Conversion and quantization tool | Current integration |
| --- | --- | --- | --- |
| Text chat / instruction model | Compatible GGUF | Included llama.cpp converter and `llama-quantize` | Import through **Local AI** and select **Load for chat** |
| Speech recognition | Whisper GGML `.bin` | Included Whisper converter and `whisper-quantize` | Import through **Listening & speech** and select for listening |
| Speech synthesis | OmniVoice base GGUF **and** audio tokenizer/codec GGUF | Included OmniVoice converter and its own `quantize` tool | Configure both files in **Settings → Speech model files** |
| Knowledge embeddings | Pinned EmbeddingGemma GGUF | Managed by Olive | Not an arbitrary user-selectable embedding model |

Vision projectors, diffusion models, arbitrary TTS architectures, MLX model
folders, ONNX models, and PyTorch checkpoint files cannot be made importable
simply by renaming or quantizing them. This guide covers Olive's current text,
Whisper, and OmniVoice workflows, not every model family.

## Before you start

- Complete the [Mac setup and source build](BUILDING.md#build-and-open).
- Keep the original checkpoint and tokenizer files. Work on new output files.
- Check the model's license and download/access requirements; Olive's MIT
  license does not replace the model's terms.
- Allow space for the original checkpoint, a high-precision GGUF intermediate,
  and the quantized result. Conversion can use substantially more memory and
  disk than inference with the final file.
- Use a chat/instruction checkpoint with the intended tokenizer and chat
  template. LoRA adapters need to be merged or handled with a compatible adapter
  workflow first; they are not standalone model weights.

### Python environment

Use Python 3.11 or 3.12 for the examples. Python is needed for checkpoint
conversion, not for quantizing an existing high-precision GGUF with the native
tools.

```sh
python3 -m venv build/quantization-venv
source build/quantization-venv/bin/activate
python -m pip install --upgrade pip
python -m pip install -r vendor/llama.cpp/requirements/requirements-convert_hf_to_gguf.txt
python -m pip install ./vendor/llama.cpp/gguf-py huggingface_hub
mkdir -p build/quantization
```

The included requirements describe the converter snapshot shipped with this
repository. Use that converter and its requirements together; do not assume a
newer converter's output is supported by Olive's bundled runtimes. After a
successful conversion environment is established, save its installed versions:

```sh
python -m pip freeze > build/quantization/python-requirements.lock.txt
```

## 1. Quantize a chat model

### A. Obtain a complete checkpoint

If you already have a complete local checkpoint, use its directory in the
conversion command below. Otherwise, download the original weights and tokenizer
from the model publisher. Replace both placeholder values before running:

```sh
MODEL_REPO="ORG/MODEL"
MODEL_REVISION="REPLACE_WITH_FULL_COMMIT_SHA"
hf download "$MODEL_REPO" \
  --revision "$MODEL_REVISION" \
  --local-dir build/quantization/chat-checkpoint
```

Gated repositories may require `hf auth login` and acceptance of the publisher's
terms. Keep credentials out of scripts, commits, and published model metadata.
Include all weight shards, `config.json`, and the publisher's tokenizer files.
Prefer original F16/BF16/F32 weights over a pre-quantized GPTQ/AWQ checkpoint.

### B. Check converter support and produce GGUF

```sh
python vendor/llama.cpp/convert_hf_to_gguf.py --print-supported-models

python vendor/llama.cpp/convert_hf_to_gguf.py \
  build/quantization/chat-checkpoint \
  --outfile build/quantization/chat-f16.gguf \
  --outtype f16
```

If the converter reports an unsupported architecture or tokenizer, stop and
check compatibility. Successful conversion is only the first check: Olive uses
both a bundled llama-server and the `llama.rn` runtime, whose model support can
differ. Validate in the app as well as in the server.

If you already have an unquantized F16/BF16/F32 GGUF from a trusted publisher,
skip conversion and use it as the quantizer input.

### C. Build the quantizer and choose precision

After `npm run build:llama` or `npm run setup`, the CMake build directory exists:

```sh
cmake --build build/llama-server-arm64 \
  --target llama-quantize --parallel 4

build/llama-server-arm64/bin/llama-quantize \
  build/quantization/chat-f16.gguf \
  build/quantization/chat-Q4_K_M.gguf Q4_K_M
```

| Format | When to evaluate it |
| --- | --- |
| `Q4_K_M` | A practical first candidate when memory and file size matter |
| `Q5_K_M` | A larger candidate to compare when the Q4 result loses useful quality |
| `Q8_0` | A higher-precision candidate when memory allows |
| F16/BF16 | A reference for comparison, with significantly larger weight storage |

For another precision, change **both** the output filename and the final type
argument. A filename is a label, not proof of the tensors' actual precision.
Mixed quantization formats retain some tensors at higher precision.

Always derive candidates from the high-precision source. Avoid repeated
quantization such as Q8 → Q4 → Q3; the tool's `--allow-requantize` option can
introduce additional quality loss. Importance-matrix quantization is an advanced
option; it needs representative calibration data and model-specific evaluation.

Weight memory is only part of the budget. KV cache, context length, working
buffers, macOS, and concurrent speech/embedding models also consume unified
memory. A model's file size is not its total runtime memory requirement.

### D. Test the GGUF before import

Start a temporary loopback server in one terminal:

```sh
build/llama-server-arm64/bin/llama-server \
  --model build/quantization/chat-Q4_K_M.gguf \
  --host 127.0.0.1 --port 18090 --ctx-size 2048
```

In a second terminal, wait for a successful health response and test chat:

```sh
curl --fail http://127.0.0.1:18090/health
curl --fail http://127.0.0.1:18090/v1/chat/completions \
  -H 'Content-Type: application/json' \
  -d '{"messages":[{"role":"user","content":"Explain photosynthesis in two sentences."}],"max_tokens":128,"stream":false}'
```

Compare responses against the high-precision model using the same prompts,
template, context, and generation settings. Test your actual language and tasks,
including Odia if relevant. Check instruction following, repetition, malformed
output, and factual degradation. Stop this temporary server with **Ctrl+C**.

### E. Import into Olive

1. In **Local AI**, stop the running local AI service before changing models.
2. Choose **Import model** and select `chat-Q4_K_M.gguf`.
3. Choose **Load for chat** for the imported file.
4. Start a new conversation and verify the selected model and its responses.

The **Start local AI** convenience action prepares the recommended TinyOlive
and OmniVoice models; it is not a general selector for every imported file.
For a custom model, use its own **Load for chat** action. If standalone server
loading succeeds but app loading fails, check the bundled `llama.rn` runtime's
architecture and quantization support.

## 2. Quantize a Whisper speech-recognition model

Whisper uses a different file format and quantizer from chat models. Use a
compatible Whisper checkpoint, not a general speech model or an LLM GGUF.

For a local Transformers Whisper checkpoint, install the converter dependencies
in the activated environment and convert it:

```sh
python -m pip install torch transformers numpy

WHISPER_MODEL_NAME=my-whisper npm run convert:whisper -- \
  /absolute/path/to/whisper-checkpoint
```

The checkpoint needs the files expected by the included converter, including
`config.json`, weights, and `vocab.json`. The wrapper uses the included OpenAI
Whisper mel filters and writes `build/models/ggml-my-whisper.bin`. Use a new
model name/output location if an artifact with that name already exists.

Build and run the **Whisper** quantizer after `npm run build:whisper`:

```sh
cmake --build build/whisper-server-arm64 \
  --target whisper-quantize whisper-cli --parallel 4

build/whisper-server-arm64/bin/whisper-quantize \
  build/models/ggml-my-whisper.bin \
  build/models/ggml-my-whisper-q5_0.bin q5_0

build/whisper-server-arm64/bin/whisper-cli \
  -m build/models/ggml-my-whisper-q5_0.bin \
  -f /absolute/path/to/test-16khz-mono.wav
```

Use a representative 16-bit PCM, 16 kHz, mono WAV. If necessary, convert a test
recording with an independently installed FFmpeg:

```sh
ffmpeg -i recording.wav -ar 16000 -ac 1 -c:a pcm_s16le test-16khz-mono.wav
```

Compare transcription accuracy and latency against the unquantized `.bin`,
including quiet speech, names, and target-language audio. In Olive, open
**Local AI → Listening & speech → Import Whisper .bin**, select the resulting
file for listening, and start the listening server. See [Whisper details](../WHISPER.md)
for the current Odia language-ID limitation.

## 3. Quantize an OmniVoice speech model

OmniVoice needs **two compatible files**: the base speech model and its audio
tokenizer/codec. Use the OmniVoice converter and quantizer shipped in this
repository; the llama chat quantizer is not a substitute for its tensor policy.

The included converter expects the OmniVoice checkpoint layout, including the
matching audio tokenizer weights. Arbitrary TTS checkpoints are unsupported.
Inspect its [conversion implementation](../vendor/omnivoice/convert.py) and
[engine documentation](../vendor/omnivoice/README.md) before preparing the inputs.

The converter uses directories relative to its own location. Copy it to an
output workspace so conversion does not write model weights into `vendor/`:

```sh
mkdir -p build/quantization/omnivoice/checkpoints/OmniVoice
cp vendor/omnivoice/convert.py build/quantization/omnivoice/convert.py
```

Place the complete compatible checkpoint in that `checkpoints/OmniVoice`
directory. The included converter reads this layout:

```text
checkpoints/OmniVoice/
├── config.json
├── model.safetensors
├── tokenizer.json
└── audio_tokenizer/
    ├── config.json
    └── model.safetensors
```

A differently sharded checkpoint is not interchangeable with these expected
files. Keep its publisher's other metadata as well, then run:

```sh
python build/quantization/omnivoice/convert.py

cmake --build build/omnivoice --target quantize --parallel 4

build/omnivoice/quantize \
  build/quantization/omnivoice/models/omnivoice-base-F32.gguf \
  build/quantization/omnivoice/models/omnivoice-base-Q4_K_M.gguf Q4_K_M

build/omnivoice/quantize \
  build/quantization/omnivoice/models/omnivoice-tokenizer-F32.gguf \
  build/quantization/omnivoice/models/omnivoice-tokenizer-Q4_K_M.gguf Q4_K_M
```

The tool retains sensitive tensors at higher precision. Do not force every
tensor to four bits or infer the complete tensor layout from the output name.
Import both resulting GGUF files through **Local AI → Import model**. Then, in
**Settings → Speech model files**, select the base model and codec for their
respective roles and save preferences. Do not choose **Load for chat** for these
speech files; importing a file into the library does not make it a chat model.

**Current integration limit:** `DesktopStore.startTTS()` starts the recommended
pair from its model manifest and overwrites these preferences. Saving custom
paths does not guarantee normal playback will use them. Validate a custom pair
at the engine level and integrate its selection into startup before treating it
as an app-supported configuration. See [OmniVoice startup behavior](OMNIVOICE.md#custom-model-selection-limitation).

Compare generated speech against the original pair for intelligibility,
pronunciation, silence, clipping, and stability. Test English and Odia separately
when relevant. Keep the source pair to diagnose quality regressions.

## 4. Embeddings and knowledge indexes

The current application pins EmbeddingGemma's filename, revision, and SHA-256 in
[`app/DesktopStore.js`](../app/DesktopStore.js). Renaming a different embedding
model to that filename fails verification and does not make it compatible.

Changing embedding architecture or precision is a developer change: update the
model metadata and hash intentionally, verify embedding behavior/dimensions,
and rebuild affected indexes. Query vectors and stored document vectors must
come from the same embedding model configuration. Do not reuse an old index
after changing that configuration.

## Troubleshooting

| Symptom | What to check |
| --- | --- |
| Unsupported architecture or tokenizer during conversion | Compare the checkpoint configuration with the included converter's supported-model list. Quantization cannot fix missing architecture support. |
| Unknown tensor type or architecture at load time | The converter/quantizer may be newer than one of Olive's runtimes. Use included tools and validate both server and app loading. |
| GGUF loads but replies are poor or repetitive | Check the original checkpoint, tokenizer, instruction/chat template, and generation settings; compare with the high-precision baseline. |
| Out of memory or severe swapping | Reduce context length or model size, choose a smaller quantization candidate, and stop unused speech/embedding workloads. |
| Quantizer executable is missing | Build the explicit target above. Setup builds runtime servers, not every auxiliary tool. |
| Whisper rejects a file | Use Whisper GGML `.bin`, not GGUF, ONNX, or renamed checkpoint files. |
| Speech is corrupt or silent | Confirm the OmniVoice base/codec pairing and use its dedicated quantizer. Compare against the unquantized pair. |
| Knowledge results change after an embedding update | Rebuild the index with the same model configuration used for queries. |

## Record and share a reproducible result

```sh
shasum -a 256 build/quantization/chat-Q4_K_M.gguf
git rev-parse HEAD
```

Record the source repository and exact revision, original license, converter and
quantizer versions, complete commands, output hashes, quantization types, Mac
hardware, context settings, and evaluation results. Publish model files only
under terms that permit redistribution. Keep weights and intermediate artifacts
out of application-source commits.

The command paths in this guide are tied to Olive's included snapshots. For
background, consult the upstream [llama.cpp quantization guide](https://github.com/ggml-org/llama.cpp/blob/master/tools/quantize/README.md)
and [Whisper quantization documentation](https://github.com/ggml-org/whisper.cpp#quantization).
Their latest commands can differ from this repository's pinned tools.
