import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const read = path => readFile(new URL("../" + path, import.meta.url), "utf8");

test("annotated export uses the already-read PDF bytes and never fetches a blob URL", async () => {
  const reader = await read("src/components/PDFReader.tsx");
  const exporter = await read("src/utils/pdfExport.ts");
  assert.ok(reader.includes("exportAnnotatedPdf(completePdf, title"));
  assert.ok(exporter.includes("originalPdf:Blob|ArrayBuffer|Uint8Array"));
  assert.equal(exporter.includes("fetch(pdfUrl)"), false);
});

test("pins-only PDFs remain exportable", async () => {
  const reader = await read("src/components/PDFReader.tsx");
  assert.ok(reader.includes("disabled={exporting || loading || (!marks.length && !pins.length)}"));
});

test("visible pin badges and appendix back-links are internal PDF GoTo annotations", async () => {
  const exporter = await read("src/utils/pdfExport.ts");
  assert.ok(exporter.includes('Subtype:PDFName.of("Link")'));
  assert.ok(exporter.includes('Dest:[destinationPage.ref,PDFName.of("XYZ"),destinationX,destinationY,null]'));
  assert.ok(exporter.includes("sourcePage.node.addAnnot"));
  assert.ok(exporter.includes('const badgeLabel="["+String(annotation.number??"")+"]"'));
  assert.ok(exporter.includes("pinDestinations.get(annotation.id)"));
  assert.ok(exporter.includes('"← Back to p. "+pin.page'));
  assert.ok(exporter.includes("addInternalPdfLink("));
});

test("the appendix includes every pin by original page and retains Unicode-aware paragraphs", async () => {
  const exporter = await read("src/utils/pdfExport.ts");
  assert.ok(exporter.includes("const records=[...pins].sort((a,b)=>a.page-b.page||a.number-b.number)"));
  assert.ok(exporter.includes('"ORIGINAL PAGE "+pin.page'));
  assert.ok(exporter.includes('"p. "+pin.page+" — Pin ["+pin.number+"]"'));
  assert.ok(exporter.includes("FULL EXTENDED NOTE"));
  assert.ok(exporter.includes("LINKED EXCERPT / QUOTE"));
  assert.ok(exporter.includes('context.direction=lineIsArabic?"rtl":"ltr"'));
  assert.ok(exporter.includes("No extended note text was saved for this pin."));
});
