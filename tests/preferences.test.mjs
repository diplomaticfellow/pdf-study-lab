import test from "node:test";
import assert from "node:assert/strict";
import { getTextDirection, normalizeLanguage, translate } from "../src/utils/preferences.ts";

test("only English and Arabic are accepted language preferences", () => {
  assert.equal(normalizeLanguage("en"), "en");
  assert.equal(normalizeLanguage("ar"), "ar");
  assert.equal(normalizeLanguage("fr"), "en");
  assert.equal(normalizeLanguage(null), "en");
});

test("Arabic uses RTL direction and English uses LTR direction", () => {
  assert.equal(getTextDirection("ar"), "rtl");
  assert.equal(getTextDirection("en"), "ltr");
});

test("first-run storage copy is available in both languages", () => {
  for (const key of ["setupTitle", "localStorageTitle", "driveStorageTitle", "driveNotReady", "chooseLocalFolder", "toolSelect", "addNumberedPin", "revisionGuide", "graphHint", "noteFormatting", "linkNumberedPin"]) {
    assert.ok(translate("en", key).length > 0, `English translation missing: ${key}`);
    assert.ok(translate("ar", key).length > 0, `Arabic translation missing: ${key}`);
  }
});

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const preferencesSource = readFileSync(path.join(repoRoot, "src/utils/preferences.ts"), "utf8");

function dictionaryKeys(locale) {
  const start = preferencesSource.indexOf(`  ${locale}: {`);
  assert.notEqual(start, -1, `Missing ${locale} dictionary`);
  const endMarker = locale === "en" ? "\n  ar: {" : "\n} as const;";
  const end = preferencesSource.indexOf(endMarker, start);
  assert.notEqual(end, -1, `Could not find end of ${locale} dictionary`);
  const block = preferencesSource.slice(start, end);
  return [...block.matchAll(/(?:^|,)\s*([A-Za-z][A-Za-z0-9]+):\s*["`]/gm)].map(match => match[1]);
}

test("English and Arabic dictionaries have unique, matching keys", () => {
  const en = dictionaryKeys("en");
  const ar = dictionaryKeys("ar");
  assert.equal(new Set(en).size, en.length, "English dictionary has duplicate keys");
  assert.equal(new Set(ar).size, ar.length, "Arabic dictionary has duplicate keys");
  assert.deepEqual([...ar].sort(), [...en].sort(), "English and Arabic keys must match exactly");
});

test("all app-owned translation references exist in both languages", () => {
  const paths = [
    "src/App.tsx",
    "src/components/PDFReader.tsx",
    "src/components/RichTextEditor.tsx",
    "src/components/KnowledgeGraph.tsx"
  ];
  const en = new Set(dictionaryKeys("en"));
  const ar = new Set(dictionaryKeys("ar"));
  for (const relativePath of paths) {
    const source = readFileSync(path.join(repoRoot, relativePath), "utf8");
    const used = new Set([...source.matchAll(/\bt\("([A-Za-z0-9]+)"\)/g)].map(match => match[1]));
    for (const key of used) {
      assert.ok(en.has(key), `${relativePath} references missing English key: ${key}`);
      assert.ok(ar.has(key), `${relativePath} references missing Arabic key: ${key}`);
    }
  }
});

test("application surfaces do not use native browser alert, confirm or prompt dialogs", () => {
  const paths = [
    "src/App.tsx",
    "src/components/PDFReader.tsx",
    "src/components/RichTextEditor.tsx",
    "src/components/KnowledgeGraph.tsx"
  ];
  for (const relativePath of paths) {
    const source = readFileSync(path.join(repoRoot, relativePath), "utf8");
    assert.doesNotMatch(source, /window\.(?:alert|confirm|prompt)\s*\(/, `${relativePath} still uses a native browser dialog`);
  }
});
