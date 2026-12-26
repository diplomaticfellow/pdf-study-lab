import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const read = path => readFile(new URL("../" + path, import.meta.url), "utf8");

test("native startup isolates damaged study, notes and folder metadata files", async () => {
  const app = await read("src/App.tsx");
  const start = app.indexOf("const initialize = async () => {");
  const nativeEnd = app.indexOf("const [storedPDFs, legacyWorkspace]", start);
  const startup = app.slice(start, nativeEnd);
  assert.ok(start >= 0 && nativeEnd > start);
  assert.ok(startup.includes("loadNativeLibraryMetadata(t)"));
  assert.ok(startup.includes("hydrateNativeLibrary()"));
  assert.ok(startup.includes("metadata.warnings"));
  assert.ok(startup.includes("setFiles(restored.files)"));
  assert.equal(startup.includes("loadNativeNotes(),"), false);
});

test("notes and folder metadata failures fall back without aborting library hydration", async () => {
  const app = await read("src/App.tsx");
  const start = app.indexOf("async function loadNativeLibraryMetadata");
  const end = app.indexOf("export function WorkspaceApp", start);
  const helper = app.slice(start, end);
  assert.ok(start >= 0 && end > start);
  assert.ok(helper.includes('loadNativeNotes().catch'));
  assert.ok(helper.includes('loadNativeFolderCollection("pdf").catch'));
  assert.ok(helper.includes('loadNativeFolderCollection("note").catch'));
  assert.ok(helper.includes("return EMPTY_FOLDER_COLLECTION"));
  assert.ok(helper.includes("return []"));
});

test("Drive setup, refresh and library-root changes use isolated metadata loading", async () => {
  const app = await read("src/App.tsx");
  assert.equal((app.match(/loadNativeLibraryMetadata\(t\)/g) || []).length, 6);
  assert.equal(app.includes("loadNativeNotes(),"), false);
  assert.equal(app.includes("sanitizeFolderCollection(storedPdfFolders)"), false);
});

test("damaged metadata warnings are translated in English and Arabic", async () => {
  const preferences = await read("src/utils/preferences.ts");
  for (const key of [
    "libraryStudyDataWarning",
    "bookStudyDataCouldNotLoad",
    "notesCouldNotLoad",
    "pdfFoldersCouldNotLoad",
    "noteFoldersCouldNotLoad"
  ]) {
    assert.equal((preferences.match(new RegExp("\\b" + key + ":", "g")) || []).length, 2, key);
  }
});
