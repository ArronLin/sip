/**
 * [INPUT]: 读取导演的实拍焦点、推拉幅度和移动方向。
 * [OUTPUT]: 提供 sRGB 绘制、底片光照、可读字色和镜头取景函数。
 * [POS]: macos_video_studio.m 私有的无状态绘图工具。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
#pragma once
#import <AVFoundation/AVFoundation.h>
#import <CoreText/CoreText.h>
#import <ImageIO/ImageIO.h>
#include <unistd.h>

typedef CGContextRef Canvas;
typedef CGRect Box;
typedef unsigned int Ink;
typedef bool (*FrameTick)(const void*,size_t);
static CGFloat clamp(double x){return fmax(0,fmin(1,x));}
static CGFloat ease(double x){return 1-pow(1-clamp(x),4);}
static NSString *str(id s){return [s isKindOfClass:NSString.class]?s:@"";}
static CGFloat num(id v){return [v respondsToSelector:@selector(doubleValue)]?fmax(-10000,fmin(10000,[v doubleValue])):0;}
static Ink color(id hex, Ink fallback){
    NSString *s=str(hex);
    if(s.length!=7||![s hasPrefix:@"#"])return fallback;
    char *end=NULL;
    const char *hexChars=s.UTF8String+1;
    Ink value=(Ink)strtol(hexChars,&end,16);
    return end==hexChars+6?value:fallback;
}
static Ink mix(Ink a,Ink b,double t){
    t=clamp(t); Ink v=0;
    for(int i=0;i<24;i+=8)v|=(Ink)round(((a>>i)&255)*(1-t)+((b>>i)&255)*t)<<i;
    return v;
}
static void paint(Canvas c,Ink a,CGFloat opacity){
    CGFloat r=(a>>16)/255.,g=((a>>8)&255)/255.,b=(a&255)/255.;
    CGContextSetRGBFillColor(c,r,g,b,clamp(opacity));
    CGContextSetRGBStrokeColor(c,r,g,b,clamp(opacity));
}
static void rect(Canvas c,Box box,Ink a,double opacity){paint(c,a,opacity);CGContextFillRect(c,box);}
static void oval(Canvas c,double x,double y,double rx,double ry,Ink a,double opacity,double line){
    paint(c,a,opacity);Box b=CGRectMake(x-rx,y-ry,rx*2,ry*2);
    if(line>0){CGContextSetLineWidth(c,line);CGContextStrokeEllipseInRect(c,b);}
    else CGContextFillEllipseInRect(c,b);
}
static void line(Canvas c,double x,double y,double u,double v,double width, Ink ink,double opacity){
    paint(c,ink,opacity);CGContextSetLineWidth(c,width);
    CGContextMoveToPoint(c,x,y);CGContextAddLineToPoint(c,u,v);CGContextStrokePath(c);
}
// 移动只消耗裁剪余量。超出边缘时停在底片边缘，不留黑边。
static double direction(NSString *camera,BOOL vertical){
    if(vertical)return [camera isEqual:@"tiltUp"]?-1:[camera isEqual:@"tiltDown"]?1:0;
    return [camera isEqual:@"panLeft"]?-1:[camera isEqual:@"panRight"]?1:0;
}
static void drawImage(Canvas c,CGImageRef img,Box box,NSDictionary *design,NSString *camera,double progress,BOOL fit){
    if(!img)return;
    double w=CGImageGetWidth(img),h=CGImageGetHeight(img);
    double t=.5-.5*cos(progress*M_PI);
    double dx=direction(camera,NO),dy=direction(camera,YES);
    double move=[camera isEqual:@"pull"]?1-t:[camera isEqual:@"push"]?t:0;
    double zoom=fit?1:fmin(2.5,fmax(1,num(design[@"zoom"])))*(1+.10*move+.13*(fabs(dx)+fabs(dy)));
    double scale=zoom*fmax(box.size.width/w,box.size.height/h);
    double fx=design[@"focusX"]?clamp(num(design[@"focusX"])):.5;
    double fy=design[@"focusY"]?clamp(num(design[@"focusY"])):.5;
    double rx=fmax(0,w*scale-box.size.width),ry=fmax(0,h*scale-box.size.height);
    double sx=fmax(-rx/2,fmin(rx/2,(.5-fx)*w*scale+(.5-t)*dx*fmin(rx,box.size.width*.28)));
    double sy=fmax(-ry/2,fmin(ry/2,(.5-fy)*h*scale+(.5-t)*dy*fmin(ry,box.size.height*.28)));
    CGContextSaveGState(c);
    CGContextClipToRect(c,box);
    CGContextTranslateCTM(c,CGRectGetMidX(box)+sx,CGRectGetMidY(box)+sy);
    CGContextScaleCTM(c,scale,-scale);
    CGContextDrawImage(c,CGRectMake(-w/2,-h/2,w,h),img);
    CGContextRestoreGState(c);
}
static CGColorSpaceRef rgb(void){
    static CGColorSpaceRef space;
    static dispatch_once_t once;
    dispatch_once(&once,^{space=CGColorSpaceCreateWithName(kCGColorSpaceSRGB);});
    return space;
}
// 在主体背后打柔光。亮部沿光源自然衰减，标题和字幕保留高对比度。
static void light(Canvas c,Ink k,double alpha,double x,double y,double dx,double dy,double radius){
    // 用线程局部渐变贴图避免逐像素执行昂贵的路径着色。渲染线程退出时一起释放。
    NSMutableDictionary *cache=NSThread.currentThread.threadDictionary;
    NSString *key=[NSString stringWithFormat:@"sip-light.%x.%d",k,radius>0];
    CGImageRef texture=(__bridge CGImageRef)cache[key];
    if(!texture){
        CGFloat r=(k>>16)/255.,g=((k>>8)&255)/255.,b=(k&255)/255.;
        CGFloat colors[]={r,g,b,1,r,g,b,radius>0?.23:.68,r,g,b,0};
        CGFloat stops[]={0,.42,1};
        CGGradientRef grad=CGGradientCreateWithColorComponents(rgb(),colors,stops,3);
        Canvas stamp=CGBitmapContextCreate(NULL,256,256,8,0,rgb(),kCGBitmapByteOrder32Little|kCGImageAlphaPremultipliedFirst);
        if(!stamp){CGGradientRelease(grad);return;}
        if(radius>0)CGContextDrawRadialGradient(stamp,grad,CGPointMake(128,128),0,CGPointMake(128,128),128,0);
        else CGContextDrawLinearGradient(stamp,grad,CGPointZero,CGPointMake(256,0),0);
        texture=CGBitmapContextCreateImage(stamp);
        cache[key]=CFBridgingRelease(texture);CGContextRelease(stamp);CGGradientRelease(grad);
    }
    CGContextSaveGState(c);CGContextSetAlpha(c,alpha);CGContextSetInterpolationQuality(c,kCGInterpolationLow);
    if(radius>0)CGContextDrawImage(c,CGRectMake(x-radius,y-radius,2*radius,2*radius),texture);
    else{
        CGContextTranslateCTM(c,x,y);CGContextRotateCTM(c,atan2(dy,dx));
        CGContextDrawImage(c,CGRectMake(0,-2300,hypot(dx,dy),4600),texture);
        rect(c,CGRectMake(-2300,-2300,2300,4600),k,1);
    }
    CGContextRestoreGState(c);
}
static Canvas bitmap(void *pixels, size_t w,size_t h, size_t stride){
    return CGBitmapContextCreate(pixels,w,h,8,stride,rgb(),kCGBitmapByteOrder32Little|kCGImageAlphaNoneSkipFirst);
}
static double rnd(uint32_t *seed){
    *seed=1664525u*(*seed)+1013904223u;
    return (*seed>>8)/16777216.;
}


// 仅在字幕与背景明度接近时调节字色。主体颜色仍由导演决定。
static double luminance(Ink k){
    double result=0;
    for(int j=0;j<3;j++){
        double channel=((k>>(8*j))&255)/255.;
        double linear=channel<=.04045?channel/12.92:pow((channel+.055)/1.055,2.4);
        result+=linear*(j==0?.0722:j==1?.7152:.2126);
    }
    return result;
}
static Ink readable(Ink ink,Ink background,double threshold){
    double a=luminance(ink)+.05,b=luminance(background)+.05;
    if(fmax(a,b)/fmin(a,b)>=threshold)return ink;
    return b>.229?0x08090A:0xFFFFFF;
}
