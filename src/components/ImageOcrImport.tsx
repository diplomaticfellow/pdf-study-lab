import React,{useState} from "react";
import {createWorker} from "tesseract.js";
import {ScanText,Upload,LoaderCircle,CheckCircle2} from "lucide-react";

type Props={onExtracted:(text:string)=>void};
export function ImageOcrImport({onExtracted}:Props){
 const [busy,setBusy]=useState(false);
 const [progress,setProgress]=useState(0);
 const [message,setMessage]=useState("");
 const run=async(files:File[])=>{
  if(!files.length)return;
  setBusy(true);setProgress(0);setMessage("Preparing Arabic and English OCR…");
  let worker:Awaited<ReturnType<typeof createWorker>>|undefined;
  let pageIndex=0;
  try{
   worker=await createWorker("ara+eng",1,{logger:event=>{if(event.status)setMessage(event.status);if(typeof event.progress==="number")setProgress(Math.round(((pageIndex+event.progress)/files.length)*100))}});
   const pages:string[]=[];
   for(pageIndex=0;pageIndex<files.length;pageIndex++){
    const file=files[pageIndex]!;
    setMessage(`Reading page image ${pageIndex+1} of ${files.length}: ${file.name}`);
    const result=await worker.recognize(file);
    const text=result.data.text.trim();
    if(text)pages.push(`[Page ${pageIndex+1} · ${file.name}]\n${text}`);
    setProgress(Math.round(((pageIndex+1)/files.length)*100));
   }
   if(!pages.length)throw new Error("No readable text was detected in these images.");
   onExtracted(pages.join("\n\n"));setMessage(`Extracted ${pages.length} of ${files.length} page image(s). Review and correct the text before importing.`);setProgress(100);
  }catch(error){setMessage(error instanceof Error?error.message:"OCR failed. Try clearer scans or type the text manually.");}
  finally{await worker?.terminate();setBusy(false)}
 };
 return <section className="ocr-import">
  <div className="ocr-title"><ScanText size={16}/><strong>OCR FROM SCANS OR PHOTOS</strong></div>
  <p>Process multiple printed Arabic and English page images in order. OCR output is a draft: verify every word, especially names, diacritics, citations and handwritten notes.</p>
  <label className="ocr-file"><Upload size={14}/> Choose page images<input type="file" accept="image/*" multiple disabled={busy} onChange={e=>{const files=Array.from(e.target.files??[]);if(files.length)void run(files);e.currentTarget.value=""}}/></label>
  {busy&&<div className="ocr-progress"><span style={{width:progress+"%"}}/></div>}
  {message&&<div className="ocr-status">{busy?<LoaderCircle size={13}/>:<CheckCircle2 size={13}/>} {message} {busy?progress+"%":""}</div>}
 </section>
}
