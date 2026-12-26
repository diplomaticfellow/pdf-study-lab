import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import path from "node:path";

const websiteRoot = new URL("../website/", import.meta.url);
const readSite = (file) => readFileSync(new URL(file, websiteRoot), "utf8");

test("static website internal navigation and referenced assets resolve", () => {
  const pages = ["index.html", "privacy.html", "404.html"];
  const contents = Object.fromEntries(pages.map(file => [file, readSite(file)]));
  const ids = new Set(
    Object.values(contents).flatMap(html => [...html.matchAll(/\bid=["']([^"']+)["']/g)].map(match => match[1]))
  );

  for (const [page, html] of Object.entries(contents)) {
    const references = [...html.matchAll(/\b(?:href|src)=["']([^"']+)["']/g)].map(match => match[1]);
    for (const reference of references) {
      if (/^(?:https?:|mailto:|tel:|data:)/i.test(reference)) continue;
      const [pathname, fragment] = reference.split("#");
      if (fragment) assert.ok(ids.has(fragment), page + " links to missing section #" + fragment);
      if (!pathname) continue;
      const cleanPath = pathname.split("?")[0];
      const target = cleanPath === "/" ? "index.html" : cleanPath.replace(/^\//, "");
      assert.ok(existsSync(new URL(target, websiteRoot)), page + " references missing website path " + reference);
    }
  }
});

test("website assets and security headers are present", () => {
  assert.ok(existsSync(new URL("assets/shihab-logo.png", websiteRoot)));
  assert.ok(existsSync(new URL("styles.css", websiteRoot)));
  const headers = readSite("_headers");
  assert.match(headers, /Content-Security-Policy/);
  assert.match(headers, /X-Content-Type-Options:\s*nosniff/);
  assert.match(headers, /X-Frame-Options:\s*DENY/);
});

test("website copy refers only to the Shihab repository and describes release status honestly", () => {
  const content = ["index.html", "privacy.html", "404.html", "README.md", "DEPLOYMENT.md"]
    .map(readSite)
    .join("\n");
  assert.doesNotMatch(content, /diplomaticfellow\/pdf-study-lab/);
  assert.match(content, /https:\/\/github\.com\/diplomaticfellow\/Shihab-release\/releases/);
  assert.match(readSite("index.html"), /first Windows release is in preparation/);
});
