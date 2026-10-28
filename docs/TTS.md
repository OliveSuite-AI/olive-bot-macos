# TTS: from response text to audible speech

[Documentation index](README.md) · [OmniVoice engine integration](OMNIVOICE.md) · [Capacity and scaling](SCALING.md)

Text-to-speech (TTS) turns an answer into audio. Olive's current desktop playback
uses a local OmniVoice server and native WAV playback. It splits text into
segments; it does not stream audio samples continuously from each generated LLM
token.

## Request flow

```mermaid
sequenceDiagram
    participant S as DesktopStore
    participant P as DesktopPlatform
    participant O as OmniVoice server
    S->>S: Clean text and await previous speech cleanup
    S->>P: Start speech service if needed
    P->>O: Launch with base model and codec
    P->>O: Probe health and required voice aliases
    loop Sequential text segments
        S->>P: synthesizeSpeech(segment, voice)
        P->>O: POST /v1/audio/speech
        O-->>P: Complete WAV for segment
        P->>P: Validate WAV and play natively
        P-->>S: Progress events and playback completion
    end
```

[`DesktopStore.speak`](../app/DesktopStore.js) controls sequencing.
[`DesktopPlatform.synthesizeSpeech`](../PocketPal/DesktopPlatform.mm) resolves
its operation after playback completion, allowing the next segment to start.
There is an HTTP audio fallback in `LocalAIRuntime` if the preferred native
playback method is unavailable.

## Project adaptations present in this implementation

| Adaptation | Why it matters |
| --- | --- |
| Dedicated OmniVoice model and codec inputs | Keeps speech-generation and audio-tokenizer weights in their separate roles |
| arm64 Metal runtime and bundled server | Provides local inference without a separately installed speech service |
| Restricted `ov_*` dylib exports | Avoids internal GGML symbol collisions with llama.rn |
| Voice-policy mapping | Maps the saved choice to `male, speaker olive` or `female, speaker laxmi` prompts |
| Health response checks for voice aliases | Rejects a server that lacks the expected `olive-laxmi-v1` voice contract |
| Text cleaning and segmentation | Excludes supported thinking-tag content and submits smaller speech requests |
| HTTP and RIFF/WAVE validation | Rejects server errors or invalid audio before playback |
| Native playback telemetry | Reports segment time, duration, activity, and meter values to the UI |
| Generation IDs and serialized cleanup | Stops stale replies from beginning playback after the user cancels or starts another request |

These are code-backed behaviors in the current project. Exact upstream patch
attribution is limited by the source-history gaps in [the source inventory](SOURCES.md).

### Text, voice, and playback

The speech policy removes closed or unfinished `<think>` regions. Segmentation
recognizes English and Indic sentence punctuation and aims for roughly
220-character chunks using word boundaries. This is a text heuristic, not a
strict token or byte quota; a long unbroken word can exceed it.

The native request sends both `instructions` and `voice` fields to accommodate
the expected and older server contracts, requesting WAV output. It checks HTTP
status and the RIFF/WAVE header before constructing `AVAudioPlayer`.

Playback supports pause, resume, and stop. Telemetry is emitted at approximately
100 ms intervals while the player is active. Duration belongs to the current
segment; the UI explicitly does not claim to know the full answer's duration.

### Current configuration limits

The startup service uses the recommended OmniVoice manifest on port 8091 and
requires loopback binding. It currently overwrites saved custom model/codec
paths with the recommended pair. See [the selection limitation](OMNIVOICE.md#custom-model-selection-limitation)
before testing a custom quantized pair.

The HTTP synthesis body contains text, voice instructions, and output format.
It does not explicitly forward the UI's speech-step preference. A saved setting
or a direct-bridge option is not proof that the active server request uses it;
inspect both the request and server defaults when tuning.

The direct `omniInit`/`omniSynthesize` C API path is compiled, but is not normal
`DesktopStore.speak` inference. Its execution and audio queue must be tested
separately if that path is changed.

## Capacity and current limits

Speech segments are processed and played sequentially. This avoids submitting
an entire long response as one synthesis operation, but there is no background
prefetch of the next segment in this desktop loop. The WAV response is received
before playback starts; startup, synthesis, and inter-segment waits remain
visible to the user.

Stopping playback cancels the native HTTP task and invalidates stale callbacks.
That does not establish that already-running synthesis inside the server has
been interrupted. Compute cancellation needs an explicit server-side contract.

For higher demand, measure time to first audible sample, per-segment synthesis
time, audio duration, and peak memory. Bounded prefetch, sample streaming,
request admission limits, and separate voice workers are potential future work,
not implemented scaling features. See [capacity planning](SCALING.md).

## Verification and diagnosis

Test both voice mappings, actual language samples, long answers, pause/resume,
stop during synthesis, rapid re-read requests, and model/service restart. Compare
speech quality against the original model/codec pair before accepting a new quant.

Relevant automated tests cover voice mapping, playback-state tracking across
segments, cancellation during cleanup, and attempts to stop every cleanup path
even if one runtime call fails. Real playback timing, pronunciation, and acoustic
quality still require evaluation on a Mac with the configured models.
