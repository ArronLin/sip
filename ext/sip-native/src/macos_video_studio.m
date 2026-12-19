/**
 * [INPUT]: macos_video_canvas.h 负责取景，macos_video_figure.h 绘制角色。video_studio.rs 提供镜头 JSON、本地图片或视频、帧数和取消回调。
 * [OUTPUT]: sip_studio_clip 用 AVAssetWriter 写 H.264 镜头。指定封面时另排无字幕 JPEG。
 * [POS]: 原生分镜画布。CoreText 负责断行，CoreGraphics 直接绘制到编码器像素缓冲池。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
#import "macos_video_canvas.h"
#import "macos_video_figure.h"

@interface SipStudioPlate:NSObject {
    NSDictionary *spec,*scene,*design;
    NSArray *labels,*values,*captions,*art;
    NSString *headline,*shot,*translation,*theme,*subject,*layoutName,*camera,*finishName,*highlightPhrase,*badgeText,*archetype,*issueTag,*chapterLabel,*sourceCredit;
    int width,height,fps,frames,idx;
    double w,h,p,seconds,canvasHeight,activeArtHeight;
    BOOL isLandscape,dark,glow,flat,film35,anamorphic,imax,variety,viral,artBackdrop,customArt,photo,coverFrame,diagram,titleVisible;
    Ink artBG;
    Ink bg,fg,muted,accent,second;
    NSMutableDictionary *textCache;
    CGImageRef paper,still;
    AVAssetReader *reader;
    AVAssetReaderTrackOutput *trackOutput;
    AVURLAsset *movie;
    CMSampleBufferRef sample;
    double sampleTime,mediaStart;
}
-(instancetype)initWith:(NSDictionary *)data;
-(void)frame:(Canvas)c index:(int)frame cover:(BOOL)cover;
@end

static NSMutableDictionary<NSString *, NSString *> *registeredFontMap(void){
    static NSMutableDictionary<NSString *, NSString *> *map;
    static dispatch_once_t once;
    dispatch_once(&once, ^{ map=[NSMutableDictionary dictionary]; });
    return map;
}
bool sip_studio_register_font(const char *path_utf8){
    if(!path_utf8||!path_utf8[0])return false;
    @autoreleasepool{
        NSString *path=[NSString stringWithUTF8String:path_utf8];
        if(!path.length)return false;
        NSURL *url=[NSURL fileURLWithPath:path];
        CFErrorRef err=NULL;
        BOOL ok=CTFontManagerRegisterFontsForURL((__bridge CFURLRef)url,kCTFontManagerScopeProcess,&err);
        if(err)CFRelease(err);
        CFArrayRef descs=CTFontManagerCreateFontDescriptorsFromURL((__bridge CFURLRef)url);
        if(descs){
            @synchronized(registeredFontMap()){
                NSString *lower=path.lastPathComponent.lowercaseString;
                for(CFIndex i=0;i<CFArrayGetCount(descs);i++){
                    CTFontDescriptorRef d=(CTFontDescriptorRef)CFArrayGetValueAtIndex(descs,i);
                    NSString *ps=CFBridgingRelease(CTFontDescriptorCopyAttribute(d,kCTFontNameAttribute));
                    NSString *fam=CFBridgingRelease(CTFontDescriptorCopyAttribute(d,kCTFontFamilyNameAttribute));
                    if(ps.length){
                        if(lower.length&&!registeredFontMap()[lower])registeredFontMap()[lower]=ps;
                        if(fam.length){
                            NSString *fk=fam.lowercaseString;
                            if(!registeredFontMap()[fk])registeredFontMap()[fk]=ps;
                            if([fk containsString:@"wenkai"]&&!registeredFontMap()[@"wenkai"])registeredFontMap()[@"wenkai"]=ps;
                            if([fk containsString:@"noto serif"]&&!registeredFontMap()[@"serif"])registeredFontMap()[@"serif"]=ps;
                            if([fk containsString:@"noto sans"]&&!registeredFontMap()[@"sans"])registeredFontMap()[@"sans"]=ps;
                            if([fk containsString:@"smiley"]&&!registeredFontMap()[@"smiley"])registeredFontMap()[@"smiley"]=ps;
                        }
                    }
                }
            }
            CFRelease(descs);
        }
        return ok||descs!=NULL;
    }
}
static NSString *resolveRegisteredFace(NSArray<NSString *> *keys, NSArray<NSString *> *candidates, NSString *fallback){
    NSMutableDictionary<NSString *, NSString *> *map=registeredFontMap();
    @synchronized(map){
        for(NSString *k in keys){
            NSString *ps=map[k.lowercaseString];
            if(ps.length)return ps;
        }
    }
    for(NSString *cand in candidates){
        CTFontRef probe=CTFontCreateWithName((__bridge CFStringRef)cand,16.0,NULL);
        if(probe){
            NSString *actual=CFBridgingRelease(CTFontCopyPostScriptName(probe));
            CFRelease(probe);
            if([actual.lowercaseString containsString:[[cand componentsSeparatedByString:@"-"].firstObject lowercaseString]])return cand;
        }
    }
    return fallback;
}

@implementation SipStudioPlate
-(instancetype)initWith:(NSDictionary *)data{
    if(!(self=[super init]))return nil;
    spec=data;scene=data[@"scene"];
    design=[scene[@"design"] isKindOfClass:NSDictionary.class]?scene[@"design"]:@{};
    layoutName=str(design[@"layout"]);camera=str(design[@"camera"]);shot=str(scene[@"shot"]);theme=data[@"palette"];
    finishName=str(design[@"finish"]).lowercaseString;
    highlightPhrase=str(scene[@"highlightPhrase"]);
    badgeText=str(design[@"badge"]);
    archetype=str(data[@"archetype"]);
    issueTag=str(data[@"issueTag"]);
    chapterLabel=str(data[@"chapterLabel"]);
    sourceCredit=str(data[@"sourceCredit"]);
    labels=scene[@"labels"]?:@[];values=scene[@"values"]?:@[];
    art=[scene[@"art"] isKindOfClass:NSArray.class]?scene[@"art"]:@[];
    translation=data[@"translation"];captions=data[@"captions"];headline=str(scene[@"headline"]);
    if(!headline.length)headline=data[@"title"];
    subject=[NSString stringWithFormat:@"%@ %@ %@",headline,str(scene[@"narration"]),data[@"title"]];
    idx=[data[@"index"] intValue];
    width=[data[@"width"] intValue];height=[data[@"height"] intValue];
    fps=[data[@"fps"] intValue];frames=[data[@"frames"] intValue];
    double scale=1000./MIN(width,height);w=width*scale;h=height*scale;isLandscape=w>h;
    NSArray *colors=data[@"colors"];
    bg=color(colors[0],0x0B1026);
    fg=color(colors[2],0xF4F6FB);muted=color(colors[3],0xA4B2D1);
    accent=color(colors[4],0xFF6B4A);second=color(colors[5],0x38BDF8);
    dark=(bg>>16)<128;
    artBG=bg;
    canvasHeight=num(design[@"artHeight"]);
    double extent=0;
    for(id obj in art){
        if(![obj isKindOfClass:NSDictionary.class])continue;
        if([str(obj[@"kind"]) isEqual:@"rect"]&&num(obj[@"w"])>=980&&num(obj[@"h"])>=780&&num(obj[@"x"])<=5&&num(obj[@"y"])<=5&&str(obj[@"fill"]).length==7){
            artBackdrop=YES;artBG=color(obj[@"fill"],bg);
            if(!canvasHeight)canvasHeight=num(obj[@"h"]);
        }else if(str(obj[@"kind"]).length)customArt=YES;
        extent=fmax(extent,num(obj[@"y"]));
    }
    if(!canvasHeight)canvasHeight=extent>950?1778:800;
    BOOL chart=values.count&&[@[@"trend",@"bars",@"metric",@"compare"] containsObject:shot];
    photo=[str(data[@"media"]) length]>0&&!chart&&![shot isEqual:@"quote"];
    customArt=customArt&&!photo&&!chart&&![shot isEqual:@"quote"];
    if(photo)diagram=[str(data[@"caption"]) rangeOfString:@"map|diagram|chart|graphical|infographic|tide|global surface|crew|portrait|group|地图|图解|示意|合影|多镜头" options:NSRegularExpressionSearch|NSCaseInsensitiveSearch].length;
    if([layoutName isEqual:@"fit"])diagram=YES;
    if([layoutName isEqual:@"bleed"])diagram=NO;
    flat=[finishName isEqual:@"flat"];
    glow=[finishName isEqual:@"glow"];
    film35=[finishName isEqual:@"film35"];
    anamorphic=[finishName isEqual:@"anamorphic"];
    imax=[finishName isEqual:@"imax"];
    variety=[finishName isEqual:@"variety"];
    viral=[finishName isEqual:@"viral"];
    if(!finishName.length){
        variety=[archetype rangeOfString:@"综艺|花字|variety" options:NSRegularExpressionSearch|NSCaseInsensitiveSearch].length>0;
        viral=[archetype rangeOfString:@"抖音|TikTok|爆款|viral" options:NSRegularExpressionSearch|NSCaseInsensitiveSearch].length>0;
    }
    bg=color(design[@"bg"],customArt&&artBackdrop?artBG:bg);
    dark=luminance(bg)<.179;
    fg=readable(color(design[@"fg"],fg),bg,3);
    accent=color(design[@"accent"],accent);
    second=color(design[@"second"],design[@"accent"]?mix(accent,fg,.42):second);
    muted=readable(mix(fg,bg,.23),bg,4.5);
    textCache=[NSMutableDictionary dictionary];
    NSString *path=data[@"media"];
    if(path.length>0){
        NSURL *url=[NSURL fileURLWithPath:path];
        if([@[@"mp4",@"mov",@"m4v"] containsObject:path.pathExtension.lowercaseString]){
            movie=[AVURLAsset URLAssetWithURL:url options:nil];
            double duration=CMTimeGetSeconds(movie.duration);
            mediaStart=duration>0?fmod(num(data[@"mediaStart"]),duration):0;
            [self startMovieAt:mediaStart];
        }else{
            CGImageSourceRef source=CGImageSourceCreateWithURL((__bridge CFURLRef)url,NULL);
            if(source){
                NSDictionary *options=@{(id)kCGImageSourceCreateThumbnailFromImageAlways:@YES,
                    (id)kCGImageSourceThumbnailMaxPixelSize:@(MAX(width,height)*1.4),
                    (id)kCGImageSourceCreateThumbnailWithTransform:@YES,(id)kCGImageSourceShouldCacheImmediately:@YES};
                still=CGImageSourceCreateThumbnailAtIndex(source,0,(__bridge CFDictionaryRef)options);
                CFRelease(source);
            }
        }
    }
    if(photo&&!still){
        if(!trackOutput)return nil;
        [self advanceMovie];
        if(!sample)return nil;
    }
    if(!photo||diagram)[self makePaper];
    return self;
}
-(void)dealloc{
    if(still)CGImageRelease(still);
    if(paper)CGImageRelease(paper);
    if(sample)CFRelease(sample);
    [reader cancelReading];
}
-(void)startMovieAt:(double)offset{
    [reader cancelReading];reader=nil;trackOutput=nil;
    __block AVAssetTrack *track=nil;
    dispatch_semaphore_t done=dispatch_semaphore_create(0);
    [movie loadTracksWithMediaType:AVMediaTypeVideo completionHandler:^(NSArray<AVAssetTrack*> *tracks,NSError *err){
        track=tracks.firstObject;dispatch_semaphore_signal(done);
    }];
    if(dispatch_semaphore_wait(done,dispatch_time(DISPATCH_TIME_NOW,6*NSEC_PER_SEC)))return;
    if(!track)return;
    reader=[[AVAssetReader alloc]initWithAsset:movie error:nil];
    if(offset>0&&CMTimeGetSeconds(movie.duration)>offset+.1){
        CMTime first=CMTimeMakeWithSeconds(offset,600);
        reader.timeRange=CMTimeRangeFromTimeToTime(first,movie.duration);
    }
    trackOutput=[[AVAssetReaderTrackOutput alloc]initWithTrack:track outputSettings:@{(id)kCVPixelBufferPixelFormatTypeKey:@(kCVPixelFormatType_32BGRA)}];
    trackOutput.alwaysCopiesSampleData=NO;
    if([reader canAddOutput:trackOutput]){
        [reader addOutput:trackOutput];if([reader startReading])return;
    }
    trackOutput=nil;
}
-(void)advanceMovie{
    if(!trackOutput)return;
    double duration=CMTimeGetSeconds(movie.duration);
    double target=duration>0?fmod(seconds+mediaStart,duration):seconds;
    if((sample&&target<sampleTime-.15)||(!sample&&coverFrame&&target>mediaStart+1)||(!sample&&target<mediaStart-.15)){
        if(sample)CFRelease(sample);sample=NULL;[self startMovieAt:target];
    }
    for(int i=0;i<128&&(!sample||sampleTime<target-0.002);i++){
        CMSampleBufferRef next=[trackOutput copyNextSampleBuffer];if(!next)break;
        if(sample)CFRelease(sample);
        sample=next;sampleTime=CMTimeGetSeconds(CMSampleBufferGetPresentationTimeStamp(sample));
    }
}
-(void)makePaper{
    Canvas c=bitmap(NULL,width,height,0);if(!c)return;
    // 微颗粒与电影光学光晕合并一次。每帧只拷贝底片。
    uint32_t seed=381+idx;
    for(int y=0;y<height;y++){
        uint32_t *row=(uint32_t*)((uint8_t*)CGBitmapContextGetData(c)+y*CGBitmapContextGetBytesPerRow(c));
        double dy=(double)y/height;
        for(int x=0;x<width;x++){
            double dx=(double)x/width;
            double rad=hypot((dx-.5)*1.12,(dy-.46)*1.08);
            double d=(glow||film35||anamorphic||imax)?fmax(0,1-hypot((dx-.64)*.95,(dy-.62)*1.32)):0;
            Ink tint=mix(bg,second,d*d*(dark?(imax?.12:.20):.08));
            if(glow||film35)tint=mix(tint,accent,clamp(.68-dx)*dy*(film35?.11:.16));
            if(film35||anamorphic||imax){
                double vig=pow(clamp((rad-.34)/.72),1.7)*(imax?.26:.20);
                tint=mix(tint,0x050608,vig);
            }
            int grainAmp=flat?0:imax?3:film35?11:(variety||viral)?4:8;
            int noise=grainAmp>0?(int)(rnd(&seed)*grainAmp)-(grainAmp/2):0;
            row[x]=0xff000000|MIN(255,MAX(0,(int)(tint>>16)+noise))<<16|
                MIN(255,MAX(0,(int)((tint>>8)&255)+noise))<<8|MIN(255,MAX(0,(int)(tint&255)+noise));
        }
    }
    if(glow&&customArt){
        light(c,accent,.15,width*.43,height*.48,0,0,width*.62);
        light(c,second,.08,width*.66,height*.53,0,0,width*.43);
    }
    if(film35){
        // Soft warm halation bloom on upper key-light zone
        light(c,0xFFB469,.11,width*.52,height*.28,0,0,width*.56);
    }
    if(anamorphic){
        // Subtle horizontal 2x anamorphic streak flare
        CGContextSaveGState(c);
        CGContextTranslateCTM(c,width*.50,height*.30);
        CGContextScaleCTM(c,1.0,0.085);
        light(c,second,.24,0,0,0,0,width*.52);
        light(c,accent,.14,0,0,0,0,width*.28);
        CGContextRestoreGState(c);
    }
    paper=CGBitmapContextCreateImage(c);CGContextRelease(c);
}
static BOOL segmentIntersectsRect(double x1, double y1, double x2, double y2, Box r) {
    double minX = fmin(x1, x2), maxX = fmax(x1, x2);
    double minY = fmin(y1, y2), maxY = fmax(y1, y2);
    if (maxX < r.origin.x || minX > CGRectGetMaxX(r) || maxY < r.origin.y || minY > CGRectGetMaxY(r)) return NO;
    // Axis-aligned fast paths (covers most spine/grid/divider lines)
    if (fabs(x1 - x2) < 1.5 || fabs(y1 - y2) < 1.5) return YES;
    double dx = x2 - x1, dy = y2 - y1;
    double t0 = 0.0, t1 = 1.0;
    double pArr[4] = {-dx, dx, -dy, dy};
    double qArr[4] = {x1 - r.origin.x, CGRectGetMaxX(r) - x1, y1 - r.origin.y, CGRectGetMaxY(r) - y1};
    for (int i = 0; i < 4; i++) {
        if (fabs(pArr[i]) < 1e-9) {
            if (qArr[i] < 0) return NO;
        } else {
            double t = qArr[i] / pArr[i];
            if (pArr[i] < 0) { if (t > t1) return NO; if (t > t0) t0 = t; }
            else { if (t < t0) return NO; if (t < t1) t1 = t; }
        }
    }
    return t0 <= t1;
}
static Ink sampleLocalBackground(Canvas c, Box tb, Ink fallback) {
    double cx = CGRectGetMidX(tb), cy = CGRectGetMidY(tb);
    double lx = fmax(tb.origin.x + 2, tb.origin.x + tb.size.width * 0.12);
    double rx = fmin(CGRectGetMaxX(tb) - 2, tb.origin.x + tb.size.width * 0.88);
    double ty = fmax(tb.origin.y + 2, tb.origin.y + tb.size.height * 0.18);
    double by = fmin(CGRectGetMaxY(tb) - 2, tb.origin.y + tb.size.height * 0.82);
    Ink samples[5] = {
        sampleCanvasPixel(c, lx, ty, fallback),
        sampleCanvasPixel(c, rx, ty, fallback),
        sampleCanvasPixel(c, lx, by, fallback),
        sampleCanvasPixel(c, rx, by, fallback),
        sampleCanvasPixel(c, cx, cy, fallback),
    };
    int darkCount = 0;
    for (int i = 0; i < 5; i++) if (luminance(samples[i]) < 0.22) darkCount++;
    BOOL wantDark = darkCount >= 3;
    for (int i = 0; i < 5; i++) {
        if ((luminance(samples[i]) < 0.22) == wantDark) return samples[i];
    }
    return fallback;
}
static void softShadow(Canvas c, double offsetY, double blur, double alpha) {
    CGColorRef sh = CGColorCreateSRGB(0, 0, 0, alpha);
    CGContextSetShadowWithColor(c, CGSizeMake(0, -offsetY), blur, sh);
    CGColorRelease(sh);
}
static void clearShadow(Canvas c) {
    CGContextSetShadowWithColor(c, CGSizeZero, 0, NULL);
}
// CoreText 的断行结果跨帧复用。严格约束行数、实际宽度和总高度。
-(NSArray *)layoutForText:(NSString *)text in:(Box)b size:(CGFloat)maxSize font:(NSString *)face lines:(int)limit
                    color:(Ink)ink highlight:(NSString *)hl hlInk:(Ink)hlInk {
    if(!text.length||b.size.width<=0||b.size.height<=0)return nil;
    if(limit>=2&&maxSize>=90&&text.length>8){
        NSRange mark=[text rangeOfCharacterFromSet:[NSCharacterSet characterSetWithCharactersInString:@"，：；"]];
        if(mark.location!=NSNotFound&&mark.location>=3&&text.length-mark.location>3&&MAX(mark.location,text.length-mark.location)<=11){
            text=[text stringByReplacingCharactersInRange:mark withString:@"\n"];
        }
    }
    NSString *key=[NSString stringWithFormat:@"%@/%g/%g/%g/%d/%@/%x/%x/%@",face,maxSize,b.size.width,b.size.height,limit,text,ink,hlInk,hl?:@""];
    NSArray *layout=textCache[key];
    if(!layout){
        double size=MIN(maxSize,b.size.height*.89);
        for(int pass=0;pass<44;pass++,size*=.935){
            CTFontRef font=CTFontCreateWithName((__bridge CFStringRef)face,size,NULL);
            CGColorRef baseCol=CGColorCreateSRGB((ink>>16)/255.,((ink>>8)&255)/255.,(ink&255)/255.,1.0);
            NSMutableAttributedString *s=[[NSMutableAttributedString alloc]initWithString:text attributes:@{
                (id)kCTFontAttributeName:(__bridge id)font,
                (id)kCTForegroundColorAttributeName:(__bridge id)baseCol
            }];
            CGColorRelease(baseCol);
            if(hl.length>=2){
                CGColorRef hiCol=CGColorCreateSRGB((hlInk>>16)/255.,((hlInk>>8)&255)/255.,(hlInk&255)/255.,1.0);
                NSRange found=[text rangeOfString:hl options:NSCaseInsensitiveSearch];
                if(found.location!=NSNotFound){
                    [s addAttribute:(id)kCTForegroundColorAttributeName value:(__bridge id)hiCol range:found];
                }
                CGColorRelease(hiCol);
            }
            if(hlInk!=ink&&(variety||viral)){
                NSRegularExpression *numRe=[NSRegularExpression regularExpressionWithPattern:@"[0-9]+(?:\\.[0-9]+)?%?" options:0 error:nil];
                CGColorRef numCol=CGColorCreateSRGB((hlInk>>16)/255.,((hlInk>>8)&255)/255.,(hlInk&255)/255.,1.0);
                for(NSTextCheckingResult *m in [numRe matchesInString:text options:0 range:NSMakeRange(0,text.length)]){
                    [s addAttribute:(id)kCTForegroundColorAttributeName value:(__bridge id)numCol range:m.range];
                }
                CGColorRelease(numCol);
            }
            CTTypesetterRef setter=CTTypesetterCreateWithAttributedString((__bridge CFAttributedStringRef)s);
            CFRelease(font);
            CTLineRef full=CTLineCreateWithAttributedString((__bridge CFAttributedStringRef)s);
            double total=CTLineGetTypographicBounds(full,NULL,NULL,NULL);
            CFRelease(full);
            NSMutableArray *rows=[NSMutableArray array];CFIndex pos=0;
            double balanced=[text containsString:@"\n"]?b.size.width:total>b.size.width ? MIN(b.size.width,total/ceil(total/b.size.width)+size*.45):b.size.width;
            if(total>b.size.width&&total<=b.size.width*1.33&&limit>=2&&size>maxSize*.76){
                CFRelease(setter);continue;
            }
            double maxRowW=0;
            while(pos<s.length && rows.count<limit){
                CFIndex n=CTTypesetterSuggestLineBreak(setter,pos,rows.count+1==limit?b.size.width:balanced);
                if(n<1)break;
                if(pos+n<s.length){
                    NSUInteger boundary=pos+n;
                    NSCharacterSet *letters=[NSCharacterSet letterCharacterSet];
                    if([letters characterIsMember:[text characterAtIndex:boundary-1]]&&[letters characterIsMember:[text characterAtIndex:boundary]]){
                        __block NSRange word=NSMakeRange(NSNotFound,0);
                        [text enumerateSubstringsInRange:NSMakeRange(pos,n+1) options:NSStringEnumerationByWords|NSStringEnumerationSubstringNotRequired usingBlock:^(NSString *part, NSRange span, NSRange outer, BOOL *stop){
                            if(span.location<boundary&&NSMaxRange(span)>boundary){word=span;*stop=YES;}
                        }];
                        if(word.location!=NSNotFound&&word.location>pos&&word.location-pos>=n*.66)n=word.location-pos;
                    }
                }
                if(pos+n<s.length&&s.length-pos-n<=2&&limit>1&&n>=6){
                    NSRange before=[text rangeOfComposedCharacterSequenceAtIndex:pos+n-2];
                    if([text characterAtIndex:pos+n-1]>=0x3000)n=before.location-pos;
                }
                CTLineRef row=CTTypesetterCreateLine(setter,CFRangeMake(pos,n));
                double len=CTLineGetTypographicBounds(row,NULL,NULL,NULL);
                if(len>b.size.width+1){CFRelease(row);break;}
                if(len>maxRowW)maxRowW=len;
                [rows addObject:@[CFBridgingRelease(row),@(len)]];pos+=n;
            }
            CFRelease(setter);
            double totalH=rows.count*size*1.18;
            if(pos==s.length&&totalH<=b.size.height){
                layout=@[@(size),rows,@(maxRowW),@(totalH)];textCache[key]=layout;break;
            }
        }
    }
    return layout;
}
-(double)measureTextWidth:(NSString *)text size:(CGFloat)fontSize font:(NSString *)face {
    if(!text.length)return 0;
    CTFontRef font=CTFontCreateWithName((__bridge CFStringRef)face,fontSize,NULL);
    NSDictionary *attrs=@{(id)kCTFontAttributeName:(__bridge id)font};
    NSAttributedString *s=[[NSAttributedString alloc]initWithString:text attributes:attrs];
    CTLineRef line=CTLineCreateWithAttributedString((__bridge CFAttributedStringRef)s);
    double tw=CTLineGetTypographicBounds(line,NULL,NULL,NULL);
    CFRelease(line);
    CFRelease(font);
    return tw;
}
-(void)styledText:(NSString *)text in:(Box)b size:(CGFloat)maxSize font:(NSString *)face lines:(int)limit
             left:(int)left color:(Ink)ink alpha:(double)a strokeInk:(Ink)strokeInk strokeRatio:(double)strokeRatio
        highlight:(NSString *)hl hlInk:(Ink)hlInk shadow:(BOOL)shadow canvas:(Canvas)c{
    if(!text.length||a<=0||b.size.width<=0||b.size.height<=0)return;
    NSArray *layout=[self layoutForText:text in:b size:maxSize font:face lines:limit color:ink highlight:hl hlInk:hlInk];
    if(!layout)return;
    double size=[layout[0] doubleValue];NSArray *rows=layout[1];
    double y=CGRectGetMidY(b)-(rows.count-1)*size*.59+size*.36;
    CGContextSaveGState(c);
    CGContextSetAlpha(c,clamp(a));
    CGContextSetTextMatrix(c,CGAffineTransformMakeScale(1,-1));
    if(shadow){
        CGColorRef shCol=CGColorCreateSRGB(0,0,0,0.62);
        CGContextSetShadowWithColor(c,CGSizeMake(0,-MAX(2.5,size*0.07)),MAX(3.0,size*0.06),shCol);
        CGColorRelease(shCol);
    }
    for(NSArray *row in rows){
        double start=left==2?CGRectGetMaxX(b)-[row[1] doubleValue]:left?b.origin.x:CGRectGetMidX(b)-[row[1] doubleValue]/2;
        if(strokeRatio>0){
            CGContextSaveGState(c);
            CGContextSetLineJoin(c,kCGLineJoinRound);
            CGContextSetLineWidth(c,MAX(3.0,size*strokeRatio));
            paint(c,strokeInk,1.0);
            CGContextSetTextDrawingMode(c,kCGTextStroke);
            CGContextSetTextPosition(c,start,y);
            CTLineDraw((__bridge CTLineRef)row[0],c);
            CGContextRestoreGState(c);
        }
        CGContextSetTextDrawingMode(c,kCGTextFill);
        CGContextSetTextPosition(c,start,y);
        CTLineDraw((__bridge CTLineRef)row[0],c);
        y+=size*1.18;
    }
    CGContextRestoreGState(c);
}
-(void)text:(NSString *)text in:(Box)b size:(CGFloat)maxSize font:(NSString *)face lines:(int)limit
       left:(int)left color:(Ink)ink alpha:(double)a canvas:(Canvas)c{
    [self styledText:text in:b size:maxSize font:face lines:limit left:left color:ink alpha:a strokeInk:0 strokeRatio:0 highlight:nil hlInk:ink shadow:NO canvas:c];
}
#define TXT(t,b,s,f,l,a,k,v) [self text:(t) in:(b) size:(s) font:(f) lines:(l) left:(a) color:(k) alpha:(v) canvas:c]
#define B CGRectMake
#define HEAVY resolveRegisteredFace(@[@"sans",@"notosans.otf"],@[@"NotoSansSC-Bold",@"PingFangSC-Semibold"],@"PingFangSC-Semibold")
#define SANS resolveRegisteredFace(@[@"sans",@"notosans.otf"],@[@"NotoSansSC-Medium",@"PingFangSC-Medium"],@"PingFangSC-Medium")
#define WENKAI resolveRegisteredFace(@[@"wenkai",@"wenkai.ttf"],@[@"LXGWWenKai-Regular",@"LXGW WenKai"],HEAVY)
#define SERIF resolveRegisteredFace(@[@"serif",@"notoserif.otf"],@[@"NotoSerifSC-Bold",@"Noto Serif SC"],WENKAI)
#define SMILEY resolveRegisteredFace(@[@"smiley",@"smiley.ttf"],@[@"SmileySans-Oblique",@"Smiley Sans"],HEAVY)
#define MONO @"Menlo-Bold"
#define NUM @"AvenirNext-DemiBold"
-(NSString *)face:(NSString *)title{
    NSString *requested=str(design[@"font"]).lowercaseString;
    BOOL asciiOnly=[title rangeOfString:@"^[A-Za-z0-9 .,?!’'-]+$" options:NSRegularExpressionSearch].length>0;
    NSString *face=nil;
    if([requested isEqual:@"wenkai"])face=WENKAI;
    else if([requested isEqual:@"serif"])face=asciiOnly?@"Baskerville-SemiBold":SERIF;
    else if([requested isEqual:@"heavy"])face=HEAVY;
    else if([requested isEqual:@"sans"])face=SANS;
    else if([requested isEqual:@"mono"])face=MONO;
    else if([requested isEqual:@"hand"])face=asciiOnly?@"Noteworthy-Bold":WENKAI;
    else if([requested isEqual:@"condensed"])face=asciiOnly?@"AvenirNextCondensed-Bold":SMILEY;
    if(!face){
        if(variety||viral)face=asciiOnly?@"AvenirNextCondensed-Bold":SMILEY;
        else if([theme isEqual:@"noir-cinema"]||[theme isEqual:@"ink-jade"]||[theme isEqual:@"warm-editorial"])face=asciiOnly?@"Baskerville-SemiBold":WENKAI;
        else face=HEAVY;
    }
    return face;
}
-(Box)customArtBounds{
    double minX=1e9,minY=1e9,maxX=-1e9,maxY=-1e9;
    BOOL found=NO;
    for(id item in art){
        if(![item isKindOfClass:NSDictionary.class])continue;
        NSDictionary *obj=item;
        NSString *kind=str(obj[@"kind"]);
        double x=num(obj[@"x"]),y=num(obj[@"y"]),a=num(obj[@"w"]),b=num(obj[@"h"]);
        if([kind isEqual:@"circle"])b=a;
        if(artBackdrop&&[kind isEqual:@"rect"]&&a>=980&&b>=780&&x<=5&&y<=5)continue;
        BOOL ellipse=[kind isEqual:@"ellipse"]||[kind isEqual:@"circle"];
        double ix0=0,iy0=0,ix1=0,iy1=0;
        BOOL ok=NO;
        if([kind isEqual:@"rect"]){
            ix0=fmin(x,x+a);ix1=fmax(x,x+a);iy0=fmin(y,y+b);iy1=fmax(y,y+b);ok=(a!=0||b!=0);
        }else if(ellipse){
            ix0=x-fabs(a)*0.5;ix1=x+fabs(a)*0.5;iy0=y-fabs(b)*0.5;iy1=y+fabs(b)*0.5;ok=(a!=0||b!=0);
        }else if([kind isEqual:@"line"]){
            ix0=fmin(x,x+a);ix1=fmax(x,x+a);iy0=fmin(y,y+b);iy1=fmax(y,y+b);ok=YES;
        }else if([kind isEqual:@"figure"]){
            double fh=fabs(b)>1?fabs(b):100;
            ix0=x-fh*0.35;ix1=x+fh*0.35;iy0=y-fh*1.05;iy1=y+fh*0.05;ok=YES;
        }else if([kind isEqual:@"scatter"]){
            ix0=x;ix1=x+a;iy0=y;iy1=y+b;ok=(a>0&&b>0);
        }else if([kind isEqual:@"text"]){
            if(coverFrame)continue;
            NSString *txt=str(obj[@"text"]);
            if(!txt.length)continue;
            double sz=fmax(20,fmin(140,num(obj[@"size"])?:44));
            double tx=fmax(20,fmin(x,900));
            double maxSpan=fmin(980-tx,a>0?a:980-tx);
            double estW=fmin(maxSpan,[self measureTextWidth:txt size:sz font:[self face:txt]]);
            if(a>0){
                ix0=tx;ix1=tx+estW;
                // Centered inside explicit box when a > 0
                if(estW<a){double pad=(a-estW)*0.5;ix0=tx+pad;ix1=ix0+estW;}
            }else{
                ix0=tx;ix1=tx+estW;
            }
            if(b>0){iy0=y;iy1=y+b;}
            else{iy0=fmax(8,y-sz*0.88);iy1=iy0+sz*1.24;}
            ok=YES;
        }else if([kind isEqual:@"path"]||[kind isEqual:@"polygon"]){
            NSScanner *scan=[NSScanner scannerWithString:str(obj[@"d"])];
            scan.charactersToBeSkipped=[NSCharacterSet characterSetWithCharactersInString:@" ,\n\t\r"];
            NSCharacterSet *cmd=[NSCharacterSet characterSetWithCharactersInString:@"MLQCZ"];
            for(int op=0;op<180;op++){
                NSString *tag=nil;if(![scan scanCharactersFromSet:cmd intoString:&tag])break;
                if([tag isEqual:@"Z"])continue;
                int n=[tag isEqual:@"C"]?6:[tag isEqual:@"Q"]?4:2;
                double coords[6];BOOL valid=YES;
                for(int k=0;k<n;k++)if(![scan scanDouble:&coords[k]]||!isfinite(coords[k])||fabs(coords[k])>5000){valid=NO;break;}
                if(!valid)break;
                for(int k=0;k<n;k+=2){
                    if(!ok){ix0=ix1=coords[k];iy0=iy1=coords[k+1];ok=YES;}
                    else{ix0=fmin(ix0,coords[k]);ix1=fmax(ix1,coords[k]);iy0=fmin(iy0,coords[k+1]);iy1=fmax(iy1,coords[k+1]);}
                }
            }
        }
        if(ok){
            if(!found){minX=ix0;minY=iy0;maxX=ix1;maxY=iy1;found=YES;}
            else{minX=fmin(minX,ix0);minY=fmin(minY,iy0);maxX=fmax(maxX,ix1);maxY=fmax(maxY,iy1);}
        }
    }
    if(!found||maxX<=minX||maxY<=minY)return CGRectZero;
    return B(minX,minY,maxX-minX,maxY-minY);
}
-(BOOL)custom:(Canvas)c{
    int drawn=0;
    double smoothP=.5-.5*cos(clamp(p)*M_PI);
    NSMutableArray<NSDictionary *> *textItems=[NSMutableArray array];
    NSMutableArray<NSArray<NSNumber *> *> *lineSegs=[NSMutableArray array];
    // Pass 1: Draw all non-text shapes and collect line/divider segments for knockout checks.
    for(id item in art){
        if(![item isKindOfClass:NSDictionary.class]||drawn>=32)continue;
        NSDictionary *obj=item;
        NSString *kind=str(obj[@"kind"]);
        double x=num(obj[@"x"]),y=num(obj[@"y"]),a=num(obj[@"w"]),b=num(obj[@"h"]);
        if([kind isEqual:@"circle"])b=a;
        BOOL ellipse=[kind isEqual:@"ellipse"]||[kind isEqual:@"circle"];
        if(![@[@"line",@"rect",@"text",@"path",@"polygon",@"figure",@"scatter"] containsObject:kind]&&!ellipse)continue;
        if(artBackdrop&&[kind isEqual:@"rect"]&&a>=980&&b>=780&&x<=5&&y<=5)continue;
        if([kind isEqual:@"text"]){
            [textItems addObject:obj];
            drawn++;
            continue;
        }
        double delay=fmin(.42,clamp(num(obj[@"delay"])));
        if(!drawn)delay=0;
        if(coverFrame)delay=0;
        double alpha=delay>0?ease((p-delay)/.16):1;
        double ox=x+(ellipse?0:a*.5),oy=y+(ellipse?0:b*.5);
        if([kind isEqual:@"path"]||[kind isEqual:@"polygon"]){ox=500;oy=400;}
        if(obj[@"pivotX"])ox=num(obj[@"pivotX"]);
        if(obj[@"pivotY"])oy=num(obj[@"pivotY"]);
        double cycles=fmin(10,fmax(0,num(obj[@"swing"])));
        double turn=cycles?sin(p*cycles*2*M_PI):smoothP;
        double tx=smoothP*num(obj[@"dx"]);
        double ty=smoothP*num(obj[@"dy"])+14*(1-alpha);
        CGContextSaveGState(c);
        CGContextSetLineCap(c,kCGLineCapRound);
        CGContextSetLineJoin(c,kCGLineJoinRound);
        CGContextTranslateCTM(c,ox+tx,oy+ty);
        CGContextRotateCTM(c,num(obj[@"rotate"])*turn*M_PI/180);
        CGContextTranslateCTM(c,-ox,-oy);
        Ink fill=color(obj[@"fill"],fg),stroke=color(obj[@"stroke"],accent);
        if([kind isEqual:@"line"]){
            [lineSegs addObject:@[@(x+tx),@(y+ty),@(x+a+tx),@(y+b+ty)]];
        }
        if(ellipse&&glow&&a>18&&a<175&&MAX(((fill>>8)&255),(fill>>16))>90&&![str(obj[@"fill"]) isEqual:@"none"]){
            light(c,fill,.66*alpha,x,y,0,0,a*(1.66+.23*sin(p*M_PI*2)));
            if(a>65)light(c,fill,.37*alpha,x,y,0,0,a*3.45);
        }
        if([kind isEqual:@"figure"]){
            figureOnPaper(c,obj,p,color(obj[@"stroke"],fill),alpha,bg,fg);
        }else if([kind isEqual:@"scatter"]){
            uint32_t seed=432+drawn;
            int count=fmin(280,fmax(1,num(obj[@"count"])?:60));
            for(int i=0;i<count;i++){
                double r=(num(obj[@"size"])?:4)*(.28+.72*rnd(&seed));
                double px=x+a*rnd(&seed)+3*sin(seconds+i),py=y+b*rnd(&seed)+5*cos(seconds*.65+i);
                oval(c,px,py,r,r,fill,alpha*(.25+.75*rnd(&seed)),0);
            }
        }else{
            BOOL shouldFill=!([kind isEqual:@"path"]&&!obj[@"fill"]&&obj[@"stroke"])&&![kind isEqual:@"line"]&&![str(obj[@"fill"]) isEqual:@"none"];
            BOOL shouldStroke=(!shouldFill||str(obj[@"stroke"]).length>0)&&![str(obj[@"stroke"]) isEqual:@"none"];
            CGContextBeginPath(c);
            if(ellipse){
                CGContextAddEllipseInRect(c,B(x-a/2,y-b/2,a,b));
            }else if([kind isEqual:@"rect"]){
                double sw=fmin(60,fmax(1,num(obj[@"width"])?:4));
                if(shouldStroke&&!shouldFill&&sw<=4.5&&a>=40&&b>=40){
                    // Track perimeter edges of thin framed boxes so overlapping text gets clean matte knockout
                    [lineSegs addObject:@[@(x+tx),@(y+ty),@(x+a+tx),@(y+ty)]];
                    [lineSegs addObject:@[@(x+tx),@(y+b+ty),@(x+a+tx),@(y+b+ty)]];
                    [lineSegs addObject:@[@(x+tx),@(y+ty),@(x+tx),@(y+b+ty)]];
                    [lineSegs addObject:@[@(x+a+tx),@(y+ty),@(x+a+tx),@(y+b+ty)]];
                }
                if(a>=40&&b>=40){
                    double rad=fmin(10,fmin(a,b)*0.08);
                    CGPathRef rp=CGPathCreateWithRoundedRect(B(x,y,a,b),rad,rad,NULL);
                    CGContextAddPath(c,rp);
                    CGPathRelease(rp);
                }else{
                    CGContextAddRect(c,B(x,y,a,b));
                }
            }else if([kind isEqual:@"line"]){
                CGContextMoveToPoint(c,x,y);CGContextAddLineToPoint(c,x+a,y+b);
            }else{
                NSScanner *scan=[NSScanner scannerWithString:str(obj[@"d"])];
                scan.charactersToBeSkipped=[NSCharacterSet characterSetWithCharactersInString:@" ,\n\t\r"];
                NSCharacterSet *cmd=[NSCharacterSet characterSetWithCharactersInString:@"MLQCZ"];
                for(int op=0;op<180;op++){
                    NSString *tag=nil;if(![scan scanCharactersFromSet:cmd intoString:&tag])break;
                    if([tag isEqual:@"Z"]){CGContextClosePath(c);continue;}
                    int n=[tag isEqual:@"C"]?6:[tag isEqual:@"Q"]?4:2;
                    double coords[6];BOOL valid=YES;
                    for(int k=0;k<n;k++)if(![scan scanDouble:&coords[k]]||!isfinite(coords[k])||fabs(coords[k])>5000){valid=NO;break;}
                    if(!valid)break;
                    if([tag isEqual:@"M"])CGContextMoveToPoint(c,coords[0],coords[1]);
                    else if(n==2)CGContextAddLineToPoint(c,coords[0],coords[1]);
                    else if(n==4)CGContextAddQuadCurveToPoint(c,coords[0],coords[1],coords[2],coords[3]);
                    else CGContextAddCurveToPoint(c,coords[0],coords[1],coords[2],coords[3],coords[4],coords[5]);
                }
            }
            CGContextSetRGBFillColor(c,(fill>>16)/255.,((fill>>8)&255)/255.,(fill&255)/255.,alpha);
            CGContextSetRGBStrokeColor(c,(stroke>>16)/255.,((stroke>>8)&255)/255.,(stroke&255)/255.,alpha);
            CGContextSetLineWidth(c,fmin(60,fmax(1,num(obj[@"width"])?:4)));
            if(!CGContextIsPathEmpty(c)){
                if(shouldFill&&[kind isEqual:@"rect"]&&a>=40&&b>=40&&a<920&&b<680&&fill!=bg){
                    softShadow(c, 6, 14, dark ? 0.24 : 0.08);
                }
                if(shouldStroke&&glow){
                    CGContextSetLineJoin(c,kCGLineJoinRound);CGContextSetLineCap(c,kCGLineCapRound);
                    CGPathRef path=CGContextCopyPath(c);
                    double sw=fmin(60,fmax(1,num(obj[@"width"])?:4));
                    if(ellipse||[kind isEqual:@"path"]||[kind isEqual:@"line"]){
                        for(int step=3;step>0;step--){
                            CGContextSetRGBStrokeColor(c,(stroke>>16)/255.,((stroke>>8)&255)/255.,(stroke&255)/255.,alpha*.067);
                            CGContextSetLineWidth(c,sw*(1+step*1.72));CGContextStrokePath(c);CGContextAddPath(c,path);
                        }
                        CGContextSetRGBStrokeColor(c,(stroke>>16)/255.,((stroke>>8)&255)/255.,(stroke&255)/255.,alpha);
                        CGContextSetLineWidth(c,sw);
                    }
                    if(!shouldFill&&!coverFrame&&!ellipse&&([kind isEqual:@"path"]||[kind isEqual:@"line"])){
                        CGFloat dashes[]={48,248};
                        CGContextSetLineDash(c,-seconds*89,dashes,2);
                        CGContextSetRGBStrokeColor(c,1,1,1,.74*alpha);
                        CGContextSetLineWidth(c,sw*.55);
                        CGContextStrokePath(c);CGContextAddPath(c,path);CGContextSetLineDash(c,0,NULL,0);
                        CGContextSetLineWidth(c,sw);CGContextSetRGBStrokeColor(c,(stroke>>16)/255.,((stroke>>8)&255)/255.,(stroke&255)/255.,alpha*.72);
                    }
                    CGPathRelease(path);
                }
                if(shouldFill&&shouldStroke){
                    CGContextFillPath(c);
                    clearShadow(c);
                    // Re-add clean rounded rect path or skip double-stroke artifact if needed
                    if([kind isEqual:@"rect"]&&a>=40&&b>=40){
                        double rad=fmin(10,fmin(a,b)*0.08);
                        CGPathRef rp=CGPathCreateWithRoundedRect(B(x,y,a,b),rad,rad,NULL);
                        CGContextAddPath(c,rp);CGPathRelease(rp);
                    }else if([kind isEqual:@"rect"]){
                        CGContextAddRect(c,B(x,y,a,b));
                    }else if(ellipse){
                        CGContextAddEllipseInRect(c,B(x-a/2,y-b/2,a,b));
                    }else{
                        NSScanner *scan=[NSScanner scannerWithString:str(obj[@"d"])];
                        scan.charactersToBeSkipped=[NSCharacterSet characterSetWithCharactersInString:@" ,\n\t\r"];
                        NSCharacterSet *cmd=[NSCharacterSet characterSetWithCharactersInString:@"MLQCZ"];
                        for(int op=0;op<180;op++){
                            NSString *tag=nil;if(![scan scanCharactersFromSet:cmd intoString:&tag])break;
                            if([tag isEqual:@"Z"]){CGContextClosePath(c);continue;}
                            int n=[tag isEqual:@"C"]?6:[tag isEqual:@"Q"]?4:2;
                            double coords[6];BOOL valid=YES;
                            for(int k=0;k<n;k++)if(![scan scanDouble:&coords[k]]||!isfinite(coords[k])||fabs(coords[k])>5000){valid=NO;break;}
                            if(!valid)break;
                            if([tag isEqual:@"M"])CGContextMoveToPoint(c,coords[0],coords[1]);
                            else if(n==2)CGContextAddLineToPoint(c,coords[0],coords[1]);
                            else if(n==4)CGContextAddQuadCurveToPoint(c,coords[0],coords[1],coords[2],coords[3]);
                            else CGContextAddCurveToPoint(c,coords[0],coords[1],coords[2],coords[3],coords[4],coords[5]);
                        }
                    }
                    CGContextStrokePath(c);
                }else{
                    CGContextDrawPath(c,shouldFill?kCGPathFill:kCGPathStroke);
                    clearShadow(c);
                }
            }else drawn--;
        }
        CGContextRestoreGState(c);drawn++;
    }
    // Pass 2: Draw text strictly on top with SVG baseline semantics, local contrast sampling,
    // text-vs-text de-overlap, and rounded matte knockout over crossing lines.
    if(!coverFrame&&textItems.count>0){
        double artH=activeArtHeight>100?activeArtHeight:800;
        NSMutableArray<NSValue *> *placed=[NSMutableArray array];
        int textIdx=0;
        for(NSDictionary *obj in textItems){
            NSString *txt=str(obj[@"text"]);
            if(!txt.length){textIdx++;continue;}
            double x=num(obj[@"x"]),y=num(obj[@"y"]),a=num(obj[@"w"]),b=num(obj[@"h"]);
            double delay=fmin(.42,clamp(num(obj[@"delay"])));
            double alpha=delay>0?ease((p-delay)/.16):1;
            double tx=smoothP*num(obj[@"dx"]),ty=smoothP*num(obj[@"dy"])+12*(1-alpha);
            double size=fmax(20,fmin(140,num(obj[@"size"])?:44));
            x=fmax(20,fmin(x+tx,900));
            double span=fmin(980-x,a>0?a:980-x);
            int maxLines=1;
            Box tb;
            if(b>0){
                tb=B(x,y+ty,span,b);
                maxLines=3;
            }else{
                // SVG baseline semantics: glyphs sit above baseline y
                double topY=fmax(8,y+ty-size*0.88);
                tb=B(x,topY,span,size*1.24);
                maxLines=1;
            }
            for(int pass=0;pass<3;pass++){
                BOOL moved=NO;
                for(NSValue *v in placed){
                    Box prev=CGRectZero;
                    [v getValue:&prev];
                    double ox=fmin(CGRectGetMaxX(tb),CGRectGetMaxX(prev))-fmax(tb.origin.x,prev.origin.x);
                    double oy=fmin(CGRectGetMaxY(tb),CGRectGetMaxY(prev))-fmax(tb.origin.y,prev.origin.y);
                    if(ox>12&&oy>4){
                        double nextY=CGRectGetMaxY(prev)+6;
                        if(nextY+tb.size.height<=artH-8){
                            tb.origin.y=nextY;
                            moved=YES;
                        }
                    }
                }
                if(!moved)break;
            }
            int align=a<=0?1:0;
            NSString *face=[self face:txt];
            Ink rawFill=color(obj[@"fill"],fg);
            Ink localBg=sampleLocalBackground(c,tb,bg);
            Ink finalFill=readable(rawFill,localBg,3.0);
            NSArray *layout=[self layoutForText:txt in:tb size:size font:face lines:maxLines color:finalFill highlight:nil hlInk:finalFill];
            if(layout){
                double maxRowW=[layout[2] doubleValue];
                double totalH=[layout[3] doubleValue];
                double bx=align==1?tb.origin.x:(CGRectGetMidX(tb)-maxRowW*0.5);
                double by=CGRectGetMidY(tb)-totalH*0.5;
                Box tight=B(bx-10,by-4,maxRowW+20,totalH+8);
                BOOL hitLine=NO;
                for(NSArray<NSNumber *> *seg in lineSegs){
                    if(segmentIntersectsRect(seg[0].doubleValue,seg[1].doubleValue,seg[2].doubleValue,seg[3].doubleValue,tight)){
                        hitLine=YES;break;
                    }
                }
                if(hitLine){
                    Ink matteBg=sampleLocalBackground(c,tight,localBg);
                    roundRect(c,tight,6,matteBg,0.96*alpha,0,0,0);
                }
                [placed addObject:[NSValue valueWithBytes:&tight objCType:@encode(CGRect)]];
            }
            CGContextSaveGState(c);
            double ox=CGRectGetMidX(tb),oy=CGRectGetMidY(tb);
            double cycles=fmin(10,fmax(0,num(obj[@"swing"])));
            double turn=cycles?sin(p*cycles*2*M_PI):smoothP;
            double rot=num(obj[@"rotate"])*turn*M_PI/180;
            if(fabs(rot)>0.0001){
                CGContextTranslateCTM(c,ox,oy);
                CGContextRotateCTM(c,rot);
                CGContextTranslateCTM(c,-ox,-oy);
            }
            TXT(txt,tb,size,face,maxLines,align,finalFill,alpha);
            CGContextRestoreGState(c);
            textIdx++;
        }
    }
    return drawn>0;
}
// 每个图解在 1000 × 800 的局部画布上绘制。数值只取导演给出的实数。
-(void)graph:(Canvas)c{
    NSInteger n=MIN(5,MIN(labels.count,values.count));
    double lo=0,hi=0;
    for(int i=0;i<n;i++){double v=[values[i] doubleValue];hi=fmax(v,hi);lo=fmin(v,lo);}
    double span=hi-lo;if(span<1e-10)span=1;
    for(int j=0;j<=4;j++)line(c,48,160+j*115,952,160+j*115,1.2,muted,.15);
    double zero=160+hi/span*460;
    line(c,48,zero,952,zero,2,muted,.42);
    BOOL trend=[shot isEqual:@"trend"]&&n>1;
    double lastX=0,lastY=0;
    if(trend&&n>1){
        CGMutablePathRef area=CGPathCreateMutable();
        double maxDraw=0;
        for(int i=0;i<n;i++){
            double value=[values[i] doubleValue],dx=904./n,x=48+dx*(i+.5),t=ease((p-i*.20/n)/.30);
            double y=zero-value/span*460*t;
            if(!i){CGPathMoveToPoint(area,NULL,x,zero);CGPathAddLineToPoint(area,NULL,x,y);}
            else CGPathAddLineToPoint(area,NULL,x,y);
            maxDraw=x;
        }
        CGPathAddLineToPoint(area,NULL,maxDraw,zero);
        CGPathCloseSubpath(area);
        CGContextSaveGState(c);
        CGContextAddPath(c,area);CGContextClip(c);
        CGFloat gr=((accent>>16)&255)/255.,gg=((accent>>8)&255)/255.,gb=(accent&255)/255.;
        CGFloat comps[]={gr,gg,gb,0.24,gr,gg,gb,0.01};
        CGFloat stops[]={0,1};
        CGGradientRef gRef=CGGradientCreateWithColorComponents(rgb(),comps,stops,2);
        CGContextDrawLinearGradient(c,gRef,CGPointMake(0,160),CGPointMake(0,zero),0);
        CGGradientRelease(gRef);
        CGContextRestoreGState(c);
        CGPathRelease(area);
    }
    for(int i=0;i<n;i++){
        double value=[values[i] doubleValue],dx=904./n,x=48+dx*(i+.5),t=ease((p-i*.20/n)/.30);
        double y=zero-value/span*460*t;
        Ink tint=i==n-1?accent:mix(second,fg,.18);
        if(trend){
            if(i)line(c,lastX,lastY,x,y,7.5,tint,t);
            if(i==n-1)oval(c,x,y,32+6*sin(p*M_PI*4),32+6*sin(p*M_PI*4),accent,t*.18,0);
            oval(c,x,y,20,20,tint,t*.22,0);oval(c,x,y,10.5,10.5,tint,t,0);
            lastX=x;lastY=y;
        }else{
            double bw=MIN(176,dx*.56);
            double barH=fabs(zero-y);
            CGContextSaveGState(c);
            if(barH>6)softShadow(c, 8, 16, dark ? 0.25 : 0.10);
            roundRect(c,B(x-bw/2,MIN(zero,y),bw,barH),14,tint,0.96,0,0,0);
            CGContextRestoreGState(c);
        }
        NSString *numStr=[NSString stringWithFormat:@"%@%@",values[i],str(scene[@"unit"])];
        if(trend)continue;
        double numY=value>=0?fmax(16,y-92):(y+18);
        TXT(numStr,B(x-dx*.48,numY,dx*.96,72),60,NUM,1,NO,i==n-1?accent:fg,t);
        TXT(labels[i],B(x-dx*.46,668,dx*.92,96),36,SANS,2,NO,fg,0.92);
    }
    if(trend)for(int i=0;i<n;i++){
        NSString *number=[NSString stringWithFormat:@"%@%@",values[i],str(scene[@"unit"])];
        double dx=904./n,x=48+dx*(i+.5);
        TXT(number,B(x-dx*.48,38,dx*.96,82),58,NUM,1,NO,i==n-1?accent:fg,ease((p-i*.24/n)/.31));
        TXT(labels[i],B(x-dx*.46,664,dx*.92,96),36,SANS,2,NO,fg,0.92);
    }
}
-(void)sequence:(Canvas)c{
    int n=(int)MIN(4,labels.count);
    double gap=22;
    double cardH=fmin(144,(680.-gap*(n-1))/n);
    double totalH=n*cardH+(n-1)*gap;
    double startY=(800.-totalH)*0.5;
    BOOL dated=[shot isEqual:@"timeline"]&&values.count==n;
    Ink cardBg=dark?mix(bg,0xFFFFFF,.07):0xFFFFFF;
    for(int i=0;i<n;i++){
        double t=ease((p-.34*i/n)/.24);
        BOOL focus=coverFrame?(i==n-1):(MIN(n-1,(int)(p*n))==i);
        double cy=startY+i*(cardH+gap)+16*(1-t);
        Box card=B(44,cy,912,cardH);
        CGContextSaveGState(c);
        CGContextSetAlpha(c,clamp(t));
        softShadow(c, focus?10:6, focus?22:14, dark?(focus?.32:.18):(focus?.12:.06));
        roundRect(c,card,22,cardBg,dark?(focus?.92:.68):(focus?.98:.86),focus?accent:fg,focus?.55:.10,focus?2.2:1.2);
        CGContextRestoreGState(c);
        double tx=card.origin.x+32;
        if(dated){
            NSString *valStr=[values[i] respondsToSelector:@selector(stringValue)]?[values[i] stringValue]:str(values[i]);
            TXT(valStr,B(tx,cy+14,176,cardH-28),48,NUM,1,1,focus?accent:muted,t);
            tx+=192;
        }else{
            double bx=tx+28,by=cy+cardH*0.5;
            oval(c,bx,by,26,26,focus?accent:mix(muted,bg,.45),t,0);
            NSString *stepIdx=[NSString stringWithFormat:@"%d",i+1];
            TXT(stepIdx,B(bx-26,by-24,52,48),28,NUM,1,0,focus?0xFFFFFF:fg,t);
            tx+=78;
        }
        double textW=CGRectGetMaxX(card)-32-tx;
        TXT(labels[i],B(tx,cy+16,textW,cardH-32),focus?46:40,focus?SERIF:SANS,2,1,focus?fg:muted,t*(focus?1:.82));
    }
}
-(void)compare:(Canvas)c{
    Ink leftBg=dark?mix(bg,0xFFFFFF,.06):mix(bg,0x000000,.035);
    Ink rightBg=dark?mix(bg,accent,.12):0xFFFFFF;
    if(isLandscape&&!titleVisible){
        // Side-by-side editorial contrast cards on wide canvas
        double cardW=432,cardH=540,gap=48;
        double startX=(1000.-cardW*2-gap)*0.5,startY=130;
        for(int i=0;i<2;i++){
            double t=ease((p-.16*i)/.28);
            double x=startX+i*(cardW+gap)+(i?22:-22)*(1-t);
            Box card=B(x,startY,cardW,cardH);
            CGContextSaveGState(c);
            CGContextSetAlpha(c,clamp(t));
            softShadow(c, i?14:8, i?28:18, dark?(i?.36:.20):(i?.14:.07));
            roundRect(c,card,28,i?rightBg:leftBg,i?.96:.90,i?accent:fg,i?.62:.12,i?2.5:1.4);
            CGContextRestoreGState(c);
            NSString *tag=i?@"转变 / 真相":@"过去 / 误区";
            TXT(tag,B(x+38,startY+44,cardW-76,40),24,HEAVY,1,1,i?accent:muted,t*.92);
            if(values.count>=2){
                NSString *number=[NSString stringWithFormat:@"%@%@",values[i],str(scene[@"unit"])];
                TXT(number,B(x+38,startY+124,cardW-76,148),116,NUM,1,1,i?accent:fg,t);
                TXT(labels[i],B(x+38,startY+300,cardW-76,196),44,WENKAI,3,1,fg,t);
            }else{
                TXT(labels[i],B(x+38,startY+126,cardW-76,340),64,SERIF,4,1,i?fg:muted,t);
            }
        }
    }else{
        // Stacked cards for narrow/split column or portrait
        double cardW=904,cardH=296,gap=36;
        double startY=(800.-cardH*2-gap)*0.5;
        for(int i=0;i<2;i++){
            double t=ease((p-.16*i)/.28);
            double y=startY+i*(cardH+gap)+20*(1-t);
            Box card=B(48,y,cardW,cardH);
            CGContextSaveGState(c);
            CGContextSetAlpha(c,clamp(t));
            softShadow(c, i?12:8, i?24:16, dark?(i?.32:.18):(i?.13:.07));
            roundRect(c,card,26,i?rightBg:leftBg,i?.96:.90,i?accent:fg,i?.60:.12,i?2.4:1.3);
            CGContextRestoreGState(c);
            if(values.count>=2){
                NSString *number=[NSString stringWithFormat:@"%@%@",values[i],str(scene[@"unit"])];
                TXT(number,B(84,y+30,cardW-72,116),104,NUM,1,1,i?accent:fg,t);
                TXT(labels[i],B(84,y+154,cardW-72,112),46,WENKAI,2,1,fg,t);
            }else{
                TXT(labels[i],B(84,y+38,cardW-72,220),68,SERIF,3,1,i?fg:muted,t);
            }
        }
    }
}
-(void)illustrate:(Canvas)c{
    double settle=coverFrame?1:ease(seconds/.35);
    // Restrained ambient editorial backdrop (zero messy spirographs or dot grids)
    light(c,accent,dark?.14:.075,680,290,0,0,460);
    light(c,second,dark?.10:.055,280,560,0,0,380);
    uint32_t seed=381+idx*97;
    for(int i=0;i<18;i++){
        double mx=80+rnd(&seed)*840+sin(p*2.4+i)*22;
        double my=90+rnd(&seed)*620+cos(p*1.9+i*1.3)*18;
        double mr=2+rnd(&seed)*4;
        oval(c,mx,my,mr,mr,i%3==0?accent:fg,(dark?.14:.07)*(.5+.5*sin(p*3.5+i)),0);
    }
    if(titleVisible){
        // Left column already carries the headline; keep right side calm and architectural.
        double ruleW=220*settle;
        line(c,500-ruleW*.5,400,500+ruleW*.5,400,3.5,accent,.72);
        oval(c,500,400,148,148,fg,.10,1.5);
        oval(c,500,400,232,232,accent,.12,1.2);
        if(chapterLabel.length){
            TXT(chapterLabel,B(160,318,680,68),32,SANS,1,0,muted,.86*settle);
        }
        return;
    }
    // Commanding Editorial Typography Plate when no headline column is drawn
    double ruleW=120*settle;
    if(chapterLabel.length){
        double cw=MIN(420,MAX(140,[self measureTextWidth:chapterLabel size:26 font:SANS]+56));
        roundRect(c,B(500-cw*.5,190,cw,50),25,accent,dark?.22:.12,accent,.35,1.2);
        TXT(chapterLabel,B(500-cw*.5+16,194,cw-32,42),26,HEAVY,1,0,accent,settle);
    }
    line(c,500-ruleW*.5,274,500+ruleW*.5,274,4,accent,.92);
    NSString *display=headline.length?headline:str(spec[@"title"]);
    if(display.length){
        [self styledText:display in:B(64,300,872,276) size:(display.length>10?78:98) font:[self face:display] lines:3 left:0 color:fg alpha:settle strokeInk:0 strokeRatio:0 highlight:highlightPhrase hlInk:accent shadow:NO canvas:c];
    }
    NSString *sub=str(scene[@"subtitlePrimary"]);
    if(sub.length&&![sub isEqualToString:display]&&![sub isEqualToString:str(scene[@"narration"])]&&captions.count==0){
        TXT(sub,B(120,596,760,78),36,SANS,2,0,muted,.85*settle);
    }
}
-(void)visual:(Canvas)c{
    if(customArt){
        if(glow&&artBackdrop){
            uint32_t seed=93045;
            for(int i=0;i<175;i++){
                double x=rnd(&seed)*1000+25*sin(seconds*.6+i),y=rnd(&seed)*800+17*cos(i*.32+seconds*.57),r=.58+rnd(&seed)*2.3;
                oval(c,x,y,r,r,second,.17+.14*sin(seconds+i*1.7),0);
            }
        }
        if([self custom:c])return;
    }
    if([shot isEqual:@"metric"]&&values.count){
        double roll=coverFrame?1:ease(p/.48);
        double cx=500,cy=322,radius=232;
        CGContextSaveGState(c);
        CGContextSetLineCap(c,kCGLineCapRound);
        CGContextSetLineWidth(c,18);
        paint(c,muted,dark?.22:.16);
        CGContextAddArc(c,cx,cy,radius,0,M_PI*2,0);
        CGContextStrokePath(c);
        if(roll>0.005){
            double startA=-M_PI*0.5;
            double endA=startA+M_PI*2*roll;
            paint(c,accent,0.96);
            CGContextAddArc(c,cx,cy,radius,startA,endA,0);
            CGContextStrokePath(c);
            double tipX=cx+cos(endA)*radius,tipY=cy+sin(endA)*radius;
            oval(c,tipX,tipY,17,17,accent,.26,0);
            oval(c,tipX,tipY,8.5,8.5,0xFFFFFF,1,0);
        }
        CGContextRestoreGState(c);
        double target=[values[0] doubleValue];
        BOOL hasDecimal=fabs(target-round(target))>0.01;
        double current=coverFrame?target:(target*roll);
        NSString *formatted=hasDecimal?[NSString stringWithFormat:@"%.1f",current]:[NSString stringWithFormat:@"%.0f",round(current)];
        NSString *n=[NSString stringWithFormat:@"%@%@",formatted,str(scene[@"unit"])];
        TXT(n,B(cx-190,cy-96,380,192),156,NUM,1,NO,variety||viral?0xFFE600:fg,1);
        TXT(str(labels.firstObject),B(90,602,820,104),40,SANS,2,NO,fg,.92);
    }else if(( [shot isEqual:@"trend"]||[shot isEqual:@"bars"])&&labels.count&&values.count){
        [self graph:c];
    }else if([shot isEqual:@"compare"]&&labels.count>=2){
        [self compare:c];
    }else if(([shot isEqual:@"timeline"]||[shot isEqual:@"process"])&&labels.count>=2){
        [self sequence:c];
    }else if([shot isEqual:@"quote"]&&str(scene[@"quoteExcerpt"]).length){
        NSString *q=scene[@"quoteExcerpt"];
        BOOL latin=[q rangeOfString:@"[a-zA-Z]{2}" options:NSRegularExpressionSearch].length;
        // Soft rounded editorial quote card — ZERO left vertical bar!
        CGContextSaveGState(c);
        softShadow(c, 18, 40, dark ? 0.44 : 0.12);
        roundRect(c,B(20,74,960,660),32,dark?0x222838:0xFFFFFF,dark?0.88:0.94,fg,dark?0.22:0.10,1.6);
        CGContextRestoreGState(c);
        TXT(@"“",B(64,12,260,260),280,@"Baskerville-Bold",1,YES,accent,.88);
        [self styledText:q in:B(88,162,824,486) size:96 font:(latin?@"Baskerville-Italic":WENKAI) lines:6 left:YES color:fg alpha:1 strokeInk:0 strokeRatio:0 highlight:highlightPhrase hlInk:accent shadow:NO canvas:c];
    }else [self illustrate:c];
}
-(void)picture:(Canvas)c box:(Box)view{
        if(still)drawImage(c,still,view,design,camera.length?camera:@"push",p,diagram);
        if(sample){
            CVImageBufferRef image=CMSampleBufferGetImageBuffer(sample);
            if(image&&CVPixelBufferLockBaseAddress(image,kCVPixelBufferLock_ReadOnly)==kCVReturnSuccess){
                Canvas source=bitmap(CVPixelBufferGetBaseAddress(image),CVPixelBufferGetWidth(image),CVPixelBufferGetHeight(image),CVPixelBufferGetBytesPerRow(image));
                if(source){
                    CGImageRef img=CGBitmapContextCreateImage(source);
                    drawImage(c,img,view,design,camera,p,diagram);CGImageRelease(img);CGContextRelease(source);
                }
                CVPixelBufferUnlockBaseAddress(image,kCVPixelBufferLock_ReadOnly);
            }
        }
}
// 让实拍在纵向占到画布中央。顶部和底部的渐隐区留给标题与字幕。
-(void)media:(Canvas)c cover:(BOOL)cover{
    if(!(still||sample))return;
    if(diagram){
        double aspect=still?CGImageGetWidth(still)/(double)CGImageGetHeight(still):16./9;
        double a=MIN(w*.88,h*.48*aspect);
        double centerX=w*.5,centerY=h*(cover?.56:.46);
        if(isLandscape){
            if(titleVisible){
                a=MIN(w*.56,h*.65*aspect);
                centerX=(aspect<1.15)?w*.645:w*.665;
                centerY=h*(cover?.54:.455);
            }else{
                a=MIN(w*.76,h*.64*aspect);
                centerX=w*.50;
                centerY=h*(cover?.52:.455);
            }
        }
        double bw=a,bh=a/aspect;
        double settle=cover?1:ease(seconds/.24);
        double s=0.985+0.015*settle;
        Box frameBox=B(centerX-bw*.5,centerY-bh*.5,bw,bh);
        CGContextSaveGState(c);
        CGContextSetAlpha(c,clamp(0.45+0.55*settle));
        CGContextTranslateCTM(c,centerX,centerY);
        CGContextScaleCTM(c,s,s);
        CGContextTranslateCTM(c,-centerX,-centerY);
        // Editorial rounded drop shadow + clipped photo plate + subtle hairline border
        softShadow(c, 14, 34, dark ? 0.42 : 0.18);
        roundRect(c,frameBox,18,dark?0x111319:0xFFFFFF,1.0,0,0,0);
        clearShadow(c);
        CGContextSaveGState(c);
        CGPathRef clip=CGPathCreateWithRoundedRect(frameBox,18,18,NULL);
        CGContextAddPath(c,clip);
        CGContextClip(c);
        CGPathRelease(clip);
        [self picture:c box:frameBox];
        CGContextRestoreGState(c);
        roundRect(c,frameBox,18,0,0,fg,dark?0.18:0.11,1.3);
        CGContextRestoreGState(c);
        return;
    }
    bg=color(design[@"bg"],0x0B0C11);
    fg=readable(color(design[@"fg"],0xFFFDF7),bg,3);
    muted=readable(mix(fg,bg,.15),bg,4.5);
    rect(c,B(0,0,w,h),bg,1);
    [self picture:c box:B(0,0,w,h)];
    if([shot isEqual:@"spotlight"]&&!cover){
        double fx=(design[@"focusX"]?clamp(num(design[@"focusX"])):.5)*w;
        double fy=(design[@"focusY"]?clamp(num(design[@"focusY"])):.42)*h;
        double spotR=MIN(w,h)*.34;
        CGContextSaveGState(c);
        CGColorRef dimCols[]={CGColorCreateSRGB(0,0,0,0.0),CGColorCreateSRGB(0,0,0,0.52)};
        CGFloat stops[]={0.35,1.0};
        CFArrayRef arr=CFArrayCreate(NULL,(const void**)dimCols,2,&kCFTypeArrayCallBacks);
        CGGradientRef g=CGGradientCreateWithColors(rgb(),arr,stops);
        CGContextDrawRadialGradient(c,g,CGPointMake(fx,fy),spotR*.45,CGPointMake(fx,fy),spotR*1.55,kCGGradientDrawsAfterEndLocation);
        CGGradientRelease(g);CFRelease(arr);CGColorRelease(dimCols[0]);CGColorRelease(dimCols[1]);
        oval(c,fx,fy,spotR*.72,spotR*.72,accent,0.85,4.5);
        NSString *tag=highlightPhrase.length?highlightPhrase:str(labels.firstObject);
        if(tag.length){
            double bw=MIN(w*.6,MAX(180,[self measureTextWidth:tag size:34 font:HEAVY]+64));
            roundRect(c,B(fmax(48,fmin(w-bw-48,fx-bw/2)),fmax(h*.14,fy-spotR*.72-84),bw,66),33,accent,0.94,0xFFFFFF,0.8,2.0);
            TXT(tag,B(fmax(48,fmin(w-bw-48,fx-bw/2))+16,fmax(h*.14,fy-spotR*.72-84)+4,bw-32,58),34,HEAVY,1,NO,0xFFFFFF,1);
        }
        CGContextRestoreGState(c);
    }
    // Crisp top & bottom cinema scrims; left wash ONLY when a left title column is actually rendered
    light(c,0x090B10,.52,0,0,0,h*.24,0);
    if(!cover)light(c,0x090B10,.86,0,h,0,-h*.38,0);
    if(isLandscape&&titleVisible)light(c,bg,.88,0,0,w*.55,0,0);
}
-(void)frame:(Canvas)c index:(int)frame cover:(BOOL)cover{
    p=frame/(double)MAX(1,frames-1);seconds=frame/(double)fps;
    coverFrame=cover;[self advanceMovie];
    CGContextScaleCTM(c,width/w,height/h);
    if(paper)CGContextDrawImage(c,B(0,0,w,h),paper);
    CGContextTranslateCTM(c,0,h);CGContextScaleCTM(c,1,-1);
    BOOL opening=idx==0||[shot isEqual:@"opener"]||[shot isEqual:@"finale"];
    BOOL quiet=[layoutName isEqual:@"quiet"]||(design[@"titleSize"]&&num(design[@"titleSize"])==0);
    BOOL quote=[shot isEqual:@"quote"];
    BOOL atlas=[layoutName isEqual:@"atlas"];
    BOOL type=[layoutName isEqual:@"type"];
    BOOL end=[shot isEqual:@"finale"];
    BOOL textArt=NO;
    for(id item in art)if([item isKindOfClass:NSDictionary.class]&&[item[@"kind"] isEqual:@"text"])textArt=YES;
    NSString *title=cover?spec[@"title"]:headline;
    NSString *face=[self face:title];
    int alignment=[design[@"align"] isEqual:@"right"]?2:[design[@"align"] isEqual:@"left"]?1:[design[@"align"] isEqual:@"center"]?0:(photo||opening||cover?1:0);
    double margin=isLandscape?96:74;
    double entrance=cover?1:(variety||viral?springEase(seconds/.38):ease(seconds/.26));
    BOOL visible=cover||(!quiet&&!quote&&(!photo||idx==0||type||variety||viral));
    if(isLandscape&&photo&&diagram&&!quiet&&!cover&&headline.length>0&&!(design[@"titleSize"]&&num(design[@"titleSize"])==0)){
        visible=YES;
    }
    if(textArt&&customArt&&!cover)visible=NO;
    titleVisible=visible;
    BOOL splitLandscape=isLandscape&&visible&&!photo;
    double titleH=h*(cover?.30:type?.34:opening?.23:.165);
    double titleTop=h*(cover?.105:end?.46:opening?.118:.108);
    double titleSize=cover?146:type?158:opening?132:photo?74:84;
    if(!cover&&num(design[@"titleSize"])>0)titleSize=MIN(180,MAX(44,num(design[@"titleSize"])));
    if(!cover&&design[@"titleY"]){
        titleTop=h*fmin(.58,fmax(.06,num(design[@"titleY"])));
        titleH=fmin(h*.66-titleTop,fmax(titleH,2.39*titleSize));
    }
    if(isLandscape&&visible){
        titleTop=h*.235;
        titleH=h*.44;
        alignment=1;
        if(!cover&&titleSize<64)titleSize=64;
    }
    double titleW=isLandscape?w*.36:w-2*margin;
    double zoom=[camera isEqual:@"still"]?1:[camera isEqual:@"pull"]?1.08-.08*p:[camera isEqual:@"crashZoom"]?1+.28*(1-pow(1-clamp(p/.30),3.2)):[camera isEqual:@"dollyZoom"]?.95+.10*p:[camera isEqual:@"punch"]?(p>=.46?1.16:1.0):1+.05*p;
    double artHeight=fmin(2700,fmax(500,canvasHeight));
    activeArtHeight=artHeight;
    BOOL full=customArt&&artHeight>900;
    double scale,artX,artY;
    double pivotX=500,pivotY=artHeight/2;
    if(isLandscape){
        if(splitLandscape){
            scale=MIN((w*.48)/1000,(cover?h*.66:h*.62)/800);
            artX=w*.71;artY=h*.455;
        }else{
            double maxW=w*.84;
            double maxH=cover?h*.72:(captions.count?h*.64:h*.76);
            scale=MIN(maxW/1000,maxH/800);
            artX=w*.50;artY=cover?h*.52:(captions.count?h*.445:h*.50);
        }
    }else{
        scale=MIN((w*.90)/1000,(cover?h*.52:h*.48)/800);
        artX=w*.5;artY=h*(cover?.61:quote?.415:end?.305:visible?.472:.415);
    }
    BOOL autoCenteredArt=NO;
    if(customArt&&!full){
        Box bounds=[self customArtBounds];
        if(bounds.size.width>=120&&bounds.size.height>=80){
            double padW=bounds.size.width+48;
            double padH=bounds.size.height+48;
            if(isLandscape){
                if(splitLandscape){
                    double maxW=w*.46,maxH=h*.60;
                    scale=fmin(1.12,fmax(0.60,MIN(maxW/padW,maxH/padH)));
                }else{
                    double maxW=w*.78,maxH=cover?h*.68:(captions.count?h*.60:h*.72);
                    scale=fmin(1.22,fmax(0.76,MIN(maxW/padW,maxH/padH)));
                }
            }else{
                double maxW=w*.88,maxH=h*.48;
                scale=fmin(1.15,fmax(0.68,MIN(maxW/padW,maxH/padH)));
            }
            pivotX=CGRectGetMidX(bounds);
            pivotY=CGRectGetMidY(bounds);
            autoCenteredArt=YES;
        }
    }
    if(!cover&&!isLandscape&&(customArt||values.count)){
        if(!full&&titleTop>h*.22)titleTop=h*.106;
        titleH=fmin(titleH,fmax(.08*h,h*.252-titleTop));
        if(visible&&!full)artY=h*.468;
    }
    if(photo)[self media:c cover:cover];
    else{
        if(customArt&&!textArt&&!full&&!visible&&!isLandscape&&!autoCenteredArt)scale*=1.04;
        if(full){
            double safeHeight=h*(cover?.70:captions.count?.665:.88);
            scale=MIN((isLandscape?(splitLandscape?w*.48:w*.86):w)/1000,safeHeight/artHeight);
            artX=w*(splitLandscape?.71:.50);artY=cover?h*.54:(safeHeight*.5+h*.04);
            pivotX=500;pivotY=artHeight/2;
        }
        if(!textArt&&!full&&![camera isEqual:@"still"]){
            scale*=autoCenteredArt?(1.0+(zoom-1.0)*0.45):zoom;
        }
        artX+=direction(camera,NO)*w*.12*(.5-p);
        artY+=direction(camera,YES)*h*.08*(.5-p);
        if([camera isEqual:@"drift"])artX+=w*.04*(p-.5);
        if([camera isEqual:@"whipPan"])artX+=(1-ease(p/.20))*w*.20;
        if([camera isEqual:@"handheld"]){artX+=sin(p*M_PI*2.2)*w*.009;artY+=cos(p*M_PI*3.7)*h*.007;}
        double stageAlpha=cover?1:ease(seconds/.20);
        double settleScale=cover?1:(0.985+0.015*entrance);
        CGContextSaveGState(c);
        CGContextSetAlpha(c,clamp(0.35+0.65*stageAlpha));
        CGContextTranslateCTM(c,artX,artY);
        CGContextScaleCTM(c,scale*settleScale,scale*settleScale);
        CGContextTranslateCTM(c,-pivotX,-pivotY);
        [self visual:c];
        CGContextRestoreGState(c);
    }
    // High-CTR category pill on cover (NO left vertical bar, NO sparkles)
    if(cover){
        NSString *chip=archetype.length?archetype:str(spec[@"scene"][@"headline"]);
        if(chip.length>14)chip=[chip substringToIndex:14];
        if(chip.length){
            double cw=MIN(w*.58,MAX(160,[self measureTextWidth:chip size:28 font:HEAVY]+54)),cx=isLandscape?margin:(alignment==0?(w-cw)/2:margin),cy=MAX(48,titleTop-86);
            roundRect(c,B(cx,cy,cw,54),27,accent,0.94,0xFFFFFF,0.35,1.5);
            TXT(chip,B(cx+16,cy+4,cw-32,46),28,HEAVY,1,NO,0xFFFFFF,1);
        }
    }
    // Subtle editorial running header pill (issueTag · chapterLabel) & translucent source credit pill (zero left vertical bar)
    if(!cover&&(issueTag.length||chapterLabel.length||sourceCredit.length)){
        double pillY=isLandscape?h*.044:h*.074;
        double pillH=40;
        Ink pillBg=(dark||(photo&&!diagram))?0x0B0E17:0xFFFFFF;
        double pillBgA=(dark||(photo&&!diagram))?0.60:0.82;
        Ink pillFg=(dark||(photo&&!diagram))?0xF4F6FB:0x1A1D24;
        Ink pillBorder=(dark||(photo&&!diagram))?0xFFFFFF:0x1A1D24;
        double pillBorderA=(dark||(photo&&!diagram))?0.18:0.12;
        if(issueTag.length||chapterLabel.length){
            NSString *headerText=(issueTag.length&&chapterLabel.length)
                ?[NSString stringWithFormat:@"%@ · %@",issueTag,chapterLabel]
                :(issueTag.length?issueTag:chapterLabel);
            if(headerText.length>28)headerText=[headerText substringToIndex:28];
            double measured=[self measureTextWidth:headerText size:21 font:SANS];
            double hw=MIN(w*(isLandscape?.52:.62),MAX(132,measured+38));
            roundRect(c,B(margin,pillY,hw,pillH),20,pillBg,pillBgA,pillBorder,pillBorderA,1.0);
            TXT(headerText,B(margin+14,pillY+6,hw-28,pillH-12),21,SANS,1,NO,pillFg,0.92);
        }
        if(sourceCredit.length){
            NSString *credit=sourceCredit.length>26?[sourceCredit substringToIndex:26]:sourceCredit;
            double measured=[self measureTextWidth:credit size:20 font:SANS];
            double cw=MIN(w*.44,MAX(116,measured+34));
            double cx=w-margin-cw;
            double cy=badgeText.length?(isLandscape?h*.665:h*.615):pillY;
            roundRect(c,B(cx,cy,cw,pillH),20,pillBg,pillBgA,pillBorder,pillBorderA,1.0);
            TXT(credit,B(cx+12,cy+6,cw-24,pillH-12),20,SANS,1,NO,pillFg,0.88);
        }
    }
    // Optional Variety-Show reaction OS sticker / suspense badge (design.badge)
    if(!cover&&badgeText.length){
        double bp=springEase(seconds/.34);
        NSString *btxt=badgeText.length>10?[badgeText substringToIndex:10]:badgeText;
        double bw=MIN(w*.44,MAX(148,[self measureTextWidth:btxt size:34 font:(variety?SMILEY:HEAVY)]+54)),bh=64;
        double bx=w-bw-margin,by=titleTop+6;
        CGContextSaveGState(c);
        CGContextTranslateCTM(c,bx+bw/2,by+bh/2);
        CGContextScaleCTM(c,0.72+0.28*bp,0.72+0.28*bp);
        if(variety)CGContextRotateCTM(c,-0.075);
        roundRect(c,B(-bw/2,-bh/2,bw,bh),variety?18:32,variety?0xFFE600:accent,0.96,variety?0x111111:0xFFFFFF,variety?0.95:0.4,variety?4.5:1.5);
        TXT(btxt,B(-bw/2+14,-bh/2+6,bw-28,bh-12),34,variety?SMILEY:HEAVY,1,NO,variety?0x111111:0xFFFFFF,1);
        CGContextRestoreGState(c);
    }
    if(visible){
        double fade=cover||type||end||(isLandscape&&photo&&diagram)?1:1-ease((p-(opening?.82:.74))/.22);
        if(photo&&titleTop>h*.42&&!design[@"titleY"])titleTop=h*.112;
        if(photo&&diagram&&!isLandscape){titleTop=h*.095;titleH=h*(cover?.28:.165);}
        if(fade>0&&((photo&&!diagram)||full)&&titleTop>h*.18)light(c,bg,.72*fade,alignment==2?w*.7:alignment==1?w*.3:w/2,titleTop+titleH*.5,0,0,w*.41);
        if(atlas&&!cover)titleSize=fmin(titleSize,72);
        if(type&&!cover&&!design[@"titleSize"])titleSize=fmin(titleSize,106);
        Ink titleFg=(photo&&!diagram)?0xFFFFFF:fg;
        if(isLandscape&&!(variety||viral)){
            NSArray *tLayout=[self layoutForText:title in:B(margin,titleTop,titleW,titleH) size:titleSize font:face lines:4 color:titleFg highlight:highlightPhrase hlInk:accent];
            double actualH=tLayout?[tLayout[3] doubleValue]:titleSize*1.4;
            double visualTop=titleTop+(titleH-actualH)*0.5;
            // Sleek horizontal accent bar anchored cleanly 22px above actual headline text (NO left vertical bar!)
            roundRect(c,B(margin,visualTop-22+14*(1-entrance),56*entrance,4),2,accent,0.92*fade,0,0,0);
        }
        if(variety||viral){
            [self styledText:title in:B(margin,titleTop+16*(1-entrance),titleW,titleH) size:titleSize font:face lines:(cover||isLandscape?4:3) left:alignment color:0xFFFFFF alpha:fade*(.80+.20*clamp(entrance)) strokeInk:0x0B0C10 strokeRatio:(variety?0.13:0.09) highlight:highlightPhrase hlInk:0xFFE600 shadow:YES canvas:c];
        }else{
            [self styledText:title in:B(margin,titleTop+14*(1-entrance),titleW,titleH) size:titleSize font:face lines:(cover||isLandscape?4:3) left:alignment color:titleFg alpha:fade*(.76+.24*clamp(entrance)) strokeInk:0 strokeRatio:0 highlight:highlightPhrase hlInk:accent shadow:(photo&&!diagram) canvas:c];
        }
    }
    if(!cover&&captions.count){
        double speech=clamp(seconds/fmax(.4,frames/(double)fps-num(spec[@"pause"])));
        NSDictionary *caption=captions[0];
        for(NSDictionary *part in captions)if(num(part[@"at"])<=speech)caption=part;
        double localT=(speech-num(caption[@"at"]))*.8*frames/fps*9;
        double a=(variety||viral)?springEase(localT*1.1):ease(localT);
        double y=isLandscape?h*(translation.length?.765:.815):h*(translation.length?.665:.706);
        double bounceOffset=(variety||viral)?(1-clamp(a))*12:(1-a)*6;
        double x=isLandscape?w*.10:78,span=w-2*x;
        double boxH=h*(isLandscape?.076:.074);
        NSString *capText=str(caption[@"text"]);
        BOOL needPill=((photo&&!diagram)||full)&&!(variety||viral);
        if(needPill){
            double capFs=isLandscape?50:48;
            double subFs=isLandscape?30:28;
            NSArray *pLayout=[self layoutForText:capText in:B(x,y,span,boxH) size:capFs font:SANS lines:2 color:0xFFFFFF highlight:highlightPhrase hlInk:accent];
            double maxLW=pLayout?[pLayout[2] doubleValue]:span*0.6;
            double contentH=pLayout?[pLayout[3] doubleValue]:boxH;
            if(translation.length){
                NSArray *tLayout=[self layoutForText:translation in:B(x,y+boxH,span,h*.058) size:subFs font:SANS lines:2 color:0xEAEFF7 highlight:nil hlInk:0xEAEFF7];
                if(tLayout){
                    maxLW=fmax(maxLW,[tLayout[2] doubleValue]);
                    contentH+=[tLayout[3] doubleValue]+8;
                }
            }
            double pillW=MIN(span+40,maxLW+58);
            double pillH=contentH+22;
            double pillX=(w-pillW)*0.5;
            double pillY=y+(boxH-contentH)*0.5-11+bounceOffset;
            if(translation.length)pillY=y-10+bounceOffset;
            roundRect(c,B(pillX,pillY,pillW,pillH),16,0x0B0D14,0.74,0xFFFFFF,0.14,1.1);
        }
        if(variety||viral){
            CGContextSaveGState(c);
            double popScale=0.92+0.08*clamp(a);
            if(a>0.01&&a<0.98)popScale=0.92+0.08*a;
            CGContextTranslateCTM(c,x+span/2,y+boxH/2+bounceOffset);
            CGContextScaleCTM(c,popScale,popScale);
            [self styledText:capText in:B(-span/2,-boxH/2,span,boxH) size:(isLandscape?56:54) font:SMILEY lines:2 left:NO color:0xFFFFFF alpha:clamp(0.86+0.14*a) strokeInk:0x0A0A0D strokeRatio:(variety?0.15:0.11) highlight:highlightPhrase hlInk:0xFFE600 shadow:YES canvas:c];
            CGContextRestoreGState(c);
        }else{
            Ink capColor=(photo&&!diagram)?0xFFFFFF:readable(fg,bg,4.5);
            [self styledText:capText in:B(x,y+bounceOffset,span,boxH) size:(isLandscape?50:48) font:SANS lines:2 left:NO color:capColor alpha:(.84+.16*clamp(a)) strokeInk:0x0A0A0D strokeRatio:((photo&&!diagram)?0.03:0) highlight:highlightPhrase hlInk:accent shadow:(photo&&!diagram) canvas:c];
        }
        if(translation.length){
            double ty=isLandscape?h*.846:h*.746;
            Ink subCol=((photo&&!diagram)||variety||viral)?0xEAEFF7:muted;
            [self styledText:translation in:B(x,ty,span,h*.058) size:(isLandscape?30:28) font:SANS lines:2 left:NO color:subCol alpha:.95 strokeInk:0x0A0A0D strokeRatio:(((photo&&!diagram)||variety||viral)?0.05:0) highlight:nil hlInk:subCol shadow:((photo&&!diagram)||variety||viral) canvas:c];
        }
    }
}
@end

static NSString *writeClip(NSDictionary *data,FrameTick tick,const void *context){
    size_t width=[data[@"width"] unsignedIntegerValue],height=[data[@"height"] unsignedIntegerValue];
    int fps=[data[@"fps"] intValue],frames=[data[@"frames"] intValue];
    SipStudioPlate *plate=[[SipStudioPlate alloc]initWith:data];
    if(!plate)return @"镜头素材无法解码，请换一张图片或视频";
    NSString *poster=data[@"poster"];
    if(poster.length){
        Canvas c=bitmap(NULL,width,height,0);if(!c)return @"创建封面失败";
        [plate frame:c index:frames/2 cover:YES];
        CGImageRef img=CGBitmapContextCreateImage(c);CGContextRelease(c);
        NSURL *url=[NSURL fileURLWithPath:poster];
        CGImageDestinationRef dest=CGImageDestinationCreateWithURL((__bridge CFURLRef)url,CFSTR("public.jpeg"),1,NULL);
        if(!dest){CGImageRelease(img);return @"创建封面文件失败";}
        CGImageDestinationAddImage(dest,img,(__bridge CFDictionaryRef)@{(id)kCGImageDestinationLossyCompressionQuality:@.94});
        BOOL ok=CGImageDestinationFinalize(dest);CFRelease(dest);CGImageRelease(img);
        if(!ok)return @"保存封面失败";
        if([data[@"posterOnly"] boolValue])return nil;
    }
    NSError *err=nil;
    AVAssetWriter *writer=[[AVAssetWriter alloc]initWithURL:[NSURL fileURLWithPath:data[@"path"]] fileType:AVFileTypeMPEG4 error:&err];
    if(!writer)return err.localizedDescription?:@"创建编码器失败";
    NSDictionary *compression=@{AVVideoAverageBitRateKey:@(MAX(6800000,width*height*7)),AVVideoMaxKeyFrameIntervalKey:@(fps),
        AVVideoExpectedSourceFrameRateKey:@(fps),AVVideoAllowFrameReorderingKey:@NO,AVVideoProfileLevelKey:AVVideoProfileLevelH264HighAutoLevel};
    NSDictionary *settings=@{AVVideoCodecKey:AVVideoCodecTypeH264,AVVideoWidthKey:@(width),AVVideoHeightKey:@(height),
        AVVideoCompressionPropertiesKey:compression,AVVideoColorPropertiesKey:@{AVVideoColorPrimariesKey:AVVideoColorPrimaries_ITU_R_709_2,
        AVVideoTransferFunctionKey:AVVideoTransferFunction_ITU_R_709_2,AVVideoYCbCrMatrixKey:AVVideoYCbCrMatrix_ITU_R_709_2}};
    AVAssetWriterInput *input=[AVAssetWriterInput assetWriterInputWithMediaType:AVMediaTypeVideo outputSettings:settings];
    input.mediaTimeScale=fps*100;
    NSDictionary *format=@{(id)kCVPixelBufferPixelFormatTypeKey:@(kCVPixelFormatType_32BGRA),
        (id)kCVPixelBufferWidthKey:@(width),(id)kCVPixelBufferHeightKey:@(height),(id)kCVPixelBufferIOSurfacePropertiesKey:@{}};
    AVAssetWriterInputPixelBufferAdaptor *sink=[AVAssetWriterInputPixelBufferAdaptor assetWriterInputPixelBufferAdaptorWithAssetWriterInput:input sourcePixelBufferAttributes:format];
    if(![writer canAddInput:input])return @"不支持当前编码参数";
    [writer addInput:input];
    if(![writer startWriting])return writer.error.localizedDescription?:@"编码启动失败";
    [writer startSessionAtSourceTime:kCMTimeZero];
    if(!sink.pixelBufferPool){[writer cancelWriting];return @"创建帧缓冲池失败";}
    for(int i=0;i<frames;i++)@autoreleasepool{
        int retries=0;
        while(!input.readyForMoreMediaData && writer.status==AVAssetWriterStatusWriting && tick(context,0)&&retries++<15000)usleep(1000);
        if(!tick(context,0)||!input.readyForMoreMediaData){
            NSString *message=writer.error.localizedDescription?:@"编码超时或已取消";
            [writer cancelWriting];return message;
        }
        CVPixelBufferRef pixel=NULL;
        if(CVPixelBufferPoolCreatePixelBuffer(NULL,sink.pixelBufferPool,&pixel)!=kCVReturnSuccess||
           CVPixelBufferLockBaseAddress(pixel,0)!=kCVReturnSuccess){
            if(pixel)CVPixelBufferRelease(pixel);[writer cancelWriting];return @"获取帧缓冲失败";
        }
        Canvas c=bitmap(CVPixelBufferGetBaseAddress(pixel),width,height,CVPixelBufferGetBytesPerRow(pixel));
        if(c){[plate frame:c index:i cover:NO];CGContextRelease(c);}
        CVPixelBufferUnlockBaseAddress(pixel,0);
        BOOL ok=c&&[sink appendPixelBuffer:pixel withPresentationTime:CMTimeMake(i,fps)];
        CVPixelBufferRelease(pixel);
        if(!ok||!tick(context,1)){
            NSString *message=writer.error.localizedDescription?:@"写入视频帧失败或已取消";
            [writer cancelWriting];return message;
        }
    }
    [writer endSessionAtSourceTime:CMTimeMake(frames,fps)];
    [input markAsFinished];
    dispatch_semaphore_t end=dispatch_semaphore_create(0);
    [writer finishWritingWithCompletionHandler:^{dispatch_semaphore_signal(end);}];
    if(dispatch_semaphore_wait(end,dispatch_time(DISPATCH_TIME_NOW,30*NSEC_PER_SEC))!=0)return @"分镜编码收尾超时";
    return writer.status==AVAssetWriterStatusCompleted?nil:writer.error.localizedDescription?:@"封装分镜失败";
}

bool sip_studio_clip(const char *json,FrameTick tick,const void *context,char *error,size_t capacity){
    @autoreleasepool{
        @try{
            NSData *data=[NSData dataWithBytes:json length:strlen(json)];
            NSDictionary *spec=[NSJSONSerialization JSONObjectWithData:data options:0 error:nil];
            NSString *message=spec?writeClip(spec,tick,context):@"分镜 JSON 无效";
            if(!message)return true;
            snprintf(error,capacity,"%s",message.UTF8String);
        }@catch(NSException *exception){
            snprintf(error,capacity,"%s",exception.reason.UTF8String);
        }
        return false;
    }
}
