// 塗黑與裁切（座標是 0～1 的比例，左上角起算）。用法：osascript -l JavaScript mask.js 來源.jpg 輸出.jpg "x0,y0,x1,y1" "裁切 x0,y0,x1,y1" 放大倍數
ObjC.import('AppKit');
function run(a){ const [src,dst,mask,crop,scale]=a, img=$.NSImage.alloc.initWithContentsOfFile(src), r0=$.NSBitmapImageRep.imageRepWithData(img.TIFFRepresentation), W=r0.pixelsWide,H=r0.pixelsHigh;
 const c=(crop||'0,0,1,1').split(',').map(Number), s=+(scale||1), w=Math.round((c[2]-c[0])*W*s), h=Math.round((c[3]-c[1])*H*s);
 const rep=$.NSBitmapImageRep.alloc.initWithBitmapDataPlanesPixelsWidePixelsHighBitsPerSampleSamplesPerPixelHasAlphaIsPlanarColorSpaceNameBytesPerRowBitsPerPixel(null,w,h,8,4,true,false,$.NSDeviceRGBColorSpace,0,0);
 $.NSGraphicsContext.saveGraphicsState; $.NSGraphicsContext.setCurrentContext($.NSGraphicsContext.graphicsContextWithBitmapImageRep(rep));
 const box=(x0,y0,x1,y1)=>$.NSMakeRect((x0-c[0])*W*s,h-(y1-c[1])*H*s,(x1-x0)*W*s,(y1-y0)*H*s);
 $.NSColor.whiteColor.set; $.NSBezierPath.fillRect($.NSMakeRect(0,0,w,h));
 r0.drawInRect(box(0,0,1,1));
 $.NSColor.blackColor.set; for(const m of (mask||'').split(';').filter(Boolean)){const [x0,y0,x1,y1]=m.split(',').map(Number);$.NSBezierPath.fillRect(box(x0,y0,x1,y1));}
 $.NSGraphicsContext.currentContext.flushGraphics; rep.representationUsingTypeProperties($.NSBitmapImageFileTypeJPEG,$({NSImageCompressionFactor:0.9})).writeToFileAtomically(dst,true); return dst+' '+w+'x'+h;}
