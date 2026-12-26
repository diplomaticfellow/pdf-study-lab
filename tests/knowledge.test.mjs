import test from "node:test";
import assert from "node:assert/strict";
import { renameHashtagInPlainText } from "../src/components/knowledgeMarks.ts";
import {
  buildKnowledgeGraph,
  buildKnowledgeIndex,
  createPinReferenceOptions,
  extractHashtags,
  extractPDFReferenceIds,
  extractPDFReferenceTargets,
  findPDFBacklinks,
  findNoteBacklinks,
  findKnowledgeHoverNodeIds,
  isKnowledgeHoverEdgeVisible,
  extractNoteReferenceIds,
  extractPinReferenceIds,
  normalizeTag
} from "../src/utils/knowledge.ts";
import { createNoteReferenceOptions, markdownFilename, richHtmlToMarkdown, searchStandaloneNotes } from "../src/utils/standaloneNotes.ts";
import { findEditorMention } from "../src/utils/editorMentions.ts";

test("hashtags are extracted, case-insensitively normalized and unique per source", () => {
  assert.deepEqual(extractHashtags("<p>Explain #Tawheed and #Aqeedah, then revisit #Tawheed.</p>"), ["Tawheed", "Aqeedah"]);
  assert.equal(normalizeTag("Tawheed"), "tawheed");
});

test("hashtags work after punctuation and Arabic diacritics normalize to the same tag", () => {
  const tags = extractHashtags("Principle:#Tawheed, #العَقِيدَة and ##not-a-tag; C# is not a tag.");
  assert.deepEqual(tags, ["Tawheed", "العَقِيدَة"]);
  assert.equal(normalizeTag("العَقِيدَة"), normalizeTag("العقيدة"));
});

test("the knowledge index finds tags in numbered pin notes and PDF text annotations across PDFs", () => {
  const files = [{ id: "a", name: "Usul al-Thalatha.pdf" }, { id: "b", name: "Another book.pdf" }];
  const pins = {
    a: [{ id: "pin-a", type: "pin", page: 12, x: .3, y: .4, color: "#7aa2f7", number: 1, noteTitle: "First note", noteContent: "<p>Principle: #Tawheed</p>", createdAt: 1, updatedAt: 1 }],
    b: [{ id: "pin-b", type: "pin", page: 7, x: .5, y: .5, color: "#7aa2f7", number: 1, noteTitle: "Second note", noteContent: "<p>#Tawheed is mentioned again.</p>", createdAt: 1, updatedAt: 1 }]
  };
  const marks = {
    a: [],
    b: [{ id: "text-b", type: "text", page: 9, color: "#bb9af7", text: "A snippet about #Tawheed", textHtml: "<p>A snippet about <span data-study-tag=\"Tawheed\">#Tawheed</span></p>", createdAt: 1, updatedAt: 1 }]
  };
  const index = buildKnowledgeIndex(files, pins, marks);
  const tawheed = index.tags.find(tag => tag.normalized === "tawheed");
  assert.equal(tawheed?.count, 3);
  assert.deepEqual(new Set(index.occurrences.map(item => item.fileId)), new Set(["a", "b"]));
  assert.ok(index.occurrences.some(item => item.type === "text" && item.page === 9));
});

test("pin references are extracted from rich text and produce cross-note graph edges", () => {
  const files = [{ id: "a", name: "First.pdf" }, { id: "b", name: "Second.pdf" }];
  const pins = {
    a: [{ id: "pin-a", type: "pin", page: 2, x: .2, y: .2, color: "#7aa2f7", number: 1, noteTitle: "Source", noteContent: '<p>See <span data-pin-ref="pin-b" data-pin-file="b">@Pin 2</span></p>', createdAt: 1, updatedAt: 1 }],
    b: [{ id: "pin-b", type: "pin", page: 8, x: .3, y: .3, color: "#7aa2f7", number: 2, noteTitle: "Target", noteContent: "<p>#Tawheed</p>", createdAt: 1, updatedAt: 1 }]
  };
  const refs = extractPinReferenceIds(pins.a[0].noteContent);
  assert.deepEqual(refs, ["pin-b"]);
  const index = buildKnowledgeIndex(files, pins, { a: [], b: [] });
  const graph = buildKnowledgeGraph(files, pins, { a: [], b: [] }, index);
  assert.ok(graph.edges.some(edge => edge.type === "reference" && edge.source === "pin:a:pin-a" && edge.target === "pin:b:pin-b"));
  assert.ok(graph.edges.some(edge => edge.type === "tag" && edge.target === "tag:tawheed"));
});

test("pin reference suggestions include notes from the entire library", () => {
  const options = createPinReferenceOptions(
    [{ id: "a", name: "Usul al-Thalatha.pdf" }],
    { a: [{ id: "pin-a", type: "pin", page: 4, x: 0, y: 0, color: "#7aa2f7", number: 3, noteTitle: "Tawheed principle", noteContent: "", createdAt: 1, updatedAt: 1 }] }
  );
  assert.equal(options.length, 1);
  assert.match(options[0].label, /Pin 3/);
  assert.match(options[0].searchText, /Tawheed/);
  assert.match(options[0].searchText, /Pin 3/);
});


test("standalone notes contribute tags and cross-note references to the knowledge graph", () => {
  const notes = [
    { id: "note-a", title: "The meaning of Tawheed", content: '<p>#Tawheed connects to <span data-note-ref="note-b" data-note-label="Conditions of Tawheed">[[Conditions of Tawheed]]</span></p>', createdAt: 1, updatedAt: 1 },
    { id: "note-b", title: "Conditions of Tawheed", content: "<p>Seven conditions.</p>", createdAt: 1, updatedAt: 1 }
  ];
  assert.deepEqual(extractNoteReferenceIds(notes[0].content), ["note-b"]);
  const index = buildKnowledgeIndex([], {}, {}, notes);
  assert.ok(index.tags.some(tag => tag.normalized === "tawheed"));
  const graph = buildKnowledgeGraph([], {}, {}, index);
  assert.ok(graph.nodes.some(node => node.type === "note" && node.noteId === "note-a"));
  assert.ok(graph.edges.some(edge => edge.type === "reference" && edge.source === "note:note-a" && edge.target === "note:note-b"));
});


test("hashtag rename updates matching tags without touching embedded hashes", () => {
  assert.equal(
    renameHashtagInPlainText("Explain #Tawheed, #العَقِيدَة and C#.", "العقيدة", "Aqeedah"),
    "Explain #Tawheed, #Aqeedah and C#."
  );
  assert.equal(
    renameHashtagInPlainText("Use #Tawheed and #tawheed again", "Tawheed", "IslamicAqeedah"),
    "Use #IslamicAqeedah and #IslamicAqeedah again"
  );
});


test("standalone notes are searchable and provide wikilink suggestions", () => {
  const notes = [
    { id: "n1", title: "Tawheed", content: "<p>One worship.</p>", createdAt: 1, updatedAt: 1 },
    { id: "n2", title: "Shirk", content: "<p>Opposite of Tawheed.</p>", createdAt: 1, updatedAt: 1 }
  ];
  assert.deepEqual(searchStandaloneNotes(notes, "opposite").map(note => note.id), ["n2"]);
  const options = createNoteReferenceOptions(notes);
  assert.equal(options.length, 2);
  assert.equal(options.find(option => option.id === "n1")?.label, "[[Tawheed]]");
});


test("Markdown export sanitizes filenames and preserves readable plain-text content", () => {
  assert.equal(markdownFilename('Tawheed: "Principles"/Notes'), "Tawheed- -Principles--Notes.md");
  assert.equal(richHtmlToMarkdown("<p>#Tawheed &amp; Shirk</p>"), "#Tawheed & Shirk");
});


test("editor autocomplete detects the latest @, [[ and # trigger", () => {
  assert.deepEqual(findEditorMention("Review @Pin 2"), { kind: "pin", query: "Pin 2", start: 7 });
  assert.deepEqual(findEditorMention("See [[Conditions of Tawheed"), { kind: "note", query: "Conditions of Tawheed", start: 4 });
  assert.deepEqual(findEditorMention("Use #Tawheed"), { kind: "tag", query: "Tawheed", start: 4 });
  assert.deepEqual(findEditorMention("See @Pin 2 then #Tawheed"), { kind: "tag", query: "Tawheed", start: 16 });
  assert.equal(findEditorMention("C#"), null);
  assert.equal(findEditorMention("contact@example.com"), null);
});

test("PDF references extract stable IDs and optional page targets", () => {
  const html = '<p>Read <span data-pdf-ref="file-a" data-pdf-name="Kitab at-Tawhid.pdf" data-pdf-page="14">[[Kitab at-Tawhid.pdf#p=14]]</span> and <span data-pdf-ref="file-b" data-pdf-name="Usul al-Thalatha.pdf">[[Usul al-Thalatha.pdf]]</span>.</p>';
  assert.deepEqual(extractPDFReferenceTargets(html), [
    { fileId: "file-a", page: 14 },
    { fileId: "file-b" }
  ]);
  assert.deepEqual(extractPDFReferenceIds(html), ["file-a", "file-b"]);
});

test("PDF references create separately typed PDF-to-note graph edges", () => {
  const files = [{ id: "book-a", name: "Kitab at-Tawhid.pdf" }];
  const notes = [{
    id: "note-a",
    title: "Tawheed",
    content: '<p>Read <span data-pdf-ref="book-a" data-pdf-name="Kitab at-Tawhid.pdf" data-pdf-page="14">[[Kitab at-Tawhid.pdf#p=14]]</span>.</p>',
    createdAt: 1,
    updatedAt: 1
  }];
  const index = buildKnowledgeIndex(files, {}, {}, notes);
  const graph = buildKnowledgeGraph(files, {}, {}, index);
  assert.ok(graph.edges.some(edge => edge.type === "pdf-reference" && edge.source === "note:note-a" && edge.target === "pdf:book-a"));
});

test("PDF backlinks are derived from notes and exclude the PDF's own page notes", () => {
  const files = [{ id: "book-a", name: "Kitab at-Tawhid.pdf" }, { id: "book-b", name: "Usul.pdf" }];
  const notes = [
    { id: "note-a", title: "Tawheed", content: '<p><span data-pdf-ref="book-a" data-pdf-page="14">Book</span></p>', createdAt: 1, updatedAt: 1 }
  ];
  const pins = {
    "book-b": [{ id: "pin-b", type: "pin", page: 3, x: .2, y: .2, color: "#7aa2f7", number: 2, noteTitle: "Reference", noteContent: '<p><span data-pdf-ref="book-a">Book</span></p>', createdAt: 1, updatedAt: 1 }]
  };
  const index = buildKnowledgeIndex(files, pins, {}, notes);
  const backlinks = findPDFBacklinks(index, "book-a");
  assert.deepEqual(backlinks.map(item => item.id).sort(), ["note:note-a", "pin:book-b:pin-b"]);
  assert.equal(backlinks.find(item => item.noteId)?.description, "Standalone note");
});

test("note backlinks are derived from stable note IDs, not displayed note titles", () => {
  const notes = [
    { id: "note-a", title: "A title that may change", content: "<p></p>", createdAt: 1, updatedAt: 1 },
    { id: "note-b", title: "References A", content: '<p><span data-note-ref="note-a" data-note-label="[[A title that may change]]">[[A title that may change]]</span></p>', createdAt: 1, updatedAt: 1 }
  ];
  const index = buildKnowledgeIndex([], {}, {}, notes);
  assert.deepEqual(findNoteBacklinks(index, "note-a").map(item => item.noteId), ["note-b"]);
});

test("folder nodes preserve nested hierarchy and connect assigned PDFs and standalone notes", () => {
  const files = [{ id: "book-a", name: "Kitab at-Tawhid.pdf" }];
  const notes = [{ id: "note-a", title: "Tawheed", content: "<p>#Tawheed</p>", createdAt: 1, updatedAt: 1 }];
  const index = buildKnowledgeIndex(files, {}, {}, notes);
  const pdfFolders = {
    folders: [
      { id: "root", name: "Aqeedah", parentId: null },
      { id: "books", name: "Books", parentId: "root" }
    ],
    assignments: { "book-a": "books" }
  };
  const noteFolders = {
    folders: [{ id: "study-notes", name: "Study notes", parentId: null }],
    assignments: { "note-a": "study-notes" }
  };
  const graph = buildKnowledgeGraph(files, {}, {}, index, pdfFolders, noteFolders);
  assert.ok(graph.nodes.some(node => node.id === "folder:pdf:root" && node.type === "bookFolder"));
  assert.ok(graph.nodes.some(node => node.id === "folder:note:study-notes" && node.type === "noteFolder"));
  assert.ok(graph.edges.some(edge => edge.source === "folder:pdf:root" && edge.target === "folder:pdf:books" && edge.type === "contains"));
  assert.ok(graph.edges.some(edge => edge.source === "folder:pdf:books" && edge.target === "pdf:book-a"));
  assert.ok(graph.edges.some(edge => edge.source === "folder:note:study-notes" && edge.target === "note:note-a"));
});

test("ordinary PDF hover is one edge deep and does not include a PDF linked from its neighbour", () => {
  const nodes = [
    { id: "pdf:book-a", type: "pdf", fileId: "book-a", label: "Book A" },
    { id: "pin:book-a:p1", type: "pin", fileId: "book-a", label: "Pin 1" },
    { id: "tag:tawheed", type: "tag", label: "#Tawheed" },
    { id: "note:one", type: "note", noteId: "one", label: "Related note" },
    { id: "pdf:book-b", type: "pdf", fileId: "book-b", label: "Book B" }
  ];
  const edges = [
    { id: "a", source: "pdf:book-a", target: "pin:book-a:p1", type: "contains" },
    { id: "b", source: "pin:book-a:p1", target: "tag:tawheed", type: "tag" },
    { id: "c", source: "tag:tawheed", target: "note:one", type: "tag" },
    { id: "d", source: "note:one", target: "pdf:book-b", type: "pdf-reference" }
  ];
  assert.deepEqual(
    [...findKnowledgeHoverNodeIds("pdf:book-a", nodes, edges)].sort(),
    ["pdf:book-a", "pin:book-a:p1"].sort()
  );
  assert.deepEqual(
    [...findKnowledgeHoverNodeIds("pin:book-a:p1", nodes, edges)].sort(),
    ["pdf:book-a", "pin:book-a:p1", "tag:tawheed"].sort()
  );
});

test("folder hover traverses its child folders and contained book network but stops at external PDFs", () => {
  const nodes = [
    { id: "folder:pdf:root", type: "bookFolder", folderId: "root", label: "Creed" },
    { id: "folder:pdf:child", type: "bookFolder", folderId: "child", label: "Foundations" },
    { id: "pdf:book-a", type: "pdf", fileId: "book-a", label: "Book A" },
    { id: "pdf:book-b", type: "pdf", fileId: "book-b", label: "Book B" },
    { id: "pin:book-a:p1", type: "pin", fileId: "book-a", label: "Pin 1" },
    { id: "text:book-b:t1", type: "text", fileId: "book-b", label: "Text 1" },
    { id: "tag:tawheed", type: "tag", label: "#Tawheed" },
    { id: "note:one", type: "note", noteId: "one", label: "Related note" },
    { id: "pdf:external", type: "pdf", fileId: "external", label: "Unrelated book" },
    { id: "pin:external:p1", type: "pin", fileId: "external", label: "External pin" },
    { id: "folder:pdf:sibling", type: "bookFolder", folderId: "sibling", label: "Other subject" }
  ];
  const edges = [
    { id: "a", source: "folder:pdf:root", target: "folder:pdf:child", type: "contains" },
    { id: "b", source: "folder:pdf:child", target: "pdf:book-a", type: "contains" },
    { id: "c", source: "folder:pdf:root", target: "pdf:book-b", type: "contains" },
    { id: "d", source: "pdf:book-a", target: "pin:book-a:p1", type: "contains" },
    { id: "e", source: "pdf:book-b", target: "text:book-b:t1", type: "contains" },
    { id: "f", source: "pin:book-a:p1", target: "tag:tawheed", type: "tag" },
    { id: "g", source: "tag:tawheed", target: "note:one", type: "tag" },
    { id: "h", source: "note:one", target: "pdf:external", type: "pdf-reference" },
    { id: "i", source: "pdf:external", target: "pin:external:p1", type: "contains" },
    { id: "j", source: "folder:pdf:sibling", target: "pdf:external", type: "contains" }
  ];
  const visible = findKnowledgeHoverNodeIds("folder:pdf:root", nodes, edges);
  for (const id of ["folder:pdf:root", "folder:pdf:child", "pdf:book-a", "pdf:book-b", "pin:book-a:p1", "text:book-b:t1", "tag:tawheed", "note:one"]) {
    assert.ok(visible.has(id), "expected folder network to contain " + id);
  }
  for (const id of ["pdf:external", "pin:external:p1", "folder:pdf:sibling"]) {
    assert.equal(visible.has(id), false, "folder network must not leak into " + id);
  }
});

test("a folder containing standalone notes reveals their linked notes and tags", () => {
  const nodes = [
    { id: "folder:note:root", type: "noteFolder", folderId: "root", label: "Notes" },
    { id: "note:one", type: "note", noteId: "one", label: "One" },
    { id: "note:two", type: "note", noteId: "two", label: "Two" },
    { id: "tag:aqeedah", type: "tag", label: "#Aqeedah" }
  ];
  const edges = [
    { id: "a", source: "folder:note:root", target: "note:one", type: "contains" },
    { id: "b", source: "note:one", target: "note:two", type: "reference" },
    { id: "c", source: "note:two", target: "tag:aqeedah", type: "tag" }
  ];
  assert.deepEqual(
    [...findKnowledgeHoverNodeIds("folder:note:root", nodes, edges)].sort(),
    ["folder:note:root", "note:one", "note:two", "tag:aqeedah"].sort()
  );
});

test("ordinary node hover shows only its own edges, not links between its neighbours", () => {
  const nodes = [
    { id: "pdf:a", type: "pdf", label: "A" },
    { id: "pin:a", type: "pin", fileId: "a", label: "Pin A" },
    { id: "tag:a", type: "tag", tag: "a", label: "#A" },
    { id: "note:a", type: "note", noteId: "a", label: "Note A" }
  ];
  const edges = [
    { id: "1", source: "pdf:a", target: "pin:a", type: "contains" },
    { id: "2", source: "pdf:a", target: "note:a", type: "pdf-reference" },
    { id: "3", source: "pin:a", target: "tag:a", type: "tag" },
    { id: "4", source: "tag:a", target: "note:a", type: "tag" }
  ];
  const highlighted = findKnowledgeHoverNodeIds("pdf:a", nodes, edges);
  assert.equal(isKnowledgeHoverEdgeVisible(nodes[0], edges[0], highlighted), true);
  assert.equal(isKnowledgeHoverEdgeVisible(nodes[0], edges[1], highlighted), true);
  assert.equal(isKnowledgeHoverEdgeVisible(nodes[0], edges[2], highlighted), false);
  assert.equal(isKnowledgeHoverEdgeVisible(nodes[0], edges[3], highlighted), false);
});

test("folder hover exposes edges within its expanded contained network", () => {
  const nodes = [
    { id: "folder:a", type: "bookFolder", label: "A" },
    { id: "pdf:a", type: "pdf", fileId: "a", label: "Book A" },
    { id: "pin:a", type: "pin", fileId: "a", label: "Pin A" },
    { id: "tag:a", type: "tag", tag: "a", label: "#A" }
  ];
  const edges = [
    { id: "1", source: "folder:a", target: "pdf:a", type: "contains" },
    { id: "2", source: "pdf:a", target: "pin:a", type: "contains" },
    { id: "3", source: "pin:a", target: "tag:a", type: "tag" }
  ];
  const highlighted = findKnowledgeHoverNodeIds("folder:a", nodes, edges);
  assert.ok(edges.every(edge => isKnowledgeHoverEdgeVisible(nodes[0], edge, highlighted)));
});
