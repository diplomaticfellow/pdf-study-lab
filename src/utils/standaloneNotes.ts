import { normalizeSearchText } from "./pinNotes.ts";

export interface StudyNote {
  id: string;
  title: string;
  content: string;
  createdAt: number;
  updatedAt: number;
}

export interface NoteReferenceOption {
  id: string;
  title: string;
  label: string;
  preview: string;
  searchText: string;
}

export function createNoteReferenceOptions(notes: readonly StudyNote[]): NoteReferenceOption[] {
  return notes.map(note => {
    const preview = stripMarkup(note.content).slice(0, 120) || "Empty note";
    const title = note.title.trim() || "Untitled note";
    return {
      id: note.id,
      title,
      label: "[[" + title + "]]",
      preview,
      searchText: normalizeSearchText([title, preview, stripMarkup(note.content)].join(" "))
    };
  }).sort((a, b) => a.title.localeCompare(b.title));
}

export function searchStandaloneNotes(notes: readonly StudyNote[], query: string): StudyNote[] {
  const normalized = normalizeSearchText(query);
  if (!normalized) return [];
  return notes.filter(note => normalizeSearchText([note.title, stripMarkup(note.content)].join(" "))
    .includes(normalized))
    .sort((a, b) => a.title.localeCompare(b.title));
}

function stripMarkup(value: string): string {
  return (value || "").replace(/<[^>]*>/g, " ").replace(/&nbsp;|&#160;/gi, " ")
    .replace(/&amp;/gi, "&").replace(/&lt;/gi, "<").replace(/&gt;/gi, ">")
    .replace(/\s+/g, " ").trim();
}


export function richHtmlToMarkdown(html: string): string {
  if (typeof DOMParser === "undefined") {
    return (html || "").replace(/<[^>]*>/g, " ").replace(/&nbsp;|&#160;/gi, " ")
      .replace(/&amp;/gi, "&").replace(/&lt;/gi, "<").replace(/&gt;/gi, ">")
      .replace(/\s+/g, " ").trim();
  }
  const document = new DOMParser().parseFromString(html || "", "text/html");
  const newline = "\n";
  const inlineCode = String.fromCharCode(96);
  const fence = inlineCode.repeat(3);
  const render = (node: Node): string => {
    if (node.nodeType === Node.TEXT_NODE) return node.textContent || "";
    if (!(node instanceof HTMLElement)) return Array.from(node.childNodes).map(render).join("");
    const children = Array.from(node.childNodes).map(render).join("");
    switch (node.tagName) {
      case "BR": return newline;
      case "H1": return "# " + children.trim() + newline + newline;
      case "H2": return "## " + children.trim() + newline + newline;
      case "H3": return "### " + children.trim() + newline + newline;
      case "P": return children.trim() ? children.trim() + newline + newline : "";
      case "STRONG": case "B": return "**" + children + "**";
      case "EM": case "I": return "*" + children + "*";
      case "S": case "DEL": return "~~" + children + "~~";
      case "BLOCKQUOTE":
        return children.trim().split(newline).map(line => line ? "> " + line : ">").join(newline) + newline + newline;
      case "CODE":
        return inlineCode + children.split(inlineCode).join(String.fromCharCode(92) + inlineCode) + inlineCode;
      case "PRE":
        return fence + newline + (node.textContent || "") + newline + fence + newline + newline;
      case "UL":
        return Array.from(node.children).filter(child => child.tagName === "LI")
          .map(child => "- " + Array.from(child.childNodes).map(render).join("").trim().replace(/\n/g, "\n  ") + newline)
          .join("") + newline;
      case "OL":
        return Array.from(node.children).filter(child => child.tagName === "LI")
          .map((child, index) => (index + 1) + ". " + Array.from(child.childNodes).map(render).join("").trim().replace(/\n/g, "\n   ") + newline)
          .join("") + newline;
      case "LI": return children;
      case "SPAN":
        if (node.hasAttribute("data-note-ref")) return node.dataset.noteLabel || "[[" + children + "]]";
        if (node.hasAttribute("data-pdf-ref")) {
          const page = Number(node.dataset.pdfPage) || 0;
          const name = node.dataset.pdfName || children.replace(/^\[\[|\]\]$/g, "");
          return "[[" + name + (page > 0 ? "#p=" + page : "") + "]]";
        }
        if (node.hasAttribute("data-pin-ref")) {
          const fileName = node.dataset.pinFileName;
          const number = Number(node.dataset.pinNumber) || 0;
          return fileName && number > 0 ? "[[" + fileName + "#pin=" + number + "]]" : children;
        }
        return children;
      default: return children;
    }
  };

  return Array.from(document.body.childNodes).map(render).join("")
    .replace(/[ \t]+\n/g, newline)
    .replace(/\n{3,}/g, newline + newline)
    .trim() + newline;
}

export function markdownFilename(title: string): string {
  const safe = (title || "Untitled note").normalize("NFKC")
    .replace(/[<>:"/\\|?*\x00-\x1F]/g, "-")
    .replace(/\s+/g, " ").trim();
  return (safe || "Untitled note").slice(0, 100) + ".md";
}


/**
 * Merge freshly synchronized notes while preserving edits that are still open
 * in the active editor and have not yet reached the local persisted collection.
 * The synced collection remains authoritative for every other note.
 */
export function mergeSyncedNotesPreservingActiveDraft(
  syncedNotes: readonly StudyNote[],
  previouslySavedNotes: readonly StudyNote[],
  activeNoteId: string | null,
  draftTitle: string,
  draftContent: string,
  updatedAt = Date.now()
): StudyNote[] {
  const merged = [...syncedNotes];
  if (!activeNoteId) return merged;
  const previous = previouslySavedNotes.find(note => note.id === activeNoteId);
  if (!previous || (previous.title === draftTitle && previous.content === draftContent)) return merged;

  const draft: StudyNote = { ...previous, title: draftTitle, content: draftContent, updatedAt };
  const existingIndex = merged.findIndex(note => note.id === activeNoteId);
  if (existingIndex >= 0) merged[existingIndex] = draft;
  else merged.push(draft);
  return merged;
}
