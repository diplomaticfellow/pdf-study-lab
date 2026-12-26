import test from "node:test";
import assert from "node:assert/strict";
import { findEditorMention } from "../src/utils/editorMentions.ts";

test("standalone note editor recognises @ pin references", () => {
  assert.deepEqual(findEditorMention("This explains @12"), {
    kind: "pin", query: "12", start: 14
  });
});

test("standalone note editor recognises general [[ wikilinks", () => {
  assert.deepEqual(findEditorMention("See [[Usul ath"), {
    kind: "note", query: "Usul ath", start: 4
  });
});
