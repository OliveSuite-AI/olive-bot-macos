# TurboVec vendor pin

The native implementation is the upstream `ggml-vector-index` TurboVec q4
implementation from qvac-fabric-llm.cpp. `scripts/build-rag.sh` compiles the
four vector-index translation units directly from the pinned source checkout;
it intentionally does not link or copy a second ggml library. The public API
declaration in this directory is the small bridge surface used by Olive.

Pinned source revision: `qvac-fabric-llm.cpp` checkout supplied with the
Olive workspace (the build script accepts `RAG_SOURCE_ROOT` for a pinned
checkout and verifies the required source files).

The upstream vector-index code is MIT licensed; see `LICENSE.txt`.
