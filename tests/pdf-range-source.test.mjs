import test from "node:test";
import assert from "node:assert/strict";
import { createBlobPDFRangeSource, readPDFRangeSourceBlob } from "../src/utils/pdfRangeSource.ts";

test("Blob PDF sources return only the requested byte range", async () => {
  const blob = new Blob([Uint8Array.from([0, 1, 2, 3, 4, 5, 6, 7])], { type: "application/pdf" });
  const source = createBlobPDFRangeSource(blob);

  assert.equal(source.length, 8);
  assert.deepEqual(Array.from(await source.readRange(2, 6)), [2, 3, 4, 5]);
});

test("Blob PDF sources reject invalid or out-of-file ranges", async () => {
  const source = createBlobPDFRangeSource(new Blob([Uint8Array.from([1, 2, 3])]));
  await assert.rejects(() => source.readRange(-1, 2), RangeError);
  await assert.rejects(() => source.readRange(2, 2), RangeError);
  await assert.rejects(() => source.readRange(0, 4), RangeError);
});

test("full-PDF materialisation assembles ordered, exact-sized ranges", async () => {
  const bytes = Uint8Array.from({ length: 23 }, (_, index) => index);
  const requested = [];
  const source = {
    length: bytes.length,
    async readRange(begin, end) {
      requested.push([begin, end]);
      return bytes.slice(begin, end);
    }
  };

  const result = await readPDFRangeSourceBlob(source, 8);
  assert.deepEqual(requested, [[0, 8], [8, 16], [16, 23]]);
  assert.deepEqual(Array.from(new Uint8Array(await result.arrayBuffer())), Array.from(bytes));
  assert.equal(result.type, "application/pdf");
});

test("full-PDF materialisation rejects short or invalid sources", async () => {
  await assert.rejects(() => readPDFRangeSourceBlob({ length: 0, readRange: async () => new Uint8Array() }));
  await assert.rejects(() => readPDFRangeSourceBlob({
    length: 4,
    readRange: async () => new Uint8Array([1, 2])
  }), /incomplete byte range/);
});
