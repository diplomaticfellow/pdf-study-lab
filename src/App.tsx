import React, { useEffect, useMemo, useState } from "react";
import JSZip from "jszip";
import { BookOpen, FileText, Upload, Search, Network, NotebookPen, Plus, Link2, Download, X, BookMarked, Library, ArrowLeftRight, ZoomIn, ZoomOut, RotateCcw, History, PanelLeftClose, PanelLeftOpen, PanelRightClose, PanelRightOpen, Folder, FolderPlus, Tag, BookOpenText } from "lucide-react";
import { PDFAnnotationPanel } from "./components/PDFAnnotationPanel";
import type { PDFAnnotation, NewPDFAnnotationInput, PDFStudyMetadata, PDFTextAnnotation } from "./components/pdfTypes";
import { EMPTY_PDF_STUDY_METADATA,MARK_MEANINGS } from "./components/pdfTypes";
import pdfManifest from "./pdf-manifest.json";
import { RichNoteEditor } from "./components/RichNoteEditor";
import { KnowledgeGraph,type KnowledgeNode,type KnowledgeEdge } from "./components/KnowledgeGraph";
import { parseBookJson } from "./utils/bookImport";
import { parseEpubFile } from "./utils/epubImport";
import { loadWorkspace, saveWorkspace, loadLocalPDFs, saveLocalPDF } from "./utils/workspaceStorage";
import {notePointer,pdfPagePointer,pointerUriForAnnotation,parsePointer,extractPointerUrisFromHtml,extractNoteReferences,extractPointerTokens,buildBacklinkIndex,uniqueReferences,parseNoteBlocks,pointerLabel,type PointerReference} from "./utils/pointers";
import {DEFAULT_VAULT_FOLDERS,DEFAULT_FOLDER_BY_ROLE,normalizeVaultData,safeVaultFileName,htmlToMarkdown,yamlQuote,type NoteRole,type VaultFolder} from "./utils/vault";

type PDFEntry={id:string;path:string;name:string;kind:"pdf"};
type Passage={id:string;text:string};
type PassageAnchor={passageId:string;start:number;end:number;quote:string};
type PDFMarkReference={fileId:string;fileName:string;annotationId:string;page:number;type:string};
type NoteRevision={id:string;title:string;content:string;savedAt:number};
type TextBook={id:string;title:string;author:string;language:"ar"|"en";source:string;edition?:string;publisher?:string;year?:string;volume?:string;sourceUrl?:string;science?:string;subScience?:string;stage?:string;passages:Passage[];kind:"text"};
type StudyNote={id:string;title:string;content:string;createdAt:number;updatedAt:number;pinNumber?:number;pinFileId?:string;parentId?:string;linkedPassages:string[];passageAnchors?:PassageAnchor[];linkedPdfAnnotations?:PDFMarkReference[];revisions?:NoteRevision[];links:string[];tags:string[];role?:NoteRole;folderId?:string;tagIds?:string[];templateFor?:Exclude<NoteRole,"template">;status?:"baby"|"child"|"adult"};
type AppData={books:TextBook[];notes:StudyNote[];connections?:PointerReference[];folders?:VaultFolder[]};
const initialFiles=(pdfManifest as {path:string;name:string}[]).map(x=>({...x,id:x.path,kind:"pdf" as const}));
const DATA_KEY="pdf-study-lab:workspace:v1";
const annotationKey=(path:string)=>`pdf-study-lab:annotations:${path}`;
const studyMetadataKey=(path:string)=>`pdf-study-lab:study-metadata:${path}`;
const readStudyMetadata=(path:string):PDFStudyMetadata=>{try{return {...EMPTY_PDF_STUDY_METADATA,...JSON.parse(localStorage.getItem(studyMetadataKey(path))||"{}")}}catch{return EMPTY_PDF_STUDY_METADATA}};
const migrateAnnotations=(items:PDFAnnotation[])=>items.map(annotation=>annotation.type==="symbol"&&annotation.symbol==="square"&&annotation.meaning?.action==="memorise"?({...annotation,symbol:"memorise",profileId:"combined-v1",meaning:MARK_MEANINGS.memorise} as PDFAnnotation):annotation);
const uid=()=>crypto.randomUUID();
type SavedPointerTarget={uri:string;label:string;previewText?:string;previewImage?:string};

function defaultNoteContent(role:NoteRole):string{
 if(role==="source")return "<h2>Source details</h2><p>Author, title, date, URL, edition or other identifying details.</p><h2>Notes and observations</h2><p></p><h2>My synthesis</h2><p>What did I learn from this source?</p><h2>References</h2><p></p>";
 if(role==="evergreen")return "<h2>Core idea</h2><p>State one clear, self-contained idea.</p><h2>Explanation</h2><p>Explain it in your own words so it makes sense without reopening the source.</p><h2>References</h2><p></p>";
 if(role==="index")return "<p>A curated entry point into this topic. Add headings and link the most useful notes with [[. This is an index, not an automatic dump of every backlink.</p><h2>Topics</h2><p></p>";
 if(role==="rough")return "<p></p>";
 return "";
}
function normalizeArabic(s:string){return s.normalize("NFKC").toLocaleLowerCase().replace(/[\u064B-\u065F\u0670\u06D6-\u06ED]/g,"").replace(/\u0640/g,"").replace(/[أإآٱ]/g,"ا").replace(/ى/g,"ي").replace(/ک/g,"ك").replace(/ی/g,"ي").replace(/[٠-٩]/g,d=>String("٠١٢٣٤٥٦٧٨٩".indexOf(d))).replace(/[^\p{L}\p{N}\s]/gu," ").replace(/\s+/g," ").trim()}
function App(){
 const [files,setFiles]=useState<PDFEntry[]>(initialFiles);
 const [data,setData]=useState<AppData>({books:[],notes:[]});
 const [storageReady,setStorageReady]=useState(false);
 const [selectedSource,setSelectedSource]=useState<string>(initialFiles[0]?.id??"");
 const [selectedNote,setSelectedNote]=useState<string>("");
 const [selectedAnchor,setSelectedAnchor]=useState<PassageAnchor|null>(null);
 const [focusPdfPage,setFocusPdfPage]=useState<number|null>(null);
 const [focusPassageId,setFocusPassageId]=useState<string|null>(null);
 const [focusNoteBlock,setFocusNoteBlock]=useState<string|null>(null);
 const [focusPointer,setFocusPointer]=useState<string|null>(null);
 const [pendingNoteEmbed,setPendingNoteEmbed]=useState<{id:string;uri:string;label:string;previewText?:string;previewImage?:string}|null>(null);
 const [recentPointers,setRecentPointers]=useState<SavedPointerTarget[]>([]);
 const [mode,setMode]=useState<"library"|"study"|"graph"|"search">("study");
 const [search,setSearch]=useState("");
 const [libraryQuery,setLibraryQuery]=useState("");
 const [libraryLanguage,setLibraryLanguage]=useState("all");
 const [librarySource,setLibrarySource]=useState("all");
 const [libraryScience,setLibraryScience]=useState("all");
 const [libraryStage,setLibraryStage]=useState("all");
 const [draftTitle,setDraftTitle]=useState("");
 const [draftText,setDraftText]=useState("");
 const [showImporter,setShowImporter]=useState(false);
 const [importTitle,setImportTitle]=useState("");
 const [importAuthor,setImportAuthor]=useState("");
 const [importLanguage,setImportLanguage]=useState<"auto"|"ar"|"en">("auto");
 const [importSource,setImportSource]=useState("personal");
 const [importEdition,setImportEdition]=useState("");
 const [importPublisher,setImportPublisher]=useState("");
 const [importYear,setImportYear]=useState("");
 const [importVolume,setImportVolume]=useState("");
 const [importSourceUrl,setImportSourceUrl]=useState("");
 const [importScience,setImportScience]=useState("");
 const [importSubScience,setImportSubScience]=useState("");
 const [importStage,setImportStage]=useState("");
 const [importText,setImportText]=useState("");
 const [split,setSplit]=useState(false);
 const [showVault,setShowVault]=useState(true);
 const [graphZoom,setGraphZoom]=useState(1);
 const [showHistory,setShowHistory]=useState(false);
 const [graphPan,setGraphPan]=useState({x:0,y:0});
 const [graphPositions,setGraphPositions]=useState<Record<string,{x:number;y:number}>>(()=>{try{return JSON.parse(localStorage.getItem("pdf-study-lab:graph-positions:v1")??"{}")}catch{return {}}});
 const graphDrag=React.useRef<{kind:"pan"|"node";id?:string;x:number;y:number;panX:number;panY:number}|null>(null);
 const [localUrls,setLocalUrls]=useState<Record<string,string>>({});
 const [annotationsByFile,setAnnotationsByFile]=useState<Record<string,PDFAnnotation[]>>({});
 const [studyMetadataByFile,setStudyMetadataByFile]=useState<Record<string,PDFStudyMetadata>>({});
 const [uploadMessage,setUploadMessage]=useState("");
 useEffect(()=>{let cancelled=false;loadWorkspace<AppData>().then(value=>{if(!cancelled){const normalized=normalizeVaultData(value);setData({...normalized,connections:(normalized.connections??[]).map(reference=>({...reference,createdAt:reference.createdAt??Date.now()}))});setStorageReady(true)}});return()=>{cancelled=true}},[]);
 useEffect(()=>{let cancelled=false;loadLocalPDFs().then(items=>{if(cancelled)return;const entries:PDFEntry[]=[];const urls:Record<string,string>={};for(const item of items){const id="local:"+item.id;entries.push({id,path:id,name:item.name,kind:"pdf"});urls[id]=URL.createObjectURL(item.blob)}setFiles(current=>[...current,...entries]);setLocalUrls(current=>({...current,...urls}));}).catch(error=>console.warn("Could not restore locally uploaded PDFs.",error));return()=>{cancelled=true}},[]);
 useEffect(()=>{if(storageReady)void saveWorkspace(data)},[data,storageReady]);
 const allBooks=data.books;
 const scienceOptions=Array.from(new Set(allBooks.map(b=>b.science).filter((v):v is string=>Boolean(v))));
 const stageOptions=Array.from(new Set(allBooks.map(b=>b.stage).filter((v):v is string=>Boolean(v))));
 const filteredLibraryBooks=allBooks.filter(b=>(libraryLanguage==="all"||b.language===libraryLanguage)&&(librarySource==="all"||b.source===librarySource)&&(libraryScience==="all"||b.science===libraryScience)&&(libraryStage==="all"||b.stage===libraryStage)&&(!libraryQuery||normalizeArabic([b.title,b.author,b.edition??"",b.publisher??"",b.science??"",b.subScience??"",b.stage??""].join(" ")).includes(normalizeArabic(libraryQuery))));
 const filteredLibraryFiles=files.filter(f=>!libraryQuery||normalizeArabic(f.name+" "+f.path).includes(normalizeArabic(libraryQuery)));
 const selectedBook=allBooks.find(b=>b.id===selectedSource);
 const selectedFile=files.find(f=>f.id===selectedSource);
 const activeNote=data.notes.find(n=>n.id===selectedNote);
 const passages=selectedBook?.passages??[];
 const visibleNotes=useMemo(()=>data.notes.filter(n=>!search||normalizeArabic(n.title+" "+n.content+" "+n.tags.join(" ")+" "+(n.tagIds??[]).map(id=>data.notes.find(tag=>tag.id===id)?.title??"").join(" ")).includes(normalizeArabic(search))),[data.notes,search]);
 const visibleNoteRows=useMemo(()=>{const ids=new Set(visibleNotes.map(n=>n.id));const rows:{note:StudyNote;depth:number}[]=[];const visited=new Set<string>();const visit=(note:StudyNote,depth:number)=>{if(visited.has(note.id))return;visited.add(note.id);rows.push({note,depth});visibleNotes.filter(child=>child.parentId===note.id).forEach(child=>visit(child,depth+1))};visibleNotes.filter(note=>!note.parentId||!ids.has(note.parentId)).forEach(note=>visit(note,0));visibleNotes.filter(note=>!visited.has(note.id)).forEach(note=>visit(note,0));return rows},[visibleNotes]);
 useEffect(()=>{if(!selectedBook||!focusPassageId)return;requestAnimationFrame(()=>document.getElementById("passage-"+focusPassageId)?.scrollIntoView({block:"center",behavior:"smooth"}))},[selectedBook?.id,focusPassageId]);
 const saveNote=(note:StudyNote)=>setData(d=>({...d,notes:d.notes.some(n=>n.id===note.id)?d.notes.map(n=>n.id===note.id?note:n):[note,...d.notes]}));
 const deleteNote=()=>{if(!activeNote)return;if(!window.confirm("Delete this note permanently from this browser workspace?"))return;const cleaned=Object.fromEntries(files.map(file=>{const list=annotationsByFile[file.id]??readAnnotations(file.path);const next=list.map(a=>a.noteId===activeNote.id?{...a,noteId:undefined}:a);if(next.some((a,i)=>a.noteId!==list[i]?.noteId))localStorage.setItem(annotationKey(file.path),JSON.stringify(next));return [file.id,next]}));setAnnotationsByFile(current=>({...current,...cleaned}));setData(d=>({...d,notes:d.notes.filter(n=>n.id!==activeNote.id).map(n=>n.parentId===activeNote.id?{...n,parentId:activeNote.parentId}:n)}));setSelectedNote("")};
 const createNote=(parentId?:string,role:NoteRole="evergreen",folderId?:string)=>{const parent=parentId?data.notes.find(note=>note.id===parentId):undefined;const resolvedRole=parent?.role??role;const n:StudyNote={id:uid(),title:parentId?"Untitled subnote":resolvedRole==="rough"?"Quick note":resolvedRole==="source"?"Untitled source":resolvedRole==="tag"?"Untitled tag":resolvedRole==="index"?"Untitled index":resolvedRole==="template"?"Untitled template":"Untitled note",content:resolvedRole==="template"?"":defaultNoteContent(resolvedRole),createdAt:Date.now(),updatedAt:Date.now(),parentId,role:resolvedRole,folderId:parent?.folderId??folderId??DEFAULT_FOLDER_BY_ROLE[resolvedRole],status:resolvedRole==="evergreen"?"baby":undefined,templateFor:resolvedRole==="template"?"evergreen":undefined,linkedPassages:[],linkedPdfAnnotations:[],links:[],tags:[],tagIds:[]};saveNote(n);setSelectedNote(n.id);setMode("study")};
 const createVaultFolder=()=>{const name=window.prompt("Name this vault folder");if(!name?.trim())return;const id="folder:"+uid();setData(current=>({...current,folders:[...(current.folders??DEFAULT_VAULT_FOLDERS),{id,name:name.trim()}]}))};
 const createTagForActive=()=>{if(!activeNote)return;const name=window.prompt("Name the new tag note");if(!name?.trim())return;const existing=data.notes.find(note=>note.role==="tag"&&note.title.trim().toLocaleLowerCase()===name.trim().toLocaleLowerCase());if(existing){updateActive({tagIds:Array.from(new Set([...(activeNote.tagIds??[]),existing.id]))});return;}const tag:StudyNote={id:uid(),title:name.trim(),content:"",createdAt:Date.now(),updatedAt:Date.now(),role:"tag",folderId:DEFAULT_FOLDER_BY_ROLE.tag,linkedPassages:[],linkedPdfAnnotations:[],links:[],tags:[],tagIds:[]};setData(current=>({...current,notes:[tag,...current.notes.map(note=>note.id===activeNote.id?{...note,tagIds:Array.from(new Set([...(note.tagIds??[]),tag.id])),updatedAt:Date.now()}:note)]}));};
 const updateActive=(patch:Partial<StudyNote>)=>{if(!activeNote)return;saveNote({...activeNote,...patch,updatedAt:Date.now()})};
 const snapshotActive=()=>{if(!activeNote)return;const revision:NoteRevision={id:uid(),title:activeNote.title,content:activeNote.content,savedAt:Date.now()};updateActive({revisions:[revision,...(activeNote.revisions??[])].slice(0,20)});setShowHistory(true)};
 const saveAsTemplate=()=>{if(!activeNote)return;const template:StudyNote={id:uid(),title:"Template · "+activeNote.title,content:activeNote.content,createdAt:Date.now(),updatedAt:Date.now(),role:"template",folderId:DEFAULT_FOLDER_BY_ROLE.template,templateFor:activeNote.role==="template"?(activeNote.templateFor??"evergreen"):activeNote.role??"evergreen",linkedPassages:[],linkedPdfAnnotations:[],links:[],tags:[],tagIds:[]};setData(current=>({...current,notes:[template,...current.notes]}));setSelectedNote(template.id)};
 const restoreRevision=(revision:NoteRevision)=>{if(!activeNote||!window.confirm("Restore this saved note version? The current text will be replaced."))return;updateActive({title:revision.title,content:revision.content});setShowHistory(false)};
 const linkPassage=(p:Passage)=>{if(!activeNote)return;updateActive({linkedPassages:Array.from(new Set([...activeNote.linkedPassages,p.id]))})};
 const capturePassageSelection=(event:React.MouseEvent<HTMLParagraphElement>,p:Passage)=>{const selection=window.getSelection();if(!selection||selection.isCollapsed||!selection.toString().trim())return;const range=selection.getRangeAt(0);if(!event.currentTarget.contains(range.commonAncestorContainer))return;const before=range.cloneRange();before.selectNodeContents(event.currentTarget);before.setEnd(range.startContainer,range.startOffset);const start=before.toString().length;const quote=selection.toString();setSelectedAnchor({passageId:p.id,start,end:start+quote.length,quote})};
 const linkSelectedQuote=()=>{if(!activeNote||!selectedAnchor)return;updateActive({linkedPassages:Array.from(new Set([...activeNote.linkedPassages,selectedAnchor.passageId])),passageAnchors:[...(activeNote.passageAnchors??[]).filter(a=>a.passageId!==selectedAnchor.passageId||a.start!==selectedAnchor.start),selectedAnchor]});setSelectedAnchor(null);window.getSelection()?.removeAllRanges()};
 const loadTextFile=async(file:File)=>{
  if(file.name.toLowerCase().endsWith(".epub")){const parsed=await parseEpubFile(file);setImportTitle(parsed.title);setImportAuthor(parsed.author);setImportLanguage(parsed.language);setImportSource("epub-import");setImportText(parsed.passages.join("\n\n"));return}
  const raw=await file.text();
  if(/\.(html?|xhtml)$/i.test(file.name)){
   const doc=new DOMParser().parseFromString(raw,"text/html");
   const blocks=Array.from(doc.body.querySelectorAll("h1,h2,h3,p,li,blockquote")).map(el=>el.textContent?.trim()??"").filter(Boolean);
   setImportTitle(current=>current||doc.title||file.name.replace(/\.[^.]+$/,""));
   setImportText(blocks.join("\n\n")||doc.body.textContent||raw);
   return;
  }
  if(file.name.toLowerCase().endsWith(".json")){
   try{
    const parsed=parseBookJson(raw,file.name);
    setImportTitle(parsed.title);setImportAuthor(parsed.author);setImportLanguage(parsed.language);setImportSource(parsed.source);
    setImportEdition(parsed.edition);setImportPublisher(parsed.publisher);setImportYear(parsed.year);setImportVolume(parsed.volume);
    setImportSourceUrl(parsed.sourceUrl);setImportScience(parsed.science);setImportSubScience(parsed.subScience);setImportStage(parsed.stage);
    setImportText(parsed.passages.join("\n\n"));
    return;
   }catch(error){window.alert(error instanceof Error?error.message:"Could not parse this book JSON.");return}
  }
  setImportTitle(current=>current||file.name.replace(/\.[^.]+$/,""));
  setImportText(raw);
 };
 const importBook=()=>{if(!importTitle.trim()||!importText.trim())return;const book:TextBook={id:uid(),title:importTitle.trim(),author:importAuthor.trim(),language:importLanguage==="auto"?(/[\u0600-\u06FF]/.test(importText)?"ar":"en"):importLanguage,source:importSource,edition:importEdition.trim()||undefined,publisher:importPublisher.trim()||undefined,year:importYear.trim()||undefined,volume:importVolume.trim()||undefined,sourceUrl:importSourceUrl.trim()||undefined,science:importScience.trim()||undefined,subScience:importSubScience.trim()||undefined,stage:importStage.trim()||undefined,kind:"text",passages:importText.split(/\n{2,}/).map(x=>x.trim()).filter(Boolean).map(text=>({id:uid(),text}))};setData(d=>({...d,books:[book,...d.books]}));setSelectedSource(book.id);setImportTitle("");setImportAuthor("");setImportLanguage("auto");setImportSource("personal");setImportEdition("");setImportPublisher("");setImportYear("");setImportVolume("");setImportSourceUrl("");setImportScience("");setImportSubScience("");setImportStage("");setImportText("");setShowImporter(false);setMode("study")};
 const upload=async(event:React.ChangeEvent<HTMLInputElement>)=>{
  const picked=Array.from(event.target.files??[]).filter(file=>file.type==="application/pdf"||file.name.toLowerCase().endsWith(".pdf"));
  event.currentTarget.value="";
  if(!picked.length)return;
  const additions:PDFEntry[]=[];const urls:Record<string,string>={};
  try{
   for(const file of picked){const id="local:"+uid();await saveLocalPDF({id:id.slice(6),name:file.name,blob:file,addedAt:Date.now()});additions.push({id,path:id,name:file.name,kind:"pdf"});urls[id]=URL.createObjectURL(file);}
   setFiles(current=>[...current,...additions]);setLocalUrls(current=>({...current,...urls}));setSelectedSource(additions[0]!.id);setUploadMessage(additions.length+" PDF"+(additions.length===1?"":"s")+" saved in this browser's local library.");
  }catch(error){Object.values(urls).forEach(URL.revokeObjectURL);setUploadMessage(error instanceof Error?error.message:"Could not save the selected PDF files. Check available browser storage.");}
 };
 const annotations=annotationsByFile[selectedSource]??[];
 const readAnnotations=(path:string)=>{
  try{
   const stored=JSON.parse(localStorage.getItem(annotationKey(path))||"[]") as PDFAnnotation[];
   const migrated=migrateAnnotations(stored);
   if(JSON.stringify(migrated)!==JSON.stringify(stored))localStorage.setItem(annotationKey(path),JSON.stringify(migrated));
   return migrated;
  }catch{return []}
 };
 const annotationSearchText=(annotation:PDFAnnotation)=>{
  const linkedNote=data.notes.find(note=>note.id===annotation.noteId);
  return normalizeArabic([
   "text" in annotation?annotation.text:"",
   annotation.type,
   "symbol" in annotation?annotation.symbol:"",
   annotation.meaning?.label??"",
   annotation.meaning?.action??"",
   "stars" in annotation?String(annotation.stars??""):"",
   annotation.sourceCode??"",
   annotation.lessonTitle??"",
   linkedNote?.title??"",
   linkedNote?.content??""
  ].join(" "));
 };
 const pdfAnnotationResults=search?files.flatMap(file=>readAnnotations(file.path).filter(annotation=>annotationSearchText(annotation).includes(normalizeArabic(search))).map(annotation=>({file,annotation}))):[];
 useEffect(()=>{if(selectedFile&&!Object.prototype.hasOwnProperty.call(annotationsByFile,selectedSource))setAnnotationsByFile(c=>({...c,[selectedSource]:readAnnotations(selectedFile.path)}))},[selectedSource,selectedFile,annotationsByFile]);
 useEffect(()=>{if(selectedFile&&!Object.prototype.hasOwnProperty.call(studyMetadataByFile,selectedSource))setStudyMetadataByFile(c=>({...c,[selectedSource]:readStudyMetadata(selectedFile.path)}))},[selectedSource,selectedFile,studyMetadataByFile]);
 const saveAnnotations=(next:PDFAnnotation[])=>{setAnnotationsByFile(c=>({...c,[selectedSource]:next}));localStorage.setItem(annotationKey(selectedFile?.path??selectedSource),JSON.stringify(next))};
 const saveStudyMetadata=(next:PDFStudyMetadata)=>{setStudyMetadataByFile(c=>({...c,[selectedSource]:next}));localStorage.setItem(studyMetadataKey(selectedFile?.path??selectedSource),JSON.stringify(next))};
 const addAnnotation=(input:NewPDFAnnotationInput)=>{
  const now=Date.now(),id=uid();
  if(input.type==="pin"){
   const metadata=studyMetadataByFile[selectedSource]??readStudyMetadata(selectedFile?.path??selectedSource);
   const highestExisting=annotations.reduce((highest,item)=>item.type==="pin"?Math.max(highest,item.number??0):highest,0);
   const number=Math.max(metadata.nextPinNumber??1,highestExisting+1);
   const noteId=uid();
   const note:StudyNote={id:noteId,title:"Note "+number,content:"",createdAt:now,updatedAt:now,pinNumber:number,pinFileId:selectedSource,role:"rough",folderId:DEFAULT_FOLDER_BY_ROLE.rough,tagIds:[],linkedPassages:[],linkedPdfAnnotations:[{fileId:selectedSource,fileName:selectedFile?.name??"PDF",annotationId:id,page:input.page,type:"pin"}],links:[],tags:[]};
   const pin={...input,id,number,noteId,createdAt:now,updatedAt:now} as PDFAnnotation;
   saveAnnotations([...annotations,pin]);
   saveStudyMetadata({...metadata,nextPinNumber:number+1});
   setData(d=>({...d,notes:[note,...d.notes]}));
   setSelectedNote(noteId);setSplit(true);setShowVault(false);
   return;
  }
  saveAnnotations([...annotations,{...input,id,createdAt:now,updatedAt:now} as PDFAnnotation]);
 };
 const openPin=(noteId:string)=>{setSelectedNote(noteId);setSplit(true);setMode("study")};
 const updateAnnotation=(id:string,patch:Partial<PDFAnnotation>)=>saveAnnotations(annotations.map(a=>a.id===id?{...a,...patch,updatedAt:Date.now()} as PDFAnnotation:a));
 const deleteAnnotation=(id:string)=>{saveAnnotations(annotations.filter(a=>a.id!==id));setData(d=>({...d,notes:d.notes.map(n=>({...n,linkedPdfAnnotations:(n.linkedPdfAnnotations??[]).filter(ref=>ref.annotationId!==id)}))}))};
 const linkAnnotation=(id:string,noteId:string|null)=>{const annotation=annotations.find(a=>a.id===id);if(!annotation||!selectedFile)return;saveAnnotations(annotations.map(a=>a.id===id?{...a,noteId:noteId??undefined,updatedAt:Date.now()} as PDFAnnotation:a));setData(d=>({...d,notes:d.notes.map(n=>({...n,linkedPdfAnnotations:(n.linkedPdfAnnotations??[]).filter(ref=>ref.annotationId!==id)}))}));if(activeNote){const ref:PDFMarkReference={fileId:selectedFile.id,fileName:selectedFile.name,annotationId:id,page:annotation.page,type:annotation.type};updateActive({linkedPdfAnnotations:noteId?[...(activeNote.linkedPdfAnnotations??[]).filter(x=>x.annotationId!==id),ref]:(activeNote.linkedPdfAnnotations??[]).filter(x=>x.annotationId!==id)})}};
 const stableNoteNumber=(note:StudyNote)=>[...data.notes].sort((a,b)=>a.createdAt-b.createdAt||a.id.localeCompare(b.id)).findIndex(n=>n.id===note.id)+1;
 const describeAnnotation=(annotation:PDFAnnotation)=>{
  if(annotation.type==="pin")return "Pin #"+(annotation.number??"")+" · page "+annotation.page;
  if(annotation.type==="text")return "Text · "+annotation.text.slice(0,100);
  if(annotation.type==="image")return "Image · page "+annotation.page;
  if(annotation.type==="crop")return "Crop region · page "+annotation.page;
  if(annotation.type==="symbol")return (annotation.symbol==="memorise"?"Memorise":annotation.symbol==="tick"?"Must-read":annotation.symbol==="square"?"Very important":annotation.symbol==="arrow"?"Read passage":annotation.symbol==="optional-arrow"?"Optional read":"Star")+" · page "+annotation.page;
  return annotation.type+" · page "+annotation.page;
 };
 const allPdfMarks=files.flatMap(file=>(annotationsByFile[file.id]??readAnnotations(file.path)).map(annotation=>({file,annotation})));
 const annotationByPointer=(uri:string)=>allPdfMarks.find(({file,annotation})=>pointerUriForAnnotation(file.id,annotation)===uri);
 const bookPointerTargets:SavedPointerTarget[]=allBooks.flatMap(book=>[
  {uri:notePointer(book.id),label:"Book · "+book.title,previewText:book.author},
  ...book.passages.map((passage,index)=>({uri:notePointer(book.id,passage.id),label:"Passage "+(index+1)+" · "+book.title,previewText:passage.text.slice(0,280)}))
 ]);
 const notePointerTargets:SavedPointerTarget[]=data.notes.flatMap(note=>[
  {uri:notePointer(note.id),label:"Note · "+note.title,previewText:note.content.replace(/<[^>]*>/g," ").slice(0,240)},
  ...parseNoteBlocks(note.id,note.content).map(block=>({uri:notePointer(note.id,block.id),label:"Block · "+note.title+" · "+(block.text.slice(0,70)||block.type),previewText:block.text.slice(0,400)}))
 ]);
 const pdfPointerTargets:SavedPointerTarget[]=files.flatMap(file=>[
  ...Array.from(new Set([1,...allPdfMarks.filter(item=>item.file.id===file.id).map(item=>item.annotation.page)])).map(page=>({uri:pdfPagePointer(file.id,page),label:"PDF page "+page+" · "+file.name})),
  ...allPdfMarks.filter(item=>item.file.id===file.id).map(({annotation})=>({uri:pointerUriForAnnotation(file.id,annotation),label:describeAnnotation(annotation)+" · "+file.name,previewText:annotation.type==="text"?annotation.text:undefined}))
 ]);
 const pointerTargets=Array.from(new Map([...notePointerTargets,...bookPointerTargets,...pdfPointerTargets,...recentPointers].map(target=>[target.uri,target])).values());
 const graphBaseNodes:KnowledgeNode[]=[
  ...data.notes.map(note=>({id:notePointer(note.id),label:note.title,detail:note.pinNumber?"PDF pin #"+note.pinNumber:"Note",kind:"note" as const})),
  ...data.notes.flatMap(note=>parseNoteBlocks(note.id,note.content).map(block=>({id:notePointer(note.id,block.id),label:block.text.slice(0,65)||"Note block",detail:note.title+" · "+block.type,kind:"block" as const}))),
  ...files.map(file=>({id:pdfPagePointer(file.id,1),label:file.name,detail:"PDF source",kind:"pdf" as const})),
  ...Array.from(new Map(allPdfMarks.map(({file,annotation})=>{const uri=pdfPagePointer(file.id,annotation.page);return [uri,{id:uri,label:file.name+" · page "+annotation.page,detail:"PDF page",kind:"pdf" as const}] as const})).values()),
  ...allPdfMarks.map(({file,annotation})=>({id:pointerUriForAnnotation(file.id,annotation),label:describeAnnotation(annotation),detail:file.name,kind:annotation.type==="crop"?"crop" as const:"mark" as const})),
  ...allBooks.map(book=>({id:notePointer(book.id),label:book.title,detail:"Text book · "+book.author,kind:"book" as const})),
  ...allBooks.flatMap(book=>book.passages.map((passage,index)=>({id:notePointer(book.id,passage.id),label:passage.text.slice(0,90)||("Passage "+(index+1)),detail:book.title+" · passage "+(index+1),kind:"passage" as const})))
 ];
 const graphStructureEdgeDraft:KnowledgeEdge[]=[];
 const structureEdge=(source:string,target:string)=>{if(source&&target&&source!==target)graphStructureEdgeDraft.push({source,target})};
 for(const {file,annotation} of allPdfMarks){
  const source=pointerUriForAnnotation(file.id,annotation),page=pdfPagePointer(file.id,annotation.page);
  structureEdge(page,source);
 }
 for(const note of data.notes){
  const noteUri=notePointer(note.id);
  for(const block of parseNoteBlocks(note.id,note.content))structureEdge(noteUri,notePointer(note.id,block.id));
 }
 for(const book of allBooks){
  const bookUri=notePointer(book.id);
  for(const passage of book.passages)structureEdge(bookUri,notePointer(book.id,passage.id));
 }
 const noteReferences=data.notes.flatMap(note=>extractNoteReferences(note.id,note.content));
 const legacyNoteReferences=data.notes.flatMap(note=>[
  ...(note.parentId?[{source:notePointer(note.id),target:notePointer(note.parentId),createdAt:note.updatedAt}]:[]),
  ...note.links.map(id=>({source:notePointer(note.id),target:notePointer(id),createdAt:note.updatedAt})),
  ...note.linkedPassages.flatMap(id=>{const book=allBooks.find(item=>item.passages.some(passage=>passage.id===id));return book?[{source:notePointer(note.id),target:notePointer(book.id,id),createdAt:note.updatedAt}]:[]}),
  ...(note.linkedPdfAnnotations??[]).flatMap(ref=>{const annotation=allPdfMarks.find(item=>item.file.id===ref.fileId&&item.annotation.id===ref.annotationId)?.annotation;return annotation?[{source:notePointer(note.id),target:pointerUriForAnnotation(ref.fileId,annotation),createdAt:note.updatedAt}]:[]})
 ]);
 const connectionReferences=(data.connections??[]).filter(reference=>Boolean(parsePointer(reference.source)&&parsePointer(reference.target)));
 const annotationReferences=allPdfMarks.flatMap(({file,annotation})=>{
  const source=pointerUriForAnnotation(file.id,annotation);
  return [
   ...(annotation.noteId?[notePointer(annotation.noteId)]:[]),
   ...(annotation.links??[]),
   ...(annotation.type==="text"?extractPointerTokens(annotation.text):[])
  ].filter(target=>parsePointer(target)).map(target=>({source,target,createdAt:annotation.updatedAt}));
 });
 const tagReferences=data.notes.flatMap(note=>(note.tagIds??[]).filter(tagId=>data.notes.some(item=>item.id===tagId&&item.role==="tag")).map(tagId=>({source:notePointer(note.id),target:notePointer(tagId),createdAt:note.updatedAt})));
 const allReferences=uniqueReferences([...noteReferences,...legacyNoteReferences,...connectionReferences,...annotationReferences,...tagReferences]);
 const graphNodeMap=new Map(graphBaseNodes.map(node=>[node.id,node]));
 for(const reference of allReferences){
  for(const uri of [reference.source,reference.target]){
   if(graphNodeMap.has(uri))continue;
   const pointer=parsePointer(uri);if(!pointer)continue;
   const kind:KnowledgeNode["kind"]=pointer.scheme==="media"?"media":pointer.scheme==="note"?(pointer.blockId?"block":"note"):("rect"in pointer?"crop":"start"in pointer&&"end"in pointer?"mark":"annotationId"in pointer?"mark":"pdf");
   const detail=pointer.scheme==="pdf"?(files.find(file=>file.id===pointer.pdfId)?.name??"PDF source"):pointer.scheme==="note"?(data.notes.find(note=>note.id===pointer.noteId)?.title??allBooks.find(book=>book.id===pointer.noteId)?.title??"Note source"):"Media source";
   const fragment=pointer.scheme==="note"&&pointer.blockId?parseNoteBlocks(pointer.noteId,data.notes.find(note=>note.id===pointer.noteId)?.content??"").find(block=>block.id===pointer.blockId)?.text:undefined;
   graphNodeMap.set(uri,{id:uri,label:fragment?.slice(0,90)??pointerLabel(pointer),detail,kind});
  }
 }
 const graphNodes=Array.from(graphNodeMap.values()).filter(node=>!search||normalizeArabic(node.label+" "+(node.detail??"")).includes(normalizeArabic(search)));
 const graphEdges=[...new Map(allReferences.map(reference=>{const item={source:reference.source,target:reference.target};return [[item.source,item.target].sort().join("::"),item] as const;})).values()];
 const graphStructureEdges=[...new Map(graphStructureEdgeDraft.map(item=>[[item.source,item.target].sort().join("::"),item])).values()];
 const backlinkIndex=buildBacklinkIndex(allReferences);
 const backlinksFor=(uri:string)=>backlinkIndex[uri]??[];
 const createKnowledgeLink=(source:string,target:string)=>{
  if(!parsePointer(source)||!parsePointer(target)||source===target)return;
  setData(current=>({...current,connections:uniqueReferences([...(current.connections??[]),{source,target,createdAt:Date.now()}])}));
 };
 const addRecentPointer=(uri:string,label:string,previewText?:string,previewImage?:string)=>{
  if(!parsePointer(uri))return;
  setRecentPointers(current=>[{uri,label,previewText,previewImage},...current.filter(item=>item.uri!==uri)].slice(0,40));
 };
 const registerPointer=(uri:string,label:string,previewText?:string)=>{
  addRecentPointer(uri,label,previewText);
 };
 const embedPointer=(uri:string,label:string,previewText?:string,previewImage?:string)=>{
  addRecentPointer(uri,label,previewText,previewImage);
  if(!activeNote){
   const now=Date.now(),id=uid();
   const note:StudyNote={id,title:"Notes for "+label,content:defaultNoteContent("source"),createdAt:now,updatedAt:now,role:"source",folderId:DEFAULT_FOLDER_BY_ROLE.source,tagIds:[],linkedPassages:[],linkedPdfAnnotations:[],links:[],tags:[]};
   setData(current=>({...current,notes:[note,...current.notes]}));
   setSelectedNote(id);
  }
  setPendingNoteEmbed({id:uid(),uri,label,previewText,previewImage});
  setSplit(true);
  setShowVault(false);
  setMode("study");
 };
 const openKnowledgePointer=(uri:string)=>{
  const pointer=parsePointer(uri);
  if(!pointer)return;
  if(pointer.scheme==="note"){
   const note=data.notes.find(item=>item.id===pointer.noteId);
   if(note){setSelectedNote(note.id);setSelectedSource("");setSplit(true);setMode("study");setFocusNoteBlock(pointer.blockId??null);return;}
   const book=allBooks.find(item=>item.id===pointer.noteId);
   if(book){setSelectedSource(book.id);setSelectedNote("");setSplit(false);setFocusPassageId(pointer.blockId??null);setMode("study");return;}
   return;
  }
  if(pointer.scheme==="pdf"){
   const file=files.find(item=>item.id===pointer.pdfId);
   if(!file)return;
   setSelectedSource(file.id);setSelectedNote("");setFocusPdfPage(pointer.page);setFocusPointer(uri);setMode("study");
   if("annotationId"in pointer){
    const annotation=(annotationsByFile[file.id]??readAnnotations(file.path)).find(item=>item.id===pointer.annotationId);
    if(annotation?.type==="pin"&&annotation.noteId){setSelectedNote(annotation.noteId);setSplit(true);}
   }
   return;
  }
  if(pointer.scheme==="media"){
   setUploadMessage("Media timestamp pointer: "+pointer.mediaId+" · "+Math.floor(pointer.seconds)+"s. A media player/source resolver is not installed in this workspace yet.");
  }
 };
 const pointerBacklinksForNote=(note:StudyNote)=>[
  ...backlinksFor(notePointer(note.id)),
  ...parseNoteBlocks(note.id,note.content).flatMap(block=>backlinksFor(notePointer(note.id,block.id)))
 ];
 const pointerBacklinksForPdf=(file:PDFEntry)=>Array.from(new Set([
  ...backlinksFor(pdfPagePointer(file.id,1)),
  ...allPdfMarks.filter(item=>item.file.id===file.id).flatMap(({annotation})=>backlinksFor(pointerUriForAnnotation(file.id,annotation)))
 ]));
 const pointerLabelFor=(uri:string)=>pointerTargets.find(item=>item.uri===uri)?.label??pointerLabel(parsePointer(uri)!);
 const exportNotePdf=(note:StudyNote)=>{const printWindow=window.open("","_blank");if(!printWindow){window.alert("Allow pop-ups to export this note as a PDF.");return}const parsed=new DOMParser().parseFromString(note.content,"text/html");parsed.querySelectorAll("script,iframe,object,embed").forEach(el=>el.remove());parsed.body.querySelectorAll("*").forEach(el=>{Array.from(el.attributes).forEach(attr=>{if(attr.name.toLowerCase().startsWith("on")||(attr.name==="href"&&!/^(https?:|mailto:|#)/i.test(attr.value)))el.removeAttribute(attr.name)})});const escape=(value:string)=>value.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;");const refs=note.linkedPassages.map(id=>{const passage=allBooks.flatMap(b=>b.passages).find(p=>p.id===id);const book=allBooks.find(b=>b.passages.some(p=>p.id===id));const quote=note.passageAnchors?.find(a=>a.passageId===id)?.quote??passage?.text;return passage&&book?'<li><strong>'+escape(book.title)+'</strong><p>'+escape(quote??passage.text)+'</p></li>':null}).filter(Boolean).join("");const pdfRefs=(note.linkedPdfAnnotations??[]).map(ref=>'<li><strong>'+escape(ref.fileName)+'</strong><p>PDF annotation · page '+ref.page+' · '+escape(ref.type)+'</p></li>').join("");printWindow.document.write('<!doctype html><html><head><meta charset="utf-8"><title>'+escape(note.title)+'</title><style>@page{margin:20mm}body{font:12pt/1.7 Georgia,serif;color:#211914;max-width:800px;margin:40px auto;padding:0 24px}h1{font-size:24pt;border-bottom:1px solid #362822;padding-bottom:12px}.meta{font:9pt Arial,sans-serif;color:#6b5a48;margin:12px 0 24px}.content{font:12pt/1.8 Arial,sans-serif}.content blockquote{border-left:3px solid #C28D39;padding-left:14px;color:#594a3b}.content mark{background:#f1d79c}h2,h3{font-family:Georgia,serif}li{margin:12px 0}li p{font:11pt/1.7 Arial,sans-serif;color:#594a3b}a{color:#710912}</style></head><body><h1>'+escape(note.title)+'</h1><div class="meta">Study Lab · '+new Date(note.updatedAt).toLocaleString()+' · '+note.tags.map(escape).join(" · ")+'</div><section class="content">'+parsed.body.innerHTML+'</section>'+(refs||pdfRefs?'<h2>Source references</h2><ol>'+refs+pdfRefs+'</ol>':"")+'</body></html>');printWindow.document.close();printWindow.focus();printWindow.print()};
 const exportNotes=async()=>{
  try{
   const pdfAnnotations=Object.fromEntries(files.map(file=>[file.path,annotationsByFile[file.id]??readAnnotations(file.path)]));
   const pdfStudyMetadata=Object.fromEntries(files.map(file=>[file.path,studyMetadataByFile[file.id]??readStudyMetadata(file.path)]));
   const localPDFs=await loadLocalPDFs();
   let knowledgeGraphPositions:Record<string,{x:number;y:number}>={};
   try{knowledgeGraphPositions=JSON.parse(localStorage.getItem("pdf-study-lab:knowledge-graph-positions:v1")??"{}")}catch{}
   const zip=new JSZip();
   const folders=data.folders??DEFAULT_VAULT_FOLDERS;
   const folderById=new Map(folders.map(folder=>[folder.id,folder]));
   const folderPathFor=(id:string,seen=new Set<string>()):string=>{
    const folder=folderById.get(id)??folderById.get(DEFAULT_FOLDER_BY_ROLE.evergreen);
    if(!folder)return "06 - Main Notes";
    if(seen.has(folder.id))return safeVaultFileName(folder.name);
    const next=new Set(seen);next.add(folder.id);
    return folder.parentId?folderPathFor(folder.parentId,next)+"/"+safeVaultFileName(folder.name):safeVaultFileName(folder.name);
   };
   folders.forEach(folder=>{zip.folder(folderPathFor(folder.id));});
   const usedMarkdownPaths=new Set<string>();
   const allocateMarkdownPath=(folderPath:string,title:string)=>{
    const base=safeVaultFileName(title);let filename=base,index=2,path=folderPath+"/"+filename+".md";
    while(usedMarkdownPaths.has(path)){filename=base+" ("+index+")";index++;path=folderPath+"/"+filename+".md";}
    usedMarkdownPaths.add(path);return path;
   };
   const notePaths=new Map<string,string>();
   for(const note of data.notes){
    const folderId=note.folderId??DEFAULT_FOLDER_BY_ROLE[note.role??"evergreen"];
    notePaths.set(note.id,allocateMarkdownPath(folderPathFor(folderId),note.title));
   }
   const bookPaths=new Map<string,string>();
   for(const book of allBooks)bookPaths.set(book.id,allocateMarkdownPath(folderPathFor(DEFAULT_FOLDER_BY_ROLE.source),book.title));
   const usedAttachmentPaths=new Set<string>();
   const vaultPdfPaths:Record<string,string>={};
   for(const file of files){
    setUploadMessage("Building vault · adding "+file.name);
    const base=safeVaultFileName(file.name);let filename=base,index=2,path="Attachments/"+filename;
    while(usedAttachmentPaths.has(path)){const extension=base.toLowerCase().endsWith(".pdf")?".pdf":"";const stem=extension?base.slice(0,-4):base;filename=stem+" ("+index+")"+extension;index++;path="Attachments/"+filename;}
    usedAttachmentPaths.add(path);
    const url=file.id.startsWith("local:")?localUrls[file.id]:"/pdfs/"+file.path.split("/").map(encodeURIComponent).join("/");
    if(!url)throw new Error("The local PDF "+file.name+" has not finished loading. Reopen the workspace and retry the export.");
    const response=await fetch(url);
    if(!response.ok)throw new Error("Could not include PDF "+file.name+" in the portable vault (HTTP "+response.status+").");
    zip.file(path,await response.blob(),{compression:"STORE"});
    vaultPdfPaths[file.id]=path;
   }
   const resolvePointer=(uri:string,label:string):string=>{
    const pointer=parsePointer(uri);
    if(!pointer)return uri;
    if(pointer.scheme==="note"){
     const targetPath=notePaths.get(pointer.noteId)??bookPaths.get(pointer.noteId);
     if(!targetPath)return uri;
     return targetPath.replace(/\.md$/,"")+(pointer.blockId?"#^"+pointer.blockId:"");
    }
    if(pointer.scheme==="pdf"){
     const targetPath=vaultPdfPaths[pointer.pdfId];
     return targetPath?targetPath+"#page="+pointer.page:uri;
    }
    return uri;
   };
   for(const note of data.notes){
    const role=note.role??"evergreen";
    const folderId=note.folderId??DEFAULT_FOLDER_BY_ROLE[role];
    const tags=(note.tagIds??[]).map(id=>data.notes.find(tag=>tag.id===id&&tag.role==="tag")).filter((tag):tag is StudyNote=>Boolean(tag));
    const body=htmlToMarkdown(note.content,resolvePointer);
    const metadata=[
     "---",
     "studyLabId: "+yamlQuote(note.id),
     "title: "+yamlQuote(note.title),
     "type: "+yamlQuote(role),
     "folder: "+yamlQuote(folderPathFor(folderId)),
     "tags:",
     ...(tags.length?tags.map(tag=>"  - "+yamlQuote(tag.title)):["  []"]),
     ...(note.status?["maturity: "+yamlQuote(note.status)]:[]),
     ...(role==="template"?["templateFor: "+yamlQuote(note.templateFor??"evergreen")]:[]),
     "createdAt: "+yamlQuote(new Date(note.createdAt).toISOString()),
     "updatedAt: "+yamlQuote(new Date(note.updatedAt).toISOString()),
     "---"
    ].join("\n");
    const tagLinks=tags.length?"\n\n## Topics\n\n"+tags.map(tag=>"- [["+((notePaths.get(tag.id)??tag.title).replace(/\.md$/,""))+"|"+tag.title+"]]") .join("\n"):"";
    zip.file(notePaths.get(note.id)!,metadata+"\n\n# "+note.title+"\n\n"+body+tagLinks+"\n");
   }
   for(const book of allBooks){
    const markdownPath=bookPaths.get(book.id)!;
    const metadata=["---","studyLabId: "+yamlQuote(book.id),"type: source-book","author: "+yamlQuote(book.author||"Unknown"),"language: "+yamlQuote(book.language),"source: "+yamlQuote(book.source),...(book.science?["science: "+yamlQuote(book.science)]:[]),...(book.subScience?["subScience: "+yamlQuote(book.subScience)]:[]),...(book.stage?["stage: "+yamlQuote(book.stage)]:[]),...(book.edition?["edition: "+yamlQuote(book.edition)]:[]),...(book.sourceUrl?["sourceUrl: "+yamlQuote(book.sourceUrl)]:[]),"---"].join("\n");
    const passagesMarkdown=book.passages.map((passage,index)=>"## Passage "+(index+1)+"\n\n"+passage.text+"\n\n^"+passage.id).join("\n\n");
    zip.file(markdownPath,metadata+"\n\n# "+book.title+"\n\n"+passagesMarkdown+"\n");
   }
   zip.file("README.md","# Study Lab · Obsidian-compatible vault\n\nThis archive contains ordinary Markdown notes, wikilinks, tag notes, index notes, source-book notes and PDF attachments. Open the extracted folder as a vault in Obsidian or another Markdown editor.\n\nThe six default folders separate rough notes, source material, tags, indexes, templates and main evergreen notes. Tags are notes linked from other notes; indexes are curated notes that you write and maintain.\n\nPDF files are in the Attachments folder. The app-specific .study-lab/workspace.json preserves Study Lab relationships, PDF annotation geometry, metadata and local-PDF restore information. Restore this ZIP in Study Lab to recover those annotations.\n\nThis is a portable snapshot, not live two-way sync with the browser database. Export again after making changes in Study Lab.\n");
   zip.file(".obsidian/app.json",JSON.stringify({newFileLocation:"folder",newFileFolderPath:folderPathFor(DEFAULT_FOLDER_BY_ROLE.evergreen),attachmentFolderPath:"Attachments",newLinkFormat:"absolute",useMarkdownLinks:false,alwaysUpdateLinks:true},null,2));
   zip.file(".obsidian/templates.json",JSON.stringify({folder:folderPathFor(DEFAULT_FOLDER_BY_ROLE.template)},null,2));
   const backup={schemaVersion:5,...data,pdfAnnotations,pdfStudyMetadata,graphPositions,knowledgeGraphPositions,localPDFs:localPDFs.map(pdf=>({id:pdf.id,name:pdf.name,addedAt:pdf.addedAt,archivePath:vaultPdfPaths["local:"+pdf.id]})),vaultPdfPaths};
   zip.file(".study-lab/workspace.json",JSON.stringify(backup,null,2));
   const blob=await zip.generateAsync({type:"blob",compression:"DEFLATE",compressionOptions:{level:5}});
   const url=URL.createObjectURL(blob),anchor=document.createElement("a");anchor.href=url;anchor.download="study-lab-obsidian-vault.zip";anchor.click();URL.revokeObjectURL(url);
   setUploadMessage("Portable Markdown vault exported · "+data.notes.length+" notes · "+allBooks.length+" source books · "+files.length+" PDFs. Extract the ZIP and open that folder as a vault in Obsidian.");
  }catch(error){window.alert(error instanceof Error?error.message:"Could not export the portable vault.")}
 };
 const restoreWorkspace=async(file:File)=>{
  try{
   let parsed:Partial<AppData>&{pdfAnnotations?:Record<string,PDFAnnotation[]>;pdfStudyMetadata?:Record<string,PDFStudyMetadata>;graphPositions?:Record<string,{x:number;y:number}>;knowledgeGraphPositions?:Record<string,{x:number;y:number}>;localPDFs?:{id:string;name:string;addedAt?:number;archivePath?:string}[];vaultPdfPaths?:Record<string,string>;folders?:VaultFolder[]};
   let archive:JSZip|null=null;
   if(file.name.toLowerCase().endsWith(".zip")||file.type==="application/zip"){
    archive=await JSZip.loadAsync(file);
    const workspaceFile=archive.file(".study-lab/workspace.json")??archive.file("workspace.json");
    if(!workspaceFile)throw new Error("This ZIP does not contain a Study Lab workspace.json file.");
    parsed=JSON.parse(await workspaceFile.async("text"));
   }else parsed=JSON.parse(await file.text());
   if(!Array.isArray(parsed.books)||!Array.isArray(parsed.notes))throw new Error("This is not a Study Lab workspace backup.");
   if(!window.confirm("Restore this workspace backup? Existing notes and books will be replaced. Export your current workspace first if you need to keep it."))return;
   setData(normalizeVaultData({books:parsed.books as TextBook[],notes:parsed.notes as StudyNote[],connections:parsed.connections??[],folders:parsed.folders}));
   if(parsed.pdfAnnotations){
    for(const [path,list] of Object.entries(parsed.pdfAnnotations))localStorage.setItem(annotationKey(path),JSON.stringify(migrateAnnotations(list)));
    const restored=Object.fromEntries(files.map(file=>{const list=parsed.pdfAnnotations?.[file.path];const migrated=Array.isArray(list)?migrateAnnotations(list):readAnnotations(file.path);return [file.id,migrated]}));
    setAnnotationsByFile(restored);
   }
   if(parsed.pdfStudyMetadata){
    for(const [path,meta] of Object.entries(parsed.pdfStudyMetadata))localStorage.setItem(studyMetadataKey(path),JSON.stringify(meta));
    setStudyMetadataByFile(Object.fromEntries(files.map(file=>[file.id,parsed.pdfStudyMetadata?.[file.path]??readStudyMetadata(file.path)])));
   }
   if(archive&&parsed.localPDFs?.length){
    const additions:PDFEntry[]=[];const urls:Record<string,string>={};
    for(const meta of parsed.localPDFs){const entry=archive.file(meta.archivePath??"pdfs/"+meta.id+".pdf");if(!entry)continue;const blob=await entry.async("blob");await saveLocalPDF({id:meta.id,name:meta.name,blob,addedAt:meta.addedAt??Date.now()});const id="local:"+meta.id;additions.push({id,path:id,name:meta.name,kind:"pdf"});urls[id]=URL.createObjectURL(blob)}
    setFiles(current=>[...current.filter(file=>!additions.some(item=>item.id===file.id)),...additions]);setLocalUrls(current=>({...current,...urls}));
   }
   setGraphPositions(parsed.graphPositions??{});if(parsed.knowledgeGraphPositions)localStorage.setItem("pdf-study-lab:knowledge-graph-positions:v1",JSON.stringify(parsed.knowledgeGraphPositions));setSelectedNote("");setSelectedSource("");setMode("library");
  }catch(error){window.alert(error instanceof Error?error.message:"Could not read this backup.")}
 };

 return <main className="app-shell knowledge-shell">
  <aside className="app-ribbon" aria-label="Workspace ribbon">
   <div className="ribbon-brand" title="Study Lab"><BookOpen size={25}/></div>
   <nav className="ribbon-nav" aria-label="Main navigation">
    {(["study","library","graph","search"] as const).map(m=><button key={m} type="button" className={mode===m?"active":""} onClick={()=>setMode(m)} title={m[0]!.toUpperCase()+m.slice(1)} aria-label={m}>{m==="study"?<NotebookPen/>:m==="library"?<Library/>:m==="graph"?<Network/>:<Search/>}</button>)}
   </nav>
   <div className="ribbon-divider"/>
   <button type="button" className={showVault?"active":""} onClick={()=>setShowVault(value=>!value)} title={showVault?"Hide Vault":"Show Vault"} aria-label="Toggle Vault">{showVault?<PanelLeftClose/>:<PanelLeftOpen/>}</button>
   <div className="ribbon-spacer"/>
   <label className="ribbon-action" title="Add PDFs" aria-label="Add PDFs"><Upload/><input type="file" accept="application/pdf,.pdf" multiple onChange={event=>void upload(event)} hidden/></label>
   <button type="button" className="ribbon-action" onClick={()=>setShowImporter(true)} title="Import text" aria-label="Import text"><Plus/></button>
   <button type="button" className="ribbon-action" onClick={exportNotes} title="Export a portable Obsidian-compatible Markdown vault with PDFs and Study Lab annotations" aria-label="Export Markdown vault"><Download/></button>
   <label className="ribbon-action" title="Restore a Study Lab backup or exported Markdown vault" aria-label="Restore workspace"><History/><input type="file" accept=".zip,.json,application/zip,application/json" hidden onChange={e=>{const file=e.target.files?.[0];if(file)void restoreWorkspace(file);e.currentTarget.value="";}}/></label>
  </aside>
  <div className="app-content">
   {uploadMessage&&<div className="upload-status" role="status">{uploadMessage}</div>}
  {mode==="library"&&<section className="library-page">
   <div className="page-heading"><div><p className="eyebrow">YOUR COLLECTION</p><h1>Library</h1><p>Your books and PDFs, organised in one local library. Uploaded PDFs are saved in this browser.</p></div><button className="primary-action" onClick={()=>setShowImporter(true)}><Plus size={15}/> Add a text</button></div>
   <div className="library-filters"><input value={libraryQuery} onChange={e=>setLibraryQuery(e.target.value)} placeholder="Search books and PDFs…"/><select value={libraryLanguage} onChange={e=>setLibraryLanguage(e.target.value)}><option value="all">All languages</option><option value="ar">Arabic</option><option value="en">English</option></select><select value={librarySource} onChange={e=>setLibrarySource(e.target.value)}><option value="all">All sources</option><option value="personal">Personal imports</option>{Array.from(new Set(allBooks.map(book=>book.source).filter(source=>source!=="personal"))).map(source=><option key={source} value={source}>{source}</option>)}</select><select value={libraryScience} onChange={e=>setLibraryScience(e.target.value)}><option value="all">All sciences</option>{scienceOptions.map(s=><option key={s} value={s}>{s}</option>)}</select><select value={libraryStage} onChange={e=>setLibraryStage(e.target.value)}><option value="all">All stages</option>{stageOptions.map(s=><option key={s} value={s}>{s}</option>)}</select></div><div className="library-grid">{filteredLibraryBooks.map(b=><button className="library-card" key={b.id} onClick={()=>{setSelectedSource(b.id);setMode("study")}}><BookOpen/><strong>{b.title}</strong><span>{b.author||"Unknown author"} · {b.passages.length} passages</span><small>{[b.science,b.subScience,b.stage,b.language.toUpperCase(),b.source,b.edition].filter(Boolean).join(" · ")}</small></button>)}{filteredLibraryFiles.map(f=><button className="library-card" key={f.id} onClick={()=>{setSelectedSource(f.id);setMode("study")}}><FileText/><strong>{f.name}</strong><span>{f.path}</span><small>PDF source</small></button>)}</div>
   {!filteredLibraryBooks.length&&!filteredLibraryFiles.length&&<p className="empty">{allBooks.length||files.length?"No books or PDFs match these filters.":"Your library is empty. Upload PDFs or import structured text to get started."}</p>}
  </section>}
  {mode==="study"&&<section className={showVault?"study-workspace":"study-workspace vault-collapsed"}>
   {showVault&&<aside className="study-sidebar">
    <div className="sidebar-heading"><span>MY VAULT</span><div className="vault-actions"><button onClick={createVaultFolder} title="Create a folder"><FolderPlus size={16}/></button><button onClick={()=>createNote()} title="New evergreen note"><Plus size={16}/></button><button onClick={()=>setShowVault(false)} title="Hide Vault"><X size={16}/></button></div></div>
    <input className="library-search" placeholder="Search all notes and tags…" value={search} onChange={e=>setSearch(e.target.value)}/>
    <div className="vault-folder-list">{(data.folders??DEFAULT_VAULT_FOLDERS).map(folder=>{
     const folderNotes=visibleNoteRows.filter(({note})=>(note.folderId??DEFAULT_FOLDER_BY_ROLE[note.role??"evergreen"])===folder.id);
     const count=data.notes.filter(note=>(note.folderId??DEFAULT_FOLDER_BY_ROLE[note.role??"evergreen"])===folder.id).length;
     const role=folder.role??"evergreen";
     return <section className="vault-folder" key={folder.id}>
      <div className="vault-folder-heading"><Folder size={15}/><span>{folder.name}</span><small>{count}</small><button type="button" onClick={()=>createNote(undefined,role,folder.id)} title={"New note in "+folder.name}><Plus size={14}/></button></div>
      <div className="vault-folder-notes">{folderNotes.map(({note,depth})=><button key={note.id} style={{paddingLeft:8+depth*13}} className={selectedNote===note.id?"note-row selected":"note-row"} onClick={()=>setSelectedNote(note.id)}><NotebookPen size={13}/><span>{note.title}</span>{note.role==="tag"&&<Tag size={11}/>}</button>)}</div>
     </section>;
    })}</div>
    <div className="sidebar-section">BOOKS & PDFs · SOURCE MATERIAL · {allBooks.length+files.length}</div>
    {allBooks.map(b=><button key={b.id} className={selectedSource===b.id?"note-row selected":"note-row"} onClick={()=>setSelectedSource(b.id)}><BookOpen size={14}/><span>{b.title}</span></button>)}
    {files.map(f=><button key={f.id} className={selectedSource===f.id?"note-row selected":"note-row"} onClick={()=>setSelectedSource(f.id)}><FileText size={16}/><span>{f.name}</span></button>)}
   </aside>}
   <section className="study-main">
    <div className="study-toolbar"><div><span className="eyebrow">STUDY DESK</span><strong>{selectedBook?.title??selectedFile?.name??"Choose a source"}</strong></div><div className="toolbar-actions"><button onClick={()=>setShowVault(v=>!v)} title={showVault?"Hide Vault":"Show Vault"}>{showVault?<PanelLeftClose size={18}/>:<PanelLeftOpen size={18}/>}<span>Vault</span></button><button onClick={()=>setSplit(v=>!v)} title="Toggle notebook side pane">{split?<PanelRightClose size={18}/>:<PanelRightOpen size={18}/>}<span>{split?"Hide notebook":"Notebook"}</span></button><button onClick={()=>createNote()} title="New main note"><Plus size={18}/><span>New note</span></button><button onClick={()=>createNote(undefined,"source")} title="New source-material note"><BookOpen size={18}/><span>Source note</span></button></div></div>
    <div className={split?"split-panes":"split-panes single-pane"}>
     <section className="source-pane"><div className="pane-heading"><span>ORIGINAL SOURCE</span><BookOpen size={14}/></div>
      {selectedBook?<div className="matn-scroll" dir="auto"><h2 className={selectedBook.language==="ar"?"arabic-text":""}>{selectedBook.title}</h2>{selectedBook.author&&<p className="source-author">{selectedBook.author}</p>}<div className="source-details">{[selectedBook.science,selectedBook.subScience,selectedBook.stage,selectedBook.source,selectedBook.edition,selectedBook.publisher,selectedBook.year,selectedBook.volume?`Vol. ${selectedBook.volume}`:""].filter(Boolean).join(" · ")}</div>{selectedBook.sourceUrl&&<a className="source-origin" href={selectedBook.sourceUrl} target="_blank" rel="noreferrer">Open original {selectedBook.source} edition ↗</a>}{passages.map((p,i)=>{const uri=notePointer(selectedBook!.id,p.id),mentions=backlinksFor(uri);return <article className="passage" id={"passage-"+p.id} key={p.id}><div className="passage-actions"><span>{i+1}</span><button type="button" title="Copy permanent passage pointer" onClick={async()=>{registerPointer(uri,"Passage · "+selectedBook!.title,p.text);try{await navigator.clipboard.writeText(uri)}catch{window.prompt("Copy passage pointer",uri)}}}><Link2 size={13}/></button><button type="button" title="Add this passage to a study note" onClick={()=>embedPointer(uri,"Passage · "+selectedBook!.title,p.text)}><NotebookPen size={12}/></button></div><p dir="auto" className={selectedBook.language==="ar"?"arabic-text":""}>{p.text}</p>{mentions.length>0&&<div className="passage-backlinks"><strong>LINKED MENTIONS</strong>{mentions.map(source=><button type="button" key={source} onClick={()=>openKnowledgePointer(source)}>{pointerLabelFor(source)}</button>)}</div>}</article>})}</div>:selectedFile?<div className="pdf-pane"><PDFAnnotationPanel key={selectedFile.id} pdfId={selectedFile.id} pdfUrl={selectedFile.id.startsWith("local:")?localUrls[selectedFile.id]??"":"/pdfs/"+selectedFile.path.split("/").map(encodeURIComponent).join("/")} pdfFilename={selectedFile.name} annotations={annotations} onAddAnnotation={addAnnotation} onUpdateAnnotation={updateAnnotation} onDeleteAnnotation={deleteAnnotation} onUndoAnnotation={()=>saveAnnotations(annotations.slice(0,-1))} onClearAnnotations={()=>saveAnnotations([])} onOpenPin={openPin} onRegisterPointer={registerPointer} onEmbedPointer={embedPointer} onOpenPointer={openKnowledgePointer} focusPointer={focusPointer} focusPage={focusPdfPage} pointerBacklinks={pointerBacklinksForPdf(selectedFile).map(uri=>({uri,label:pointerLabelFor(uri)}))} studyMetadata={studyMetadataByFile[selectedSource]??EMPTY_PDF_STUDY_METADATA} onStudyMetadataChange={saveStudyMetadata}/></div>:<div className="empty-view"><BookOpen size={36}/><p>Select a source from the sidebar, upload a PDF, or import text.</p></div>}
     </section>
     {split&&<section className="notebook-pane"><div className="pane-heading"><span>PERSONAL NOTEBOOK</span><NotebookPen size={14}/></div>{activeNote?<div className="note-editor"><div className="note-title-row"><input className="note-title-input" value={activeNote.title} onChange={e=>updateActive({title:e.target.value})} placeholder="Note title"/><button className="export-note" title="Copy permanent note pointer" onClick={async()=>{const uri=notePointer(activeNote.id);try{await navigator.clipboard.writeText(uri)}catch{window.prompt("Copy note pointer",uri)}}}><Link2 size={15}/></button><button className="export-note" title="Create a nested subnote" onClick={()=>createNote(activeNote.id)}><BookMarked size={15}/></button><button className="export-note" title="Print or save note as PDF" onClick={()=>exportNotePdf(activeNote)}><Download size={15}/></button><button className="export-note" title="Save a note version" onClick={snapshotActive}><History size={15}/></button><button className="export-note" title="Save this note as a reusable template" onClick={saveAsTemplate}><BookOpenText size={15}/></button><button className="delete-note" title="Delete note" onClick={deleteNote}><X size={15}/></button></div><div className="note-meta">{(activeNote.role??"evergreen").toLocaleUpperCase()} NOTE · {(data.folders??DEFAULT_VAULT_FOLDERS).find(folder=>folder.id===activeNote.folderId)?.name??"Vault"} · Autosaved locally · {pointerBacklinksForNote(activeNote).length} linked mentions{activeNote.pinNumber?" · PDF pin #"+activeNote.pinNumber:""}{activeNote.status?" · "+activeNote.status:""}</div>{showHistory&&<div className="note-history"><strong>SAVED VERSIONS</strong>{(activeNote.revisions??[]).length?(activeNote.revisions??[]).map(revision=><div key={revision.id}><span>{new Date(revision.savedAt).toLocaleString()} · {revision.title}</span><button onClick={()=>restoreRevision(revision)}>Restore</button></div>):<span className="note-meta">No saved versions yet.</span>}</div>}<div className="note-structure-controls">
     <label>FOLDER<select value={activeNote.folderId??DEFAULT_FOLDER_BY_ROLE[activeNote.role??"evergreen"]} onChange={event=>{const folder=(data.folders??DEFAULT_VAULT_FOLDERS).find(item=>item.id===event.target.value);updateActive({folderId:event.target.value,role:folder?.role??activeNote.role??"evergreen"});}}>{(data.folders??DEFAULT_VAULT_FOLDERS).map(folder=><option key={folder.id} value={folder.id}>{folder.name}</option>)}</select></label>
     {activeNote.role!=="template"&&<label>APPLY TEMPLATE<select value="" onChange={event=>{const template=data.notes.find(note=>note.id===event.target.value&&note.role==="template");if(template)updateActive({content:template.content});event.currentTarget.value="";}}><option value="">Choose a template…</option>{data.notes.filter(note=>note.role==="template"&&(!note.templateFor||note.templateFor===(activeNote.role??"evergreen"))).map(template=><option key={template.id} value={template.id}>{template.title}</option>)}</select></label>}
     {activeNote.role==="evergreen"&&<label>MATURITY<select value={activeNote.status??"baby"} onChange={event=>updateActive({status:event.target.value as "baby"|"child"|"adult"})}><option value="baby">Baby · new / rough</option><option value="child">Child · developing</option><option value="adult">Adult · mature</option></select></label>}
     {activeNote.role==="template"&&<label>FOR NOTE TYPE<select value={activeNote.templateFor??"evergreen"} onChange={event=>updateActive({templateFor:event.target.value as Exclude<NoteRole,"template">})}><option value="evergreen">Main / evergreen note</option><option value="source">Source note</option><option value="rough">Rough note</option><option value="index">Index</option><option value="tag">Tag note</option></select></label>}
    </div>
    {activeNote.role!=="tag"&&activeNote.role!=="template"&&<div className="note-tags-panel"><div className="note-tags-heading"><strong>TAG NOTES</strong><div><select value="" aria-label="Add an existing tag note" onChange={event=>{if(event.target.value)updateActive({tagIds:Array.from(new Set([...(activeNote.tagIds??[]),event.target.value]))});event.currentTarget.value="";}}><option value="">Add existing tag…</option>{data.notes.filter(note=>note.role==="tag").map(tag=><option key={tag.id} value={tag.id} disabled={(activeNote.tagIds??[]).includes(tag.id)}>{tag.title}</option>)}</select><button type="button" onClick={createTagForActive}><Plus size={13}/> New tag</button></div></div><div className="note-tag-chips">{(activeNote.tagIds??[]).map(id=>data.notes.find(note=>note.id===id&&note.role==="tag")).filter((tag):tag is StudyNote=>Boolean(tag)).map(tag=><span key={tag.id}><button type="button" onClick={()=>openKnowledgePointer(notePointer(tag.id))}><Tag size={12}/>{tag.title}</button><button type="button" aria-label={"Remove tag "+tag.title} onClick={()=>updateActive({tagIds:(activeNote.tagIds??[]).filter(id=>id!==tag.id)})}>×</button></span>)}{!(activeNote.tagIds??[]).length&&<small>Tags are reusable notes. Create one once, then attach it to any number of notes.</small>}</div></div>}
    <label className="tag-editor-label">KEYWORDS (OPTIONAL)<input className="tag-editor-input" value={activeNote.tags.join(", ")} onChange={e=>updateActive({tags:Array.from(new Set(e.target.value.split(",").map(t=>t.trim()).filter(Boolean)))})} placeholder="Additional search keywords"/></label><RichNoteEditor noteId={activeNote.id} content={activeNote.content} onChange={html=>updateActive({content:html})} pointerTargets={pointerTargets} onCreateReference={createKnowledgeLink} onOpenPointer={openKnowledgePointer} pendingEmbed={pendingNoteEmbed} onEmbedConsumed={()=>setPendingNoteEmbed(null)} onFocusBlockConsumed={()=>setFocusNoteBlock(null)} focusBlockId={focusNoteBlock}/><div className="linked-section"><strong>{activeNote.role==="tag"?"NOTES USING THIS TAG":activeNote.role==="index"?"LINKED NOTES / INDEX REFERENCES":"BACKLINKS / LINKED MENTIONS"}</strong>{pointerBacklinksForNote(activeNote).length?pointerBacklinksForNote(activeNote).map(uri=>{const target=pointerTargets.find(item=>item.uri===uri);return <button key={uri} type="button" onClick={()=>openKnowledgePointer(uri)} className="linked-note"><Link2 size={12}/>{target?.label??pointerLabel(parsePointer(uri)!)}</button>}):<span className="note-meta">Nothing links here yet. Type [[ in this note, search for a source, then press Enter. You can also use Add to note from a book passage or PDF page.</span>}<strong>CHILD NOTES</strong>{data.notes.filter(note=>note.parentId===activeNote.id).map(note=><button key={note.id} type="button" onClick={()=>setSelectedNote(note.id)} className="linked-note"><BookMarked size={12}/>{note.title}</button>)}</div></div>:<div className="empty-view"><NotebookPen size={36}/><p>Select a note or create one to begin writing.</p><button className="primary-action" onClick={()=>createNote()}><Plus size={14}/> Create note</button></div>}</section>}
    </div>
   </section>
  </section>}
  {mode==="graph"&&<section className="graph-page">
   <div className="page-heading"><div><p className="eyebrow">YOUR KNOWLEDGE NETWORK</p><h1>Graph view</h1><p>By default this shows only sources that participate in a reference you created. Unlinked books and PDFs stay out of the way. Expand document structure when you want to browse everything.</p></div></div>
   <div className="graph-filter"><Search size={15}/><input value={search} onChange={event=>setSearch(event.target.value)} placeholder="Filter by PDF title, annotation, note, passage or tag…"/></div>
   <details className="graph-explainer">
    <summary>How to read this graph</summary>
    <div className="graph-explainer-grid">
     <div><strong>Nodes = actual sources or source fragments</strong><p>A note, a note paragraph, a PDF, a quote selection, a crop, a PDF mark, a book passage, or a media timestamp is its own node.</p></div>
     <div><strong>Lines = links you created</strong><p>A line means one source explicitly points to another. Being inside the same book or PDF does not automatically connect two items in the default view.</p></div>
     <div><strong>Isolated books are normal</strong><p>An unlinked book is hidden in the default view. It appears when one of its passages is linked, or when you expand document structure.</p></div>
     <div><strong>How to use it</strong><p>In a note, type [[ and choose a source. That creates the relationship. Unlinked sources remain hidden until they are part of a reference. Switch to “Show document structure” to browse every book, passage and annotation.</p></div>
    </div>
   </details>
   <KnowledgeGraph nodes={graphNodes} edges={graphEdges} structureEdges={graphStructureEdges} onOpen={openKnowledgePointer}/>
  </section>}
  {mode==="search"&&<section className="search-page"><div className="page-heading"><div><p className="eyebrow">GLOBAL SEARCH</p><h1>Search your knowledge</h1><p>Search notes, tags, book metadata, imported passages and searchable PDF annotation text.</p></div></div><div className="global-search"><Search size={20}/><input autoFocus value={search} onChange={e=>setSearch(e.target.value)} placeholder="Search Arabic or English…"/></div><div className="search-results">{data.notes.filter(n=>!search||normalizeArabic(n.title+" "+n.content+" "+n.tags.join(" ")).includes(normalizeArabic(search))).map(n=><button key={n.id} onClick={()=>{setSelectedNote(n.id);setMode("study")}}><NotebookPen size={16}/><span><strong>{n.title}</strong><small>{n.content.slice(0,180)}</small></span></button>)}{allBooks.filter(b=>search&&normalizeArabic([b.title,b.author,b.source,b.edition??"",b.publisher??"",b.year??""].join(" ")).includes(normalizeArabic(search))).map(b=><button key={"book:"+b.id} onClick={()=>{setSelectedSource(b.id);setMode("study")}}><BookOpen size={16}/><span><strong>{b.title}</strong><small>{[b.author,b.edition,b.publisher,b.year].filter(Boolean).join(" · ")}</small></span></button>)}{allBooks.flatMap(b=>b.passages.filter(p=>search&&normalizeArabic(p.text).includes(normalizeArabic(search))).map(p=><button key={p.id} onClick={()=>{setSelectedSource(b.id);setMode("study")}}><BookOpen size={16}/><span><strong>{b.title}</strong><small>{p.text.slice(0,180)}</small></span></button>))}{pdfAnnotationResults.map(({file,annotation})=><button key={file.id+annotation.id} onClick={()=>{setSelectedSource(file.id);setSelectedNote("");setFocusPdfPage(annotation.page);setMode("study")}}><FileText size={16}/><span><strong>{file.name} · page {annotation.page}</strong><small>{("text" in annotation?annotation.text:annotation.meaning?.label??annotation.type)} · PDF annotation</small></span></button>)}</div></section>}
  {showImporter&&<div className="modal-backdrop" onClick={()=>setShowImporter(false)}><div className="import-modal" onClick={e=>e.stopPropagation()}><div className="modal-heading"><h2>Import a text</h2><button onClick={()=>setShowImporter(false)}><X size={18}/></button></div><p>Import a .txt/.md/.html/.json/.epub book, paste text, Each paragraph becomes a navigable passage.</p><label className="import-file-label">IMPORT FILE<input type="file" accept=".txt,.md,.json,.html,.htm,.epub,text/plain,application/json,text/html,application/epub+zip" onChange={e=>{const file=e.target.files?.[0];if(file)void loadTextFile(file)}}/></label><input value={importTitle} onChange={e=>setImportTitle(e.target.value)} placeholder="Book title"/><input value={importAuthor} onChange={e=>setImportAuthor(e.target.value)} placeholder="Author (optional)"/><div className="import-metadata-grid"><select value={importLanguage} onChange={e=>setImportLanguage(e.target.value as "auto"|"ar"|"en")}><option value="auto">Detect language</option><option value="ar">Arabic</option><option value="en">English</option></select><input value={importSource} onChange={e=>setImportSource(e.target.value)} placeholder="Source / provenance (optional)"/><input value={importEdition} onChange={e=>setImportEdition(e.target.value)} placeholder="Edition"/><input value={importPublisher} onChange={e=>setImportPublisher(e.target.value)} placeholder="Publisher"/><input value={importYear} onChange={e=>setImportYear(e.target.value)} placeholder="Publication year"/><input value={importVolume} onChange={e=>setImportVolume(e.target.value)} placeholder="Volume (optional)"/><input value={importScience} onChange={e=>setImportScience(e.target.value)} placeholder="Science (e.g. Aqidah)"/><input value={importSubScience} onChange={e=>setImportSubScience(e.target.value)} placeholder="Sub-science (optional)"/><input value={importStage} onChange={e=>setImportStage(e.target.value)} placeholder="Study stage (optional)"/><input className="metadata-wide" value={importSourceUrl} onChange={e=>setImportSourceUrl(e.target.value)} placeholder="Source URL (optional)"/></div><textarea value={importText} onChange={e=>setImportText(e.target.value)} placeholder="Paste Arabic or English text here…"/><button className="primary-action" onClick={importBook} disabled={!importTitle.trim()||!importText.trim()}>Import into library</button></div></div>}
  </div>
 </main>
}
export default App;
