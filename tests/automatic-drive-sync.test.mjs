import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = path => readFile(new URL("../" + path, import.meta.url), "utf8");

test("native library writes notify the automatic Drive scheduler only after persistence", async () => {
  const bridge = await read("src/utils/nativeLibrary.ts");
  assert.match(bridge, /notifyLocalLibraryChanged\(\);/);
  assert.match(bridge, /save_document_study_data[\s\S]*?\.then\(\(\) => notifyLocalLibraryChanged\(\)\)/);
  assert.match(bridge, /save_library_notes[\s\S]*?\.then\(\(\) => notifyLocalLibraryChanged\(\)\)/);
  assert.match(bridge, /invoke<void>\("save_library_folder_state", \{ kind, state \}\)/);
  assert.match(bridge, /folderSnapshots\.set\(kind, snapshot\)/);
  assert.match(bridge, /if \(changed\) notifyLocalLibraryChanged\(\)/);
  assert.match(bridge, /finish_library_document_upload[\s\S]*?notifyLocalLibraryChanged\(\)/);
});

test("Drive sync is debounced after local writes and retried on reconnect or foreground", async () => {
  const app = await read("src/App.tsx");
  assert.match(app, /LOCAL_LIBRARY_CHANGED_EVENT/);
  assert.match(app, /queueAutomaticDriveSync\(1600\)/);
  assert.match(app, /window\.addEventListener\("online"/);
  assert.match(app, /window\.setInterval\([\s\S]*?120000/);
  assert.ok(app.includes("await flushNativeLibraryWrites();"));
  assert.ok(app.includes("await runNativeDriveSync()"));
  assert.match(app, /retryDelayMs = 30000/);
  assert.ok(app.includes('t("driveSyncPending")'));
  assert.match(app, /drive-global-sync-status/);
  assert.ok(app.includes('t("driveSyncPendingShort")'));
});

test("Drive backup opt-in in Local Storage mode also performs reconnect and periodic remote checks", async () => {
  const app = await read("src/App.tsx");
  const schedulerStart = app.indexOf("// Pull remote changes on startup, reconnect and when the user returns to the");
  const schedulerEnd = app.indexOf("const interval = window.setInterval", schedulerStart);
  assert.ok(schedulerStart >= 0 && schedulerEnd > schedulerStart);
  const scheduler = app.slice(schedulerStart, schedulerEnd);
  assert.ok(scheduler.includes("nativeStorageSettings.mode !== \"drive\" && !startupConfig.driveSyncEnabled"));
  assert.ok(!scheduler.includes("startupConfig.driveSyncEnabled && nativeStorageSettings.mode !== \"drive\""));
  assert.ok(app.includes("if (autoDriveSyncQueuedRef.current && navigator.onLine) queueAutomaticDriveSync(500)"));
});

test("background sync pauses during configuration and imports, not during ordinary reading", async () => {
  const app = await read("src/App.tsx");
  const start = app.indexOf("const pause = !driveSyncRunning && (");
  const end = app.indexOf(");", start);
  assert.ok(start >= 0 && end > start);
  const pauseBlock = app.slice(start, end);
  for (const reason of ["!ready", "!libraryRoot", "uploading", "backupBusy", "choosingLibrary", "driveBusy", "settingsOpen", "folderDialog !== null", "pdfRenameDialog !== null"]) {
    assert.ok(pauseBlock.includes(reason), "pause while " + reason);
  }
  for (const reason of ['mode !== "library"', "Boolean(selectedSource)", "Boolean(selectedNoteId)"]) {
    assert.ok(!pauseBlock.includes(reason), "do not pause while " + reason);
  }
});

test("closing Shihab flushes local writes and attempts a final Drive sync when enabled", async () => {
  const app = await read("src/App.tsx");
  const closeStart = app.indexOf("onCloseRequested(async event =>");
  const closeEnd = app.indexOf("}).then(dispose =>", closeStart);
  assert.ok(closeStart >= 0 && closeEnd > closeStart);
  const closeHandler = app.slice(closeStart, closeEnd);
  assert.ok(closeHandler.includes("saveStandaloneNoteRef.current()"));
  assert.ok(closeHandler.includes("await flushNativeLibraryWrites()"));
  assert.ok(closeHandler.includes("storage.driveConnected"));
  assert.ok(closeHandler.includes("startupConfigRef.current.driveSyncEnabled"));
  assert.ok(closeHandler.includes("await runNativeDriveSync()"));
  assert.ok(closeHandler.includes("driveSyncEnabled && hasPendingLocalChanges && navigator.onLine"));
  assert.ok(closeHandler.indexOf("await flushNativeLibraryWrites()") < closeHandler.indexOf("await runNativeDriveSync()"));
});

test("automatic sync waits for Settings and edit dialogs, then resumes when they close", async () => {
  const app = await read("src/App.tsx");
  assert.match(app, /driveBusy \|\| driveSyncRunning \|\| uploading \|\| backupBusy \|\| choosingLibrary \|\| settingsOpen \|\| folderDialog !== null \|\| pdfRenameDialog !== null/);
  assert.match(app, /if \(driveSyncRunning \|\| driveBusy \|\| uploading \|\| backupBusy \|\| choosingLibrary \|\| settingsOpen \|\| folderDialog !== null \|\| pdfRenameDialog !== null\) return/);
  assert.match(app, /queueAutomaticDriveSync\(500\)/);
});
