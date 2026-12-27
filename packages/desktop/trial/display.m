// A display of 1440 x 900 points at the given scale, as the main one, until it is stopped. CGVirtualDisplay has no public header.
#import <AppKit/AppKit.h>

@interface CGVirtualDisplayDescriptor : NSObject
@property(strong) dispatch_queue_t queue;
@property(strong) NSString *name;
@property unsigned int maxPixelsWide, maxPixelsHigh, productID, vendorID, serialNum;
@property CGSize sizeInMillimeters;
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

static void modes(CGDirectDisplayID which) {
  NSArray *all = CFBridgingRelease(CGDisplayCopyAllDisplayModes(which, (__bridge CFDictionaryRef)@{(id)kCGDisplayShowDuplicateLowResolutionModes : @YES}));
  for (id one in all) {
    CGDisplayModeRef m = (__bridge CGDisplayModeRef)one;
    printf("  display %u: %zu x %zu points, %zu x %zu pixels\n", which, CGDisplayModeGetWidth(m), CGDisplayModeGetHeight(m),
           CGDisplayModeGetPixelWidth(m), CGDisplayModeGetPixelHeight(m));
  }
}

int main(int argc, char **argv) {
  @autoreleasepool {
    setvbuf(stdout, NULL, _IOLBF, 0);
    unsigned scale = argc > 1 ? atoi(argv[1]) : 2;
    CGDirectDisplayID old = CGMainDisplayID();
    modes(old);
    CGVirtualDisplayDescriptor *d = [CGVirtualDisplayDescriptor new];
    d.queue = dispatch_get_main_queue();
    d.name = @"Trial";
    d.maxPixelsWide = 1440 * scale;
    d.maxPixelsHigh = 900 * scale;
    d.sizeInMillimeters = CGSizeMake(330, 206);
    d.productID = 0x1234;
    d.vendorID = 0x3456;
    d.serialNum = scale;
    CGVirtualDisplay *display = [[CGVirtualDisplay alloc] initWithDescriptor:d];
    CGVirtualDisplaySettings *s = [CGVirtualDisplaySettings new];
    s.hiDPI = scale > 1;
    s.modes = @[ [[CGVirtualDisplayMode alloc] initWithWidth:1440 height:900 refreshRate:60] ];
    printf("applied: %d, id %u\n", [display applySettings:s], display.displayID);
    [NSRunLoop.mainRunLoop runUntilDate:[NSDate dateWithTimeIntervalSinceNow:3]];
    modes(display.displayID);
    CGDisplayConfigRef change;
    CGBeginDisplayConfiguration(&change);
    CGConfigureDisplayOrigin(change, display.displayID, 0, 0);
    CGConfigureDisplayOrigin(change, old, 1440, 0);
    printf("main: %d\n", CGCompleteDisplayConfiguration(change, kCGConfigureForSession));
    [NSRunLoop.mainRunLoop runUntilDate:[NSDate dateWithTimeIntervalSinceNow:2]];
    for (NSScreen *one in NSScreen.screens) printf("screen %s at %g\n", NSStringFromRect(one.frame).UTF8String, one.backingScaleFactor);
    puts("ready");
    [NSRunLoop.mainRunLoop run];
  }
}
