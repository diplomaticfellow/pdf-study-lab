import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_READER_SHORTCUTS,
  findReaderToolForShortcut,
  normalizeShortcutEvent,
  validateReaderShortcut
} from "../src/utils/readerShortcuts.ts";

test("default PDF reader shortcuts preserve the existing key map", () => {
  assert.equal(DEFAULT_READER_SHORTCUTS.select, "V");
  assert.equal(DEFAULT_READER_SHORTCUTS.highlight, "H");
  assert.equal(DEFAULT_READER_SHORTCUTS.tick, "Shift+1");
  assert.equal(DEFAULT_READER_SHORTCUTS.memorise, "Shift+6");
  assert.equal(findReaderToolForShortcut("Shift+3", DEFAULT_READER_SHORTCUTS), "arrow");
});

test("custom shortcut capture normalizes modifier chords and shifted number keys", () => {
  assert.equal(normalizeShortcutEvent({
    key: "H", code: "KeyH", ctrlKey: true, metaKey: false, altKey: false, shiftKey: true
  }), "Ctrl+Shift+H");
  assert.equal(normalizeShortcutEvent({
    key: "!", code: "Digit1", ctrlKey: false, metaKey: false, altKey: false, shiftKey: true
  }), "Shift+1");
});

test("custom shortcut validation rejects duplicates and reserved application keys", () => {
  assert.match(validateReaderShortcut("H", DEFAULT_READER_SHORTCUTS, "select") || "", /already assigned/);
  assert.match(validateReaderShortcut("Ctrl+S", DEFAULT_READER_SHORTCUTS, "select") || "", /reserved/);
  assert.match(validateReaderShortcut("Ctrl+Z", DEFAULT_READER_SHORTCUTS, "select") || "", /reserved/);
  assert.match(validateReaderShortcut("Ctrl+K", DEFAULT_READER_SHORTCUTS, "select") || "", /reserved/);
  assert.equal(validateReaderShortcut("Ctrl+Shift+H", DEFAULT_READER_SHORTCUTS, "highlight"), null);
});
