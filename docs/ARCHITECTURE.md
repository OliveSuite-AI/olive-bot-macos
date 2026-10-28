# How Olive is built

[Documentation index](README.md) · [Build instructions](BUILDING.md) · [Dependency inventory](SOURCES.md)

Olive is a React Native macOS application with Objective-C++ integrations,
in-process inference, and bundled native server processes. Its public app name
is Olive; the Xcode target and several internal paths retain the PocketPal name.

For request-level details, see the [ASR](ASR.md), [LLM](LLM.md), and [TTS](TTS.md)
pipeline guides. [Capacity and scaling](SCALING.md) explains what the current
controls provide and what larger workloads would still require.

## Runtime map

```mermaid
flowchart TD
    UI[React interface and MobX store] --> DB[WatermelonDB and SQLite]
    UI --> RN[llama.rn in-process inference]
    UI --> DP[DesktopPlatform native module]
    DP --> LLM[QVAC llama-server]
    DP --> TTS[OmniVoice TTS server]
    DP --> ASR[Whisper server]
    UI --> RAG[JavaScript retrieval service]
    RAG --> RN
    RAG --> RP[RAGPlatform native module]
    RP --> TV[QVAC TurboVec static library]
    UI --> AUDIO[LocalAIRuntimeMacOS audio module]
    AUDIO --> OV[OmniVoice C API]
```

Arrows indicate available integration paths, not that every path runs for every
request. Normal speech playback uses DesktopPlatform and the OmniVoice server;
the native module also exposes direct C API inference and an HTTP audio fallback.

## Where responsibilities live

| Layer | Implementation | Responsibility |
| --- | --- | --- |
| UI | [`app/App.jsx`](../app/App.jsx), [`app/screens.jsx`](../app/screens.jsx), [`app/ui.jsx`](../app/ui.jsx) | Conversations, models, Pals, StudyPal, settings, and benchmarks |
| State and orchestration | [`app/DesktopStore.js`](../app/DesktopStore.js) | Model lifecycle, downloads, prompts, persistence, cancellation, and speech |
| Database | [`app/database.js`](../app/database.js), [`src/database/`](../src/database/) | Local schema, migrations, model classes, and SQLite adapter |
| Chat and embeddings | `llama.rn` plus bundled llama-server | In-process completion/embeddings and server-backed chat |
| Native platform | [`PocketPal/DesktopPlatform.mm`](../PocketPal/DesktopPlatform.mm) | File selection, downloads, server processes, microphone capture, and playback |
| Knowledge retrieval | [`app/rag/`](../app/rag/), [`PocketPal/RAGPlatform.mm`](../PocketPal/RAGPlatform.mm) | Document preparation, embeddings, ranking, citations, and native index persistence |
| Audio bridge | [`src/native-macos/`](../src/native-macos/) | OmniVoice C API binding and native audio handling |
| Device integration | [`PocketPal/ESP32Platform.mm`](../PocketPal/ESP32Platform.mm) | Bluetooth provisioning for companion hardware |

## A chat turn

`DesktopStore.send` prepares a conversation and, where applicable, retrieves
knowledge context and citations. It budgets input against the selected model's
context, then uses the available server or direct `llama.rn` completion path.
Responses and their supporting metadata are persisted through WatermelonDB.

The server runtime and `llama.rn` carry different engine code. Model support,
tokenization, context handling, and quantization support must be tested for both
paths when upgrading either dependency. See [QVAC integration](QVAC.md).

## Knowledge retrieval

The JavaScript retrieval service normalizes imported records or extracted PDF
pages, obtains embeddings through `llama.rn`, and publishes a native TurboVec
index. Query results are combined with lexical ranking and metadata filters to
assemble a context with citations. Native PDF extraction uses PDFKit.

The embedding model is pinned by revision and SHA-256. A different embedding
model requires an intentional code change and index rebuild, not just a file
rename. See [the embedding model notes](MODEL_QUANTIZATION.md#4-embeddings-and-knowledge-indexes).

## Model files are separate from engine code

| Role | Files |
| --- | --- |
| Chat | Compatible GGUF language model |
| Speech synthesis | OmniVoice base GGUF and matching audio tokenizer/codec GGUF |
| Speech recognition | Compatible Whisper GGML `.bin` |
| Retrieval embeddings | Managed EmbeddingGemma GGUF |

The source checkout contains engines and converters, not model weights. Model
downloads use the repositories named in `DesktopStore.js` or a user-supplied
HTTPS URL. Engine and model licenses must be checked separately.

## Build and packaging

`npm run setup` executes the sequence in [`scripts/setup.sh`](../scripts/setup.sh):

1. Check the Apple Silicon/macOS and tool requirements; run `npm ci` and local dependency patches.
2. Compile the QVAC chat server, Whisper server, and OmniVoice runtime/server.
3. Generate the Xcode project from `project.yml` and install CocoaPods.
4. Build arm64 Pods and the Release app; embed and sign the generated binaries.

The app pre-build phase compiles the TurboVec static library. The React Native
build phase bundles JavaScript and compiles it to Hermes bytecode. Native server
executables are placed in the app's `Contents/MacOS`; `libomnivoice.dylib` and
Hermes are embedded under `Contents/Frameworks`.

`local-ai-gateway` and `avatar-server` are compiled from the repository's C
sources. They are not additional upstream AI engines. The desktop chat path
currently talks directly to llama-server; packaging a gateway does not mean it
is on that request path. Inspect `DesktopPlatform.startLLM` before changing it.

Source builds produce `PocketPal.app` with an Olive display name. Release
signing is for local testing; production distribution requires separate signing
and notarization work described in the [build guide](BUILDING.md).

## Storage and network boundaries

The native platform module creates `~/Library/Application Support/PocketPal`.
The app database is `pocketpalai.db` under that directory, with models and
download metadata managed alongside it. Native retrieval uses persisted index
snapshots. Treat database migrations and storage names as compatibility surfaces.

Chat, transcription, and synthesis can operate locally after the required models
are installed. Dependency installation and model downloads need network access.
Desktop defaults use chat port 8090, speech port 8091, and Whisper port 8092;
the separate developer API preview defaults to port 7337. LAN settings are an
explicit application option, and raw speech remains loopback-only.
