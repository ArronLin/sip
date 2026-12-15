/**
 * [INPUT]: macOS AppKit (NSWindow, NSImage, NSBitmapImageRep), WebKit (WKWebView, WKSnapshotConfiguration, WKNavigationDelegate), CoreGraphics, Foundation
 * [OUTPUT]: C ABI helper sip_render_html_video_frames(html_path, base_dir, width, height, fps, duration_sec, poster_path, frame_cb, user_data) streaming exact RGBA frames to Rust/FFmpeg without disk PNG overhead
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
- (void)start;
- (void)abortWithError:(NSString *)reason;
@end

@implementation SipVideoFrameRenderer

- (void)dealloc {
    if (self.rgbaBuf) {
        free(self.rgbaBuf);
        self.rgbaBuf = NULL;
    }
}

- (void)finishWithError:(NSString *)errMsg {
    // Must execute strictly on main queue.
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

    if (self.sem) {
        dispatch_semaphore_signal(self.sem);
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
    [win setOpaque:YES];
    [win setBackgroundColor:[NSColor blackColor]];

    WKWebView *wv = [[WKWebView alloc] initWithFrame:NSMakeRect(0, 0, (CGFloat)self.width, (CGFloat)self.height)
                                       configuration:cfg];
    wv.navigationDelegate = self;
    [win setContentView:wv];
    // Order out of sight while keeping WindowServer backing active for snapshots.
    [win orderBack:nil];

    self.window = win;
    self.webView = wv;

    NSURL *htmlURL = [NSURL fileURLWithPath:self.htmlPath];
    NSURL *baseURL = [NSURL fileURLWithPath:self.baseDir isDirectory:YES];
    if (!htmlURL || !baseURL) {
        [self finishWithError:@"无效的 HTML 舞台路径"];
        return;
    }
    [wv loadFileURL:htmlURL allowingReadAccessToURL:baseURL];
}

- (BOOL)rasterizeImage:(NSImage *)image intoRGBA:(unsigned char *)dst width:(int)w height:(int)h {
    if (!image || !dst || w <= 0 || h <= 0) return NO;
    NSRect rect = NSMakeRect(0, 0, (CGFloat)w, (CGFloat)h);
    CGImageRef cgImg = [image CGImageForProposedRect:&rect context:nil hints:nil];
    if (!cgImg) return NO;

    CGColorSpaceRef cs = CGColorSpaceCreateDeviceRGB();
    if (!cs) return NO;
    CGBitmapInfo bitmapInfo = (CGBitmapInfo)kCGImageAlphaPremultipliedLast | kCGBitmapByteOrder32Big;
    CGContextRef ctx = CGBitmapContextCreate(dst, (size_t)w, (size_t)h, 8, (size_t)w * 4, cs, bitmapInfo);
    CGColorSpaceRelease(cs);
    if (!ctx) return NO;

    // Fill opaque dark background first to prevent uninitialized alpha artifacts.
    CGContextSetRGBFillColor(ctx, 0.04, 0.04, 0.05, 1.0);
    CGContextFillRect(ctx, CGRectMake(0, 0, (CGFloat)w, (CGFloat)h));
    CGContextSetInterpolationQuality(ctx, kCGInterpolationHigh);
    CGContextDrawImage(ctx, CGRectMake(0, 0, (CGFloat)w, (CGFloat)h), cgImg);
    CGContextRelease(ctx);
    return YES;
}

- (void)savePosterImage:(NSImage *)image {
    if (!image || self.posterPath.length == 0) return;
    NSRect rect = NSMakeRect(0, 0, (CGFloat)self.width, (CGFloat)self.height);
    CGImageRef cgImg = [image CGImageForProposedRect:&rect context:nil hints:nil];
    if (!cgImg) return;
    NSBitmapImageRep *rep = [[NSBitmapImageRep alloc] initWithCGImage:cgImg];
    NSData *jpeg = [rep representationUsingType:NSBitmapImageFileTypeJPEG
                                     properties:@{ NSImageCompressionFactor: @(0.88) }];
    if (jpeg.length > 0) {
        [jpeg writeToFile:self.posterPath atomically:YES];
    }
}

- (void)captureNextFrame {
    if (self.finished || !self.webView) return;
    if (self.currentFrame >= self.totalFrames) {
        [self finishWithError:nil];
        return;
    }

    int idx = self.currentFrame;
    double t = (double)idx / (double)self.fps;
    if (t > self.durationSec) t = self.durationSec;

    NSString *js = [NSString stringWithFormat:
        @"(function(){try{if(typeof window.__sipVideoSeek==='function'){window.__sipVideoSeek(%.6f);}}catch(e){} return 1;})()",
        t];

    __weak typeof(self) weakSelf = self;
    [self.webView evaluateJavaScript:js completionHandler:^(id _Nullable _res, NSError * _Nullable _err) {
        __strong typeof(self) strongSelf = weakSelf;
        if (!strongSelf || strongSelf.finished || !strongSelf.webView) return;

        // Wait one animation frame paint cycle before taking snapshot.
        [strongSelf.webView evaluateJavaScript:
            @"new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => r(1))))"
                             completionHandler:^(id _Nullable _r2, NSError * _Nullable _e2) {
            __strong typeof(self) s2 = weakSelf;
            if (!s2 || s2.finished || !s2.webView) return;

            WKSnapshotConfiguration *snapCfg = [[WKSnapshotConfiguration alloc] init];
            snapCfg.rect = CGRectMake(0, 0, (CGFloat)s2.width, (CGFloat)s2.height);
            snapCfg.snapshotWidth = @(s2.width);
            if (@available(macOS 10.15, *)) {
                snapCfg.afterScreenUpdates = YES;
            }

            [s2.webView takeSnapshotWithConfiguration:snapCfg
                                    completionHandler:^(NSImage * _Nullable img, NSError * _Nullable snapErr) {
                __strong typeof(self) s3 = weakSelf;
                if (!s3 || s3.finished) return;
                if (snapErr || !img) {
                    NSString *msg = snapErr ? snapErr.localizedDescription : @"截帧返回空图像";
                    [s3 finishWithError:[NSString stringWithFormat:@"第 %d 帧渲染失败：%@", idx, msg]];
                    return;
                }

                if (idx == s3.posterFrame) {
                    [s3 savePosterImage:img];
                }

                if (![s3 rasterizeImage:img intoRGBA:s3.rgbaBuf width:s3.width height:s3.height]) {
                    [s3 finishWithError:[NSString stringWithFormat:@"第 %d 帧像素光栅化失败", idx]];
                    return;
                }

                if (s3.frameCb) {
                    int cbStatus = s3.frameCb(idx, s3.totalFrames, s3.rgbaBuf, s3.rgbaBufLen, s3.userData);
                    if (cbStatus != 0) {
                        [s3 finishWithError:(cbStatus == 2 ? @"已取消视频生成" : @"视频编码管道写入失败")];
                        return;
                    }
                }

                s3.currentFrame = idx + 1;
                dispatch_async(dispatch_get_main_queue(), ^{
                    [s3 captureNextFrame];
                });
            }];
        }];
    }];
}

- (void)waitForAssetsAndStartCapture {
    if (self.finished || self.started || !self.webView) return;
    self.started = YES;

    NSString *readyJs =
        @"(async function(){"
        @"  try { if (document.fonts && document.fonts.ready) { await Promise.race([document.fonts.ready, new Promise(r => setTimeout(r, 2200))]); } } catch(e) {}"
        @"  try { const imgs = Array.from(document.images || []);"
        @"    await Promise.race([Promise.all(imgs.map(img => img.complete ? Promise.resolve() : new Promise(r => { img.onload = r; img.onerror = r; }))), new Promise(r => setTimeout(r, 2500))]);"
        @"  } catch(e) {}"
        @"  try { if (typeof window.__sipVideoSeek === 'function') window.__sipVideoSeek(0); } catch(e) {}"
        @"  return 1;"
        @"})()";

    __weak typeof(self) weakSelf = self;
    [self.webView evaluateJavaScript:readyJs completionHandler:^(id _Nullable _res, NSError * _Nullable _err) {
        __strong typeof(self) s = weakSelf;
        if (!s || s.finished) return;
        dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(80 * NSEC_PER_MSEC)),
                       dispatch_get_main_queue(), ^{
            [s captureNextFrame];
        });
    }];
}

- (void)webView:(WKWebView *)webView didFinishNavigation:(WKNavigation *)navigation {
    (void)webView;
    (void)navigation;
    [self waitForAssetsAndStartCapture];
}

- (void)webView:(WKWebView *)webView
didFailNavigation:(WKNavigation *)navigation
      withError:(NSError *)error {
    (void)webView;
    (void)navigation;
    [self finishWithError:error.localizedDescription ?: @"视频舞台加载失败"];
}

- (void)webView:(WKWebView *)webView
didFailProvisionalNavigation:(WKNavigation *)navigation
                   withError:(NSError *)error {
    (void)webView;
    (void)navigation;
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
    if (totalFrames > 3600) totalFrames = 3600; // hard safety cap (150s @ 24fps)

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
        renderer.posterFrame = totalFrames > fps ? fps : (totalFrames / 2);
        renderer.frameCb = frame_cb;
        renderer.userData = user_data;
        renderer.rgbaBuf = rgbaBuf;
        renderer.rgbaBufLen = rgbaLen;

        dispatch_semaphore_t sem = dispatch_semaphore_create(0);
        renderer.sem = sem;

        dispatch_async(dispatch_get_main_queue(), ^{
            [renderer start];
        });

        // Allow up to 180s for long 90s videos.
        dispatch_time_t timeout = dispatch_time(DISPATCH_TIME_NOW, (int64_t)(180 * NSEC_PER_SEC));
        if (dispatch_semaphore_wait(sem, timeout) != 0) {
            [renderer abortWithError:@"视频离屏渲染超时"];
            dispatch_semaphore_wait(sem, dispatch_time(DISPATCH_TIME_NOW, (int64_t)(2 * NSEC_PER_SEC)));
        }

        return renderer.errorOut;
    }
}
