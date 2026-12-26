import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const app = await readFile(new URL("../src/App.tsx", import.meta.url), "utf8");
const polish = await readFile(new URL("../src/styles-polish.css", import.meta.url), "utf8");

test("Knowledge workspace has only the three v1 tabs and no Revision dashboard route", () => {
  assert.match(app, /useState<"tags" \| "graph" \| "notes">\("tags"\)/);
  assert.doesNotMatch(app, /knowledgeTab === "revision"|revisionDashboard|revisionTab/);
  const tabsStart = app.indexOf('<div className="knowledge-tabs"');
  const tabsEnd = app.indexOf('          {knowledgeTab === "tags" ?', tabsStart);
  assert.ok(tabsStart >= 0 && tabsEnd > tabsStart);
  const tabs = app.slice(tabsStart, tabsEnd);
  assert.equal((tabs.match(/role="tab"/g) || []).length, 3);
  const searchPosition = app.indexOf("library-global-search-launcher");
  const heroPosition = app.indexOf('className="dashboard-hero"');
  assert.ok(searchPosition > 0 && searchPosition < heroPosition);
});

test("Drive sync merges remote notes without changing or unmounting the active editor", () => {
  assert.match(app, /const applySyncedNotes = \(syncedNotes: StudyNote\[\]\) =>/);
  assert.match(app, /if \(activeNoteId && localActiveNote\)/);
  assert.match(app, /const preservedActive = \{/);
  assert.match(app, /if \(isNativeDesktop\(\) && mustPersistDraft\)[\s\S]*saveNativeNotes\(merged\)/);
  assert.match(app, /syncedNotes\.filter\(note => note\.id !== activeNoteId\), preservedActive/);
  assert.match(app, /saveStandaloneNote = \(preserveEditorState = false\)/);
  assert.match(app, /saveStandaloneNoteRef\.current\(true\)/);
  assert.match(app, /noteDraftTitleRef\.current = value;[\s\S]*noteDraftContentRef\.current = value;/);
  assert.match(app, /const currentDraftContent = noteDraftContentRef\.current;/);
  assert.doesNotMatch(app, /pendingRemoteNotesRefreshRef/);
  const syncHandler = app.slice(app.indexOf('listen<NativeDriveSyncSummary>'), app.indexOf('.then(dispose =>', app.indexOf('listen<NativeDriveSyncSummary>')));
  assert.doesNotMatch(syncHandler, /setNoteDraftTitle\(|setNoteDraftContent\(/);
});

test("Library knowledge search is positioned at the top and uses the shared search modal", () => {
  assert.match(app, /library-global-search-launcher/);
  assert.match(app, /onFocus=\{\(\) => setGlobalSearchOpen\(true\)\}/);
  assert.match(app, /global-search-dialog/);
  assert.doesNotMatch(app, /pin-search-section|noteQuery/);
});

test("Knowledge tabs and note/folder cards do not use nested scrolling", () => {
  assert.match(polish, /\.knowledge-tabs \{[\s\S]*?overflow-y: visible !important;/);
  assert.match(polish, /\.knowledge-notes-sidebar \.knowledge-note-list,[\s\S]*?overflow: visible !important;/);
  assert.match(polish, /\.knowledge-notes-sidebar \.note-folder-card-grid,[\s\S]*?overflow: visible !important;/);
  assert.match(polish, /\.app-shell \{\s*scrollbar-gutter: stable;/);
});

test("Recently Opened and Favorites are centered", () => {
  assert.match(polish, /\.library-quick-access \{[\s\S]*?margin: 0 auto 18px;/);
  assert.match(polish, /\.library-quick-access-group > div \{[\s\S]*?justify-content: center;/);
});

test("active note ID ref is set synchronously and released when the editor closes", () => {
  assert.ok(app.includes("selectedNoteIdRef.current = note.id;"));
  assert.ok(app.includes('if (mode === "knowledge" && knowledgeTab === "notes") return;'));
});
