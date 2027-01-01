/* When the display under the player's window refreshes, for `pacing.blood`. The display link runs on
 * its own thread, because the main one is busy emulating and drawing. */
#import <AppKit/AppKit.h>
#import <QuartzCore/QuartzCore.h>
#import <objc/runtime.h>
#include <math.h>
#include <stdatomic.h>
#include <stdint.h>

/* The period is measured over up to this many refreshes, so that one late timestamp hardly moves it. */
#define SPAN 1200
/* Regular refreshes needed before the period is given out. */
#define STABLE 30

static _Atomic uint64_t refreshed_at, period_ns, shown_after;

/* Blood's own layer, which also notes how long each frame takes from being drawn to being seen. */
@interface GLTimedLayer : CAMetalLayer
@end

@implementation GLTimedLayer
- (id<CAMetalDrawable>)nextDrawable {
    double asked = CACurrentMediaTime();
    id<CAMetalDrawable> drawable = [super nextDrawable];
    [drawable addPresentedHandler:^(id<MTLDrawable> shown) {
        /* 0 if it never was. */
        if (shown.presentedTime > 0) atomic_store(&shown_after, (uint64_t)(fmax(shown.presentedTime - asked, 0) * 1e9));
    }];
    return drawable;
}
@end

static void time_frames(CALayer *layer) {
    if (layer.class == CAMetalLayer.class) object_setClass(layer, GLTimedLayer.class);
    for (CALayer *inner in layer.sublayers) time_frames(inner);
}

@interface GLDisplayClock : NSObject
@property(nonatomic, weak) NSWindow *window;
@end

@implementation GLDisplayClock {
    double last, start;
    int refreshes, regular;
}
- (void)refreshed:(CADisplayLink *)link {
    double at = link.timestamp, gap = at - last, before = last;
    if (gap <= 0) return;
    last = at;
    atomic_store(&refreshed_at, (uint64_t)(at * 1e9));
    double period = refreshes ? (before - start) / refreshes : 0;
    double passed = period > 0 ? round(gap / period) : 0;
    /* A pause or another display: measure again. */
    if (passed < 1 || passed > 3 || fabs(gap / period - passed) > 0.25) {
        bool first = before == 0 || gap > 0.1;
        start = first ? at : before;
        refreshes = first ? 0 : 1;
        regular = 0;
        atomic_store(&period_ns, 0);
        return;
    }
    refreshes += (int)passed;
    regular++;
    period = (at - start) / refreshes;
    if (refreshes > SPAN) {
        refreshes = SPAN / 2;
        start = at - refreshes * period;
    }
    if (regular >= STABLE) atomic_store(&period_ns, (uint64_t)(period * 1e9));
}
- (void)add:(CADisplayLink *)link { [link addToRunLoop:[NSRunLoop currentRunLoop] forMode:NSDefaultRunLoopMode]; }
- (void)run {
    @autoreleasepool {
        [[NSRunLoop currentRunLoop] addPort:[NSPort port] forMode:NSDefaultRunLoopMode];
        [[NSRunLoop currentRunLoop] run];
    }
}
@end

/* Follows the key window from the first call on. Call from the main thread. */
static void follow(void) {
    static GLDisplayClock *clock;
    static NSThread *thread;
    static CADisplayLink *link;
    static id<NSObject> playing;
    if (!NSThread.isMainThread) return;
    NSWindow *window = NSApp.keyWindow;
    if (!window && !clock.window) window = NSApp.windows.firstObject;
    /* Without this, the system wakes the player late to save power after a few minutes untouched. */
    if (!playing) playing = [NSProcessInfo.processInfo beginActivityWithOptions:NSActivityUserInitiatedAllowingIdleSystemSleep | NSActivityLatencyCritical reason:@"Playing a game"];
    if (!window || clock.window == window) return;
    if (!thread) {
        clock = [GLDisplayClock new];
        thread = [[NSThread alloc] initWithTarget:clock selector:@selector(run) object:nil];
        thread.name = @"Display clock";
        thread.qualityOfService = NSQualityOfServiceUserInteractive;
        [thread start];
    }
    time_frames(window.contentView.layer);
    [link invalidate];
    clock.window = window;
    link = [window displayLinkWithTarget:clock selector:@selector(refreshed:)];
    [clock performSelector:@selector(add:) onThread:thread withObject:link waitUntilDone:NO];
}

uint64_t gl_display_refreshed_at(void) { follow(); return atomic_load(&refreshed_at); }
uint64_t gl_display_period(void) { return atomic_load(&period_ns); }
/* How long the latest frame to be seen took from being drawn, or 0 before the first. */
uint64_t gl_display_shown_after(void) { return atomic_load(&shown_after); }
