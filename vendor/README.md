# Native source snapshots

These directories are self-contained build inputs for the macOS native
sidecars. They are source snapshots copied from the sibling working trees
used by the original build scripts; custom local implementations are retained
byte-for-byte. The upstream license and notice files remain in each snapshot.

| Snapshot | Original source | Provenance |
| --- | --- | --- |
| `llama.cpp/` | `../qvac-fabric-llm.cpp` | local qvac-fabric snapshot; verify with `llama.cpp/SOURCE-SHA256SUMS` |
| `whisper.cpp/` | `../whisper.cpp` | commit `02612981545f58188a44de99b8a4710793714629`; verify with `whisper.cpp/SOURCE-SHA256SUMS` |
| `omnivoice/` | `../native/omnivoice/upstream` | local OmniVoice upstream snapshot; verify with `omnivoice/SOURCE-SHA256SUMS` |
| `openai-whisper/` | `../whisper` | commit `86098128c0b4f24f0e2aa2994de830614b474227`; minimal converter dependency; verify with `openai-whisper/SOURCE-SHA256SUMS` |

The snapshots intentionally omit `.git` metadata, build directories and
caches, model/checkpoint files, generated binaries/libraries, and test audio.
Required nested build dependencies such as `llama.cpp/vendor/cpp-httplib`,
`omnivoice/vendor/cpp-httplib`, and `omnivoice/vendor/yyjson` are included.

Each checksum file is rooted at its snapshot directory and can be checked
with:

```sh
(cd vendor/llama.cpp && shasum -a 256 -c SOURCE-SHA256SUMS)
```

The build scripts default to these snapshots and stage generated sidecars in
`src/native-macos/vendor`. Set the corresponding `*_SOURCE_ROOT` variable to
use an external checkout, or set `NATIVE_SOURCE_VERIFY=0` to skip checksum
verification for an explicitly modified source tree.
