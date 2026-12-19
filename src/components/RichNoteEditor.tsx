import React,{useCallback,useEffect,useMemo,useRef,useState} from "react";
import {Extension,Node,mergeAttributes} from "@tiptap/core";
import {EditorContent,NodeViewWrapper,ReactNodeViewRenderer,useEditor,type NodeViewProps} from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import Highlight from "@tiptap/extension-highlight";
import {Bold,Italic,Underline as UnderlineIcon,Highlighter,List,ListOrdered,Heading2,Quote,Undo2,Redo2,ImagePlus,Link2,Eye,Paperclip} from "lucide-react";
import {notePointer} from "../utils/pointers";

export type PointerTarget={uri:string;label:string;previewText?:string;previewImage?:string};
export type PendingPointerEmbed={id:string;uri:string;label:string;previewText?:string;previewImage?:string};
type Suggestion={from:number;to:number;query:string;embed:boolean};

type Props={
 noteId:string;
 content:string;
 onChange:(html:string)=>void;
 pointerTargets:PointerTarget[];
 onOpenPointer:(uri:string)=>void;
 onCreateReference:(sourceUri:string,targetUri:string)=>void;
 pendingEmbed?:PendingPointerEmbed|null;
 focusBlockId?:string|null;
 onFocusBlockConsumed?:()=>void;
 onEmbedConsumed?:()=>void;
};

function StudyImageView({node,updateAttributes,selected}:NodeViewProps){
 const resize=useRef<{x:number;width:number}|null>(null);
 const width=Number(node.attrs.width)||480;
 return <NodeViewWrapper className="study-image-node" style={{display:"block",maxWidth:"100%",width:"fit-content",position:"relative",margin:"12px 0"}}>
  <img src={String(node.attrs.src||"")} alt={String(node.attrs.alt||"Study image")} draggable={false} style={{display:"block",width:Math.min(width,900)+"px",maxWidth:"100%",height:"auto",border:selected?"1px solid #b78b4b":"1px solid transparent",borderRadius:4}}/>
  <button type="button" contentEditable={false} title="Drag to resize image" onPointerDown={event=>{event.preventDefault();event.stopPropagation();resize.current={x:event.clientX,width};event.currentTarget.setPointerCapture(event.pointerId)}} onPointerMove={event=>{if(!resize.current)return;const next=Math.max(90,Math.min(1200,resize.current.width+event.clientX-resize.current.x));updateAttributes({width:next})}} onPointerUp={()=>{resize.current=null}} onPointerCancel={()=>{resize.current=null}} style={{position:"absolute",right:3,bottom:3,width:18,height:18,border:"1px solid #87683e",borderRadius:3,background:"#f2e7d5",cursor:"nwse-resize",padding:0}}/>
 </NodeViewWrapper>;
}

const StudyImage=Node.create({
 name:"studyImage",group:"block",atom:true,draggable:true,
 addAttributes(){return{src:{default:null},alt:{default:"Study image"},width:{default:480}}},
 parseHTML(){return[{tag:"img[data-study-image]"}]},
 renderHTML({HTMLAttributes}){return["img",mergeAttributes(HTMLAttributes,{"data-study-image":"true",style:"width:"+Number(HTMLAttributes.width||480)+"px;max-width:100%;height:auto"})]},
 addNodeView(){return ReactNodeViewRenderer(StudyImageView)}
});

function PointerLinkView({node,selected}:NodeViewProps){
 const uri=String(node.attrs.uri||""),label=String(node.attrs.label||uri),embed=Boolean(node.attrs.embed);
 const previewText=String(node.attrs.previewText||""),previewImage=String(node.attrs.previewImage||"");
 return <NodeViewWrapper as="span" className={embed?"pointer-embed-node":"pointer-inline-node"} data-pointer-link="true" data-pointer-uri={uri} data-embed={embed?"true":"false"} style={{display:embed?"block":"inline",verticalAlign:"baseline",margin:embed?"12px 0":"0 2px",outline:selected?"1px solid #c28d39":"none",borderRadius:5}}>
  {embed?<span className="pointer-embed-card">
   <span className="pointer-embed-heading"><Paperclip size={12}/>{label}</span>
   {previewImage&&<img className="pointer-embed-image" src={previewImage} alt={label+" crop preview"} draggable={false}/>}
   {previewText&&<span className="pointer-embed-quote">{previewText}</span>}
   <span className="pointer-embed-uri">{uri}</span>
  </span>:<span className="pointer-inline-link" data-pointer-uri={uri}>{label}</span>}
 </NodeViewWrapper>;
}

const PointerLink=Node.create({
 name:"pointerLink",inline:true,group:"inline",atom:true,selectable:true,draggable:true,
 addAttributes(){return{
  uri:{default:null},label:{default:"Source"},embed:{default:false},previewText:{default:""},previewImage:{default:""}
 }},
 parseHTML(){return[{tag:"span[data-pointer-link='true']"}]},
 renderHTML({HTMLAttributes}) {
  const embed=HTMLAttributes.embed===true||HTMLAttributes.embed==="true";
  const children:unknown[]=[];
  if(embed){
   children.push(["span",{class:"pointer-embed-heading"},String(HTMLAttributes.label||"Source")]);
   if(HTMLAttributes.previewImage)children.push(["img",{class:"pointer-embed-image",src:HTMLAttributes.previewImage,alt:String(HTMLAttributes.label||"Source crop")}]);
   if(HTMLAttributes.previewText)children.push(["span",{class:"pointer-embed-quote"},String(HTMLAttributes.previewText)]);
   children.push(["span",{class:"pointer-embed-uri"},String(HTMLAttributes.uri||"")]);
  }else children.push(String(HTMLAttributes.label||HTMLAttributes.uri||"Source"));
  return["span",mergeAttributes(HTMLAttributes,{"data-pointer-link":"true","data-pointer-uri":HTMLAttributes.uri,"data-embed":embed?"true":"false","class":embed?"pointer-embed-card":"pointer-inline-link"}),...children] as never;
 },
 addNodeView(){return ReactNodeViewRenderer(PointerLinkView)}
});

const NoteBlockIds=Extension.create({
 name:"noteBlockIds",
 addGlobalAttributes(){
  return[{types:["paragraph","heading","blockquote","listItem"],attributes:{
   blockId:{default:null,parseHTML:element=>element.getAttribute("data-block-id"),renderHTML:attributes=>attributes.blockId?{"data-block-id":attributes.blockId}:{}}
  }}];
 }
});

function ensureBlockIds(editor:ReturnType<typeof useEditor>){
 if(!editor)return;
 let transaction=editor.state.tr,changed=false;
 editor.state.doc.descendants((node,pos)=>{
  if(["paragraph","heading","blockquote","listItem"].includes(node.type.name)&&!node.attrs.blockId){
   transaction=transaction.setNodeMarkup(pos,undefined,{...node.attrs,blockId:crypto.randomUUID()});changed=true;
  }
 });
 if(changed)editor.view.dispatch(transaction);
}

function matchingTargets(targets:PointerTarget[],query:string){
 const q=query.trim().toLocaleLowerCase();
 return targets.filter(target=>!q||target.label.toLocaleLowerCase().includes(q)||target.uri.toLocaleLowerCase().includes(q)||(target.previewText??"").toLocaleLowerCase().includes(q)).slice(0,12);
}

export function RichNoteEditor({noteId,content,onChange,pointerTargets,onOpenPointer,onCreateReference,pendingEmbed,focusBlockId,onFocusBlockConsumed,onEmbedConsumed}:Props){
 const imageInput=useRef<HTMLInputElement|null>(null);
 const [suggestion,setSuggestion]=useState<Suggestion|null>(null);
 const [activeMenuIndex,setActiveMenuIndex]=useState(0);
 const editorRef=useRef<ReturnType<typeof useEditor>>(null);

 const updateSuggestion=useCallback((editor:NonNullable<ReturnType<typeof useEditor>>)=>{
  const selection=editor.state.selection;
  if(!selection.empty){setSuggestion(null);return}
  const before=selection.$from.parent.textBetween(0,selection.$from.parentOffset,"\n"," ");
  const match=/(!?)\[\[([^\]]*)$/.exec(before);
  if(!match){setSuggestion(null);return}
  setSuggestion({from:selection.from-match[0].length,to:selection.from,query:match[2]??"",embed:match[1]==="!"});
  setActiveMenuIndex(0);
 },[]);

 const editor=useEditor({
  extensions:[StarterKit.configure({link:{openOnClick:false,autolink:true,linkOnPaste:true}}),Highlight,StudyImage,PointerLink,NoteBlockIds],
  content,
  immediatelyRender:false,
  editorProps:{attributes:{class:"tiptap-content",dir:"auto",spellcheck:"true","aria-label":"Study note editor"}},
  onCreate:({editor})=>{requestAnimationFrame(()=>ensureBlockIds(editor))},
  onUpdate:({editor})=>{onChange(editor.getHTML());updateSuggestion(editor)},
  onSelectionUpdate:({editor})=>updateSuggestion(editor),
 });
 editorRef.current=editor;
 useEffect(()=>{if(editor&&editor.getHTML()!==content)editor.commands.setContent(content,{emitUpdate:false})},[editor,content]);
 useEffect(()=>{if(editor)ensureBlockIds(editor)},[editor]);
 const filteredTargets=useMemo(()=>matchingTargets(pointerTargets,suggestion?.query??""),[pointerTargets,suggestion?.query]);

 const insertImage=async(file:File)=>{
  if(!editor)return;
  if(file.size>8*1024*1024){window.alert("Choose an image under 8 MB.");return}
  try{
   const bitmap=await createImageBitmap(file),scale=Math.min(1,1800/Math.max(bitmap.width,bitmap.height));
   const canvas=document.createElement("canvas");canvas.width=Math.max(1,Math.round(bitmap.width*scale));canvas.height=Math.max(1,Math.round(bitmap.height*scale));
   const context=canvas.getContext("2d");if(!context)throw new Error("Image processing is unavailable.");
   context.drawImage(bitmap,0,0,canvas.width,canvas.height);bitmap.close();
   const src=canvas.toDataURL("image/jpeg",.84);
   editor.chain().focus().insertContent({type:"studyImage",attrs:{src,alt:file.name,width:Math.min(620,canvas.width)}}).run();
  }catch(error){window.alert(error instanceof Error?error.message:"Could not insert the image.")}
 };

 const insertTarget=(target:PointerTarget,embed:boolean,range?:{from:number;to:number})=>{
  if(!editor)return;
  const selection=editor.state.selection;
  const from=range?.from??selection.from,to=range?.to??selection.from;
  editor.chain().focus().deleteRange({from,to}).insertContent({type:"pointerLink",attrs:{
   uri:target.uri,label:target.label,embed,previewText:target.previewText??"",previewImage:target.previewImage??""
  }}).insertContent(" ").run();
  const blockId=editor.state.selection.$from.parent.attrs.blockId as string|undefined;
  onCreateReference(notePointer(noteId,blockId),target.uri);
  setSuggestion(null);
 };

 useEffect(()=>{
  if(!editor||!pendingEmbed)return;
  const current=editor.getHTML();
  const exists=current.includes('data-pointer-uri="'+pendingEmbed.uri.replace(/&/g,"&amp;")+'"');
  if(exists)return;
  const target:PointerTarget={uri:pendingEmbed.uri,label:pendingEmbed.label,previewText:pendingEmbed.previewText,previewImage:pendingEmbed.previewImage};
  insertTarget(target,true);
  onEmbedConsumed?.();
 },[editor,pendingEmbed?.id]);

 useEffect(()=>{
  if(!editor||!focusBlockId)return;
  let blockPosition=-1;
  editor.state.doc.descendants((node,pos)=>{
   if(blockPosition>=0)return false;
   if(node.attrs.blockId===focusBlockId){blockPosition=pos;return false}
  });
  if(blockPosition>=0){editor.commands.focus();editor.commands.setTextSelection(blockPosition+1);document.querySelector('[data-block-id="'+CSS.escape(focusBlockId)+'"]')?.scrollIntoView({block:"center",behavior:"smooth"});onFocusBlockConsumed?.();}
 },[editor,focusBlockId]);

 const handlePointerClick=(event:React.MouseEvent<HTMLDivElement>)=>{
  const target=(event.target as HTMLElement).closest<HTMLElement>("[data-pointer-uri]");
  const uri=target?.getAttribute("data-pointer-uri");
  if(!uri)return;
  event.preventDefault();event.stopPropagation();onOpenPointer(uri);
 };
 const insertPrefix=(embed:boolean)=>{
  if(!editor)return;
  editor.chain().focus().insertContent(embed?"![[" : "[[").run();
 };
 const openSuggestion=(index:number)=>{
  const target=filteredTargets[index];if(!target||!suggestion)return;
  insertTarget(target,suggestion.embed,suggestion);
 };
 const handleSuggestionKeys=(event:React.KeyboardEvent)=>{
  if(!suggestion||!filteredTargets.length)return;
  if(event.key==="ArrowDown"){event.preventDefault();setActiveMenuIndex(index=>(index+1)%filteredTargets.length)}
  else if(event.key==="ArrowUp"){event.preventDefault();setActiveMenuIndex(index=>(index-1+filteredTargets.length)%filteredTargets.length)}
  else if(event.key==="Enter"||event.key==="Tab"){event.preventDefault();openSuggestion(activeMenuIndex)}
  else if(event.key==="Escape"){event.preventDefault();setSuggestion(null)}
 };
 const tools=[
  {label:"Bold",icon:<Bold size={14}/>,run:()=>editor?.chain().focus().toggleBold().run(),active:editor?.isActive("bold")},
  {label:"Italic",icon:<Italic size={14}/>,run:()=>editor?.chain().focus().toggleItalic().run(),active:editor?.isActive("italic")},
  {label:"Underline",icon:<UnderlineIcon size={14}/>,run:()=>editor?.chain().focus().toggleUnderline().run(),active:editor?.isActive("underline")},
  {label:"Highlight",icon:<Highlighter size={14}/>,run:()=>editor?.chain().focus().toggleHighlight().run(),active:editor?.isActive("highlight")},
  {label:"Heading",icon:<Heading2 size={14}/>,run:()=>editor?.chain().focus().toggleHeading({level:2}).run(),active:editor?.isActive("heading",{level:2})},
  {label:"Bullet list",icon:<List size={14}/>,run:()=>editor?.chain().focus().toggleBulletList().run(),active:editor?.isActive("bulletList")},
  {label:"Numbered list",icon:<ListOrdered size={14}/>,run:()=>editor?.chain().focus().toggleOrderedList().run(),active:editor?.isActive("orderedList")},
  {label:"Quote",icon:<Quote size={14}/>,run:()=>editor?.chain().focus().toggleBlockquote().run(),active:editor?.isActive("blockquote")},
  {label:"Undo",icon:<Undo2 size={14}/>,run:()=>editor?.chain().focus().undo().run(),active:false},
  {label:"Redo",icon:<Redo2 size={14}/>,run:()=>editor?.chain().focus().redo().run(),active:false}
 ];
 if(!editor)return <div className="tiptap-loading">Preparing editor…</div>;
 return <div className="rich-editor" onClickCapture={handlePointerClick} onKeyDownCapture={handleSuggestionKeys}>
  <div className="rich-toolbar">
   {tools.map(tool=><button key={tool.label} type="button" title={tool.label} aria-label={tool.label} className={tool.active?"tool-active":""} onMouseDown={event=>event.preventDefault()} onClick={tool.run}>{tool.icon}</button>)}
   <button type="button" title="Link a book, passage, PDF page or note" aria-label="Insert link" onMouseDown={event=>event.preventDefault()} onClick={()=>insertPrefix(false)}><Link2 size={14}/></button>
   <button type="button" title="Embed a book, passage, PDF page or note preview" aria-label="Embed source" onMouseDown={event=>event.preventDefault()} onClick={()=>insertPrefix(true)}><Eye size={14}/></button>
   <button type="button" title="Insert an image" aria-label="Insert an image" onMouseDown={event=>event.preventDefault()} onClick={()=>imageInput.current?.click()}><ImagePlus size={14}/></button>
   <input ref={imageInput} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={event=>{const file=event.target.files?.[0];event.currentTarget.value="";if(file)void insertImage(file)}}/>
  </div>
  {suggestion&&<div className="pointer-suggestion-menu" role="listbox" aria-label="Knowledge pointer suggestions">
   <div className="pointer-suggestion-heading">{suggestion.embed?"EMBED SOURCE":"LINK SOURCE"} · {suggestion.query||"Recent sources"} <small>↑↓ to choose · Enter to insert</small></div>
   {filteredTargets.length?filteredTargets.map((target,index)=><button key={target.uri} type="button" role="option" aria-selected={index===activeMenuIndex} className={index===activeMenuIndex?"active":""} onMouseDown={event=>event.preventDefault()} onClick={()=>openSuggestion(index)}><span>{target.label}</span>{target.previewText&&<small className="pointer-suggestion-preview">{target.previewText.slice(0,150)}</small>}<small>{target.uri}</small></button>):<p>No matching sources.</p>}
  </div>}
  <div className="pointer-help"><strong>Link:</strong> type <code>[[</code> and choose a source. <strong>Embed:</strong> type <code>![[</code>. Click the inserted source to jump to it; backlinks appear below the note.</div>\n  <EditorContent editor={editor}/>
 </div>;
}
