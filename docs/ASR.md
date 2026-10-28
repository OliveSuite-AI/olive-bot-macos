# ASR: from microphone to transcript

[Documentation index](README.md) · [Architecture](ARCHITECTURE.md) · [Whisper setup](../WHISPER.md) · [Capacity and scaling](SCALING.md)

Automatic speech recognition (ASR) turns recorded speech into text. Olive uses
the included Whisper C++ engine as a local server. The current experience is
record, stop, transcribe, and edit—not continuous live transcription.

## Request flow

```mermaid
sequenceDiagram
    participant U as Chat interface
    participant S as DesktopStore
    participant N as DesktopPlatform
    participant W as Whisper server
    U->>S: Start recording
    S->>N: Start selected model if needed
    N->>W: Launch and probe health
    S->>N: Request microphone permission and record
    U->>S: Stop recording
    S->>N: Stop and transcribe owned recording
    N->>W: Multipart POST /inference
    W-->>N: JSON transcript
    N-->>S: Text and optional language
    S-->>U: Append transcript to editable draft
```

The user still chooses when to send the message to the LLM. Recording does not
automatically submit a conversation turn.

## Implementation map

| Responsibility | Source |
| --- | --- |
| Record/stop UI and draft update | [`app/App.jsx`](../app/App.jsx), `Chat` record handler |
| Server and recording state | [`app/DesktopStore.js`](../app/DesktopStore.js), `startWhisper`, `startRecording`, `stopRecording` |
| Service wrapper | [`src/services/whisper/index.ts`](../src/services/whisper/index.ts) |
| Process ownership, microphone, HTTP request | [`PocketPal/DesktopPlatform.mm`](../PocketPal/DesktopPlatform.mm) |
| Native server source | [`vendor/whisper.cpp/`](../vendor/whisper.cpp/) |
| Build/staging | [`scripts/build-whisper-server.sh`](../scripts/build-whisper-server.sh) |

## Project adaptations present in this implementation

| Adaptation | Why it matters |
| --- | --- |
| arm64/macOS 14 build with embedded Metal | Produces the Whisper executable packaged with the app |
| GGML magic and local model-path checks | Rejects renamed or misplaced model files before server startup |
| Loopback-only server and transcription URL checks | Keeps the normal ASR request on the local Mac |
| Startup file lock and recorded process identity | Coordinates startup and scopes orphan-process recovery to a matching executable/PID/start identity |
| Health polling before readiness | Avoids treating a launched process as a loaded, usable model |
| Permission and recording generation counters | Prevents a cancelled permission request from starting a late recording |
| Ownership checks for pending temporary WAVs | Transcribes the recording created by this operation, rather than an arbitrary supplied file |
| Completion/error/cancel cleanup paths | Removes owned temporary recordings on the handled paths |

These describe code visible in this repository, not a reconstructed upstream
patch history. Exact upstream differences require a recorded base revision.

### Audio and response contract

Native recording uses 16 kHz, mono, 16-bit little-endian PCM WAV. On stop, the
native module rejects an empty recording, records its owned path, and submits
multipart audio to `/inference` with JSON output requested. It validates HTTP
status, JSON structure, and the transcript text field.

The startup health deadline is currently 20 seconds; the transcription request
timeout is 120 seconds. These are lifecycle limits, not throughput guarantees.
The server normally uses `127.0.0.1:8092`.

The request omits an explicit language for `auto` and `or`, because the bundled
Whisper language table does not define the Odia ID. A fine-tuned checkpoint must
still be tested on real Odia audio; this workaround does not add tokenizer or
language-model support to the engine.

## Capacity and current limits

The store permits one recording/transcription workflow at a time and blocks
conflicting model mutations. It stops speech playback before recording. Once
transcription is running, `stopWhisper` asks the user to wait; cancelling recording
is not an implemented general cancellation API for an in-flight ASR request.

Recording is file-based. The native request constructs a multipart body from the
completed audio, so long recordings increase temporary storage, request memory,
and latency. There is no app-level VAD endpointing, incremental transcript,
duration quota, or transcription-job scheduler implemented by this flow.

For a larger workload, first measure warm inference time against audio duration
and establish a maximum accepted recording length. Streaming/VAD, bounded job
queues, and worker pools would be new implementations; changing the listening
port does not provide them. See [the scaling guide](SCALING.md).

## Verification and diagnosis

Use the [model guide](MODEL_QUANTIZATION.md#2-quantize-a-whisper-speech-recognition-model)
to prepare a compatible `.bin`, then verify server readiness, microphone
permission, stop/transcribe behavior, draft insertion, and subsequent Send.
Test cancelled permission requests, denied access, empty audio, port conflicts,
invalid models, and non-JSON/error responses.

The automated suite includes the recording/transcription workflow, cancellation
while permission is pending, and Whisper-format/build checks. It does not
replace microphone and target-language evaluation on a real Mac.
