# How Olive uses QVAC

[Documentation index](README.md) · [Architecture](ARCHITECTURE.md) · [Source inventory](SOURCES.md)

## Which QVAC source is included?

[`vendor/llama.cpp/`](../vendor/llama.cpp/) contains a snapshot of the
`qvac-fabric-llm.cpp` working tree used to build Olive. Despite the directory
name, it is not an unmodified snapshot of upstream llama.cpp. Its
[included README](../vendor/llama.cpp/README.md) identifies the QVAC fork and
references [tetherto/qvac-fabric-llm.cpp](https://github.com/tetherto/qvac-fabric-llm.cpp)
and [ggml-org/llama.cpp](https://github.com/ggml-org/llama.cpp).

The imported working tree did not provide a recorded exact QVAC commit in this
repository. The source manifest identifies its included file contents, not a
verified upstream revision. Do not infer a commit or release from the directory
name. See [native snapshot provenance](../vendor/README.md).

## Two contributions to Olive

| Use | Source and build | Result |
| --- | --- | --- |
| Chat server | [`scripts/build-llama-server.sh`](../scripts/build-llama-server.sh) builds `llama-server` from `vendor/llama.cpp` | A bundled arm64 executable for local OpenAI-compatible chat |
| Knowledge index | [`scripts/build-rag.sh`](../scripts/build-rag.sh) compiles four vector-index units from the same snapshot | `build/rag-arm64/libpocketpal-rag.a`, linked into the desktop app |

### Chat serving

The server build enables Metal and embeds its Metal library, targets macOS 14,
and builds static engine dependencies into the executable. The result is staged
at `src/native-macos/vendor/llama-server` and copied into the app bundle.

[`DesktopPlatform.startLLM`](../PocketPal/DesktopPlatform.mm) launches the server
with the selected model, binding, and context settings. The JavaScript store
uses the local chat endpoint and streams the answer. The standalone
[`olive serve` preview](../scripts/olive-serve.cjs) is a separate Node proxy that
can launch or forward to a llama-server instance.

### TurboVec indexing

The RAG build compiles these files directly:

- `ggml-vector-index.cpp`
- `ggml-vector-index-turbovec.cpp`
- `ggml-vector-index-search.cpp`
- `ggml-vector-index-persistence.cpp`

[`PocketPal/RAGPlatform.mm`](../PocketPal/RAGPlatform.mm) calls the vector-index
API, including `ggml_vec_index_create_turbovec_q4`, and manages persisted
snapshots. The bridge's public header and required-source hashes are stored in
[`PocketPal/rag/vendor/`](../PocketPal/rag/vendor/).

The RAG library intentionally does not link another complete GGML runtime into
the app. It supplies indexing code; embedding vectors are produced separately
through `llama.rn`. TurboVec's index compression and model-weight quantization
are different operations.

## QVAC and llama.rn are distinct

[`llama.rn`](https://github.com/mybigday/llama.rn) is an npm/CocoaPods dependency
with its own native inference implementation. `DesktopStore` uses it for direct
chat loading/completion, and the retrieval service uses it for embeddings.
Installing the QVAC snapshot does not replace the engine bundled by llama.rn.

This separation matters when a GGUF loads in the server but fails in the app's
direct path, or when an engine upgrade changes tokenizer or embedding behavior.
Test the actual consumer rather than assuming both runtimes support identical
architectures and tensor types.

## Upstream capabilities versus Olive integration

The fork's README discusses training, additional backends, and specialized
quantization features. Their presence in source does not establish that Olive's
UI exposes them or that this macOS build enables their backend kernels. In
particular, do not present the fork's TurboQuant cache formats, training tools,
or distributed features as enabled Olive features without tracing and testing
their configuration. The configured desktop server uses Metal.

## Verification and updates

```sh
(cd vendor/llama.cpp && shasum -a 256 -c SOURCE-SHA256SUMS)
npm run build:llama
bash scripts/build-rag.sh
```

The RAG script additionally verifies its small required-source manifest before
compiling. When updating the snapshot, review changes to those APIs, synchronize
the bridge header where necessary, and update both manifests deliberately.
`LLAMA_SOURCE_ROOT` and `RAG_SOURCE_ROOT` can select external source trees;
they need not select the same tree, so record both overrides during testing.

Rebuild the app, run the retrieval tests, test model loading and chat, and rebuild
an index with representative documents. Preserve the engine's
[MIT license](../vendor/llama.cpp/LICENSE) and the separate notices carried by
its third-party code.
