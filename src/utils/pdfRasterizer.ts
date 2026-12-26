import { PDFDocument } from "pdf-lib";
import pdfWorkerUrl from "pdfjs-dist/legacy/build/pdf.worker.min.mjs?url";
import type { PDFDocumentProxy } from "pdfjs-dist/types/src/display/api";
import { getLocalPDFJSAssetUrls } from "./pdfjsAssets";

export type RasterizeProgress = (page:number,total:number)=>void;

const TARGET_SCALE=2.4; // roughly 173 DPI; crisp on-screen while reducing render work and storage size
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
 source:PDFDocumentProxy,
 pageNumber:number
):Promise<RenderedPage>{
 const page=await source.getPage(pageNumber);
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
 try{
  await page.render({canvas,canvasContext:context,viewport,background:"#ffffff"}).promise;
  const jpeg=await canvasToJpeg(canvas,.88);
  const imageBytes=new Uint8Array(await jpeg.arrayBuffer());
  return {pageWidth:originalViewport.width,pageHeight:originalViewport.height,imageBytes};
 }catch(cause){
  const detail=cause instanceof Error?cause.message:String(cause);
  throw new Error("Could not rasterize PDF page "+pageNumber+". "+detail);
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
 onProgress?:RasterizeProgress,
 preloadedSourceBytes?:Uint8Array
):Promise<Blob>{
 if(typeof document==="undefined")throw new Error("PDF rasterization requires a browser.");
 if(!file.size)throw new Error("The selected PDF is empty.");

 const pdfjs=await import("pdfjs-dist/legacy/build/pdf.mjs");
 pdfjs.GlobalWorkerOptions.workerSrc=pdfWorkerUrl;
 const sourceBytes=preloadedSourceBytes ?? new Uint8Array(await file.arrayBuffer());
 if(sourceBytes.byteLength!==file.size){
  throw new Error("The selected PDF could not be read completely. Select the file again and retry.");
 }
 const loadingTask=pdfjs.getDocument({
  data:sourceBytes,
  ...getLocalPDFJSAssetUrls(),
  cMapPacked:true,
  useWorkerFetch:true,
  useSystemFonts:true,
  useWasm:true
 });

 let source:Awaited<typeof loadingTask.promise>|undefined;
 try{
  source=await loadingTask.promise;
  const output=await PDFDocument.create();
  output.setTitle(file.name.replace(/\.pdf$/i,""));
  output.setProducer("Shihab PDF preparation");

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
