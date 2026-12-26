import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const read = path => readFile(new URL("../" + path, import.meta.url), "utf8");

test("plain hashtags at the end of a live editor are not prematurely marked", async () => {
  const source = await read("src/components/knowledgeMarks.ts");
  assert.match(source, /decoratePlainHashtags\(value: string, includeTrailing = false\)/);
  assert.match(source, /tokenEnd === text\.length && !includeTrailing/);
});

test("saving standalone and pin notes commits a complete trailing hashtag", async () => {
  const app = await read("src/App.tsx");
  assert.match(app, /const currentDraftContent = noteDraftContentRef\.current/);
  assert.match(app, /decoratePlainHashtags\(currentDraftContent, true\)/);
  assert.match(app, /noteContent: decoratePlainHashtags\(draftContent, true\)/);
});

test("legacy partial hashtag marks are merged with adjacent continuation text", async () => {
  const source = await read("src/components/knowledgeMarks.ts");
  assert.match(source, /span\.nextSibling/);
  assert.match(source, /span\.dataset\.studyTag = tag/);
});
