# PocketPal lineage in Olive

[Documentation index](README.md) · [Architecture](ARCHITECTURE.md) · [Source inventory](SOURCES.md)

## Relationship to the original application

Olive retains application code and conventions from a PocketPal-based working
tree, adapted into a standalone macOS package. The upstream PocketPal AI project
is [a-ghorbani/pocketpal-ai](https://github.com/a-ghorbani/pocketpal-ai). The root
[MIT license](../LICENSE) preserves the original Asghar Ghorbani copyright.

This repository's initial source import does not record a precise PocketPal
upstream base commit. It therefore documents the retained code and build
relationships, not a verified file-by-file attribution to a particular release.
Olive is maintained here under the OliveSuite identity; upstream PocketPal's
features, releases, and support channels are not automatically Olive's.

## Retained application structure

| Area | Location in this repository | Role |
| --- | --- | --- |
| Database schema and migrations | [`src/database/schema.ts`](../src/database/schema.ts), [`src/database/migrations.ts`](../src/database/migrations.ts) | Persist chat, settings, and Pals data |
| Database model classes | [`src/database/models/`](../src/database/models/) | WatermelonDB records and associations |
| Shared types and completion settings | [`src/types/`](../src/types/), [`src/utils/`](../src/utils/) | Pal definitions and inference settings/migration helpers |
| macOS speech services | [`src/services/tts/`](../src/services/tts/), [`src/services/whisper/`](../src/services/whisper/) | Platform-specific service interfaces |
| Direct model inference | `llama.rn` dependency | JSI/native model loading, embeddings, and completion |
| Desktop presentation and orchestration | [`app/`](../app/) | The macOS interface and `DesktopStore` that connect these pieces |

These files are included in this clone. Earlier workspace-relative imports have
been replaced with repository-local paths. A separate PocketPal mobile checkout,
its Android toolchain, or its iOS workspace is not required to build Olive.

## Why internal names still say PocketPal

| Name | Where it appears |
| --- | --- |
| `PocketPal` | Xcode project/target, executable, and generated `.app` |
| `com.pocketpalai.macos` | Bundle identifier in `project.yml` |
| `~/Library/Application Support/PocketPal` | Local application data root |
| `pocketpalai.db` | WatermelonDB/SQLite database name |
| `LocalAIRuntimeMacOS` | Audio bridge class and CocoaPod; the registered React Native module is `LocalAIRuntime` |

The public display name is set to Olive in `PocketPal/Info.plist`. Renaming an
internal identifier can affect persisted data, signing, or native module
registration. Treat such changes as migrations rather than cosmetic replacements.

## How the macOS adaptation builds

The package pins React, React Native, React Native macOS, llama.rn, WatermelonDB,
and MobX independently from any parent project. Metro resolves `react-native`
imports to `react-native-macos`, and Babel enables the legacy decorators used
by the database classes.

The Podfile disables the new React Native architecture and asks llama.rn to
build from source. [`scripts/patch-dependencies.cjs`](../scripts/patch-dependencies.cjs)
runs during npm installation to add the macOS platform declarations needed by
llama.rn, WatermelonDB, and simdjson. It also scopes the React Native plist scan
away from dependency frameworks and vendored examples.

These patches are part of the build contract. Review them against the new
dependency contents when upgrading; the script intentionally fails if an
expected upstream string changes.

## Keep upstream features separate

The mobile PocketPal project has its own interface, native modules, and optional
services. Their existence upstream does not imply that Olive includes mobile
marketplace, account, tool-use, cloud, or alternative speech-engine integrations.
The macOS app is driven by `app/` and its installed dependency graph.

When porting an upstream change, identify its transitive imports, database
migrations, platform assumptions, and native dependencies first. Test existing
conversations and settings as well as a fresh installation. Preserve copyright
notices, and record the upstream commit and local changes for future imports.
