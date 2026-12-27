#import "LocalAIRuntimeMacOS.h"
#import <AudioToolbox/AudioToolbox.h>
#include "AudioSamples.h"
#include "omnivoice.h"
#include <atomic>
#include <limits>
#include <memory>
#include <vector>

struct PlaybackState {
  __unsafe_unretained LocalAIRuntimeMacOS *owner;
  uint64_t generation;
  std::atomic<int> pending{0};
};
@interface LocalAIRuntimeMacOS () {
  dispatch_queue_t _worker;
  ov_context *_context;
  std::atomic<bool> _ready;
  std::atomic<uint64_t> _generation;
  AudioQueueRef _audioQueue;
  std::unique_ptr<PlaybackState> _playback;
  RCTPromiseResolveBlock _playResolve;
  RCTPromiseRejectBlock _playReject;
  BOOL _hasListeners;
  NSInteger _defaultSteps;
}
- (void)finishPlayback:(AudioQueueRef)queue generation:(uint64_t)generation;
@end

struct CancelToken {
  std::atomic<uint64_t> *generation;
  uint64_t expected;
};
static bool shouldCancel(void *data) {
  auto *token = static_cast<CancelToken *>(data);
  return token->generation->load() != token->expected;
}
static void queueRunningChanged(void *data, AudioQueueRef queue, AudioQueuePropertyID property) {
  UInt32 running = 1, size = sizeof(running);
  if (AudioQueueGetProperty(queue, kAudioQueueProperty_IsRunning, &running, &size) == noErr && !running) {
    auto *state = static_cast<PlaybackState *>(data);
    LocalAIRuntimeMacOS *owner = state->owner;
    uint64_t generation = state->generation;
    dispatch_async(dispatch_get_main_queue(), ^{ [owner finishPlayback:queue generation:generation]; });
  }
}

@implementation LocalAIRuntimeMacOS
RCT_EXPORT_MODULE(LocalAIRuntime)
+ (BOOL)requiresMainQueueSetup { return YES; }
- (dispatch_queue_t)methodQueue { return dispatch_get_main_queue(); }
- (instancetype)init {
  if ((self = [super init])) {
    _worker = dispatch_queue_create("com.pocketpal.omnivoice", DISPATCH_QUEUE_SERIAL);
    _ready = false;
    _generation = 0;
    _defaultSteps = 10;
  }
  return self;
}
- (NSArray<NSString *> *)supportedEvents { return @[@"OmniVoiceOnProgress", @"OmniVoiceOnComplete"]; }
- (void)startObserving { _hasListeners = YES; }
- (void)stopObserving { _hasListeners = NO; }
- (void)progress:(double)value {
  if (_hasListeners) [self sendEventWithName:@"OmniVoiceOnProgress" body:@{@"progress": @(value)}];
}
- (void)disposeAudio {
  if (_audioQueue) {
    AudioQueueRef queue = _audioQueue;
    _audioQueue = nullptr;
    AudioQueueRemovePropertyListener(queue, kAudioQueueProperty_IsRunning, queueRunningChanged, _playback.get());
    AudioQueueStop(queue, true);
    AudioQueueDispose(queue, true); // Waits for callbacks and frees every buffer.
    _playback.reset();
  }
}
- (void)failPlayback:(NSString *)code message:(NSString *)message {
  [self disposeAudio];
  RCTPromiseRejectBlock reject = _playReject;
  _playReject = nil;
  _playResolve = nil;
  if (reject) reject(code, message, nil);
}
- (void)finishPlayback:(AudioQueueRef)queue generation:(uint64_t)generation {
  if (queue != _audioQueue || !_playResolve || generation != _generation.load()) return;
  [self disposeAudio];
  RCTPromiseResolveBlock resolve = _playResolve;
  _playResolve = nil;
  _playReject = nil;
  if (_hasListeners) [self sendEventWithName:@"OmniVoiceOnComplete" body:@{}];
  resolve(nil);
}
static void audioCallback(void *data, AudioQueueRef queue, AudioQueueBufferRef buffer) {
  auto *state = static_cast<PlaybackState *>(data);
  if (state->pending.fetch_sub(1) == 1) AudioQueueStop(queue, false);
}
- (void)playSamples:(const std::vector<int16_t>&)pcm sampleRate:(int)rate {
  if (rate <= 0 || pcm.empty() || pcm.size() > std::numeric_limits<UInt32>::max() / sizeof(int16_t)) {
    [self failPlayback:@"AUDIO_FAILED" message:@"Invalid audio size or sample rate"];
    return;
  }
  AudioStreamBasicDescription format = {};
  format.mSampleRate = rate;
  format.mFormatID = kAudioFormatLinearPCM;
  format.mFormatFlags = kLinearPCMFormatFlagIsSignedInteger | kLinearPCMFormatFlagIsPacked;
  format.mBytesPerPacket = format.mBytesPerFrame = sizeof(int16_t);
  format.mFramesPerPacket = format.mChannelsPerFrame = 1;
  format.mBitsPerChannel = 16;
  _playback = std::make_unique<PlaybackState>();
  _playback->owner = self;
  _playback->generation = _generation.load();
  OSStatus status = AudioQueueNewOutput(&format, audioCallback, _playback.get(), nullptr, nullptr, 0, &_audioQueue);
  if (status != noErr) { [self failPlayback:@"AUDIO_FAILED" message:@"Cannot create audio output"]; return; }
  status = AudioQueueAddPropertyListener(_audioQueue, kAudioQueueProperty_IsRunning, queueRunningChanged, _playback.get());
  if (status != noErr) { [self failPlayback:@"AUDIO_FAILED" message:@"Cannot observe audio output"]; return; }
  size_t offset = 0;
  int count = (int)std::min<size_t>(3, pcm.size());
  _playback->pending = count;
  for (int i = 0; i < count; ++i) {
    size_t samples = pocketpal::chunkSamples(pcm.size() - offset, count - i);
    UInt32 bytes = (UInt32)(samples * sizeof(int16_t));
    AudioQueueBufferRef buffer = nullptr;
    status = AudioQueueAllocateBuffer(_audioQueue, bytes, &buffer);
    if (status == noErr) {
      memcpy(buffer->mAudioData, pcm.data() + offset, bytes);
      buffer->mAudioDataByteSize = bytes;
      status = AudioQueueEnqueueBuffer(_audioQueue, buffer, 0, nullptr);
    }
    if (status != noErr) { [self failPlayback:@"AUDIO_FAILED" message:@"Cannot enqueue audio"]; return; }
    offset += samples;
  }
  if (AudioQueueStart(_audioQueue, nullptr) != noErr) [self failPlayback:@"AUDIO_FAILED" message:@"Cannot start audio output"];
}
RCT_EXPORT_METHOD(omniInit:(NSString *)modelPath tokenizerPath:(NSString *)codecPath nThreads:(NSInteger)threads steps:(NSInteger)steps resolver:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject) {
  if (!modelPath.length || !codecPath.length || threads < 0 || steps < 1 || steps > 100) {
    reject(@"INVALID_ARGUMENT", @"Choose model and codec files, non-negative threads, and 1–100 steps", nil); return;
  }
  uint64_t generation = ++_generation;
  _ready = false;
  _defaultSteps = steps;
  [self failPlayback:@"CANCELLED" message:@"Model changed"];
  dispatch_async(_worker, ^{
    if (self->_context) { ov_free(self->_context); self->_context = nullptr; }
    if (self->_generation != generation) { reject(@"CANCELLED", @"Initialization cancelled", nil); return; }
    ov_init_params params;
    ov_init_default_params(&params);
    params.model_path = modelPath.UTF8String;
    params.codec_path = codecPath.UTF8String;
    params.n_threads = (int)threads;
    self->_context = ov_init(&params);
    if (self->_generation != generation) {
      ov_free(self->_context); self->_context = nullptr;
      reject(@"CANCELLED", @"Initialization cancelled", nil);
    } else if (!self->_context) {
      reject(@"INIT_FAILED", [NSString stringWithUTF8String:ov_last_error()], nil);
    } else { self->_ready = true; resolve(nil); }
  });
}
RCT_EXPORT_METHOD(synthesizeStreamText:(NSString *)baseURL model:(NSString *)model text:(NSString *)text voice:(NSString *)voice steps:(NSInteger)steps resolver:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject) {
  NSDictionary *body = @{ @"model": model.length ? model : @"omni-odia", @"input": text, @"instructions": voice.length ? voice : @"", @"voice": voice.length ? voice : @"", @"response_format": @"wav", @"steps": @(steps) };
  [self playHTTPSpeech:baseURL payload:body token:@"" resolve:resolve reject:reject];
}
RCT_EXPORT_METHOD(synthesizeStreamRequest:(NSString *)baseURL payload:(NSDictionary *)body token:(NSString *)token resolver:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject) {
  [self playHTTPSpeech:baseURL payload:body token:token resolve:resolve reject:reject];
}
- (void)playHTTPSpeech:(NSString *)baseURL payload:(NSDictionary *)body token:(NSString *)token resolve:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject {
  NSURL *url = [NSURL URLWithString:[baseURL stringByAppendingString:@"/v1/audio/speech"]];
  if (![url.scheme isEqualToString:@"http"] || ![@[@"localhost", @"127.0.0.1"] containsObject:url.host ?: @""] || ![body[@"input"] length]) {
    reject(@"INVALID_ARGUMENT", @"Local TTS URL and text are required", nil); return;
  }
  NSData *json = [NSJSONSerialization dataWithJSONObject:body options:0 error:nil];
  NSMutableURLRequest *request = [NSMutableURLRequest requestWithURL:url]; request.HTTPMethod = @"POST"; request.HTTPBody = json; [request setValue:@"application/json" forHTTPHeaderField:@"Content-Type"];
  if (token.length) [request setValue:[@"Bearer " stringByAppendingString:token] forHTTPHeaderField:@"Authorization"];
  uint64_t generation = ++_generation; [self failPlayback:@"CANCELLED" message:@"Speech superseded"];
  NSURLSessionDataTask *task = [[NSURLSession sharedSession] dataTaskWithRequest:request completionHandler:^(NSData *data, NSURLResponse *response, NSError *error) {
    NSHTTPURLResponse *http = (NSHTTPURLResponse *)response;
    if (generation != self->_generation.load()) return;
    if (error || http.statusCode < 200 || http.statusCode >= 300) {
      NSString *serverMessage = data.length ? [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding] : nil;
      NSString *message = error.localizedDescription ?: (serverMessage.length ? [NSString stringWithFormat:@"TTS server returned HTTP %ld: %@", (long)http.statusCode, serverMessage] : [NSString stringWithFormat:@"TTS server returned HTTP %ld", (long)http.statusCode]);
      dispatch_async(dispatch_get_main_queue(), ^{ reject(@"TTS_FAILED", message, nil); });
      return;
    }
    if (data.length < 44 || memcmp(data.bytes, "RIFF", 4) || memcmp((const unsigned char *)data.bytes + 8, "WAVE", 4)) { dispatch_async(dispatch_get_main_queue(), ^{ reject(@"TTS_FAILED", [NSString stringWithFormat:@"TTS server returned HTTP %ld but no valid WAV audio (%lu bytes)", (long)http.statusCode, (unsigned long)data.length], nil); }); return; }
    const unsigned char *bytes = (const unsigned char *)data.bytes;
    uint32_t sampleRate = 0, dataSize = 0; size_t dataOffset = 0;
    for (size_t offset = 12; offset + 8 <= data.length;) {
      uint32_t chunkSize = 0; memcpy(&chunkSize, bytes + offset + 4, sizeof(chunkSize));
      if (!memcmp(bytes + offset, "fmt ", 4) && chunkSize >= 16 && offset + 8 + chunkSize <= data.length) memcpy(&sampleRate, bytes + offset + 12, sizeof(sampleRate));
      if (!memcmp(bytes + offset, "data", 4) && offset + 8 + chunkSize <= data.length) { dataOffset = offset + 8; dataSize = chunkSize; break; }
      offset += 8 + chunkSize + (chunkSize & 1);
    }
    if (!dataOffset || !sampleRate || !dataSize || dataSize > data.length - dataOffset || dataSize % 2) { dispatch_async(dispatch_get_main_queue(), ^{ reject(@"TTS_FAILED", @"TTS server returned a WAV file without valid PCM data", nil); }); return; }
    auto pcm = std::make_shared<std::vector<int16_t>>(dataSize / 2); memcpy(pcm->data(), bytes + dataOffset, dataSize);
    dispatch_async(dispatch_get_main_queue(), ^{ if (generation != self->_generation.load()) return; self->_playResolve = resolve; self->_playReject = reject; [self playSamples:*pcm sampleRate:(int)sampleRate]; });
  }];
  [task resume];
}
RCT_EXPORT_METHOD(omniReady:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject) { resolve(@(_ready.load())); }
RCT_EXPORT_METHOD(omniSynthesize:(NSString *)text language:(NSString *)language instruct:(NSString *)instruct steps:(NSInteger)steps resolver:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject) {
  if (!_ready) { reject(@"NOT_INITIALIZED", @"Load OmniVoice models first", nil); return; }
  if (_playResolve) { reject(@"BUSY", @"Speech is already running", nil); return; }
  if (![[text stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet] length] || steps < 0 || steps > 100) {
    reject(@"INVALID_ARGUMENT", @"Enter text and use 1–100 steps (0 uses the configured default)", nil); return;
  }
  _playResolve = resolve; _playReject = reject;
  uint64_t generation = ++_generation;
  NSInteger effectiveSteps = steps > 0 ? steps : _defaultSteps;
  [self progress:0];
  dispatch_async(_worker, ^{
    if (self->_generation != generation) return;
    CancelToken token{&self->_generation, generation};
    ov_tts_params params;
    ov_tts_default_params(&params);
    params.text = text.UTF8String;
    params.lang = language.length ? language.UTF8String : "auto";
    params.instruct = instruct.length ? instruct.UTF8String : nullptr;
    params.mg_num_step = (int)effectiveSteps;
    params.cancel = shouldCancel;
    params.cancel_user_data = &token;
    ov_audio audio = {};
    ov_status status = ov_synthesize(self->_context, &params, &audio);
    int rate = audio.sample_rate;
    NSString *error = status == OV_STATUS_OK ? @"No audio returned" : [NSString stringWithUTF8String:ov_last_error()];
    auto pcm = std::make_shared<std::vector<int16_t>>();
    try {
      if (status == OV_STATUS_OK && audio.n_samples > 0) *pcm = pocketpal::convertPCM(audio.samples, audio.n_samples);
    } catch (const std::exception& exception) { error = [NSString stringWithUTF8String:exception.what()]; }
    ov_audio_free(&audio);
    dispatch_async(dispatch_get_main_queue(), ^{
      if (self->_generation != generation) return;
      if (pcm->empty()) { [self failPlayback:@"SYNTH_FAILED" message:error]; return; }
      [self progress:1];
      [self playSamples:*pcm sampleRate:rate];
    });
  });
}
RCT_EXPORT_METHOD(omniCancel:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject) {
  ++_generation;
  [self failPlayback:@"CANCELLED" message:@"Speech cancelled"];
  resolve(nil);
}
RCT_EXPORT_METHOD(omniDestroy:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject) {
  ++_generation; _ready = false;
  [self failPlayback:@"CANCELLED" message:@"Speech unloaded"];
  dispatch_async(_worker, ^{ ov_free(self->_context); self->_context = nullptr; resolve(nil); });
}
- (void)invalidate {
  ++_generation; _ready = false;
  dispatch_async(dispatch_get_main_queue(), ^{ [self failPlayback:@"CANCELLED" message:@"Application closed"]; });
  dispatch_async(_worker, ^{ ov_free(self->_context); self->_context = nullptr; });
  [super invalidate];
}
@end
