#import <Cocoa/Cocoa.h>
#import <PDFKit/PDFKit.h>
#import <CommonCrypto/CommonDigest.h>
#import <React/React-Core-umbrella.h>
#import <UniformTypeIdentifiers/UniformTypeIdentifiers.h>
#import <os/log.h>

#include "rag/vendor/ggml-vector-index.h"

#include <algorithm>
#include <cmath>
#include <cstdio>
#include <cstring>
#include <dispatch/dispatch.h>
#include <fstream>
#include <limits>
#include <memory>
#include <limits>
#include <unordered_map>
#include <vector>

static NSString * const kRAGError = @"RAG_ERROR";

@interface RAGPlatform : NSObject <RCTBridgeModule>
@property(nonatomic, strong) NSString *root;
@property(nonatomic) dispatch_queue_t queue;
@end

@implementation RAGPlatform
RCT_EXPORT_MODULE(RAGPlatform)
+ (BOOL)requiresMainQueueSetup { return YES; }
- (dispatch_queue_t)methodQueue { return _queue; }
- (NSDictionary *)constantsToExport {
  return @{
    @"managedEmbeddingFilename": @"embeddinggemma-300M-Q8_0.gguf",
    @"managedEmbeddingRevision": @"6661a6504c30d8304af13455cb4a5d4f5bc6011f",
    @"managedEmbeddingSHA256": @"a0f7b4e13c397a6e1b32c2de75b1f65a14c92ec524d5f674d94a4290a1c4969b"
  };
}

- (instancetype)init {
  if ((self = [super init])) {
    NSURL *support = [NSFileManager.defaultManager URLsForDirectory:NSApplicationSupportDirectory
                                                          inDomains:NSUserDomainMask].firstObject;
    _root = [[support URLByAppendingPathComponent:@"PocketPal/knowledge" isDirectory:YES] path];
    [NSFileManager.defaultManager createDirectoryAtPath:_root withIntermediateDirectories:YES attributes:nil error:nil];
    _queue = dispatch_queue_create("com.pocketpalai.rag", DISPATCH_QUEUE_SERIAL);
  }
  return self;
}

- (BOOL)validIdentifier:(NSString *)value {
  if (!value.length || value.length > 128) return NO;
  NSRange range = [value rangeOfString:@"^[A-Za-z0-9_-]+$" options:NSRegularExpressionSearch];
  return range.location != NSNotFound && range.length == value.length;
}
- (NSString *)pathFor:(NSString *)palId suffix:(NSString *)suffix {
  return [self.root stringByAppendingPathComponent:[palId stringByAppendingString:suffix]];
}
- (void)reject:(RCTPromiseRejectBlock)reject message:(NSString *)message { reject(kRAGError, message, nil); }
- (BOOL)writeData:(NSData *)data atomicallyTo:(NSString *)path {
  NSString *tmp = [path stringByAppendingFormat:@".tmp.%@", NSUUID.UUID.UUIDString];
  if (![data writeToFile:tmp options:NSDataWritingAtomic error:nil]) return NO;
  NSFileManager *fm = NSFileManager.defaultManager;
  NSURL *destination = [NSURL fileURLWithPath:path];
  if ([fm fileExistsAtPath:path]) {
    return [fm replaceItemAtURL:destination withItemAtURL:[NSURL fileURLWithPath:tmp]
                 backupItemName:nil options:0 resultingItemURL:nil error:nil];
  }
  return [fm moveItemAtURL:[NSURL fileURLWithPath:tmp] toURL:destination error:nil];
}

- (BOOL)persistIndexFor:(NSString *)palId ids:(NSArray<NSString *> *)ids dimension:(NSUInteger)dim values:(const std::vector<float> &)values error:(NSString **)error {
  std::vector<uint64_t> numeric; numeric.reserve(ids.count);
  NSMutableSet *seen = [NSMutableSet setWithCapacity:ids.count];
  for (NSUInteger row = 0; row < ids.count; row++) {
    NSString *identifier = ids[row];
    if (![identifier isKindOfClass:NSString.class] || !identifier.length || [seen containsObject:identifier]) {
      if (error) *error = @"Invalid or duplicate index id";
      return NO;
    }
    [seen addObject:identifier];
    numeric.push_back((uint64_t)row);
  }
  std::unique_ptr<ggml_vec_index_t, decltype(&ggml_vec_index_free)> index(ggml_vec_index_create_turbovec_q4((int)dim), ggml_vec_index_free);
  if (!index || ggml_vec_index_add(index.get(), values.data(), (int)ids.count, numeric.data()) != GGML_VEC_INDEX_OK) {
    if (error) *error = @"TurboVec index build failed";
    return NO;
  }
  NSString *snapshot = [self pathFor:palId suffix:@".tvim"];
  NSString *tmp = [snapshot stringByAppendingFormat:@".tmp.%@", NSUUID.UUID.UUIDString];
  if (ggml_vec_index_write(index.get(), tmp.fileSystemRepresentation) != GGML_VEC_INDEX_OK) {
    [NSFileManager.defaultManager removeItemAtPath:tmp error:nil];
    if (error) *error = @"Unable to persist TurboVec snapshot";
    return NO;
  }
  NSFileManager *fm = NSFileManager.defaultManager;
  BOOL replaced = [fm fileExistsAtPath:snapshot] ? [fm replaceItemAtURL:[NSURL fileURLWithPath:snapshot] withItemAtURL:[NSURL fileURLWithPath:tmp] backupItemName:nil options:0 resultingItemURL:nil error:nil] : [fm moveItemAtURL:[NSURL fileURLWithPath:tmp] toURL:[NSURL fileURLWithPath:snapshot] error:nil];
  if (!replaced) {
    [fm removeItemAtPath:tmp error:nil];
    if (error) *error = @"Unable to persist TurboVec snapshot";
    return NO;
  }
  NSData *mapping = [NSJSONSerialization dataWithJSONObject:@{ @"dimension": @(dim), @"ids": ids } options:0 error:nil];
  if (![self writeData:mapping atomicallyTo:[self pathFor:palId suffix:@".ids.json"]]) {
    if (error) *error = @"Unable to persist index mapping";
    return NO;
  }
  return YES;
}

RCT_EXPORT_METHOD(importJSON:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject) {
  dispatch_async(dispatch_get_main_queue(), ^{
    NSOpenPanel *panel = [NSOpenPanel openPanel];
    panel.allowedContentTypes = @[[UTType typeWithIdentifier:@"public.json"] ?: [UTType typeWithIdentifier:@"public.data"]];
    panel.allowsMultipleSelection = NO;
    [panel beginWithCompletionHandler:^(NSModalResponse result) {
      if (result != NSModalResponseOK || !panel.URL) { resolve(nil); return; }
      NSError *error = nil;
      NSData *data = [NSData dataWithContentsOfURL:panel.URL options:0 error:&error];
      if (!data || ![NSJSONSerialization JSONObjectWithData:data options:0 error:&error]) {
        reject(kRAGError, error.localizedDescription ?: @"Invalid JSON", error); return;
      }
      resolve(@{ @"name": panel.URL.lastPathComponent ?: @"knowledge.json",
                 @"content": [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding] ?: @"" });
    }];
  });
}

// Returns page records only; persistence, embedding, and index publication remain
// in the JS service so a cancelled/failed import cannot publish a partial corpus.
RCT_EXPORT_METHOD(importStudyBook:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject) {
  dispatch_async(dispatch_get_main_queue(), ^{
    NSOpenPanel *panel = [NSOpenPanel openPanel];
    panel.allowedContentTypes = @[[UTType typeWithIdentifier:@"com.adobe.pdf"]];
    panel.allowsMultipleSelection = NO;
    [panel beginWithCompletionHandler:^(NSModalResponse result) {
      if (result != NSModalResponseOK || !panel.URL) { resolve(nil); return; }
      NSURL *url = panel.URL;
      // Keep PDF I/O, hashing, and page extraction off AppKit's main thread;
      // textbooks can be hundreds of pages and PDFKit extraction is not cheap.
      dispatch_async(self.queue, ^{
        NSData *data = [NSData dataWithContentsOfURL:url options:0 error:nil];
        PDFDocument *document = data ? [[PDFDocument alloc] initWithData:data] : nil;
        if (!document) { [self reject:reject message:@"Unable to read PDF book"]; return; }

        unsigned char digest[CC_SHA256_DIGEST_LENGTH];
        CC_SHA256(data.bytes, (CC_LONG)data.length, digest);
        NSMutableString *checksum = [NSMutableString stringWithCapacity:CC_SHA256_DIGEST_LENGTH * 2];
        for (unsigned char byte : digest) [checksum appendFormat:@"%02x", byte];

        NSMutableArray *pages = [NSMutableArray arrayWithCapacity:document.pageCount];
        NSMutableArray *warnings = [NSMutableArray array];
        for (NSUInteger index = 0; index < document.pageCount; index++) {
          PDFPage *page = [document pageAtIndex:index];
          NSString *text = [[page string] stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet] ?: @"";
          NSMutableDictionary *record = [@{
            @"id": [NSString stringWithFormat:@"page-%lu", (unsigned long)(index + 1)],
            @"sourceLabel": url.lastPathComponent ?: @"StudyPal book.pdf",
            @"sourceURL": url.absoluteString ?: @"",
            @"page": @(index + 1),
            @"text": text,
            @"embedding_text": text
          } mutableCopy];
          [pages addObject:record];
          if (text.length < 20) [warnings addObject:@{ @"page": @(index + 1), @"reason": @"low_text" }];
        }
        resolve(@{ @"name": url.lastPathComponent ?: @"StudyPal book.pdf",
                   @"sourceURL": url.absoluteString ?: @"",
                   @"checksum": checksum,
                   @"pages": pages,
                   @"warnings": warnings });
      });
    }];
  });
}

RCT_EXPORT_METHOD(readKnowledge:(NSString *)palId resolver:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject) {
  dispatch_async(self.queue, ^{
    if (![self validIdentifier:palId]) { [self reject:reject message:@"Invalid palId"]; return; }
    NSString *path = [self pathFor:palId suffix:@".json"];
    NSString *json = [NSString stringWithContentsOfFile:path encoding:NSUTF8StringEncoding error:nil];
    resolve(json);
  });
}

RCT_EXPORT_METHOD(writeKnowledge:(NSString *)palId json:(NSString *)json resolver:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject) {
  dispatch_async(self.queue, ^{
    if (![self validIdentifier:palId] || !json.length) { [self reject:reject message:@"Invalid knowledge arguments"]; return; }
    NSData *data = [json dataUsingEncoding:NSUTF8StringEncoding];
    if (![NSJSONSerialization JSONObjectWithData:data options:0 error:nil] || ![self writeData:data atomicallyTo:[self pathFor:palId suffix:@".json"]]) {
      [self reject:reject message:@"Unable to persist knowledge"]; return;
    }
    resolve(nil);
  });
}

RCT_EXPORT_METHOD(removeKnowledge:(NSString *)palId resolver:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject) {
  dispatch_async(self.queue, ^{
    if (![self validIdentifier:palId]) { [self reject:reject message:@"Invalid palId"]; return; }
    NSFileManager *fm = NSFileManager.defaultManager;
    for (NSString *suffix in @[@".json", @".tvim", @".ids.json"]) {
      NSString *path = [self pathFor:palId suffix:suffix];
      if (![fm fileExistsAtPath:path]) continue;
      NSError *error = nil;
      if (![fm removeItemAtPath:path error:&error]) { [self reject:reject message:error.localizedDescription ?: @"Unable to remove knowledge index"]; return; }
    }
    resolve(nil);
  });
}

RCT_EXPORT_METHOD(verifyModel:(NSString *)path sha256:(NSString *)expected resolver:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject) {
  dispatch_async(self.queue, ^{
    NSFileHandle *file = [NSFileHandle fileHandleForReadingAtPath:path];
    if (!file || expected.length != CC_SHA256_DIGEST_LENGTH * 2) { [file closeFile]; resolve(@NO); return; }
    CC_SHA256_CTX ctx; CC_SHA256_Init(&ctx); BOOL valid = YES;
    while (valid) {
      NSData *chunk = [file readDataOfLength:1024 * 1024];
      if (!chunk.length) break;
      CC_SHA256_Update(&ctx, chunk.bytes, (CC_LONG)chunk.length);
    }
    unsigned char digest[CC_SHA256_DIGEST_LENGTH]; CC_SHA256_Final(digest, &ctx); [file closeFile];
    NSMutableString *actual = [NSMutableString stringWithCapacity:64];
    for (unsigned char byte : digest) [actual appendFormat:@"%02x", byte];
    resolve(@([actual.lowercaseString isEqualToString:expected.lowercaseString]));
  });
}

RCT_EXPORT_METHOD(hashText:(NSString *)text resolver:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject) {
  dispatch_async(self.queue, ^{
    NSData *data = [text ?: @"" dataUsingEncoding:NSUTF8StringEncoding];
    unsigned char digest[CC_SHA256_DIGEST_LENGTH];
    CC_SHA256(data.bytes, (CC_LONG)data.length, digest);
    NSMutableString *hex = [NSMutableString stringWithCapacity:CC_SHA256_DIGEST_LENGTH * 2];
    for (unsigned char byte : digest) [hex appendFormat:@"%02x", byte];
    resolve(hex);
  });
}

RCT_EXPORT_METHOD(buildIndex:(NSString *)palId ids:(NSArray<NSString *> *)ids vectors:(NSString *)vectorsJSON resolver:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject) {
  os_log(OS_LOG_DEFAULT, "RAG buildIndex method entry for %{public}@", palId);
  dispatch_async(self.queue, ^{
    NSError *vectorsError = nil;
    NSData *vectorsData = [vectorsJSON dataUsingEncoding:NSUTF8StringEncoding];
    id parsedVectors = vectorsData ? [NSJSONSerialization JSONObjectWithData:vectorsData options:0 error:&vectorsError] : nil;
    NSArray<NSArray<NSNumber *> *> *vectors = [parsedVectors isKindOfClass:NSArray.class] ? parsedVectors : nil;
    os_log(OS_LOG_DEFAULT, "RAG buildIndex JSON parsed for %{public}@ (valid=%{public}@ count=%lu)", palId, vectors ? @"yes" : @"no", (unsigned long)vectors.count);
    os_log(OS_LOG_DEFAULT, "RAG buildIndex started for %{public}@ with %lu vectors", palId, (unsigned long)ids.count);
    if (![self validIdentifier:palId] || ids.count == 0 || ids.count != vectors.count) { [self reject:reject message:@"Invalid index arguments"]; return; }
    if (![vectors.firstObject isKindOfClass:NSArray.class]) { [self reject:reject message:@"Vectors must be arrays"]; return; }
    NSUInteger dim = vectors.firstObject.count; if (!dim || dim > 1024 || dim % 8) { [self reject:reject message:@"TurboVec requires a non-zero dimension divisible by 8"]; return; }
    std::vector<float> values; values.reserve(ids.count * dim);
    for (NSUInteger row = 0; row < ids.count; row++) {
      id vector = vectors[row]; if (![vector isKindOfClass:NSArray.class] || [vector count] != dim) { [self reject:reject message:@"Invalid or duplicate index id/vector"]; return; }
      for (id number in vector) { if (![number isKindOfClass:NSNumber.class]) { [self reject:reject message:@"Vectors must be finite"]; return; } float value = [number floatValue]; if (!isfinite(value)) { [self reject:reject message:@"Vectors must be finite"]; return; } values.push_back(value); }
    }
    os_log(OS_LOG_DEFAULT, "RAG buildIndex vectors validated for %{public}@ (count=%lu dimension=%lu)", palId, (unsigned long)ids.count, (unsigned long)dim);
    NSString *buildError = nil;
    if (![self persistIndexFor:palId ids:ids dimension:dim values:values error:&buildError]) { [self reject:reject message:buildError ?: @"TurboVec index build failed"]; return; }
    os_log(OS_LOG_DEFAULT, "RAG buildIndex completed for %{public}@", palId);
    resolve(nil);
  });
}

RCT_EXPORT_METHOD(buildIndexBase64:(NSString *)palId ids:(NSArray<NSString *> *)ids vectorsBase64:(NSString *)vectorsBase64 count:(nonnull NSNumber *)count dimension:(nonnull NSNumber *)dimension resolver:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject) {
  os_log(OS_LOG_DEFAULT, "RAG buildIndexBase64 method entry for %{public}@", palId);
  dispatch_async(self.queue, ^{
    NSUInteger vectorCount = count.unsignedIntegerValue;
    NSUInteger dim = dimension.unsignedIntegerValue;
    if (![self validIdentifier:palId] || ![vectorsBase64 isKindOfClass:NSString.class] || !ids.count || vectorCount != ids.count || vectorCount > static_cast<NSUInteger>(std::numeric_limits<int>::max()) || !dim || dim > 1024 || dim % 8 || vectorCount > NSUIntegerMax / dim || vectorCount * dim > NSUIntegerMax / sizeof(float)) {
      [self reject:reject message:@"Invalid index arguments"]; return;
    }
    NSData *payload = [[NSData alloc] initWithBase64EncodedString:vectorsBase64 options:NSDataBase64DecodingIgnoreUnknownCharacters];
    NSUInteger valueCount = vectorCount * dim;
    if (!payload || payload.length != valueCount * sizeof(float)) { [self reject:reject message:@"Invalid Float32 vector payload"]; return; }
    os_log(OS_LOG_DEFAULT, "RAG buildIndexBase64 decoded %{public}@ vectors=%lu dimension=%lu bytes=%lu", palId, (unsigned long)vectorCount, (unsigned long)dim, (unsigned long)payload.length);
    std::vector<float> values; values.resize(valueCount);
    const uint8_t *bytes = (const uint8_t *)payload.bytes;
    for (NSUInteger i = 0; i < valueCount; i++) {
      uint32_t bits = ((uint32_t)bytes[i * 4]) | ((uint32_t)bytes[i * 4 + 1] << 8) | ((uint32_t)bytes[i * 4 + 2] << 16) | ((uint32_t)bytes[i * 4 + 3] << 24);
      float value;
      memcpy(&value, &bits, sizeof(value));
      if (!isfinite(value)) { [self reject:reject message:@"Vectors must be finite"]; return; }
      values[i] = value;
    }
    NSString *buildError = nil;
    if (![self persistIndexFor:palId ids:ids dimension:dim values:values error:&buildError]) { [self reject:reject message:buildError ?: @"TurboVec index build failed"]; return; }
    os_log(OS_LOG_DEFAULT, "RAG buildIndexBase64 completed for %{public}@", palId);
    resolve(nil);
  });
}

RCT_EXPORT_METHOD(searchIndex:(NSString *)palId vector:(NSArray<NSNumber *> *)vector candidateIds:(NSArray<NSString *> *)candidateIds limit:(nonnull NSNumber *)limit resolver:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject) {
  dispatch_async(self.queue, ^{
    if (![self validIdentifier:palId] || limit.integerValue <= 0) { [self reject:reject message:@"Invalid search arguments"]; return; }
    NSData *mappingData = [NSData dataWithContentsOfFile:[self pathFor:palId suffix:@".ids.json"]];
    NSError *mappingError = nil;
    id parsedMapping = mappingData ? [NSJSONSerialization JSONObjectWithData:mappingData options:0 error:&mappingError] : nil;
    if (![parsedMapping isKindOfClass:NSDictionary.class]) { [self reject:reject message:mappingError.localizedDescription ?: @"Missing or corrupt index mapping"]; return; }
    NSDictionary *mapping = (NSDictionary *)parsedMapping;
    id rawIds = mapping[@"ids"]; id rawDimension = mapping[@"dimension"];
    if (![rawIds isKindOfClass:NSArray.class] || ![rawIds count] || ![rawDimension isKindOfClass:NSNumber.class]) { [self reject:reject message:@"Missing or corrupt index mapping"]; return; }
    NSArray *ids = (NSArray *)rawIds; NSUInteger dim = [rawDimension unsignedIntegerValue];
    if (!dim || dim > 1024 || dim % 8 || vector.count != dim) { [self reject:reject message:@"Index mapping dimension does not match query"]; return; }
    NSMutableDictionary *lookup = [NSMutableDictionary dictionaryWithCapacity:ids.count];
    for (NSUInteger i = 0; i < ids.count; i++) {
      if (![ids[i] isKindOfClass:NSString.class] || ![(NSString *)ids[i] length] || lookup[ids[i]]) { [self reject:reject message:@"Invalid or duplicate index mapping id"]; return; }
      lookup[ids[i]] = @(i);
    }
    std::vector<uint64_t> allowed; for (NSString *candidate in candidateIds) { NSNumber *mapped = lookup[candidate]; if (mapped) allowed.push_back(mapped.unsignedLongLongValue); }
    std::vector<float> query; for (NSNumber *number in vector) { float value = number.floatValue; if (!isfinite(value)) { [self reject:reject message:@"Query vector must be finite"]; return; } query.push_back(value); }
    std::unique_ptr<ggml_vec_index_t, decltype(&ggml_vec_index_free)> index(ggml_vec_index_load([self pathFor:palId suffix:@".tvim"].fileSystemRepresentation), ggml_vec_index_free);
    if (!index) { [self reject:reject message:@"Missing or corrupt TurboVec snapshot"]; return; }
    if (ggml_vec_index_dim(index.get()) != (int)dim) { [self reject:reject message:@"TurboVec snapshot dimension does not match index mapping"]; return; }
    if (allowed.empty()) { resolve(@[]); return; }
    int k = (int)std::min<NSInteger>(limit.integerValue, allowed.size()); std::vector<float> scores(k); std::vector<uint64_t> resultIds(k);
    if (ggml_vec_index_search_filtered(index.get(), query.data(), 1, k, allowed.data(), (int)allowed.size(), scores.data(), resultIds.data()) != GGML_VEC_INDEX_OK) { [self reject:reject message:@"TurboVec search failed"]; return; }
    NSMutableArray *result = [NSMutableArray arrayWithCapacity:k];
    for (int i = 0; i < k; i++) {
      if (resultIds[i] != UINT64_MAX && resultIds[i] < ids.count) [result addObject:@{ @"id": ids[resultIds[i]], @"score": @(scores[i]) }];
    }
    resolve(result);
  });
}
@end
