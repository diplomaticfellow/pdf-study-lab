import test from "node:test";
import assert from "node:assert/strict";
import { allowRequest, asRecord, asText, firstArray, languageOf, stablePassageId, toPlainText } from "../server/providers/shared.ts";

test("provider helpers normalize optional values without throwing", () => {
  assert.deepEqual(asRecord(null), {});
  assert.deepEqual(asRecord({ title: "Kitab" }), { title: "Kitab" });
  assert.equal(asText("", null, 42), "42");
  assert.equal(asText("", undefined), "");
});

test("provider search envelopes expose their first supported result array", () => {
  const rows = [{ book_id: 12 }, { book_id: 13 }];
  assert.equal(firstArray({ data: rows }), rows);
  assert.equal(firstArray({ results: rows }), rows);
  assert.deepEqual(firstArray({ data: { rows: [] } }), []);
});

test("Arabic and English language detection is deterministic", () => {
  assert.equal(languageOf("كتاب التوحيد"), "ar");
  assert.equal(languageOf("The Book of Tawhid"), "en");
  assert.equal(languageOf("12345"), "auto");
});

test("provider passage IDs are namespaced and stable", () => {
  assert.equal(stablePassageId("turath", "147927", 0), "turath:147927:passage:1");
  assert.notEqual(stablePassageId("turath", "147927", 0), stablePassageId("shamela", "147927", 0));
});

test("provider HTML snippets are converted to readable text", () => {
  assert.equal(toPlainText("<p>بسم الله</p><p>الحمد لله</p>"), "بسم الله\n الحمد لله");
  assert.equal(toPlainText("Plain text"), "Plain text");
});

test("provider API rate limits are isolated by client and operation key", () => {
  const key = "rate-limit-test-client-unique";
  assert.equal(allowRequest(key, 2, 60_000), true);
  assert.equal(allowRequest(key, 2, 60_000), true);
  assert.equal(allowRequest(key, 2, 60_000), false);
  assert.equal(allowRequest(key + "-other", 2, 60_000), true);
});
