import test from "node:test";
import assert from "node:assert/strict";
import {
  createPDFEditHistory,
  recordPDFEdit,
  undoPDFEdit,
  redoPDFEdit
} from "../src/utils/pdfEditHistory.ts";

const mark = (id, x, color = "#7aa2f7") => ({
  id, type: "underline", page: 1, x1: x, y1: .5, x2: .8, y2: .5,
  color, createdAt: 1, updatedAt: 1
});
const pin = (id, x, y) => ({
  id, type: "pin", page: 1, x, y, color: "#7aa2f7", number: 1,
  noteTitle: "Pin 1", noteContent: "", createdAt: 1, updatedAt: 1
});

test("undo and redo restore annotation edits and pin movement snapshots", () => {
  const history = createPDFEditHistory();
  const initial = { pins: [pin("p1", .2, .3)], marks: [mark("m1", .1)] };
  const moved = { pins: [pin("p1", .8, .9)], marks: [mark("m1", .1)] };
  const recolored = { pins: [pin("p1", .8, .9)], marks: [mark("m1", .1, "#bb9af7")] };

  assert.equal(recordPDFEdit(history, initial, 1), "initialized");
  assert.equal(recordPDFEdit(history, moved, 2), "recorded");
  assert.equal(recordPDFEdit(history, recolored, 3), "recorded");

  assert.deepEqual(undoPDFEdit(history), moved);
  assert.deepEqual(undoPDFEdit(history), initial);
  assert.equal(undoPDFEdit(history), null);
  assert.deepEqual(redoPDFEdit(history), moved);
  assert.deepEqual(redoPDFEdit(history), recolored);
  assert.equal(redoPDFEdit(history), null);
});

test("a new edit after undo clears the redo stack", () => {
  const history = createPDFEditHistory();
  const initial = { pins: [], marks: [mark("m1", .1)] };
  const moved = { pins: [], marks: [mark("m1", .4)] };
  const recolored = { pins: [], marks: [mark("m1", .4, "#bb9af7")] };

  recordPDFEdit(history, initial, 1);
  recordPDFEdit(history, moved, 2);
  undoPDFEdit(history);
  recordPDFEdit(history, recolored, 3);

  assert.equal(history.future.length, 0);
  assert.deepEqual(undoPDFEdit(history), initial);
});

test("typing in a text annotation groups rapid keystrokes into one undo step", () => {
  const history = createPDFEditHistory();
  const baseText = { id: "text1", type: "text", page: 1, x: .1, y: .1, w: .3, h: .1, color: "#7aa2f7", text: "", textHtml: "", createdAt: 1, updatedAt: 1 };
  const firstCharacter = { ...baseText, text: "H", textHtml: "<p>H</p>", updatedAt: 2 };
  const secondCharacter = { ...baseText, text: "He", textHtml: "<p>He</p>", updatedAt: 3 };

  recordPDFEdit(history, { pins: [], marks: [baseText] }, 1);
  assert.equal(recordPDFEdit(history, { pins: [], marks: [firstCharacter] }, 10), "recorded");
  assert.equal(recordPDFEdit(history, { pins: [], marks: [secondCharacter] }, 20), "grouped");
  assert.equal(history.past.length, 1);
  assert.deepEqual(undoPDFEdit(history), { pins: [], marks: [baseText] });
});

test("a text edit burst is separated after the typing pause", () => {
  const history = createPDFEditHistory();
  const baseText = { id: "text1", type: "text", page: 1, x: .1, y: .1, w: .3, h: .1, color: "#7aa2f7", text: "", textHtml: "", createdAt: 1, updatedAt: 1 };
  recordPDFEdit(history, { pins: [], marks: [baseText] }, 1);
  recordPDFEdit(history, { pins: [], marks: [{ ...baseText, text: "A", textHtml: "<p>A</p>", updatedAt: 2 }] }, 10);
  recordPDFEdit(history, { pins: [], marks: [{ ...baseText, text: "AB", textHtml: "<p>AB</p>", updatedAt: 3 }] }, 1200);
  assert.equal(history.past.length, 2);
  assert.deepEqual(undoPDFEdit(history), { pins: [], marks: [{ ...baseText, text: "A", textHtml: "<p>A</p>", updatedAt: 2 }] });
});
