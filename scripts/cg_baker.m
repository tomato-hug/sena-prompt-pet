#import <Foundation/Foundation.h>
#import <CoreGraphics/CoreGraphics.h>
#import <ImageIO/ImageIO.h>

static void setRGBAColor(CGContextRef ctx, NSArray *c, BOOL stroke) {
    CGFloat r = [c[0] doubleValue] / 255.0;
    CGFloat g = [c[1] doubleValue] / 255.0;
    CGFloat b = [c[2] doubleValue] / 255.0;
    CGFloat a = c.count > 3 ? [c[3] doubleValue] : 1.0;
    if (stroke) CGContextSetRGBStrokeColor(ctx, r, g, b, a);
    else CGContextSetRGBFillColor(ctx, r, g, b, a);
}

static CGBlendMode parseBlendMode(NSString *b) {
    if (!b) return kCGBlendModeNormal;
    if ([b isEqualToString:@"multiply"]) return kCGBlendModeMultiply;
    if ([b isEqualToString:@"screen"]) return kCGBlendModeScreen;
    if ([b isEqualToString:@"overlay"]) return kCGBlendModeOverlay;
    if ([b isEqualToString:@"softLight"]) return kCGBlendModeSoftLight;
    if ([b isEqualToString:@"plusLighter"]) return kCGBlendModePlusLighter;
    return kCGBlendModeNormal;
}

static void buildPath(CGMutablePathRef path, NSArray *ops) {
    for (NSDictionary *op in ops) {
        NSString *t = op[@"op"];
        if ([t isEqualToString:@"M"]) {
            CGPathMoveToPoint(path, NULL, [op[@"x"] doubleValue], [op[@"y"] doubleValue]);
        } else if ([t isEqualToString:@"L"]) {
            CGPathAddLineToPoint(path, NULL, [op[@"x"] doubleValue], [op[@"y"] doubleValue]);
        } else if ([t isEqualToString:@"Q"]) {
            CGPathAddQuadCurveToPoint(path, NULL, [op[@"cx"] doubleValue], [op[@"cy"] doubleValue], [op[@"x"] doubleValue], [op[@"y"] doubleValue]);
        } else if ([t isEqualToString:@"C"]) {
            CGPathAddCurveToPoint(path, NULL, [op[@"c1x"] doubleValue], [op[@"c1y"] doubleValue], [op[@"c2x"] doubleValue], [op[@"c2y"] doubleValue], [op[@"x"] doubleValue], [op[@"y"] doubleValue]);
        } else if ([t isEqualToString:@"Z"]) {
            CGPathCloseSubpath(path);
        } else if ([t isEqualToString:@"OVAL"]) {
            if (op[@"rot"]) {
                CGAffineTransform tr = CGAffineTransformMakeTranslation([op[@"cx"] doubleValue], [op[@"cy"] doubleValue]);
                tr = CGAffineTransformRotate(tr, [op[@"rot"] doubleValue]);
                CGRect lr = CGRectMake(-[op[@"rx"] doubleValue], -[op[@"ry"] doubleValue], [op[@"rx"] doubleValue] * 2.0, [op[@"ry"] doubleValue] * 2.0);
                CGPathAddEllipseInRect(path, &tr, lr);
            } else {
                CGRect r = CGRectMake([op[@"cx"] doubleValue] - [op[@"rx"] doubleValue],
                                      [op[@"cy"] doubleValue] - [op[@"ry"] doubleValue],
                                      [op[@"rx"] doubleValue] * 2.0,
                                      [op[@"ry"] doubleValue] * 2.0);
                CGPathAddEllipseInRect(path, NULL, r);
            }
        } else if ([t isEqualToString:@"RRECT"]) {
            CGRect r = CGRectMake([op[@"x"] doubleValue], [op[@"y"] doubleValue], [op[@"w"] doubleValue], [op[@"h"] doubleValue]);
            CGFloat rad = [op[@"r"] doubleValue];
            CGPathAddRoundedRect(path, NULL, r, rad, rad);
        }
    }
}

int main(int argc, const char * argv[]) {
    @autoreleasepool {
        if (argc < 3) return 1;
        NSData *jsonData = [NSData dataWithContentsOfFile:[NSString stringWithUTF8String:argv[1]]];
        NSDictionary *doc = [NSJSONSerialization JSONObjectWithData:jsonData options:0 error:nil];
        int outW = [doc[@"width"] intValue];
        int outH = [doc[@"height"] intValue];
        int ss = doc[@"supersample"] ? [doc[@"supersample"] intValue] : 2;
        if (ss < 1) ss = 1;

        int renderW = outW * ss;
        int renderH = outH * ss;

        CGColorSpaceRef cs = CGColorSpaceCreateDeviceRGB();
        CGBitmapInfo bmpInfo = (CGBitmapInfo)kCGImageAlphaPremultipliedLast;
        CGContextRef ctx = CGBitmapContextCreate(NULL, renderW, renderH, 8, renderW * 4, cs, bmpInfo);
        CGContextClearRect(ctx, CGRectMake(0, 0, renderW, renderH));
        CGContextTranslateCTM(ctx, 0, renderH);
        CGContextScaleCTM(ctx, (CGFloat)ss, -(CGFloat)ss);
        CGContextSetAllowsAntialiasing(ctx, true);
        CGContextSetShouldAntialias(ctx, true);
        CGContextSetLineCap(ctx, kCGLineCapRound);
        CGContextSetLineJoin(ctx, kCGLineJoinRound);

        for (NSDictionary *cmd in doc[@"commands"]) {
            NSString *kind = cmd[@"cmd"];
            if ([kind isEqualToString:@"save"]) {
                CGContextSaveGState(ctx);
            } else if ([kind isEqualToString:@"restore"]) {
                CGContextRestoreGState(ctx);
            } else if ([kind isEqualToString:@"blend"]) {
                CGContextSetBlendMode(ctx, parseBlendMode(cmd[@"mode"]));
            } else if ([kind isEqualToString:@"transform"]) {
                if (cmd[@"tx"] || cmd[@"ty"]) {
                    CGContextTranslateCTM(ctx, [cmd[@"tx"] doubleValue], [cmd[@"ty"] doubleValue]);
                }
                if (cmd[@"rot"]) {
                    CGContextRotateCTM(ctx, [cmd[@"rot"] doubleValue]);
                }
                if (cmd[@"sx"] || cmd[@"sy"]) {
                    CGContextScaleCTM(ctx, cmd[@"sx"] ? [cmd[@"sx"] doubleValue] : 1.0, cmd[@"sy"] ? [cmd[@"sy"] doubleValue] : 1.0);
                }
            } else if ([kind isEqualToString:@"clip"]) {
                CGMutablePathRef cpath = CGPathCreateMutable();
                buildPath(cpath, cmd[@"path"]);
                CGContextAddPath(ctx, cpath);
                CGContextClip(ctx);
                CGPathRelease(cpath);
            } else if ([kind isEqualToString:@"draw"]) {
                CGMutablePathRef path = CGPathCreateMutable();
                buildPath(path, cmd[@"path"]);

                BOOL hasStateMod = (cmd[@"glow"] != nil || cmd[@"blend"] != nil);
                if (hasStateMod) {
                    CGContextSaveGState(ctx);
                    if (cmd[@"blend"]) {
                        CGContextSetBlendMode(ctx, parseBlendMode(cmd[@"blend"]));
                    }
                    if (cmd[@"glow"]) {
                        NSDictionary *gl = cmd[@"glow"];
                        NSArray *gc = gl[@"c"];
                        CGFloat comps[4] = {
                            [gc[0] doubleValue] / 255.0,
                            [gc[1] doubleValue] / 255.0,
                            [gc[2] doubleValue] / 255.0,
                            gc.count > 3 ? [gc[3] doubleValue] : 0.65
                        };
                        CGColorRef glowCol = CGColorCreate(cs, comps);
                        CGFloat blur = [gl[@"r"] doubleValue] * ss;
                        CGFloat dx = gl[@"dx"] ? [gl[@"dx"] doubleValue] * ss : 0;
                        CGFloat dy = gl[@"dy"] ? -[gl[@"dy"] doubleValue] * ss : 0;
                        CGContextSetShadowWithColor(ctx, CGSizeMake(dx, dy), blur, glowCol);
                        CGColorRelease(glowCol);
                    }
                }

                if (cmd[@"grad"]) {
                    NSDictionary *g = cmd[@"grad"];
                    NSArray *stops = g[@"stops"];
                    NSMutableArray *cgColors = [NSMutableArray array];
                    CGFloat locs[24];
                    for (NSUInteger i = 0; i < stops.count; i++) {
                        NSArray *c = stops[i][@"c"];
                        CGFloat comps[4] = {[c[0] doubleValue]/255.0, [c[1] doubleValue]/255.0, [c[2] doubleValue]/255.0, c.count>3?[c[3] doubleValue]:1.0};
                        CGColorRef col = CGColorCreate(cs, comps);
                        [cgColors addObject:(__bridge_transfer id)col];
                        locs[i] = [stops[i][@"p"] doubleValue];
                    }
                    CGGradientRef grad = CGGradientCreateWithColors(cs, (__bridge CFArrayRef)cgColors, locs);
                    CGContextSaveGState(ctx);
                    CGContextAddPath(ctx, path);
                    CGContextClip(ctx);
                    if ([g[@"type"] isEqualToString:@"radial"]) {
                        CGPoint cPt = CGPointMake([g[@"cx"] doubleValue], [g[@"cy"] doubleValue]);
                        CGFloat r0 = g[@"r0"] ? [g[@"r0"] doubleValue] : 0;
                        CGContextDrawRadialGradient(ctx, grad, cPt, r0, cPt, [g[@"r"] doubleValue], kCGGradientDrawsBeforeStartLocation | kCGGradientDrawsAfterEndLocation);
                    } else {
                        CGContextDrawLinearGradient(ctx, grad,
                            CGPointMake([g[@"x1"] doubleValue], [g[@"y1"] doubleValue]),
                            CGPointMake([g[@"x2"] doubleValue], [g[@"y2"] doubleValue]),
                            kCGGradientDrawsBeforeStartLocation | kCGGradientDrawsAfterEndLocation);
                    }
                    CGContextRestoreGState(ctx);
                    CGGradientRelease(grad);
                } else if (cmd[@"fill"]) {
                    setRGBAColor(ctx, cmd[@"fill"], NO);
                    CGContextAddPath(ctx, path);
                    CGContextFillPath(ctx);
                }

                if (cmd[@"stroke"]) {
                    setRGBAColor(ctx, cmd[@"stroke"], YES);
                    CGContextSetLineWidth(ctx, [cmd[@"lw"] doubleValue]);
                    if (cmd[@"dash"]) {
                        NSArray *d = cmd[@"dash"];
                        CGFloat lengths[4] = {[d[0] doubleValue], [d[1] doubleValue]};
                        CGContextSetLineDash(ctx, 0, lengths, 2);
                    } else {
                        CGContextSetLineDash(ctx, 0, NULL, 0);
                    }
                    CGContextAddPath(ctx, path);
                    CGContextStrokePath(ctx);
                }

                if (hasStateMod) {
                    CGContextRestoreGState(ctx);
                }
                CGPathRelease(path);
            }
        }

        CGImageRef hiImg = CGBitmapContextCreateImage(ctx);
        CGImageRef finalImg = hiImg;
        CGContextRef outCtx = NULL;

        if (ss > 1) {
            outCtx = CGBitmapContextCreate(NULL, outW, outH, 8, outW * 4, cs, bmpInfo);
            CGContextClearRect(outCtx, CGRectMake(0, 0, outW, outH));
            CGContextSetInterpolationQuality(outCtx, kCGInterpolationHigh);
            CGContextDrawImage(outCtx, CGRectMake(0, 0, outW, outH), hiImg);
            finalImg = CGBitmapContextCreateImage(outCtx);
        }

        NSURL *outURL = [NSURL fileURLWithPath:[NSString stringWithUTF8String:argv[2]]];
        CGImageDestinationRef dest = CGImageDestinationCreateWithURL((__bridge CFURLRef)outURL, CFSTR("public.png"), 1, NULL);
        CGImageDestinationAddImage(dest, finalImg, NULL);
        CGImageDestinationFinalize(dest);
        CFRelease(dest);
        if (outCtx) {
            CGImageRelease(finalImg);
            CGContextRelease(outCtx);
        }
        CGImageRelease(hiImg);
        CGContextRelease(ctx);
        CGColorSpaceRelease(cs);
    }
    return 0;
}
