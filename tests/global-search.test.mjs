import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { searchLibrary } from "../src/utils/globalSearch.ts";

const files = [{ id: "pdf-1", name: "Usul ath-Thalathah.pdf" }];
const sources = [
  { id: "s-pin", type: "pin", fileId: "pdf-1", fileName: "Usul ath-Thalathah.pdf", page: 4, title: "Three questions", content: "Who is your Lord?", plainText: "Who is your Lord?", pinId: "pin-1" },
  { id: "s-text", type: "text", fileId: "pdf-1", fileName: "Usul ath-Thalathah.pdf", page: 7, title: "Definition", content: "<p>Worship</p>", plainText: "Worship", markId: "mark-1" },
  { id: "s-note", type: "note", fileId: "", fileName: "", page: 0, title: "Tawheed summary", content: "A standalone note about Tawheed", plainText: "A standalone note about Tawheed", noteId: "note-1" }
];
const tags = [{ tag: "Tawheed", normalized: "tawheed", count: 3 }];
const folders = [
  { id: "folder-pdf", name: "Aqeedah", scope: "pdf" },
  { id: "folder-notes", name: "Revision Notes", scope: "note" }
];

test("global search finds PDF titles, note titles, note bodies and tags", () => {
  assert.equal(searchLibrary("Usul", files, sources, tags, folders)[0].kind, "pdf");
  assert.equal(searchLibrary("summary", files, sources, tags, folders)[0].kind, "note");
  assert.equal(searchLibrary("tawheed", files, sources, tags, folders).some(item => item.kind === "tag"), true);
});

test("global search returns navigable pin and text annotation locations", () => {
  const pin = searchLibrary("three questions", files, sources, tags, folders).find(item => item.kind === "pin");
  const text = searchLibrary("worship", files, sources, tags, folders).find(item => item.kind === "text");
  assert.deepEqual({ page: pin.page, pinId: pin.pinId }, { page: 4, pinId: "pin-1" });
  assert.deepEqual({ page: text.page, markId: text.markId }, { page: 7, markId: "mark-1" });
});

test("global search safely returns no results for an empty query and honours the result cap", () => {
  assert.deepEqual(searchLibrary("  ", files, sources, tags, folders), []);
  const many = Array.from({ length: 150 }, (_, i) => ({ ...files[0], id: "pdf-" + i, name: "Tawheed " + i + ".pdf" }));
  assert.equal(searchLibrary("Tawheed", many, [], tags, [], 12).length, 12);
});

test("global search includes nested PDF and standalone-note folders", () => {
  const pdfFolder = searchLibrary("Aqeedah", files, sources, tags, folders).find(item => item.kind === "folder");
  const noteFolder = searchLibrary("Revision Notes", files, sources, tags, folders).find(item => item.kind === "folder");
  assert.deepEqual({ folderId: pdfFolder.folderId, scope: pdfFolder.scope }, { folderId: "folder-pdf", scope: "pdf" });
  assert.deepEqual({ folderId: noteFolder.folderId, scope: noteFolder.scope }, { folderId: "folder-notes", scope: "note" });
});

test("global search indexing is debounced so large note collections are not rescanned on every keystroke", async () => {
  const app = await readFile(new URL("../src/App.tsx", import.meta.url), "utf8");
  assert.match(app, /setTimeout\(\(\) => setGlobalSearchIndexQuery\(globalSearchQuery\), 140\)/);
  assert.match(app, /searchLibrary\(globalSearchIndexQuery/);
});
