import type { StudyPin } from "./pinNotes";
import type { PDFMark } from "./pdfMarks";
import type { StudyNote } from "./standaloneNotes";

export type KnowledgeSourceType = "pin" | "text" | "note";
export interface KnowledgeSource {
  id: string; type: KnowledgeSourceType; fileId: string; fileName: string;
  page: number; title: string; content: string; plainText: string;
  pinId?: string; markId?: string; noteId?: string;
}
export interface TagOccurrence extends KnowledgeSource { tag: string; snippet: string; }
export interface TagSummary { tag: string; normalized: string; count: number; }
export interface KnowledgeIndex { tags: TagSummary[]; occurrences: TagOccurrence[]; sources: KnowledgeSource[]; }
export interface PinReferenceOption {
  id: string; fileId: string; page: number; number: number; title: string;
  fileName: string; label: string; searchText: string;
}
export interface PDFReferenceOption {
  id: string; fileId: string; title: string; label: string; searchText: string;
}
export interface PDFReferenceTarget { fileId: string; page?: number; }
export interface KnowledgeBacklink {
  id: string;
  type: KnowledgeSourceType;
  title: string;
  description: string;
  noteId?: string;
  fileId?: string;
  page?: number;
  pinId?: string;
  markId?: string;
}
export type KnowledgeNodeType = "bookFolder" | "noteFolder" | "pdf" | "pin" | "text" | "note" | "tag";
export interface KnowledgeNode {
  id: string; type: KnowledgeNodeType; label: string; subtitle?: string;
  fileId?: string; page?: number; pinId?: string; markId?: string; noteId?: string; tag?: string;
  folderId?: string; folderScope?: "pdf" | "note";
}
export interface KnowledgeEdge { id: string; source: string; target: string; type: "contains" | "tag" | "reference" | "pdf-reference"; }
export interface KnowledgeGraphData { nodes: KnowledgeNode[]; edges: KnowledgeEdge[]; }

export interface KnowledgeGraphFolderCollection {
  folders: readonly { id: string; name: string; parentId: string | null }[];
  assignments: Readonly<Record<string, string>>;
}

export function isKnowledgeFolderNode(node: Pick<KnowledgeNode, "type">): boolean {
  return node.type === "bookFolder" || node.type === "noteFolder";
}

/**
 * Build the hover neighbourhood without allowing unrelated books to leak into
 * one another through shared tags or notes.
 *
 * Ordinary nodes are deliberately one edge deep. A folder is a container:
 * expand its nested folders and assigned PDFs/notes, then walk the networks
 * belonging to those resources. Traversal may cross tags and standalone-note
 * links, but never crosses into a PDF outside the folder or annotations owned
 * by a PDF outside the folder.
 */
export function isKnowledgeHoverEdgeVisible(
  hoveredNode: Pick<KnowledgeNode, "id" | "type">,
  edge: KnowledgeEdge,
  highlightedNodeIds: ReadonlySet<string>
): boolean {
  // A normal node reveals only its own incoming/outgoing edges. Folder hovers
  // reveal the edges inside the folder's bounded network.
  return isKnowledgeFolderNode(hoveredNode)
    ? highlightedNodeIds.has(edge.source) && highlightedNodeIds.has(edge.target)
    : edge.source === hoveredNode.id || edge.target === hoveredNode.id;
}

export function findKnowledgeHoverNodeIds(
  startId: string,
  nodes: readonly KnowledgeNode[],
  edges: readonly KnowledgeEdge[]
): Set<string> {
  const nodeById = new Map(nodes.map(node => [node.id, node]));
  const start = nodeById.get(startId);
  const result = new Set<string>([startId]);
  if (!start) return result;

  if (!isKnowledgeFolderNode(start)) {
    for (const edge of edges) {
      if (edge.source === startId) result.add(edge.target);
      else if (edge.target === startId) result.add(edge.source);
    }
    return result;
  }

  // Only descend into child folders. Do not pull in ancestors or sibling folders.
  const folderIds = new Set<string>([startId]);
  const pendingFolders = [startId];
  while (pendingFolders.length) {
    const current = pendingFolders.pop()!;
    for (const edge of edges) {
      if (edge.type !== "contains" || edge.source !== current) continue;
      const child = nodeById.get(edge.target);
      if (child && isKnowledgeFolderNode(child) && !folderIds.has(child.id)) {
        folderIds.add(child.id);
        pendingFolders.push(child.id);
      }
    }
  }

  const resourceIds = new Set<string>();
  const memberPDFIds = new Set<string>();
  for (const folderId of folderIds) {
    for (const edge of edges) {
      if (edge.type !== "contains" || edge.source !== folderId) continue;
      const child = nodeById.get(edge.target);
      if (!child || isKnowledgeFolderNode(child)) continue;
      resourceIds.add(child.id);
      if (child.type === "pdf") memberPDFIds.add(child.id);
    }
  }

  const belongsToFolderNetwork = (node: KnowledgeNode): boolean => {
    if (isKnowledgeFolderNode(node)) return folderIds.has(node.id);
    if (node.type === "pdf") return resourceIds.has(node.id);
    if (node.type === "pin" || node.type === "text") {
      return Boolean(node.fileId && memberPDFIds.has("pdf:" + node.fileId));
    }
    // Standalone notes and tags can form meaningful links between contents.
    return node.type === "note" || node.type === "tag";
  };

  // Seed all resources assigned anywhere under the hovered folder, then walk
  // their allowed network. External PDFs and their page annotations are hard
  // boundaries, even when an in-folder note links to them.
  const visited = new Set<string>([...folderIds, ...resourceIds]);
  const frontier = [...resourceIds];
  while (frontier.length) {
    const current = frontier.pop()!;
    for (const edge of edges) {
      const neighbourId = edge.source === current ? edge.target : edge.target === current ? edge.source : null;
      if (!neighbourId || visited.has(neighbourId)) continue;
      const neighbour = nodeById.get(neighbourId);
      if (!neighbour || !belongsToFolderNetwork(neighbour)) continue;
      visited.add(neighbourId);
      frontier.push(neighbourId);
    }
  }

  for (const id of visited) result.add(id);
  return result;
}

export function stripMarkup(value: string): string {
  return (value || "")
    .replace(/<br\s*\/?\s*>/gi, " ")
    .replace(/<\/(p|div|li|h[1-6]|blockquote)>/gi, " ")
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;|&#160;/gi, " ")
    .replace(/&amp;/gi, "&").replace(/&lt;/gi, "<").replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"').replace(/&#39;|&apos;/gi, "'")
    .replace(/\s+/g, " ").trim();
}

export function normalizeTag(tag: string): string {
  return tag.normalize("NFKC").toLocaleLowerCase()
    .replace(/[\u064B-\u065F\u0670\u06D6-\u06ED]/g, "")
    .replace(/\u0640/g, "")
    .replace(/^#+/, "")
    .trim();
}

export function extractHashtags(value: string): string[] {
  const text = stripMarkup(value);
  const found = new Map<string, string>();
  const pattern = /(?<![\p{L}\p{N}_#])#([\p{L}\p{N}][\p{L}\p{N}\p{M}_/-]*)/gu;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text))) {
    const display = match[1]!;
    const normalized = normalizeTag(display);
    if (normalized && !found.has(normalized)) found.set(normalized, display);
  }
  return Array.from(found.values());
}

export function extractPinReferenceIds(htmlOrText: string): string[] {
  const found = new Set<string>();
  const pattern = /data-pin-ref=["']([^"'<>]+)["']/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(htmlOrText || ""))) found.add(match[1]!);
  const textPattern = /\[\[pin:([^\]|]+)(?:\|[^\]]*)?\]\]/g;
  while ((match = textPattern.exec(htmlOrText || ""))) found.add(match[1]!);
  return Array.from(found);
}


export function createPDFReferenceOptions(
  files: readonly { id: string; name: string }[]
): PDFReferenceOption[] {
  return files.map(file => ({
    id: file.id,
    fileId: file.id,
    title: file.name,
    label: "[[" + file.name + "]]",
    searchText: file.name
  })).sort((a, b) => a.title.localeCompare(b.title));
}

/** Read stable PDF IDs and optional page targets from editor-generated rich text marks. */
export function extractPDFReferenceTargets(htmlOrText: string): PDFReferenceTarget[] {
  const targets = new Map<string, PDFReferenceTarget>();
  const spanPattern = /<span\b([^>]*)>/gi;
  let match: RegExpExecArray | null;
  while ((match = spanPattern.exec(htmlOrText || ""))) {
    const attrs = match[1] || "";
    const id = attrs.match(/\bdata-pdf-ref\s*=\s*["']([^"'<>]+)["']/i)?.[1];
    if (!id) continue;
    const rawPage = attrs.match(/\bdata-pdf-page\s*=\s*["'](\d+)["']/i)?.[1];
    const page = rawPage ? Number(rawPage) : undefined;
    const previous = targets.get(id);
    targets.set(id, {
      fileId: id,
      ...(page && Number.isSafeInteger(page) && page > 0 ? { page } : {}),
      ...(previous?.page && !page ? { page: previous.page } : {})
    });
  }
  return Array.from(targets.values());
}

export function extractPDFReferenceIds(htmlOrText: string): string[] {
  return extractPDFReferenceTargets(htmlOrText).map(target => target.fileId);
}

function toKnowledgeBacklink(source: KnowledgeSource): KnowledgeBacklink {
  return {
    id: source.id,
    type: source.type,
    title: source.title || (source.type === "text" ? "Text snippet" : "Untitled note"),
    description: source.type === "note" ? "Standalone note" : source.fileName + " · page " + source.page,
    ...(source.noteId ? { noteId: source.noteId } : {}),
    ...(source.fileId ? { fileId: source.fileId } : {}),
    ...(source.page > 0 ? { page: source.page } : {}),
    ...(source.pinId ? { pinId: source.pinId } : {}),
    ...(source.markId ? { markId: source.markId } : {})
  };
}

export function findPDFBacklinks(index: KnowledgeIndex, fileId: string): KnowledgeBacklink[] {
  return index.sources
    .filter(source => source.fileId !== fileId && extractPDFReferenceTargets(source.content).some(target => target.fileId === fileId))
    .map(toKnowledgeBacklink);
}

export function findNoteBacklinks(index: KnowledgeIndex, noteId: string): KnowledgeBacklink[] {
  return index.sources
    .filter(source => source.noteId !== noteId && extractNoteReferenceIds(source.content).includes(noteId))
    .map(toKnowledgeBacklink);
}

export function extractNoteReferenceIds(htmlOrText: string): string[] {
  const found = new Set<string>();
  const pattern = /data-note-ref=["']([^"'<>]+)["']/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(htmlOrText || ""))) found.add(match[1]!);
  const textPattern = /\[\[note:([^\]|]+)(?:\|[^\]]*)?\]\]/g;
  while ((match = textPattern.exec(htmlOrText || ""))) found.add(match[1]!);
  return Array.from(found);
}

function excerptForTag(text: string, tag: string): string {
  const index = text.toLocaleLowerCase().indexOf("#" + tag.toLocaleLowerCase());
  if (index < 0) return text.slice(0, 180);
  const start = Math.max(0, index - 70);
  const end = Math.min(text.length, index + tag.length + 100);
  return (start ? "… " : "") + text.slice(start, end).trim() + (end < text.length ? " …" : "");
}

export function createPinReferenceOptions(
  files: readonly { id: string; name: string }[],
  pinsByFile: Readonly<Record<string, readonly StudyPin[]>>
): PinReferenceOption[] {
  return files.flatMap(file => (pinsByFile[file.id] ?? []).map(pin => {
    const title = pin.noteTitle || "Pin " + pin.number;
    return {
      id: pin.id, fileId: file.id, page: pin.page, number: pin.number, title,
      fileName: file.name, label: "@Pin " + pin.number + " · " + file.name,
      searchText: ["Pin " + pin.number, pin.number, title, file.name, stripMarkup(pin.noteContent)].join(" ")
    };
  })).sort((a, b) => a.fileName.localeCompare(b.fileName) || a.number - b.number);
}

export function buildKnowledgeIndex(
  files: readonly { id: string; name: string }[],
  pinsByFile: Readonly<Record<string, readonly StudyPin[]>>,
  marksByFile: Readonly<Record<string, readonly PDFMark[]>>,
  notes: readonly StudyNote[] = []
): KnowledgeIndex {
  const sources: KnowledgeSource[] = [];
  const occurrences: TagOccurrence[] = [];
  const tagLabels = new Map<string, string>();

  for (const file of files) {
    for (const pin of pinsByFile[file.id] ?? []) {
      const content = [pin.noteTitle || "", pin.noteContent || ""].filter(Boolean).join("\n");
      const plainText = stripMarkup(content);
      const source: KnowledgeSource = {
        id: "pin:" + file.id + ":" + pin.id, type: "pin", fileId: file.id,
        fileName: file.name, page: pin.page, title: pin.noteTitle || "Pin " + pin.number,
        content, plainText, pinId: pin.id
      };
      sources.push(source);
      for (const tag of extractHashtags(content)) {
        const normalized = normalizeTag(tag);
        if (!tagLabels.has(normalized)) tagLabels.set(normalized, tag);
        occurrences.push({ ...source, tag, snippet: excerptForTag(plainText, tag) });
      }
    }
    for (const mark of marksByFile[file.id] ?? []) {
      if (mark.type !== "text") continue;
      const content = String(mark.textHtml || mark.text || "");
      const plainText = stripMarkup(content);
      if (!plainText.trim()) continue;
      const source: KnowledgeSource = {
        id: "text:" + file.id + ":" + mark.id, type: "text", fileId: file.id,
        fileName: file.name, page: mark.page, title: plainText.slice(0, 72) || "Text annotation",
        content, plainText, markId: mark.id
      };
      sources.push(source);
      for (const tag of extractHashtags(content)) {
        const normalized = normalizeTag(tag);
        if (!tagLabels.has(normalized)) tagLabels.set(normalized, tag);
        occurrences.push({ ...source, tag, snippet: excerptForTag(plainText, tag) });
      }
    }
  }

  for (const note of notes) {
    const content = [note.title || "", note.content || ""].filter(Boolean).join("\n");
    const plainText = stripMarkup(content);
    const source: KnowledgeSource = {
      id: "note:" + note.id, type: "note", fileId: "", fileName: "Standalone note",
      page: 0, title: note.title || "Untitled note", content, plainText, noteId: note.id
    };
    sources.push(source);
    for (const tag of extractHashtags(content)) {
      const normalized = normalizeTag(tag);
      if (!tagLabels.has(normalized)) tagLabels.set(normalized, tag);
      occurrences.push({ ...source, tag, snippet: excerptForTag(plainText, tag) });
    }
  }

  const counts = new Map<string, number>();
  for (const occurrence of occurrences) {
    const key = normalizeTag(occurrence.tag);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const tags = Array.from(counts.entries())
    .map(([normalized, count]) => ({ tag: tagLabels.get(normalized) || normalized, normalized, count }))
    .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag));
  return { tags, occurrences, sources };
}

export function buildKnowledgeGraph(
  files: readonly { id: string; name: string }[],
  pinsByFile: Readonly<Record<string, readonly StudyPin[]>>,
  marksByFile: Readonly<Record<string, readonly PDFMark[]>>,
  index: KnowledgeIndex,
  pdfFolders: KnowledgeGraphFolderCollection = { folders: [], assignments: {} },
  noteFolders: KnowledgeGraphFolderCollection = { folders: [], assignments: {} }
): KnowledgeGraphData {
  const nodes: KnowledgeNode[] = [];
  const edges: KnowledgeEdge[] = [];
  const nodeIds = new Set<string>();
  const edgeIds = new Set<string>();
  const addNode = (node: KnowledgeNode) => {
    if (!nodeIds.has(node.id)) { nodeIds.add(node.id); nodes.push(node); }
  };
  const addEdge = (source: string, target: string, type: KnowledgeEdge["type"]) => {
    if (source === target || !nodeIds.has(source) || !nodeIds.has(target)) return;
    const id = [source, target, type].join("|");
    if (!edgeIds.has(id)) { edgeIds.add(id); edges.push({ id, source, target, type }); }
  };

  const addFolderNodes = (collection: KnowledgeGraphFolderCollection, scope: "pdf" | "note") => {
    for (const folder of collection.folders) {
      addNode({
        id: "folder:" + scope + ":" + folder.id,
        type: scope === "pdf" ? "bookFolder" : "noteFolder",
        label: folder.name,
        subtitle: scope === "pdf" ? "PDF folder" : "Note folder",
        folderId: folder.id,
        folderScope: scope
      });
    }
  };
  // Folder nodes are registered first so the visual hierarchy starts with folders.
  addFolderNodes(pdfFolders, "pdf");
  addFolderNodes(noteFolders, "note");
  for (const file of files) addNode({ id: "pdf:" + file.id, type: "pdf", label: file.name, fileId: file.id });
  for (const source of index.sources) {
    addNode({
      id: source.id, type: source.type,
      label: source.title || (source.type === "text" ? "Text snippet" : "Untitled note"),
      subtitle: source.type === "note" ? "Standalone note" : source.fileName + " · p. " + source.page,
      fileId: source.fileId, page: source.page, pinId: source.pinId, markId: source.markId, noteId: source.noteId
    });
    if (source.fileId) addEdge("pdf:" + source.fileId, source.id, "contains");
    for (const tag of extractHashtags(source.content)) {
      const normalized = normalizeTag(tag);
      const tagId = "tag:" + normalized;
      addNode({ id: tagId, type: "tag", label: "#" + tag, tag: normalized });
      addEdge(source.id, tagId, "tag");
    }
  }
  // Connect folder trees and their contents after all target nodes exist.
  const connectFolderCollection = (
    collection: KnowledgeGraphFolderCollection,
    scope: "pdf" | "note",
    itemNodeId: (itemId: string) => string
  ) => {
    const folderIds = new Set(collection.folders.map(folder => folder.id));
    for (const folder of collection.folders) {
      if (folder.parentId && folderIds.has(folder.parentId)) {
        addEdge("folder:" + scope + ":" + folder.parentId, "folder:" + scope + ":" + folder.id, "contains");
      }
    }
    for (const [itemId, folderId] of Object.entries(collection.assignments)) {
      if (folderIds.has(folderId)) addEdge("folder:" + scope + ":" + folderId, itemNodeId(itemId), "contains");
    }
  };
  connectFolderCollection(pdfFolders, "pdf", itemId => "pdf:" + itemId);
  connectFolderCollection(noteFolders, "note", itemId => "note:" + itemId);

  // Resolve pin and PDF references after all note nodes are registered, so links
  // work regardless of PDF order or the order in which users created their notes.
  // PDF-to-note relationships remain visible by default and can be manually filtered.
  for (const source of index.sources) {
    for (const target of extractPDFReferenceTargets(source.content)) {
      if (files.some(file => file.id === target.fileId)) {
        addEdge(source.id, "pdf:" + target.fileId, "pdf-reference");
      }
    }
  }
  for (const source of index.sources) {
    for (const targetPinId of extractPinReferenceIds(source.content)) {
      const target = index.sources.find(candidate => candidate.type === "pin" && candidate.pinId === targetPinId);
      if (target) addEdge(source.id, target.id, "reference");
    }
  }
  for (const source of index.sources) {
    for (const targetNoteId of extractNoteReferenceIds(source.content)) {
      const target = index.sources.find(candidate => candidate.type === "note" && candidate.noteId === targetNoteId);
      if (target) addEdge(source.id, target.id, "reference");
    }
  }
  return { nodes, edges };
}
