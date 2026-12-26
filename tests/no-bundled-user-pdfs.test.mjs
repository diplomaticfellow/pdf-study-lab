import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import test from "node:test";

const root = fileURLToPath(new URL("../", import.meta.url));
const read = path => readFile(new URL("../" + path, import.meta.url), "utf8");

test("Shihab does not preload or bundle user PDFs", async () => {
  const app = await read("src/App.tsx");
  const packageJson = JSON.parse(await read("package.json"));

  assert.equal(app.includes("pdfManifest"), false);
  assert.equal(app.includes("initialFiles"), false);
  assert.equal(app.includes('fetch("/pdfs/'), false);
  assert.equal(packageJson.scripts.predev.includes("bundle:guard"), true);
  assert.equal(packageJson.scripts.prebuild.includes("bundle:guard"), true);
  assert.equal(packageJson.scripts["pdfs:scan"], undefined);

  const output = execFileSync(process.execPath, ["scripts/assert-no-bundled-user-pdfs.mjs"], {
    cwd: root,
    encoding: "utf8"
  });
  assert.match(output, /no PDFs are bundled/i);
});
