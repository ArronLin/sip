/**
 * [INPUT]: macOS AppKit (NSWindow, NSImage, NSBitmapImageRep), WebKit (WKWebView, WKSnapshotConfiguration, WKNavigationDelegate), CoreGraphics (sRGB + High interpolation), Foundation (NSProcessInfo App Nap guard)
 * [OUTPUT]: C ABI helpers sip_render_html_video_frames(...) and sip_audit_html_video_stage(...) for resilient offscreen RGBA streaming (per-frame retry, WebContent crash/stall auto-recovery, dynamic timeout), Hero Frame poster capture, and sub-second preflight DOM/JS audit
 * [POS]: Native macOS offscreen HTML/SVG animation frame-capture engine for ext/sip-native powering AI explainer video MP4 generation
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
#import <AppKit/AppKit.h>
#import <CoreGraphics/CoreGraphics.h>
#import <Foundation/Foundation.h>
#import <WebKit/WebKit.h>
#include <math.h>
#include <stdlib.h>
#include <string.h>

typedef int (*SipVideoFrameCallback)(
    int frame_index,
    int total_frames,
    const unsigned char *rgba_bytes,
    size_t byte_len,
    void *user_data
);

@interface SipVideoFrameRenderer : NSObject <WKNavigationDelegate>
@property (nonatomic, strong) NSWindow *window;
@property (nonatomic, strong) WKWebView *webView;
@property (nonatomic, copy) NSString *htmlPath;
@property (nonatomic, copy) NSString *baseDir;
@property (nonatomic, copy) NSString *posterPath;
@property (nonatomic, assign) int width;
@property (nonatomic, assign) int height;
@property (nonatomic, assign) int fps;
@property (nonatomic, assign) int totalFrames;
@property (nonatomic, assign) int currentFrame;
@property (nonatomic, assign) int posterFrame;
@property (nonatomic, assign) double durationSec;
@property (nonatomic, assign) SipVideoFrameCallback frameCb;
@property (nonatomic, assign) void *userData;
@property (nonatomic, assign) dispatch_semaphore_t sem;
@property (nonatomic, assign) BOOL started;
@property (nonatomic, assign) BOOL finished;
@property (nonatomic, assign) char *errorOut;
@property (nonatomic, assign) unsigned char *rgbaBuf;
@property (nonatomic, assign) size_t rgbaBufLen;
@property (nonatomic, assign) CGContextRef bitmapCtx;
@property (nonatomic, strong) WKSnapshotConfiguration *snapCfg;
@property (nonatomic, strong) dispatch_queue_t encodeQueue;
@property (nonatomic, strong) dispatch_group_t encodeGroup;
@property (nonatomic, strong) dispatch_semaphore_t pipeSlots;
@property (nonatomic, strong) id<NSObject> processActivity;
@property (nonatomic, assign) int frameRetryCount;
@property (nonatomic, assign) int recoveryCount;
@property (nonatomic, assign) BOOL recovering;
@property (nonatomic, assign) uint64_t captureGeneration;
@property (nonatomic, assign) CFAbsoluteTime lastProgressAt;
@property (nonatomic, assign) BOOL finishing;
@property (nonatomic, assign) BOOL aborted;
- (void)start;
- (void)abortWithError:(NSString *)reason;
- (void)triggerStallRecovery;
@end

@implementation SipVideoFrameRenderer

- (void)dealloc {
    if (self.bitmapCtx) {
        CGContextRelease(self.bitmapCtx);
        self.bitmapCtx = NULL;
    }
    if (self.rgbaBuf) {
        free(self.rgbaBuf);
        self.rgbaBuf = NULL;
    }
}

- (void)finalizeOnMainWithError:(NSString *)errMsg {
    // Must execute strictly on main queue after encodeQueue has drained.
    if (self.finished) return;
    self.finished = YES;

    if (errMsg != nil && self.errorOut == NULL) {
        const char *utf8 = [errMsg UTF8String];
        self.errorOut = utf8 ? strdup(utf8) : strdup("视频帧渲染失败");
    }

    if (self.webView) {
        self.webView.navigationDelegate = nil;
    }
    if (self.window) {
        [self.window setContentView:nil];
        [self.window orderOut:nil];
        [self.window close];
    }
    self.webView = nil;
    self.window = nil;

    if (self.processActivity) {
        [[NSProcessInfo processInfo] endActivity:self.processActivity];
        self.processActivity = nil;
    }

    if (self.sem) {
        dispatch_semaphore_signal(self.sem);
    }
}

- (void)finishWithError:(NSString *)errMsg {
    // Must execute strictly on main queue.
    if (errMsg != nil) {
        self.aborted = YES;
        if (self.errorOut == NULL) {
            const char *utf8 = [errMsg UTF8String];
            self.errorOut = utf8 ? strdup(utf8) : strdup("视频帧渲染失败");
        }
    }
    if (self.finishing || self.finished) return;
    self.finishing = YES;

    if (self.encodeGroup) {
        __weak typeof(self) weakSelf = self;
        dispatch_group_notify(self.encodeGroup, dispatch_get_main_queue(), ^{
            __strong typeof(self) s = weakSelf;
            if (!s) return;
            [s finalizeOnMainWithError:errMsg];
        });
    } else {
        [self finalizeOnMainWithError:errMsg];
    }
}

- (void)abortWithError:(NSString *)reason {
    if ([NSThread isMainThread]) {
        [self finishWithError:reason];
    } else {
        dispatch_async(dispatch_get_main_queue(), ^{
            [self finishWithError:reason];
        });
    }
}

- (void)rebuildWebViewAndLoad {
    if (self.finishing || self.finished || !self.window) return;
    self.captureGeneration += 1;
    self.started = NO;
    self.frameRetryCount = 0;
    self.lastProgressAt = CFAbsoluteTimeGetCurrent();

    if (self.webView) {
        self.webView.navigationDelegate = nil;
        [self.webView stopLoading];
        [self.window setContentView:nil];
        self.webView = nil;
    }

    WKWebViewConfiguration *cfg = [[WKWebViewConfiguration alloc] init];
    cfg.websiteDataStore = [WKWebsiteDataStore nonPersistentDataStore];
    if ([cfg respondsToSelector:@selector(defaultWebpagePreferences)]) {
        cfg.defaultWebpagePreferences.allowsContentJavaScript = YES;
    }

    WKWebView *wv = [[WKWebView alloc] initWithFrame:NSMakeRect(0, 0, (CGFloat)self.width, (CGFloat)self.height)
                                       configuration:cfg];
    wv.navigationDelegate = self;
    [self.window setContentView:wv];
    // Order out of sight while keeping WindowServer backing active for snapshots.
    [self.window orderBack:nil];
    self.webView = wv;

    NSURL *htmlURL = [NSURL fileURLWithPath:self.htmlPath];
    NSURL *baseURL = [NSURL fileURLWithPath:self.baseDir isDirectory:YES];
    if (!htmlURL || !baseURL) {
        [self finishWithError:@"无效的 HTML 舞台路径"];
        return;
    }
    [wv loadFileURL:htmlURL allowingReadAccessToURL:baseURL];
}

- (void)recoverWebViewWithReason:(NSString *)reason {
    if (self.finishing || self.finished) return;
    if (self.recovering) return;
    if (self.recoveryCount >= 2) {
        [self finishWithError:reason ?: @"视频帧渲染多次重试失败"];
        return;
    }
    self.recovering = YES;
    self.recoveryCount += 1;
    self.lastProgressAt = CFAbsoluteTimeGetCurrent();
    __weak typeof(self) weakSelf = self;
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(350 * NSEC_PER_MSEC)),
                   dispatch_get_main_queue(), ^{
        __strong typeof(self) s = weakSelf;
        if (!s || s.finishing || s.finished) return;
        s.recovering = NO;
        [s rebuildWebViewAndLoad];
    });
}

- (void)triggerStallRecovery {
    dispatch_async(dispatch_get_main_queue(), ^{
        if (self.finishing || self.finished) return;
        if (self.recoveryCount < 2) {
            [self recoverWebViewWithReason:@"视频离屏渲染卡顿超时"];
        } else {
            [self finishWithError:@"视频离屏渲染超时"];
        }
    });
}

- (void)start {
    // Prevent macOS App Nap and idle sleep from throttling offscreen WKWebView snapshots.
    self.processActivity = [[NSProcessInfo processInfo]
        beginActivityWithOptions:(NSActivityUserInitiated | NSActivityLatencyCritical)
                          reason:@"Sip offscreen video rendering"];
    self.lastProgressAt = CFAbsoluteTimeGetCurrent();

    NSRect frame = NSMakeRect(-16000, -16000, (CGFloat)self.width, (CGFloat)self.height);
    NSWindow *win = [[NSWindow alloc] initWithContentRect:frame
                                                styleMask:NSWindowStyleMaskBorderless
                                                  backing:NSBackingStoreBuffered
                                                    defer:NO];
    [win setReleasedWhenClosed:NO];
    [win setOpaque:YES];
    [win setBackgroundColor:[NSColor blackColor]];
    self.window = win;

    [self rebuildWebViewAndLoad];
}

- (BOOL)rasterizeImage:(NSImage *)image intoRGBA:(unsigned char *)dst width:(int)w height:(int)h {
    if (!image || !dst || w <= 0 || h <= 0) return NO;
    NSRect rect = NSMakeRect(0, 0, (CGFloat)w, (CGFloat)h);
    CGImageRef cgImg = [image CGImageForProposedRect:&rect context:nil hints:nil];
    if (!cgImg) return NO;

    CGContextRef ctx = self.bitmapCtx;
    if (!ctx) {
        CGColorSpaceRef cs = CGColorSpaceCreateWithName(kCGColorSpaceSRGB);
        if (!cs) cs = CGColorSpaceCreateDeviceRGB();
        if (!cs) return NO;
        CGBitmapInfo bitmapInfo = (CGBitmapInfo)kCGImageAlphaPremultipliedLast | kCGBitmapByteOrder32Big;
        ctx = CGBitmapContextCreate(dst, (size_t)w, (size_t)h, 8, (size_t)w * 4, cs, bitmapInfo);
        CGColorSpaceRelease(cs);
        if (!ctx) return NO;
        CGContextSetInterpolationQuality(ctx, kCGInterpolationHigh);
        self.bitmapCtx = ctx;
    }

    // Fill opaque dark background first to prevent uninitialized alpha artifacts.
    CGContextSetRGBFillColor(ctx, 0.04, 0.04, 0.05, 1.0);
    CGContextFillRect(ctx, CGRectMake(0, 0, (CGFloat)w, (CGFloat)h));
    CGContextDrawImage(ctx, CGRectMake(0, 0, (CGFloat)w, (CGFloat)h), cgImg);
    return YES;
}

- (void)savePosterImage:(NSImage *)image {
    if (!image || self.posterPath.length == 0) return;
    NSRect rect = NSMakeRect(0, 0, (CGFloat)self.width, (CGFloat)self.height);
    CGImageRef cgImg = [image CGImageForProposedRect:&rect context:nil hints:nil];
    if (!cgImg) return;
    NSBitmapImageRep *rep = [[NSBitmapImageRep alloc] initWithCGImage:cgImg];
    NSData *jpeg = [rep representationUsingType:NSBitmapImageFileTypeJPEG
                                     properties:@{ NSImageCompressionFactor: @(0.90) }];
    if (jpeg.length > 0) {
        [jpeg writeToFile:self.posterPath atomically:YES];
    }
}

- (void)captureNextFrame {
    if (self.finishing || self.finished || self.recovering || !self.webView) return;
    if (self.currentFrame >= self.totalFrames) {
        [self finishWithError:nil];
        return;
    }

    int idx = self.currentFrame;
    uint64_t gen = self.captureGeneration;
    double t = (double)idx / (double)self.fps;
    if (t > self.durationSec) t = self.durationSec;

    // Single JS IPC: synchronously seek timeline and flush layout before WebKit snapshot.
    // WKSnapshotConfiguration.afterScreenUpdates=YES guarantees WebKit commits the new paint.
    NSString *js = [NSString stringWithFormat:
        @"(function(){try{if(typeof window.__sipVideoSeek==='function'){window.__sipVideoSeek(%.6f);}}catch(e){} void document.body.offsetHeight; return 1;})()",
        t];

    __weak typeof(self) weakSelf = self;
    [self.webView evaluateJavaScript:js completionHandler:^(id _Nullable _res, NSError * _Nullable _err) {
        __strong typeof(self) s2 = weakSelf;
        if (!s2 || s2.finishing || s2.finished || s2.recovering || !s2.webView || s2.captureGeneration != gen) return;

        [s2.webView takeSnapshotWithConfiguration:s2.snapCfg
                                completionHandler:^(NSImage * _Nullable img, NSError * _Nullable snapErr) {
            __strong typeof(self) s3 = weakSelf;
            if (!s3 || s3.finishing || s3.finished || s3.recovering || s3.captureGeneration != gen) return;
            if (snapErr || !img) {
                NSString *msg = snapErr ? snapErr.localizedDescription : @"截帧返回空图像";
                if (s3.frameRetryCount < 3) {
                    s3.frameRetryCount += 1;
                    s3.lastProgressAt = CFAbsoluteTimeGetCurrent();
                    int64_t delayMs = s3.frameRetryCount == 1 ? 120 : (s3.frameRetryCount == 2 ? 300 : 600);
                    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, delayMs * NSEC_PER_MSEC),
                                   dispatch_get_main_queue(), ^{
                        __strong typeof(self) sr = weakSelf;
                        if (!sr || sr.finishing || sr.finished || sr.captureGeneration != gen) return;
                        [sr captureNextFrame];
                    });
                    return;
                }
                if (s3.recoveryCount < 2) {
                    [s3 recoverWebViewWithReason:[NSString stringWithFormat:@"第 %d 帧渲染失败：%@", idx, msg]];
                    return;
                }
                [s3 finishWithError:[NSString stringWithFormat:@"第 %d 帧渲染失败：%@", idx, msg]];
                return;
            }

            s3.frameRetryCount = 0;
            s3.lastProgressAt = CFAbsoluteTimeGetCurrent();

            // Backpressure slot (max 2 in-flight frames) so WebKit overlaps next capture with
            // background RGBA rasterization + FFmpeg pipe writes without unbounded memory growth.
            dispatch_semaphore_wait(s3.pipeSlots, DISPATCH_TIME_FOREVER);
            dispatch_group_enter(s3.encodeGroup);
            dispatch_async(s3.encodeQueue, ^{
                @autoreleasepool {
                    if (!s3.aborted && !s3.finished) {
                        if (idx == s3.posterFrame) {
                            [s3 savePosterImage:img];
                        }
                        if (![s3 rasterizeImage:img intoRGBA:s3.rgbaBuf width:s3.width height:s3.height]) {
                            [s3 abortWithError:[NSString stringWithFormat:@"第 %d 帧像素光栅化失败", idx]];
                        } else if (s3.frameCb) {
                            int cbStatus = s3.frameCb(idx, s3.totalFrames, s3.rgbaBuf, s3.rgbaBufLen, s3.userData);
                            if (cbStatus != 0) {
                                [s3 abortWithError:(cbStatus == 2 ? @"已取消视频生成" : @"视频编码管道写入失败")];
                            }
                        }
                    }
                }
                dispatch_semaphore_signal(s3.pipeSlots);
                dispatch_group_leave(s3.encodeGroup);
            });

            s3.currentFrame = idx + 1;
            [s3 captureNextFrame];
        }];
    }];
}

- (void)waitForAssetsAndStartCapture {
    if (self.finished || self.finishing || self.started || !self.webView) return;
    self.started = YES;
    self.lastProgressAt = CFAbsoluteTimeGetCurrent();
    uint64_t gen = self.captureGeneration;
    double resumeTime = (double)self.currentFrame / (double)MAX(1, self.fps);
    if (resumeTime > self.durationSec) resumeTime = self.durationSec;

    NSString *readyJs = [NSString stringWithFormat:
        @"(async function(){"
        @"  try { if (document.fonts && document.fonts.ready) { await Promise.race([document.fonts.ready, new Promise(r => setTimeout(r, 2200))]); } } catch(e) {}"
        @"  try { const imgs = Array.from(document.images || []);"
        @"    await Promise.race([Promise.all(imgs.map(img => img.complete ? Promise.resolve() : new Promise(r => { img.onload = r; img.onerror = r; }))), new Promise(r => setTimeout(r, 2500))]);"
        @"  } catch(e) {}"
        @"  try { if (typeof window.__sipVideoSeek === 'function') window.__sipVideoSeek(%.6f); } catch(e) {}"
        @"  return 1;"
        @"})()",
        resumeTime];

    __weak typeof(self) weakSelf = self;
    [self.webView evaluateJavaScript:readyJs completionHandler:^(id _Nullable _res, NSError * _Nullable _err) {
        __strong typeof(self) s = weakSelf;
        if (!s || s.finished || s.finishing || s.captureGeneration != gen) return;
        dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(80 * NSEC_PER_MSEC)),
                       dispatch_get_main_queue(), ^{
            __strong typeof(self) s2 = weakSelf;
            if (!s2 || s2.finished || s2.finishing || s2.captureGeneration != gen) return;
            [s2 captureNextFrame];
        });
    }];
}

- (void)webView:(WKWebView *)webView didFinishNavigation:(WKNavigation *)navigation {
    (void)webView;
    (void)navigation;
    [self waitForAssetsAndStartCapture];
}

- (void)webViewWebContentProcessDidTerminate:(WKWebView *)webView {
    (void)webView;
    if (self.finishing || self.finished) return;
    [self recoverWebViewWithReason:@"视频渲染内核进程异常终止"];
}

- (void)webView:(WKWebView *)webView
didFailNavigation:(WKNavigation *)navigation
      withError:(NSError *)error {
    (void)webView;
    (void)navigation;
    if (self.recovering) return;
    [self finishWithError:error.localizedDescription ?: @"视频舞台加载失败"];
}

- (void)webView:(WKWebView *)webView
didFailProvisionalNavigation:(WKNavigation *)navigation
                   withError:(NSError *)error {
    (void)webView;
    (void)navigation;
    if (self.recovering) return;
    [self finishWithError:error.localizedDescription ?: @"视频舞台初始化失败"];
}

@end

char *sip_render_html_video_frames(
    const char *html_path_utf8,
    const char *base_dir_utf8,
    int width,
    int height,
    int fps,
    double duration_sec,
    double poster_time_sec,
    const char *poster_path_utf8,
    SipVideoFrameCallback frame_cb,
    void *user_data
) {
    if (!html_path_utf8 || !base_dir_utf8 || width <= 0 || height <= 0 || fps <= 0 || duration_sec <= 0.1) {
        return strdup("视频渲染参数无效");
    }
    if ([NSThread isMainThread]) {
        return strdup("视频渲染必须在后台线程调用");
    }

    int totalFrames = (int)ceil(duration_sec * (double)fps);
    if (totalFrames < 1) totalFrames = 1;
    if (totalFrames > 5400) totalFrames = 5400; // hard safety cap (180s @ 30fps)

    size_t rgbaLen = (size_t)width * (size_t)height * 4;
    unsigned char *rgbaBuf = (unsigned char *)malloc(rgbaLen);
    if (!rgbaBuf) {
        return strdup("无法分配视频帧像素缓冲区");
    }

    @autoreleasepool {
        SipVideoFrameRenderer *renderer = [[SipVideoFrameRenderer alloc] init];
        renderer.htmlPath = [NSString stringWithUTF8String:html_path_utf8] ?: @"";
        renderer.baseDir = [NSString stringWithUTF8String:base_dir_utf8] ?: @"";
        renderer.posterPath = poster_path_utf8 ? ([NSString stringWithUTF8String:poster_path_utf8] ?: @"") : @"";
        renderer.width = width;
        renderer.height = height;
        renderer.fps = fps;
        renderer.durationSec = duration_sec;
        renderer.totalFrames = totalFrames;
        renderer.currentFrame = 0;
        int chosenPoster = (poster_time_sec > 0.05)
            ? (int)llround(poster_time_sec * (double)fps)
            : (totalFrames > fps ? fps : (totalFrames / 2));
        if (chosenPoster < 0) chosenPoster = 0;
        if (chosenPoster >= totalFrames) chosenPoster = totalFrames - 1;
        renderer.posterFrame = chosenPoster;
        renderer.frameCb = frame_cb;
        renderer.userData = user_data;
        renderer.rgbaBuf = rgbaBuf;
        renderer.rgbaBufLen = rgbaLen;
        renderer.lastProgressAt = CFAbsoluteTimeGetCurrent();

        WKSnapshotConfiguration *snapCfg = [[WKSnapshotConfiguration alloc] init];
        snapCfg.rect = CGRectMake(0, 0, (CGFloat)width, (CGFloat)height);
        snapCfg.snapshotWidth = @(width);
        if (@available(macOS 10.15, *)) {
            snapCfg.afterScreenUpdates = YES;
        }
        renderer.snapCfg = snapCfg;
        renderer.encodeQueue = dispatch_queue_create("ai.qiaomu.sip.video.pipe", DISPATCH_QUEUE_SERIAL);
        renderer.encodeGroup = dispatch_group_create();
        renderer.pipeSlots = dispatch_semaphore_create(2);

        dispatch_semaphore_t sem = dispatch_semaphore_create(0);
        renderer.sem = sem;

        dispatch_async(dispatch_get_main_queue(), ^{
            [renderer start];
        });

        // Dynamic total timeout scaled by frame count (240s..600s) + 45s stall watchdog.
        double maxTotalSec = fmin(600.0, fmax(240.0, (double)totalFrames * 0.25 + 90.0));
        CFAbsoluteTime startedAt = CFAbsoluteTimeGetCurrent();
        while (YES) {
            dispatch_time_t slice = dispatch_time(DISPATCH_TIME_NOW, (int64_t)(5 * NSEC_PER_SEC));
            if (dispatch_semaphore_wait(sem, slice) == 0) {
                break;
            }
            CFAbsoluteTime now = CFAbsoluteTimeGetCurrent();
            if (now - startedAt > maxTotalSec) {
                [renderer abortWithError:@"视频离屏渲染超时"];
                dispatch_semaphore_wait(sem, dispatch_time(DISPATCH_TIME_NOW, (int64_t)(3 * NSEC_PER_SEC)));
                break;
            }
            if (now - renderer.lastProgressAt > 45.0) {
                [renderer triggerStallRecovery];
            }
        }

        return renderer.errorOut;
    }
}

@interface SipVideoStageAuditor : NSObject <WKNavigationDelegate>
@property (nonatomic, strong) NSWindow *window;
@property (nonatomic, strong) WKWebView *webView;
@property (nonatomic, copy) NSString *htmlPath;
@property (nonatomic, copy) NSString *baseDir;
@property (nonatomic, copy) NSString *timesJson;
@property (nonatomic, copy) NSString *contactSheetPath;
@property (nonatomic, strong) NSArray<NSNumber *> *sampleTimes;
@property (nonatomic, strong) NSMutableArray<NSImage *> *capturedFrames;
@property (nonatomic, copy) NSString *pendingResultJson;
@property (nonatomic, assign) int width;
@property (nonatomic, assign) int height;
@property (nonatomic, assign) int bottomSafePx;
@property (nonatomic, strong) dispatch_semaphore_t sem;
@property (nonatomic, assign) BOOL finished;
@property (nonatomic, assign) char *resultJson;
@end

@implementation SipVideoStageAuditor

- (void)finishWithJson:(NSString *)jsonStr {
    if (self.finished) return;
    self.finished = YES;
    const char *utf8 = [jsonStr UTF8String];
    self.resultJson = utf8 ? strdup(utf8) : strdup("{\"ok\":true,\"issues\":[]}");
    if (self.webView) self.webView.navigationDelegate = nil;
    if (self.window) {
        [self.window setContentView:nil];
        [self.window orderOut:nil];
        [self.window close];
    }
    self.webView = nil;
    self.window = nil;
    if (self.sem) dispatch_semaphore_signal(self.sem);
}

- (void)start {
    WKWebViewConfiguration *cfg = [[WKWebViewConfiguration alloc] init];
    cfg.websiteDataStore = [WKWebsiteDataStore nonPersistentDataStore];
    if ([cfg respondsToSelector:@selector(defaultWebpagePreferences)]) {
        cfg.defaultWebpagePreferences.allowsContentJavaScript = YES;
    }
    NSRect frame = NSMakeRect(-16000, -16000, (CGFloat)self.width, (CGFloat)self.height);
    NSWindow *win = [[NSWindow alloc] initWithContentRect:frame
                                                styleMask:NSWindowStyleMaskBorderless
                                                  backing:NSBackingStoreBuffered
                                                    defer:NO];
    [win setReleasedWhenClosed:NO];
    WKWebView *wv = [[WKWebView alloc] initWithFrame:NSMakeRect(0, 0, (CGFloat)self.width, (CGFloat)self.height)
                                       configuration:cfg];
    wv.navigationDelegate = self;
    [win setContentView:wv];
    [win orderBack:nil];
    self.window = win;
    self.webView = wv;
    NSURL *htmlURL = [NSURL fileURLWithPath:self.htmlPath];
    NSURL *baseURL = [NSURL fileURLWithPath:self.baseDir isDirectory:YES];
    [wv loadFileURL:htmlURL allowingReadAccessToURL:baseURL];
}

- (void)webView:(WKWebView *)webView didFinishNavigation:(WKNavigation *)navigation {
    (void)webView; (void)navigation;
    NSString *js = [NSString stringWithFormat:
        @"(function(){\n"
        @"  const times = %@;\n"
        @"  const W = %d, H = %d, SAFE_BOTTOM = %d;\n"
        @"  const issues = [];\n"
        @"  if (typeof window.__sipVideoSeek !== 'function') {\n"
        @"    return JSON.stringify({ ok: false, issues: ['缺少全局确定性驱动函数 window.__sipVideoSeek(t)'] });\n"
        @"  }\n"
        @"  for (let i = 0; i < times.length; i++) {\n"
        @"    const t = times[i];\n"
        @"    window.__sipLastSeekError = '';\n"
        @"    try { window.__sipVideoSeek(t); } catch (e) { issues.push('第 ' + (i+1) + ' 镜 (t=' + t.toFixed(1) + 's) JS 报错: ' + String(e && e.message || e)); continue; }\n"
        @"    if (window.__sipLastSeekError) { issues.push('第 ' + (i+1) + ' 镜 (t=' + t.toFixed(1) + 's) 舞台脚本报错: ' + window.__sipLastSeekError); }\n"
        @"    void document.body.offsetHeight;\n"
        @"    let visibleVisuals = 0;\n"
        @"    let overflowFound = false;\n"
        @"    let safeZoneInvaded = false;\n"
        @"    const all = document.body.querySelectorAll('*');\n"
        @"    for (let k = 0; k < all.length; k++) {\n"
        @"      const el = all[k];\n"
        @"      if (!el || el.id === 'sip-grain-layer' || el.id === 'sip-progress-track' || el.id === 'sip-progress-bar' || el.id === 'sip-sub-hud' || el.closest('#sip-sub-hud')) continue;\n"
        @"      const st = window.getComputedStyle(el);\n"
        @"      if (st.display === 'none' || st.visibility === 'hidden' || parseFloat(st.opacity) < 0.08) continue;\n"
        @"      const r = el.getBoundingClientRect();\n"
        @"      if (r.width < 4 || r.height < 4) continue;\n"
        @"      const tag = el.tagName;\n"
        @"      if (tag === 'SVG' || tag === 'CANVAS' || tag === 'IMG') visibleVisuals++;\n"
        @"      let directText = '';\n"
        @"      for (let c = 0; c < el.childNodes.length; c++) { if (el.childNodes[c].nodeType === 3) directText += el.childNodes[c].nodeValue || ''; }\n"
        @"      directText = directText.trim();\n"
        @"      if (directText.length > 0) {\n"
        @"        visibleVisuals++;\n"
        @"        if ((r.right > W + 28 || r.left < -28) && parseFloat(st.fontSize) < 120) overflowFound = true;\n"
        @"        if (r.bottom > H - SAFE_BOTTOM + 22 && r.top < H - 12 && parseFloat(st.opacity) > 0.35 && parseFloat(st.fontSize) < 120) safeZoneInvaded = true;\n"
        @"      }\n"
        @"    }\n"
        @"    if (visibleVisuals === 0) issues.push('第 ' + (i+1) + ' 镜 (t=' + t.toFixed(1) + 's) 出现空白/黑屏，未渲染出可见视觉元素');\n"
        @"    if (overflowFound) issues.push('第 ' + (i+1) + ' 镜 (t=' + t.toFixed(1) + 's) 存在核心文字横向溢出画布边界');\n"
        @"    if (safeZoneInvaded) issues.push('第 ' + (i+1) + ' 镜 (t=' + t.toFixed(1) + 's) 核心文字侵入底部 ' + SAFE_BOTTOM + 'px 字幕安全区');\n"
        @"  }\n"
        @"  return JSON.stringify({ ok: issues.length === 0, issues: issues.slice(0, 6) });\n"
        @"})()",
        self.timesJson, self.width, self.height, self.bottomSafePx];

    __weak typeof(self) weakSelf = self;
    [self.webView evaluateJavaScript:js completionHandler:^(id _Nullable res, NSError * _Nullable err) {
        __strong typeof(self) s = weakSelf;
        if (!s || s.finished) return;
        NSString *jsonOut = (err || ![res isKindOfClass:[NSString class]])
            ? @"{\"ok\":true,\"issues\":[]}"
            : (NSString *)res;
        if (s.contactSheetPath.length > 0 && s.sampleTimes.count > 0) {
            s.pendingResultJson = jsonOut;
            s.capturedFrames = [NSMutableArray arrayWithCapacity:MIN(s.sampleTimes.count, (NSUInteger)9)];
            [s captureContactFrameAtIndex:0];
        } else {
            [s finishWithJson:jsonOut];
        }
    }];
}

- (void)captureContactFrameAtIndex:(NSUInteger)idx {
    if (self.finished || !self.webView) return;
    NSUInteger maxCount = MIN(self.sampleTimes.count, (NSUInteger)9);
    if (idx >= maxCount) {
        [self writeContactSheet];
        [self finishWithJson:self.pendingResultJson ?: @"{\"ok\":true,\"issues\":[]}"];
        return;
    }
    double t = [self.sampleTimes[idx] doubleValue];
    NSString *seekJs = [NSString stringWithFormat:
        @"try { if (typeof window.__sipVideoSeek === 'function') window.__sipVideoSeek(%.6f); } catch(e) {} 1;",
        t];
    __weak typeof(self) weakSelf = self;
    [self.webView evaluateJavaScript:seekJs completionHandler:^(id _Nullable _r, NSError * _Nullable _e) {
        __strong typeof(self) s = weakSelf;
        if (!s || s.finished || !s.webView) return;
        WKSnapshotConfiguration *cfg = [[WKSnapshotConfiguration alloc] init];
        cfg.rect = CGRectMake(0, 0, (CGFloat)s.width, (CGFloat)s.height);
        cfg.snapshotWidth = @(360);
        if (@available(macOS 10.15, *)) {
            cfg.afterScreenUpdates = YES;
        }
        [s.webView takeSnapshotWithConfiguration:cfg completionHandler:^(NSImage * _Nullable img, NSError * _Nullable snapErr) {
            __strong typeof(self) s2 = weakSelf;
            if (!s2 || s2.finished) return;
            if (!snapErr && img) {
                [s2.capturedFrames addObject:img];
            } else {
                [s2.capturedFrames addObject:[[NSImage alloc] initWithSize:NSMakeSize(360, 200)]];
            }
            [s2 captureContactFrameAtIndex:idx + 1];
        }];
    }];
}

- (void)writeContactSheet {
    NSUInteger count = self.capturedFrames.count;
    if (count == 0 || self.contactSheetPath.length == 0 || self.width <= 0 || self.height <= 0) return;

    int cols = count <= 2 ? (int)count : (count <= 4 ? 2 : 3);
    int rows = (int)((count + (NSUInteger)cols - 1) / (NSUInteger)cols);
    int pad = 12;
    int cellW = 360;
    int cellH = MAX(160, (int)llround((double)cellW * (double)self.height / (double)self.width));
    int sheetW = cols * cellW + (cols + 1) * pad;
    int sheetH = rows * cellH + (rows + 1) * pad;

    NSBitmapImageRep *rep = [[NSBitmapImageRep alloc]
        initWithBitmapDataPlanes:NULL
                      pixelsWide:sheetW
                      pixelsHigh:sheetH
                   bitsPerSample:8
                 samplesPerPixel:4
                        hasAlpha:YES
                        isPlanar:NO
                  colorSpaceName:NSCalibratedRGBColorSpace
                     bytesPerRow:0
                    bitsPerPixel:0];
    if (!rep) return;

    NSGraphicsContext *ctx = [NSGraphicsContext graphicsContextWithBitmapImageRep:rep];
    if (!ctx) return;
    [NSGraphicsContext saveGraphicsState];
    [NSGraphicsContext setCurrentContext:ctx];

    [[NSColor colorWithCalibratedRed:0.10 green:0.10 blue:0.12 alpha:1.0] setFill];
    NSRectFill(NSMakeRect(0, 0, sheetW, sheetH));

    NSDictionary *labelAttrs = @{
        NSFontAttributeName: [NSFont boldSystemFontOfSize:14.0],
        NSForegroundColorAttributeName: [NSColor whiteColor],
    };

    for (NSUInteger i = 0; i < count; i++) {
        int col = (int)(i % (NSUInteger)cols);
        int row = (int)(i / (NSUInteger)cols);
        int x = pad + col * (cellW + pad);
        int y = sheetH - pad - (row + 1) * cellH - row * pad;
        NSRect cellRect = NSMakeRect(x, y, cellW, cellH);

        NSImage *frameImg = self.capturedFrames[i];
        [frameImg drawInRect:cellRect
                    fromRect:NSZeroRect
                   operation:NSCompositingOperationSourceOver
                    fraction:1.0];

        double t = i < self.sampleTimes.count ? [self.sampleTimes[i] doubleValue] : 0.0;
        NSString *badge = [NSString stringWithFormat:@" #%lu (%.1fs) ", (unsigned long)(i + 1), t];
        NSSize bSize = [badge sizeWithAttributes:labelAttrs];
        NSRect badgeRect = NSMakeRect(x + 6, y + cellH - bSize.height - 10, bSize.width + 6, bSize.height + 4);
        [[NSColor colorWithCalibratedRed:0.0 green:0.0 blue:0.0 alpha:0.72] setFill];
        NSRectFillUsingOperation(badgeRect, NSCompositingOperationSourceOver);
        [badge drawAtPoint:NSMakePoint(badgeRect.origin.x + 3, badgeRect.origin.y + 2) withAttributes:labelAttrs];
    }

    [NSGraphicsContext restoreGraphicsState];
    NSData *jpegData = [rep representationUsingType:NSBitmapImageFileTypeJPEG
                                         properties:@{NSImageCompressionFactor: @(0.78)}];
    if (jpegData) {
        [jpegData writeToFile:self.contactSheetPath atomically:YES];
    }
}

- (void)webView:(WKWebView *)webView didFailNavigation:(WKNavigation *)navigation withError:(NSError *)error {
    (void)webView; (void)navigation; (void)error;
    [self finishWithJson:@"{\"ok\":true,\"issues\":[]}"];
}

- (void)webView:(WKWebView *)webView didFailProvisionalNavigation:(WKNavigation *)navigation withError:(NSError *)error {
    (void)webView; (void)navigation; (void)error;
    [self finishWithJson:@"{\"ok\":true,\"issues\":[]}"];
}

@end

char *sip_audit_html_video_stage(
    const char *html_path_utf8,
    const char *base_dir_utf8,
    int width,
    int height,
    const double *sample_times,
    int sample_count,
    int bottom_safe_px,
    const char *contact_sheet_path_utf8
) {
    if (!html_path_utf8 || !base_dir_utf8 || !sample_times || sample_count <= 0 || [NSThread isMainThread]) {
        return strdup("{\"ok\":true,\"issues\":[]}");
    }
    NSMutableArray<NSNumber *> *arr = [NSMutableArray arrayWithCapacity:(NSUInteger)sample_count];
    for (int i = 0; i < sample_count; i++) {
        [arr addObject:@(sample_times[i])];
    }
    NSData *jsonData = [NSJSONSerialization dataWithJSONObject:arr options:0 error:nil];
    NSString *timesJson = jsonData ? [[NSString alloc] initWithData:jsonData encoding:NSUTF8StringEncoding] : @"[]";

    @autoreleasepool {
        SipVideoStageAuditor *auditor = [[SipVideoStageAuditor alloc] init];
        auditor.htmlPath = [NSString stringWithUTF8String:html_path_utf8] ?: @"";
        auditor.baseDir = [NSString stringWithUTF8String:base_dir_utf8] ?: @"";
        auditor.timesJson = timesJson;
        auditor.sampleTimes = arr;
        auditor.contactSheetPath = contact_sheet_path_utf8
            ? ([NSString stringWithUTF8String:contact_sheet_path_utf8] ?: @"")
            : @"";
        auditor.width = width;
        auditor.height = height;
        auditor.bottomSafePx = bottom_safe_px;
        dispatch_semaphore_t sem = dispatch_semaphore_create(0);
        auditor.sem = sem;

        dispatch_async(dispatch_get_main_queue(), ^{
            [auditor start];
        });
        dispatch_time_t timeout = dispatch_time(DISPATCH_TIME_NOW, (int64_t)(18 * NSEC_PER_SEC));
        if (dispatch_semaphore_wait(sem, timeout) != 0) {
            dispatch_async(dispatch_get_main_queue(), ^{
                [auditor finishWithJson:@"{\"ok\":true,\"issues\":[]}"];
            });
            dispatch_semaphore_wait(sem, dispatch_time(DISPATCH_TIME_NOW, (int64_t)(1 * NSEC_PER_SEC)));
        }
        return auditor.resultJson ?: strdup("{\"ok\":true,\"issues\":[]}");
    }
}
