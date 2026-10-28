# Olive documentation

[Return to the product overview](../README.md)

## Build and use Olive

| Guide | Purpose |
| --- | --- |
| [Building and developing](BUILDING.md) | Prerequisites, setup, development, API preview, and local signing |
| [Model conversion and quantization](MODEL_QUANTIZATION.md) | Compatible chat, Whisper, and OmniVoice model preparation |
| [Whisper](../WHISPER.md) | Speech-recognition model conversion and language limitations |

## Understand the project

| Document | What it explains |
| --- | --- |
| [Architecture](ARCHITECTURE.md) | Application layers, runtime paths, model files, and build outputs |
| [ASR pipeline](ASR.md) | Recording, Whisper transcription, lifecycle adaptations, and limits |
| [LLM pipeline](LLM.md) | Prompt budgeting, inference paths, responses, and cancellation |
| [TTS pipeline](TTS.md) | Speech preparation, synthesis, playback, and telemetry |
| [Capacity and scaling](SCALING.md) | Current controls, measurement plan, and future scaling requirements |
| [QVAC integration](QVAC.md) | The QVAC llama.cpp fork, chat server, and TurboVec retrieval |
| [PocketPal lineage](POCKETPAL.md) | Shared application code, retained names, and differences from the mobile project |
| [OmniVoice integration](OMNIVOICE.md) | Speech engine, model/codec pairing, native bridge, and server playback |
| [Sources and dependencies](SOURCES.md) | Source inventory, versions, licenses, provenance gaps, and update checks |
| [Visual assets](images/README.md) | Screenshot and campaign artwork origins |

These documents describe the code in this repository. An upstream project's
full feature list is not a promise that every feature is exposed in Olive.
