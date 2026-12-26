import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const read = (path) => readFile(new URL("../" + path, import.meta.url), "utf8");

test("the native close-save flow is allowed to destroy the window after flushing writes", async () => {
  const capability = JSON.parse(await read("src-tauri/capabilities/default.json"));
  const app = await read("src/App.tsx");

  assert.ok(capability.permissions.includes("core:window:allow-destroy"));
  assert.match(app, /await flushNativeLibraryWrites\(\);[\s\S]*?await getCurrentWindow\(\)\.destroy\(\);/);
});
