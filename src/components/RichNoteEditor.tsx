import React, { useEffect, useRef } from "react";
import { Node, mergeAttributes } from "@tiptap/core";
import { EditorContent, NodeViewWrapper, ReactNodeViewRenderer, useEditor, type NodeViewProps } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import Highlight from "@tiptap/extension-highlight";
import { Bold, Italic, Underline as UnderlineIcon, Highlighter, List, ListOrdered, Heading2, Quote, Undo2, Redo2, ImagePlus, Link2 } from "lucide-react";

type LinkTarget={id:string;label:string};
type Props={content:string;onChange:(html:string)=>void;linkTargets?:LinkTarget[];onCreateLink?:(targetId:string)=>void;onOpenReference?:(targetId:string)=>void};

function StudyImageView({node,updateAttributes,selected}:NodeViewProps){
 const resize=useRef<{x:number;width:number}|null>(null);
 const width=Number(node.attrs.width)||480;
 return <NodeViewWrapper className="study-image-node" style={{display:"block",maxWidth:"100%",width:"fit-content",position:"relative",margin:"12px 0"}}>
  <img src={String(node.attrs.src||"")} alt={String(node.attrs.alt||"Study image")} draggable={false} style={{display:"block",width:Math.min(width,900)+"px",maxWidth:"100%",height:"auto",border:selected?"1px solid #b78b4b":"1px solid transparent",borderRadius:4}}/>
  <button type="button" contentEditable={false} title="Drag to resize image" onPointerDown={event=>{event.preventDefault();event.stopPropagation();resize.current={x:event.clientX,width};event.currentTarget.setPointerCapture(event.pointerId)}} onPointerMove={event=>{if(!resize.current)return;const next=Math.max(90,Math.min(1200,resize.current.width+event.clientX-resize.current.x));updateAttributes({width:next})}} onPointerUp={()=>{resize.current=null}} onPointerCancel={()=>{resize.current=null}} style={{position:"absolute",right:3,bottom:3,width:18,height:18,border:"1px solid #87683e",borderRadius:3,background:"#f2e7d5",cursor:"nwse-resize",padding:0}}/>
 </NodeViewWrapper>;
}
const StudyImage=Node.create({
 name:"studyImage",
 group:"block",
 atom:true,
 draggable:true,
 addAttributes(){return{
  src:{default:null},alt:{default:"Study image"},width:{default:480}
 }},
 parseHTML(){return [{tag:"img[data-study-image]"}]},
 renderHTML({HTMLAttributes}){return ["img",mergeAttributes(HTMLAttributes,{"data-study-image":"true",style:"width:"+Number(HTMLAttributes.width||480)+"px;max-width:100%;height:auto"})]},
 addNodeView(){return ReactNodeViewRenderer(StudyImageView)}
});

export function RichNoteEditor({content,onChange,linkTargets=[],onCreateLink,onOpenReference}:Props){
 const imageInput=useRef<HTMLInputElement|null>(null);
 const editor=useEditor({
  extensions:[StarterKit.configure({link:{openOnClick:false,autolink:true,linkOnPaste:true}}),Highlight,StudyImage],
  content,
  immediatelyRender:false,
  editorProps:{attributes:{class:"tiptap-content",dir:"auto",spellcheck:"true","aria-label":"Study note editor"}},
  onUpdate:({editor})=>onChange(editor.getHTML())
 });
 useEffect(()=>{if(editor&&editor.getHTML()!==content)editor.commands.setContent(content,{emitUpdate:false})},[editor,content]);
 if(!editor)return <div className="tiptap-loading">Preparing editor…</div>;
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
 const insertReference=(target:LinkTarget)=>{
  const href="#studyref="+encodeURIComponent(target.id);
  if(editor.state.selection.empty)editor.chain().focus().insertContent({type:"text",text:target.label,marks:[{type:"link",attrs:{href}}]}).run();
  else editor.chain().focus().setLink({href}).run();
  onCreateLink?.(target.id);
 };
 const handleReferenceClick=(event:React.MouseEvent<HTMLDivElement>)=>{
  const anchor=(event.target as HTMLElement).closest<HTMLAnchorElement>('a[href^="#studyref="]');
  if(!anchor)return;
  event.preventDefault();
  try{onOpenReference?.(decodeURIComponent(anchor.getAttribute("href")!.slice("#studyref=".length)))}catch{}
 };
 const tools=[
  {label:"Bold",icon:<Bold size={14}/>,run:()=>editor.chain().focus().toggleBold().run(),active:editor.isActive("bold")},
  {label:"Italic",icon:<Italic size={14}/>,run:()=>editor.chain().focus().toggleItalic().run(),active:editor.isActive("italic")},
  {label:"Underline",icon:<UnderlineIcon size={14}/>,run:()=>editor.chain().focus().toggleUnderline().run(),active:editor.isActive("underline")},
  {label:"Highlight",icon:<Highlighter size={14}/>,run:()=>editor.chain().focus().toggleHighlight().run(),active:editor.isActive("highlight")},
  {label:"Heading",icon:<Heading2 size={14}/>,run:()=>editor.chain().focus().toggleHeading({level:2}).run(),active:editor.isActive("heading",{level:2})},
  {label:"Bullet list",icon:<List size={14}/>,run:()=>editor.chain().focus().toggleBulletList().run(),active:editor.isActive("bulletList")},
  {label:"Numbered list",icon:<ListOrdered size={14}/>,run:()=>editor.chain().focus().toggleOrderedList().run(),active:editor.isActive("orderedList")},
  {label:"Quote",icon:<Quote size={14}/>,run:()=>editor.chain().focus().toggleBlockquote().run(),active:editor.isActive("blockquote")},
  {label:"Undo",icon:<Undo2 size={14}/>,run:()=>editor.chain().focus().undo().run(),active:false},
  {label:"Redo",icon:<Redo2 size={14}/>,run:()=>editor.chain().focus().redo().run(),active:false}
 ];
 return <div className="rich-editor" onClickCapture={handleReferenceClick}>
  <div className="rich-toolbar">{tools.map(tool=><button key={tool.label} type="button" title={tool.label} aria-label={tool.label} className={tool.active?"tool-active":""} onMouseDown={event=>event.preventDefault()} onClick={tool.run}>{tool.icon}</button>)}
   <button type="button" title="Insert an image" aria-label="Insert an image" onMouseDown={event=>event.preventDefault()} onClick={()=>imageInput.current?.click()}><ImagePlus size={14}/></button>
   {linkTargets.length>0&&<select aria-label="Insert internal reference" title="Link to a note, pin, PDF mark, passage or PDF" defaultValue="" onMouseDown={event=>event.preventDefault()} onChange={event=>{const target=linkTargets.find(item=>item.id===event.target.value);if(target)insertReference(target);event.currentTarget.value=""}}><option value="">Link to…</option>{linkTargets.map(target=><option key={target.id} value={target.id}>{target.label}</option>)}</select>}
   <input ref={imageInput} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={event=>{const file=event.target.files?.[0];event.currentTarget.value="";if(file)void insertImage(file)}}/>
  </div>
  <EditorContent editor={editor}/>
 </div>;
}
