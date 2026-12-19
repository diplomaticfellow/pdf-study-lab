import { PDFDocument } from "pdf-lib";
import pdfWorkerUrl from "pdfjs-dist/legacy/build/pdf.worker.min.mjs?url";

export type RasterizeProgress = (page:number,total:number)=>void;

const TARGET_SCALE=2.8; // roughly 200 DPI for a 72-point PDF page
const MAX_PAGE_PIXELS=18_000_000;
const MAX_PAGE_SIDE=3600;

function canvasToJpeg(canvas:HTMLCanvasElement,quality:number):Promise<Blob>{
 return new Promise((resolve,reject)=>{
  canvas.toBlob(blob=>blob?resolve(blob):reject(new Error("Could not encode a rendered PDF page.")),"image/jpeg",quality);
 });
}

/**
 * Render each source page to an image and rebuild it as an image-only PDF.
 * This removes dependence on the source PDF's embedded font encoding when
 * the source can be rendered correctly by PDF.js.
 *
 * Text selection, searchable PDF text, links, forms and vector content are
 * intentionally not retained. Study Lab search indexes user-authored notes
 * and annotations instead.
 */
export async function rasterizePdfForLibrary(
 file:File,
 onProgress?:RasterizeProgress
):Promise<Blob>{
 if(typeof document==="undefined")throw new Error("PDF rasterization requires a browser.");
 if(!file.size)throw new Error("The selected PDF is empty.");
 if(file.size>250*1024*1024)throw new Error("This PDF is larger than the 250 MB import limit.");

 const pdfjs=await import("pdfjs-dist/legacy/build/pdf.mjs");
 pdfjs.GlobalWorkerOptions.workerSrc=pdfWorkerUrl;
 const cdnBase="https://cdn.jsdelivr.net/npm/pdfjs-dist@"+pdfjs.version+"/";
 const sourceBytes=new Uint8Array(await file.arrayBuffer());
 const loadingTask=pdfjs.getDocument({
  data:sourceBytes,
  cMapUrl:cdnBase+"cmaps/",
  cMapPacked:true,
  standardFontDataUrl:cdnBase+"standard_fonts/",
  useWorkerFetch:true,
  useSystemFonts:true
 });

 let source:Awaited<typeof loadingTask.promise>|undefined;
 try{
  source=await loadingTask.promise;
  if(source.numPages>500)throw new Error("This PDF has more than 500 pages. Split it into smaller files before importing.");
  const output=await PDFDocument.create();
  output.setTitle(file.name.replace(/\\.pdf$/i,""));
  output.setProducer("Study Lab document rasterizer");

  for(let pageNumber=1;pageNumber<=source.numPages;pageNumber++){
   const page=await source.getPage(pageNumber);
   const originalViewport=page.getViewport({scale:1});
   const scale=Math.min(
    TARGET_SCALE,
    MAX_PAGE_SIDE/Math.max(originalViewport.width,originalViewport.height),
    Math.sqrt(MAX_PAGE_PIXELS/(originalViewport.width*originalViewport.height))
   );
   const viewport=page.getViewport({scale:Math.max(.5,scale)});
   const canvas=document.createElement("canvas");
   canvas.width=Math.max(1,Math.ceil(viewport.width));
   canvas.height=Math.max(1,Math.ceil(viewport.height));
   const context=canvas.getContext("2d",{alpha:false});
   if(!context)throw new Error("Your browser could not create a canvas for PDF rendering.");
   context.fillStyle="#ffffff";
   context.fillRect(0,0,canvas.width,canvas.height);

   try{
    await page.render({canvas,canvasContext:context,viewport,background:"#ffffff"}).promise;
    const jpeg=await canvasToJpeg(canvas,.94);
    const image=await output.embedJpg(new Uint8Array(await jpeg.arrayBuffer()));
    const outputPage=output.addPage([originalViewport.width,originalViewport.height]);
    outputPage.drawImage(image,{x:0,y:0,width:originalViewport.width,height:originalViewport.height});
   }finally{
    canvas.width=0;
    canvas.height=0;
    page.cleanup();
   }
   onProgress?.(pageNumber,source.numPages);
  }

  const bytes=await output.save({useObjectStreams:true});
  return new Blob([bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength) as ArrayBuffer],{type:"application/pdf"});
 }catch(error){
  if(error instanceof Error)throw error;
  throw new Error("PDF rasterization failed. The source may be damaged or unsupported.");
 }finally{
  if(source)await source.destroy();
  else await loadingTask.destroy();
 }
}
