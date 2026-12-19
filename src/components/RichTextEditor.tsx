import React, { useEffect } from "react";
import { EditorContent, useEditor, type Editor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import Highlight from "@tiptap/extension-highlight";
import Underline from "@tiptap/extension-underline";
import {
  Bold, Italic, Underline as UnderlineIcon, Strikethrough, Heading1, Heading2, Heading3, Pilcrow,
  Quote, List, ListOrdered, Highlighter, Undo2, Redo2
} from "lucide-react";

interface Props {
  value: string;
  editable: boolean;
  onChange?: (html: string) => void;
  placeholder?: string;
  className?: string;
}

function escapeHTML(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

export function normalizeRichText(value: string): string {
  if (!value) return "";
  if (/<\/?[a-z][\s\S]*>/i.test(value)) return value;
  return value.split(/\r?\n/).map(line => line.trim()
    ? "<p>" + escapeHTML(line) + "</p>"
    : "<p></p>").join("");
}

function ToolbarButton({
  editor, title, active, onClick, children
}: {
  editor: Editor;
  title: string;
  active?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return <button type="button" title={title} aria-label={title}
    className={active ? "rich-editor-tool active" : "rich-editor-tool"}
    onMouseDown={event => event.preventDefault()} onClick={onClick}>{children}</button>;
}

export function RichTextEditor({ value, editable, onChange, placeholder, className = "" }: Props) {
  const editor = useEditor({
    extensions: [
      StarterKit.configure({
        heading: { levels: [1, 2, 3] }
      }),
      Highlight.configure({ multicolor: false }),
      Underline
    ],
    content: normalizeRichText(value),
    editable,
    immediatelyRender: false,
    editorProps: {
      attributes: {
        class: "rich-editor-content",
        dir: "auto",
        "data-placeholder": placeholder || "Write your note…"
      }
    },
    onUpdate: ({ editor: current }) => onChange?.(current.getHTML())
  });

  useEffect(() => {
    if (!editor) return;
    if (editor.isEditable !== editable) editor.setEditable(editable);
  }, [editor, editable]);

  useEffect(() => {
    if (!editor) return;
    const next = normalizeRichText(value);
    if (next !== editor.getHTML()) editor.commands.setContent(next, { emitUpdate: false });
  }, [editor, value]);

  if (!editor) return <div className={"rich-editor-loading " + className}/>;

  return (
    <div className={"rich-editor " + className + (editable ? " editable" : " readonly")}>
      {editable && <div className="rich-editor-toolbar" role="toolbar" aria-label="Note formatting">
        <ToolbarButton editor={editor} title="Paragraph" active={editor.isActive("paragraph")} onClick={() => editor.chain().focus().setParagraph().run()}><Pilcrow size={15}/></ToolbarButton>
        <ToolbarButton editor={editor} title="Heading 1" active={editor.isActive("heading", { level: 1 })} onClick={() => editor.chain().focus().toggleHeading({ level: 1 }).run()}><Heading1 size={16}/></ToolbarButton>
        <ToolbarButton editor={editor} title="Heading 2" active={editor.isActive("heading", { level: 2 })} onClick={() => editor.chain().focus().toggleHeading({ level: 2 }).run()}><Heading2 size={16}/></ToolbarButton>
        <ToolbarButton editor={editor} title="Heading 3" active={editor.isActive("heading", { level: 3 })} onClick={() => editor.chain().focus().toggleHeading({ level: 3 }).run()}><Heading3 size={16}/></ToolbarButton>
        <span className="rich-editor-divider"/>
        <ToolbarButton editor={editor} title="Bold" active={editor.isActive("bold")} onClick={() => editor.chain().focus().toggleBold().run()}><Bold size={15}/></ToolbarButton>
        <ToolbarButton editor={editor} title="Italic" active={editor.isActive("italic")} onClick={() => editor.chain().focus().toggleItalic().run()}><Italic size={15}/></ToolbarButton>
        <ToolbarButton editor={editor} title="Underline" active={editor.isActive("underline")} onClick={() => editor.chain().focus().toggleUnderline().run()}><UnderlineIcon size={15}/></ToolbarButton>
        <ToolbarButton editor={editor} title="Strikethrough" active={editor.isActive("strike")} onClick={() => editor.chain().focus().toggleStrike().run()}><Strikethrough size={15}/></ToolbarButton>
        <ToolbarButton editor={editor} title="Highlight" active={editor.isActive("highlight")} onClick={() => editor.chain().focus().toggleHighlight().run()}><Highlighter size={15}/></ToolbarButton>
        <ToolbarButton editor={editor} title="Quote" active={editor.isActive("blockquote")} onClick={() => editor.chain().focus().toggleBlockquote().run()}><Quote size={15}/></ToolbarButton>
        <span className="rich-editor-divider"/>
        <ToolbarButton editor={editor} title="Bulleted list" active={editor.isActive("bulletList")} onClick={() => editor.chain().focus().toggleBulletList().run()}><List size={15}/></ToolbarButton>
        <ToolbarButton editor={editor} title="Numbered list" active={editor.isActive("orderedList")} onClick={() => editor.chain().focus().toggleOrderedList().run()}><ListOrdered size={15}/></ToolbarButton>
        <span className="rich-editor-divider"/>
        <ToolbarButton editor={editor} title="Undo" onClick={() => editor.chain().focus().undo().run()}><Undo2 size={15}/></ToolbarButton>
        <ToolbarButton editor={editor} title="Redo" onClick={() => editor.chain().focus().redo().run()}><Redo2 size={15}/></ToolbarButton>
      </div>}
      <EditorContent editor={editor}/>
    </div>
  );
}
