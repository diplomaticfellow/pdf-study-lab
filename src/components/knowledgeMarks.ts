import { Mark, mergeAttributes } from "@tiptap/core";

export const StudyTagMark = Mark.create({
  name: "studyTag",
  inclusive: false,
  addAttributes() {
    return { tag: { default: null } };
  },
  parseHTML() {
    return [{
      tag: "span[data-study-tag]",
      getAttrs: node => ({ tag: (node as HTMLElement).dataset.studyTag || null })
    }];
  },
  renderHTML({ HTMLAttributes }) {
    const { tag, ...rest } = HTMLAttributes;
    return ["span", mergeAttributes(rest, {
      "data-study-tag": tag,
      class: "study-tag-token"
    }), 0];
  }
});

export const PinReferenceMark = Mark.create({
  name: "pinReference",
  inclusive: false,
  addAttributes() {
    return {
      pinId: { default: null },
      fileId: { default: null },
      label: { default: "Linked pin" },
      pinNumber: { default: null },
      fileName: { default: null }
    };
  },
  parseHTML() {
    return [{
      tag: "span[data-pin-ref]",
      getAttrs: node => {
        const element = node as HTMLElement;
        return {
          pinId: element.dataset.pinRef || null,
          fileId: element.dataset.pinFile || null,
          label: element.dataset.pinLabel || "Linked pin",
          pinNumber: element.dataset.pinNumber || null,
          fileName: element.dataset.pinFileName || null
        };
      }
    }];
  },
  renderHTML({ HTMLAttributes }) {
    const { pinId, fileId, label, pinNumber, fileName, ...rest } = HTMLAttributes;
    return ["span", mergeAttributes(rest, {
      "data-pin-ref": pinId,
      "data-pin-file": fileId,
      "data-pin-label": label,
      "data-pin-number": pinNumber,
      "data-pin-file-name": fileName,
      class: "knowledge-pin-reference"
    }), 0];
  }
});


export const PDFReferenceMark = Mark.create({
  name: "pdfReference",
  inclusive: false,
  addAttributes() {
    return {
      pdfId: { default: null },
      pdfName: { default: "PDF" },
      page: { default: null },
      label: { default: "Linked PDF" }
    };
  },
  parseHTML() {
    return [{
      tag: "span[data-pdf-ref]",
      getAttrs: node => {
        const element = node as HTMLElement;
        return {
          pdfId: element.dataset.pdfRef || null,
          pdfName: element.dataset.pdfName || "PDF",
          page: element.dataset.pdfPage || null,
          label: element.dataset.pdfLabel || "Linked PDF"
        };
      }
    }];
  },
  renderHTML({ HTMLAttributes }) {
    const { pdfId, pdfName, page, label, ...rest } = HTMLAttributes;
    return ["span", mergeAttributes(rest, {
      "data-pdf-ref": pdfId,
      "data-pdf-name": pdfName,
      "data-pdf-page": page,
      "data-pdf-label": label,
      class: "knowledge-pdf-reference"
    }), 0];
  }
});

export function escapeRichText(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

export function plainTextToRichHtml(value: string): string {
  if (!value) return "<p></p>";
  return value.split(/\r?\n/).map(line => "<p>" + escapeRichText(line) + "</p>").join("");
}

export function richHtmlToPlainText(value: string): string {
  return (value || "")
    .replace(/<br\s*\/?\s*>/gi, "\n")
    .replace(/<\/(p|div|li|h[1-6]|blockquote)>/gi, "\n")
    .replace(/<[^>]*>/g, "")
    .replace(/&nbsp;|&#160;/gi, " ")
    .replace(/&amp;/gi, "&").replace(/&lt;/gi, "<").replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"').replace(/&#39;|&apos;/gi, "'")
    .replace(/\n{3,}/g, "\n\n").trim();
}

export function decoratePlainHashtags(value: string, includeTrailing = false): string {
  if (!value || typeof DOMParser === "undefined") return value;
  const document = new DOMParser().parseFromString(value, "text/html");

  // Older builds could mark a hashtag as soon as its first character was
  // typed. Because the mark is non-inclusive, later letters were left beside
  // it. Rejoin an adjacent continuation before indexing/saving the tag.
  document.body.querySelectorAll<HTMLElement>("span[data-study-tag]").forEach(span => {
    const next = span.nextSibling;
    if (!next || next.nodeType !== Node.TEXT_NODE) return;
    const textNode = next as Text;
    const continuation = textNode.data.match(/^[\p{L}\p{N}\p{M}_/-]+/u)?.[0];
    if (!continuation) return;
    const tag = (span.dataset.studyTag || span.textContent?.replace(/^#/, "") || "") + continuation;
    span.dataset.studyTag = tag;
    span.textContent = "#" + tag;
    textNode.data = textNode.data.slice(continuation.length);
    if (!textNode.data) textNode.remove();
  });

  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const nodes: Text[] = [];
  while (walker.nextNode()) {
    const node = walker.currentNode as Text;
    if (node.parentElement?.closest("a,code,pre,span[data-study-tag],span[data-pin-ref],span[data-note-ref],span[data-pdf-ref]")) continue;
    if (/#\p{L}|#\p{N}/u.test(node.data)) nodes.push(node);
  }
  const pattern = /(?<![\p{L}\p{N}_#])#([\p{L}\p{N}][\p{L}\p{N}\p{M}_/-]*)/gu;
  for (const node of nodes) {
    const text = node.data;
    const fragment = document.createDocumentFragment();
    let cursor = 0;
    let changed = false;
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(text))) {
      const tag = match[1]!;
      const tokenStart = match.index;
      const tokenEnd = tokenStart + tag.length + 1;
      // Do not create a live mark around a token the user is still typing.
      // Save actions pass includeTrailing=true to commit a final trailing tag.
      if (tokenEnd === text.length && !includeTrailing) continue;
      if (tokenStart > cursor) fragment.append(document.createTextNode(text.slice(cursor, tokenStart)));
      const span = document.createElement("span");
      span.setAttribute("data-study-tag", tag);
      span.className = "study-tag-token";
      span.textContent = "#" + tag;
      fragment.append(span);
      cursor = tokenEnd;
      changed = true;
    }
    if (changed) {
      if (cursor < text.length) fragment.append(document.createTextNode(text.slice(cursor)));
      node.replaceWith(fragment);
    }
    pattern.lastIndex = 0;
  }
  return document.body.innerHTML;
}

export const NoteReferenceMark = Mark.create({
  name: "noteReference",
  inclusive: false,
  addAttributes() {
    return {
      noteId: { default: null },
      label: { default: "Linked note" }
    };
  },
  parseHTML() {
    return [{
      tag: "span[data-note-ref]",
      getAttrs: node => {
        const element = node as HTMLElement;
        return {
          noteId: element.dataset.noteRef || null,
          label: element.dataset.noteLabel || "Linked note"
        };
      }
    }];
  },
  renderHTML({ HTMLAttributes }) {
    const { noteId, label, ...rest } = HTMLAttributes;
    return ["span", mergeAttributes(rest, {
      "data-note-ref": noteId,
      "data-note-label": label,
      class: "knowledge-note-reference"
    }), 0];
  }
});


function normalizeStudyTag(value: string): string {
  return (value || "").normalize("NFKC").toLocaleLowerCase()
    .replace(/[\u064B-\u065F\u0670\u06D6-\u06ED]/g, "")
    .replace(/\u0640/g, "")
    .replace(/^#+/, "")
    .trim();
}

const HASHTAG_PATTERN = /(?<![\p{L}\p{N}_#])#([\p{L}\p{N}][\p{L}\p{N}\p{M}_/-]*)/gu;

export function renameHashtagInPlainText(value: string, fromTag: string, toTag: string): string {
  const source = normalizeStudyTag(fromTag);
  return (value || "").replace(HASHTAG_PATTERN, (match, label: string) =>
    normalizeStudyTag(label) === source ? "#" + toTag : match
  );
}

export function renameHashtagInRichHtml(value: string, fromTag: string, toTag: string): string {
  if (!value || typeof DOMParser === "undefined") return renameHashtagInPlainText(value, fromTag, toTag);
  const document = new DOMParser().parseFromString(value, "text/html");
  const source = normalizeStudyTag(fromTag);

  document.body.querySelectorAll<HTMLElement>("span[data-study-tag]").forEach(element => {
    const current = element.dataset.studyTag || "";
    if (normalizeStudyTag(current) === source) {
      element.dataset.studyTag = toTag;
      element.textContent = "#" + toTag;
    }
  });

  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const nodes: Text[] = [];
  while (walker.nextNode()) {
    const node = walker.currentNode as Text;
    if (node.parentElement?.closest("span[data-study-tag],span[data-pin-ref],span[data-note-ref],span[data-pdf-ref],code,pre")) continue;
    if (HASHTAG_PATTERN.test(node.data)) nodes.push(node);
    HASHTAG_PATTERN.lastIndex = 0;
  }

  for (const node of nodes) {
    const next = renameHashtagInPlainText(node.data, fromTag, toTag);
    if (next !== node.data) node.data = next;
  }
  return document.body.innerHTML;
}



export function updatePDFReferenceLabelInRichHtml(value: string, fileId: string, fileName: string): string {
  if (!value || typeof DOMParser === "undefined") return value;
  const document = new DOMParser().parseFromString(value, "text/html");
  document.body.querySelectorAll<HTMLElement>("span[data-pdf-ref]").forEach(element => {
    if (element.dataset.pdfRef !== fileId) return;
    const page = Number(element.dataset.pdfPage) || 0;
    const label = "[[" + fileName + (page > 0 ? "#p=" + page : "") + "]]";
    element.dataset.pdfName = fileName;
    element.dataset.pdfLabel = label;
    element.textContent = label;
  });
  document.body.querySelectorAll<HTMLElement>("span[data-pin-ref]").forEach(element => {
    if (element.dataset.pinFile !== fileId || !element.dataset.pinNumber) return;
    const label = "[[" + fileName + "#pin=" + element.dataset.pinNumber + "]]";
    element.dataset.pinFileName = fileName;
    element.dataset.pinLabel = label;
    element.textContent = label;
  });
  return document.body.innerHTML;
}

export function updateNoteReferenceLabelInRichHtml(value: string, noteId: string, title: string): string {
  if (!value || typeof DOMParser === "undefined") return value;
  const document = new DOMParser().parseFromString(value, "text/html");
  document.body.querySelectorAll<HTMLElement>("span[data-note-ref]").forEach(element => {
    if (element.dataset.noteRef !== noteId) return;
    const label = "[[" + title + "]]";
    element.dataset.noteLabel = label;
    element.textContent = label;
  });
  return document.body.innerHTML;
}
