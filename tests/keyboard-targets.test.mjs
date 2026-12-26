import test from "node:test";
import assert from "node:assert/strict";
import { isEditableKeyboardTarget } from "../src/utils/keyboardTargets.ts";

test("editable inputs and note editors block global shortcuts", () => {
  assert.equal(isEditableKeyboardTarget({ tagName: "INPUT" }), true);
  assert.equal(isEditableKeyboardTarget({ tagName: "TEXTAREA" }), true);
  assert.equal(isEditableKeyboardTarget({ tagName: "SELECT" }), true);
  assert.equal(isEditableKeyboardTarget({ tagName: "DIV", isContentEditable: true }), true);
  assert.equal(isEditableKeyboardTarget({ tagName: "BUTTON" }, { tagName: "TEXTAREA" }), true);
  assert.equal(isEditableKeyboardTarget({
    tagName: "SPAN",
    closest: selector => selector.includes(".knowledge-standalone-editor")
  }), true);
  assert.equal(isEditableKeyboardTarget({ tagName: "BUTTON" }, { tagName: "BUTTON" }), false);
});
