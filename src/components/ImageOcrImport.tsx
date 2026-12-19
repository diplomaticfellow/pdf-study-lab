import React,{useCallback,useEffect,useState} from "react";
import {createWorker} from "tesseract.js";
import {ScanText,Upload,LoaderCircle,CheckCircle2,AlertTriangle,RefreshCw,Copy,ChevronDown} from "lucide-react";
import pdfWorkerUrl from "pdfjs-dist/legacy/build/pdf.worker.min.mjs?url";

type Props={onExtracted:(text:string)=>void};
type OCRMode="handwritten"|"printed";
type OCRScript="auto"|"arabic"|"english";
const OCR_SERVICE="http://127.0.0.1:8765";

async function checkOCRService(){
 const controller=new AbortController(),timer=window.setTimeout(()=>controller.abort(),2500);
 try{
  const response=await fetch(OCR_SERVICE+"/health",{signal:controller.signal});
  if(!response.ok)return{ready:false,status:"error",model:"",error:"Local OCR service returned HTTP "+response.status};
  const data=await response.json() as {ready?:boolean;status?:string;model?:string;error?:string};
  return{ready:Boolean(data.ready),status:data.status??(data.ready?"ready":"loading"),model:data.model??"",error:data.error};
 }catch{
  return{ready:false,status:"offline",model:"",error:"The local Python OCR server is not running."};
 }finally{window.clearTimeout(timer)}
}

async function recognizeHandwriting(file:Blob,name:string,script:OCRScript){
 const payload=new FormData();
 payload.append("file",file,name);
 payload.append("script",script);
 const response=await fetch(OCR_SERVICE+"/ocr",{method:"POST",body:payload});
 const data=await response.json().catch(()=>({detail:"Invalid response from local OCR service."})) as {text?:string;detail?:string;model?:string};
 if(!response.ok)throw new Error(data.detail??"Handwriting OCR failed ("+response.status+").");
 if(!data.text?.trim())return"";
 return data.text.trim();
}

export function ImageOcrImport({onExtracted}:Props){
 const [mode,setMode]=useState<OCRMode>("handwritten");
 const [script,setScript]=useState<OCRScript>("auto");
 const [busy,setBusy]=useState(false);
 const [progress,setProgress]=useState(0);
 const [message,setMessage]=useState("");
 const [startPage,setStartPage]=useState(1);
 const [endPage,setEndPage]=useState(5);
 const [service,setService]=useState<{ready:boolean;status:string;model:string;error?:string}>({ready:false,status:"offline",model:""});
 const [checking,setChecking]=useState(false);
 const refreshService=useCallback(async()=>{
  setChecking(true);
  const result=await checkOCRService();
  setService(result);
  setChecking(false);
 },[]);
 useEffect(()=>{\n  void refreshService();\n  const timer=window.setInterval(()=>{void refreshService()},5000);\n  return()=>window.clearInterval(timer);\n },[refreshService]);\n\n const copySetupCommand=async()=>{\n  try{await navigator.clipboard.writeText("bash scripts/start-ocr.sh");setMessage("Command copied. Run it in a terminal opened at the repository root.");}\n  catch{window.prompt("Copy this command and run it from the repository root","bash scripts/start-ocr.sh");}\n };

 const run=async(files:File[])=>{
  if(!files.length)return;
  if(mode==="handwritten"&&!service.ready){
   setMessage("Start the local OCR service first. See services/ocr/README.md.");
   return;
  }
  setBusy(true);setProgress(0);setMessage(mode==="handwritten"?"Preparing local handwriting model…":"Preparing printed Arabic and English OCR…");
  let worker:Awaited<ReturnType<typeof createWorker>>|undefined;
  const pages:string[]=[];
  try{
   if(mode==="printed"){
    worker=await createWorker("ara+eng",1,{logger:event=>{if(event.status)setMessage(event.status);}});
   }
   for(const file of files){
    if(file.type==="application/pdf"||file.name.toLowerCase().endsWith(".pdf")){
     const pdfjs=await import("pdfjs-dist/legacy/build/pdf.mjs");
     pdfjs.GlobalWorkerOptions.workerSrc=pdfWorkerUrl;
     const base=`https://cdn.jsdelivr.net/npm/pdfjs-dist@${pdfjs.version}/`;
     const pdf=await pdfjs.getDocument({data:await file.arrayBuffer(),cMapUrl:`${base}cmaps/`,cMapPacked:true,standardFontDataUrl:`${base}standard_fonts/`,useWorkerFetch:true,useSystemFonts:true}).promise;
     const first=Math.min(Math.max(1,startPage),pdf.numPages);
     const last=Math.min(Math.max(first,endPage),pdf.numPages);
     for(let pageNumber=first;pageNumber<=last;pageNumber++){
      setMessage((mode==="handwritten"?"Handwriting":"Printed OCR")+" · "+file.name+" · page "+pageNumber+" of "+last);
      const page=await pdf.getPage(pageNumber);
      const viewport=page.getViewport({scale:mode==="handwritten"?2:1.65});
      const canvas=document.createElement("canvas");
      canvas.width=Math.ceil(viewport.width);canvas.height=Math.ceil(viewport.height);
      const context=canvas.getContext("2d");
      if(!context)throw new Error("Could not create a canvas for PDF OCR.");
      await page.render({canvas,canvasContext:context,viewport}).promise;
      let text="";
      if(mode==="handwritten"){
       const blob=await new Promise<Blob>((resolve,reject)=>canvas.toBlob(value=>value?resolve(value):reject(new Error("Could not encode this PDF page.")),"image/png"));
       text=await recognizeHandwriting(blob,file.name+"-page-"+pageNumber+".png",script);
      }else{
       const result=await worker!.recognize(canvas);
       text=result.data.text.trim();
      }
      if(text)pages.push("["+file.name+" · page "+pageNumber+"]\n"+text);
      const done=pageNumber-first+1,total=last-first+1;
      setProgress(Math.round((done/total)*100));
      canvas.width=0;canvas.height=0;
     }
    }else{
     setMessage((mode==="handwritten"?"Handwriting":"Printed OCR")+" · "+file.name);
     const text=mode==="handwritten"
      ?await recognizeHandwriting(file,file.name,script)
      :(await worker!.recognize(file)).data.text.trim();
     if(text)pages.push("["+file.name+"]\n"+text);
     setProgress(100);
    }
   }
   if(!pages.length)throw new Error("No readable text was detected. Try a clearer, straighter, higher-resolution image.");
   onExtracted(pages.join("\n\n"));
   setMessage("Extracted "+pages.length+" page(s). This is machine-generated text; correct it before saving.");
   setProgress(100);
  }catch(error){
   const detail=error instanceof Error?error.message:"OCR failed. Try clearer scans or type the text manually.";
   setMessage(mode==="handwritten"&&/fetch|network|failed to fetch/i.test(detail)
    ?"Could not reach the local handwriting OCR service. Start services/ocr as described in its README."
    :detail);
  }finally{
   await worker?.terminate();
   setBusy(false);
  }
 };

 return <section className="ocr-import">
  <div className="ocr-title"><ScanText size={16}/><strong>OCR FROM SCANS, PHOTOS OR PDFS</strong></div>
  <p>Choose the recognizer that matches the page. Handwriting uses a local open-weight Arabic/English model; printed OCR uses Tesseract. Both outputs are drafts that require correction.</p>
  <div className="ocr-mode-tabs">
   <button type="button" disabled={busy} className={mode==="handwritten"?"active":""} onClick={()=>{setMode("handwritten");setMessage("");}}>Handwriting</button>
   <button type="button" disabled={busy} className={mode==="printed"?"active":""} onClick={()=>{setMode("printed");setMessage("");}}>Printed text</button>
  </div>
  {mode==="handwritten"&&<div className={"ocr-service-status "+(service.ready?"ready":"offline")}>
   {service.ready?<CheckCircle2 size={14}/>:service.status==="loading"?<LoaderCircle size={14}/>:<AlertTriangle size={14}/>}
   <div><strong>{service.ready?"Local handwritten OCR ready":service.status==="loading"?"Local OCR is loading the model":service.status==="error"?"Local OCR failed to load":"Local handwritten OCR is offline"}</strong><small>{service.ready?service.model:service.status==="loading"?"The Python service is running. The first model download can take several minutes; this status checks automatically.":service.error??"The browser cannot launch the Python service for security reasons. Start it from a terminal on this computer."}</small></div>
   <button type="button" disabled={checking||busy} onClick={()=>void refreshService()} title="Check the local OCR service"><RefreshCw size={13}/></button>
  </div>\n  {mode==="handwritten"&&!service.ready&&<details className="ocr-setup-details"><summary><ChevronDown size={13}/> How to start handwritten OCR</summary><p>Open a terminal in the <strong>pdf-study-lab repository folder</strong> and run this one command. Keep that terminal open while using handwriting OCR.</p><pre><code>bash scripts/start-ocr.sh</code></pre><button type="button" onClick={()=>void copySetupCommand()}><Copy size={12}/> Copy command</button><small>First run installs the local Python dependencies and downloads the 3B model from Hugging Face (about 7.5 GB). It is a one-time download. CPU works but is slow; a compatible NVIDIA GPU is recommended. When the terminal says the server is running, this panel will switch to Ready automatically.</small></details>}
  <div className="ocr-range">
   <label>PDF start page<input type="number" min="1" value={startPage} disabled={busy} onChange={e=>setStartPage(Math.max(1,Number(e.target.value)||1))}/></label>
   <label>PDF end page<input type="number" min="1" value={endPage} disabled={busy} onChange={e=>setEndPage(Math.max(1,Number(e.target.value)||1))}/></label>
   {mode==="handwritten"&&<label>Script<select value={script} disabled={busy} onChange={e=>setScript(e.target.value as OCRScript)}><option value="auto">Arabic + English</option><option value="arabic">Arabic</option><option value="english">English</option></select></label>}
  </div>
  <label className="ocr-file"><Upload size={14}/> Choose images or PDFs<input type="file" accept="image/*,application/pdf,.pdf" multiple disabled={busy||(mode==="handwritten"&&!service.ready)} onChange={e=>{const files=Array.from(e.target.files??[]);if(files.length)void run(files);e.currentTarget.value="";}}/></label>
  {busy&&<div className="ocr-progress"><span style={{width:progress+"%"}}/></div>}
  {message&&<div className="ocr-status">{busy?<LoaderCircle size={13}/>:<CheckCircle2 size={13}/>} {message} {busy?progress+"%":""}</div>}
  {mode==="handwritten"&&service.ready&&<p className="ocr-setup-hint">Runs on this computer only. Images are sent to <code>127.0.0.1</code> and are not uploaded to a hosted OCR provider.</p>}
 </section>;
}
