import test from "node:test";
import assert from "node:assert/strict";
import { migratePDFMarks, normalizeMarkSearchText, searchPDFMarks } from "../src/utils/pdfMarks.ts";

test("legacy PDF annotations migrate while legacy note pins stay in the pin system", () => {
  const migrated = migratePDFMarks([
    { id: "h1", type: "highlight", page: 2, x: .1, y: .2, w: .3, h: .04, color: "#7aa2f7" },
    { id: "p1", type: "pin", page: 1, x: .5, y: .5, number: 1, noteId: "note-1" },
    { id: "t1", type: "text", page: 3, x: .2, y: .4, w: .2, h: .1, text: "شرح", color: "#bb9af7" }
  ]);
  assert.deepEqual(migrated.map(mark => mark.id), ["h1", "t1"]);
  assert.equal(migrated[0]?.page, 2);
  assert.equal(migrated[1]?.text, "شرح");
});

test("legacy diagonal underlines migrate to a zero-degree horizontal baseline", () => {
  const [underline] = migratePDFMarks([
    { id: "u1", type: "underline", page: 2, x1: .8, y1: .31, x2: .2, y2: .47, color: "#7aa2f7" }
  ]);
  assert.ok(underline);
  assert.equal(underline.x1, .8);
  assert.equal(underline.x2, .2);
  assert.equal(underline.y1, .31);
  assert.equal(underline.y2, .31);
});

test("PDF annotation search finds text and symbolic labels but not page contents or filenames", () => {
  const files = [{ id: "a", name: "Arabic grammar.pdf" }, { id: "b", name: "Aqeedah.pdf" }];
  const marks = {
    a: [
      { id: "h1", type: "highlight", page: 1, color: "#7aa2f7", createdAt: 1, updatedAt: 1 },
      { id: "t1", type: "text", page: 2, color: "#bb9af7", text: "Important definition", createdAt: 1, updatedAt: 1 }
    ],
    b: [
      { id: "s1", type: "symbol", symbol: "tick", page: 4, color: "#9ece6a", createdAt: 1, updatedAt: 1 }
    ]
  };
  assert.equal(searchPDFMarks(files, marks, "important").length, 1);
  assert.equal(searchPDFMarks(files, marks, "must remember").length, 1);
  assert.equal(searchPDFMarks(files, marks, "Arabic grammar").length, 0);
  assert.equal(searchPDFMarks(files, marks, "words printed on page").length, 0);
});

test("Arabic annotation search normalizes diacritics", () => {
  assert.equal(normalizeMarkSearchText("إِنَّ ٱلْعِلْمَ"), normalizeMarkSearchText("ان العلم"));
});
