import test from "node:test";
import assert from "node:assert/strict";
import { getLocalPDFJSAssetUrls } from "../src/utils/pdfjsAssets.ts";

test("PDF.js decoder assets resolve to the app's local origin, not an external CDN", () => {
  const assets = getLocalPDFJSAssetUrls("https://studylab.local/index.html");
  assert.equal(assets.cMapUrl, "https://studylab.local/pdfjs/cmaps/");
  assert.equal(assets.standardFontDataUrl, "https://studylab.local/pdfjs/standard_fonts/");
  assert.equal(assets.wasmUrl, "https://studylab.local/pdfjs/wasm/");
  assert.equal(assets.iccUrl, "https://studylab.local/pdfjs/iccs/");
});
