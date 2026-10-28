#pragma once
#include <algorithm>
#include <cmath>
#include <cstdint>
#include <vector>
#include <stdexcept>
namespace pocketpal {
inline std::vector<int16_t> convertPCM(const float *samples, size_t count) {
  if (!samples || !count) throw std::invalid_argument("Empty audio");
  std::vector<int16_t> pcm(count);
  for (size_t i = 0; i < count; ++i) {
    float value = std::isfinite(samples[i]) ? samples[i] : 0.f;
    pcm[i] = static_cast<int16_t>(std::clamp(value, -1.f, 1.f) * 32767.f);
  }
  return pcm;
}
inline size_t chunkSamples(size_t remaining, size_t buffersLeft) {
  return buffersLeft ? (remaining + buffersLeft - 1) / buffersLeft : 0;
}
}
