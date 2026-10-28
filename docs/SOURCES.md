# Sources, dependencies, and provenance

[Documentation index](README.md) · [Architecture](ARCHITECTURE.md)

This is a source inventory for the current Olive package. It identifies where
dependencies enter the build and where their terms are recorded. It is not a
complete transitive SBOM or an assertion that every model license has been audited.

## Source snapshots included in Git

| Source | Location | Contribution | Provenance / notice |
| --- | --- | --- | --- |
| QVAC fork of llama.cpp | [`vendor/llama.cpp/`](../vendor/llama.cpp/) | Chat server, conversion tools, and TurboVec indexing code | Local QVAC working-tree snapshot; no exact upstream SHA recorded; [MIT](../vendor/llama.cpp/LICENSE) |
| OmniVoice C++ port | [`vendor/omnivoice/`](../vendor/omnivoice/) | TTS library/server and dedicated conversion tools | Local working-tree snapshot; no exact upstream SHA recorded; [MIT](../vendor/omnivoice/LICENSE) |
| whisper.cpp | [`vendor/whisper.cpp/`](../vendor/whisper.cpp/) | Transcription server and GGML conversion/quantization | Imported revision `02612981545f58188a44de99b8a4710793714629`; [MIT](../vendor/whisper.cpp/LICENSE) |
| OpenAI Whisper subset | [`vendor/openai-whisper/`](../vendor/openai-whisper/) | Conversion support, including mel filters | Imported revision `86098128c0b4f24f0e2aa2994de830614b474227`; [MIT](../vendor/openai-whisper/LICENSE) |
| PocketPal-derived application code | [`src/`](../src/), [`app/`](../app/) | Database, shared types/services, and adapted desktop application | No exact upstream base SHA recorded; preserved root [MIT notice](../LICENSE) |
| TurboVec bridge interface | [`PocketPal/rag/vendor/`](../PocketPal/rag/vendor/) | Small public API surface for native retrieval | Required-source hash manifest and [MIT notice](../PocketPal/rag/vendor/LICENSE.txt) |

The recorded revisions above are import metadata, not a statement that every
file remains identical to an upstream commit. Per-snapshot checksums describe
the included contents. They provide integrity relative to the checked-in
manifest, not independent authentication of the original source.

See the component guides for [QVAC](QVAC.md), [PocketPal](POCKETPAL.md), and
[OmniVoice](OMNIVOICE.md).

## Direct JavaScript and CocoaPods dependencies

Versions below come from [`package.json`](../package.json). The lockfiles resolve
the complete installed graphs, including dependencies not listed in this table.

| Dependency | Pinned version | Use | Declared license |
| --- | --- | --- | --- |
| [React](https://github.com/facebook/react) | 19.1.4 | UI components | MIT |
| [React Native](https://github.com/facebook/react-native) | 0.81.6 | Shared React Native package/tooling baseline | MIT |
| [React Native macOS](https://github.com/microsoft/react-native-macos) | 0.81.9 | macOS renderer, native integration, build scripts | MIT |
| [llama.rn](https://github.com/mybigday/llama.rn) | 0.12.7 | In-process native inference and embeddings | MIT |
| [WatermelonDB](https://github.com/Nozbe/WatermelonDB) | 0.28.0 | Local database models, SQLite/JSI integration | MIT |
| [Nozbe simdjson package](https://github.com/Nozbe/simdjson) | 3.9.4 | Native JSON dependency used by the database integration | Apache-2.0 |
| [MobX](https://github.com/mobxjs/mobx) | 6.15.0 | Observable desktop state | MIT |
| mobx-react-lite | 4.1.0 | React observer bindings | MIT |
| Babel core | 7.28.0 | JavaScript/TypeScript transforms | MIT |
| TypeScript | 5.8.3 | Types and development tooling | Apache-2.0 |

Declared licenses were checked against the installed package metadata. Preserve
the actual notices in dependency distributions when packaging the app. For exact
integrity and native resolution, inspect [`package-lock.json`](../package-lock.json)
and [`Podfile.lock`](../Podfile.lock); use `npm ls --depth=0` to inspect a local install.

React Native macOS supplies the native build integration and Metro scripts.
Hermes is installed through CocoaPods and compiles/runs the embedded JavaScript
bundle. The Pod lock currently resolves Hermes 0.81.6. CocoaPods also brings
native dependencies such as React libraries, Yoga, Folly, boost, fmt, glog, and
SocketRocket; consult their resolved podspecs and notices rather than assuming
the top-level MIT license covers them.

The local [dependency patch script](../scripts/patch-dependencies.cjs) is required
for the current macOS integration. Read it when upgrading package versions.

## Native libraries below the engines

GGML supplies tensor operations and hardware backends inside the native engines.
There are separate copies in the QVAC snapshot, Whisper snapshot, OmniVoice
snapshot, and llama.rn dependency. They are not one globally interchangeable
GGML library. Server processes isolate much of this code; in-process linking
still requires attention to symbols and ABI compatibility.

cpp-httplib provides server HTTP support. OmniVoice's TTS server also compiles
yyjson. Their notices are retained in the source trees, including inline header
notices where a separate license file is absent. Other bundled utility code,
such as nlohmann JSON or miniaudio, carries its own notices; whether it enters
the final artifact depends on the configured targets.

## Apple frameworks and build tools

| Dependency | Role |
| --- | --- |
| Xcode and macOS SDK | Apple Clang, linker, SDK/framework headers, asset compilation, and signing tools |
| Metal / MetalKit and Accelerate | Apple GPU and CPU math/audio support used by the native components |
| Cocoa/AppKit, Foundation | App lifecycle, windows, native file/network/process integration |
| AVFoundation / AudioToolbox | Microphone recording and playback |
| PDFKit | Local PDF page extraction for StudyPal |
| CoreBluetooth | Companion-device provisioning |
| UniformTypeIdentifiers | Native file-type handling |
| CMake | Configure and compile vendored C/C++ engines |
| XcodeGen | Generate `PocketPal.xcodeproj` from `project.yml` |
| CocoaPods | Resolve and integrate native React Native dependencies |
| Node.js / npm | Install packages, bundle JS, run tests, and run the developer API preview |
| Python | Optional checkpoint conversion; not a normal app runtime requirement |

Apple SDK/framework usage is subject to Apple's terms. Homebrew is a documented
way to install build tools, not an app runtime dependency. FFmpeg appears in
model-preparation examples as an optional external utility; it is not bundled
by Olive's setup script.

## Fonts and product assets

The repository includes Inter, Fraunces, and JetBrains Mono font files with
their SIL Open Font License notices under [`src/assets/fonts/`](../src/assets/fonts/).
Geist's existing notice is under [`PocketPal/Fonts/`](../PocketPal/Fonts/).
The actual resource list comes from `project.yml`; presence in a directory does
not by itself mean a font is embedded.

App and README imagery is separate from upstream engine source. See the
[visual asset provenance](images/README.md) for the screenshot and campaign assets.

## Model repositories and datasets

`DesktopStore.js` names the following default model sources:

| Model role | Repository / artifact |
| --- | --- |
| Recommended chat | `sam2ai/tinyolive_0.8b-GGUF` / `tinyolive_0.8b.Q4_K_M.gguf` |
| Recommended speech pair | `OliveVoice/omnivoice-q4km` / base and audio tokenizer GGUFs |
| Managed embeddings | `unsloth/embeddinggemma-300m-GGUF` / `embeddinggemma-300M-Q8_0.gguf` |
| Listening | User-imported Whisper GGML `.bin`; conversion examples reference `sam2ai/whisper-small-or` |

The managed embedding model has a pinned revision and SHA-256. The chat and
speech manifests currently name repositories and filenames without equivalent
revision/hash pins. Record exact revisions and verify terms before publishing
a reproducible model bundle. A GGUF filename does not establish provenance,
license, or compatibility.

User-imported knowledge JSON and textbook PDFs are also separate inputs. The
app's ability to index them does not grant redistribution rights to their content.

## Maintaining this inventory

For each dependency update:

1. Record source URL, exact revision/version, local patches, and license notices.
2. Update the relevant lockfile or source manifest and review the diff.
3. Verify compatibility with the native bridge and all consumers, including both chat runtimes.
4. Run targeted tests and a clean build; verify the resulting app's embedded files and signature.
5. For model or embedding changes, evaluate the actual weights and rebuild affected indexes.

This inventory does not claim upstream endorsement or certification. For a
distributed release, generate an artifact-specific transitive SBOM and notices
from the exact npm, Pod, native-source, and model inputs used to build it.
