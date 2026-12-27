<div align="center">

<img src="PocketPal/Assets/PocketPal-AppIcon-Master.png" width="96" height="96" alt="Olive app icon" />

# Olive for macOS

### Private by design. Powered by your Mac.

A local AI workspace for conversations, voice, and knowledge.<br />
Built by **OliveSuite** for Apple Silicon.

[![macOS build](https://github.com/OliveSuite-AI/olive-bot-macos/actions/workflows/macos.yml/badge.svg)](https://github.com/OliveSuite-AI/olive-bot-macos/actions/workflows/macos.yml)
[![macOS 14+](https://img.shields.io/badge/macOS-14%2B-38472B)](#requirements)
[![Apple Silicon](https://img.shields.io/badge/Apple-Silicon-38472B)](#requirements)
[![License: MIT](https://img.shields.io/badge/License-MIT-38472B)](LICENSE)

[Get started](#get-started) · [Explore the product](#your-ai-workspace) · [Developer guide](docs/BUILDING.md) · [Report an issue](https://github.com/OliveSuite-AI/olive-bot-macos/issues)

</div>

![Olive workspace on macOS, with conversations, local models, Pals, and voice controls](docs/images/olive-workspace.png)

## Intelligence, at home

Olive brings language models, speech, and document search into one desktop app.
Think through an idea, work with your own material, or listen to a response—all
with inference running on your Mac.

Choose your models. Give a Pal a purpose. Keep your conversations close.

This repository contains the application and native engine sources needed to
build it independently. The supported installation path is a source build for
local use; public distribution signing and notarization are separate steps.

## Your AI workspace

| Capability | What you can do |
| --- | --- |
| **Local conversations** | Import or download compatible GGUF models, stream responses, and return to saved chats. |
| **Voice, on your Mac** | Dictate with Whisper and hear responses through OmniVoice after configuring the required models. |
| **Personal Pals** | Create assistants with their own instructions, tone, and visual identity. |
| **Knowledge with citations** | Import structured knowledge for a Pal and retrieve relevant context for its answers. |
| **StudyPal** | Import your own Maths or Science textbook PDF and ask questions grounded in its indexed pages. |
| **Multilingual workflows** | Work with English and Odia, with language support and quality determined by the models you choose. |
| **Model controls** | Manage local model files, tune inference settings, and benchmark performance on your hardware. |
| **Developer API preview** | Connect tools to a local OpenAI-compatible chat endpoint through `olive serve`. |

<details>
<summary><strong>See the local model workspace</strong></summary>

![Olive model library showing local chat, speech, and listening models](docs/images/olive-local-models.png)

An app capture from the local demonstration environment. Model availability and
readiness depend on the files installed on your Mac.

</details>

## The Olive experience

Our visual direction puts calm conversations, natural voice, and your own
language at the center of the experience.

<table>
  <tr>
    <td width="50%"><img src="docs/images/olive-voice-concept.png" alt="Olive campaign artwork illustrating voice playback" /></td>
    <td width="50%"><img src="docs/images/olive-multilingual-concept.png" alt="Olive campaign artwork illustrating Odia and English conversations" /></td>
  </tr>
</table>

<sub>Campaign storyboard artwork from the Olive marketing collection. These
illustrate the product direction; the app captures above show the implemented
interface. Speech and language quality depend on the selected models.</sub>

## Get started

### Download a preview release

Versioned Apple Silicon preview builds are published on the
[GitHub Releases page](https://github.com/OliveSuite-AI/olive-bot-macos/releases).
Each release includes a ZIP, a DMG with an Applications shortcut, and SHA-256
checksums. Releases are ad-hoc signed and not notarized; macOS may ask you to
approve opening the app manually. Use a source build below if you prefer to
build it yourself.

### Requirements

| Component | Requirement |
| --- | --- |
| Mac | Apple Silicon; Intel Macs are currently unsupported |
| Operating system | macOS 14 or later |
| Apple development tools | Full Xcode application with the macOS SDK and command-line tools selected |
| JavaScript runtime | Node.js 22.21.0 or later, with npm |
| Build tools | XcodeGen, CocoaPods, and CMake |
| Network and storage | Internet for dependency/model downloads; several GB of free space for source builds, plus model storage |

Memory requirements vary by model, context length, and enabled speech features.
Choose models that fit your Mac's available memory.

### 1. Prepare your Mac

Install Xcode, open it once, accept the license, and complete its component
installation. Then select the developer tools:

```sh
sudo xcode-select -s /Applications/Xcode.app/Contents/Developer
```

With [Homebrew](https://brew.sh/) installed:

```sh
brew install node@22 xcodegen cocoapods cmake
export PATH="$(brew --prefix node@22)/bin:$PATH"
```

### 2. Build and launch

```sh
git clone https://github.com/OliveSuite-AI/olive-bot-macos.git
cd olive-bot-macos
npm run setup
open build/DerivedData/Build/Products/Release/PocketPal.app
```

Setup installs the locked JavaScript dependencies, compiles the included native
engines, installs Pods, and builds a Release app signed for local use. The first
build can take a while because it compiles the native dependencies from source.
You do not need another Olive or PocketPal repository alongside this clone.

### 3. Make it yours

1. Open **Local AI** to download or import a compatible chat model.
2. Start a conversation, or create a Pal with instructions for your work.
3. Configure the speech model and codec to hear replies; import a converted
   Whisper model to enable local transcription.
4. Add knowledge to a Pal, or import a textbook PDF in **StudyPal**.

Model weights are separate downloads and are not included in the repository.
You can also install [TinyASR and Mithi v1 Flash as optional speech engines](docs/SPEECH_ENGINES.md).

See the [Whisper guide](WHISPER.md) for model conversion and the
[build guide](docs/BUILDING.md) for individual build steps and signing details.
To prepare your own compatible model, follow the
[model conversion and quantization guide](docs/MODEL_QUANTIZATION.md).

## Privacy and control

Chat inference, configured speech processing, and document retrieval run locally.
Conversations, preferences, and model files are stored on your Mac. The current
application data directory is `~/Library/Application Support/PocketPal`;
the internal directory name is retained from the project's origins.

Initial setup and model downloads require network access to dependency registries
and model hosts. Once the necessary files are installed, local inference can run
without an internet connection. The desktop app does not require an Olive account.

The developer API binds to loopback by default. Network exposure is an explicit
configuration choice; review the [API and LAN settings](docs/BUILDING.md#olive-developer-api-preview)
before enabling access from another device.

## For developers

Olive combines React Native macOS with native Objective-C++ modules and Metal
compute. The repository includes its shared application code and native source
snapshots, along with their licenses and verification manifests.

| Layer | Location |
| --- | --- |
| Desktop interface and state | [`app/`](app/) |
| Shared services and database | [`src/`](src/) |
| Native macOS integration | [`PocketPal/`](PocketPal/) and [`src/native-macos/`](src/native-macos/) |
| Engine source snapshots and provenance | [`vendor/`](vendor/README.md) |
| Build and setup scripts | [`scripts/`](scripts/) |
| Automated checks | [`tests/`](tests/) and [GitHub Actions](https://github.com/OliveSuite-AI/olive-bot-macos/actions) |

Run the automated suite and validate the app icon assets:

```sh
npm test
npm run icons:check
```

After setup, rebuild with `npm run build` for Debug or `npm run build:release`
for Release. Both embed their JavaScript bundle and native runtimes; a normal
launch does not require Metro.

To start the developer API preview with a downloaded GGUF model:

```sh
npm run serve -- --model /absolute/path/to/model.gguf
curl http://127.0.0.1:7337/health
```

See [Building and developing Olive](docs/BUILDING.md) for API examples, optional
Metro development, startup snapshots, and signing details.
For the runtime design and upstream contributions, start with the
[documentation index](docs/README.md), [architecture](docs/ARCHITECTURE.md), and
[source inventory](docs/SOURCES.md).
The [ASR](docs/ASR.md), [LLM](docs/LLM.md), and [TTS](docs/TTS.md) guides trace
each inference flow and the project's adaptations; [capacity planning](docs/SCALING.md)
documents current limits and future scaling work.

## Project status

Olive is available here as a source-build desktop application. The included
Release helper produces an ad-hoc signed app for local testing. A public macOS
release requires a distribution identity, production entitlements, and Apple
notarization; those are not configured by `npm run setup`.

AI-generated responses can be inaccurate. Citations help you inspect source
material, but do not guarantee the answer is correct. Language and speech
coverage depend on the model, and performance depends on your hardware.

## Contribute and connect

Found a reproducible problem or have a concrete feature proposal? Open an
[issue](https://github.com/OliveSuite-AI/olive-bot-macos/issues) with your macOS
version, Mac model, build steps, and relevant logs. Remove private conversations,
credentials, and personal file paths from public reports.

For code contributions, keep changes focused, explain the user-facing outcome,
and run the relevant checks before opening a pull request. Changes to native
sources should retain their license notices and update the verification
manifests described in the [vendor guide](vendor/README.md).

To publish a preview release, set the same version in `package.json` and
`project.yml`, run `npm run generate` to refresh the Xcode project, and commit
the generated project. After that change is on the default branch, push its
matching `v<VERSION>` tag (for example, `v0.0.2`). GitHub Actions validates all
version settings and the built app, then attaches a ZIP, DMG, and `SHA256SUMS`
file to a prerelease. The preview is ad-hoc signed and not notarized;
distribution signing and Apple notarization are not configured in this
repository.

Explore more work from [OliveSuite](https://github.com/OliveSuite-AI).
For brand assets and their origins, see the [visual asset notes](docs/images/README.md).

## License and acknowledgments

Application code is distributed under the [MIT License](LICENSE), with the
original copyright notices preserved. Bundled engines, libraries, fonts, and
downloaded models retain their respective licenses and terms.

Olive builds on PocketPal AI, React Native macOS, llama.cpp and the QVAC fabric
fork, Whisper, OmniVoice, WatermelonDB, and the work of their contributors.
Native snapshot provenance is documented in [`vendor/README.md`](vendor/README.md).

<div align="center">

**OliveSuite · Local intelligence. A little closer to your ideas.**

</div>
