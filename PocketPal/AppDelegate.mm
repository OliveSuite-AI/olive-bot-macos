#import <Cocoa/Cocoa.h>
#import <React/React-Core-umbrella.h>
#import <CoreText/CoreText.h>
#import "../../src/native-macos/LocalAIRuntimeMacOS.h"

@interface AppDelegate : NSObject <NSApplicationDelegate, RCTBridgeDelegate>
@property(nonatomic, strong) NSWindow *window;
@property(nonatomic, strong) RCTBridge *bridge;
@end
@implementation AppDelegate
- (NSArray<id<RCTBridgeModule>> *)extraModulesForBridge:(RCTBridge *)bridge {
  // Keep the audio runtime available in release/debug app bundles even when
  // the static pod's Objective-C category is not discovered automatically.
  return @[[LocalAIRuntimeMacOS new]];
}

- (void)applicationDidFinishLaunching:(NSNotification *)notification {
  NSMenu *menu = [NSMenu new];
  NSMenuItem *appItem = [NSMenuItem new];
  NSMenu *appMenu = [NSMenu new];
  [appMenu addItemWithTitle:@"About Olive AI" action:@selector(orderFrontStandardAboutPanel:) keyEquivalent:@""];
  [appMenu addItem:NSMenuItem.separatorItem];
  [appMenu addItemWithTitle:@"Hide Olive AI" action:@selector(hide:) keyEquivalent:@"h"];
  [appMenu addItemWithTitle:@"Quit Olive AI" action:@selector(terminate:) keyEquivalent:@"q"];
  appItem.submenu = appMenu; [menu addItem:appItem];
  NSMenuItem *editItem = [NSMenuItem new];
  NSMenu *edit = [[NSMenu alloc] initWithTitle:@"Edit"];
  [edit addItemWithTitle:@"Undo" action:@selector(undo:) keyEquivalent:@"z"];
  [edit addItemWithTitle:@"Cut" action:@selector(cut:) keyEquivalent:@"x"];
  [edit addItemWithTitle:@"Copy" action:@selector(copy:) keyEquivalent:@"c"];
  [edit addItemWithTitle:@"Paste" action:@selector(paste:) keyEquivalent:@"v"];
  [edit addItemWithTitle:@"Select All" action:@selector(selectAll:) keyEquivalent:@"a"];
  editItem.submenu = edit; [menu addItem:editItem];
  NSApp.mainMenu = menu;
  for (NSURL *font in [NSBundle.mainBundle URLsForResourcesWithExtension:@"ttf" subdirectory:nil]) {
  CTFontManagerRegisterFontsForURL((__bridge CFURLRef)font, kCTFontManagerScopeProcess, nullptr);
  }
  // Explicitly register the static-pod module before bridge discovery.
  RCTRegisterModule([LocalAIRuntimeMacOS class]);
  self.bridge = [[RCTBridge alloc] initWithDelegate:self launchOptions:nil];
  RCTRootView *root = [[RCTRootView alloc] initWithBridge:self.bridge moduleName:@"PocketPal" initialProperties:nil];
  root.backgroundColor = NSColor.windowBackgroundColor;
  self.window = [[NSWindow alloc] initWithContentRect:NSMakeRect(0, 0, 1100, 760)
    styleMask:NSWindowStyleMaskTitled | NSWindowStyleMaskClosable | NSWindowStyleMaskMiniaturizable | NSWindowStyleMaskResizable
    backing:NSBackingStoreBuffered defer:NO];
  self.window.title = @"Olive AI";
  self.window.contentMinSize = NSMakeSize(800, 600);
  self.window.contentView = root;
  [self.window setFrameAutosaveName:@"PocketPalMainWindow"];
  [self.window center]; [self.window makeKeyAndOrderFront:nil];
  [NSApp activateIgnoringOtherApps:YES];
  NSLog(@"Olive AI window ready: %@", NSStringFromRect(self.window.frame));
#if DEBUG
  NSString *snapshotPath = NSProcessInfo.processInfo.environment[@"POCKETPAL_STARTUP_SNAPSHOT"];
  if (snapshotPath.length) {
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 3 * NSEC_PER_SEC), dispatch_get_main_queue(), ^{
      NSView *content = self.window.contentView;
      NSLog(@"Olive AI startup: visible=%d, window=%ld, bounds=%@, subviews=%lu, bridgeValid=%d",
            self.window.visible, (long)self.window.windowNumber, NSStringFromRect(content.bounds),
            (unsigned long)content.subviews.count, self.bridge.valid);
      NSBitmapImageRep *bitmap = [content bitmapImageRepForCachingDisplayInRect:content.bounds];
      [content cacheDisplayInRect:content.bounds toBitmapImageRep:bitmap];
      NSData *png = [bitmap representationUsingType:NSBitmapImageFileTypePNG properties:@{}];
      [png writeToFile:snapshotPath atomically:YES];
    });
  }
#endif
}
- (NSURL *)sourceURLForBridge:(RCTBridge *)bridge {
#if DEBUG
  if ([NSProcessInfo.processInfo.environment[@"POCKETPAL_USE_METRO"] isEqualToString:@"1"]) {
    return [[RCTBundleURLProvider sharedSettings] jsBundleURLForBundleRoot:@"index"];
  }
#endif
  return [NSBundle.mainBundle URLForResource:@"main" withExtension:@"jsbundle"];
}
- (BOOL)applicationShouldTerminateAfterLastWindowClosed:(NSApplication *)sender { return YES; }
- (void)applicationWillTerminate:(NSNotification *)notification { [self.bridge invalidate]; }
@end
int main(int argc, const char *argv[]) {
  @autoreleasepool {
    NSApplication *app = NSApplication.sharedApplication;
    // NSApplication's delegate is weak. Keep it alive throughout the run loop,
    // including optimized builds where ARC may release locals after last use.
    __attribute__((objc_precise_lifetime)) AppDelegate *delegate = [AppDelegate new];
    app.delegate = delegate;
    [app setActivationPolicy:NSApplicationActivationPolicyRegular];
    [app run];
  }
  return 0;
}
