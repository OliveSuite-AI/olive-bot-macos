#import <Cocoa/Cocoa.h>
#import <AVFoundation/AVFoundation.h>
#import <AVFAudio/AVAudioApplication.h>
#import <UniformTypeIdentifiers/UniformTypeIdentifiers.h>
#import <React/React-Core-umbrella.h>
#import <Metal/Metal.h>
#import <CommonCrypto/CommonDigest.h>
#import <mach/mach.h>
#import <ifaddrs.h>
#include <errno.h>
#include <fcntl.h>
#include <stdint.h>
#include <sys/file.h>
#include <sys/socket.h>
#include <sys/stat.h>
#include <unistd.h>
#include <signal.h>
#include <limits.h>
#include <libproc.h>
#import <netinet/in.h>
#import <net/if.h>

// A cold Metal shader compilation can outlast normal model loading.
static const NSTimeInterval voiceServerStartupTimeout = 60;

static BOOL isWhisperModelMagic(NSData *magic) {
  if (magic.length != sizeof(uint32_t)) return NO;
  const unsigned char *bytes = (const unsigned char *)magic.bytes;
  // convert-h5-to-ggml.py writes 0x67676d6c as a little-endian integer.
  uint32_t value = ((uint32_t)bytes[0]) | ((uint32_t)bytes[1] << 8) | ((uint32_t)bytes[2] << 16) | ((uint32_t)bytes[3] << 24);
  return value == 0x67676d6c;
}

static BOOL isLoopbackPortAvailable(NSInteger port) {
  int descriptor = socket(AF_INET, SOCK_STREAM, 0);
  if (descriptor < 0) return NO;
  struct sockaddr_in address = {};
  address.sin_len = sizeof(address);
  address.sin_family = AF_INET;
  address.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
  address.sin_port = htons((uint16_t)port);
  int result = connect(descriptor, (struct sockaddr *)&address, sizeof(address));
  int savedError = errno;
  close(descriptor);
  return result < 0 && savedError == ECONNREFUSED;
}

static void appendMultipartField(NSMutableData *body, NSString *boundary, NSString *name, NSString *value) {
  NSString *part = [NSString stringWithFormat:@"--%@\r\nContent-Disposition: form-data; name=\"%@\"\r\n\r\n%@\r\n", boundary, name, value ?: @""];
  [body appendData:[part dataUsingEncoding:NSUTF8StringEncoding]];
}

static BOOL isLoopbackURL(NSURL *url) {
  NSString *host = url.host.lowercaseString;
  return [url.scheme.lowercaseString isEqualToString:@"http"] && ([host isEqualToString:@"127.0.0.1"] || [host isEqualToString:@"localhost"]);
}

static void appendBoundedLogData(NSData *data, NSMutableData *buffer, NSLock *lock) {
  if (!data.length || !buffer || !lock) return;
  [lock lock];
  [buffer appendData:data];
  const NSUInteger maximumLength = 64 * 1024;
  if (buffer.length > maximumLength) [buffer replaceBytesInRange:NSMakeRange(0, buffer.length - maximumLength) withBytes:NULL length:0];
  [lock unlock];
}

static NSString *sha256File(NSString *path) {
  NSFileHandle *file = [NSFileHandle fileHandleForReadingAtPath:path];
  if (!file) return nil;
  CC_SHA256_CTX context;
  CC_SHA256_Init(&context);
  while (true) {
    NSData *chunk = [file readDataOfLength:1024 * 1024];
    if (!chunk.length) break;
    CC_SHA256_Update(&context, chunk.bytes, (CC_LONG)chunk.length);
  }
  [file closeFile];
  unsigned char digest[CC_SHA256_DIGEST_LENGTH];
  CC_SHA256_Final(digest, &context);
  NSMutableString *result = [NSMutableString stringWithCapacity:CC_SHA256_DIGEST_LENGTH * 2];
  for (unsigned char byte : digest) [result appendFormat:@"%02x", byte];
  return result;
}

@interface DesktopPlatform : RCTEventEmitter <RCTBridgeModule, NSURLSessionDownloadDelegate, AVAudioPlayerDelegate>
@property NSString *root;
@property NSURLSession *session;
@property NSMutableDictionary<NSString *, NSMutableDictionary *> *downloads;
@property NSMutableDictionary<NSString *, NSURLSessionDownloadTask *> *tasks;
@property id activity;
@property BOOL listening;
@property NSTask *ttsProcess;
@property NSMutableDictionary<NSString *, NSTask *> *extraSpeechTasks;
@property NSMutableDictionary<NSString *, NSPipe *> *extraSpeechControl;
@property NSMutableDictionary<NSString *, RCTPromiseRejectBlock> *extraSpeechStarts;
@property NSTask *llmProcess;
@property NSTask *gatewayProcess;
@property NSTask *avatarProcess;
@property NSFileHandle *ttsLogReader;
@property NSMutableData *ttsLogData;
@property NSLock *ttsLogLock;
@property NSFileHandle *llmLogReader;
@property NSMutableData *llmLogData;
@property NSLock *llmLogLock;
@property NSUInteger llmStartGeneration;
@property RCTPromiseRejectBlock llmStartReject;
@property dispatch_queue_t llmLifecycleQueue;
@property NSTask *whisperProcess;
@property NSDictionary *whisperProcessIdentity;
@property int whisperStartLockFD;
@property AVAudioPlayer *ttsPlayer;
@property AVAudioRecorder *recorder;
@property NSURL *recordingURL;
@property NSString *pendingRecordingPath;
@property BOOL recordingPermissionPending;
@property NSUInteger recordingGeneration;
@property RCTPromiseRejectBlock recordingPermissionReject;
@property RCTPromiseResolveBlock speechResolve;
@property RCTPromiseRejectBlock speechReject;
@property NSURLSessionDataTask *speechTask;
@property NSTimer *speechTimer;
@property NSUInteger speechGeneration;
@property NSDictionary *speechSegment;
@end
@implementation DesktopPlatform
RCT_EXPORT_MODULE(DesktopPlatform)
+ (BOOL)requiresMainQueueSetup { return YES; }
- (dispatch_queue_t)methodQueue { return dispatch_get_main_queue(); }
- (instancetype)init {
  if ((self = [super init])) {
    NSURL *support = [NSFileManager.defaultManager URLsForDirectory:NSApplicationSupportDirectory inDomains:NSUserDomainMask].firstObject;
    _root = [[support URLByAppendingPathComponent:@"PocketPal"] path];
    for (NSString *folder in @[@"models", @"downloads"]) {
      [NSFileManager.defaultManager createDirectoryAtPath:[_root stringByAppendingPathComponent:folder] withIntermediateDirectories:YES attributes:nil error:nil];
    }
    NSData *saved = [NSData dataWithContentsOfFile:[_root stringByAppendingPathComponent:@"downloads.json"]];
    _downloads = saved ? [NSJSONSerialization JSONObjectWithData:saved options:NSJSONReadingMutableContainers error:nil] : nil;
    if (![_downloads isKindOfClass:NSMutableDictionary.class]) _downloads = [NSMutableDictionary new];
    for (NSMutableDictionary *item in _downloads.allValues) {
      if ([item[@"status"] isEqual:@"downloading"]) { item[@"status"] = @"paused"; item[@"error"] = @"Interrupted; resume to continue"; }
    }
    _tasks = [NSMutableDictionary new];
    _whisperStartLockFD = -1;
    _extraSpeechTasks = [NSMutableDictionary new];
    _extraSpeechControl = [NSMutableDictionary new];
    _extraSpeechStarts = [NSMutableDictionary new];
    _llmLifecycleQueue = dispatch_queue_create("com.olivevoice.pocketpal.llm-lifecycle", DISPATCH_QUEUE_SERIAL);
    NSURLSessionConfiguration *config = NSURLSessionConfiguration.defaultSessionConfiguration;
    config.timeoutIntervalForRequest = 60;
    _session = [NSURLSession sessionWithConfiguration:config delegate:self delegateQueue:NSOperationQueue.mainQueue];
  }
  return self;
}
- (NSDictionary *)constantsToExport { return @{@"dataPath": _root, @"modelsPath": [_root stringByAppendingPathComponent:@"models"]}; }
- (NSArray *)supportedEvents { return @[@"DownloadsChanged", @"ServerStatusChanged", @"SpeechStateChanged", @"SpeechProgress"]; }
- (void)startObserving { self.listening = YES; }
- (void)stopObserving { self.listening = NO; }
- (void)saveDownloads {
  NSData *data = [NSJSONSerialization dataWithJSONObject:self.downloads options:0 error:nil];
  [data writeToFile:[self.root stringByAppendingPathComponent:@"downloads.json"] atomically:YES];
  if (self.listening) [self sendEventWithName:@"DownloadsChanged" body:self.downloads.allValues];
}
- (NSString *)resumePath:(NSString *)key { return [[self.root stringByAppendingPathComponent:@"downloads"] stringByAppendingPathComponent:[key stringByAppendingString:@".resume"]]; }
- (NSString *)modelPath:(NSString *)name { return [[self.root stringByAppendingPathComponent:@"models"] stringByAppendingPathComponent:name.lastPathComponent]; }
- (BOOL)validModel:(NSURL *)url error:(NSError **)error {
  NSFileHandle *file = [NSFileHandle fileHandleForReadingFromURL:url error:error];
  if (!file) return NO;
  NSData *magic = [file readDataOfLength:4]; [file closeFile];
  if ([url.pathExtension.lowercaseString isEqual:@"gguf"] && ![magic isEqual:[@"GGUF" dataUsingEncoding:NSASCIIStringEncoding]]) {
    if (error) *error = [NSError errorWithDomain:@"PocketPal" code:1 userInfo:@{NSLocalizedDescriptionKey: @"This file is not a GGUF model"}];
    return NO;
  }
  if ([url.pathExtension.lowercaseString isEqual:@"bin"] && !isWhisperModelMagic(magic)) {
    if (error) *error = [NSError errorWithDomain:@"PocketPal" code:2 userInfo:@{NSLocalizedDescriptionKey: @"This file is not a whisper.cpp GGML model"}];
    return NO;
  }
  return magic.length > 0;
}
RCT_EXPORT_METHOD(listModels:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject) {
  NSMutableArray *models = [NSMutableArray new];
  NSString *directory = [self.root stringByAppendingPathComponent:@"models"];
  for (NSString *name in [NSFileManager.defaultManager contentsOfDirectoryAtPath:directory error:nil]) {
    if ([name hasPrefix:@"."] || [name hasSuffix:@".importing"]) continue;
    NSString *path = [directory stringByAppendingPathComponent:name];
    NSDictionary *attrs = [NSFileManager.defaultManager attributesOfItemAtPath:path error:nil];
    if ([attrs[NSFileType] isEqual:NSFileTypeRegular]) [models addObject:@{@"name": name, @"path": path, @"size": attrs[NSFileSize] ?: @0}];
  }
  resolve(models);
}
RCT_EXPORT_METHOD(importModel:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject) {
  NSOpenPanel *panel = NSOpenPanel.openPanel;
  panel.canChooseDirectories = NO; panel.allowsMultipleSelection = NO;
  panel.title = @"Import a GGUF model or OmniVoice codec";
  [panel beginWithCompletionHandler:^(NSModalResponse response) {
    if (response != NSModalResponseOK) { resolve(nil); return; }
    NSURL *source = panel.URL;
    NSString *name = [NSString stringWithFormat:@"%@-%@", NSUUID.UUID.UUIDString, source.lastPathComponent];
    NSString *target = [self modelPath:name];
    NSString *temporary = [target stringByAppendingString:@".importing"];
    dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0), ^{
      NSError *error = nil;
      BOOL access = [source startAccessingSecurityScopedResource];
      BOOL valid = [self validModel:source error:&error];
      if (valid) valid = [NSFileManager.defaultManager copyItemAtURL:source toURL:[NSURL fileURLWithPath:temporary] error:&error];
      if (valid) valid = [NSFileManager.defaultManager moveItemAtPath:temporary toPath:target error:&error];
      if (!valid) [NSFileManager.defaultManager removeItemAtPath:temporary error:nil];
      if (access) [source stopAccessingSecurityScopedResource];
      if (valid) resolve(target); else reject(@"IMPORT_FAILED", error.localizedDescription ?: @"Empty model file", error);
    });
  }];
}
RCT_EXPORT_METHOD(importWhisperModel:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject) {
  NSOpenPanel *panel = NSOpenPanel.openPanel;
  panel.canChooseDirectories = NO; panel.allowsMultipleSelection = NO;
  UTType *binType = [UTType typeWithFilenameExtension:@"bin"];
  if (binType) panel.allowedContentTypes = @[binType];
  panel.title = @"Import a whisper.cpp GGML model";
  [panel beginWithCompletionHandler:^(NSModalResponse response) {
    if (response != NSModalResponseOK) { resolve(nil); return; }
    NSURL *source = panel.URL;
    NSString *name = [NSString stringWithFormat:@"%@-%@", NSUUID.UUID.UUIDString, source.lastPathComponent];
    NSString *target = [self modelPath:name];
    NSString *temporary = [target stringByAppendingString:@".importing"];
    dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0), ^{
      NSError *error = nil;
      BOOL access = [source startAccessingSecurityScopedResource];
      BOOL valid = [source.pathExtension.lowercaseString isEqual:@"bin"] && [self validModel:source error:&error];
      if (!valid && !error) error = [NSError errorWithDomain:@"PocketPal" code:3 userInfo:@{NSLocalizedDescriptionKey: @"Choose a .bin whisper.cpp model"}];
      if (valid) valid = [NSFileManager.defaultManager copyItemAtURL:source toURL:[NSURL fileURLWithPath:temporary] error:&error];
      if (valid) valid = [NSFileManager.defaultManager moveItemAtPath:temporary toPath:target error:&error];
      if (!valid) [NSFileManager.defaultManager removeItemAtPath:temporary error:nil];
      if (access) [source stopAccessingSecurityScopedResource];
      if (valid) resolve(target); else reject(@"IMPORT_FAILED", error.localizedDescription ?: @"Invalid whisper.cpp model", error);
    });
  }];
}
RCT_EXPORT_METHOD(removeModel:(NSString *)name resolver:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject) {
  if (![name isKindOfClass:NSString.class] || !name.length || ![name isEqual:name.lastPathComponent] || [name isEqual:@"."] || [name isEqual:@".."] || [name containsString:@"/"] || [name containsString:@"\\"]) {
    reject(@"INVALID_ARGUMENT", @"Model name must be a regular file name in the PocketPal models directory", nil); return;
  }
  NSString *directory = [[self.root stringByAppendingPathComponent:@"models"] stringByStandardizingPath];
  NSString *path = [[directory stringByAppendingPathComponent:name] stringByStandardizingPath];
  if (![path.stringByDeletingLastPathComponent isEqualToString:directory] || [path isEqualToString:directory]) {
    reject(@"INVALID_ARGUMENT", @"Model path must remain inside the PocketPal models directory", nil); return;
  }
  struct stat fileStatus = {};
  if (lstat(path.fileSystemRepresentation, &fileStatus) != 0) { reject(@"MODEL_NOT_FOUND", @"The model file does not exist", nil); return; }
  if (!S_ISREG(fileStatus.st_mode)) { reject(@"INVALID_MODEL", @"The model target is not a regular file", nil); return; }
  NSDictionary *attributes = [NSFileManager.defaultManager attributesOfItemAtPath:path error:nil];
  if (!attributes) { reject(@"MODEL_NOT_FOUND", @"The model file does not exist", nil); return; }
  if (![attributes[NSFileType] isEqual:NSFileTypeRegular]) { reject(@"INVALID_MODEL", @"The model target is not a regular file", nil); return; }
  NSError *error = nil;
  if ([NSFileManager.defaultManager removeItemAtPath:path error:&error]) resolve(nil);
  else reject(@"FILE_ERROR", error.localizedDescription ?: @"Could not remove the model file", error);
}
RCT_EXPORT_METHOD(getDownloads:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject) { resolve(self.downloads.allValues); }
- (void)launchDownload:(NSString *)key {
  NSMutableDictionary *item = self.downloads[key];
  NSData *resume = [NSData dataWithContentsOfFile:[self resumePath:key]];
  NSURLSessionDownloadTask *task = resume.length ? [self.session downloadTaskWithResumeData:resume] : [self.session downloadTaskWithURL:[NSURL URLWithString:item[@"url"]]];
  task.taskDescription = key; self.tasks[key] = task;
  item[@"status"] = @"downloading"; item[@"error"] = @"";
  [task resume]; [self saveDownloads];
}
RCT_EXPORT_METHOD(startDownload:(NSString *)url name:(NSString *)name expectedSha256:(NSString *)expectedSha256 resolver:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject) {
  NSURL *source = [NSURL URLWithString:url];
  NSString *extension = name.pathExtension.lowercaseString;
  if (![source.scheme.lowercaseString isEqual:@"https"] || !source.host.length || !name.length || ![name isEqual:name.lastPathComponent] || [name hasPrefix:@"."] || !([extension isEqual:@"gguf"] || [extension isEqual:@"bin"])) {
    reject(@"INVALID_ARGUMENT", @"Use an HTTPS model URL and a .gguf or whisper.cpp .bin filename", nil); return;
  }
  if (expectedSha256.length && (expectedSha256.length != CC_SHA256_DIGEST_LENGTH * 2 || [expectedSha256 rangeOfString:@"^[0-9a-fA-F]+$" options:NSRegularExpressionSearch].length != expectedSha256.length)) {
    reject(@"INVALID_ARGUMENT", @"expectedSha256 must be a 64-character hexadecimal digest", nil); return;
  }
  NSString *key = NSUUID.UUID.UUIDString;
  self.downloads[key] = [@{@"id": key, @"url": url, @"name": [NSString stringWithFormat:@"%@-%@", key, name], @"format": [extension isEqual:@"bin"] ? @"ggml" : @"gguf", @"sha256": expectedSha256.lowercaseString ?: @"", @"status": @"downloading", @"received": @0, @"total": @0} mutableCopy];
  [self launchDownload:key]; resolve(key);
}
RCT_EXPORT_METHOD(downloadAction:(NSString *)key action:(NSString *)action resolver:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject) {
  NSMutableDictionary *item = self.downloads[key];
  if (!item) { reject(@"NOT_FOUND", @"Download not found", nil); return; }
  NSURLSessionDownloadTask *task = self.tasks[key];
  if ([action isEqual:@"pause"] && task) {
    item[@"status"] = @"paused";
    [self.tasks removeObjectForKey:key];
    [task cancelByProducingResumeData:^(NSData *data) {
      dispatch_async(dispatch_get_main_queue(), ^{
        if (data) [data writeToFile:[self resumePath:key] atomically:YES];
        [self saveDownloads]; resolve(nil);
      });
    }];
  } else if ([action isEqual:@"cancel"]) {
    item[@"status"] = @"cancelled"; [task cancel]; [self.tasks removeObjectForKey:key];
    [NSFileManager.defaultManager removeItemAtPath:[self resumePath:key] error:nil];
    [self saveDownloads]; resolve(nil);
  } else if (([action isEqual:@"resume"] || [action isEqual:@"retry"]) && !task && ![item[@"status"] isEqual:@"complete"]) {
    if ([action isEqual:@"retry"]) [NSFileManager.defaultManager removeItemAtPath:[self resumePath:key] error:nil];
    [self launchDownload:key]; resolve(nil);
  } else { reject(@"INVALID_STATE", @"This action is not available for this download", nil); }
}
- (NSString *)extraSpeechDirectory:(NSString *)engine {
  if (![engine isEqualToString:@"mithi"] && ![engine isEqualToString:@"tinyasr"]) return nil;
  return [[self.root stringByAppendingPathComponent:@"speech-engines"]
      stringByAppendingPathComponent:[engine stringByAppendingString:@"-v1"]];
}
- (BOOL)extraSpeechInstalled:(NSString *)engine {
  NSString *directory = [self extraSpeechDirectory:engine];
  return directory && [NSFileManager.defaultManager fileExistsAtPath:[directory stringByAppendingPathComponent:@"ready-v1"]] &&
      [NSFileManager.defaultManager isExecutableFileAtPath:[directory stringByAppendingPathComponent:@"python"]] &&
      [NSFileManager.defaultManager isReadableFileAtPath:[directory stringByAppendingPathComponent:@"server.py"]];
}
RCT_EXPORT_METHOD(checkSpeechEngines:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject) {
  resolve(@{@"mithi": @([self extraSpeechInstalled:@"mithi"]), @"tinyasr": @([self extraSpeechInstalled:@"tinyasr"])});
}
- (void)stopExtraSpeech:(NSString *)engine {
  NSTask *task = self.extraSpeechTasks[engine];
  if (!task) return;
  [self.extraSpeechTasks removeObjectForKey:engine];
  ((NSPipe *)task.standardOutput).fileHandleForReading.readabilityHandler = nil;
  [self.extraSpeechControl[engine].fileHandleForWriting closeFile];
  [self.extraSpeechControl removeObjectForKey:engine];
  RCTPromiseRejectBlock reject = self.extraSpeechStarts[engine];
  [self.extraSpeechStarts removeObjectForKey:engine];
  if (reject) reject(@"CANCELLED", @"Speech engine startup cancelled", nil);
  if (task.isRunning) [task terminate];
}
RCT_EXPORT_METHOD(stopSpeechEngine:(NSString *)engine resolver:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject) {
  [self stopExtraSpeech:engine];
  resolve(nil);
}
RCT_EXPORT_METHOD(startSpeechEngine:(NSString *)engine language:(NSString *)language resolver:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject) {
  if (![self extraSpeechInstalled:engine]) {
    reject(@"ENGINE_MISSING", @"Install the optional speech engine and check its installation in Local AI.", nil);
    return;
  }
  BOOL mithi = [engine isEqualToString:@"mithi"];
  if (!mithi && ![@[@"or", @"en", @"hi"] containsObject:language ?: @""]) {
    reject(@"INVALID_LANGUAGE", @"Select Odia, English, or Hindi for TinyASR.", nil);
    return;
  }
  [self stopExtraSpeech:engine];
  if (mithi) [self stopTTSProcess]; else [self stopWhisperProcess];
  NSString *directory = [self extraSpeechDirectory:engine];
  NSString *token = NSUUID.UUID.UUIDString;
  NSPipe *control = [NSPipe pipe];
  fcntl(control.fileHandleForWriting.fileDescriptor, F_SETFD, FD_CLOEXEC);
  NSPipe *output = [NSPipe pipe];
  NSTask *task = [NSTask new];
  task.executableURL = [NSURL fileURLWithPath:[directory stringByAppendingPathComponent:@"python"]];
  task.arguments = @[@"-I", [directory stringByAppendingPathComponent:@"server.py"], engine,
                     @"--language", mithi ? @"or" : language, @"--parent-stdin"];
  NSMutableDictionary *environment = [NSProcessInfo.processInfo.environment mutableCopy];
  environment[@"OLIVE_SPEECH_TOKEN"] = token;
  task.environment = environment;
  task.standardInput = control;
  task.standardOutput = output;
  task.standardError = [NSFileHandle fileHandleWithNullDevice];
  self.extraSpeechTasks[engine] = task;
  self.extraSpeechControl[engine] = control;
  self.extraSpeechStarts[engine] = [reject copy];
  __weak DesktopPlatform *weakSelf = self;
  task.terminationHandler = ^(NSTask *finished) {
    dispatch_async(dispatch_get_main_queue(), ^{
      DesktopPlatform *owner = weakSelf;
      if (owner.extraSpeechTasks[engine] != finished) return;
      RCTPromiseRejectBlock failed = owner.extraSpeechStarts[engine];
      [owner.extraSpeechStarts removeObjectForKey:engine];
      [owner stopExtraSpeech:engine];
      if (failed) failed(@"SERVER_STOPPED", @"Speech engine stopped before startup completed. Run its setup check.", nil);
      if (owner.listening) [owner sendEventWithName:@"ServerStatusChanged" body:@{ (mithi ? @"tts" : @"whisper"): @NO }];
    });
  };
  NSMutableData *ready = [NSMutableData data];
  output.fileHandleForReading.readabilityHandler = ^(NSFileHandle *handle) {
    NSData *data = handle.availableData;
    if (!data.length) { handle.readabilityHandler = nil; return; }
    [ready appendData:data];
    const char *newline = (const char *)memchr(ready.bytes, '\n', ready.length);
    if (!newline && ready.length <= 8192) return;
    handle.readabilityHandler = nil;
    if (!newline || ready.length > 8192) return;
    NSData *line = [ready subdataWithRange:NSMakeRange(0, newline - (const char *)ready.bytes)];
    id payload = [NSJSONSerialization JSONObjectWithData:line options:0 error:nil];
    if (![payload isKindOfClass:NSDictionary.class] || ![payload[@"engine"] isEqual:engine] ||
        ![payload[@"protocol"] isEqual:@1] || ![payload[@"status"] isEqual:@"ok"]) return;
    NSInteger port = [payload[@"port"] isKindOfClass:NSNumber.class] ? [payload[@"port"] integerValue] : 0;
    if (port < 1 || port > 65535) return;
    dispatch_async(dispatch_get_main_queue(), ^{
      DesktopPlatform *owner = weakSelf;
      if (owner.extraSpeechTasks[engine] != task || !owner.extraSpeechStarts[engine]) return;
      [owner.extraSpeechStarts removeObjectForKey:engine];
      resolve(@{@"host": @"127.0.0.1", @"port": @(port), @"token": token});
    });
  };
  NSError *launchError;
  if (![task launchAndReturnError:&launchError]) {
    [self.extraSpeechStarts removeObjectForKey:engine];
    [self stopExtraSpeech:engine];
    reject(@"SERVER_START_FAILED", launchError.localizedDescription, launchError);
    return;
  }
  dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(voiceServerStartupTimeout * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{
    DesktopPlatform *owner = weakSelf;
    if (owner.extraSpeechTasks[engine] != task || !owner.extraSpeechStarts[engine]) return;
    [owner.extraSpeechStarts removeObjectForKey:engine];
    [owner stopExtraSpeech:engine];
    reject(@"SERVER_UNHEALTHY", @"Speech engine startup timed out.", nil);
  });
}
RCT_EXPORT_METHOD(startTTS:(NSString *)modelPath codecPath:(NSString *)codecPath host:(NSString *)host port:(nonnull NSNumber *)port resolver:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject) {
  if (!modelPath.length || !codecPath.length) { reject(@"INVALID_ARGUMENT", @"TTS model and codec are required", nil); return; }
  NSString *bindHost = host.length ? host : @"127.0.0.1";
  if (![bindHost isEqualToString:@"127.0.0.1"]) { reject(@"UNSUPPORTED_NETWORK", @"The TTS sidecar is loopback-only until an authenticated audio gateway is enabled", nil); return; }
  [self stopTTSProcess];
  NSString *server = [[[NSBundle mainBundle] executableURL] URLByDeletingLastPathComponent].path;
  server = [server stringByAppendingPathComponent:@"omnivoice-tts-server"];
  if (![NSFileManager.defaultManager isExecutableFileAtPath:server]) { reject(@"SERVER_MISSING", @"The bundled OmniVoice TTS server is missing", nil); return; }
  NSTask *task = [NSTask new]; task.executableURL = [NSURL fileURLWithPath:server];
  task.arguments = @[@"--model", modelPath, @"--codec", codecPath, @"--host", bindHost, @"--port", port.stringValue];
  NSPipe *pipe = [NSPipe pipe];
  NSFileHandle *logReader = pipe.fileHandleForReading;
  NSMutableData *logData = [NSMutableData data];
  NSLock *logLock = [NSLock new];
  self.ttsLogReader = logReader; self.ttsLogData = logData; self.ttsLogLock = logLock;
  logReader.readabilityHandler = ^(NSFileHandle *handle) {
    @autoreleasepool {
      NSData *data = [handle availableData];
      if (!data.length) { handle.readabilityHandler = nil; return; }
      appendBoundedLogData(data, logData, logLock);
    }
  };
  task.standardError = pipe; self.ttsProcess = task;
  __weak DesktopPlatform *weakSelf = self;
  task.terminationHandler = ^(NSTask *terminatedTask) {
    dispatch_async(dispatch_get_main_queue(), ^{
      DesktopPlatform *strongSelf = weakSelf;
      if (!strongSelf || strongSelf.ttsProcess != terminatedTask) return;
      strongSelf.ttsProcess = nil;
      if (strongSelf.listening) [strongSelf sendEventWithName:@"ServerStatusChanged" body:@{ @"tts": @NO }];
    });
  };
  @try { [task launch]; } @catch (NSException *e) { self.ttsProcess = nil; logReader.readabilityHandler = nil; [logReader closeFile]; self.ttsLogReader = nil; self.ttsLogData = nil; self.ttsLogLock = nil; reject(@"SERVER_START_FAILED", e.reason, nil); return; }
  dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0), ^{
    NSString *probeHost = @"127.0.0.1";
    NSURL *url = [NSURL URLWithString:[NSString stringWithFormat:@"http://%@:%@/health", probeHost, port.stringValue]];
    NSDate *deadline = [NSDate dateWithTimeIntervalSinceNow:voiceServerStartupTimeout]; BOOL healthy = NO;
    while ([deadline timeIntervalSinceNow] > 0 && self.ttsProcess == task && task.isRunning) {
      NSURLRequest *request = [NSURLRequest requestWithURL:url cachePolicy:NSURLRequestReloadIgnoringLocalCacheData timeoutInterval:.75];
      NSHTTPURLResponse *response = nil;
      NSData *data = [NSURLConnection sendSynchronousRequest:request returningResponse:&response error:nil];
      NSString *health = data.length ? [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding] : nil;
      if (response.statusCode >= 200 && response.statusCode < 300 && [health containsString:@"voice_aliases"] && [health containsString:@"olive-laxmi-v1"]) { healthy = YES; break; }
      [NSThread sleepForTimeInterval:.25];
    }
    dispatch_async(dispatch_get_main_queue(), ^{
      if (self.ttsProcess != task) { reject(@"SERVER_START_CANCELLED", @"TTS server startup was cancelled", nil); return; }
      if (healthy) resolve(@{ @"host": probeHost, @"port": port });
      else { [self stopTTSProcess]; reject(@"SERVER_UNHEALTHY", @"OmniVoice TTS server did not become healthy", nil); }
    });
  });
}
RCT_EXPORT_METHOD(stopTTS:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject) { [self stopTTSProcess]; resolve(nil); }
- (NSString *)bundledExecutable:(NSString *)name {
  NSString *directory = [[[NSBundle mainBundle] executableURL] URLByDeletingLastPathComponent].path;
  return [directory stringByAppendingPathComponent:name];
}
- (NSString *)whisperProcessRecordPath {
  return [self.root stringByAppendingPathComponent:@"whisper-server.json"];
}
- (BOOL)clearWhisperProcessRecord {
  return [NSFileManager.defaultManager removeItemAtPath:[self whisperProcessRecordPath] error:nil];
}
- (NSString *)whisperStartLockPath {
  return [self.root stringByAppendingPathComponent:@"whisper-server.lock"];
}
- (int)acquireWhisperStartLock {
  int lockFD = open(self.whisperStartLockPath.fileSystemRepresentation, O_CREAT | O_RDWR, 0600);
  if (lockFD < 0 || flock(lockFD, LOCK_EX | LOCK_NB) != 0) {
    if (lockFD >= 0) close(lockFD);
    return -1;
  }
  self.whisperStartLockFD = lockFD;
  return lockFD;
}
- (void)releaseWhisperStartLock:(int)lockFD {
  if (lockFD < 0) return;
  flock(lockFD, LOCK_UN);
  close(lockFD);
  if (self.whisperStartLockFD == lockFD) self.whisperStartLockFD = -1;
}
- (BOOL)processIdentityForPID:(pid_t)pid path:(NSString **)path startToken:(uint64_t *)startToken {
  if (pid <= 0 || !path || !startToken) return NO;
  struct proc_bsdinfo info = {};
  int result = proc_pidinfo(pid, PROC_PIDTBSDINFO, 0, &info, sizeof(info));
  if (result != sizeof(info) || info.pbi_start_tvsec == 0 && info.pbi_start_tvusec == 0) return NO;
  char executablePath[PROC_PIDPATHINFO_MAXSIZE] = {};
  if (proc_pidpath(pid, executablePath, sizeof(executablePath)) <= 0) return NO;
  NSString *resolvedPath = [NSString stringWithUTF8String:executablePath];
  if (!resolvedPath.length) return NO;
  *path = resolvedPath;
  *startToken = ((uint64_t)info.pbi_start_tvsec * 1000000ULL) + (uint64_t)info.pbi_start_tvusec;
  return *startToken != 0;
}
- (NSDictionary *)whisperProcessRecord {
  NSData *data = [NSData dataWithContentsOfFile:[self whisperProcessRecordPath]];
  id decoded = data ? [NSJSONSerialization JSONObjectWithData:data options:0 error:nil] : nil;
  return [decoded isKindOfClass:NSDictionary.class] ? decoded : nil;
}
- (BOOL)record:(NSDictionary *)record matchesWhisperIdentity:(NSDictionary *)identity {
  if (!record || !identity) return NO;
  return [record isEqualToDictionary:identity];
}
- (void)clearWhisperProcessRecordIfMatchingIdentity:(NSDictionary *)identity {
  int temporaryLockFD = -1;
  if (self.whisperStartLockFD < 0) {
    temporaryLockFD = [self acquireWhisperStartLock];
    if (temporaryLockFD < 0) return;
  }
  NSDictionary *record = [self whisperProcessRecord];
  if ([self record:record matchesWhisperIdentity:identity]) {
    if ([self clearWhisperProcessRecord]) self.whisperProcessIdentity = nil;
  }
  if (temporaryLockFD >= 0) [self releaseWhisperStartLock:temporaryLockFD];
}
- (BOOL)recordWhisperProcess:(NSTask *)task port:(NSInteger)portNumber {
  NSString *childPath = nil;
  uint64_t childStartToken = 0;
  NSString *ownerPath = nil;
  uint64_t ownerStartToken = 0;
  pid_t ownerPID = getpid();
  if (![self processIdentityForPID:task.processIdentifier path:&childPath startToken:&childStartToken] ||
      ![self processIdentityForPID:ownerPID path:&ownerPath startToken:&ownerStartToken]) return NO;
  NSDictionary *record = @{
    @"ownerPid": @(ownerPID), @"ownerPath": ownerPath, @"ownerStartToken": @(ownerStartToken),
    @"pid": @(task.processIdentifier), @"path": childPath, @"startToken": @(childStartToken), @"port": @(portNumber)
  };
  NSData *data = [NSJSONSerialization dataWithJSONObject:record options:0 error:nil];
  if (!data || ![data writeToFile:[self whisperProcessRecordPath] atomically:YES]) return NO;
  self.whisperProcessIdentity = record;
  return YES;
}
- (BOOL)recoverOrphanedWhisperProcessForPort:(NSInteger)portNumber server:(NSString *)server {
  NSDictionary *record = [self whisperProcessRecord];
  NSNumber *ownerPIDNumber = record[@"ownerPid"];
  NSNumber *ownerStartNumber = record[@"ownerStartToken"];
  NSNumber *pidNumber = record[@"pid"];
  NSNumber *startNumber = record[@"startToken"];
  NSNumber *recordedPort = record[@"port"];
  NSString *recordedOwnerPath = record[@"ownerPath"];
  NSString *recordedChildPath = record[@"path"];
  if (![ownerPIDNumber isKindOfClass:NSNumber.class] || ![ownerStartNumber isKindOfClass:NSNumber.class] ||
      ![pidNumber isKindOfClass:NSNumber.class] || ![startNumber isKindOfClass:NSNumber.class] ||
      ![recordedPort isKindOfClass:NSNumber.class] || recordedPort.integerValue != portNumber ||
      ![recordedOwnerPath isKindOfClass:NSString.class] || ![recordedChildPath isKindOfClass:NSString.class] ||
      strcmp(ownerPIDNumber.objCType, @encode(BOOL)) == 0 || strcmp(ownerStartNumber.objCType, @encode(BOOL)) == 0 ||
      strcmp(pidNumber.objCType, @encode(BOOL)) == 0 || strcmp(startNumber.objCType, @encode(BOOL)) == 0 ||
      strcmp(recordedPort.objCType, @encode(BOOL)) == 0 || ownerPIDNumber.doubleValue != ownerPIDNumber.longLongValue ||
      ownerStartNumber.doubleValue != ownerStartNumber.unsignedLongLongValue || pidNumber.doubleValue != pidNumber.longLongValue ||
      startNumber.doubleValue != startNumber.unsignedLongLongValue || recordedPort.doubleValue != recordedPort.longLongValue ||
      ownerPIDNumber.longLongValue <= 0 || pidNumber.longLongValue <= 0 ||
      ownerStartNumber.unsignedLongLongValue == 0 || startNumber.unsignedLongValue == 0) return NO;
  pid_t ownerPID = (pid_t)ownerPIDNumber.longLongValue;
  pid_t childPID = (pid_t)pidNumber.longLongValue;
  if ((long long)ownerPID != ownerPIDNumber.longLongValue || (long long)childPID != pidNumber.longLongValue) return NO;
  NSString *runningOwnerPath = nil;
  uint64_t runningOwnerStart = 0;
  BOOL ownerIdentityAvailable = [self processIdentityForPID:ownerPID path:&runningOwnerPath startToken:&runningOwnerStart];
  int ownerSignalResult = kill(ownerPID, 0);
  BOOL ownerAlive = ownerSignalResult == 0 || errno == EPERM;
  if (ownerAlive && (!ownerIdentityAvailable || [runningOwnerPath isEqualToString:recordedOwnerPath] && runningOwnerStart == ownerStartNumber.unsignedLongLongValue)) return NO;
  if (ownerAlive && !ownerIdentityAvailable) return NO;
  NSString *runningChildPath = nil;
  uint64_t runningChildStart = 0;
  if (![self processIdentityForPID:childPID path:&runningChildPath startToken:&runningChildStart] ||
      ![runningChildPath isEqualToString:server] || ![runningChildPath isEqualToString:recordedChildPath] ||
      runningChildStart != startNumber.unsignedLongLongValue || kill(childPID, SIGTERM) != 0) return NO;
  NSDate *deadline = [NSDate dateWithTimeIntervalSinceNow:2.0];
  while ([deadline timeIntervalSinceNow] > 0 && !isLoopbackPortAvailable(portNumber)) [NSThread sleepForTimeInterval:.05];
  return isLoopbackPortAvailable(portNumber);
}
- (void)stopWhisperProcess {
  NSTask *task = self.whisperProcess;
  if (!task) return;
  self.whisperProcess = nil;
  task.terminationHandler = nil;
  NSDictionary *identity = self.whisperProcessIdentity;
  if (task.isRunning) {
    [task terminate];
    [task waitUntilExit];
  }
  [self clearWhisperProcessRecordIfMatchingIdentity:identity];
}
RCT_EXPORT_METHOD(startWhisper:(NSString *)modelPath host:(NSString *)host port:(nonnull NSNumber *)port resolver:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject) {
  (void)host;
  NSInteger portNumber = port.integerValue;
  NSString *modelsDirectory = [[self.root stringByAppendingPathComponent:@"models"] stringByStandardizingPath];
  NSString *standardModelPath = modelPath.stringByStandardizingPath;
  NSString *modelsPrefix = [modelsDirectory stringByAppendingString:@"/"];
  NSDictionary *attributes = [NSFileManager.defaultManager attributesOfItemAtPath:standardModelPath error:nil];
  if (!modelPath.length || portNumber < 1 || portNumber > 65535 || ![standardModelPath hasPrefix:modelsPrefix] || ![attributes[NSFileType] isEqual:NSFileTypeRegular]) {
    reject(@"INVALID_ARGUMENT", @"Select a converted whisper.cpp .bin model from the local model directory", nil); return;
  }
  NSFileHandle *file = [NSFileHandle fileHandleForReadingAtPath:standardModelPath];
  NSData *magic = [file readDataOfLength:4]; [file closeFile];
  if (!isWhisperModelMagic(magic)) {
    reject(@"INVALID_MODEL", @"The selected file is not a whisper.cpp GGML model", nil); return;
  }
  NSString *server = [self bundledExecutable:@"whisper-server"];
  if (![NSFileManager.defaultManager isExecutableFileAtPath:server]) {
    reject(@"SERVER_MISSING", @"The bundled whisper-server is missing. Run the arm64 Metal Whisper build first.", nil); return;
  }
  if (self.whisperStartLockFD >= 0) {
    reject(@"SERVER_START_FAILED", @"Whisper-server startup is already in progress", nil); return;
  }
  int lockFD = [self acquireWhisperStartLock];
  if (lockFD < 0) {
    reject(@"SERVER_START_FAILED", @"Could not lock whisper-server startup", nil); return;
  }
  BOOL ownsRunningProcess = self.whisperProcess && self.whisperProcess.isRunning;
  if (!ownsRunningProcess && !isLoopbackPortAvailable(portNumber)) {
    if (![self recoverOrphanedWhisperProcessForPort:portNumber server:server]) {
      [self releaseWhisperStartLock:lockFD];
      reject(@"PORT_IN_USE", @"Whisper port 8092 is already in use on this Mac", nil); return;
    }
  }
  [self stopWhisperProcess];
  NSTask *task = [NSTask new];
  task.executableURL = [NSURL fileURLWithPath:server];
  task.arguments = @[@"-m", standardModelPath, @"--host", @"127.0.0.1", @"--port", port.stringValue, @"-l", @"auto", @"-nt"];
  task.standardOutput = [NSFileHandle fileHandleWithNullDevice];
  task.standardError = [NSFileHandle fileHandleWithNullDevice];
  __weak DesktopPlatform *weakSelf = self;
  task.terminationHandler = ^(NSTask *finishedTask) {
    dispatch_async(dispatch_get_main_queue(), ^{
      DesktopPlatform *strongSelf = weakSelf;
      if (!strongSelf || strongSelf.whisperProcess != finishedTask) return;
      strongSelf.whisperProcess = nil;
      [strongSelf clearWhisperProcessRecordIfMatchingIdentity:strongSelf.whisperProcessIdentity];
      if (strongSelf.listening) [strongSelf sendEventWithName:@"ServerStatusChanged" body:@{@"whisper": @NO}];
    });
  };
  self.whisperProcess = task;
  @try { [task launch]; } @catch (NSException *exception) {
    self.whisperProcess = nil;
    [self releaseWhisperStartLock:lockFD];
    reject(@"SERVER_START_FAILED", exception.reason ?: @"Could not start whisper-server", nil);
    return;
  }
  if (![self recordWhisperProcess:task port:portNumber]) {
    [self stopWhisperProcess];
    [self releaseWhisperStartLock:lockFD];
    reject(@"SERVER_START_FAILED", @"Could not securely record whisper-server ownership", nil);
    return;
  }
  dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0), ^{
    NSURL *healthURL = [NSURL URLWithString:[NSString stringWithFormat:@"http://127.0.0.1:%ld/health", (long)portNumber]];
    NSDate *deadline = [NSDate dateWithTimeIntervalSinceNow:voiceServerStartupTimeout];
    BOOL healthy = NO;
    while ([deadline timeIntervalSinceNow] > 0 && self.whisperProcess == task && task.isRunning) {
      NSURLRequest *request = [NSURLRequest requestWithURL:healthURL cachePolicy:NSURLRequestReloadIgnoringLocalCacheData timeoutInterval:.5];
      NSHTTPURLResponse *response = nil;
      [NSURLConnection sendSynchronousRequest:request returningResponse:&response error:nil];
      NSInteger status = response.statusCode;
      if (status >= 200 && status < 300) { healthy = YES; break; }
      [NSThread sleepForTimeInterval:.25];
    }
    dispatch_async(dispatch_get_main_queue(), ^{
      if (healthy && self.whisperProcess == task && task.isRunning) {
        [self releaseWhisperStartLock:lockFD];
        resolve(@{@"host": @"127.0.0.1", @"port": port});
      } else if (self.whisperProcess == task) {
        [self stopWhisperProcess];
        [self releaseWhisperStartLock:lockFD];
        reject(@"SERVER_UNHEALTHY", @"whisper-server did not become healthy", nil);
      } else {
        [self releaseWhisperStartLock:lockFD];
        reject(@"SERVER_STOPPED", @"whisper-server stopped before it became healthy", nil);
      }
    });
  });
}
RCT_EXPORT_METHOD(stopWhisper:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject) {
  [self stopWhisperProcess];
  resolve(nil);
}
- (void)configureRecorderWithResolve:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject {
  NSString *filename = [NSString stringWithFormat:@"pocketpal-whisper-%@.wav", NSUUID.UUID.UUIDString];
  NSURL *url = [NSURL fileURLWithPath:[NSTemporaryDirectory() stringByAppendingPathComponent:filename]];
  NSDictionary *settings = @{
    AVFormatIDKey: @(kAudioFormatLinearPCM),
    AVSampleRateKey: @16000.0,
    AVNumberOfChannelsKey: @1,
    AVLinearPCMBitDepthKey: @16,
    AVLinearPCMIsFloatKey: @NO,
    AVLinearPCMIsBigEndianKey: @NO,
    AVLinearPCMIsNonInterleaved: @NO,
  };
  NSError *error = nil;
  AVAudioRecorder *recorder = [[AVAudioRecorder alloc] initWithURL:url settings:settings error:&error];
  if (!recorder || ![recorder prepareToRecord] || ![recorder record]) {
    [NSFileManager.defaultManager removeItemAtURL:url error:nil];
    reject(@"RECORDING_FAILED", error.localizedDescription ?: @"Could not start microphone recording", error);
    return;
  }
  self.recorder = recorder;
  self.recordingURL = url;
  self.pendingRecordingPath = nil;
  resolve(nil);
}
RCT_EXPORT_METHOD(startRecording:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject) {
  if (self.recorder.isRecording || self.recordingPermissionPending || self.pendingRecordingPath.length) {
    reject(@"ALREADY_RECORDING", @"A microphone recording is already in progress", nil); return;
  }
  if (@available(macOS 14.0, *)) {
    self.recordingPermissionPending = YES;
    NSUInteger generation = ++self.recordingGeneration;
    self.recordingPermissionReject = reject;
    [AVAudioApplication requestRecordPermissionWithCompletionHandler:^(BOOL granted) {
      dispatch_async(dispatch_get_main_queue(), ^{
        if (!self.recordingPermissionPending || generation != self.recordingGeneration) return;
        self.recordingPermissionPending = NO;
        self.recordingPermissionReject = nil;
        if (!granted) reject(@"MICROPHONE_DENIED", @"Microphone permission was denied. Enable it in System Settings > Privacy & Security > Microphone.", nil);
        else [self configureRecorderWithResolve:resolve rejecter:reject];
      });
    }];
  } else {
    reject(@"MICROPHONE_UNAVAILABLE", @"This macOS version does not support microphone recording.", nil);
  }
}
RCT_EXPORT_METHOD(stopRecording:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject) {
  if (!self.recorder || !self.recordingURL) { reject(@"NOT_RECORDING", @"No microphone recording is in progress", nil); return; }
  AVAudioRecorder *recorder = self.recorder;
  NSURL *url = self.recordingURL;
  [recorder stop];
  self.recorder = nil;
  self.recordingURL = nil;
  NSDictionary *attributes = [NSFileManager.defaultManager attributesOfItemAtPath:url.path error:nil];
  unsigned long long fileSize = [attributes[NSFileSize] unsignedLongLongValue];
  if (fileSize <= 44) {
    [NSFileManager.defaultManager removeItemAtURL:url error:nil];
    reject(@"RECORDING_EMPTY", @"The microphone recording was empty", nil);
    return;
  }
  self.pendingRecordingPath = url.path.stringByStandardizingPath;
  resolve(@{@"path": url.path, @"format": @"wav", @"sampleRate": @16000, @"channels": @1});
}
RCT_EXPORT_METHOD(cancelRecording:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject) {
  if (self.recordingPermissionPending) {
    self.recordingPermissionPending = NO;
    self.recordingGeneration += 1;
    RCTPromiseRejectBlock pendingReject = self.recordingPermissionReject;
    self.recordingPermissionReject = nil;
    if (pendingReject) pendingReject(@"RECORDING_CANCELLED", @"Microphone recording was cancelled", nil);
  }
  NSURL *url = self.recordingURL;
  NSString *pendingPath = self.pendingRecordingPath;
  [self.recorder stop];
  self.recorder = nil;
  self.recordingURL = nil;
  self.pendingRecordingPath = nil;
  NSString *path = url.path ?: pendingPath;
  if (path.length) [NSFileManager.defaultManager removeItemAtPath:path error:nil];
  resolve(nil);
}
RCT_EXPORT_METHOD(transcribeRecording:(NSString *)path baseURL:(NSString *)baseURL language:(NSString *)language resolver:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject) {
  [self transcribeLocalRecording:path baseURL:baseURL language:language tiny:NO token:@"" resolve:resolve reject:reject];
}
RCT_EXPORT_METHOD(transcribeTinyASR:(NSString *)path baseURL:(NSString *)baseURL language:(NSString *)language token:(NSString *)token resolver:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject) {
  [self transcribeLocalRecording:path baseURL:baseURL language:language tiny:YES token:token resolve:resolve reject:reject];
}
- (void)transcribeLocalRecording:(NSString *)path baseURL:(NSString *)baseURL language:(NSString *)language tiny:(BOOL)tiny token:(NSString *)token resolve:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject {
  NSString *temporaryDirectory = [NSTemporaryDirectory() stringByStandardizingPath];
  NSString *standardPath = path.stringByStandardizingPath;
  NSString *temporaryPrefix = [temporaryDirectory stringByAppendingString:@"/"];
  if (!path.length || !self.pendingRecordingPath.length || ![standardPath isEqual:self.pendingRecordingPath] || ![standardPath hasPrefix:temporaryPrefix]) {
    reject(@"INVALID_ARGUMENT", @"Recording path is not the pending local recording", nil); return;
  }
  NSString *ownedPath = standardPath;
  self.pendingRecordingPath = nil;
  struct stat fileInfo = {};
  if (lstat(ownedPath.fileSystemRepresentation, &fileInfo) != 0 || (fileInfo.st_mode & S_IFMT) != S_IFREG) {
    [NSFileManager.defaultManager removeItemAtPath:ownedPath error:nil];
    reject(@"RECORDING_FAILED", @"The pending microphone recording is not a regular file", nil);
    return;
  }
  NSString *trimmedBaseURL = [baseURL stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]];
  while ([trimmedBaseURL hasSuffix:@"/"]) trimmedBaseURL = [trimmedBaseURL substringToIndex:trimmedBaseURL.length - 1];
  NSURL *url = [NSURL URLWithString:[trimmedBaseURL stringByAppendingString:@"/inference"]];
  if (!isLoopbackURL(url)) {
    [NSFileManager.defaultManager removeItemAtPath:ownedPath error:nil];
    reject(@"INVALID_ARGUMENT", @"Transcription must use the local server", nil);
    return;
  }
  NSError *readError = nil;
  NSData *audio = [NSData dataWithContentsOfFile:ownedPath options:NSDataReadingMappedIfSafe error:&readError];
  if (!audio.length) { [NSFileManager.defaultManager removeItemAtPath:ownedPath error:nil]; reject(@"RECORDING_FAILED", readError.localizedDescription ?: @"Could not read microphone recording", readError); return; }
  NSString *boundary = [NSString stringWithFormat:@"PocketPalBoundary%@", NSUUID.UUID.UUIDString];
  NSMutableData *body = [NSMutableData data];
  NSString *header = [NSString stringWithFormat:@"--%@\r\nContent-Disposition: form-data; name=\"file\"; filename=\"recording.wav\"\r\nContent-Type: audio/wav\r\n\r\n", boundary];
  [body appendData:[header dataUsingEncoding:NSUTF8StringEncoding]];
  [body appendData:audio];
  [body appendData:[@"\r\n" dataUsingEncoding:NSUTF8StringEncoding]];
  appendMultipartField(body, boundary, @"response_format", @"json");
  appendMultipartField(body, boundary, @"temperature", @"0.0");
  appendMultipartField(body, boundary, @"temperature_inc", @"0.2");
  appendMultipartField(body, boundary, @"no_timestamps", @"true");
  NSString *requestedLanguage = language.lowercaseString;
  // Upstream whisper.cpp has no Odia language id, so this model must use auto detection.
  if (tiny || (language.length && ![requestedLanguage isEqual:@"auto"] && ![requestedLanguage isEqual:@"or"])) appendMultipartField(body, boundary, @"language", language);
  NSString *end = [NSString stringWithFormat:@"--%@--\r\n", boundary];
  [body appendData:[end dataUsingEncoding:NSUTF8StringEncoding]];
  NSMutableURLRequest *request = [NSMutableURLRequest requestWithURL:url];
  request.HTTPMethod = @"POST";
  request.HTTPBody = body;
  request.timeoutInterval = 120;
  if (tiny && token.length) [request setValue:[@"Bearer " stringByAppendingString:token] forHTTPHeaderField:@"Authorization"];
  [request setValue:[NSString stringWithFormat:@"multipart/form-data; boundary=%@", boundary] forHTTPHeaderField:@"Content-Type"];
  NSURLSessionDataTask *transcriptionTask = [self.session dataTaskWithRequest:request completionHandler:^(NSData *data, NSURLResponse *response, NSError *error) {
    [NSFileManager.defaultManager removeItemAtPath:ownedPath error:nil];
    NSInteger status = [(NSHTTPURLResponse *)response statusCode];
    if (error || status < 200 || status >= 300) {
      NSString *detail = [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding] ?: @"";
      if (detail.length > 512) detail = [detail substringToIndex:512];
      NSString *message = error.localizedDescription ?: (detail.length ? detail : [NSString stringWithFormat:@"Speech recognition returned HTTP %ld", (long)status]);
      dispatch_async(dispatch_get_main_queue(), ^{ reject(@"TRANSCRIPTION_FAILED", message, error); });
      return;
    }
    NSError *parseError = nil;
    id decoded = [NSJSONSerialization JSONObjectWithData:data options:0 error:&parseError];
    if (parseError || ![decoded isKindOfClass:NSDictionary.class]) {
      dispatch_async(dispatch_get_main_queue(), ^{ reject(@"TRANSCRIPTION_FAILED", parseError.localizedDescription ?: @"Speech recognition returned invalid JSON", parseError); });
      return;
    }
    NSDictionary *json = decoded;
    NSString *text = [json[@"text"] isKindOfClass:NSString.class] ? [json[@"text"] stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]] : nil;
    if (!text) {
      dispatch_async(dispatch_get_main_queue(), ^{ reject(@"TRANSCRIPTION_FAILED", @"Speech recognition returned JSON without a text field", nil); });
      return;
    }
    NSMutableDictionary *result = [@{@"text": text} mutableCopy];
    if ([json[@"language"] isKindOfClass:NSString.class]) result[@"language"] = json[@"language"];
    dispatch_async(dispatch_get_main_queue(), ^{ resolve(result); });
  }];
  transcriptionTask.taskDescription = @"PocketPalWhisperTranscription";
  [transcriptionTask resume];
}
RCT_EXPORT_METHOD(synthesizeSpeech:(NSString *)baseURL model:(NSString *)model text:(NSString *)text voice:(NSString *)voice steps:(NSInteger)steps token:(NSString *)token resolver:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject) {
  NSDictionary *body = @{ @"model": model.length ? model : @"omni-odia", @"input": text, @"instructions": voice.length ? voice : @"", @"voice": voice.length ? voice : @"", @"response_format": @"wav", @"steps": @(steps) };
  [self playHTTPSpeech:baseURL payload:body token:token resolve:resolve reject:reject];
}
RCT_EXPORT_METHOD(synthesizeSpeechRequest:(NSString *)baseURL payload:(NSDictionary *)body token:(NSString *)token resolver:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject) {
  [self playHTTPSpeech:baseURL payload:body token:token resolve:resolve reject:reject];
}
- (void)playHTTPSpeech:(NSString *)baseURL payload:(NSDictionary *)body token:(NSString *)token resolve:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject {
  NSURL *url = [NSURL URLWithString:[baseURL stringByAppendingString:@"/v1/audio/speech"]];
  if (!isLoopbackURL(url) || ![body[@"input"] length]) { reject(@"INVALID_ARGUMENT", @"Local TTS URL and text are required", nil); return; }
  NSData *json = [NSJSONSerialization dataWithJSONObject:body options:0 error:nil];
  NSMutableURLRequest *request = [NSMutableURLRequest requestWithURL:url]; request.HTTPMethod = @"POST"; request.HTTPBody = json; [request setValue:@"application/json" forHTTPHeaderField:@"Content-Type"];
  if (token.length) [request setValue:[NSString stringWithFormat:@"Bearer %@", token] forHTTPHeaderField:@"Authorization"];
  NSUInteger generation = ++self.speechGeneration;
  self.speechResolve = resolve; self.speechReject = reject;
  self.speechTask = [[NSURLSession sharedSession] dataTaskWithRequest:request completionHandler:^(NSData *data, NSURLResponse *response, NSError *error) {
    NSInteger code = [(NSHTTPURLResponse *)response statusCode];
    if (generation != self.speechGeneration) return;
    if (error || code < 200 || code >= 300) {
      NSString *serverMessage = data.length ? [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding] : nil;
      dispatch_async(dispatch_get_main_queue(), ^{ if (generation != self.speechGeneration) return; [self resetSpeechState]; reject(@"TTS_FAILED", error.localizedDescription ?: (serverMessage.length ? [NSString stringWithFormat:@"TTS server returned HTTP %ld: %@", (long)code, serverMessage] : [NSString stringWithFormat:@"TTS server returned HTTP %ld", (long)code]), nil); });
      return;
    }
    if (data.length < 44 || memcmp(data.bytes, "RIFF", 4) || memcmp((const unsigned char *)data.bytes + 8, "WAVE", 4)) { dispatch_async(dispatch_get_main_queue(), ^{ if (generation != self.speechGeneration) return; [self resetSpeechState]; reject(@"TTS_FAILED", [NSString stringWithFormat:@"TTS server returned HTTP %ld but no valid WAV audio (%lu bytes)", (long)code, (unsigned long)data.length], nil); }); return; }
    dispatch_async(dispatch_get_main_queue(), ^{
      if (generation != self.speechGeneration) return;
      [self.ttsPlayer stop];
      NSError *playError = nil;
      self.ttsPlayer = [[AVAudioPlayer alloc] initWithData:data error:&playError];
      self.ttsPlayer.delegate = self;
      self.speechSegment = @{ @"duration": @(self.ttsPlayer.duration), @"fullResponseDurationAvailable": @NO };
      self.ttsPlayer.meteringEnabled = YES;
      if (!self.ttsPlayer || ![self.ttsPlayer play]) { [self resetSpeechState]; self.speechResolve = nil; self.speechReject = nil; reject(@"AUDIO_FAILED", playError.localizedDescription ?: @"Could not play TTS audio", nil); return; }
      [self startSpeechTelemetry];
    });
  }];
  [self.speechTask resume];
}
RCT_EXPORT_METHOD(stopSpeech:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject) {
  ++self.speechGeneration; [self.speechTask cancel]; self.speechTask = nil;
  RCTPromiseResolveBlock pending = self.speechResolve;
  [self resetSpeechState];
  if (pending) pending(nil);
  resolve(nil);
}
- (NSDictionary *)speechPayload {
  AVAudioPlayer *player = self.ttsPlayer;
  BOOL active = player && player.isPlaying;
  NSNumber *meter = nil;
  if (player) { [player updateMeters]; meter = @([player averagePowerForChannel:0]); }
  return @{ @"phase": player ? (active ? @"playing" : @"paused") : @"idle", @"state": player ? (active ? @"playing" : @"paused") : @"idle", @"currentTime": @(player ? player.currentTime : 0), @"duration": @(player ? player.duration : 0), @"meter": meter ?: [NSNull null], @"activity": @(active), @"segment": self.speechSegment ?: [NSNull null] };
}
- (void)emitSpeechState { if (self.listening) [self sendEventWithName:@"SpeechStateChanged" body:[self speechPayload]]; }
- (void)emitSpeechProgress:(NSTimer *)timer { if (self.listening) [self sendEventWithName:@"SpeechProgress" body:[self speechPayload]]; }
- (void)startSpeechTelemetry { [self stopSpeechTelemetry]; [self emitSpeechState]; self.speechTimer = [NSTimer scheduledTimerWithTimeInterval:.1 target:self selector:@selector(emitSpeechProgress:) userInfo:nil repeats:YES]; }
- (void)stopSpeechTelemetry { [self.speechTimer invalidate]; self.speechTimer = nil; }
- (void)resetSpeechState { [self stopSpeechTelemetry]; [self.ttsPlayer stop]; self.ttsPlayer = nil; self.speechTask = nil; self.speechSegment = nil; self.speechResolve = nil; self.speechReject = nil; if (self.listening) [self sendEventWithName:@"SpeechStateChanged" body:@{ @"phase": @"idle", @"state": @"idle", @"currentTime": @0, @"duration": @0, @"meter": [NSNull null], @"activity": @NO, @"segment": [NSNull null] }]; }
RCT_EXPORT_METHOD(pauseSpeech:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject) { if (self.ttsPlayer) { [self.ttsPlayer pause]; [self emitSpeechState]; } resolve(nil); }
RCT_EXPORT_METHOD(resumeSpeech:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject) { if (self.ttsPlayer) { [self.ttsPlayer play]; [self emitSpeechState]; } resolve(nil); }
- (void)audioPlayerDidFinishPlaying:(AVAudioPlayer *)player successfully:(BOOL)flag {
  if (player != self.ttsPlayer) return;
  RCTPromiseResolveBlock resolve = self.speechResolve;
  RCTPromiseRejectBlock reject = self.speechReject;
  NSTimeInterval duration = player.duration;
  self.speechResolve = nil; self.speechReject = nil;
  self.ttsPlayer = nil; [self stopSpeechTelemetry];
  if (flag) {
    if (self.listening) [self sendEventWithName:@"SpeechStateChanged" body:@{ @"phase": @"segmentComplete", @"state": @"segmentComplete", @"currentTime": @(duration), @"duration": @(duration), @"meter": [NSNull null], @"activity": @NO, @"segment": self.speechSegment ?: [NSNull null] }];
    self.speechSegment = nil;
    if (resolve) resolve(nil);
  }
  else { [self resetSpeechState]; if (reject) reject(@"AUDIO_FAILED", @"Audio playback stopped unexpectedly", nil); }
}
RCT_EXPORT_METHOD(getServerStatus:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject) { resolve(@{ @"tts": @(self.ttsProcess.isRunning || self.extraSpeechTasks[@"mithi"].isRunning), @"llm": @(self.llmProcess && self.llmProcess.isRunning), @"gateway": @(self.gatewayProcess && self.gatewayProcess.isRunning), @"avatar": @(self.avatarProcess && self.avatarProcess.isRunning), @"whisper": @(self.whisperProcess.isRunning || self.extraSpeechTasks[@"tinyasr"].isRunning) }); }
RCT_EXPORT_METHOD(getLocalIP:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject) { struct ifaddrs *interfaces = NULL; NSString *result = @"127.0.0.1"; if (getifaddrs(&interfaces) == 0) { for (struct ifaddrs *ifa = interfaces; ifa; ifa = ifa->ifa_next) if ((ifa->ifa_flags & IFF_UP) && ifa->ifa_addr && ifa->ifa_addr->sa_family == AF_INET && strcmp(ifa->ifa_name, "lo0") != 0) { char buffer[INET_ADDRSTRLEN]; inet_ntop(AF_INET, &((struct sockaddr_in *)ifa->ifa_addr)->sin_addr, buffer, sizeof(buffer)); result = [NSString stringWithUTF8String:buffer]; break; } freeifaddrs(interfaces); } resolve(result); }
RCT_EXPORT_METHOD(generateAccessToken:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject) {
  unsigned char bytes[32];
  arc4random_buf(bytes, sizeof(bytes));
  NSMutableString *token = [NSMutableString stringWithCapacity:sizeof(bytes) * 2];
  for (unsigned char byte : bytes) [token appendFormat:@"%02x", byte];
  resolve(token);
}
- (void)stopTTSProcess {
  NSTask *task = self.ttsProcess;
  self.ttsProcess = nil;
  task.terminationHandler = nil;
  if (task.isRunning) {
    [task terminate];
    [task waitUntilExit];
  }
  self.ttsLogReader.readabilityHandler = nil;
  [self.ttsLogReader closeFile];
  self.ttsLogReader = nil;
  self.ttsLogData = nil;
  self.ttsLogLock = nil;
}
RCT_EXPORT_METHOD(startLLM:(NSString *)modelPath host:(NSString *)host port:(nonnull NSNumber *)port token:(NSString *)token contextSize:(nonnull NSNumber *)contextSize resolver:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject) {
  if (!modelPath.length) { reject(@"INVALID_ARGUMENT", @"LLM model is required", nil); return; }
  [self stopLLMProcessWithCompletion:^(NSUInteger stopGeneration) {
    if (stopGeneration != self.llmStartGeneration) { reject(@"SERVER_START_CANCELLED", @"LLM server startup was superseded", nil); return; }
    [self startLLMProcess:modelPath host:host port:port token:token contextSize:contextSize resolver:resolve rejecter:reject];
  }];
}
- (void)startLLMProcess:(NSString *)modelPath host:(NSString *)host port:(nonnull NSNumber *)port token:(NSString *)token contextSize:(nonnull NSNumber *)contextSize resolver:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject {
  NSString *server = [[[NSBundle mainBundle] executableURL] URLByDeletingLastPathComponent].path;
  server = [server stringByAppendingPathComponent:@"llama-server"];
  if (![NSFileManager.defaultManager isExecutableFileAtPath:server]) {
    NSArray *candidates = @[@"/opt/homebrew/bin/llama-server", @"/usr/local/bin/llama-server"];
    for (NSString *candidate in candidates) if ([NSFileManager.defaultManager isExecutableFileAtPath:candidate]) { server = candidate; break; }
  }
  if (![NSFileManager.defaultManager isExecutableFileAtPath:server]) { reject(@"SERVER_MISSING", @"llama-server is not bundled or installed", nil); return; }
  NSTask *task = [NSTask new]; task.executableURL = [NSURL fileURLWithPath:server];
  NSString *bindHost = host.length ? host : @"127.0.0.1";
  if (![bindHost isEqualToString:@"127.0.0.1"] && ![bindHost isEqualToString:@"0.0.0.0"]) { reject(@"INVALID_ARGUMENT", @"LLM host must be loopback or the explicit LAN bind address", nil); return; }
  NSInteger ctxSize = contextSize ? contextSize.integerValue : 4096;
  ctxSize = MAX(512, MIN(32768, ctxSize));
  NSMutableArray *arguments = [@[ @"-m", modelPath, @"--host", bindHost, @"--port", port.stringValue, @"--ctx-size", [NSString stringWithFormat:@"%ld", (long)ctxSize], @"--reasoning", @"off"] mutableCopy];
  if (token.length) [arguments addObjectsFromArray:@[@"--api-key", token]];
  NSPipe *llmLogPipe = [NSPipe pipe];
  NSFileHandle *llmLogReader = llmLogPipe.fileHandleForReading;
  NSMutableData *llmLogData = [NSMutableData data];
  NSLock *llmLogLock = [NSLock new];
  self.llmLogReader = llmLogReader;
  self.llmLogData = llmLogData;
  self.llmLogLock = llmLogLock;
  llmLogReader.readabilityHandler = ^(NSFileHandle *handle) {
    @autoreleasepool {
      NSData *data = [handle availableData];
      if (!data.length) { handle.readabilityHandler = nil; return; }
      appendBoundedLogData(data, llmLogData, llmLogLock);
    }
  };
  task.standardError = llmLogPipe;
  task.arguments = arguments;
  self.llmProcess = task;
  NSUInteger startGeneration = self.llmStartGeneration;
  self.llmStartReject = reject;
  __weak DesktopPlatform *weakSelf = self;
  task.terminationHandler = ^(NSTask *terminatedTask) {
    dispatch_async(dispatch_get_main_queue(), ^{
      DesktopPlatform *strongSelf = weakSelf;
      if (!strongSelf || strongSelf.llmProcess != terminatedTask) return;
      strongSelf.llmProcess = nil;
      RCTPromiseRejectBlock pendingReject = strongSelf.llmStartReject;
      strongSelf.llmStartReject = nil;
      if (pendingReject) pendingReject(@"SERVER_EXITED", @"llama-server exited before becoming healthy", nil);
      if (strongSelf.listening) [strongSelf sendEventWithName:@"ServerStatusChanged" body:@{ @"llm": @NO }];
    });
  };
  @try { [task launch]; } @catch (NSException *e) {
    self.llmProcess = nil; self.llmStartReject = nil;
    llmLogReader.readabilityHandler = nil; [llmLogReader closeFile];
    self.llmLogReader = nil; self.llmLogData = nil; self.llmLogLock = nil;
    reject(@"SERVER_START_FAILED", e.reason, nil); return;
  }
  // The desktop LLM client talks directly to llama-server. The gateway is
  // not needed for local chat and made startup depend on a second process.
  self.gatewayProcess = nil;
  NSString *avatar = [[[NSBundle mainBundle] executableURL] URLByDeletingLastPathComponent].path;
  avatar = [avatar stringByAppendingPathComponent:@"avatar-server"];
  if ([NSFileManager.defaultManager isExecutableFileAtPath:avatar]) {
    NSTask *av = [NSTask new]; av.executableURL = [NSURL fileURLWithPath:avatar];
    NSMutableArray *avatarArguments = [NSMutableArray arrayWithArray:@[@"--host", bindHost, @"--port", @"8082"]];
    if (token.length) [avatarArguments addObjectsFromArray:@[@"--token", token]];
    av.arguments = avatarArguments; self.avatarProcess = av;
    __weak DesktopPlatform *weakAvatarOwner = self;
    av.terminationHandler = ^(NSTask *terminatedAvatar) {
      dispatch_async(dispatch_get_main_queue(), ^{
        DesktopPlatform *strongOwner = weakAvatarOwner;
        if (!strongOwner || strongOwner.avatarProcess != terminatedAvatar) return;
        strongOwner.avatarProcess = nil;
        if (strongOwner.listening) [strongOwner sendEventWithName:@"ServerStatusChanged" body:@{ @"avatar": @NO }];
      });
    };
    @try { [av launch]; } @catch (__unused NSException *e) {}
  }
  dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0), ^{
    NSString *probeHost = [host isEqualToString:@"0.0.0.0"] ? @"127.0.0.1" : (host.length ? host : @"127.0.0.1");
    NSURL *backendURL = [NSURL URLWithString:[NSString stringWithFormat:@"http://%@:%@/health", probeHost, port.stringValue]];
    // llama-server may spend well over 15 seconds loading the GGUF model and
    // compiling Metal kernels. Keep the gateway/backend alive during startup.
    NSDate *deadline = [NSDate dateWithTimeIntervalSinceNow:60]; BOOL backendHealthy = NO;
    NSInteger backendStatus = 0;
    while ([deadline timeIntervalSinceNow] > 0 && self.llmProcess == task && startGeneration == self.llmStartGeneration && task.isRunning) {
      NSURLRequest *backendRequest = [NSURLRequest requestWithURL:backendURL cachePolicy:NSURLRequestReloadIgnoringLocalCacheData timeoutInterval:.75];
      NSHTTPURLResponse *backendResponse = nil;
      NSData *backendHealth = [NSURLConnection sendSynchronousRequest:backendRequest returningResponse:&backendResponse error:nil];
      backendStatus = backendResponse.statusCode;
      backendHealthy = backendStatus >= 200 && backendStatus < 300 && backendHealth.length > 0;
      if (backendHealthy) break;
      [NSThread sleepForTimeInterval:.25];
    }
    dispatch_async(dispatch_get_main_queue(), ^{
      if (self.llmProcess != task || startGeneration != self.llmStartGeneration) return;
      self.llmStartReject = nil;
      if (backendHealthy && task.isRunning) {
        resolve(@{ @"host": host.length ? host : @"127.0.0.1", @"port": port });
      } else {
        NSString *log = nil;
        [llmLogLock lock];
        log = [[NSString alloc] initWithData:[llmLogData copy] encoding:NSUTF8StringEncoding];
        [llmLogLock unlock];
        [self stopLLMProcessWithCompletion:nil];
        NSString *message = [NSString stringWithFormat:@"llama-server did not become healthy (HTTP %ld). Backend log: %@", (long)backendStatus, log.length ? log : @"none"];
        reject(@"SERVER_UNHEALTHY", message, nil);
      }
    });
  });
}
- (void)terminateTaskAndWait:(NSTask *)task {
  if (!task) return;
  task.terminationHandler = nil;
  if (!task.isRunning) return;
  [task terminate];
  NSDate *deadline = [NSDate dateWithTimeIntervalSinceNow:5];
  while (task.isRunning && [deadline timeIntervalSinceNow] > 0) [NSThread sleepForTimeInterval:.05];
  if (task.isRunning) {
    kill(task.processIdentifier, SIGKILL);
    [task waitUntilExit];
  }
}
- (void)stopLLMProcessWithCompletion:(void (^)(NSUInteger))completion {
  RCTPromiseRejectBlock pendingReject = self.llmStartReject;
  self.llmStartReject = nil;
  NSUInteger stopGeneration = ++self.llmStartGeneration;
  if (pendingReject) pendingReject(@"SERVER_START_CANCELLED", @"LLM server startup was cancelled", nil);
  NSTask *avatar = self.avatarProcess;
  NSTask *gateway = self.gatewayProcess;
  NSTask *llm = self.llmProcess;
  NSFileHandle *logReader = self.llmLogReader;
  self.avatarProcess = nil;
  self.gatewayProcess = nil;
  self.llmProcess = nil;
  self.llmLogReader = nil;
  self.llmLogData = nil;
  self.llmLogLock = nil;
  dispatch_async(self.llmLifecycleQueue, ^{
    [self terminateTaskAndWait:avatar];
    [self terminateTaskAndWait:gateway];
    [self terminateTaskAndWait:llm];
    logReader.readabilityHandler = nil;
    [logReader closeFile];
    dispatch_async(dispatch_get_main_queue(), ^{ if (completion) completion(stopGeneration); });
  });
}
- (void)stopLLMProcess { [self stopLLMProcessWithCompletion:nil]; }
RCT_EXPORT_METHOD(stopLLM:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject) { [self stopLLMProcessWithCompletion:^(__unused NSUInteger stopGeneration) { resolve(nil); }]; }
- (void)URLSession:(NSURLSession *)session task:(NSURLSessionTask *)task willPerformHTTPRedirection:(NSHTTPURLResponse *)response newRequest:(NSURLRequest *)request completionHandler:(void (^)(NSURLRequest *))completionHandler {
  if (![task.taskDescription isEqual:@"PocketPalWhisperTranscription"] || isLoopbackURL(request.URL)) completionHandler(request);
  else completionHandler(nil);
}
- (void)URLSession:(NSURLSession *)session downloadTask:(NSURLSessionDownloadTask *)task didWriteData:(int64_t)bytes totalBytesWritten:(int64_t)written totalBytesExpectedToWrite:(int64_t)expected {
  if (self.tasks[task.taskDescription] != task) return;
  NSMutableDictionary *item = self.downloads[task.taskDescription];
  item[@"received"] = @(written); item[@"total"] = @(MAX(0, expected));
  // Progress is transient; persist status at lifecycle boundaries.
  if (self.listening) [self sendEventWithName:@"DownloadsChanged" body:self.downloads.allValues];
}
- (void)URLSession:(NSURLSession *)session downloadTask:(NSURLSessionDownloadTask *)task didFinishDownloadingToURL:(NSURL *)location {
  NSString *key = task.taskDescription;
  if (self.tasks[key] != task) return;
  NSMutableDictionary *item = self.downloads[key];
  NSInteger status = [(NSHTTPURLResponse *)task.response statusCode];
  NSError *error = nil;
  NSString *target = [self modelPath:item[@"name"]];
  // Validate magic independently of the server's temporary filename.
  NSFileHandle *file = [NSFileHandle fileHandleForReadingFromURL:location error:&error];
  NSData *magic = [file readDataOfLength:4]; [file closeFile];
  NSString *format = item[@"format"];
  NSString *itemName = item[@"name"];
  if (!format.length) format = [itemName.pathExtension.lowercaseString isEqual:@"bin"] ? @"ggml" : @"gguf";
  BOOL validMagic = [format isEqual:@"ggml"] ? isWhisperModelMagic(magic) : [magic isEqual:[@"GGUF" dataUsingEncoding:NSASCIIStringEncoding]];
  BOOL valid = status >= 200 && status < 300 && validMagic;
  NSString *expectedSha256 = item[@"sha256"];
  if (valid && expectedSha256.length) {
    NSString *actualSha256 = sha256File(location.path);
    valid = [actualSha256.lowercaseString isEqualToString:expectedSha256.lowercaseString];
    if (!valid) error = [NSError errorWithDomain:@"PocketPal" code:6 userInfo:@{NSLocalizedDescriptionKey: @"Downloaded model checksum does not match the catalog"}];
  }
  if (valid) valid = [NSFileManager.defaultManager moveItemAtURL:location toURL:[NSURL fileURLWithPath:target] error:&error];
  item[@"status"] = valid ? @"complete" : @"failed";
  item[@"error"] = valid ? @"" : (error.localizedDescription ?: [NSString stringWithFormat:@"HTTP %ld or invalid %@ model file", (long)status, [format isEqual:@"ggml"] ? @"whisper.cpp" : @"GGUF"]);
  [self.tasks removeObjectForKey:key];
  [NSFileManager.defaultManager removeItemAtPath:[self resumePath:key] error:nil];
  [self saveDownloads];
}
- (void)URLSession:(NSURLSession *)session task:(NSURLSessionTask *)task didCompleteWithError:(NSError *)error {
  NSString *key = task.taskDescription;
  if (!error || self.tasks[key] != task) return;
  NSMutableDictionary *item = self.downloads[key];
  item[@"status"] = @"failed"; item[@"error"] = error.localizedDescription;
  NSData *resume = error.userInfo[NSURLSessionDownloadTaskResumeData];
  if (resume) [resume writeToFile:[self resumePath:key] atomically:YES];
  [self.tasks removeObjectForKey:key]; [self saveDownloads];
}
RCT_EXPORT_METHOD(copyText:(NSString *)text) { [NSPasteboard.generalPasteboard clearContents]; [NSPasteboard.generalPasteboard setString:text forType:NSPasteboardTypeString]; }
RCT_EXPORT_METHOD(exportText:(NSString *)text name:(NSString *)name resolver:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject) {
  NSSavePanel *panel = NSSavePanel.savePanel; panel.nameFieldStringValue = name.lastPathComponent;
  [panel beginWithCompletionHandler:^(NSModalResponse response) {
    if (response != NSModalResponseOK) { resolve(@NO); return; }
    NSError *error;
    if ([text writeToURL:panel.URL atomically:YES encoding:NSUTF8StringEncoding error:&error]) resolve(@YES);
    else reject(@"EXPORT_FAILED", error.localizedDescription, error);
  }];
}
RCT_EXPORT_METHOD(hardwareInfo:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject) {
  mach_task_basic_info_data_t info = {}; mach_msg_type_number_t size = MACH_TASK_BASIC_INFO_COUNT;
  task_info(mach_task_self(), MACH_TASK_BASIC_INFO, (task_info_t)&info, &size);
  id<MTLDevice> gpu = MTLCreateSystemDefaultDevice();
  resolve(@{@"cores": @(NSProcessInfo.processInfo.processorCount), @"memory": @(NSProcessInfo.processInfo.physicalMemory), @"residentMemory": @(info.resident_size), @"gpu": gpu.name ?: @"CPU"});
}
RCT_EXPORT_METHOD(keepAwake:(BOOL)enabled) {
  if (self.activity) { [NSProcessInfo.processInfo endActivity:self.activity]; self.activity = nil; }
  if (enabled) self.activity = [NSProcessInfo.processInfo beginActivityWithOptions:NSActivityUserInitiated reason:@"Local model inference"];
}
- (void)invalidate {
  [self stopExtraSpeech:@"mithi"];
  [self stopExtraSpeech:@"tinyasr"];
  [self stopTTSProcess];
  ++self.speechGeneration;
  [self.speechTask cancel]; self.speechTask = nil;
  [self resetSpeechState];
  [self stopLLMProcess];
  [self stopWhisperProcess];
  if (self.recordingPermissionPending) {
    self.recordingPermissionPending = NO;
    self.recordingGeneration += 1;
    RCTPromiseRejectBlock pendingReject = self.recordingPermissionReject;
    self.recordingPermissionReject = nil;
    if (pendingReject) pendingReject(@"RECORDING_CANCELLED", @"Microphone recording was cancelled", nil);
  }
  [self.recorder stop];
  self.recorder = nil;
  if (self.recordingURL) [NSFileManager.defaultManager removeItemAtURL:self.recordingURL error:nil];
  self.recordingURL = nil;
  if (self.pendingRecordingPath) [NSFileManager.defaultManager removeItemAtPath:self.pendingRecordingPath error:nil];
  self.pendingRecordingPath = nil;
  if (self.activity) [NSProcessInfo.processInfo endActivity:self.activity];
  [self.session invalidateAndCancel];
  [super invalidate];
}
@end
