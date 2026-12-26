import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const read = path => readFile(new URL("../" + path, import.meta.url), "utf8");

test("standalone note drafts autosave and flush on native window close", async () => {
  const app = await read("src/App.tsx");
  assert.ok(app.includes("window.setTimeout(() => saveStandaloneNoteRef.current(), 450)"));
  assert.ok(app.includes("onEditFinished={() => saveStandaloneNoteRef.current()}"));
  const closeStart = app.indexOf("onCloseRequested(async event => {");
  assert.ok(closeStart >= 0);
  const saveAt = app.indexOf("saveStandaloneNoteRef.current();", closeStart);
  const flushAt = app.indexOf("flushNativeLibraryWrites();", closeStart);
  const destroyAt = app.indexOf("getCurrentWindow().destroy();", closeStart);
  assert.ok(saveAt > closeStart && flushAt > saveAt && destroyAt > flushAt);
});

test("Drive completion refreshes the notes file even outside the Library view", async () => {
  const app = await read("src/App.tsx");
  const listenerStart = app.indexOf('listen<NativeDriveSyncSummary>("shihab-drive-sync-completed"');
  const listenerEnd = app.indexOf('listen<NativeDriveSyncProgress>', listenerStart);
  const listener = app.slice(listenerStart, listenerEnd);
  assert.ok(listener.includes("loadNativeNotes().then"));
  assert.ok(listener.indexOf("loadNativeNotes()") < listener.indexOf("if (!driveBusy"));
});
