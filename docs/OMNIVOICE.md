# How Olive uses OmniVoice

[Documentation index](README.md) · [Architecture](ARCHITECTURE.md) · [Quantization guide](MODEL_QUANTIZATION.md#3-quantize-an-omnivoice-speech-model)

OmniVoice supplies local text-to-speech inference. The included C++ engine lives
in [`vendor/omnivoice/`](../vendor/omnivoice/); its README identifies the
[ServeurpersoCom/omnivoice.cpp](https://github.com/ServeurpersoCom/omnivoice.cpp)
project and the separate OmniVoice model family. The snapshot was imported from
a local working tree without a recorded exact upstream commit. Its
`SOURCE-SHA256SUMS` records the included contents.

## Engine, model, and codec

| Component | Meaning |
| --- | --- |
| C++ engine | Executable/library code compiled from `vendor/omnivoice` |
| Base model GGUF | Speech-generation weights |
| Audio tokenizer/codec GGUF | Audio encoding/decoding weights used with the base model |
| Platform audio | Native playback, cancellation, and playback-state events |

The base model and codec are separate inputs. Neither is a chat-model replacement.
The app's default manifest names `omnivoice-base-Q4_K_M.gguf` and
`omnivoice-tokenizer-Q4_K_M.gguf` from `OliveVoice/omnivoice-q4km`. Those weight
files are downloaded separately and have their own provenance and license terms.

## The active playback path

```mermaid
sequenceDiagram
    participant S as DesktopStore
    participant P as DesktopPlatform
    participant O as OmniVoice server
    S->>P: startTTS(model, codec, loopback, 8091)
    P->>O: Launch bundled process
    S->>P: synthesizeSpeech(text, voice)
    P->>O: HTTP POST /v1/audio/speech
    O-->>P: WAV audio
    P-->>S: Native playback state
```

[`DesktopStore.startTTS` and `speak`](../app/DesktopStore.js) orchestrate this
path. [`DesktopPlatform.mm`](../PocketPal/DesktopPlatform.mm) launches the
process and sends speech requests, then handles WAV playback and controls.
The raw TTS server is restricted to loopback even when chat LAN access is enabled.

### Custom model selection limitation

The current Settings UI can store speech-model and codec choices. However,
`DesktopStore.startTTS()` obtains the recommended files from `omniManifest` and
writes those paths into preferences before launching the sidecar. Normal
playback starts this service if it is not already running.

Consequently, saving a custom pair in Settings is not proof that the next
playback will use it. Custom-pair integration needs an intentional change to
the startup selection path, or separate engine-level validation with explicit
`--model` and `--codec` arguments. This is a current implementation boundary,
not a limitation of the GGUF container itself.

## The direct native bridge

[`LocalAIRuntimeMacOS.mm`](../src/native-macos/LocalAIRuntimeMacOS.mm) registers
the React Native module named `LocalAIRuntime`. It exposes `omniInit`,
`omniSynthesize`, `omniCancel`, and `omniDestroy` around the `ov_*` C API.
[`src/native/LocalAIRuntime.macos.ts`](../src/native/LocalAIRuntime.macos.ts)
and the macOS TTS service provide JavaScript wrappers.

The direct path is compiled and available, but normal `DesktopStore.speak`
uses the HTTP sidecar path described above. The bridge also has
`synthesizeStreamText`, which is an HTTP audio client rather than direct C API
inference. Do not infer the active transport from a method name alone.

## Build and link contract

```sh
npm run native
```

[`scripts/build-omnivoice.sh`](../scripts/build-omnivoice.sh) verifies the source
manifest, builds arm64 for macOS 14 with embedded Metal, and produces:

- `build/omnivoice/libomnivoice.dylib`
- `build/omnivoice/omnivoice-tts-server`

Both are staged in `src/native-macos/vendor`. The Xcode specification links the
dylib and embeds it in `Contents/Frameworks`, while the server goes in
`Contents/MacOS`. The app's local audio CocoaPod compiles the bridge and includes
the engine's public header; it does not supply downloaded weights.

The build exposes only the public `ov_*` symbols from the dylib. This prevents
OmniVoice's internal GGML implementation from binding accidentally to the copy
used by llama.rn. Do not remove symbol isolation or substitute arbitrary GGML
libraries without reviewing ABI compatibility and testing both inference paths.

## Dependencies and licensing

The snapshot contains its own GGML source, cpp-httplib for HTTP, and yyjson for
JSON processing. The engine's [license](../vendor/omnivoice/LICENSE) is MIT;
cpp-httplib has its own [MIT notice](../vendor/omnivoice/vendor/cpp-httplib/LICENSE),
and yyjson's MIT notice is embedded in its
[header](../vendor/omnivoice/vendor/yyjson/yyjson.h) and C implementation.

These code licenses do not establish the terms for every model or codec file.
Check the exact weight repository and revision before redistributing models.
The engine README's broad language-coverage claims are also not a measurement
of Olive's configured model quality; test each language and voice you ship.

## Updating safely

Record the source origin, exact upstream revision when available, local patches,
and source manifest. Rebuild the engine and app, then verify the dylib load path,
exported symbols, server startup, paired-model compatibility, and playback
completion/cancellation. Test the direct bridge separately if you change it.
Compare speech intelligibility and stability on actual target-language samples.
