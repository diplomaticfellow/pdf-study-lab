import React,{useCallback,useEffect,useRef,useState} from "react";
import {ExternalLink,Highlighter,Underline,MousePointer,Type,Undo2,Trash2,Download,ChevronLeft,ChevronRight,ZoomIn,ZoomOut,List,Bookmark,BookOpen,PanelTop,Plus,X,Link2,MapPin} from "lucide-react";
import type {PDFDocumentProxy} from "pdfjs-dist/types/src/display/api";
import pdfWorkerUrl from "pdfjs-dist/legacy/build/pdf.worker.min.mjs?url";
import type {NewPDFAnnotationInput,PDFAnnotation,PDFTextAnnotation,PDFStudyMetadata,PDFRevisionSymbol} from "./pdfTypes";
import {EMPTY_PDF_STUDY_METADATA,DEFAULT_MARKING_PROFILES} from "./pdfTypes";
import {exportAnnotatedPdf} from "../utils/pdfExport";
import {PDFPageCanvas,type PDFToolMode} from "./PDFPageCanvas";

interface Props{
 pdfUrl:string;pdfFilename:string;annotations:PDFAnnotation[];
 onAddAnnotation:(input:NewPDFAnnotationInput)=>void;
 onUpdateAnnotation:(id:string,updates:Partial<PDFAnnotation>)=>void;
 onDeleteAnnotation:(id:string)=>void;onUndoAnnotation:()=>void;onClearAnnotations:()=>void;minFrameHeight?:string;
 activeNoteId?:string;onLinkAnnotation?:(id:string,noteId:string|null)=>void;onOpenPin:(noteId:string)=>void;
 studyMetadata:PDFStudyMetadata;onStudyMetadataChange:(metadata:PDFStudyMetadata)=>void;
}
const COLORS=[{id:"#9A641F",label:"Antique gold"},{id:"#590810",label:"Deep crimson"},{id:"#3F6D48",label:"Forest sage"},{id:"#70442B",label:"Dark umber"},{id:"#24617C",label:"Ink blue"}] as const;
const TOOL_BUTTONS:{id:PDFToolMode;label:string;glyph:string;Icon?:React.ComponentType<{size?:number}>}[]=[
 {id:"select",label:"Select / move",glyph:"",Icon:MousePointer},
 {id:"highlight",label:"Highlight passage",glyph:"",Icon:Highlighter},
 {id:"underline",label:"Underline passage",glyph:"",Icon:Underline},
 {id:"bracket",label:"Bracket passage",glyph:"⟦ ⟧"},
 {id:"tick",label:"Tick · must remember",glyph:"✓"},
 {id:"square",label:"Square · very important",glyph:"□"},
 {id:"arrow",label:"Arrow · read this passage",glyph:"➜"},
 {id:"star",label:"Star · graded importance",glyph:"★"},
 {id:"text",label:"Free text object",glyph:"",Icon:Type},
 {id:"pin",label:"Numbered note pin · click page to place",glyph:"",Icon:MapPin},
];
type RevisionLayer="marked"|"symbols"|"ticks"|"memorise"|"folded";
export function PDFAnnotationPanel(props:Props){
 const {pdfUrl,pdfFilename,annotations,onAddAnnotation,onUpdateAnnotation,onDeleteAnnotation,onUndoAnnotation,onClearAnnotations,minFrameHeight,activeNoteId,onLinkAnnotation,onOpenPin,studyMetadata,onStudyMetadataChange}=props;
 const [activeTool,setActiveTool]=useState<PDFToolMode>("select");
 const [activeColor,setActiveColor]=useState("#9A641F");
 const [activeStars,setActiveStars]=useState<1|2|3>(1);
 const [activeSourceKeyId,setActiveSourceKeyId]=useState("");
 const [currentPage,setCurrentPage]=useState(1),[numPages,setNumPages]=useState(0),[zoom,setZoom]=useState(1),[defaultAspectRatio,setDefaultAspectRatio]=useState(1.414);
 const [pdfDoc,setPdfDoc]=useState<PDFDocumentProxy|null>(null),[loadError,setLoadError]=useState<string|null>(null),[isLoadingPdf,setIsLoadingPdf]=useState(true),[isExporting,setIsExporting]=useState(false),[exportError,setExportError]=useState<string|null>(null);
 const [containerWidth,setContainerWidth]=useState(420),[showMarksList,setShowMarksList]=useState(false),[showStudyIndex,setShowStudyIndex]=useState(false),[showRevision,setShowRevision]=useState(false),[showMarkingGuide,setShowMarkingGuide]=useState(false);
 const [revisionLayer,setRevisionLayer]=useState<RevisionLayer>("marked");
 useEffect(()=>{
  const onKeyDown=(event:KeyboardEvent)=>{
   const target=event.target as HTMLElement|null;
   const editing=!!target&&(target.isContentEditable||/^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName));
   if(editing)return;
   if(event.key==="Escape"){setActiveTool("select");return}
   if(!(event.ctrlKey||event.metaKey)||event.altKey)return;
   const key=event.key.toLowerCase();
   const tools:Record<string,PDFToolMode>={s:"select",t:"text",h:"highlight",u:"underline",b:"bracket","1":"tick","2":"square","3":"arrow","4":"star","5":"pin"};
   if(key==="z"){event.preventDefault();onUndoAnnotation();return}
   if(tools[key]){event.preventDefault();setActiveTool(tools[key]!);return}
  };
  window.addEventListener("keydown",onKeyDown);
  return()=>window.removeEventListener("keydown",onKeyDown);
 },[onUndoAnnotation]);

 const [draftCode,setDraftCode]=useState(""),[draftSourceName,setDraftSourceName]=useState(""),[draftSourceColor,setDraftSourceColor]=useState("#24617C"),[sourceKeyError,setSourceKeyError]=useState("");
 const [draftTopic,setDraftTopic]=useState(""),[draftIndexPage,setDraftIndexPage]=useState("1");
 const scrollContainerRef=useRef<HTMLDivElement|null>(null),pageRefs=useRef<Map<number,HTMLDivElement>>(new Map()),pinchStateRef=useRef<{distance:number}|null>(null);
 const safeMetadata:PDFStudyMetadata={...EMPTY_PDF_STUDY_METADATA,...studyMetadata,sourceKeys:studyMetadata?.sourceKeys??[],indexEntries:studyMetadata?.indexEntries??[],bookmarks:studyMetadata?.bookmarks??[],markingProfiles:studyMetadata?.markingProfiles?.length?studyMetadata.markingProfiles:DEFAULT_MARKING_PROFILES};
 const activeProfile=safeMetadata.markingProfiles?.find(profile=>profile.id===(safeMetadata.activeMarkingProfileId??"haqqan-study"))??DEFAULT_MARKING_PROFILES[0]!;
 const selectedSourceKey=safeMetadata.sourceKeys.find(key=>key.id===activeSourceKeyId);
 const bookmarkedPages=new Set(safeMetadata.bookmarks);
 const registerPageElement=useCallback((page:number,el:HTMLDivElement|null)=>{if(el)pageRefs.current.set(page,el);else pageRefs.current.delete(page)},[]);
 const updateMetadata=(patch:Partial<PDFStudyMetadata>)=>onStudyMetadataChange({...safeMetadata,...patch});
 const scrollToPage=(target:number)=>{
  const clamped=Math.max(1,Math.min(numPages||1,target));setCurrentPage(clamped);
  const root=scrollContainerRef.current,el=pageRefs.current.get(clamped);
  if(root&&el){const top=root.scrollTop+el.getBoundingClientRect().top-root.getBoundingClientRect().top;if(typeof root.scrollTo==="function")root.scrollTo({top,behavior:"smooth"});else root.scrollTop=top}
 };
 const addMark=(input:NewPDFAnnotationInput)=>{
  const color=selectedSourceKey?.color??activeColor;
  const semantic=input.type==="symbol"?activeProfile.meanings[input.symbol]:undefined;
  onAddAnnotation({...input,color,sourceKeyId:activeSourceKeyId||undefined,sourceCode:selectedSourceKey?.code,profileId:input.type==="symbol"?activeProfile.id:undefined,meaning:semantic} as NewPDFAnnotationInput);
  if(input.type==="symbol"&&input.symbol==="tick"&&!bookmarkedPages.has(input.page))updateMetadata({bookmarks:[...safeMetadata.bookmarks,input.page].sort((a,b)=>a-b)});
 };
 const toggleBookmark=()=>{
  const next=bookmarkedPages.has(currentPage)?safeMetadata.bookmarks.filter(page=>page!==currentPage):[...safeMetadata.bookmarks,currentPage];
  updateMetadata({bookmarks:Array.from(new Set(next)).sort((a,b)=>a-b)});
 };
 const addSourceKey=(event:React.FormEvent)=>{
  event.preventDefault();if(!draftCode.trim()||!draftSourceName.trim())return;
  if(safeMetadata.sourceKeys.some(key=>key.code.toLocaleLowerCase()===draftCode.trim().toLocaleLowerCase())){setSourceKeyError("Use a unique code for each source.");return}
  setSourceKeyError("");
  const key={id:crypto.randomUUID(),code:draftCode.trim(),label:draftSourceName.trim(),color:draftSourceColor};
  updateMetadata({sourceKeys:[...safeMetadata.sourceKeys,key]});setActiveSourceKeyId(key.id);setActiveColor(key.color);setDraftCode("");setDraftSourceName("");
 };
 const addIndexEntry=(event:React.FormEvent)=>{
  event.preventDefault();const page=Number(draftIndexPage);
  if(!draftTopic.trim()||!Number.isInteger(page)||page<1||page>numPages)return;
  updateMetadata({indexEntries:[...safeMetadata.indexEntries,{id:crypto.randomUUID(),topic:draftTopic.trim(),page,sourceKeyId:activeSourceKeyId||undefined}]});
  setDraftTopic("");setDraftIndexPage(String(currentPage));
 };
 useEffect(()=>{
  const root=scrollContainerRef.current;if(!root)return;
  const distance=(touches:TouchList)=>{const a=touches.item(0),b=touches.item(1);return a&&b?Math.hypot(a.clientX-b.clientX,a.clientY-b.clientY):0};
  const start=(event:TouchEvent)=>{if(event.touches.length===2)pinchStateRef.current={distance:distance(event.touches)}};
  const move=(event:TouchEvent)=>{if(event.touches.length!==2||!pinchStateRef.current)return;event.preventDefault();const next=distance(event.touches),previous=pinchStateRef.current.distance;if(previous<=0||next<=0)return;pinchStateRef.current.distance=next;setZoom(current=>Math.max(.6,Math.min(2.4,+(current*next/previous).toFixed(2))))};
  const end=(event:TouchEvent)=>{if(event.touches.length<2)pinchStateRef.current=null};
  const wheel=(event:WheelEvent)=>{if(!event.ctrlKey&&!event.metaKey)return;event.preventDefault();setZoom(current=>Math.max(.6,Math.min(2.4,+(current*Math.exp(-event.deltaY*.002)).toFixed(2))))};
  root.addEventListener("touchstart",start,{passive:true});root.addEventListener("touchmove",move,{passive:false});root.addEventListener("touchend",end,{passive:true});root.addEventListener("touchcancel",end,{passive:true});root.addEventListener("wheel",wheel,{passive:false});
  return()=>{root.removeEventListener("touchstart",start);root.removeEventListener("touchmove",move);root.removeEventListener("touchend",end);root.removeEventListener("touchcancel",end);root.removeEventListener("wheel",wheel)};
 },[]);
 useEffect(()=>{
  if(typeof window==="undefined")return;
  let cancelled=false,loadingTask:any=null;
  setIsLoadingPdf(true);setLoadError(null);setPdfDoc(null);setNumPages(0);setCurrentPage(1);
  (async()=>{
   try{
    const pdfjs=await import("pdfjs-dist/legacy/build/pdf.mjs");pdfjs.GlobalWorkerOptions.workerSrc=pdfWorkerUrl;
    const base="https://cdn.jsdelivr.net/npm/pdfjs-dist@"+pdfjs.version+"/";
    loadingTask=pdfjs.getDocument({url:pdfUrl,cMapUrl:base+"cmaps/",cMapPacked:true,standardFontDataUrl:base+"standard_fonts/",useWorkerFetch:true,useSystemFonts:true});
    const doc=await loadingTask.promise;if(cancelled){if(typeof doc.destroy==="function")doc.destroy().catch(()=>{});return}
    const first=await doc.getPage(1),viewport=first.getViewport({scale:1});
    if(!cancelled){setDefaultAspectRatio(viewport.height/viewport.width);setNumPages(doc.numPages);setPdfDoc(doc);setIsLoadingPdf(false)}
   }catch(error){if(!cancelled){console.error("PDF load failed",error);setLoadError("Unable to load this PDF in the in-app reader.");setIsLoadingPdf(false)}}
  })();
  return()=>{cancelled=true;if(loadingTask&&typeof loadingTask.destroy==="function")loadingTask.destroy().catch(()=>{})};
 },[pdfUrl]);
 useEffect(()=>{
  const root=scrollContainerRef.current;if(!root||!numPages||typeof IntersectionObserver==="undefined")return;
  const ratios=new Map<number,number>();
  const observer=new IntersectionObserver(entries=>{
   for(const entry of entries){const raw=entry.target.getAttribute("data-page");if(raw)ratios.set(Number(raw),entry.intersectionRatio)}
   let page=currentPage,best=-1;for(const [number,ratio] of ratios)if(ratio>best){best=ratio;page=number}if(best>0)setCurrentPage(page);
  },{root,threshold:[.1,.25,.5,.75]});
  for(const el of pageRefs.current.values())observer.observe(el);
  return()=>observer.disconnect();
 },[numPages,pdfDoc]);
 useEffect(()=>{
  const el=scrollContainerRef.current;if(!el)return;
  const measure=()=>{if(el.clientWidth>0)setContainerWidth(el.clientWidth)};
  measure();if(typeof ResizeObserver==="undefined")return;
  const observer=new ResizeObserver(measure);observer.observe(el);return()=>observer.disconnect();
 },[]);
 const exportPdf=async()=>{
  setExportError(null);setIsExporting(true);
  try{await exportAnnotatedPdf(pdfUrl,pdfFilename,annotations)}catch(error){console.error(error);setExportError("The annotated PDF could not be exported. Try again.");}finally{setIsExporting(false)}
 };
 const revisionPages=()=>{
  const pages=new Set<number>();
  if(revisionLayer==="marked")annotations.forEach(a=>pages.add(a.page));
  if(revisionLayer==="symbols")annotations.filter(a=>a.type==="symbol"||a.type==="bracket").forEach(a=>pages.add(a.page));
  if(revisionLayer==="ticks")annotations.filter(a=>a.type==="symbol"&&a.symbol==="tick").forEach(a=>pages.add(a.page));
  if(revisionLayer==="memorise")annotations.filter(a=>a.meaning?.action==="memorise").forEach(a=>pages.add(a.page));
  if(revisionLayer==="folded")safeMetadata.bookmarks.forEach(page=>pages.add(page));
  return Array.from(pages).sort((a,b)=>a-b);
 };
 const pagesForLayer=revisionPages();
 const labelFor=(item:PDFAnnotation)=>{
  const key=safeMetadata.sourceKeys.find(source=>source.id===item.sourceKeyId);
  if(item.type==="text")return item.text;
  if(item.type==="pin")return "Notebook pin #"+(item.number??"?");
  if(item.type==="symbol")return item.symbol==="star"?"★".repeat(item.stars||1):item.symbol==="tick"?"✓":item.symbol==="square"?"□":"➜";
  if(item.type==="bracket")return "Bracketed passage";
  return item.type==="highlight"?"Highlighted passage":"Underlined passage";
 };

 return <div className="flex flex-col gap-2 h-full min-h-0">
  <div className="bg-[#14100E] border border-[#362822] px-2.5 py-1.5 flex items-center justify-between gap-2 flex-wrap flex-shrink-0">
   <div className="flex items-center gap-1 flex-wrap" role="toolbar" aria-label="Book marking tools">
    {TOOL_BUTTONS.map(tool=><button key={tool.id} type="button" onClick={()=>setActiveTool(tool.id)} title={tool.label+" · "+(tool.id==="select"?"Ctrl+S":tool.id==="text"?"Ctrl+T":tool.id==="highlight"?"Ctrl+H":tool.id==="underline"?"Ctrl+U":tool.id==="bracket"?"Ctrl+B":tool.id==="tick"?"Ctrl+1":tool.id==="square"?"Ctrl+2":tool.id==="arrow"?"Ctrl+3":tool.id==="star"?"Ctrl+4":"Ctrl+5")} aria-label={tool.label} className={"inline-flex items-center gap-1 px-2 py-1 text-[10px] uppercase border transition-colors "+(activeTool===tool.id?"bg-[#710912] border-[#C28D39] text-[#EFE5D2]":"bg-[#0D0D0D] border-[#362822] text-[#EFE5D2]/75 hover:border-[#C28D39]/60")}>{tool.Icon?<tool.Icon size={11}/>:<strong className="text-sm leading-none">{tool.glyph}</strong>}<span className="hidden 2xl:inline">{tool.id==="select"?"Select":tool.id==="highlight"?"Highlight":tool.id==="underline"?"Underline":tool.id==="bracket"?"Bracket":tool.id==="text"?"Text":tool.id==="star"?"Stars":tool.id==="pin"?"Pin":tool.id}</span></button>)}
    {activeTool==="star"&&<select aria-label="Star priority" value={activeStars} onChange={event=>setActiveStars(Number(event.target.value) as 1|2|3)} className="bg-[#0D0D0D] border border-[#362822] text-[#EFE5D2] text-[10px] px-1 py-1"><option value={1}>★</option><option value={2}>★★</option><option value={3}>★★★</option></select>}
   </div>
   <div className="flex items-center gap-1" aria-label="Mark colour">
    {COLORS.map(color=><button key={color.id} type="button" onClick={()=>{setActiveColor(color.id);setActiveSourceKeyId("")}} title={color.label} aria-label={color.label} className={"w-3.5 h-3.5 border "+(activeColor===color.id&&!selectedSourceKey?"border-white scale-110":"border-[#362822]")} style={{backgroundColor:color.id}}/>)}
   </div>
   <div className="flex items-center gap-1 flex-wrap">
    <button type="button" onClick={toggleBookmark} title={bookmarkedPages.has(currentPage)?"Remove page bookmark":"Fold/bookmark this page"} className={"p-1 border "+(bookmarkedPages.has(currentPage)?"bg-[#362822] border-[#C28D39] text-[#C28D39]":"bg-[#0D0D0D] border-[#362822] text-[#EFE5D2]/75")}><Bookmark size={12}/></button>
    <button type="button" onClick={()=>setShowStudyIndex(value=>!value)} title="Book index and source key" className={"inline-flex items-center gap-1 px-1.5 py-1 text-[10px] border "+(showStudyIndex?"bg-[#362822] border-[#C28D39] text-[#C28D39]":"bg-[#0D0D0D] border-[#362822] text-[#EFE5D2]/75")}><BookOpen size={11}/> Index & key</button>
    <button type="button" onClick={()=>setShowMarkingGuide(value=>!value)} title="Explain the on-book marking method" className={"px-1.5 py-1 text-[10px] border "+(showMarkingGuide?"bg-[#362822] border-[#C28D39] text-[#C28D39]":"bg-[#0D0D0D] border-[#362822] text-[#EFE5D2]/75")}>Guide</button>
    <button type="button" onClick={()=>setShowRevision(value=>!value)} title="Layered revision" className={"inline-flex items-center gap-1 px-1.5 py-1 text-[10px] border "+(showRevision?"bg-[#362822] border-[#C28D39] text-[#C28D39]":"bg-[#0D0D0D] border-[#362822] text-[#EFE5D2]/75")}><PanelTop size={11}/> Revise</button>
    <div className="flex items-center border border-[#362822] bg-[#0D0D0D]"><button type="button" onClick={()=>scrollToPage(currentPage-1)} disabled={currentPage<=1} className="p-1 text-[#EFE5D2]/70 disabled:opacity-35" aria-label="Previous page"><ChevronLeft size={11}/></button><span className="px-1.5 text-[10px] text-[#EFE5D2]/85 tabular-nums">p. <span className="text-[#C28D39]">{currentPage}</span> / {numPages||"—"}</span><button type="button" onClick={()=>scrollToPage(currentPage+1)} disabled={numPages>0&&currentPage>=numPages} className="p-1 text-[#EFE5D2]/70 disabled:opacity-35" aria-label="Next page"><ChevronRight size={11}/></button></div>
    <div className="flex items-center border border-[#362822] bg-[#0D0D0D]"><button type="button" onClick={()=>setZoom(z=>Math.max(.6,+(z-.15).toFixed(2)))} className="p-1 text-[#EFE5D2]/70" aria-label="Zoom out"><ZoomOut size={11}/></button><span className="px-1 text-[10px] text-[#EFE5D2]/70">{Math.round(zoom*100)}%</span><button type="button" onClick={()=>setZoom(z=>Math.min(2.4,+(z+.15).toFixed(2)))} className="p-1 text-[#EFE5D2]/70" aria-label="Zoom in"><ZoomIn size={11}/></button></div>
    <button type="button" onClick={onUndoAnnotation} disabled={!annotations.length} title="Undo last mark" className="p-1 bg-[#0D0D0D] border border-[#362822] text-[#EFE5D2]/75 disabled:opacity-35"><Undo2 size={11}/></button>
    <button type="button" onClick={()=>{if(window.confirm("Delete every mark, text object and revision symbol on this PDF?"))onClearAnnotations()}} disabled={!annotations.length} title="Clear every annotation on this book" className="p-1 bg-[#0D0D0D] border border-[#362822] text-[#EFE5D2]/75 disabled:opacity-35"><Trash2 size={11}/></button>
    <button type="button" onClick={()=>setShowMarksList(value=>!value)} title="All annotations" className={"inline-flex items-center gap-1 px-1.5 py-1 text-[10px] border "+(showMarksList?"bg-[#362822] border-[#C28D39] text-[#C28D39]":"bg-[#0D0D0D] border-[#362822] text-[#EFE5D2]/75")}><List size={11}/>{annotations.length}</button>
    <button type="button" onClick={exportPdf} disabled={isExporting||isLoadingPdf} title="Export annotated PDF" className="inline-flex items-center gap-1 px-2 py-1 bg-[#710912] border border-[#C28D39]/45 text-[#EFE5D2] text-[10px] disabled:opacity-45"><Download size={11}/>{isExporting?"…":"PDF"}</button>
   </div>
  </div>
  {selectedSourceKey&&<div className="px-2 py-1 border border-[#362822] bg-[#1b1713] text-[10px] text-[#d7c6ad]">Attributing new marks to <strong style={{color:selectedSourceKey.color}}>{selectedSourceKey.code}</strong> · {selectedSourceKey.label}. Change this in the Index & key panel.</div>}
  {exportError&&<p className="text-[11px] text-[#C28D39] px-1">{exportError}</p>}
  {showStudyIndex&&<section className="bg-[#14100E] border border-[#362822] p-3 grid grid-cols-1 xl:grid-cols-2 gap-4 flex-shrink-0 max-h-64 overflow-y-auto">
   <div className="space-y-2">
    <div className="flex items-center gap-2 text-[10px] uppercase tracking-widest text-[#C28D39]"><BookOpen size={12}/> Source key · explanations & scholars</div><div className="flex flex-wrap items-center gap-2 text-[10px] text-[#d7c6ad]"><label htmlFor="marking-profile">Marking legend</label><select id="marking-profile" value={activeProfile.id} onChange={e=>updateMetadata({activeMarkingProfileId:e.target.value})} className="bg-[#0D0D0D] border border-[#362822] px-2 py-1 text-[#EFE5D2]">{safeMetadata.markingProfiles?.map(profile=><option key={profile.id} value={profile.id}>{profile.name}</option>)}</select><span className="text-[#9d8b78]">{activeProfile.description}</span></div>
    <div className="flex flex-wrap gap-1.5">{safeMetadata.sourceKeys.map(key=><div key={key.id} className="flex items-center gap-1.5 px-2 py-1 bg-[#0D0D0D] border border-[#362822] text-[10px]"><button type="button" onClick={()=>{setActiveSourceKeyId(activeSourceKeyId===key.id?"":key.id);setActiveColor(key.color)}} title="Attribute new marks to this source"><strong style={{color:key.color}}>{key.code}</strong> · {key.label}</button><button type="button" onClick={()=>updateMetadata({sourceKeys:safeMetadata.sourceKeys.filter(item=>item.id!==key.id)})} title="Remove source key" className="text-[#9d8b78] hover:text-red-300"><X size={10}/></button></div>)}{!safeMetadata.sourceKeys.length&&<span className="text-[10px] text-[#9d8b78]">No key yet. Add one for each explanation or teacher.</span>}</div>
    <form onSubmit={addSourceKey} className="grid grid-cols-[62px_1fr_30px_auto] gap-1.5"><input value={draftCode} onChange={e=>setDraftCode(e.target.value)} placeholder="Code" maxLength={8} className="min-w-0 bg-[#0D0D0D] border border-[#362822] px-2 py-1 text-[10px] text-[#EFE5D2]"/><input value={draftSourceName} onChange={e=>setDraftSourceName(e.target.value)} placeholder="Scholar / teacher / lecture" className="min-w-0 bg-[#0D0D0D] border border-[#362822] px-2 py-1 text-[10px] text-[#EFE5D2]"/><input type="color" value={draftSourceColor} onChange={e=>setDraftSourceColor(e.target.value)} aria-label="Source colour" className="w-8 h-7 bg-transparent border-0"/><button type="submit" className="inline-flex items-center gap-1 px-2 bg-[#710912] text-[#EFE5D2] text-[10px]"><Plus size={11}/> Add</button></form>{sourceKeyError&&<p className="text-[10px] text-red-300">{sourceKeyError}</p>}
    <div className="flex items-center gap-2 text-[10px] text-[#9d8b78]"><span>Active attribution:</span><select value={activeSourceKeyId} onChange={e=>{const key=safeMetadata.sourceKeys.find(item=>item.id===e.target.value);setActiveSourceKeyId(e.target.value);if(key)setActiveColor(key.color)}} className="min-w-0 bg-[#0D0D0D] border border-[#362822] px-2 py-1 text-[#EFE5D2]"><option value="">None · my own note</option>{safeMetadata.sourceKeys.map(key=><option key={key.id} value={key.id}>{key.code} · {key.label}</option>)}</select></div>
   </div>
   <div className="space-y-2">
    <div className="flex items-center gap-2 text-[10px] uppercase tracking-widest text-[#C28D39]"><List size={12}/> Book index · front / back pages</div>
    <form onSubmit={addIndexEntry} className="grid grid-cols-[1fr_58px_auto] gap-1.5"><input value={draftTopic} onChange={e=>setDraftTopic(e.target.value)} placeholder="Subject, issue, benefit…" className="min-w-0 bg-[#0D0D0D] border border-[#362822] px-2 py-1 text-[10px] text-[#EFE5D2]"/><input type="number" min="1" max={numPages||undefined} value={draftIndexPage} onChange={e=>setDraftIndexPage(e.target.value)} aria-label="Index page number" className="min-w-0 bg-[#0D0D0D] border border-[#362822] px-2 py-1 text-[10px] text-[#EFE5D2]"/><button type="submit" className="inline-flex items-center gap-1 px-2 bg-[#710912] text-[#EFE5D2] text-[10px]"><Plus size={11}/> Add</button></form>
    <div className="max-h-28 overflow-y-auto space-y-1">{safeMetadata.indexEntries.slice().sort((a,b)=>a.page-b.page).map(entry=><div key={entry.id} className="flex items-center gap-2 text-[10px]"><button type="button" onClick={()=>scrollToPage(entry.page)} className="text-[#C28D39] underline tabular-nums">p. {entry.page}</button><span className="flex-1 text-[#d7c6ad]">{entry.topic}</span><small className="text-[#9d8b78]">{safeMetadata.sourceKeys.find(k=>k.id===entry.sourceKeyId)?.code??""}</small><button type="button" onClick={()=>updateMetadata({indexEntries:safeMetadata.indexEntries.filter(item=>item.id!==entry.id)})} className="text-[#9d8b78] hover:text-red-300" aria-label="Delete index entry"><X size={10}/></button></div>)}{!safeMetadata.indexEntries.length&&<span className="text-[10px] text-[#9d8b78]">Add page references as you discover subjects worth finding again.</span>}</div>
   </div>
  </section>}
  {showMarkingGuide&&<section className="bg-[#14100E] border border-[#362822] p-3 grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-2 flex-shrink-0"><div className="text-[10px] text-[#d7c6ad]"><strong className="text-[#C28D39]">✓ Tick · profile-defined</strong><p>Normally highest-priority must-read; its meaning is captured from the active legend when placed.</p></div><div className="text-[10px] text-[#d7c6ad]"><strong className="text-[#C28D39]">□ Square · profile-defined</strong><p>In the first legend it means very important; in the memorisation legend it marks exact wording to memorise. The chosen meaning is stored with each mark.</p></div><div className="text-[10px] text-[#d7c6ad]"><strong className="text-[#C28D39]">➜ Arrow · whole passage</strong><p>Read and revise the complete paragraph or passage.</p></div><div className="text-[10px] text-[#d7c6ad]"><strong className="text-[#C28D39]">★ Stars · graded importance</strong><p>One, two, or three stars distinguish increasing importance.</p></div><div className="text-[10px] text-[#d7c6ad]"><strong className="text-[#C28D39]">Underline / brackets</strong><p>Mark only the words or passage between the marks.</p></div><div className="text-[10px] text-[#d7c6ad]"><strong className="text-[#C28D39]">Highlight</strong><p>Use a translucent area to emphasise a passage or section.</p></div><div className="text-[10px] text-[#d7c6ad]"><strong className="text-[#C28D39]">Text object</strong><p>Add a transparent, movable margin note, quotation, translation, or numbered research reference.</p></div><div className="text-[10px] text-[#d7c6ad]"><strong className="text-[#C28D39]">Source key</strong><p>Select a teacher or explanation before annotating. Every mark records its colour and source code.</p></div></section>}
  {showRevision&&<section className="bg-[#14100E] border border-[#362822] p-3 flex flex-col gap-2 flex-shrink-0">
   <div className="flex items-center justify-between"><strong className="text-[10px] uppercase tracking-widest text-[#C28D39]">Revision navigator · from fastest to fullest</strong><span className="text-[9px] text-[#9d8b78]">{pagesForLayer.length} pages</span></div>
   <div className="flex flex-wrap gap-1">{([{id:"marked",label:"Complete · underlines + all marks"},{id:"symbols",label:"Symbols only"},{id:"ticks",label:"Ticks · summary of summary"},{id:"memorise",label:"Memorise · exact wording"},{id:"folded",label:"Folded pages · bookmarks"}] as const).map(layer=><button key={layer.id} type="button" onClick={()=>setRevisionLayer(layer.id)} className={"px-2 py-1 text-[10px] border "+(revisionLayer===layer.id?"bg-[#710912] border-[#C28D39] text-[#EFE5D2]":"bg-[#0D0D0D] border-[#362822] text-[#b9a990]")}>{layer.label}</button>)}</div>
   <div className="flex flex-wrap gap-1.5">{pagesForLayer.map(page=><button key={page} type="button" onClick={()=>scrollToPage(page)} className="min-w-9 px-2 py-1 bg-[#211914] border border-[#72532d] text-[#e7d3b2] text-[10px]">p. {page}</button>)}{!pagesForLayer.length&&<span className="text-[10px] text-[#9d8b78]">No pages in this layer yet. Add marks or bookmark a page while studying.</span>}</div>
  </section>}
  {showMarksList&&<section className="bg-[#14100E] border border-[#362822] p-2 max-h-48 overflow-y-auto flex-shrink-0 space-y-1.5"><div className="flex justify-between border-b border-[#362822] pb-1"><span className="text-[10px] uppercase tracking-widest text-[#C28D39]">Book annotations · {annotations.length}</span><button type="button" onClick={()=>setShowMarksList(false)}><X size={12}/></button></div>{annotations.length===0?<p className="text-[11px] text-[#9d8b78] text-center">No annotations yet.</p>:annotations.map(item=><div key={item.id} className="flex items-center gap-2 bg-[#0D0D0D] border border-[#362822] px-2 py-1.5 text-[10px]"><button type="button" onClick={()=>scrollToPage(item.page)} className="px-1.5 py-0.5 bg-[#362822] text-[#EFE5D2] tabular-nums">p. {item.page}</button><span style={{color:item.color}}>{item.type==="symbol"?(item.symbol==="star"?"★".repeat(item.stars||1):item.symbol==="tick"?"✓":item.symbol==="square"?"□":"➜"):item.type==="pin"?"●":item.type}</span><span className="min-w-0 flex-1 truncate text-[#d7c6ad]">{labelFor(item)}</span>{item.type==="pin"&&item.noteId&&<button type="button" onClick={()=>onOpenPin(item.noteId!)} className="text-[#C28D39] hover:text-[#EFE5D2]" title={"Open notebook pin #"+(item.number??"")}><NotebookPen size={13}/></button>}<span className="text-[#C28D39]">{safeMetadata.sourceKeys.find(key=>key.id===item.sourceKeyId)?.code??""}</span>{activeNoteId&&onLinkAnnotation&&<button type="button" onClick={()=>onLinkAnnotation(item.id,item.noteId===activeNoteId?null:activeNoteId)} className={item.noteId===activeNoteId?"text-[#C28D39]":"text-[#9d8b78]"} title="Link mark to active note"><Link2 size={11}/></button>}<button type="button" onClick={()=>onDeleteAnnotation(item.id)} className="text-[#9d8b78] hover:text-red-300" title="Delete annotation"><Trash2 size={11}/></button></div>)}</section>}
  <div ref={scrollContainerRef} className="flex-1 bg-[#1b1613] border border-[#362822] overflow-y-auto overflow-x-auto editorial-scroll p-3 space-y-4" style={{...(minFrameHeight?{minHeight:minFrameHeight}:{}),touchAction:"pan-x pan-y"}}>
   {isLoadingPdf&&<div className="h-full min-h-[240px] flex items-center justify-center text-sm text-[#EFE5D2]/70">Rendering PDF pages…</div>}
   {loadError&&<div className="h-full min-h-[240px] flex flex-col items-center justify-center text-center p-4 gap-2"><p className="text-xs text-[#C28D39]">{loadError}</p><a href={pdfUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-xs text-[#EFE5D2] underline">Open PDF directly <ExternalLink size={11}/></a></div>}
   {pdfDoc&&Array.from({length:numPages},(_,index)=>index+1).map(page=><PDFPageCanvas key={pdfFilename+"-"+page} pdfDoc={pdfDoc} pageNumber={page} containerWidth={containerWidth} zoom={zoom} defaultAspectRatio={defaultAspectRatio} activeTool={activeTool} activeColor={selectedSourceKey?.color??activeColor} activeStars={activeStars} annotations={annotations.filter(a=>a.page===page)} currentLessonNumber={0} currentLessonTitle="" liveSeconds={0} playerReady={false} bookmarked={bookmarkedPages.has(page)} onAddAnnotation={addMark} onUpdateText={onUpdateAnnotation} onUpdateAnnotation={onUpdateAnnotation} onDeleteAnnotation={onDeleteAnnotation} onOpenPin={onOpenPin} onJumpToLectureTimestamp={()=>{}} registerPageElement={registerPageElement}/>)}
  </div>
  <div className="flex items-center justify-between bg-[#14100E] border border-[#362822] px-3 py-2 gap-2 flex-shrink-0"><span className="text-xs text-[#EFE5D2]/70 truncate">PDF · {pdfFilename} · {annotations.length} annotations · {safeMetadata.bookmarks.length} folded pages</span><a href={pdfUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 text-xs text-[#C28D39] hover:text-[#EFE5D2] flex-shrink-0">Open PDF <ExternalLink size={12}/></a></div>
 </div>;
}
