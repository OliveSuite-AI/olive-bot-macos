# Optional speech engines on Olive for Mac

Whisper and OmniVoice are the default engines. To add TinyASR or Mithi v1 Flash, run the corresponding command from the Olive source directory on an Apple Silicon Mac with Python 3.11. TinyASR also needs Rust and the Xcode Command Line Tools.

```sh
bash scripts/speech/setup.sh tinyasr
bash scripts/speech/setup.sh mithi
```

Setup downloads pinned files into a staging directory. A successful load check publishes the install under `~/Library/Application Support/PocketPal/speech-engines`. Setup needs internet access. Olive launches the installed helpers locally when needed. They use temporary loopback ports and credentials generated at launch.

Open **Local AI → Listening & speech**, select the engine, then use **Check installation**. TinyASR offers Odia (`or`), English and Hindi. Choose Satvik or Charvi and the read-aloud language in Settings for Mithi. OmniVoice keeps its own voice and step settings.

For standalone testing, set an arbitrary local test token through `OLIVE_SPEECH_TOKEN`. Run the installed `python -I server.py tinyasr --language or --port 8093` or `python -I server.py mithi --port 8094` from the corresponding engine folder. Use `Authorization: Bearer <token>` for each request.

- TinyASR accepts `POST /inference` with multipart `file` (16 kHz mono PCM16 WAV) and `language=or`. A successful response has `text` and `language`.
- Mithi accepts `POST /v1/audio/speech` with JSON `{"input":"ନମସ୍କାର","language":"or","voice":"charvi","response_format":"wav"}`. It returns 24 kHz mono WAV.

The installer keeps TinyASR source and its GPLv3+ license with the local build. Mithi model files carry their Apache-2.0 notices, and dependencies retain their individual licenses, including eSpeak NG's GPLv3+ license. Review corresponding-source and notice obligations before distributing a helper. The Olive app archive contains the client integrations.
