// 在本機用 macOS 文字辨識逐欄讀數字，當作第三次讀取。用法：osascript -l JavaScript ocr_columns.js "圖片@欄1左,欄1右;欄2左,欄2右@上@下" … > 結果.json
ObjC.import('Vision'); ObjC.import('AppKit');
// 把一頁切成許多小條（欄 × 列帶），各自放大辨識；每條都重疊，同一個數字會讀到不只一次
function run(a){ const out={};
 for(const spec of a){ const [f,bins,y0,y1]=spec.split('@'), img=$.NSImage.alloc.initWithContentsOfFile(f), r0=$.NSBitmapImageRep.imageRepWithData(img.TIFFRepresentation), W=r0.pixelsWide,H=r0.pixelsHigh, key=f.split('/').pop();
  out[key]={};
  bins.split(';').forEach((bn,ci)=>{ const [bx0,bx1]=bn.split(',').map(Number), L=[]; const band=.075, step=.05;
   for(let t=+y0;t<+y1;t+=step){ const b=Math.min(t+band,+y1), s=2, w=Math.round((bx1-bx0)*W*s)+160, h=Math.round((b-t)*H*s)+80;
    const rep=$.NSBitmapImageRep.alloc.initWithBitmapDataPlanesPixelsWidePixelsHighBitsPerSampleSamplesPerPixelHasAlphaIsPlanarColorSpaceNameBytesPerRowBitsPerPixel(null,w,h,8,4,true,false,$.NSDeviceRGBColorSpace,0,0);
    $.NSGraphicsContext.saveGraphicsState; $.NSGraphicsContext.setCurrentContext($.NSGraphicsContext.graphicsContextWithBitmapImageRep(rep));
    $.NSColor.whiteColor.set; $.NSBezierPath.fillRect($.NSMakeRect(0,0,w,h));
    const cg=$.CGImageCreateWithImageInRect(r0.CGImage,$.CGRectMake(bx0*W,t*H,(bx1-bx0)*W,(b-t)*H)); $.NSBitmapImageRep.alloc.initWithCGImage(cg).drawInRect($.NSMakeRect(80,40,w-160,h-80));
    $.NSGraphicsContext.currentContext.flushGraphics; $.NSGraphicsContext.restoreGraphicsState;
    const req=$.VNRecognizeTextRequest.alloc.init; req.recognitionLevel=0; req.usesLanguageCorrection=false; req.recognitionLanguages=$(['en-US']); req.minimumTextHeight=0;
    const hd=$.VNImageRequestHandler.alloc.initWithCGImageOptions(rep.CGImage,$({})); hd.performRequestsError($([req]),null);
    const r=req.results,n=r.count; for(let i=0;i<n;i++){const o=r.objectAtIndex(i),bb=o.boundingBox;L.push([+(t+((1-bb.origin.y-bb.size.height/2)*h-40)/s/H).toFixed(4),o.topCandidates(1).objectAtIndex(0).string.js]);} }
   out[key][ci]=L; }); }
 return JSON.stringify(out);}
