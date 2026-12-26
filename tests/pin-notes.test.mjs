import test from "node:test";
import assert from "node:assert/strict";
import { nextPinNumber, normalizeSearchText, searchPinNotes, sortPinsForRevisionGuide } from "../src/utils/pinNotes.ts";

const pin = (id, number, noteTitle, noteContent) => ({
  id, type: "pin", number, page: 1, x: .5, y: .5, color: "#7aa2f7",
  noteTitle, noteContent, createdAt: 1, updatedAt: 1
});

test("pin numbers continue after the highest existing number", () => {
  assert.equal(nextPinNumber([pin("a", 1, "One", ""), pin("b", 4, "Four", "")]), 5);
  assert.equal(nextPinNumber([]), 1);
});

test("Arabic search ignores common harakat and normalizes alif variants", () => {
  assert.equal(normalizeSearchText("إِنَّ ٱلْعِلْمَ"), normalizeSearchText("ان العلم"));
});

test("search indexes pin titles and notes, not PDF contents or filenames", () => {
  const files = [{ id: "a", name: "Arabic grammar.pdf" }, { id: "b", name: "Aqeedah.pdf" }];
  const pins = {
    a: [pin("p1", 1, "The مبتدأ", "A note about the subject of the sentence.")],
    b: [pin("p2", 2, "Tawheed", "Three categories.")]
  };
  assert.equal(searchPinNotes(files, pins, "subject").length, 1);
  assert.equal(searchPinNotes(files, pins, "Arabic grammar").length, 0);
  assert.equal(searchPinNotes(files, pins, "three categories").length, 1);
});

test("revision guide pins are ordered by page, then pin number", () => {
  const pins = [
    { ...pin("p3", 3, "Third", ""), page: 8 },
    { ...pin("p2", 2, "Second", ""), page: 2 },
    { ...pin("p1", 1, "First", ""), page: 2 }
  ];
  assert.deepEqual(sortPinsForRevisionGuide(pins).map(item => item.id), ["p1", "p2", "p3"]);
  assert.deepEqual(pins.map(item => item.id), ["p3", "p2", "p1"]);
});
