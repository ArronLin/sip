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
    NSString *headline,*shot,*translation,*theme,*subject,*layoutName,*camera;
    int width,height,fps,frames,idx;
    double w,h,p,seconds,canvasHeight;
    BOOL isLandscape,dark,glow,flat,artBackdrop,customArt,photo,coverFrame,diagram;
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

@implementation SipStudioPlate
-(instancetype)initWith:(NSDictionary *)data{
    if(!(self=[super init]))return nil;
    spec=data;scene=data[@"scene"];
    design=[scene[@"design"] isKindOfClass:NSDictionary.class]?scene[@"design"]:@{};
    layoutName=str(design[@"layout"]);camera=str(design[@"camera"]);shot=str(scene[@"shot"]);theme=data[@"palette"];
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
    flat=[str(design[@"finish"]) isEqual:@"flat"];
    glow=[str(design[@"finish"]) isEqual:@"glow"];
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
    // 微颗粒与双色印刷光晕合并一次。每帧只拷贝底片。
    uint32_t seed=381+idx;
    for(int y=0;y<height;y++){
        uint32_t *row=(uint32_t*)((uint8_t*)CGBitmapContextGetData(c)+y*CGBitmapContextGetBytesPerRow(c));
        double dy=(double)y/height;
        for(int x=0;x<width;x++){
            double dx=(double)x/width;
            double d=glow?fmax(0,1-hypot((dx-.64)*.95,(dy-.66)*1.35)):0;
            Ink tint=mix(bg,second,d*d*(dark?.20:.09));
            if(glow)tint=mix(tint,accent,clamp(.65-dx)*dy*.16);
            int noise=flat?0:(int)(rnd(&seed)*8)-4;
            row[x]=0xff000000|MIN(255,MAX(0,(int)(tint>>16)+noise))<<16|
                MIN(255,MAX(0,(int)((tint>>8)&255)+noise))<<8|MIN(255,MAX(0,(int)(tint&255)+noise));
        }
    }
    if(glow&&customArt){
        light(c,accent,.15,width*.43,height*.48,0,0,width*.62);
        light(c,second,.08,width*.66,height*.53,0,0,width*.43);
    }
    paper=CGBitmapContextCreateImage(c);CGContextRelease(c);
}
// CoreText 的断行结果跨帧复用。严格约束行数、实际宽度和总高度。
-(void)text:(NSString *)text in:(Box)b size:(CGFloat)maxSize font:(NSString *)face lines:(int)limit
       left:(int)left color:(Ink)ink alpha:(double)a canvas:(Canvas)c{
    if(!text.length||a<=0||b.size.width<=0||b.size.height<=0)return;
    if(limit>=2&&maxSize>=90&&text.length>8){
        NSRange mark=[text rangeOfCharacterFromSet:[NSCharacterSet characterSetWithCharactersInString:@"，：；"]];
        if(mark.location!=NSNotFound&&mark.location>=3&&text.length-mark.location>3&&MAX(mark.location,text.length-mark.location)<=11){
            text=[text stringByReplacingCharactersInRange:mark withString:@"\n"];
        }
    }
    NSString *key=[NSString stringWithFormat:@"%@/%g/%g/%g/%d/%@",face,maxSize,b.size.width,b.size.height,limit,text];
    NSArray *layout=textCache[key];
    if(!layout){
        double size=MIN(maxSize,b.size.height*.89);
        for(int pass=0;pass<44;pass++,size*=.935){
            CTFontRef font=CTFontCreateWithName((__bridge CFStringRef)face,size,NULL);
            NSDictionary *attributes=@{(id)kCTFontAttributeName:(__bridge id)font,(id)kCTForegroundColorFromContextAttributeName:@YES};
            NSAttributedString *s=[[NSAttributedString alloc]initWithString:text attributes:attributes];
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
                [rows addObject:@[CFBridgingRelease(row),@(len)]];pos+=n;
            }
            CFRelease(setter);
            if(pos==s.length&&rows.count*size*1.18<=b.size.height){
                layout=@[@(size),rows];textCache[key]=layout;break;
            }
        }
    }
    if(!layout)return;
    double size=[layout[0] doubleValue];NSArray *rows=layout[1];
    double y=CGRectGetMidY(b)-(rows.count-1)*size*.59+size*.36;
    CGContextSaveGState(c);paint(c,ink,a);CGContextSetTextMatrix(c,CGAffineTransformMakeScale(1,-1));
    for(NSArray *row in rows){
        double start=left==2?CGRectGetMaxX(b)-[row[1] doubleValue]:left?b.origin.x:CGRectGetMidX(b)-[row[1] doubleValue]/2;
        CGContextSetTextPosition(c,start,y);
        CTLineDraw((__bridge CTLineRef)row[0],c);y+=size*1.18;
    }
    CGContextRestoreGState(c);
}
#define TXT(t,b,s,f,l,a,k,v) [self text:(t) in:(b) size:(s) font:(f) lines:(l) left:(a) color:(k) alpha:(v) canvas:c]
#define B CGRectMake
#define HEAVY @"PingFangSC-Semibold"
#define SANS @"PingFangSC-Medium"
#define SERIF @"STSongti-SC-Black"
#define MONO @"Menlo-Bold"
#define NUM @"AvenirNext-DemiBold"
-(NSString *)face:(NSString *)title{
    NSString *face=(@{@"serif":SERIF,@"heavy":HEAVY,@"sans":@"PingFangSC-Regular",@"mono":MONO,@"hand":@"STKaitiSC-Bold",@"condensed":@"AvenirNextCondensed-Bold"})[str(design[@"font"])];
    if(!face)face=([theme isEqual:@"noir-cinema"]||[theme isEqual:@"ink-jade"]||[theme isEqual:@"warm-editorial"])?SERIF:HEAVY;
    if([face isEqual:@"STKaitiSC-Bold"]&&[title canBeConvertedToEncoding:NSASCIIStringEncoding])face=@"Noteworthy-Bold";
    if([face isEqual:SERIF]&&[title rangeOfString:@"^[A-Za-z0-9 .,?!’'-]+$" options:NSRegularExpressionSearch].length)face=@"Baskerville-SemiBold";
    return face;
}
-(BOOL)custom:(Canvas)c{
    int drawn=0;
    for(id item in art){
        if(![item isKindOfClass:NSDictionary.class]||drawn>=32)continue;
        NSDictionary *obj=item;
        NSString *kind=str(obj[@"kind"]);
        double x=num(obj[@"x"]),y=num(obj[@"y"]),a=num(obj[@"w"]),b=num(obj[@"h"]);
        if([kind isEqual:@"circle"])b=a;
        BOOL ellipse=[kind isEqual:@"ellipse"]||[kind isEqual:@"circle"];
        if(![@[@"line",@"rect",@"text",@"path",@"polygon",@"figure",@"scatter"] containsObject:kind]&&!ellipse)continue;
        if(artBackdrop&&[kind isEqual:@"rect"]&&a>=980&&b>=780&&x<=5&&y<=5)continue;
        double delay=fmin(.6,clamp(num(obj[@"delay"])));
        if(!drawn)delay=0;
        if(coverFrame)delay=0;
        double alpha=delay>0?ease((p-delay)/.13):1;
        double ox=x+(ellipse?0:a*.5),oy=y+(ellipse?0:b*.5);
        if([kind isEqual:@"path"]||[kind isEqual:@"polygon"]){ox=500;oy=400;}
        if(obj[@"pivotX"])ox=num(obj[@"pivotX"]);
        if(obj[@"pivotY"])oy=num(obj[@"pivotY"]);
        double cycles=fmin(10,fmax(0,num(obj[@"swing"])));
        double turn=cycles?sin(p*cycles*2*M_PI):p;
        CGContextSaveGState(c);
        CGContextSetLineCap(c,kCGLineCapRound);
        CGContextSetLineJoin(c,kCGLineJoinRound);
        CGContextTranslateCTM(c,ox+p*num(obj[@"dx"]),oy+p*num(obj[@"dy"])+28*(1-alpha));
        CGContextRotateCTM(c,num(obj[@"rotate"])*turn*M_PI/180);
        CGContextTranslateCTM(c,-ox,-oy);
        Ink fill=color(obj[@"fill"],fg),stroke=color(obj[@"stroke"],accent);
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
        }else if([kind isEqual:@"text"]){
            if(!coverFrame){
                double size=fmax(34,num(obj[@"size"])?:48);
                x=fmax(26,fmin(x,890));
                double span=fmin(978-x,a>0?a:978-x);
                TXT(str(obj[@"text"]),B(x,y,span,b>0?b:size*1.42),size,[self face:str(obj[@"text"])],2,a<=0,readable(fill,bg,3),alpha);
            }
        }else{
            CGContextBeginPath(c);
            if(ellipse)CGContextAddEllipseInRect(c,B(x-a/2,y-b/2,a,b));
            else if([kind isEqual:@"rect"])CGContextAddRect(c,B(x,y,a,b));
            else if([kind isEqual:@"line"]){CGContextMoveToPoint(c,x,y);CGContextAddLineToPoint(c,x+a,y+b);}
            else{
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
            BOOL shouldFill=!([kind isEqual:@"path"]&&!obj[@"fill"]&&obj[@"stroke"])&&![kind isEqual:@"line"]&&![str(obj[@"fill"]) isEqual:@"none"];
            BOOL shouldStroke=(!shouldFill||str(obj[@"stroke"]).length>0)&&![str(obj[@"stroke"]) isEqual:@"none"];
            CGContextSetRGBFillColor(c,(fill>>16)/255.,((fill>>8)&255)/255.,(fill&255)/255.,alpha);
            CGContextSetRGBStrokeColor(c,(stroke>>16)/255.,((stroke>>8)&255)/255.,(stroke&255)/255.,alpha);
            CGContextSetLineWidth(c,fmin(60,fmax(1,num(obj[@"width"])?:4)));
            if(!CGContextIsPathEmpty(c)){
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
                CGContextDrawPath(c,shouldFill?(shouldStroke?kCGPathFillStroke:kCGPathFill):kCGPathStroke);
            }else drawn--;
        }
        CGContextRestoreGState(c);drawn++;
    }
    return drawn>0;
}
// 每个图解在 1000 × 800 的局部画布上绘制。数值只取导演给出的实数。
-(void)graph:(Canvas)c{
    NSInteger n=MIN(5,MIN(labels.count,values.count));
    double lo=0,hi=0;
    for(int i=0;i<n;i++){double v=[values[i] doubleValue];hi=fmax(v,hi);lo=fmin(v,lo);}
    double span=hi-lo;if(span<1e-10)span=1;
    for(int j=0;j<=4;j++)line(c,40,160+j*115,960,160+j*115,1.5,muted,.3);
    double zero=160+hi/span*460;
    line(c,40,zero,960,zero,2,muted,.8);
    BOOL trend=[shot isEqual:@"trend"]&&n>1;
    double lastX=0,lastY=0;
    for(int i=0;i<n;i++){
        double value=[values[i] doubleValue],dx=920./n,x=40+dx*(i+.5),t=ease((p-i*.24/n)/.31);
        double y=zero-value/span*460*t;
        Ink tint=i==n-1?accent:mix(second,fg,.25);
        if(trend){
            if(i)line(c,lastX,lastY,x,y,8,tint,t);
            oval(c,x,y,24,24,tint,t*.22,0);oval(c,x,y,13,13,tint,t,0);
            lastX=x;lastY=y;
        }else{
            double bw=MIN(214,dx*.59);rect(c,B(x-bw/2,MIN(zero,y),bw,fabs(zero-y)),tint,1);
            if(value!=0)line(c,x-bw/2,y,x+bw/2,y,8,fg,t);
        }
        NSString *num=[NSString stringWithFormat:@"%@%@",values[i],str(scene[@"unit"])];
        if(trend)continue;
        TXT(num,B(x-dx*.49,y+(value>=0?-104:23),dx*.98,78),68,NUM,1,NO,fg,t);
        TXT(labels[i],B(x-dx*.48,692,dx*.96,100),43,HEAVY,2,NO,fg,1);
    }
    if(trend)for(int i=0;i<n;i++){
        NSString *number=[NSString stringWithFormat:@"%@%@",values[i],str(scene[@"unit"])];
        double dx=920./n,x=40+dx*(i+.5);
        TXT(number,B(x-dx*.49,35,dx*.98,87),65,NUM,1,NO,fg,ease((p-i*.24/n)/.31));
        TXT(labels[i],B(x-dx*.48,671,dx*.96,100),43,SANS,2,NO,fg,1);
    }
}
-(void)sequence:(Canvas)c{
    int n=(int)MIN(4,labels.count);double step=680./n;
    BOOL dated=[shot isEqual:@"timeline"]&&values.count==n;
    for(int i=0;i<n;i++){
        double y=60+step*(i+.5),t=ease((p-.46*i/n)/.18);
        BOOL focus=MIN(n-1,(int)(p*n))==i;
        if(dated)TXT([values[i] stringValue],B(15,y-55,238,110),73,NUM,1,NO,accent,t);
        double x=dated?280:49+i*64;
        TXT(labels[i],B(x+41*(1-t),y-step*.44,941-x,step*.88),focus?116:94,focus?SERIF:SANS,2,YES,focus?fg:muted,t*(focus?1:.61));
    }
}
-(void)compare:(Canvas)c{
    for(int i=0;i<2;i++){
        double t=ease((p-.19*i)/.29),y=82+i*364+54*(1-t);
        if(values.count>=2){
            NSString *number=[NSString stringWithFormat:@"%@%@",values[i],str(scene[@"unit"])];
            TXT(number,B(35,y,930,179),162,NUM,1,i?2:1,i?accent:fg,t);
        }
        TXT(labels[i],B(35,y+(values.count>=2?180:0),930,166),values.count>=2?72:127,SERIF,2,i?2:1,fg,t);
    }
}
-(void)illustrate:(Canvas)c{
    uint32_t seed=123456;
    BOOL blackHole=[subject rangeOfString:@"黑洞|ブラックホール|black hole" options:NSRegularExpressionSearch|NSCaseInsensitiveSearch].length;
    BOOL mars=[subject rangeOfString:@"火星|Mars" options:NSRegularExpressionSearch|NSCaseInsensitiveSearch].length;
    BOOL sea=[subject rangeOfString:@"海|洋|鲸|章鱼|ocean|whale|octopus|wave|tide|潮汐" options:NSRegularExpressionSearch|NSCaseInsensitiveSearch].length;
    BOOL city=[subject rangeOfString:@"城市|建筑|房地产|city|urban|都市|ビル" options:NSRegularExpressionSearch|NSCaseInsensitiveSearch].length;
    BOOL tree=[subject rangeOfString:@"植物|树|森林|生长|种子|leaf|forest|tree|plant|growth|生長|成長" options:NSRegularExpressionSearch|NSCaseInsensitiveSearch].length;
    BOOL clock=[subject rangeOfString:@"时间|时钟|寿命|time|clock|時間|時計" options:NSRegularExpressionSearch|NSCaseInsensitiveSearch].length;
    BOOL tech=[subject rangeOfString:@"AI|软件|科技|网络|芯片|神经|大模型|智能|人工知能|network|software|computer" options:NSRegularExpressionSearch|NSCaseInsensitiveSearch].length;
    if((sea||city||tree||[theme isEqual:@"ink-jade"])&&!mars&&!blackHole){
        CGContextSaveGState(c);
        if(!isLandscape){CGContextTranslateCTM(c,500,400);CGContextScaleCTM(c,1.29,1.29);CGContextTranslateCTM(c,-500,-400);}
        CGContextClipToRect(c,B(0,-120,1000,2500));
        oval(c,675-p*65,230,163,163,sea?0xDDBE87:second,1,0);
        for(int i=0;i<24;i++)line(c,102,175+i*12,403+i*15,175+i*12,3,fg,.1);
        for(int i=0;i<6;i++){
            Ink tint=sea?mix(0x4C98A8,bg,(i+.55)*.18):mix(mix(bg,accent,.42),dark?fg:0x0C2634,i*.115);
            double y=340+i*72;
            if(city){
                for(double x=-65;x<1100;){
                    double a=34+rnd(&seed)*122,b=rnd(&seed)*237;
                    double x0=x-7*(i+1)*p;
                    rect(c,B(x0,y-b,a,b+400),tint,1);
                    for(int m=1;m<b/24;m++)line(c,x0+8,y-b+m*24,x0+a*.7,y-b+m*24,6,second,.55);
                    x+=a+6;
                }
            }else{
                double wavelength=sea?64:143;
                for(int j=0;j<(sea?3:1);j++){
                    CGContextMoveToPoint(c,0,2300);
                    for(int x=0;x<1030;x+=9){
                        double off=sin(x/wavelength+i*3.6+j*.1+p*(sea?4:.95));
                        CGContextAddLineToPoint(c,x,y+off*57+cos(x/66.+i)*27+j*10);
                    }
                    CGContextAddLineToPoint(c,1030,2300);CGContextClosePath(c);
                    paint(c,j?mix(tint,bg,.05*j):tint,1);
                    CGContextFillPath(c);
                }
            }
        }
        if(tree){
            for(int i=0;i<13;i++){
                double x=100+rnd(&seed)*770,y=490+rnd(&seed)*330,t=ease(p*2.2+i*.009),r=25+rnd(&seed)*59;
                line(c,x,y,x,y-r*3*t,7,fg,1);
                oval(c,x,y-r*3*t,r*t,r*t*1.5,fg,.93,0);
            }
        }
        CGContextRestoreGState(c);return;
    }
    if(tech&&!mars&&!blackHole){
        for(int i=0;i<6;i++)for(int j=0;j<6;j++){
            double x=80+i*167,y=160+j*95+sin(p*5+i*.7+j*.44)*57;
            for(int k=0;i<5&&k<6;k++){
                double ny=160+k*95+sin(p*5+(i+1)*.7+k*.44)*57;
                line(c,x,y,x+167,ny,2.5,second,.23);
                double t=fmod(p*4+j*.36+i*.27,1);
                if(k==j)oval(c,x+t*167,y+(ny-y)*t,8,8,accent,1,0);
            }
            oval(c,x,y,11,11,(i+j)%3?fg:accent,1,0);
        }
        return;
    }
    CGContextSaveGState(c);CGContextTranslateCTM(c,500,400);
    for(int i=0;i<170;i++){
        double x=rnd(&seed)*980-490,y=rnd(&seed)*780-390,r=1+rnd(&seed)*2;
        oval(c,x,y,r,r,fg,.5+.35*sin(i+5*p),0);
    }
    if(clock&&!mars&&!blackHole){
        for(int j=0;j<60;j++){
            CGContextRotateCTM(c,M_PI/30);
            line(c,0,340,0,j%5?320:289,j%5?2:9,fg,.8);
        }
        CGContextRotateCTM(c,p*1.6);
        line(c,0,12,0,-245,13,fg,1);line(c,0,0,-165,0,16,fg,1);
        CGContextRotateCTM(c,p*6);line(c,0,45,0,-290,6,accent,1);
        oval(c,0,0,20,20,accent,1,0);
    }else if(blackHole){
        BOOL overhead=[shot isEqual:@"orbit"];
        CGContextRotateCTM(c,overhead?.21-.24*p:-.22+p*.09);
        for(int r=330;r>=184;r-=5)oval(c,0,0,r,r,mix(0xFF713A,0xFFF5BD,1-(r-184)/146.),pow(1-(r-184)/146.,4)*.62,6);
        oval(c,0,0,183,183,0x050509,1,0);
        for(int j=0;j<62;j++){
            double t=j/62.,r=200+t*301,ang=p*4+j*.34;
            CGContextSaveGState(c);CGContextScaleCTM(c,1,overhead?.24+.47*ease(p):.115+t*.09);
            CGContextSetLineWidth(c,3+rnd(&seed)*6);paint(c,mix(0xFFEFAD,0xFF6338,t),1-t*.8);
            CGContextAddArc(c,0,0,r,ang,ang+M_PI*1.7,0);CGContextStrokePath(c);
            CGContextRestoreGState(c);
        }
        oval(c,0,0,148,148,0x050509,1,0);
    }else if(mars){
        CGContextSaveGState(c);CGContextRotateCTM(c,-.32);
        oval(c,0,0,302,302,0xF4AD72,.4,9);oval(c,0,0,300,300,0xD4492B,1,0);
        CGContextAddEllipseInRect(c,B(-300,-300,600,600));CGContextClip(c);
        for(int i=0;i<180;i++){
            double x=-520+rnd(&seed)*1150-p*122,y=-300+rnd(&seed)*600;
            double r=rnd(&seed)*55+5;
            oval(c,x,y,r,r*.42,i%2?0x702018:0xFCBE7B,.2,0);
        }
        for(int j=0;j<52;j++)oval(c,191+j*3,65,342,388,0x140E23,.046,0);
        CGContextRestoreGState(c);
        oval(c,0,0,365,365,fg,.36,2);oval(c,365*cos(4+p),365*sin(4+p),18,18,fg,1,0);
    }else{
        for(int j=0;j<47;j++){
            double t=j/47.;
            CGContextSaveGState(c);CGContextRotateCTM(c,t*2.7+p*1.4+idx*.8);
            oval(c,0,0,360,73+127*sin(t*2.2+.25+p),mix(accent,second,t),.9,3);
            CGContextRestoreGState(c);
        }
        oval(c,0,0,82,82,accent,1,0);
    }
    CGContextRestoreGState(c);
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
        for(int j=0;j<64;j++){
            double angle=j*M_PI/32,f=cos(angle),g=sin(angle);
            line(c,500+f*305,386+g*305,500+f*351,386+g*351,7,j<ease(p*1.5)*64?accent:muted,.9);
        }
        NSString *n=[NSString stringWithFormat:@"%@%@",values[0],str(scene[@"unit"])];
        TXT(n,B(82,229,836,239),210,NUM,1,NO,fg,1);
        TXT(str(labels.firstObject),B(203,470,594,93),45,SANS,1,NO,fg,1);
    }else if(( [shot isEqual:@"trend"]||[shot isEqual:@"bars"])&&labels.count&&values.count){
        [self graph:c];
    }else if([shot isEqual:@"compare"]&&labels.count>=2){
        [self compare:c];
    }else if(([shot isEqual:@"timeline"]||[shot isEqual:@"process"])&&labels.count>=2){
        [self sequence:c];
    }else if([shot isEqual:@"quote"]&&str(scene[@"quoteExcerpt"]).length){
        NSString *q=scene[@"quoteExcerpt"];
        BOOL latin=[q rangeOfString:@"[a-zA-Z]{2}" options:NSRegularExpressionSearch].length;
        TXT(@"“",B(20,-162,500,525),445,@"Baskerville-Bold",1,YES,accent,.8);
        TXT(q,B(41,102,915,650),119,latin?@"Baskerville-Italic":SERIF,6,YES,fg,1);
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
        double a=MIN(w,h*.448*aspect);
        if(isLandscape){a=MIN(w*.57,h*.565*aspect);}
        double centerX=isLandscape?w*.707:w*.5,centerY=h*(cover?.611:.476);
        [self picture:c box:B(centerX-a*.5,centerY-a/(2*aspect),a,a/aspect)];return;
    }
    bg=color(design[@"bg"],0x0B0C11);
    fg=readable(color(design[@"fg"],0xFFFDF7),bg,3);
    muted=readable(mix(fg,bg,.15),bg,4.5);
    rect(c,B(0,0,w,h),bg,1);
    [self picture:c box:B(0,0,w,cover?h:h*.81)];
    light(c,bg,.87,0,h*(cover?.08:.02),0,h*.40,0);
    if(!cover)light(c,bg,1,0,h*.805,0,-h*.113,0);
    if(isLandscape)light(c,bg,1,0,0,w*.65,0,0);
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
    NSString *title=cover?spec[@"title"]:headline;
    NSString *face=[self face:title];
    int alignment=[design[@"align"] isEqual:@"right"]?2:[design[@"align"] isEqual:@"left"]?1:[design[@"align"] isEqual:@"center"]?0:(photo||opening||cover?1:0);
    double margin=isLandscape?105:64,entrance=cover?1:ease(seconds/.61);
    BOOL visible=cover||(!quiet&&!quote&&(!photo||idx==0||type));
    double titleH=h*(cover?.32:type?.37:opening?.26:.185);
    double titleTop=h*(cover?.062:end?.491:opening?.093:.075);
    double titleSize=cover?166:type?176:opening?158:photo?75:88;
    if(!cover&&num(design[@"titleSize"])>0)titleSize=MIN(180,MAX(44,num(design[@"titleSize"])));
    if(!cover&&design[@"titleY"]){
        titleTop=h*fmin(.65,fmax(.04,num(design[@"titleY"])));
        titleH=fmin(h*.77-titleTop,fmax(titleH,2.39*titleSize));
    }
    if(isLandscape){titleTop=h*.255;titleH=h*.42;}
    double titleW=isLandscape?w*.39:w-2*margin;
    double zoom=[camera isEqual:@"still"]?1:[camera isEqual:@"pull"]?1.1-.1*p:1+.064*p;
    double artHeight=fmin(2700,fmax(500,canvasHeight));
    BOOL full=customArt&&artHeight>900;
    double scale=MIN((isLandscape?w*.504:w*.925)/1000,(cover?h*.54:h*.505)/800);
    double artX=isLandscape?w*.70:w*.5,artY=h*(isLandscape?.426:cover?.622:quote?.407:end?.298:visible?.509:.418);
    BOOL textArt=NO;
    for(id item in art)if([item isKindOfClass:NSDictionary.class]&&[item[@"kind"] isEqual:@"text"])textArt=YES;
    if(textArt&&customArt&&!cover)visible=NO;
    if(!cover&&!isLandscape&&(customArt||values.count)){
        if(!full&&titleTop>h*.24)titleTop=h*.062;
        titleH=fmin(titleH,fmax(.08*h,h*.246-titleTop));
        if(visible&&!full)artY=h*.492;
    }
    if(photo)[self media:c cover:cover];
    else{
        if(customArt&&!textArt&&!full&&!visible)scale*=1.04;
        if(full){
            double safeHeight=h*(cover?.73:captions.count?.795:1);
            scale=MIN((isLandscape?w*.48:w)/1000,safeHeight/artHeight);
            artX=w*(isLandscape?.72:.5);artY=cover?h*.625:safeHeight*.5;
        }
        if(!textArt&&!full&&![camera isEqual:@"still"])scale*=zoom;
        artX+=direction(camera,NO)*w*.16*(.5-p);
        artY+=direction(camera,YES)*h*.10*(.5-p);
        if([camera isEqual:@"drift"])artX+=w*.06*(p-.5);
        CGContextSaveGState(c);
        CGContextTranslateCTM(c,artX,artY+30*(1-entrance));
        CGContextScaleCTM(c,scale,scale);CGContextTranslateCTM(c,-500,-artHeight/2);
        [self visual:c];CGContextRestoreGState(c);
    }
    if(visible){
        double fade=cover||type||end?1:1-ease((p-(opening?.78:.64))/.22);
        if(photo&&titleTop>h*.42&&!design[@"titleY"])titleTop=h*.088;
        if(photo&&diagram&&!isLandscape){titleTop=h*.042;titleH=h*(cover?.30:.178);}
        if(fade>0&&((photo&&!diagram)||full)&&titleTop>h*.18)light(c,bg,.76*fade,alignment==2?w*.7:alignment==1?w*.3:w/2,titleTop+titleH*.5,0,0,w*.41);
        if(atlas&&!cover)titleSize=fmin(titleSize,72);
        if(type&&!cover&&!design[@"titleSize"])titleSize=fmin(titleSize,110);
        TXT(title,B(margin,titleTop+23*(1-entrance),titleW,titleH),titleSize,face,cover||isLandscape?4:3,alignment,fg,fade*(.71+.29*entrance));
    }
    if(!cover&&captions.count){
        double speech=clamp(seconds/fmax(.4,frames/(double)fps-num(spec[@"pause"])));
        NSDictionary *caption=captions[0];
        for(NSDictionary *part in captions)if(num(part[@"at"])<=speech)caption=part;
        double a=ease((speech-num(caption[@"at"]))*.8*frames/fps*9);
        double y=h*(translation.length?.743:.774)+9*(1-a),x=isLandscape?w*.1:74,span=w-2*x;
        if(full&&!photo)light(c,bg,.96,0,h*.765,0,-h*.075,0);
        TXT(caption[@"text"],B(x,y,span,h*.078),isLandscape?56:52,SANS,2,NO,readable(fg,bg,4.5),.75+.25*a);
        TXT(translation,B(x,h*.823,span,h*.064),isLandscape?32:31,SANS,2,NO,muted,1);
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
    NSDictionary *compression=@{AVVideoAverageBitRateKey:@(MAX(4800000,width*height*5)),AVVideoMaxKeyFrameIntervalKey:@(fps),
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
