// hidpi <width> <height>: a screen of that many points at two pixels a point, made the main one. It is there as long as this program runs.
#import <AppKit/AppKit.h>
@interface CGVirtualDisplayDescriptor : NSObject
@property(nonatomic) unsigned int vendorID, productID, serialNum, maxPixelsWide, maxPixelsHigh;
@property(strong, nonatomic) NSString *name;
@property(nonatomic) CGSize sizeInMillimeters;
@property(nonatomic) CGPoint redPrimary, greenPrimary, bluePrimary, whitePoint;
@property(strong, nonatomic) id queue;
@end
@interface CGVirtualDisplayMode : NSObject
- (id)initWithWidth:(unsigned int)width height:(unsigned int)height refreshRate:(double)rate;
@end
@interface CGVirtualDisplaySettings : NSObject
@property(strong, nonatomic) NSArray *modes;
@property(nonatomic) unsigned int hiDPI;
@end
@interface CGVirtualDisplay : NSObject
@property(readonly, nonatomic) unsigned int displayID;
- (id)initWithDescriptor:(id)descriptor;
- (BOOL)applySettings:(id)settings;
@end
int main(int count, char **words) { @autoreleasepool {
  unsigned int width = atoi(words[1]), height = atoi(words[2]);
  setvbuf(stdout, NULL, _IONBF, 0);
  CGDirectDisplayID old = CGMainDisplayID();
  CGVirtualDisplayDescriptor *d = [[NSClassFromString(@"CGVirtualDisplayDescriptor") alloc] init];
  d.queue = dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0); d.name = @"Fine";
  d.whitePoint = CGPointMake(0.3127, 0.3290); d.redPrimary = CGPointMake(0.64, 0.33); d.greenPrimary = CGPointMake(0.30, 0.60); d.bluePrimary = CGPointMake(0.15, 0.06);
  d.maxPixelsWide = 2 * width; d.maxPixelsHigh = 2 * height; d.sizeInMillimeters = CGSizeMake(290, 181); d.serialNum = 7; d.productID = 1; d.vendorID = 505;
  CGVirtualDisplay *v = [[NSClassFromString(@"CGVirtualDisplay") alloc] initWithDescriptor:d];
  CGVirtualDisplaySettings *s = [[NSClassFromString(@"CGVirtualDisplaySettings") alloc] init];
  s.hiDPI = 1; s.modes = @[[[NSClassFromString(@"CGVirtualDisplayMode") alloc] initWithWidth:width height:height refreshRate:60]];
  if (!v || ![v applySettings:s]) { printf("no second screen\n"); return 1; }
  sleep(3);
  CGDisplayConfigRef c; CGBeginDisplayConfiguration(&c);
  CGConfigureDisplayOrigin(c, v.displayID, 0, 0); CGConfigureDisplayOrigin(c, old, width, 0);
  CGError e = CGCompleteDisplayConfiguration(c, kCGConfigureForSession); sleep(2);
  CGDisplayModeRef m = CGDisplayCopyDisplayMode(v.displayID);
  printf("screen %u error %d main %d points %zu x %zu pixels %zu x %zu\n", v.displayID, e, CGMainDisplayID() == v.displayID,
    CGDisplayModeGetWidth(m), CGDisplayModeGetHeight(m), CGDisplayModeGetPixelWidth(m), CGDisplayModeGetPixelHeight(m));
  dispatch_main();
} }
