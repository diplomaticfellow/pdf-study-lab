import assert from "node:assert/strict";
import { remapBackupReferenceIds } from "../src/utils/backupReferences.ts";
import test from "node:test";

test("backup restore remaps PDF, pin-file, pin and note references", () => {
  const html = '<p><span data-pdf-ref="native:old-doc">Book</span> <span data-pin-file="native:old-doc" data-pin-ref="old-pin">Pin</span> <span data-note-ref="old-note">Note</span></p>';
  const restored = remapBackupReferenceIds(html, {
    pdfIds: new Map([["native:old-doc", "native:new-doc"]]),
    pinIds: new Map([["old-pin", "new-pin"]]),
    noteIds: new Map([["old-note", "new-note"]])
  });
  assert.match(restored, /data-pdf-ref="native:new-doc"/);
  assert.match(restored, /data-pin-file="native:new-doc"/);
  assert.match(restored, /data-pin-ref="new-pin"/);
  assert.match(restored, /data-note-ref="new-note"/);
});

test("backup restore remaps plain standalone-note wikilinks", () => {
  const restored = remapBackupReferenceIds("[[note:old-note|Old]] and [[note:old-note]]", {
    pdfIds: new Map(),
    pinIds: new Map(),
    noteIds: new Map([["old-note", "new-note"]])
  });
  assert.equal(restored, "[[note:new-note|Old]] and [[note:new-note]]");
});
