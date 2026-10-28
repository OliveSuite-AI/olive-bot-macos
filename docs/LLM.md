# LLM: from conversation to generated answer

[Documentation index](README.md) · [QVAC](QVAC.md) · [Quantization](MODEL_QUANTIZATION.md) · [Capacity and scaling](SCALING.md)

Olive supports two language-model execution paths: a bundled QVAC llama-server
process and an in-process `llama.rn` context. Both consume compatible GGUFs,
but their engine versions and supported model architectures can differ.

## Request flow

```mermaid
flowchart TD
    A[User sends a message] --> B[Validate state and select conversation]
    B --> C[Retrieve knowledge when configured]
    C --> D[Compose system prompt history evidence and user message]
    D --> E[Count tokens and fit input to context budget]
    E --> F[Persist turn and start generation]
    F --> G[QVAC HTTP chat path]
    F --> H[llama.rn direct completion path]
    G --> I[Update answer and persist result]
    H --> I
```

The two branches are transport alternatives, not load-balanced replicas.
[`DesktopStore.send`](../app/DesktopStore.js) selects the available execution
path. StudyPal and knowledge-enabled Pals can return an unavailable, error, or
no-evidence outcome without asking the LLM to invent an answer.

## Implementation map

| Responsibility | Source |
| --- | --- |
| Prompt assembly, context budget, generation, persistence | [`app/DesktopStore.js`](../app/DesktopStore.js) |
| Settings constraints and speech-text policy | [`app/policy.cjs`](../app/policy.cjs) |
| Retrieval and citation context | [`app/rag/service.cjs`](../app/rag/service.cjs), [`app/rag/core.cjs`](../app/rag/core.cjs) |
| Server lifecycle and process logging | [`PocketPal/DesktopPlatform.mm`](../PocketPal/DesktopPlatform.mm) |
| Server engine and build | [`vendor/llama.cpp/`](../vendor/llama.cpp/), [`scripts/build-llama-server.sh`](../scripts/build-llama-server.sh) |
| Direct native runtime | `llama.rn`, pinned in [`package.json`](../package.json) and [`Podfile.lock`](../Podfile.lock) |

## Project adaptations present in this implementation

| Adaptation | Result |
| --- | --- |
| Model-mutation lock and busy/generation guards | Serializes conflicting model lifecycle operations within the desktop store |
| Native startup generation checks and health probes | Prevents stale startup callbacks from becoming the current server state |
| Bounded server stderr capture | Preserves useful startup diagnostics without an indefinitely growing in-memory log |
| Configured context forwarded to llama-server | Aligns server context with the application's chosen context size |
| Model tokenizer preflight | Uses the server's `/v1/chat/completions/input_tokens` or direct-context tokenizer when available |
| Prompt fitting with reserved output space | Trims old history while retaining system instructions, protected evidence, and the current message |
| Streaming and a buffered-response fallback | Parses SSE with a stream reader; without a reader, parses buffered SSE or JSON, with explicit HTTP/empty-answer errors |
| AbortController and generation counters | Invalidates stale responses and supports stop behavior and partial-answer persistence |
| Embedded bundle and native servers | Allows normal app launch without a Metro development server |

These are implemented integration decisions. They are not claims that each line
was authored during the most recent packaging work or a verified diff against
an upstream release.

### Context management

`fitChatPromptToContext` reserves `maxTokens` for the response plus a 128-token
margin. It measures the assembled prompt using a model-aware counter when
available, with a conservative UTF-8 byte-based fallback for older runtimes.
It removes eligible old history turns until the input fits, or fails before
persisting an unanswered normal-generation turn if protected content cannot fit.

The settings policy allows context sizes from 512 to 32768 and requires the
response limit to remain below context size. The native server path clamps the
requested context to that same context range. These are configuration bounds;
the selected model and available memory can impose stricter practical limits.

### Server and direct-runtime controls

Desktop startup passes model, host, port, context size, optional API key, and
`--reasoning off` to llama-server. Loopback is the default; explicit LAN mode
selects the broader bind address and token configuration.

The direct context passes `n_ctx`, `n_threads`, `n_gpu_layers: 99`, and mmap
settings to `initLlama`. Not every UI preference is forwarded identically to the
server. In particular, the direct thread setting is not an explicit
`--threads` argument in the current desktop server launcher.

## Capacity and current limits

The desktop store handles one active send/generation operation at a time. Fixed
local ports and one selected conversation are not a multi-user serving system.
The application does not configure a replica pool, per-user quotas, or global
admission control merely because llama-server exposes an HTTP API.

Longer contexts consume additional KV-cache memory and prefill time. A direct
context and a server process may both retain model resources; inspect and unload
unused contexts when measuring capacity. Embedding contexts and speech workloads
also compete for Apple Silicon unified memory and compute.

To scale local usage, measure model size/precision and context length together,
then choose bounded concurrency. Serving multiple users requires a deliberate
server configuration, request queue, authentication boundary, and resource budget.
The `olive serve` preview does not implement distributed orchestration.

## Verification and diagnosis

Check import/load in the actual runtime, then test chat templates, tokenizer
counts, response parsing, cancellation, persistence, and model switching. For
knowledge-backed turns, also check citations, evidence budgets, and abstention.

Relevant tests cover non-ASCII evidence, context above 4096, oversized prompts,
history trimming, cancelled preflight/persistence, SSE/buffered responses, and
server failures. Benchmark results must name the model, quantization, context,
runtime path, hardware, and sampling settings; engine support and speed cannot
be inferred from a `.gguf` filename.

One response-format boundary remains: when `response.body.getReader` is
available, the active parser expects SSE `data:` lines. A regular JSON body on
that path is not handled as a normal JSON completion and can produce an empty
response error. Buffered JSON support applies to the no-reader fallback; do not
assume arbitrary content-type negotiation is implemented.
