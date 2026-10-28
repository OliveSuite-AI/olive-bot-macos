# Capacity and scaling of the local inference stack

[Documentation index](README.md) · [ASR](ASR.md) · [LLM](LLM.md) · [TTS](TTS.md)

Olive currently targets one desktop user with local model services. This guide
separates existing controls from work needed for longer tasks, heavier local
usage, or multi-user serving. It does not claim distributed deployment or a
measured concurrency limit.

## What is implemented today

| Control | Practical benefit | Scope |
| --- | --- | --- |
| Model-mutation queue and pending-operation guards | Avoids conflicting model load/delete/start operations | One desktop store |
| Separate native service processes | Separates chat, Whisper, and speech lifecycles | One Mac; shared hardware remains a bottleneck |
| Health checks and process-generation checks | Distinguishes launch from readiness; rejects stale callbacks | Startup/lifecycle correctness |
| Prompt fitting and output limits | Bounds the LLM input against configured context | Each chat request |
| Speech segmentation and ordered playback | Divides long text into sequential audio operations | One playback sequence |
| Temporary recording ownership and cleanup | Limits accidental reuse and handled-path file accumulation | Recording workflow |
| Cancellation IDs and abort paths | Prevents stale results from overwriting active state | Client-side work and supported runtime stops |
| Quantized model and index formats | Can reduce specific weight/index memory costs | Requires compatibility and quality evaluation |

These controls improve correctness and resource use. They are not a global
request scheduler, model router, capacity guarantee, or cloud fallback system.

## Measure the workload before increasing concurrency

Record the Mac/chip, unified memory, macOS version, application commit, model
hashes, quantization, context size, output limits, and services running at the
same time. Separate cold model loading from warm requests.

| Pipeline | Useful measurements |
| --- | --- |
| ASR | Audio duration, transcription latency, real-time factor (processing time / audio duration), target-language error rate, peak memory |
| LLM | Time to first token, prompt processing rate, generation rate, full-turn latency, cancellation latency, peak memory |
| TTS | Time to first audible sample, synthesis time versus audio duration, inter-segment gaps, playback underruns/errors, peak memory |
| Retrieval | Index size, embedding/index-build time, query latency, citation quality, rebuild cost |
| Combined workload | End-to-end voice-turn time, peak unified memory, swap, thermal behavior, and recovery after cancellation |

No fixed performance numbers are promised here. The app's benchmark screen
does not by itself measure this entire end-to-end stack.

## Resource planning on a Mac

Budget for macOS and the UI, every loaded set of weights, LLM KV cache, embedding
contexts, audio buffers, and temporary conversion/indexing work. Distinct server
processes still contend for the same unified memory and GPU/CPU resources.

Start with a small compatible model and a modest context, stop unused services,
and test the combined workload. Increasing context or running multiple model
copies can erase the savings from weight quantization. Reducing precision also
needs a task-quality comparison, especially for speech codecs and embeddings.

## Work required for larger deployments

The following are design directions, **not implemented capabilities**:

| Goal | Additional work |
| --- | --- |
| Long or continuous dictation | Duration/size limits, VAD/endpointing, bounded streaming buffers, incremental results, explicit ASR cancellation |
| Lower speech startup/gaps | Bounded prefetch or sample streaming, backpressure, server-side cancellation, tested audio-buffer lifecycle |
| Multiple concurrent chat clients | Explicit server slots/context budget, bounded request queue, admission control, per-client limits and fair scheduling |
| Multiple desktop instances or workers | Instance/service discovery, ownership boundaries, configurable ports, lifecycle supervision, and independent data/queue handling |
| Authenticated remote service | Transport protection, authentication for each exposed route, request/audio limits, isolation, logging policy, and operational controls |
| Multiple Macs or replicas | Routing, model placement, shared-state decisions, health/retry semantics, and deployment/monitoring infrastructure |

The desktop defaults to fixed local ports. A broader bind address or an HTTP
endpoint does not solve these requirements. The developer `olive serve` API is
a preview, and raw desktop TTS remains loopback-only.

## Adaptations versus historical claims

The pipeline guides document behavior present in the current source. Recent
standalone-build work also moved required shared sources and native snapshots
inside the repository, added setup/CI, corrected dependency integration, and
made build helpers explicitly arm64.

QVAC, OmniVoice, and PocketPal imports do not all have recorded upstream base
commits. Do not describe every existing native behavior as a newly authored
upstream patch or claim scaling benchmarks from source inspection alone. For a
new optimization, record a reproducible before/after workload and its results.
