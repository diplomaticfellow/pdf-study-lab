import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const app = readFileSync(new URL("../src/App.tsx", import.meta.url), "utf8");

test("background scheduler cannot pause a running Google Drive sync", () => {
  const match = app.match(/const pause = !driveSyncRunning && \(([\s\S]*?)\);/);
  assert.ok(match, "all automatic pause reasons are gated by driveSyncRunning");
  for (const reason of [
    "!ready", "!libraryRoot", "uploading", "backupBusy", "choosingLibrary",
    "driveBusy", "settingsOpen", "folderDialog !== null", "pdfRenameDialog !== null"
  ]) {
    assert.ok(match[1].includes(reason), `background pause still accounts for ${reason}`);
  }
  assert.doesNotMatch(match[1], /mode !== "library"|Boolean\(selectedSource\)|Boolean\(selectedNoteId\)/,
    "reading and editing a document must not pause Drive sync");
  assert.match(app, /await setNativeDriveSyncPaused\(false\);\s*if \(selectedNoteIdRef\.current\) saveStandaloneNoteRef\.current\(true\);\s*await flushNativeLibraryWrites\(\);\s*const summary = await runNativeDriveSync\(\);/);
  assert.match(app, /runAutomaticDriveSync = useCallback/);
  assert.match(app, /runNativeDriveSync = useCallback/);
});
