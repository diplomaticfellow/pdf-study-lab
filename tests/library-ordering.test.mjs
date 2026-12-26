import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { sortLibraryPDFs, sortLibraryNotes } from "../src/utils/libraryOrdering.ts";

const read = path => readFile(new URL("../" + path, import.meta.url), "utf8");

const pdfs = [
  { id: "old", name: "Z Book.pdf", addedAt: 10 },
  { id: "new", name: "A Book.pdf", addedAt: 30 },
  { id: "middle", name: "M Book.pdf", addedAt: 20 }
];

test("PDF sorting supports recently added, name and recent-opened order", () => {
  assert.deepEqual(sortLibraryPDFs(pdfs, [], "added").map(item => item.id), ["new", "middle", "old"]);
  assert.deepEqual(sortLibraryPDFs(pdfs, [], "name").map(item => item.id), ["new", "middle", "old"]);
  assert.deepEqual(sortLibraryPDFs(pdfs, ["middle", "old"], "recent").map(item => item.id), ["middle", "old", "new"]);
});

test("note sorting supports recent updates and title order without mutating input", () => {
  const notes = [
    { id: "b", title: "Zebra", updatedAt: 3 },
    { id: "a", title: "Alpha", updatedAt: 5 }
  ];
  assert.deepEqual(sortLibraryNotes(notes, "updated").map(item => item.id), ["a", "b"]);
  assert.deepEqual(sortLibraryNotes(notes, "title").map(item => item.id), ["a", "b"]);
  assert.deepEqual(notes.map(item => item.id), ["b", "a"]);
});

test("PDF, note and folder collections render in progressive batches without an arbitrary total cap", async () => {
  const app = await read("src/App.tsx");
  assert.match(app, /const visibleFiles = filteredFiles\.slice\(0, pdfVisibleLimit\)/);
  assert.match(app, /const visibleNotes = filteredStandaloneNotes\.slice\(0, noteVisibleLimit\)/);
  assert.match(app, /const visiblePdfFolderCards = visiblePdfFolders\.slice\(0, pdfFolderVisibleLimit\)/);
  assert.match(app, /const visibleNoteFolderCards = visibleNoteFolders\.slice\(0, noteFolderVisibleLimit\)/);
  assert.match(app, /setPdfVisibleLimit\(value => value \+ 120\)/);
  assert.match(app, /setNoteVisibleLimit\(value => value \+ 60\)/);
  assert.match(app, /setPdfFolderVisibleLimit\(value => value \+ 40\)/);
  assert.match(app, /setNoteFolderVisibleLimit\(value => value \+ 40\)/);
});

test("favourites and recent-document preferences load before they are written to a newly selected library key", async () => {
  const app = await read("src/App.tsx");
  assert.match(app, /const \[loadedLibraryPreferencesKey, setLoadedLibraryPreferencesKey\] = useState<string \| null>\(null\)/);
  assert.match(app, /if \(!libraryPreferencesKey \|\| loadedLibraryPreferencesKey !== libraryPreferencesKey\) return/);
  assert.doesNotMatch(app, /loadedLibraryPreferencesKeyRef/);
});
