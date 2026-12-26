import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const read = path => readFile(new URL("../" + path, import.meta.url), "utf8");

test("PDF and standalone-note folder lists use the same default-collapsed inline accordion", async () => {
  const app = await read("src/App.tsx");
  assert.ok(app.includes("const [pdfFoldersExpanded, setPdfFoldersExpanded] = useState(false)"));
  assert.ok(app.includes("const [noteFoldersExpanded, setNoteFoldersExpanded] = useState(false)"));
  assert.ok(app.includes('aria-controls="pdf-folder-options"'));
  assert.ok(app.includes('aria-controls="standalone-note-folder-options"'));
  assert.ok(app.includes("aria-expanded={pdfFoldersExpanded}"));
  assert.ok(app.includes("aria-expanded={noteFoldersExpanded}"));
  assert.ok(app.includes("{pdfFoldersExpanded && visiblePdfFolders.length > 0 && ("));
  assert.ok(app.includes("{noteFoldersExpanded && visibleNoteFolders.length > 0 && ("));
});

test("Knowledge note and folder collections flow with the page instead of trapping cards in inner scroll boxes", async () => {
  const app = await read("src/App.tsx");
  const browser = app.indexOf('className="folder-browser note-folder-browser"');
  const noteList = app.indexOf('className="knowledge-note-list"', browser);
  assert.ok(browser >= 0 && noteList > browser);
  const css = await read("src/styles-polish.css");
  const notesRule = css.slice(css.lastIndexOf(".knowledge-notes-sidebar .knowledge-note-list,"));
  assert.match(notesRule, /overflow:\s*visible\s*!important/);
  assert.match(notesRule, /max-height:\s*none\s*!important/);
  const foldersRule = css.slice(css.lastIndexOf(".knowledge-notes-sidebar .note-folder-card-grid,"));
  assert.match(foldersRule, /overflow:\s*visible\s*!important/);
  assert.match(foldersRule, /max-height:\s*none\s*!important/);
  assert.match(css, /\.knowledge-tabs \{[\s\S]*?overflow-y:\s*visible\s*!important;/);
  assert.match(css, /\.knowledge-page \{[\s\S]*?scrollbar-gutter:\s*stable;/);
  assert.match(css, /\.graph-tag-colour-settings\[open\],[\s\S]*?overflow:\s*visible\s*!important;/);
  assert.match(css, /\.folder-collapse-toggle\[aria-expanded="true"\] svg\s*\{[^}]*rotate\(180deg\)/);
});
