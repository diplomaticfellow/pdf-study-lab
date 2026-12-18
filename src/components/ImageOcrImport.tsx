import React,{useState} from "react";
import {createWorker} from "tesseract.js";
import {ScanText,Upload,LoaderCircle,CheckCircle2} from "lucide-react";

type Props={onExtracted:(text:string)=>void};
export function ImageOcrImport({onExtracted}:Props){
 const [busy,setBusy]=useState(false);
 const [progress,setProgress]=useState(0);
 const [message,setMessage]=useState("");
 const run=async(file:File)=>{
  setBusy(true);setProgress(0);setMessage("Preparing Arabic and English OCR…");
  let worker:Awaited<ReturnType<typeof createWorker>>|undefined;
  try{
   worker=await createWorker("ara+eng",1,{logger:event=>{if(event.status)setMessage(event.status);if(typeof event.progress==="number")setProgress(Math.round(event.progress*100))}});
   const result=await worker.recognize(file);
   const text=result.data.text.trim();
   if(!text)throw new Error("No readable text was detected in this image.");
   onExtracted(text);setMessage("Text extracted. Review and correct it before importing.");setProgress(100);
  }catch(error){setMessage(error instanceof Error?error.message:"OCR failed. Try a clearer scan or type the text manually.");}
  finally{await worker?.terminate();setBusy(false)}
 };
 return <section className="ocr-import">
  <div className="ocr-title"><ScanText size={16}/><strong>OCR FROM SCAN OR PHOTO</strong></div>
  <p>Extract printed Arabic and English from a page image. OCR output is a draft: verify every word, especially names, diacritics, citations and handwritten notes.</p>
  <label className="ocr-file"><Upload size={14}/> Choose page image<input type="file" accept="image/*" disabled={busy} onChange={e=>{const file=e.target.files?.[0];if(file)void run(file)}}/></label>
  {busy&&<div className="ocr-progress"><span style={{width:progress+"%"}}/></div>}
  {message&&<div className="ocr-status">{busy?<LoaderCircle size={13}/>:<CheckCircle2 size={13}/>} {message} {busy?progress+"%":""}</div>}
 </section>
}
