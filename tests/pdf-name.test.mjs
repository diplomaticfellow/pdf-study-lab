import test from "node:test";
import assert from "node:assert/strict";
import { normalizePDFDisplayName } from "../src/utils/pdfName.ts";

test("PDF display names keep one app-managed .pdf extension", () => {
  assert.deepEqual(normalizePDFDisplayName("  The Three Principles  "), {
    ok: true,
    name: "The Three Principles.pdf"
  });
  assert.deepEqual(normalizePDFDisplayName("Kashf al-Shubuhat.PDF"), {
    ok: true,
    name: "Kashf al-Shubuhat.pdf"
  });
});

test("PDF display names reject empty and Windows-invalid names", () => {
  assert.deepEqual(normalizePDFDisplayName("   "), { ok: false, reason: "required" });
  assert.deepEqual(normalizePDFDisplayName(" Book title "), { ok: true, name: "Book title.pdf" });
  for (const value of ["bad/name", "bad:name", "bad?.pdf", "trailing."]) {
    assert.deepEqual(normalizePDFDisplayName(value), { ok: false, reason: "invalid" });
  }
});

test("PDF display names reject reserved Windows device names", () => {
  for (const value of ["CON", "nul.pdf", "COM1", "LPT9.pdf"]) {
    assert.deepEqual(normalizePDFDisplayName(value), { ok: false, reason: "reserved" });
  }
});

test("PDF display names are length limited", () => {
  assert.deepEqual(normalizePDFDisplayName("a".repeat(181)), { ok: false, reason: "invalid" });
});
