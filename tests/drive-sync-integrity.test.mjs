import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const sync = readFileSync(new URL("../src-tauri/src/drive_sync.rs", import.meta.url), "utf8");
const readable = readFileSync(new URL("../src-tauri/src/readable_mirror.rs", import.meta.url), "utf8");

test("readable Drive folders are materialized before local sync state and scanning", () => {
  const genericSync = sync.indexOf("fn sync_library_with_backend<S, F, P>");
  const ensureFolders = sync.indexOf("ensure_readable_folders(session, library_folder_id)", genericSync);
  const loadState = sync.indexOf("let mut state = load_state(root)?;", genericSync);
  const scanLibrary = sync.indexOf("collect_files(root, root, &mut local_files", genericSync);
  assert.ok(genericSync >= 0 && ensureFolders >= genericSync && ensureFolders < loadState);
  assert.ok(ensureFolders < scanLibrary);
  assert.match(readable, /pub fn ensure_readable_folders<S:\s*DriveSyncBackend>\(/);
  assert.match(readable, /ensure_child_folder\(library_folder_id, "Books"/);
  assert.match(readable, /ensure_child_folder\(library_folder_id, "Notes"/);
  assert.match(readable, /ensure_child_folder\(library_folder_id, "Study Notes"/);
});

test("orphaned CAS objects do not masquerade as a committed remote lineage", () => {
  const lineageCheck = sync.match(/let remote_history_is_empty\s*=([\s\S]*?);/);
  assert.ok(lineageCheck);
  assert.match(sync, /let remote_event_files = session\.list_role_files\(&event_folder_id, EVENT_ROLE\)\?/);
  assert.match(lineageCheck[1], /remote_event_files\.is_empty\(\) && state\.remote_event_cache\.is_empty\(\)/);
  assert.doesNotMatch(lineageCheck[1], /object_folder_id|OBJECT_ROLE/);
});

test("missing current revision objects are verified and either repaired or preserved as conflicts", () => {
  assert.match(sync, /fn remote_object_matches_event\(/);
  assert.match(sync, /repairing_remote_object/);
  assert.match(sync, /SyncConflictReason::IncompleteRemoteContent/);
  assert.match(sync, /remote_object_matches_event\(event, &remote_object_hashes_by_id\)/);
});

test("missing cached event records are restored only with exact historical content", () => {
  assert.match(sync, /missing_cached_revision_ids/);
  assert.match(sync, /repairing_remote_history/);
  assert.match(sync, /exact historical checksum/);
  assert.match(sync, /Run Sync now to restore the missing event records/);
});

test("corrupt local sync metadata is preserved before rebuilding baselines", () => {
  assert.match(sync, /\.shihab-sync-state\.corrupt-/);
  assert.match(sync, /fs::rename\(&path, &backup\)/);
});

test("readable mirror updates and pruning happen only after a clean revision sync", () => {
  assert.match(sync, /if !paused && conflicts\.is_empty\(\)\s*\{[\s\S]*sync_readable_library/);
});
