import { PDFDocument } from "pdf-lib";
import pdfWorkerUrl from "pdfjs-dist/legacy/build/pdf.worker.min.mjs?url";

export type RasterizeProgress = (page:number,total:number)=>void;

const TARGET_SCALE=2.8; // roughly 200 DPI for a 72-point PDF page
const MAX_PAGE_PIXELS=18_000_000;
const MAX_PAGE_SIDE=3600;
const RENDER_BATCH_SIZE=2;

function canvasToJpeg(canvas:HTMLCanvasElement,quality:number):Promise<Blob>{
 return new Promise((resolve,reject)=>{
  canvas.toBlob(blob=>blob?resolve(blob):reject(new Error("Could not encode a rendered PDF page.")),"image/jpeg",quality);
 });
}

interface RenderedPage {
 pageWidth:number;
 pageHeight:number;
 imageBytes:Uint8Array;
}

async function renderPageToJpeg(
 source:Awaited<ReturnType<NonNullable<unknown>>>,
 pageNumber:number
):Promise<RenderedPage>{
 const document=source as {getPage:(number:number)=>Promise<{
  getViewport:(options:{scale:number})=>{width:number;height:number};
  render:(options:Record<string,unknown>)=>{promise:Promise<void>};
  cleanup:()=>void
 }>};
 const page=await document.getPage(pageNumber);
 const originalViewport=page.getViewport({scale:1});
 const scale=Math.min(
  TARGET_SCALE,
  MAX_PAGE_SIDE/Math.max(originalViewport.width,originalViewport.height),
  Math.sqrt(MAX_PAGE_PIXELS/(originalViewport.width*originalViewport.height))
 );
 const viewport=page.getViewport({scale:Math.max(.5,scale)});
 const canvas=documentCanvas();
 canvas.width=Math.max(1,Math.ceil(viewport.width));
 canvas.height=Math.max(1,Math.ceil(viewport.height));
 const context=canvas.getContext("2d",{alpha:false});
 if(!context)throw new Error("Your browser could not create a canvas for PDF rendering.");
 context.fillStyle="#ffffff";
 context.fillRect(0,0,canvas.width,canvas.height);
 try{
  await page.render({canvas,canvasContext:context,viewport,background:"#ffffff"}).promise;
  const jpeg=await canvasToJpeg(canvas,.92);
  const imageBytes=new Uint8Array(await jpeg.arrayBuffer());
  return {pageWidth:originalViewport.width,pageHeight:originalViewport.height,imageBytes};
 }finally{
  canvas.width=0;
  canvas.height=0;
  page.cleanup();
 }
}

function documentCanvas():HTMLCanvasElement {
 return document.createElement("canvas");
}

/**
 * Render every source page and rebuild the document as an image-only PDF.
 * Pages are processed in small concurrent batches to use available CPU
 * parallelism while keeping peak canvas memory bounded for large books.
 *
 * There is intentionally no document-wide page-count or file-size cap.
 * Real limits are those of the browser's available RAM and IndexedDB quota.
 */
export async function rasterizePdfForLibrary(
 file:File,
 onProgress?:RasterizeProgress
):Promise<Blob>{
 if(typeof document==="undefined")throw new Error("PDF rasterization requires a browser.");
 if(!file.size)throw new Error("The selected PDF is empty.");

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
  const output=await PDFDocument.create();
  output.setTitle(file.name.replace(/\.pdf$/i,""));
  output.setProducer("Study Lab document rasterizer");

  for(let firstPage=1;firstPage<=source.numPages;firstPage+=RENDER_BATCH_SIZE){
   const lastPage=Math.min(source.numPages,firstPage+RENDER_BATCH_SIZE-1);
   const renderedBatch=await Promise.all(
    Array.from({length:lastPage-firstPage+1},(_,index)=>renderPageToJpeg(source!,firstPage+index))
   );
   for(let index=0;index<renderedBatch.length;index++){
    const rendered=renderedBatch[index]!;
    const image=await output.embedJpg(rendered.imageBytes);
    const outputPage=output.addPage([rendered.pageWidth,rendered.pageHeight]);
    outputPage.drawImage(image,{x:0,y:0,width:rendered.pageWidth,height:rendered.pageHeight});
    onProgress?.(firstPage+index,source.numPages);
   }
  }

  const bytes=await output.save({useObjectStreams:true});
  return new Blob([bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength) as ArrayBuffer],{type:"application/pdf"});
 }catch(error){
  if(error instanceof Error)throw error;
  throw new Error("PDF rasterization failed. The source may be damaged or unsupported.");
 }finally{
  await loadingTask.destroy();
 }
}
