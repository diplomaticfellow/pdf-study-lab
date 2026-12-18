import React, { useEffect, useMemo, useState } from "react";
import { BookOpen, FileText, Upload, Search, Network, NotebookPen, Plus, Link2, PanelLeftClose, PanelRightClose, Download, X, BookMarked, Library, ArrowLeftRight } from "lucide-react";
import { PDFAnnotationPanel } from "./components/PDFAnnotationPanel";
import type { PDFAnnotation, NewPDFAnnotationInput } from "./components/pdfTypes";
import pdfManifest from "./pdf-manifest.json";
import { RichNoteEditor } from "./components/RichNoteEditor";
import { ImageOcrImport } from "./components/ImageOcrImport";
import { loadWorkspace, saveWorkspace } from "./utils/workspaceStorage";

type PDFEntry={id:string;path:string;name:string;kind:"pdf"};
type Passage={id:string;text:string};
type PassageAnchor={passageId:string;start:number;end:number;quote:string};
type TextBook={id:string;title:string;author:string;language:"ar"|"en";source:string;passages:Passage[];kind:"text"};
type StudyNote={id:string;title:string;content:string;createdAt:number;updatedAt:number;linkedPassages:string[];passageAnchors?:PassageAnchor[];links:string[];tags:string[]};
type AppData={books:TextBook[];notes:StudyNote[]};
const initialFiles=(pdfManifest as {path:string;name:string}[]).map(x=>({...x,id:x.path,kind:"pdf" as const}));
const DATA_KEY="pdf-study-lab:workspace:v1";
const annotationKey=(path:string)=>`pdf-study-lab:annotations:${path}`;
const uid=()=>crypto.randomUUID();

function normalizeArabic(s:string){return s.normalize("NFKC").replace(/[\u064B-\u065F\u0670]/g,"").replace(/[أإآٱ]/g,"ا").replace(/ى/g,"ي")}
function App(){
 const [files,setFiles]=useState<PDFEntry[]>(initialFiles);
 const [data,setData]=useState<AppData>({books:[],notes:[]});
 const [storageReady,setStorageReady]=useState(false);
 const [selectedSource,setSelectedSource]=useState<string>(initialFiles[0]?.id??"");
 const [selectedNote,setSelectedNote]=useState<string>("");
 const [selectedAnchor,setSelectedAnchor]=useState<PassageAnchor|null>(null);
 const [mode,setMode]=useState<"library"|"study"|"graph"|"search">("study");
 const [search,setSearch]=useState("");
 const [draftTitle,setDraftTitle]=useState("");
 const [draftText,setDraftText]=useState("");
 const [showImporter,setShowImporter]=useState(false);
 const [importTitle,setImportTitle]=useState("");
 const [importAuthor,setImportAuthor]=useState("");
 const [importText,setImportText]=useState("");
 const [split,setSplit]=useState(true);
 const [localUrls,setLocalUrls]=useState<Record<string,string>>({});
 const [annotationsByFile,setAnnotationsByFile]=useState<Record<string,PDFAnnotation[]>>({});
 const [uploadMessage,setUploadMessage]=useState("");
 useEffect(()=>{let cancelled=false;loadWorkspace<AppData>().then(value=>{if(!cancelled){setData(value);setStorageReady(true)}});return()=>{cancelled=true}},[]);
 useEffect(()=>{if(storageReady)void saveWorkspace(data)},[data,storageReady]);
 const allBooks=data.books;
 const selectedBook=allBooks.find(b=>b.id===selectedSource);
 const selectedFile=files.find(f=>f.id===selectedSource);
 const activeNote=data.notes.find(n=>n.id===selectedNote);
 const passages=selectedBook?.passages??[];
 const visibleNotes=useMemo(()=>data.notes.filter(n=>!search||normalizeArabic(n.title+" "+n.content+" "+n.tags.join(" ")).includes(normalizeArabic(search))),[data.notes,search]);
 const saveNote=(note:StudyNote)=>setData(d=>({...d,notes:d.notes.some(n=>n.id===note.id)?d.notes.map(n=>n.id===note.id?note:n):[note,...d.notes]}));
 const createNote=()=>{const n:StudyNote={id:uid(),title:"Untitled note",content:"",createdAt:Date.now(),updatedAt:Date.now(),linkedPassages:[],links:[],tags:[]};saveNote(n);setSelectedNote(n.id);setMode("study")};
 const updateActive=(patch:Partial<StudyNote>)=>{if(!activeNote)return;saveNote({...activeNote,...patch,updatedAt:Date.now()})};
 const linkPassage=(p:Passage)=>{if(!activeNote)return;updateActive({linkedPassages:Array.from(new Set([...activeNote.linkedPassages,p.id]))})};
 const capturePassageSelection=(event:React.MouseEvent<HTMLParagraphElement>,p:Passage)=>{const selection=window.getSelection();if(!selection||selection.isCollapsed||!selection.toString().trim())return;const range=selection.getRangeAt(0);if(!event.currentTarget.contains(range.commonAncestorContainer))return;const before=range.cloneRange();before.selectNodeContents(event.currentTarget);before.setEnd(range.startContainer,range.startOffset);const start=before.toString().length;const quote=selection.toString();setSelectedAnchor({passageId:p.id,start,end:start+quote.length,quote})};
 const linkSelectedQuote=()=>{if(!activeNote||!selectedAnchor)return;updateActive({linkedPassages:Array.from(new Set([...activeNote.linkedPassages,selectedAnchor.passageId])),passageAnchors:[...(activeNote.passageAnchors??[]).filter(a=>a.passageId!==selectedAnchor.passageId||a.start!==selectedAnchor.start),selectedAnchor]});setSelectedAnchor(null);window.getSelection()?.removeAllRanges()};
 const loadTextFile=async(file:File)=>{const raw=await file.text();if(file.name.toLowerCase().endsWith(".json")){try{const parsed=JSON.parse(raw) as {title?:string;author?:string;language?:string;passages?:Array<string|{text?:string}>;content?:string};setImportTitle(parsed.title??file.name.replace(/\.[^.]+$/,""));setImportAuthor(parsed.author??"");const text=Array.isArray(parsed.passages)?parsed.passages.map(p=>typeof p==="string"?p:p.text??"").filter(Boolean).join("\n\n"):parsed.content??raw;setImportText(text);return}catch{}}setImportTitle(current=>current||file.name.replace(/\.[^.]+$/,""));setImportText(raw)};
 const importBook=()=>{if(!importTitle.trim()||!importText.trim())return;const book:TextBook={id:uid(),title:importTitle.trim(),author:importAuthor.trim(),language:/[\u0600-\u06FF]/.test(importText)?"ar":"en",source:"user-import",kind:"text",passages:importText.split(/\n+/).map(x=>x.trim()).filter(Boolean).map(text=>({id:uid(),text}))};setData(d=>({...d,books:[book,...d.books]}));setSelectedSource(book.id);setImportTitle("");setImportAuthor("");setImportText("");setShowImporter(false);setMode("study")};
 const upload=(event:React.ChangeEvent<HTMLInputElement>)=>{const picked=Array.from(event.target.files??[]).filter(f=>f.type==="application/pdf"||f.name.toLowerCase().endsWith(".pdf"));if(!picked.length)return;const additions=picked.map(file=>({id:"local:"+uid(),path:"local:"+uid(),name:file.name,kind:"pdf" as const,url:URL.createObjectURL(file)}));setFiles(c=>[...c,...additions.map(({url,...f})=>f)]);setLocalUrls(c=>({...c,...Object.fromEntries(additions.map(f=>[f.id,f.url]))}));setSelectedSource(additions[0]!.id);setUploadMessage("Local PDF uploads are temporary. Add permanent PDFs under public/pdfs.");};
 const annotations=annotationsByFile[selectedSource]??[];
 const readAnnotations=(path:string)=>{try{return JSON.parse(localStorage.getItem(annotationKey(path))||"[]") as PDFAnnotation[]}catch{return []}};
 useEffect(()=>{if(selectedFile&&!Object.prototype.hasOwnProperty.call(annotationsByFile,selectedSource))setAnnotationsByFile(c=>({...c,[selectedSource]:readAnnotations(selectedFile.path)}))},[selectedSource,selectedFile,annotationsByFile]);
 const saveAnnotations=(next:PDFAnnotation[])=>{setAnnotationsByFile(c=>({...c,[selectedSource]:next}));localStorage.setItem(annotationKey(selectedFile?.path??selectedSource),JSON.stringify(next))};
 const addAnnotation=(input:NewPDFAnnotationInput)=>{const now=Date.now();saveAnnotations([...annotations,{...input,id:uid(),createdAt:now,updatedAt:now} as PDFAnnotation])};
 const updateAnnotation=(id:string,patch:{text?:string;x?:number;y?:number;w?:number;h?:number;fontSize?:number})=>saveAnnotations(annotations.map(a=>a.id===id?{...a,...patch,updatedAt:Date.now()} as PDFAnnotation:a));
 const deleteAnnotation=(id:string)=>saveAnnotations(annotations.filter(a=>a.id!==id));
 const noteLinks=(note:StudyNote)=>{const wiki=Array.from(note.content.matchAll(/\[\[([^\]]+)\]\]/g)).map(m=>m[1]!.trim());return data.notes.filter(n=>n.id!==note.id&&(note.links.includes(n.id)||wiki.some(w=>w.toLowerCase()===n.title.toLowerCase())))};
 const backlinks=(note:StudyNote)=>data.notes.filter(n=>n.id!==note.id&&noteLinks(n).some(target=>target.id===note.id));
 const stableNoteNumber=(note:StudyNote)=>[...data.notes].sort((a,b)=>a.createdAt-b.createdAt||a.id.localeCompare(b.id)).findIndex(n=>n.id===note.id)+1;
 const graphNodes=data.notes.filter(n=>!search||normalizeArabic(n.title+" "+n.content+" "+n.tags.join(" ")).includes(normalizeArabic(search)));
 const graphEdges=graphNodes.flatMap(n=>noteLinks(n).filter(target=>n.id<target.id).map(target=>({a:n.id,b:target.id})));
 const exportNotes=()=>{const blob=new Blob([JSON.stringify(data,null,2)],{type:"application/json"});const url=URL.createObjectURL(blob);const a=document.createElement("a");a.href=url;a.download="study-lab-backup.json";a.click();URL.revokeObjectURL(url)};
 return <main className="app-shell knowledge-shell">
  <header className="topbar">
   <div className="brand"><BookOpen size={22}/><div><strong>Study Lab</strong><small>Personal knowledge workspace</small></div></div>
   <nav className="main-nav">{(["library","study","graph","search"] as const).map(m=><button key={m} className={mode===m?"nav-active":""} onClick={()=>setMode(m)}>{m==="library"?<Library size={14}/>:m==="study"?<NotebookPen size={14}/>:m==="graph"?<Network size={14}/>:<Search size={14}/>}<span>{m}</span></button>)}</nav>
   <div className="top-actions"><button title="Export workspace backup" onClick={exportNotes}><Download size={15}/></button><button className="upload-button" onClick={()=>setShowImporter(true)}><Plus size={15}/> Import text</button><label className="upload-button"><Upload size={15}/> Add PDF<input type="file" accept="application/pdf,.pdf" multiple onChange={upload} hidden/></label></div>
  </header>
  {mode==="library"&&<section className="library-page">
   <div className="page-heading"><div><p className="eyebrow">YOUR COLLECTION</p><h1>Library</h1><p>Books, PDFs and source material in one place.</p></div><button className="primary-action" onClick={()=>setShowImporter(true)}><Plus size={15}/> Add a text</button></div>
   <div className="library-grid">{allBooks.map(b=><button className="library-card" key={b.id} onClick={()=>{setSelectedSource(b.id);setMode("study")}}><BookOpen/><strong>{b.title}</strong><span>{b.author||"Unknown author"} · {b.passages.length} passages</span><small>{b.language.toUpperCase()} · Imported text</small></button>)}{files.map(f=><button className="library-card" key={f.id} onClick={()=>{setSelectedSource(f.id);setMode("study")}}><FileText/><strong>{f.name}</strong><span>{f.path}</span><small>PDF source</small></button>)}</div>
   {!allBooks.length&&!files.length&&<p className="empty">Your library is empty. Import text or add PDFs to get started.</p>}
  </section>}
  {mode==="study"&&<section className="study-workspace">
   <aside className="study-sidebar"><div className="sidebar-heading"><span>VAULT</span><button onClick={createNote} title="New note"><Plus size={15}/></button></div><input className="library-search" placeholder="Filter notes…" value={search} onChange={e=>setSearch(e.target.value)}/><div className="sidebar-section">NOTES · {visibleNotes.length}</div>{visibleNotes.map(n=><button key={n.id} className={selectedNote===n.id?"note-row selected":"note-row"} onClick={()=>setSelectedNote(n.id)}><NotebookPen size={14}/><span>{n.title}</span></button>)}<div className="sidebar-section">SOURCES · {allBooks.length+files.length}</div>{allBooks.map(b=><button key={b.id} className={selectedSource===b.id?"note-row selected":"note-row"} onClick={()=>setSelectedSource(b.id)}><BookOpen size={14}/><span>{b.title}</span></button>)}{files.map(f=><button key={f.id} className={selectedSource===f.id?"note-row selected":"note-row"} onClick={()=>setSelectedSource(f.id)}><FileText size={14}/><span>{f.name}</span></button>)}</aside>
   <section className="study-main">
    <div className="study-toolbar"><div><span className="eyebrow">STUDY DESK</span><strong>{selectedBook?.title??selectedFile?.name??"Choose a source"}</strong></div><div className="toolbar-actions"><button onClick={()=>setSplit(v=>!v)} title="Toggle split view"><ArrowLeftRight size={15}/>{split?"Split view":"Single view"}</button><button onClick={createNote}><Plus size={15}/> New note</button></div></div>
    <div className={split?"split-panes":"split-panes single-pane"}>
     <section className="source-pane"><div className="pane-heading"><span>ORIGINAL SOURCE</span><BookOpen size={14}/></div>
      {selectedBook?<div className="matn-scroll" dir="auto"><h2 className={selectedBook.language==="ar"?"arabic-text":""}>{selectedBook.title}</h2>{selectedBook.author&&<p className="source-author">{selectedBook.author}</p>}{passages.map((p,i)=>{const refs=data.notes.filter(n=>n.linkedPassages.includes(p.id));return <article className="passage" key={p.id}><div className="passage-actions"><span>{i+1}</span>{refs.map(n=><button key={n.id} className="passage-ref" onClick={()=>setSelectedNote(n.id)} title={n.title}>{stableNoteNumber(n)}</button>)}{activeNote&&<button onClick={()=>selectedAnchor?.passageId===p.id?linkSelectedQuote():linkPassage(p)} title={selectedAnchor?.passageId===p.id?"Link selected quotation":"Link whole passage to active note"}><Link2 size={13}/></button>}</div><p dir="auto" onMouseUp={event=>capturePassageSelection(event,p)} className={selectedBook.language==="ar"?"arabic-text":""}>{p.text}</p></article>})}</div>:selectedFile?<div className="pdf-pane"><PDFAnnotationPanel key={selectedFile.id} pdfUrl={selectedFile.id.startsWith("local:")?localUrls[selectedFile.id]??"":"/pdfs/"+selectedFile.path.split("/").map(encodeURIComponent).join("/")} pdfFilename={selectedFile.name} annotations={annotations} onAddAnnotation={addAnnotation} onUpdateAnnotation={updateAnnotation} onDeleteAnnotation={deleteAnnotation} onUndoAnnotation={()=>saveAnnotations(annotations.slice(0,-1))} onClearAnnotations={()=>saveAnnotations([])}/></div>:<div className="empty-view"><BookOpen size={36}/><p>Select a source from the sidebar or import text.</p></div>}
     </section>
     {split&&<section className="notebook-pane"><div className="pane-heading"><span>PERSONAL NOTEBOOK</span><NotebookPen size={14}/></div>{activeNote?<div className="note-editor"><input className="note-title-input" value={activeNote.title} onChange={e=>updateActive({title:e.target.value})} placeholder="Note title"/><div className="note-meta">Autosaved locally · {activeNote.linkedPassages.length} linked passages · Reference #{stableNoteNumber(activeNote)} · Use [[Note title]] to link notes</div><label className="tag-editor-label">TAGS<input className="tag-editor-input" value={activeNote.tags.join(", ")} onChange={e=>updateActive({tags:Array.from(new Set(e.target.value.split(",").map(t=>t.trim()).filter(Boolean)))})} placeholder="aqidah, usul, questions"/></label><RichNoteEditor content={activeNote.content} onChange={html=>updateActive({content:html})}/><div className="linked-section"><strong>LINKED PASSAGES</strong>{activeNote.linkedPassages.map(id=>{const p=allBooks.flatMap(b=>b.passages).find(x=>x.id===id);return p?<div className="linked-passage" key={id}>{(activeNote.passageAnchors??[]).find(a=>a.passageId===id)?.quote??p.text.slice(0,180)}{(activeNote.passageAnchors??[]).some(a=>a.passageId===id)?"":"…"} </div>:null})}<strong>LINKED NOTES</strong>{noteLinks(activeNote).map(n=><button key={n.id} onClick={()=>setSelectedNote(n.id)} className="linked-note"><Link2 size={12}/>{n.title}</button>)}<strong>BACKLINKS</strong>{backlinks(activeNote).map(n=><button key={n.id} onClick={()=>setSelectedNote(n.id)} className="linked-note"><ArrowLeftRight size={12}/>{n.title}</button>)}{!backlinks(activeNote).length&&<span className="note-meta">No notes link here yet.</span>}</div></div>:<div className="empty-view"><NotebookPen size={36}/><p>Select a note or create one to begin writing.</p><button className="primary-action" onClick={createNote}><Plus size={14}/> Create note</button></div>}</section>}
    </div>
   </section>
  </section>}
  {mode==="graph"&&<section className="graph-page"><div className="page-heading"><div><p className="eyebrow">YOUR KNOWLEDGE NETWORK</p><h1>Graph view</h1><p>Filter the network by note title, content or tags. Open a node to edit its note.</p></div><span className="graph-count">{graphNodes.length} notes · {graphEdges.length} connections</span></div><div className="graph-filter"><Search size={15}/><input value={search} onChange={e=>setSearch(e.target.value)} placeholder="Filter graph by title, content or tag…"/></div>{graphNodes.length?<div className="graph-canvas"><svg viewBox="0 0 900 560" role="img" aria-label="Notes graph">{graphEdges.map(e=>{const a=graphNodes.findIndex(n=>n.id===e.a),b=graphNodes.findIndex(n=>n.id===e.b);const pos=(i:number)=>({x:110+(i*173)%680,y:90+(i*107)%390});const p=pos(a),q=pos(b);return <line key={e.a+e.b} x1={p.x} y1={p.y} x2={q.x} y2={q.y} stroke="currentColor" opacity=".35"/>})}{graphNodes.map((n,i)=>{const x=110+(i*173)%680,y=90+(i*107)%390;return <g key={n.id} className="graph-node" onClick={()=>{setSelectedNote(n.id);setMode("study")}}><circle cx={x} cy={y} r="9"/><text x={x+15} y={y+4}>{n.title.slice(0,25)}</text></g>})}</svg></div>:<div className="empty-view"><Network size={40}/><h2>Your graph starts with notes</h2><p>Create notes and connect them using [[wiki links]].</p><button className="primary-action" onClick={createNote}><Plus size={14}/> Create first note</button></div>}</section>}
  {mode==="search"&&<section className="search-page"><div className="page-heading"><div><p className="eyebrow">GLOBAL SEARCH</p><h1>Search your knowledge</h1><p>Search note titles, note content and imported book passages.</p></div></div><div className="global-search"><Search size={20}/><input autoFocus value={search} onChange={e=>setSearch(e.target.value)} placeholder="Search Arabic or English…"/></div><div className="search-results">{data.notes.filter(n=>!search||normalizeArabic(n.title+" "+n.content+" "+n.tags.join(" ")).includes(normalizeArabic(search))).map(n=><button key={n.id} onClick={()=>{setSelectedNote(n.id);setMode("study")}}><NotebookPen size={16}/><span><strong>{n.title}</strong><small>{n.content.slice(0,180)}</small></span></button>)}{allBooks.flatMap(b=>b.passages.filter(p=>search&&normalizeArabic(p.text).includes(normalizeArabic(search))).map(p=><button key={p.id} onClick={()=>{setSelectedSource(b.id);setMode("study")}}><BookOpen size={16}/><span><strong>{b.title}</strong><small>{p.text.slice(0,180)}</small></span></button>))}</div></section>}
  {showImporter&&<div className="modal-backdrop" onClick={()=>setShowImporter(false)}><div className="import-modal" onClick={e=>e.stopPropagation()}><div className="modal-heading"><h2>Import a text</h2><button onClick={()=>setShowImporter(false)}><X size={18}/></button></div><p>Paste text, import a .txt/.md/.json book, or extract text from a scanned page. Each paragraph becomes a navigable passage.</p><ImageOcrImport onExtracted={setImportText}/><label className="import-file-label">IMPORT FILE<input type="file" accept=".txt,.md,.json,text/plain,application/json" onChange={e=>{const file=e.target.files?.[0];if(file)void loadTextFile(file)}}/></label><input value={importTitle} onChange={e=>setImportTitle(e.target.value)} placeholder="Book title"/><input value={importAuthor} onChange={e=>setImportAuthor(e.target.value)} placeholder="Author (optional)"/><textarea value={importText} onChange={e=>setImportText(e.target.value)} placeholder="Paste Arabic or English text here…"/><button className="primary-action" onClick={importBook} disabled={!importTitle.trim()||!importText.trim()}>Import into library</button></div></div>}
 </main>
}
export default App;
