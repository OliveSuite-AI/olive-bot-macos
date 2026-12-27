"""Loopback-only server for Olive's separately installed speech engines."""
import argparse
from contextlib import redirect_stdout
import ctypes as C
from email import policy
from email.parser import BytesParser
import hmac
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import io
import json
import os
from pathlib import Path
import sys
import threading
import wave


PACKS = {"or": "gu-bn-pa-si-or-as", "en": "en-es-it-pt", "hi": "hi-mr-ur"}


class TinyASR:
    def __init__(self, root, language):
        self.language = language
        lib = self.lib = C.CDLL(str(root / "libtinyasr.dylib"))
        signatures = {
            "tinyasr_version": (C.c_uint32, []),
            "tinyasr_load_file": (C.c_void_p, [C.c_char_p, C.c_char_p, C.c_char_p, C.c_size_t]),
            "tinyasr_lang_count": (C.c_uint32, [C.c_void_p]),
            "tinyasr_lang": (C.c_char_p, [C.c_void_p, C.c_uint32]),
            "tinyasr_free": (None, [C.c_void_p]),
            "tinyasr_set_threads": (None, [C.c_void_p, C.c_uint32]),
            "tinyasr_file_new": (C.c_void_p, [C.c_void_p, C.c_char_p, C.c_uint32, C.c_char_p, C.c_size_t]),
            "tinyasr_file_push": (None, [C.c_void_p, C.POINTER(C.c_float), C.c_size_t]),
            "tinyasr_file_finish": (None, [C.c_void_p]),
            "tinyasr_file_next": (C.c_char_p, [C.c_void_p]),
            "tinyasr_file_free": (None, [C.c_void_p]),
        }
        for name, (result, arguments) in signatures.items():
            function = getattr(lib, name)
            function.restype, function.argtypes = result, arguments
        if lib.tinyasr_version() != 10:
            raise RuntimeError("TinyASR requires C API version 10")
        error = C.create_string_buffer(512)
        self.model = lib.tinyasr_load_file(
            os.fsencode(root / (PACKS[language] + ".tzf")),
            os.fsencode(root / "silero_vad.onnx"), error, len(error),
        )
        if not self.model:
            raise RuntimeError(error.value.decode(errors="replace") or "TinyASR model load failed")
        self.languages = [lib.tinyasr_lang(self.model, i).decode() for i in range(lib.tinyasr_lang_count(self.model))]
        if language not in self.languages:
            lib.tinyasr_free(self.model)
            raise RuntimeError(f"Installed model does not support {language}")
        lib.tinyasr_set_threads(self.model, 4)

    def transcribe(self, audio, language):
        import array

        with wave.open(io.BytesIO(audio), "rb") as wav:
            if (wav.getnchannels(), wav.getsampwidth(), wav.getframerate()) != (1, 2, 16000):
                raise ValueError("Expected 16 kHz mono PCM16 WAV")
            error = C.create_string_buffer(512)
            lib = self.lib
            session = lib.tinyasr_file_new(self.model, language.encode(), 4, error, len(error))
            if not session:
                raise RuntimeError(error.value.decode(errors="replace") or "TinyASR session failed")
            words = []

            def drain():
                while result := lib.tinyasr_file_next(session):
                    words.extend(json.loads(result))

            try:
                while chunk := wav.readframes(16000):
                    pcm = array.array("h", chunk)
                    floats = (C.c_float * len(pcm))(*(sample / 32768 for sample in pcm))
                    lib.tinyasr_file_push(session, floats, len(pcm))
                    drain()
                lib.tinyasr_file_finish(session)
                drain()
            finally:
                lib.tinyasr_file_free(session)
        text = ""
        for word in words:
            if text and not word.get("join"):
                text += " "
            text += word["text"]
        return {"text": text.strip(), "language": language}


class MithiSpeech:
    def __init__(self, root):
        import torch

        torch.set_num_threads(4)
        sys.path.insert(0, str(root / "model"))
        from mithi_tts import Mithi

        self.model = Mithi(str(root / "model"), device="cpu")
        self.languages = list(self.model.LANGS)
        self.voices = self.model.voices

    def synthesize(self, body):
        import numpy as np
        import soundfile as sf

        text, language, voice = (body.get(key) for key in ("input", "language", "voice"))
        if not isinstance(text, str) or not text.strip() or len(text) > 2000:
            raise ValueError("input must contain 1–2000 characters")
        if language not in self.languages or voice not in self.voices:
            raise ValueError("Unsupported Mithi language or voice")
        if body.get("response_format", "wav") != "wav" or "steps" in body:
            raise ValueError("Mithi accepts WAV output and has no MaskGIT steps setting")
        audio = self.model.synthesize(text, lang=language, voice=voice)
        if not len(audio) or not np.isfinite(audio).all():
            raise RuntimeError("Mithi returned invalid audio")
        wav = io.BytesIO()
        sf.write(wav, audio, 24000, format="WAV", subtype="PCM_16")
        return wav.getvalue()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("engine", choices=("tinyasr", "mithi"))
    parser.add_argument("--language", choices=PACKS, default="or")
    parser.add_argument("--port", type=int, default=0)
    parser.add_argument("--check", action="store_true")
    parser.add_argument("--parent-stdin", action="store_true")
    args = parser.parse_args()
    root = Path(__file__).resolve().parent
    if args.parent_stdin:
        def watch_parent():
            while os.read(0, 4096):
                pass
            os._exit(0)
        threading.Thread(target=watch_parent, daemon=True).start()
    os.environ.update(HF_HUB_OFFLINE="1", TRANSFORMERS_OFFLINE="1")
    token = os.environ.get("OLIVE_SPEECH_TOKEN", "")
    if not args.check and not token:
        parser.error("Set OLIVE_SPEECH_TOKEN")
    with redirect_stdout(sys.stderr):
        engine = TinyASR(root, args.language) if args.engine == "tinyasr" else MithiSpeech(root)
    health = {"status": "ok", "engine": args.engine, "protocol": 1, "languages": engine.languages}
    if args.engine == "mithi":
        health["voices"] = engine.voices
    if args.check:
        if args.engine == "mithi":
            with redirect_stdout(sys.stderr):
                engine.synthesize({"input": "ନମସ୍କାର।", "voice": "charvi", "language": "or"})
                engine.synthesize({"input": "Hello.", "voice": "satvik", "language": "en"})
        print(json.dumps(health))
        return
    inference = threading.Lock()

    class Handler(BaseHTTPRequestHandler):
        def setup(self):
            super().setup()
            self.connection.settimeout(15)

        def log_message(self, *_):
            pass

        def respond(self, code, data, content_type="application/json"):
            if content_type == "application/json":
                data = json.dumps(data, ensure_ascii=False).encode()
            self.send_response(code)
            self.send_header("Content-Type", content_type)
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            try:
                self.wfile.write(data)
            except OSError:
                pass

        def authorized(self):
            header = self.headers.get("Authorization", "").encode()
            if hmac.compare_digest(header, ("Bearer " + token).encode()):
                return True
            self.respond(401, {"error": "authorization required"})
            return False

        def do_GET(self):
            if self.authorized():
                if self.path == "/health":
                    self.respond(200, health)
                else:
                    self.respond(404, {"error": "route not found"})

        def do_POST(self):
            if not self.authorized():
                return
            asr = args.engine == "tinyasr"
            if self.path != ("/inference" if asr else "/v1/audio/speech"):
                self.respond(404, {"error": "route not found"})
                return
            if not inference.acquire(blocking=False):
                self.respond(503, {"error": "engine is busy"})
                return
            try:
                size = int(self.headers.get("Content-Length", "0"))
                if size <= 0:
                    raise ValueError("Missing request body")
                if size > (16 * 1024 * 1024 if asr else 16384):
                    self.respond(413, {"error": "request too large"})
                    return
                body = self.rfile.read(size)
                if len(body) != size:
                    raise ValueError("Incomplete request body")
                if asr:
                    content_type = self.headers.get_content_type()
                    if content_type != "multipart/form-data":
                        raise ValueError("Expected multipart form with file and language")
                    message = BytesParser(policy=policy.default).parsebytes(
                        b"Content-Type: " + self.headers["Content-Type"].encode() + b"\r\n\r\n" + body
                    )
                    fields = {part.get_param("name", header="content-disposition"): part.get_payload(decode=True)
                              for part in message.iter_parts()}
                    language = fields.get("language", b"").decode()
                    if language != engine.language or not fields.get("file"):
                        raise ValueError(f"Expected a WAV file and language={engine.language}")
                    self.respond(200, engine.transcribe(fields["file"], language))
                else:
                    payload = json.loads(body)
                    if not isinstance(payload, dict):
                        raise ValueError("Expected a JSON object")
                    self.respond(200, engine.synthesize(payload), "audio/wav")
            except (ValueError, wave.Error, EOFError):
                self.respond(400, {"error": "Invalid speech request, audio format, or language/voice"})
            except OSError:
                self.respond(408, {"error": "speech request timed out or disconnected"})
            except Exception:
                self.respond(500, {"error": "speech inference failed"})
            finally:
                inference.release()

    with ThreadingHTTPServer(("127.0.0.1", args.port), Handler) as server:
        print(json.dumps({**health, "port": server.server_port}), flush=True)
        server.serve_forever()


if __name__ == "__main__":
    main()
