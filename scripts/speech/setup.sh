#!/bin/bash
set -euo pipefail
engine="${1:-}"
case "$engine" in tinyasr|mithi) ;; *) echo "Usage: $0 tinyasr|mithi" >&2; exit 2;; esac
[[ "$(uname -sm)" == "Darwin arm64" ]]
python="$(command -v python3.11)"
root="${OLIVE_SPEECH_INSTALL_ROOT:-$HOME/Library/Application Support/PocketPal/speech-engines}"
destination="$root/$engine-v1"
check_installation() {
  local directory="$1"
  if [[ "$engine" == tinyasr ]]; then
    for language in or en hi; do
      "$directory/python" -I "$directory/server.py" tinyasr --language "$language" --check || return
    done
  else
    "$directory/python" -I "$directory/server.py" mithi --check
  fi
}
if [[ -e "$destination" ]]; then
  if [[ -f "$destination/ready-v1" ]] && check_installation "$destination"; then
    echo "Verified existing $engine installation: $destination"
    exit 0
  fi
  echo "Move the incomplete or invalid install aside and run setup again: $destination" >&2
  exit 1
fi
mkdir -p "$root"
stage="$(mktemp -d "$root/.install-$engine.XXXXXX")"
trap 'rm -rf "$stage"' EXIT
script_dir="$(cd "$(dirname "$0")" && pwd)"
cp "$script_dir/server.py" "$stage/server.py"
if [[ "$engine" == tinyasr ]]; then
  revision=39021c5372df3d311c9968583c60331e03ab097b
  src="$stage/source"
  git init -q "$src"
  git -C "$src" remote add origin https://github.com/dkaraush/tinyasr.git
  git -C "$src" sparse-checkout set src include
  git -C "$src" -c fetch.fsckObjects=true fetch --depth 1 --filter=blob:none origin "$revision"
  git -C "$src" checkout --quiet --detach FETCH_HEAD
  test "$(git -C "$src" rev-parse HEAD)" = "$revision"
  MACOSX_DEPLOYMENT_TARGET=14.0 cargo build --manifest-path "$src/Cargo.toml" --release --features c-api --target aarch64-apple-darwin
  clang -arch arm64 -mmacosx-version-min=14.0 -dynamiclib -o "$stage/libtinyasr.dylib" \
    -Wl,-force_load,"$src/target/aarch64-apple-darwin/release/libtinyasr.a" -framework Security -framework CoreFoundation -liconv -lresolv
  rm -rf "$src/target" "$src/.git"
  samples="$stage"
  while read -r hash file; do
    curl -fsSL --retry 2 "https://huggingface.co/TelegramMessenger/TinyASR/resolve/7a22af6ecb5b28aab96afb92be6b528b079a4d7d/models/$file" -o "$samples/$file"
    (cd "$samples" && printf '%s  %s\n' "$hash" "$file" | /usr/bin/shasum -a 256 -c -)
    gunzip "$samples/$file"
  done <<'ASSETS'
5199fb8981ed019731d7baa1b078043607814b9c10ee76f0ef741a4583d9c83d gu-bn-pa-si-or-as.tzf.gz
7f2dcfcf16abd076769291aff538afa48ae08697c1ec69b90c7b9896f28b2e20 en-es-it-pt.tzf.gz
e3e961db0dfb0fc7508b70015280a1e7aae97d5a458840ca08b7d475e59a94ed hi-mr-ur.tzf.gz
4f4fd094f7d05a852d037c5c190c91fd2c0b87047f4f788da63ad7322e7fbc13 silero_vad.onnx.gz
ASSETS
  ln -s "$python" "$stage/python"
else
  "$python" -m venv "$stage/venv"
  cat > "$stage/python" <<'LAUNCHER'
#!/bin/bash
exec "$(dirname "$0")/venv/bin/python" "$@"
LAUNCHER
  chmod +x "$stage/python"
  "$stage/python" - "$stage/model" <<'PY'
import hashlib
from pathlib import Path
import json
import sys
from urllib.request import urlopen

repo = "ankur-mourya-2026/mithi-v1-flash"
revision = "3df142992c654c46e722200298b51f6d08d4cbcd"
root = Path(sys.argv[1])
with urlopen(f"https://huggingface.co/api/models/{repo}/revision/{revision}?blobs=true", timeout=30) as response:
    listing = json.load(response)
if listing["sha"] != revision:
    raise RuntimeError("Unexpected Mithi revision")
for entry in listing["siblings"]:
    name = Path(entry["rfilename"])
    if name.is_absolute() or ".." in name.parts:
        raise RuntimeError("Invalid model path")
    if name.parts[0] not in {"mithi_tts", "indic_encoder"} and name.name not in {
        "LICENSE", "README.md", "requirements.txt", "config.json", "kokoro_config.json",
        "decoder.safetensors", "writer.safetensors", "voices.safetensors",
    }:
        continue
    with urlopen(f"https://huggingface.co/{repo}/resolve/{revision}/{name}", timeout=90) as response:
        data = response.read()
    lfs = entry.get("lfs")
    digest = hashlib.sha256(data).hexdigest() if lfs else hashlib.sha1(f"blob {len(data)}\0".encode() + data).hexdigest()
    if digest != (lfs["sha256"] if lfs else entry["blobId"]):
        raise RuntimeError(f"Checksum mismatch: {name}")
    target = root / name
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_bytes(data)
    print(name, flush=True)
PY
  "$stage/python" -m pip install -r "$script_dir/mithi-requirements.lock"
  "$stage/python" -m pip freeze > "$stage/installed-requirements.txt"
fi
check_installation "$stage"
touch "$stage/ready-v1"
# Refuse to replace a package if another setup process published it first.
"$python" -c 'import os,sys; os.rename(*sys.argv[1:])' "$stage" "$destination"
echo "Installed $engine: $destination"
