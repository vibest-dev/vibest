// A virtual display of <width> x <height> points at <scale>x as the main display until stopped.
#import <AppKit/AppKit.h>

@interface CGVirtualDisplayDescriptor : NSObject
@property(strong) dispatch_queue_t queue;
@property(strong) NSString *name;
@property unsigned int maxPixelsWide, maxPixelsHigh, productID, vendorID, serialNum;
@property CGSize sizeInMillimeters;
@property CGPoint redPrimary, greenPrimary, bluePrimary, whitePoint;
@end
@interface CGVirtualDisplayMode : NSObject
- (instancetype)initWithWidth:(unsigned int)w height:(unsigned int)h refreshRate:(double)r;
@end
@interface CGVirtualDisplaySettings : NSObject
@property(strong) NSArray *modes;
@property unsigned int hiDPI;
@end
@interface CGVirtualDisplay : NSObject
- (instancetype)initWithDescriptor:(CGVirtualDisplayDescriptor *)d;
- (BOOL)applySettings:(CGVirtualDisplaySettings *)s;
@property(readonly) unsigned int displayID;
@end

static void dump_modes(CGDirectDisplayID which) {
  NSArray *all = CFBridgingRelease(CGDisplayCopyAllDisplayModes(
      which, (__bridge CFDictionaryRef)@{(id)kCGDisplayShowDuplicateLowResolutionModes : @YES}));
  for (id one in all) {
    CGDisplayModeRef m = (__bridge CGDisplayModeRef)one;
    printf("  display %u: %zu x %zu points, %zu x %zu pixels, %.1f Hz\n",
           which, CGDisplayModeGetWidth(m), CGDisplayModeGetHeight(m),
           CGDisplayModeGetPixelWidth(m), CGDisplayModeGetPixelHeight(m),
           CGDisplayModeGetRefreshRate(m));
  }
}

int main(int argc, char **argv) {
  @autoreleasepool {
    setvbuf(stdout, NULL, _IOLBF, 0);
    unsigned width = argc > 1 ? (unsigned)atoi(argv[1]) : 1440;
    unsigned height = argc > 2 ? (unsigned)atoi(argv[2]) : 900;
    unsigned scale = argc > 3 ? (unsigned)atoi(argv[3]) : 2;
    CGDirectDisplayID old = CGMainDisplayID();
    printf("initial main=%u\n", old);
    dump_modes(old);
    CGVirtualDisplayDescriptor *d = [CGVirtualDisplayDescriptor new];
    d.queue = dispatch_get_main_queue();
    d.name = @"DrawingSwitchesTrial";
    d.whitePoint = CGPointMake(0.3127, 0.3290);
    d.redPrimary = CGPointMake(0.64, 0.33);
    d.greenPrimary = CGPointMake(0.30, 0.60);
    d.bluePrimary = CGPointMake(0.15, 0.06);
    d.maxPixelsWide = width * scale;
    d.maxPixelsHigh = height * scale;
    d.sizeInMillimeters = CGSizeMake(330, 206);
    d.productID = 0x1234;
    d.vendorID = 0x3456;
    d.serialNum = scale;
    CGVirtualDisplay *display = [[CGVirtualDisplay alloc] initWithDescriptor:d];
    CGVirtualDisplaySettings *s = [CGVirtualDisplaySettings new];
    s.hiDPI = scale > 1 ? 1 : 0;
    s.modes = @[ [[CGVirtualDisplayMode alloc] initWithWidth:width height:height refreshRate:60] ];
    BOOL ok = display && [display applySettings:s];
    printf("applied=%d id=%u req=%ux%u@%ux\n", ok, display.displayID, width, height, scale);
    [NSRunLoop.mainRunLoop runUntilDate:[NSDate dateWithTimeIntervalSinceNow:3]];
    if (ok) {
      dump_modes(display.displayID);
      CGDisplayConfigRef change;
      CGBeginDisplayConfiguration(&change);
      CGConfigureDisplayOrigin(change, display.displayID, 0, 0);
      CGConfigureDisplayOrigin(change, old, (int)width, 0);
      CGError err = CGCompleteDisplayConfiguration(change, kCGConfigureForSession);
      printf("main_err=%d is_main=%d\n", err, CGMainDisplayID() == display.displayID);
      [NSRunLoop.mainRunLoop runUntilDate:[NSDate dateWithTimeIntervalSinceNow:2]];
    }
    CGDisplayModeRef cur = CGDisplayCopyDisplayMode(CGMainDisplayID());
    printf("MAIN points=%zu x %zu pixels=%zu x %zu hz=%.1f\n",
           CGDisplayModeGetWidth(cur), CGDisplayModeGetHeight(cur),
           CGDisplayModeGetPixelWidth(cur), CGDisplayModeGetPixelHeight(cur),
           CGDisplayModeGetRefreshRate(cur));
    for (NSScreen *one in NSScreen.screens) {
      printf("screen frame=%s scale=%g\n", NSStringFromRect(one.frame).UTF8String, one.backingScaleFactor);
    }
    puts("ready");
    [NSRunLoop.mainRunLoop run];
  }
}
