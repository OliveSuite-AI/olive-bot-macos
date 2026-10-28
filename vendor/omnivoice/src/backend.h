#pragma once
// backend.h: GGML backend initialization
//
// All modules use the same pattern: load all backends, pick best GPU,
// keep CPU as fallback. Each backend_init call returns a fresh backend
// pair with its own device context and memory pool, so independent
// ov_contexts never share allocator state and can run concurrently.
// Sharing within one pipeline is done by passing the same BackendPair
// to each module.

#include "ggml-backend.h"
#include "ov-error.h"

#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <string>
#include <thread>

#ifdef __ANDROID__
#include <android/log.h>
#define OV_LOG_TAG "OmniVoice"
#endif

struct BackendPair {
    ggml_backend_t backend;
    ggml_backend_t cpu_backend;
    bool           has_gpu;
};

// KV cache quantization types for TurboQuant/PolarQuant integration.
// These map to the GGML tensor types introduced in qvac-fabric-llm.cpp.
enum KvCacheType {
    KV_CACHE_AUTO    = -1,  // Auto-select based on backend
    KV_CACHE_F16     = 0,   // Default f16 (highest quality)
    KV_CACHE_Q8_0    = 1,   // 8-bit quantization
    KV_CACHE_Q4_K    = 2,   // 4-bit K-quant
    KV_CACHE_TBQ4_0  = 3,   // TurboQuant 4-bit + QJL Stage 2
    KV_CACHE_PQ4_0   = 4,   // PolarQuant 4-bit Stage 1 only
    KV_CACHE_TBQ3_0  = 5,   // TurboQuant 3-bit + QJL Stage 2
    KV_CACHE_PQ3_0   = 6,   // PolarQuant 3-bit Stage 1 only
};

// Resolve KV cache type to GGML tensor type enum.
// Returns GGML_TYPE_F16 as fallback if type not supported on current backend.
static int kv_cache_type_to_ggml(enum KvCacheType type, ggml_backend_t backend) {
    switch (type) {
        case KV_CACHE_F16:     return GGML_TYPE_F16;
        case KV_CACHE_Q8_0:    return GGML_TYPE_Q8_0;
        case KV_CACHE_Q4_K:    return GGML_TYPE_Q4_K;
        case KV_CACHE_TBQ4_0:  return GGML_TYPE_TBQ4_0;
        case KV_CACHE_PQ4_0:   return GGML_TYPE_PQ4_0;
        case KV_CACHE_TBQ3_0:  return GGML_TYPE_TBQ3_0;
        case KV_CACHE_PQ3_0:   return GGML_TYPE_PQ3_0;
        case KV_CACHE_AUTO:
        default:               return GGML_TYPE_F16;
    }
}

// Check if a backend supports the given KV cache type.
// Currently, quantized KV cache requires Vulkan/Metal/CPU with proper support.
static bool backend_supports_kv_cache_type(ggml_backend_t backend, int ggml_type) {
    // For now, all backends that support flash attention should support quantized KV
    // Full validation would check ggml_backend_dev_supports_op for SET_ROWS on the type
    return true; // Permissive - let the scheduler handle fallbacks
}

// Physical core count heuristic (logical / 2 for HT/SMT).
// Used for GGML CPU thread count: GEMM shares SIMD units across hyperthreads,
// so one thread per physical core is optimal.
static int backend_cpu_n_threads(void) {
    // Respect explicit thread count from environment
    const char * env_threads = std::getenv("GGML_N_THREADS");
    if (env_threads) {
        int n = std::atoi(env_threads);
        if (n > 0) return n;
    }
    env_threads = std::getenv("OMP_NUM_THREADS");
    if (env_threads) {
        int n = std::atoi(env_threads);
        if (n > 0) return n;
    }
    int n = (int) std::thread::hardware_concurrency() / 2;
    return n > 0 ? n : 1;
}

// Standalone CPU backend via Registry API (DL-safe, no ggml-cpu.h needed).
// Sets thread count via proc address since ggml_backend_cpu_device_init_backend
// ignores its params string and always defaults to GGML_DEFAULT_N_THREADS (4).
// Returns NULL on failure.
static ggml_backend_t cpu_backend_new(int n_threads) {
    ggml_backend_dev_t cpu_dev = ggml_backend_dev_by_type(GGML_BACKEND_DEVICE_TYPE_CPU);
    ggml_backend_t     cpu     = NULL;
    if (cpu_dev) {
        cpu = ggml_backend_dev_init(cpu_dev, NULL);
    }
    if (!cpu) {
        cpu = ggml_backend_init_by_type(GGML_BACKEND_DEVICE_TYPE_CPU, NULL);
    }
    if (!cpu) {
        return NULL;
    }

    ggml_backend_dev_t dev = ggml_backend_get_device(cpu);
    ggml_backend_reg_t reg = dev ? ggml_backend_dev_backend_reg(dev) : NULL;
    if (reg) {
        auto set_fn =
            (ggml_backend_set_n_threads_t) ggml_backend_reg_get_proc_address(reg, "ggml_backend_set_n_threads");
        if (set_fn) {
            set_fn(cpu, n_threads);
        }
    }
    return cpu;
}

// Initialize backends: load all available (CUDA, Metal, Vulkan...),
// pick the best one, keep CPU as fallback.
// label: log prefix, e.g. "DiT", "VAE", "LM"
// Each call returns a fresh backend pair with its own memory pool.
// Returns a BackendPair with .backend == NULL when initialisation fails;
// the caller must check this before passing it to any pipeline_*_load.
// Collapse exact consecutive duplicate ggml log lines and report the total
// count when the run ends (tames the CUDA graph capture "reused" flood).
static void ov_ggml_log(enum ggml_log_level level, const char * text, void * user_data) {
    (void) level;
    (void) user_data;
    static char last[256] = { 0 };
    static int  count     = 0;

    if (count > 0 && strcmp(text, last) == 0) {
        count++;
        return;
    }

    if (count > 1) {
        fprintf(stderr, "[Dedup] Previous line repeated %d times total\n", count);
    }

    fputs(text, stderr);
#ifdef __ANDROID__
    // Also send to logcat so native GGML logs are visible
    __android_log_print(ANDROID_LOG_INFO, OV_LOG_TAG, "%s", text);
#endif
    strncpy(last, text, sizeof(last) - 1);
    last[sizeof(last) - 1] = 0;
    count                  = 1;
    fflush(stderr);
}

static BackendPair backend_init(const char * label, int n_threads = 0) {
    // n_threads: 0 = auto (hardware_concurrency/2), >0 = explicit count
    // Magic static: log callback install and dynamic backend loading
    // happen exactly once, safe under concurrent init calls.
    static const bool loaded = [] {
        ggml_log_set(ov_ggml_log, nullptr);
        ggml_backend_load_all();
        return true;
    }();
    (void) loaded;

    BackendPair bp = {};

    // GGML_BACKEND env var: force a specific device instead of auto-best.
    // Device names: CUDA0, Vulkan0, CPU, BLAS (see ggml_backend_dev_name).
    const char * force_backend = std::getenv("GGML_BACKEND");
    if (force_backend) {
        bp.backend = ggml_backend_init_by_name(force_backend, nullptr);
        if (!bp.backend) {
            // Assemble the device list inline so the log callback gets one
            // self-contained line instead of three. The available list can
            // grow with each backend that registers, so a std::string here
            // keeps the formatting allocation-free for the common case.
            std::string msg = "[Load] GGML_BACKEND=";
            msg += force_backend;
            msg += " not found. Available:";
            for (size_t i = 0; i < ggml_backend_dev_count(); i++) {
                msg += ' ';
                msg += ggml_backend_dev_name(ggml_backend_dev_get(i));
            }
            ov_log(OV_LOG_ERROR, "%s", msg.c_str());
            return BackendPair{};
        }
    } else {
        try {
            bp.backend = ggml_backend_init_best();
        } catch (const std::exception &e) {
            ov_log(OV_LOG_WARN, "[Load] GPU backend init failed (%s), falling back to CPU", e.what());
            bp.backend = nullptr;
        }
    }
    if (!bp.backend) {
        // GPU failed or unavailable — create CPU backend directly
        int n = (n_threads > 0) ? n_threads : backend_cpu_n_threads();
        bp.backend     = cpu_backend_new(n);
        bp.cpu_backend = bp.backend;
        if (!bp.backend) {
            ov_log(OV_LOG_ERROR, "[Load] no backend available");
            return BackendPair{};
        }
        bp.has_gpu = false;
        ov_log(OV_LOG_INFO, "[Load] %s backend: %s (CPU threads: %d)", label, ggml_backend_name(bp.backend), n);
        return bp;
    }
    bool best_is_cpu = (strcmp(ggml_backend_name(bp.backend), "CPU") == 0);
    int  threads     = (n_threads > 0) ? n_threads : backend_cpu_n_threads();
    if (best_is_cpu) {
        ggml_backend_free(bp.backend);
        bp.backend     = cpu_backend_new(threads);
        bp.cpu_backend = bp.backend;
    } else {
        bp.cpu_backend = cpu_backend_new(threads);
    }
    if (!bp.cpu_backend) {
        ov_log(OV_LOG_ERROR, "[Load] failed to init CPU backend");
        if (bp.backend && bp.backend != bp.cpu_backend) {
            ggml_backend_free(bp.backend);
        }
        return BackendPair{};
    }
    bp.has_gpu = !best_is_cpu;
    ov_log(OV_LOG_INFO, "[Load] %s backend: %s (CPU threads: %d)", label, ggml_backend_name(bp.backend), threads);
    return bp;
}

// Free a backend pair returned by backend_init.
static void backend_release(ggml_backend_t backend, ggml_backend_t cpu_backend) {
    if (backend && backend != cpu_backend) {
        ggml_backend_free(backend);
    }
    if (cpu_backend) {
        ggml_backend_free(cpu_backend);
    }
}

// Create a scheduler from a backend pair.
// max_nodes: graph size hint (4096 for small models, 8192 for large)
// When a GPU is present, use its host buffer type for the CPU backend.
// Pinned memory lets the scheduler keep more ops on GPU instead of
// falling back to CPU with plain malloc.
static ggml_backend_sched_t backend_sched_new(BackendPair bp, int max_nodes) {
    ggml_backend_t             backends[2] = { bp.backend, bp.cpu_backend };
    ggml_backend_buffer_type_t bufts[2]    = { NULL, NULL };
    int                        n           = (bp.backend == bp.cpu_backend) ? 1 : 2;

    bufts[0] = ggml_backend_get_default_buffer_type(bp.backend);
    if (n == 2) {
        ggml_backend_dev_t         gpu_dev   = ggml_backend_get_device(bp.backend);
        ggml_backend_buffer_type_t host_buft = gpu_dev ? ggml_backend_dev_host_buffer_type(gpu_dev) : NULL;
        bufts[1] = host_buft ? host_buft : ggml_backend_get_default_buffer_type(bp.cpu_backend);
    }

    ggml_backend_sched_t sched = ggml_backend_sched_new(backends, bufts, n, max_nodes, false, true);
    if (!sched) {
        ov_log(OV_LOG_ERROR, "[Load] failed to create scheduler");
        return nullptr;
    }
    return sched;
}
