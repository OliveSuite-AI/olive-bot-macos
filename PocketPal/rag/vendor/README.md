# TurboVec vendor pin

The native implementation is the upstream `ggml-vector-index` TurboVec q4
implementation from qvac-fabric-llm.cpp. `scripts/build-rag.sh` compiles the
four vector-index translation units directly from the included `vendor/llama.cpp` snapshot;
it intentionally does not link or copy a second ggml library. The public API
declaration in this directory is the small bridge surface used by Olive.

Source identity: the imported local `qvac-fabric-llm.cpp` snapshot, recorded by
the required-file hashes in `SOURCE-SHA256SUMS`. No exact upstream Git revision
was recorded for that snapshot. `RAG_SOURCE_ROOT` can select an external tree;
the build script verifies the required source files before compiling.

See [QVAC integration](../../../docs/QVAC.md) for the runtime and build paths.

The upstream vector-index code is MIT licensed; see `LICENSE.txt`.
