# Building and developing Olive for macOS

[Back to the product overview](../README.md)

Run all commands below from the repository root. This guide covers source
builds, local development, the API preview, and signing for local testing.

For preparing model weights, see [Model conversion and quantization](MODEL_QUANTIZATION.md).
For component responsibilities and upstream origins, see the
[architecture](ARCHITECTURE.md) and [source inventory](SOURCES.md).

Apple Silicon, macOS 14+. The macOS dependency package is isolated from the
mobile application's dependencies. Building from source requires Node.js
`>=22.21.0`, Xcode with the macOS SDK, XcodeGen, CocoaPods, CMake, and a C/C++
toolchain. All application sources and the native engine source snapshots are
included in this repository. No parent workspace or sibling checkouts are required.
Generated native binaries are staged under `src/native-macos/vendor`.

Install the full Xcode application, open it once to accept its license and finish
installing components, then select it with
`sudo xcode-select -s /Applications/Xcode.app/Contents/Developer`.
With Homebrew installed, install the remaining tools:

```sh
brew install node@22 xcodegen cocoapods cmake
export PATH="$(brew --prefix node@22)/bin:$PATH"
```

The initial build needs internet access for npm and CocoaPods dependencies,
several GB of free disk space, and time to compile the native engines.

## Build and open

From a fresh clone:

```sh
git clone https://github.com/OliveSuite-AI/olive-bot-macos.git
cd olive-bot-macos
npm run setup
open build/DerivedData/Build/Products/Release/PocketPal.app
```

`npm run setup` checks prerequisites, installs dependencies, builds all native
engines, generates the Xcode project, installs Pods, and builds the Release app
for local use. Model weights are downloaded/imported through the app separately.
Intel Macs are currently unsupported.

To run the steps separately or build Debug:

```sh
npm ci
npm run icons
npm run build:llama
npm run build:whisper
npm run native
npm run generate
npm run build
open build/DerivedData/Build/Products/Debug/PocketPal.app
```

Build all three native sidecars before generating/building the Xcode project:
the app's build phase requires `llama-server`, `whisper-server`,
`omnivoice-tts-server`, and `libomnivoice.dylib` in the staged vendor folder.
`npm run native` builds only OmniVoice; it does not build llama or Whisper.
Native source snapshots live in `vendor/`; see its provenance documentation.
`npm run generate` regenerates the Xcode project
and runs CocoaPods. The Debug build first builds the CocoaPods aggregate into
the same derived-products directory, then links the app project. This keeps
Hermes and other pod outputs in sync with the requested Debug configuration.
The icon catalog is included by the XcodeGen spec, so regenerate after
changing project configuration. `npm run build:release` builds the local
arm64 Release app instead.

Both configurations embed their JavaScript bundle and the signed OmniVoice
runtime. A normal launch does not require Metro. The build fails if the
JavaScript bundle is missing.

## Optional development server

Run `npm start` in this directory. Launch the Debug executable with
`POCKETPAL_USE_METRO=1` to use the development server instead of the embedded
bundle. Without that variable, rebuild to include JavaScript changes.

## Olive developer API preview

`olive serve` is a loopback-first, single-node preview of the OliveSuite API.
It proxies the OpenAI-compatible chat routes to an already-running local
`llama-server`, or starts one when given a model:

```sh
npm run serve -- --model /path/to/tinyolive.gguf
# or proxy the desktop sidecar:
npm run serve -- --upstream-url http://127.0.0.1:8090
```

Use the exact model path for the downloaded GGUF. Once running, the supported
preview routes are:

```sh
curl http://127.0.0.1:7337/health
curl http://127.0.0.1:7337/v1/models
curl http://127.0.0.1:7337/v1/chat/completions \
  -H 'Content-Type: application/json' \
  -d '{"messages":[{"role":"user","content":"ନମସ୍କାର"}],"stream":true}'
```

Non-loopback binding is opt-in and requires both `--allow-lan` and an exact
`--token`. Raw desktop TTS remains loopback-only; speech routes return an
explicit unavailable response until an authenticated audio upstream is
configured with `--audio-upstream-url`. Mesh routing, cloud fallback, and
consumer distribution are not part of this preview.

## Startup verification

Debug builds can capture their own rendered content, without capturing other
applications:

```sh
POCKETPAL_STARTUP_SNAPSHOT="$PWD/build/startup.png" \
  ./build/DerivedData/Build/Products/Debug/PocketPal.app/Contents/MacOS/PocketPal
```

After three seconds the app logs its window visibility, bounds, content-view
count, and bridge validity, then writes the screenshot. Inspect that image:
a successful launch command alone does not prove the interface rendered.

`npm test` runs the desktop store and settings tests.

## App icon and Release test build

The production icon master is
`PocketPal/Assets/PocketPal-AppIcon-Master.png`. Regenerate the complete macOS
icon set with:

```sh
npm run icons
npm run icons:check
```

Build and open the local Release app with:

```sh
npm run build:release
open build/DerivedData/Build/Products/Release/PocketPal.app
```

The Release helper builds the CocoaPods aggregate first, then the app, so the
command works from a clean local build directory. It also re-signs the nested
Hermes runtime for a local ad-hoc launch and applies the library-validation
bypass only to that generated test artifact. This is not a distribution
signing setup: a public build needs a separate distribution entitlement set
without `get-task-allow` or the local library-validation bypass, plus a real
team identity and notarization. Verify the signature and entitlements before
treating it as a distributable build:

```sh
codesign --verify --deep --strict --verbose=2 \
  build/DerivedData/Build/Products/Release/PocketPal.app
codesign -dvv --entitlements :- \
  build/DerivedData/Build/Products/Release/PocketPal.app
```
