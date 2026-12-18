import test from "node:test";
import assert from "node:assert/strict";
import { normalizeTurath, normalizeShamela } from "../api/providers/search.ts";
import { mapPages } from "../api/providers/book.ts";

test("Turath search records use book metadata and provider IDs", () => {
  const results = normalizeTurath([{ book_id: 147927, author_id: 44, cat_id: 6, meta: { book_name: "كتاب التوحيد", author_name: "محمد بن عبد الوهاب", page: 1, vol: "1" }, snip: "باب فضل التوحيد" }]);
  assert.equal(results.length, 1);
  assert.equal(results[0].provider, "turath");
  assert.equal(results[0].providerId, "147927");
  assert.equal(results[0].title, "كتاب التوحيد");
  assert.equal(results[0].language, "ar");
  assert.equal(results[0].author, "محمد بن عبد الوهاب");
  assert.equal(results[0].page, "1");
  assert.match(results[0].description ?? "", /فضل التوحيد/);
});

test("Shamela MCP passage results normalize while retaining printed page", () => {
  const results = normalizeShamela({ content: [{ type: "text", text: JSON.stringify({ passages: [{ bookId: 26592, book: "الأصول الثلاثة", author: "محمد بن عبد الوهاب", printedPage: "1/12", text: "اعلم رحمك الله" }] }) }] });
  assert.equal(results.length, 1);
  assert.equal(results[0].provider, "shamela");
  assert.equal(results[0].providerId, "26592");
  assert.equal(results[0].page, "1/12");
  assert.equal(results[0].language, "ar");
});

test("Turath book pages preserve volume, printed page and indexed headings", () => {
  const book = mapPages("turath", "147927", {
    meta: { name: "كتاب التوحيد", publisher: "دار التوحيد", edition: "الطبعة الأولى", year: "1440" },
    indexes: { headings: [{ page: 1, level: 1, title: "باب فضل التوحيد" }] },
    pages: [{ page: 1, vol: "1", text: "اعلم رحمك الله" }]
  }, { title: "", author: "", sourceUrl: "", science: "", edition: "", year: "" });
  assert.equal(book.title, "كتاب التوحيد");
  assert.equal(book.publisher, "دار التوحيد");
  assert.equal(book.edition, "الطبعة الأولى");
  assert.equal(book.year, "1440");
  assert.equal(book.passages.length, 1);
  assert.match(book.passages[0].text, /Vol\. 1 · p\. 1/);
  assert.match(book.passages[0].text, /باب فضل التوحيد/);
  assert.match(book.passages[0].text, /اعلم رحمك الله/);
});
