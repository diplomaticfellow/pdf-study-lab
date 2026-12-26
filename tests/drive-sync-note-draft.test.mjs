import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const read = path => readFile(new URL("../" + path, import.meta.url), "utf8");

test("Drive completion keeps an open Notes editor mounted and never rewrites its controlled value", async () => {
  const app = await read("src/App.tsx");
  const start = app.indexOf('listen<NativeDriveSyncSummary>("shihab-drive-sync-completed"');
  const end = app.indexOf('listen<NativeDriveSyncProgress>', start);
  const listener = app.slice(start, end);
  assert.ok(listener.includes("applySyncedNotes(sanitizeStandaloneNotes(storedNotes))"));
  assert.doesNotMatch(listener, /setNoteDraftTitle\(|setNoteDraftContent\(|setSelectedNoteId\(null\)/);
  assert.match(app, /const title = noteDraftTitleRef\.current\.trim\(\)/);
  assert.match(app, /const content = noteDraftContentRef\.current/);
  assert.match(app, /if \(activeNoteId && localActiveNote\)/);
});

test("initial Drive/library refresh merges remote entries underneath the live active draft", async () => {
  const app = await read("src/App.tsx");
  const start = app.indexOf("const applySyncedNotes =");
  const end = app.indexOf("const updateNoteDraftTitle", start);
  const merge = app.slice(start, end);
  assert.ok(merge.includes("syncedNotes.filter(note => note.id !== activeNoteId)"));
  assert.ok(merge.includes("preservedActive"));
  assert.ok(app.includes("applySyncedNotes(metadata.notes)"));
  assert.ok(app.includes("applySyncedNotes(sanitizeStandaloneNotes(storedNotes))"));
});

test("a remote deletion cannot unmount and discard the note currently being edited", async () => {
  const app = await read("src/App.tsx");
  const start = app.indexOf("const applySyncedNotes =");
  const end = app.indexOf("const updateNoteDraftTitle", start);
  const merge = app.slice(start, end);
  assert.ok(merge.includes("!remoteActiveNote"));
  assert.ok(merge.includes("preservedActive"));
  assert.ok(merge.includes("saveNativeNotes(merged)"));
  assert.doesNotMatch(merge, /setSelectedNoteId\(null\)/);
});
