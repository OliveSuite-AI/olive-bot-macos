#pragma once

#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

typedef struct ggml_vec_index ggml_vec_index_t;

enum ggml_vec_index_error {
  GGML_VEC_INDEX_OK = 0,
  GGML_VEC_INDEX_E_INVALID_ARG = -1,
  GGML_VEC_INDEX_E_DUPLICATE = -2,
  GGML_VEC_INDEX_E_IO = -3,
  GGML_VEC_INDEX_E_OOM = -4,
  GGML_VEC_INDEX_E_INTERNAL = -5,
  GGML_VEC_INDEX_E_NOT_FOUND = -6,
  GGML_VEC_INDEX_E_BAD_MAGIC = -7,
  GGML_VEC_INDEX_E_BAD_VERSION = -8,
  GGML_VEC_INDEX_E_PARTIAL_COMPACT = -9,
  GGML_VEC_INDEX_E_NOT_DURABLE = -10,
};

ggml_vec_index_t *ggml_vec_index_create_turbovec_q4(int dim);
void ggml_vec_index_free(ggml_vec_index_t *idx);
int ggml_vec_index_add(ggml_vec_index_t *idx, const float *vectors, int n,
                       const uint64_t *ids);
int ggml_vec_index_search_filtered(const ggml_vec_index_t *idx, const float *queries,
                                   int n_q, int k, const uint64_t *allowed_ids,
                                   int n_allowed, float *out_scores,
                                   uint64_t *out_ids);
int ggml_vec_index_write(ggml_vec_index_t *idx, const char *path);
ggml_vec_index_t *ggml_vec_index_load(const char *path);
int ggml_vec_index_dim(const ggml_vec_index_t *idx);

#ifdef __cplusplus
}
#endif
