import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const read = path => readFile(new URL("../" + path, import.meta.url), "utf8");

test("new PDF imports and backup restores do not rasterize files eagerly", async () => {
  const app = await read("src/App.tsx");
  const uploadStart = app.indexOf("const uploadPDFs = async");
  const exportStart = app.indexOf("const exportLibraryBackup = async", uploadStart);
  const importStart = app.indexOf("const importLibraryBackup = async");
  const importEnd = app.indexOf("const openMarkSearchResult", importStart);
  const upload = app.slice(uploadStart, exportStart);
  const restore = app.slice(importStart, importEnd);
  assert.equal(upload.includes("rasterizePdfForLibrary("), false);
  assert.equal(restore.includes("rasterizePdfForLibrary("), false);
  assert.ok(upload.includes("saveNativeDocument(selectedFile.name, stableOriginal)"));
  assert.ok(restore.includes("saveNativeDocument(prepared.item.name, original)"));
});

test("the reader opens originals first and only prepares a compatibility copy after read failure", async () => {
  const app = await read("src/App.tsx");
  const reader = await read("src/components/PDFReader.tsx");
  assert.ok(app.includes('getNativePdfRangeSource(documentId, "original")'));
  assert.ok(app.includes("onPrepareReadingCopy={rasterizedFallbackFiles[selectedFile.id] ? undefined : prepareSelectedRasterizedFallback}"));
  assert.ok(reader.includes("prepareFallback(cause)"));
  assert.ok(app.includes("replaceNativeReadingCopy(documentId, reading)"));
  assert.ok(app.includes('t("preparingPdfPage")'));
});

test("new PDF backups contain originals and study data, not duplicate image-only copies", async () => {
  const app = await read("src/App.tsx");
  assert.equal(app.includes('archive.file(folder + "/reading.pdf"'), false);
  assert.ok(app.includes('archive.file(folder + "/original.pdf", original)'));
});

test("browser storage distinguishes an original-only file from a prepared compatibility copy", async () => {
  const storage = await read("src/utils/workspaceStorage.ts");
  assert.match(storage, /readingCopyVersion\?: 0 \| 1/);
});
