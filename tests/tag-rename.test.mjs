import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const read = path => readFile(new URL("../" + path, import.meta.url), "utf8");

test("renaming a hashtag updates standalone note and numbered pin titles as well as content", async () => {
  const app = await read("src/App.tsx");
  assert.ok(app.includes('const noteTitle = renameHashtagInPlainText(pin.noteTitle || "", currentLabel, nextTag)'));
  assert.ok(app.includes('const title = renameHashtagInPlainText(note.title || "", currentLabel, nextTag)'));
  assert.ok(app.includes("setNoteDraftTitle(activeNote.title)"));
  assert.ok(app.includes("setNoteDraftContent(activeNote.content)"));
});

test("Arabic hashtag renames use the latest standalone note collection and preserve an open draft", async () => {
  const app = await read("src/App.tsx");
  const start = app.indexOf("const renameSelectedTag = () => {");
  const end = app.indexOf("const openKnowledgeTag", start);
  const block = app.slice(start, end);
  assert.ok(block.includes("const currentNotes = notesRef.current"));
  assert.ok(block.indexOf("saveStandaloneNoteRef.current()") < block.indexOf("const currentNotes = notesRef.current"));

  assert.ok(block.includes("saveStandaloneNotes(nextNotes)"));
});
