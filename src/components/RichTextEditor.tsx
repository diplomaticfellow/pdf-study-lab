import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { EditorContent, useEditor, type Editor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import Highlight from "@tiptap/extension-highlight";
import Underline from "@tiptap/extension-underline";
import {
  Bold, Italic, Underline as UnderlineIcon, Strikethrough, Heading1, Heading2, Heading3, Pilcrow,
  Quote, List, ListOrdered, Highlighter, Undo2, Redo2, Link2, Hash
} from "lucide-react";
import { NoteReferenceMark, PinReferenceMark, PDFReferenceMark, StudyTagMark, decoratePlainHashtags, plainTextToRichHtml } from "./knowledgeMarks";
import { normalizeTag, type PDFReferenceOption, type PinReferenceOption, type TagSummary } from "../utils/knowledge";
import type { NoteReferenceOption } from "../utils/standaloneNotes";
import { findEditorMention } from "../utils/editorMentions";
import { translate, type AppLanguage, type TranslationKey } from "../utils/preferences";

interface Props {
  language?: AppLanguage;
  value: string;
  editable: boolean;
  onChange?: (html: string) => void;
  placeholder?: string;
  className?: string;
  compact?: boolean;
  showToolbar?: boolean;
  pinOptions?: readonly PinReferenceOption[];
  noteOptions?: readonly NoteReferenceOption[];
  pdfOptions?: readonly PDFReferenceOption[];
  tagOptions?: readonly TagSummary[];
  onOpenTag?: (tag: string) => void;
  onNavigatePinReference?: (pinId: string) => void;
  onNavigateNote?: (noteId: string) => void;
  onNavigatePDFReference?: (fileId: string, page?: number) => void;
  onEditFinished?: () => void;
}

function normalizeRichText(value: string): string {
  if (!value) return "<p></p>";
  const html = /<\/?[a-z][\s\S]*>/i.test(value) ? value : plainTextToRichHtml(value);
  return decoratePlainHashtags(html);
}

function ToolbarButton({ title, active, onClick, children }: {
  title: string; active?: boolean; onClick: () => void; children: React.ReactNode;
}) {
  return <button type="button" title={title} aria-label={title}
    className={active ? "rich-editor-tool active" : "rich-editor-tool"}
    onMouseDown={event => event.preventDefault()} onClick={onClick}>{children}</button>;
}

export function RichTextEditor({
  language = "en", value, editable, onChange, placeholder, className = "", compact = false,
  showToolbar = true, pinOptions = [], noteOptions = [], pdfOptions = [], tagOptions = [], onOpenTag, onNavigatePinReference, onNavigateNote, onNavigatePDFReference, onEditFinished
}: Props) {
  const t = (key: TranslationKey) => translate(language, key);
  type MentionKind = "pin" | "note" | "tag";
  type MentionState = { kind: MentionKind; query: string; from: number; to: number };
  type TagOption = TagSummary;
  type ReferenceSuggestion =
    | { kind: "pdf"; option: PDFReferenceOption }
    | { kind: "pin"; option: PinReferenceOption }
    | { kind: "note"; option: NoteReferenceOption };
  type AutocompleteOption = ReferenceSuggestion | PinReferenceOption | TagOption;

  const editorRef = useRef<Editor | null>(null);
  const mentionRef = useRef<MentionState | null>(null);
  const suggestionsRef = useRef<AutocompleteOption[]>([]);
  const mentionIndexRef = useRef(0);
  const chooseReferenceRef = useRef<((option: AutocompleteOption, kind: MentionKind) => void) | null>(null);
  const [mention, setMention] = useState<MentionState | null>(null);
  const [mentionIndex, setMentionIndex] = useState(0);

  const setActiveMention = useCallback((next: MentionState | null) => {
    mentionRef.current = next;
    mentionIndexRef.current = 0;
    setMention(next);
    setMentionIndex(0);
  }, []);

  const suggestions = useMemo<AutocompleteOption[]>(() => {
    if (!mention) return [];
    const rawQuery = mention.query.normalize("NFKC").toLocaleLowerCase();
    if (mention.kind === "pin") {
      return pinOptions.filter(option => !rawQuery || option.searchText.normalize("NFKC").toLocaleLowerCase().includes(rawQuery)).slice(0, 10);
    }
    if (mention.kind === "note") {
      const targetPin = mention.query.match(/#pin=(\d+)$/i)?.[1];
      const targetPage = mention.query.match(/#p=(\d+)$/i)?.[1];
      const query = mention.query.replace(/#(?:pin|p)=\d+$/i, "").trim().normalize("NFKC").toLocaleLowerCase();
      const matches = (searchText: string) => !query || searchText.normalize("NFKC").toLocaleLowerCase().includes(query);
      const combined: ReferenceSuggestion[] = [
        ...pdfOptions.filter(option => !targetPin && matches(option.searchText)).map(option => ({ kind: "pdf" as const, option })),
        ...pinOptions.filter(option => !targetPage && (!targetPin || option.number === Number(targetPin)) && matches(option.searchText))
          .map(option => ({ kind: "pin" as const, option })),
        ...noteOptions.filter(option => !targetPin && !targetPage && matches(option.searchText))
          .map(option => ({ kind: "note" as const, option }))
      ];
      return combined.slice(0, 14);
    }
    const query = normalizeTag(mention.query);
    return tagOptions.filter(option => !query || option.normalized.includes(query) || normalizeTag(option.tag).includes(query)).slice(0, 12);
  }, [mention, pinOptions, noteOptions, pdfOptions, tagOptions]);

  // Tiptap may retain the keyboard callback created when the editor instance
  // was first mounted. Keep its input state current independently of closures.
  mentionRef.current = mention;
  suggestionsRef.current = suggestions;
  mentionIndexRef.current = mentionIndex;

  const refreshMention = useCallback((current: Editor) => {
    if (!current.isEditable || !current.state.selection.empty) {
      setActiveMention(null);
      return;
    }
    const $from = current.state.selection.$from;
    if (!$from.parent.isTextblock) { setActiveMention(null); return; }
    const before = $from.parent.textBetween(0, $from.parentOffset, "\n", "\ufffc");
    const match = findEditorMention(before);
    if (!match) { setActiveMention(null); return; }
    const next = {
      kind: match.kind,
      query: match.query,
      from: $from.start() + match.start,
      to: $from.pos
    };
    const previous = mentionRef.current;
    if (!previous || previous.kind !== next.kind || previous.query !== next.query || previous.from !== next.from || previous.to !== next.to) {
      setActiveMention(next);
    }
  }, [setActiveMention]);

  const chooseReference = useCallback((option: AutocompleteOption, kind: MentionKind) => {
    const current = editorRef.current;
    const active = mentionRef.current;
    if (!current || !active || active.kind !== kind) return;

    let text: string;
    let mark: { type: string; attrs: Record<string, string> };
    if (kind === "pin") {
      const pin = option as PinReferenceOption;
      text = pin.label;
      mark = { type: "pinReference", attrs: { pinId: pin.id, fileId: pin.fileId, label: pin.label } };
    } else if (kind === "note") {
      const reference = option as ReferenceSuggestion;
      if (reference.kind === "pdf") {
        const page = active.query.match(/#p=(\d+)$/i)?.[1];
        const pdf = reference.option;
        text = "[[" + pdf.title + (page ? "#p=" + page : "") + "]]";
        mark = { type: "pdfReference", attrs: { pdfId: pdf.fileId, pdfName: pdf.title, ...(page ? { page } : {}), label: text } };
      } else if (reference.kind === "pin") {
        const pin = reference.option;
        text = "[[" + pin.fileName + "#pin=" + pin.number + "]]";
        mark = { type: "pinReference", attrs: { pinId: pin.id, fileId: pin.fileId, fileName: pin.fileName, pinNumber: String(pin.number), label: text } };
      } else {
        const note = reference.option;
        text = note.label;
        mark = { type: "noteReference", attrs: { noteId: note.id, label: note.label } };
      }
    } else {
      const tag = option as TagOption;
      text = "#" + tag.tag;
      mark = { type: "studyTag", attrs: { tag: tag.tag } };
    }

    current.chain().focus().insertContentAt({ from: active.from, to: active.to }, {
      type: "text",
      text,
      marks: [mark]
    }).run();
    setActiveMention(null);
  }, [setActiveMention]);

  chooseReferenceRef.current = chooseReference;

  const editor = useEditor({
    extensions: [
      StarterKit.configure({ heading: { levels: [1, 2, 3] } }),
      Highlight.configure({ multicolor: false }),
      Underline,
      StudyTagMark,
      PinReferenceMark,
      NoteReferenceMark,
      PDFReferenceMark
    ],
    content: normalizeRichText(value),
    editable,
    immediatelyRender: false,
    editorProps: {
      attributes: {
        class: "rich-editor-content",
        dir: "auto",
        "data-placeholder": placeholder || "Write your note…"
      },
      handleKeyDown: (view, event) => {
        const activeMention = mentionRef.current;
        const activeSuggestions = suggestionsRef.current;
        if (activeMention) {
          if (event.key === "ArrowDown" && activeSuggestions.length) {
            event.preventDefault();
            const next = (mentionIndexRef.current + 1) % activeSuggestions.length;
            mentionIndexRef.current = next;
            setMentionIndex(next);
            return true;
          }
          if (event.key === "ArrowUp" && activeSuggestions.length) {
            event.preventDefault();
            const next = (mentionIndexRef.current - 1 + activeSuggestions.length) % activeSuggestions.length;
            mentionIndexRef.current = next;
            setMentionIndex(next);
            return true;
          }
          if ((event.key === "Enter" || event.key === "Tab") && activeSuggestions.length) {
            event.preventDefault();
            const selected = activeSuggestions[Math.max(0, Math.min(mentionIndexRef.current, activeSuggestions.length - 1))];
            if (selected) chooseReferenceRef.current?.(selected, activeMention.kind);
            return true;
          }
          if (event.key === "Escape") {
            event.preventDefault();
            setActiveMention(null);
            return true;
          }
        }
        if (event.key === " " && view.state.selection.empty) {
          const $from = view.state.selection.$from;
          const before = $from.parent.isTextblock ? $from.parent.textBetween(0, $from.parentOffset, "\n", "\ufffc") : "";
          const match = before.match(/(?:^|\s)#([\p{L}\p{N}][\p{L}\p{N}\p{M}_/-]*)$/u);
          if (match) {
            const token = "#" + match[1]!;
            const from = $from.pos - token.length;
            const to = $from.pos;
            const markType = view.state.schema.marks.studyTag;
            if (markType) view.dispatch(view.state.tr.addMark(from, to, markType.create({ tag: match[1] })));
          }
          setActiveMention(null);
        }
        return false;
      },
      handleClick: (_view, _position, event) => {
        const target = event.target as HTMLElement;
        const tag = target.closest<HTMLElement>("[data-study-tag]")?.dataset.studyTag;
        if (tag && onOpenTag) { event.preventDefault(); onOpenTag(tag); return true; }
        const pinId = target.closest<HTMLElement>("[data-pin-ref]")?.dataset.pinRef;
        if (pinId && onNavigatePinReference) { event.preventDefault(); onNavigatePinReference(pinId); return true; }
        const noteId = target.closest<HTMLElement>("[data-note-ref]")?.dataset.noteRef;
        if (noteId && onNavigateNote) { event.preventDefault(); onNavigateNote(noteId); return true; }
        const pdfReference = target.closest<HTMLElement>("[data-pdf-ref]");
        const pdfId = pdfReference?.dataset.pdfRef;
        if (pdfId && onNavigatePDFReference) {
          const page = Number(pdfReference?.dataset.pdfPage) || undefined;
          event.preventDefault();
          onNavigatePDFReference(pdfId, page);
          return true;
        }
        return false;
      }
    },
    onUpdate: ({ editor: current }) => {
      onChange?.(current.getHTML());
      refreshMention(current);
    },
    onSelectionUpdate: ({ editor: current }) => refreshMention(current)
  });

  useEffect(() => { editorRef.current = editor; }, [editor]);

  useEffect(() => {
    if (!editor) return;
    if (editor.isEditable !== editable) editor.setEditable(editable);
    if (!editable) setActiveMention(null);
  }, [editor, editable, setActiveMention]);

  useEffect(() => {
    if (!editor) return;
    const next = normalizeRichText(value);
    if (next !== editor.getHTML()) editor.commands.setContent(next, { emitUpdate: false });
  }, [editor, value]);

  if (!editor) return <div className={"rich-editor-loading " + className}/>;

  return (
    <div className={"rich-editor " + className + (editable ? " editable" : " readonly") + (compact ? " compact" : "")}
      onBlurCapture={event => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
          setActiveMention(null);
          onEditFinished?.();
        }
      }}>
      {editable && showToolbar && <div className="rich-editor-toolbar" role="toolbar" aria-label={t("noteFormatting")}>
        <ToolbarButton title={t("paragraph")} active={editor.isActive("paragraph")} onClick={() => editor.chain().focus().setParagraph().run()}><Pilcrow size={15}/></ToolbarButton>
        <ToolbarButton title={t("heading1")} active={editor.isActive("heading", { level: 1 })} onClick={() => editor.chain().focus().toggleHeading({ level: 1 }).run()}><Heading1 size={16}/></ToolbarButton>
        <ToolbarButton title={t("heading2")} active={editor.isActive("heading", { level: 2 })} onClick={() => editor.chain().focus().toggleHeading({ level: 2 }).run()}><Heading2 size={16}/></ToolbarButton>
        <ToolbarButton title={t("heading3")} active={editor.isActive("heading", { level: 3 })} onClick={() => editor.chain().focus().toggleHeading({ level: 3 }).run()}><Heading3 size={16}/></ToolbarButton>
        <span className="rich-editor-divider"/>
        <ToolbarButton title={t("bold")} active={editor.isActive("bold")} onClick={() => editor.chain().focus().toggleBold().run()}><Bold size={15}/></ToolbarButton>
        <ToolbarButton title={t("italic")} active={editor.isActive("italic")} onClick={() => editor.chain().focus().toggleItalic().run()}><Italic size={15}/></ToolbarButton>
        <ToolbarButton title={t("underline")} active={editor.isActive("underline")} onClick={() => editor.chain().focus().toggleUnderline().run()}><UnderlineIcon size={15}/></ToolbarButton>
        <ToolbarButton title={t("strikethrough")} active={editor.isActive("strike")} onClick={() => editor.chain().focus().toggleStrike().run()}><Strikethrough size={15}/></ToolbarButton>
        <ToolbarButton title={t("highlight")} active={editor.isActive("highlight")} onClick={() => editor.chain().focus().toggleHighlight().run()}><Highlighter size={15}/></ToolbarButton>
        <ToolbarButton title={t("quote")} active={editor.isActive("blockquote")} onClick={() => editor.chain().focus().toggleBlockquote().run()}><Quote size={15}/></ToolbarButton>
        <span className="rich-editor-divider"/>
        <ToolbarButton title={t("bulletedList")} active={editor.isActive("bulletList")} onClick={() => editor.chain().focus().toggleBulletList().run()}><List size={15}/></ToolbarButton>
        <ToolbarButton title={t("numberedList")} active={editor.isActive("orderedList")} onClick={() => editor.chain().focus().toggleOrderedList().run()}><ListOrdered size={15}/></ToolbarButton>
        <span className="rich-editor-divider"/>
        <ToolbarButton title={t("undo")} onClick={() => editor.chain().focus().undo().run()}><Undo2 size={15}/></ToolbarButton>
        <ToolbarButton title={t("redo")} onClick={() => editor.chain().focus().redo().run()}><Redo2 size={15}/></ToolbarButton>
      </div>}
      <EditorContent editor={editor} className="rich-editor-content-host"/>
      {editable && mention && <div className={"pin-reference-suggestions" + (mention.kind === "tag" ? " tag-reference-suggestions" : "")}
        role="listbox" aria-label={mention.kind === "pin" ? t("linkNumberedPin") : mention.kind === "note" ? t("linkReferences") : t("chooseExistingTag")}>
        <div className="pin-reference-suggestions-heading">
          {mention.kind === "tag" ? <Hash size={13}/> : <Link2 size={13}/>}
          {mention.kind === "pin" ? t("linkNumberedPin") : mention.kind === "note" ? t("linkReferences") : t("chooseExistingTag")}
        </div>
        {suggestions.map((item, index) => {
          const key = mention.kind === "tag" ? (item as TagOption).normalized
            : mention.kind === "pin" ? (item as PinReferenceOption).id
            : (item as ReferenceSuggestion).kind + ":" + (item as ReferenceSuggestion).option.id;
          return <button type="button" role="option" aria-selected={index === mentionIndex}
            key={key}
            className={index === mentionIndex ? "pin-reference-option active" : "pin-reference-option"}
            onMouseDown={event => event.preventDefault()}
            onClick={() => chooseReference(item, mention.kind)}>
            {mention.kind === "tag" ? (
              <><strong>#{(item as TagOption).tag}</strong><small>{(item as TagOption).count} {t("existingMentions")}</small></>
            ) : mention.kind === "pin" ? (
              <><strong>{(item as PinReferenceOption).label}</strong><small>{(item as PinReferenceOption).fileName} · {t("page")} {(item as PinReferenceOption).page}</small></>
            ) : (() => {
              const ref = item as ReferenceSuggestion;
              if (ref.kind === "pdf") return <><strong>{ref.option.title}</strong><small>{t("bookLink")}</small></>;
              if (ref.kind === "pin") return <><strong>{ref.option.fileName} · #{ref.option.number}</strong><small>{ref.option.title} · {t("page")} {ref.option.page}</small></>;
              return <><strong>{ref.option.title}</strong><small>{ref.option.preview}</small></>;
            })()}
          </button>;
        })}
        {!suggestions.length && <div className="pin-reference-empty">
          {mention.kind === "pin" ? t("noPinMatches") : mention.kind === "note" ? t("noReferenceMatches") : t("noTagMatches")}
        </div>}
      </div>}
    </div>
  );
}
