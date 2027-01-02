// PDF 每頁轉成圖片。用法：osascript -l JavaScript pdf_pages.js 輸出資料夾 3000 檔案.pdf …
ObjC.import('Quartz'); ObjC.import('AppKit');
function run(a){ const out=a[0], long=+a[1], res=[];
 for(const f of a.slice(2)){ const d=$.PDFDocument.alloc.initWithURL($.NSURL.fileURLWithPath(f)); const y=f.split('/').pop().replace('.pdf','');
  const n=d.pageCount; let txt=0;
  for(let i=0;i<n;i++){ const p=d.pageAtIndex(i), b=p.boundsForBox($.kPDFDisplayBoxCropBox), rot=p.rotation%180!==0, w=rot?b.size.height:b.size.width, h=rot?b.size.width:b.size.height, s=long/Math.max(w,h);
   const s1=p.string; txt+=s1&&s1.js?s1.js.length:0;
   const img=p.thumbnailOfSizeForBox($.NSMakeSize(w*s,h*s),$.kPDFDisplayBoxCropBox);
   const rep=$.NSBitmapImageRep.imageRepWithData(img.TIFFRepresentation);
   rep.representationUsingTypeProperties($.NSBitmapImageFileTypeJPEG,$({NSImageCompressionFactor:0.9})).writeToFileAtomically(`${out}/${y}_p${i+1}.jpg`,true);
   if(i===0) res.push(`${y}: ${n} 頁，第一頁 ${Math.round(w)}x${Math.round(h)} pt`);}
  res.push(`   文字層字數 ${txt}`);}
 return res.join('\n');}
