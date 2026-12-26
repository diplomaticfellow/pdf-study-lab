import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const read = path => readFile(new URL("../" + path, import.meta.url), "utf8");

test("creating a note after autosaving the active note uses the latest note collection", async () => {
  const app = await read("src/App.tsx");
  assert.equal((app.match(/saveStandaloneNotes\(\[\.\.\.notesRef\.current, note\]\)/g) || []).length, 2);
  assert.ok(app.includes("saveStandaloneNotes(notesRef.current.filter(note => note.id !== selectedNoteId))"));
});
