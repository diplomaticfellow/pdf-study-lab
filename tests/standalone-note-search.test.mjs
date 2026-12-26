import assert from "node:assert/strict";
import { searchStandaloneNotes } from "../src/utils/standaloneNotes.ts";
import test from "node:test";

test("standalone-note search matches Arabic alef variants and diacritics", () => {
  const notes = [
    { id: "1", title: "أحكام الطهارة", content: "<p>مقدمة في الأحكام</p>", createdAt: 1, updatedAt: 1 },
    { id: "2", title: "موضوع آخر", content: "<p>لا صلة له</p>", createdAt: 1, updatedAt: 1 }
  ];
  assert.deepEqual(searchStandaloneNotes(notes, "احكام").map(note => note.id), ["1"]);
  assert.deepEqual(searchStandaloneNotes(notes, "أَحْكَام").map(note => note.id), ["1"]);
});
