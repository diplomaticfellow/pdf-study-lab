import React, { useEffect } from "react";
import { EditorContent, useEditor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import Underline from "@tiptap/extension-underline";
import Highlight from "@tiptap/extension-highlight";
import Link from "@tiptap/extension-link";
import { Bold, Italic, Underline as UnderlineIcon, Highlighter, List, ListOrdered, Heading2, Quote, Undo2, Redo2 } from "lucide-react";

type Props={content:string;onChange:(html:string)=>void};
export function RichNoteEditor({content,onChange}:Props){
 const editor=useEditor({
  extensions:[StarterKit,Underline,Highlight,Link.configure({openOnClick:false,autolink:true,linkOnPaste:true})],
  content,
  immediatelyRender:false,
  editorProps:{attributes:{class:"tiptap-content",dir:"auto",spellcheck:"true","aria-label":"Study note editor"}},
  onUpdate:({editor})=>onChange(editor.getHTML())
 });
 useEffect(()=>{if(editor&&editor.getHTML()!==content)editor.commands.setContent(content,{emitUpdate:false})},[editor,content]);
 if(!editor)return <div className="tiptap-loading">Preparing editor…</div>;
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
 return <div className="rich-editor"><div className="rich-toolbar">{tools.map(t=><button key={t.label} type="button" title={t.label} aria-label={t.label} className={t.active?"tool-active":""} onMouseDown={e=>e.preventDefault()} onClick={t.run}>{t.icon}</button>)}</div><EditorContent editor={editor}/></div>;
}
