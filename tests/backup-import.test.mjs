import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const read = path => readFile(new URL("../" + path, import.meta.url), "utf8");

test("backup restoration validates all documents before importing any of them", async () => {
  const app = await read("src/App.tsx");
  const start = app.indexOf("const importLibraryBackup = async");
  const end = app.indexOf("const openMarkSearchResult", start);
  assert.ok(start >= 0 && end > start);
  const restore = app.slice(start, end);
  const preflight = restore.indexOf("for (const rawItem of manifest.documents)");
  const firstWrite = restore.indexOf("saveNativeDocument(");
  assert.ok(preflight >= 0 && firstWrite > preflight);
  assert.ok(restore.indexOf("originalFile.async") < firstWrite);
  assert.ok(restore.indexOf("studyFile.async") < firstWrite);
});

test("backup restoration remaps document and pin IDs before saving study notes", async () => {
  const app = await read("src/App.tsx");
  const start = app.indexOf("const importLibraryBackup = async");
  const end = app.indexOf("const openMarkSearchResult", start);
  const restore = app.slice(start, end);
  assert.ok(restore.indexOf("documentIdMap.set") < restore.indexOf("saveNativeStudyData"));
  assert.ok(restore.indexOf("pinIdMap.set") < restore.indexOf("saveNativeStudyData"));
  assert.ok(restore.includes("remapBackupReferenceIds"));
  assert.ok(restore.includes("pdfIds: documentIdMap"));
  assert.ok(restore.includes("pinIds: pinIdMap"));
});

test("backup restoration rolls back imported documents on any later failure", async () => {
  const app = await read("src/App.tsx");
  const start = app.indexOf("const importLibraryBackup = async");
  const end = app.indexOf("const openMarkSearchResult", start);
  const restore = app.slice(start, end);
  assert.ok(restore.includes("committed = false"));
  assert.ok(restore.includes("committed = true"));
  assert.ok(restore.includes("for (const file of [...importedFiles].reverse())"));
  assert.ok(restore.includes("deleteNativeDocument"));
  assert.ok(restore.includes("deleteLocalPDF"));
  assert.ok(restore.includes("if (committed && importedFiles.length)"));
});

test("a long backup restore flushes the active note draft before merging imported notes", async () => {
  const app = await read("src/App.tsx");
  const start = app.indexOf("const importLibraryBackup = async");
  const end = app.indexOf("const openMarkSearchResult", start);
  const restore = app.slice(start, end);
  const flush = restore.indexOf("saveStandaloneNoteRef.current()");
  const merge = restore.indexOf("const mergedNotes = [...notesRef.current, ...restoredNotes]");
  assert.ok(flush >= 0 && merge > flush);
});
