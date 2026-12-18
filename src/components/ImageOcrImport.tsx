import React,{useState} from "react";
import {createWorker} from "tesseract.js";
import {ScanText,Upload,LoaderCircle,CheckCircle2} from "lucide-react";
import pdfWorkerUrl from "pdfjs-dist/legacy/build/pdf.worker.min.mjs?url";

type Props={onExtracted:(text:string)=>void};
export function ImageOcrImport({onExtracted}:Props){
 const [busy,setBusy]=useState(false);
 const [progress,setProgress]=useState(0);
 const [message,setMessage]=useState("");
 const [startPage,setStartPage]=useState(1);
 const [endPage,setEndPage]=useState(5);
 const run=async(files:File[])=>{
  if(!files.length)return;
  setBusy(true);setProgress(0);setMessage("Preparing Arabic and English OCR…");
  let worker:Awaited<ReturnType<typeof createWorker>>|undefined;
  try{
   worker=await createWorker("ara+eng",1,{logger:event=>{if(event.status)setMessage(event.status);if(typeof event.progress==="number")setProgress(Math.round(event.progress*100))}});
   const pages:string[]=[];
   for(const file of files){
    if(file.type==="application/pdf"||file.name.toLowerCase().endsWith(".pdf")){
     const pdfjs=await import("pdfjs-dist/legacy/build/pdf.mjs");
     pdfjs.GlobalWorkerOptions.workerSrc=pdfWorkerUrl;
     const base=`https://cdn.jsdelivr.net/npm/pdfjs-dist@${pdfjs.version}/`;
     const pdf=await pdfjs.getDocument({data:await file.arrayBuffer(),cMapUrl:`${base}cmaps/`,cMapPacked:true,standardFontDataUrl:`${base}standard_fonts/`,useWorkerFetch:true,useSystemFonts:true}).promise;
     const first=Math.min(Math.max(1,startPage),pdf.numPages);
     const last=Math.min(Math.max(first,endPage),pdf.numPages);
     for(let pageNumber=first;pageNumber<=last;pageNumber++){
      setMessage(`OCR ${file.name} · page ${pageNumber} of ${last}`);
      const page=await pdf.getPage(pageNumber);
      const viewport=page.getViewport({scale:1.5});
      const canvas=document.createElement("canvas");
      canvas.width=Math.ceil(viewport.width);canvas.height=Math.ceil(viewport.height);
      const context=canvas.getContext("2d");
      if(!context)throw new Error("Could not create a canvas for PDF OCR.");
      await page.render({canvasContext:context,viewport}).promise;
      const result=await worker.recognize(canvas);
      const text=result.data.text.trim();
      if(text)pages.push(`[${file.name} · page ${pageNumber}]\n${text}`);
      setProgress(Math.round(((pageNumber-first+1)/(last-first+1))*100));
      canvas.width=0;canvas.height=0;
     }
     await pdf.destroy();
    }else{
     setMessage(`OCR image ${file.name}`);
     const result=await worker.recognize(file);
     const text=result.data.text.trim();
     if(text)pages.push(`[${file.name}]\n${text}`);
    }
   }
   if(!pages.length)throw new Error("No readable text was detected in these files.");
   onExtracted(pages.join("\n\n"));setMessage(`Extracted text from ${pages.length} page(s). Review and correct it before importing.`);setProgress(100);
  }catch(error){setMessage(error instanceof Error?error.message:"OCR failed. Try clearer scans or type the text manually.");}
  finally{await worker?.terminate();setBusy(false)}
 };
 return <section className="ocr-import">
  <div className="ocr-title"><ScanText size={16}/><strong>OCR FROM SCANS, PHOTOS OR PDFS</strong></div>
  <p>Extract printed Arabic and English from page images or scanned PDFs. For PDFs, choose a page range. OCR output is a draft: verify names, diacritics, citations and handwritten notes.</p>
  <div className="ocr-range"><label>PDF start page<input type="number" min="1" value={startPage} disabled={busy} onChange={e=>setStartPage(Math.max(1,Number(e.target.value)||1))}/></label><label>PDF end page<input type="number" min="1" value={endPage} disabled={busy} onChange={e=>setEndPage(Math.max(1,Number(e.target.value)||1))}/></label></div>
  <label className="ocr-file"><Upload size={14}/> Choose images or PDFs<input type="file" accept="image/*,application/pdf,.pdf" multiple disabled={busy} onChange={e=>{const files=Array.from(e.target.files??[]);if(files.length)void run(files);e.currentTarget.value=""}}/></label>
  {busy&&<div className="ocr-progress"><span style={{width:progress+"%"}}/></div>}
  {message&&<div className="ocr-status">{busy?<LoaderCircle size={13}/>:<CheckCircle2 size={13}/>} {message} {busy?progress+"%":""}</div>}
 </section>
}
