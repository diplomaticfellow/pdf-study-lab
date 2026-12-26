import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const read = path => readFile(new URL("../" + path, import.meta.url), "utf8");

test("native PDF export uses the save dialog and Rust writes a verified file before reporting success", async () => {
  const app = await read("src/App.tsx");
  const native = await read("src/utils/nativeLibrary.ts");
  const rust = await read("src-tauri/src/lib.rs");
  assert.ok(app.includes("exportNativeOriginalPdf(file.id.slice(\"native:\".length), file.name)"));
  assert.ok(native.includes('invoke<void>("export_original_pdf", { id, path })'));
  assert.ok(rust.includes("async fn export_original_pdf"));
  assert.ok(rust.includes("fn export_pdf_file_safely"));
  assert.ok(rust.includes("temporary.as_file().sync_all()"));
  assert.ok(rust.includes("temporary.persist(&destination)"));
  assert.ok(rust.includes("sync_parent_directory(&destination)"));
});

test("native PDF export cancellation is surfaced without a false success message", async () => {
  const app = await read("src/App.tsx");
  const start = app.indexOf("const exportOriginalPDF = async");
  const end = app.indexOf("const removePDF", start);
  const block = app.slice(start, end);
  assert.ok(block.includes('t("originalPdfExportCancelled")'));
  assert.ok(block.includes('t("exportedOriginalPdf")'));
  assert.ok(block.includes("const saved = await exportNativeOriginalPdf"));
});

test("Tauri has a restrictive production CSP and a local-only development CSP", async () => {
  const config = JSON.parse(await read("src-tauri/tauri.conf.json"));
  const csp = config.app.security.csp;
  const dev = config.app.security.devCsp;
  assert.ok(csp && dev);
  assert.ok(csp["default-src"].includes("'self'"));
  assert.ok(csp["script-src"].includes("'wasm-unsafe-eval'"));
  assert.equal(csp["script-src"].includes("'unsafe-eval'"), false);
  assert.equal(csp["object-src"], "'none'");
  assert.ok(csp["connect-src"].includes("ipc:"));
  assert.ok(csp["worker-src"].includes("blob:"));
  assert.ok(csp["style-src-attr"].includes("'unsafe-inline'"));
  assert.ok(dev["connect-src"].includes("ws://localhost:1420"));
  for (const policy of [csp, dev]) {
    for (const value of Object.values(policy)) {
      assert.equal(value.includes("*"), false);
    }
  }
});
