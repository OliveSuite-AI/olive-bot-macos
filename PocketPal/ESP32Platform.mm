#import <CoreBluetooth/CoreBluetooth.h>
#import <React/React-Core-umbrella.h>

static NSString * const kName = @"TurtleFace";
static NSString * const kService = @"6e400001-b5a3-f393-e0a9-e50e24dcca9e";
static NSString * const kRx = @"6e400002-b5a3-f393-e0a9-e50e24dcca9e";
static NSString * const kTx = @"6e400003-b5a3-f393-e0a9-e50e24dcca9e";

@interface ESP32Platform : RCTEventEmitter <RCTBridgeModule, CBCentralManagerDelegate, CBPeripheralDelegate>
@property CBCentralManager *central;
@property CBPeripheral *peripheral;
@property CBCharacteristic *rx;
@property CBCharacteristic *tx;
@property RCTPromiseResolveBlock resolve;
@property RCTPromiseRejectBlock reject;
@property NSString *payload;
@property NSString *lastIP;
@property NSData *payloadData;
@property NSUInteger payloadOffset;
@property NSTimer *timeout;
@property BOOL notificationsReady;
@property NSMutableString *notificationBuffer;
@end

@implementation ESP32Platform
RCT_EXPORT_MODULE(ESP32Platform)
+ (BOOL)requiresMainQueueSetup { return YES; }
- (dispatch_queue_t)methodQueue { return dispatch_get_main_queue(); }
- (NSArray *)supportedEvents { return @[@"ESP32Status"]; }
- (void)emit:(NSString *)state ip:(NSString *)ip { [self sendEventWithName:@"ESP32Status" body:@{ @"state": state ?: @"", @"ip": ip ?: @"" }]; }
- (void)fail:(NSString *)code message:(NSString *)message { RCTPromiseRejectBlock reject = self.reject; self.resolve = nil; self.reject = nil; self.payload = nil; self.payloadData = nil; [self.timeout invalidate]; [self.central stopScan]; if (reject) reject(code, message, nil); [self emit:@"error" ip:self.lastIP]; }
- (void)finish:(NSDictionary *)result { RCTPromiseResolveBlock resolve = self.resolve; self.resolve = nil; self.reject = nil; self.payload = nil; self.payloadData = nil; [self.timeout invalidate]; [self.central stopScan]; if (resolve) resolve(result); }
RCT_REMAP_METHOD(provisionESP32, provision:(NSString *)ssid password:(NSString *)password llmUrl:(NSString *)llmUrl token:(NSString *)token model:(NSString *)model resolver:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject) {
  if (!ssid.length || !password.length || !llmUrl.length) { reject(@"INVALID_ARGUMENT", @"Wi-Fi name, password, and LAN LLM URL are required", nil); return; }
  self.resolve = resolve; self.reject = reject; self.lastIP = @"";
  self.rx = nil; self.tx = nil; self.peripheral = nil; self.notificationsReady = NO; self.notificationBuffer = [NSMutableString string];
  NSDictionary *json = @{ @"ssid": ssid, @"pass": password, @"llm": [llmUrl stringByTrimmingCharactersInSet:[NSCharacterSet characterSetWithCharactersInString:@"/"]], @"model": model.length ? model : @"local", @"token": token ?: @"" };
  NSData *data = [NSJSONSerialization dataWithJSONObject:json options:0 error:nil]; self.payloadData = data; self.payload = [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding]; self.payloadOffset = 0;
  self.central = [[CBCentralManager alloc] initWithDelegate:self queue:dispatch_get_main_queue()];
  self.timeout = [NSTimer scheduledTimerWithTimeInterval:45 repeats:NO block:^(__unused NSTimer *timer) { [self fail:@"ESP32_TIMEOUT" message:@"Timed out waiting for TurtleFace BLE provisioning."]; }];
}
RCT_EXPORT_METHOD(connectESP32:(NSString *)host resolver:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject) { if (!host.length) { reject(@"INVALID_ARGUMENT", @"ESP32 host is required", nil); return; } resolve(@{ @"id": @"turtleface", @"host": host, @"ipAddress": host, @"display": @"ssd1306_128x64" }); }
RCT_EXPORT_METHOD(disconnectESP32:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject) { if (self.peripheral) [self.central cancelPeripheralConnection:self.peripheral]; self.peripheral = nil; resolve(nil); }
- (void)centralManagerDidUpdateState:(CBCentralManager *)central { if (central.state == CBManagerStatePoweredOn) [central scanForPeripheralsWithServices:nil options:@{CBCentralManagerScanOptionAllowDuplicatesKey:@NO}]; else if (central.state != CBManagerStateUnknown) [self fail:@"BLUETOOTH_UNAVAILABLE" message:@"Turn on Bluetooth to connect TurtleFace."]; }
- (void)centralManager:(CBCentralManager *)central didDiscoverPeripheral:(CBPeripheral *)peripheral advertisementData:(NSDictionary *)data RSSI:(NSNumber *)RSSI { NSString *name = peripheral.name ?: data[CBAdvertisementDataLocalNameKey]; if ([name isEqualToString:kName] || [name.lowercaseString containsString:@"turtleface"]) { [central stopScan]; self.peripheral = peripheral; peripheral.delegate = self; [central connectPeripheral:peripheral options:nil]; [self emit:@"connecting" ip:nil]; } }
- (void)centralManager:(CBCentralManager *)central didConnectPeripheral:(CBPeripheral *)peripheral { [self emit:@"connected" ip:nil]; [peripheral discoverServices:@[[CBUUID UUIDWithString:kService]]]; }
- (void)centralManager:(CBCentralManager *)central didFailToConnectPeripheral:(CBPeripheral *)peripheral error:(NSError *)error { [self fail:@"BLE_CONNECT_FAILED" message:error.localizedDescription ?: @"Could not connect to TurtleFace over Bluetooth."]; }
- (void)centralManager:(CBCentralManager *)central didDisconnectPeripheral:(CBPeripheral *)peripheral error:(NSError *)error {
  if (self.resolve || self.reject) {
    [self fail:@"BLE_DISCONNECTED" message:error.localizedDescription ?: @"TurtleFace disconnected before provisioning completed."];
  } else {
    [self emit:@"disconnected" ip:self.lastIP];
  }
}
- (void)peripheral:(CBPeripheral *)peripheral didDiscoverServices:(NSError *)error { if (error) { [self fail:@"BLE_SERVICE_FAILED" message:error.localizedDescription]; return; } for (CBService *service in peripheral.services) if ([service.UUID.UUIDString.lowercaseString isEqual:kService]) [peripheral discoverCharacteristics:@[[CBUUID UUIDWithString:kRx], [CBUUID UUIDWithString:kTx]] forService:service]; }
- (void)writeNextChunk { if (!self.notificationsReady || !self.rx || !self.payloadData) return; if (self.payloadOffset >= self.payloadData.length) return; const NSUInteger maxBytes = 20; NSUInteger end = MIN(self.payloadData.length, self.payloadOffset + maxBytes); while (end > self.payloadOffset && end < self.payloadData.length && (((const uint8_t *)self.payloadData.bytes)[end] & 0xc0) == 0x80) end--; if (end == self.payloadOffset) end = MIN(self.payloadData.length, self.payloadOffset + maxBytes); NSData *chunk = [self.payloadData subdataWithRange:NSMakeRange(self.payloadOffset, end - self.payloadOffset)]; self.payloadOffset = end; CBCharacteristicWriteType type = (self.rx.properties & CBCharacteristicPropertyWrite) ? CBCharacteristicWriteWithResponse : CBCharacteristicWriteWithoutResponse; [self.peripheral writeValue:chunk forCharacteristic:self.rx type:type]; if (type == CBCharacteristicWriteWithoutResponse) dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 10 * NSEC_PER_MSEC), dispatch_get_main_queue(), ^{ [self writeNextChunk]; }); }
- (void)peripheral:(CBPeripheral *)peripheral didDiscoverCharacteristicsForService:(CBService *)service error:(NSError *)error { if (error) { [self fail:@"BLE_CHARACTERISTIC_FAILED" message:error.localizedDescription]; return; } for (CBCharacteristic *c in service.characteristics) { if ([c.UUID.UUIDString.lowercaseString isEqual:kRx]) self.rx = c; if ([c.UUID.UUIDString.lowercaseString isEqual:kTx]) self.tx = c; } if (self.rx && self.tx) { [peripheral setNotifyValue:YES forCharacteristic:self.tx]; [self emit:@"provisioning" ip:nil]; dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 200 * NSEC_PER_MSEC), dispatch_get_main_queue(), ^{ self.notificationsReady = YES; [self writeNextChunk]; }); } }
- (void)peripheral:(CBPeripheral *)peripheral didWriteValueForCharacteristic:(CBCharacteristic *)characteristic error:(NSError *)error { if (error) { [self fail:@"BLE_WRITE_FAILED" message:error.localizedDescription]; return; } if (characteristic == self.rx) [self writeNextChunk]; }
- (void)peripheral:(CBPeripheral *)peripheral didUpdateValueForCharacteristic:(CBCharacteristic *)characteristic error:(NSError *)error {
  if (error) { [self fail:@"BLE_NOTIFY_FAILED" message:error.localizedDescription]; return; }
  NSString *raw = [[NSString alloc] initWithData:characteristic.value encoding:NSUTF8StringEncoding];
  if (!raw.length) return;
  [self.notificationBuffer appendString:raw];
  while (self.notificationBuffer.length) {
    NSRange newline = [self.notificationBuffer rangeOfString:@"\n"];
    NSString *candidate = newline.location == NSNotFound ? self.notificationBuffer : [self.notificationBuffer substringToIndex:newline.location];
    NSData *candidateData = [candidate dataUsingEncoding:NSUTF8StringEncoding];
    NSDictionary *msg = [NSJSONSerialization JSONObjectWithData:candidateData options:0 error:nil];
    if (!msg) {
      if (newline.location == NSNotFound) break;
      [self.notificationBuffer deleteCharactersInRange:NSMakeRange(0, newline.location + 1)];
      continue;
    }
    [self.notificationBuffer deleteCharactersInRange:NSMakeRange(0, newline.location == NSNotFound ? self.notificationBuffer.length : newline.location + 1)];
    NSString *state = msg[@"state"]; NSString *ip = msg[@"ip"]; if (ip.length) self.lastIP = ip; [self emit:state ip:self.lastIP];
    if ([state isEqualToString:@"llm_ok"] || [state isEqualToString:@"saved"]) { NSDictionary *result = @{ @"id": @"turtleface", @"host": self.lastIP ?: @"", @"ipAddress": self.lastIP ?: @"", @"display": @"ssd1306_128x64" }; [self finish:result]; return; }
    if ([state isEqualToString:@"wifi_fail"] || [state isEqualToString:@"llm_fail"] || [state isEqualToString:@"json_fail"] || [state isEqualToString:@"overflow"] || [state isEqualToString:@"need_ssid"]) { [self fail:@"ESP32_PROVISION_FAILED" message:[NSString stringWithFormat:@"TurtleFace reported %@.", state]]; return; }
  }
}
@end
