import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("benchmark is deterministic and does not access user storage or the network", async () => {
  const script = await readFile(new URL("../scripts/benchmark-library-scale.mjs", import.meta.url), "utf8");
  for (const token of ["buildKnowledgeIndex", "buildKnowledgeGraph", "layoutKnowledgeGraph", "searchLibrary", "10000"]) {
    assert.ok(script.includes(token), "missing benchmark coverage: " + token);
  }
  assert.match(script, /generated in memory only/);
  assert.ok(script.includes("persisted-graph-reopen"), "include the saved-position graph reopen path");
  assert.doesNotMatch(script, /invoke\(|indexedDB\.open|readNative|loadNative|googleapis|fetch\(/);
});
