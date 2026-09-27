#import <XCTest/XCTest.h>
#include "../../src/native-macos/AudioSamples.h"
@interface NativeAudioTests : XCTestCase
@end
@implementation NativeAudioTests
- (void)testAllSamplesArePreserved {
  for (size_t total = 1; total < 100; ++total) {
    size_t remaining = total;
    size_t buffers = std::min<size_t>(3, total);
    while (buffers) {
      size_t chunk = pocketpal::chunkSamples(remaining, buffers--);
      XCTAssertGreaterThan(chunk, (size_t)0);
      remaining -= chunk;
    }
    XCTAssertEqual(remaining, (size_t)0);
  }
}
- (void)testConversionClipsAndHandlesNonfiniteAudio {
  float samples[] = {-2, -1, 0, 1, 2, NAN, INFINITY};
  auto pcm = pocketpal::convertPCM(samples, 7);
  XCTAssertEqual(pcm[0], -32767);
  XCTAssertEqual(pcm[4], 32767);
  XCTAssertEqual(pcm[5], 0);
  XCTAssertEqual(pcm[6], 0);
}
@end

#import "../../src/native-macos/LocalAIRuntimeMacOS.h"
@interface LocalAIRuntimeMacOS (Testing)
- (void)playSamples:(const std::vector<int16_t>&)pcm sampleRate:(int)rate;
- (void)omniCancel:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject;
@end
@interface AudioLifecycleTests : XCTestCase
@end
@implementation AudioLifecycleTests
- (void)testPlaybackDrainsAndCompletesOnce {
  LocalAIRuntimeMacOS *runtime = [LocalAIRuntimeMacOS new];
  XCTestExpectation *done = [self expectationWithDescription:@"audio drained"];
  done.assertForOverFulfill = YES;
  [runtime setValue:[^(id value) { [done fulfill]; } copy] forKey:@"playResolve"];
  [runtime setValue:[^(NSString *code, NSString *message, NSError *error) { XCTFail(@"%@", message); [done fulfill]; } copy] forKey:@"playReject"];
  std::vector<int16_t> pcm(2401, 0);
  [runtime playSamples:pcm sampleRate:24000];
  [self waitForExpectations:@[done] timeout:5];
  XCTAssertNil([runtime valueForKey:@"playResolve"]);
}
- (void)testCancelIsIdempotentAndNeverCompletesPlayback {
  LocalAIRuntimeMacOS *runtime = [LocalAIRuntimeMacOS new];
  __block int cancelled = 0;
  [runtime setValue:[^(id value) { XCTFail(@"Cancelled playback completed"); } copy] forKey:@"playResolve"];
  [runtime setValue:[^(NSString *code, NSString *message, NSError *error) { XCTAssertEqualObjects(code, @"CANCELLED"); ++cancelled; } copy] forKey:@"playReject"];
  std::vector<int16_t> pcm(240000, 0);
  [runtime playSamples:pcm sampleRate:24000];
  [runtime omniCancel:^(id value) {} rejecter:nil];
  [runtime omniCancel:^(id value) {} rejecter:nil];
  XCTAssertEqual(cancelled, 1);
}
- (void)testInvalidRateRejectsWithoutStartingPlayback {
  LocalAIRuntimeMacOS *runtime = [LocalAIRuntimeMacOS new];
  __block int failures = 0;
  [runtime setValue:[^(id value) { XCTFail(@"Invalid audio completed"); } copy] forKey:@"playResolve"];
  [runtime setValue:[^(NSString *code, NSString *message, NSError *error) { XCTAssertEqualObjects(code, @"AUDIO_FAILED"); ++failures; } copy] forKey:@"playReject"];
  std::vector<int16_t> pcm(1, 0);
  [runtime playSamples:pcm sampleRate:0];
  XCTAssertEqual(failures, 1);
}
@end
