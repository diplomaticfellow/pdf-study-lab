import { readdir } from "node:fs/promises";
import path from "node:path";

const publicRoot = path.resolve("public");

async function findPdfs(directory, relative = "") {
  const entries = await readdir(directory, { withFileTypes: true }).catch(error => {
    if (error.code === "ENOENT") return [];
    throw error;
  });
  const matches = [];
  for (const entry of entries) {
    const nextRelative = relative ? path.join(relative, entry.name) : entry.name;
    const absolute = path.join(directory, entry.name);
    if (entry.isDirectory()) matches.push(...await findPdfs(absolute, nextRelative));
    else if (entry.isFile() && entry.name.toLowerCase().endsWith(".pdf")) matches.push(nextRelative);
  }
  return matches;
}

const bundledPdfs = await findPdfs(publicRoot);
if (bundledPdfs.length) {
  console.error("Build blocked: user-owned PDFs must not be placed in public/ or shipped with Shihab.");
  for (const file of bundledPdfs) console.error(" - " + file);
  process.exitCode = 1;
} else {
  console.log("Verified: no PDFs are bundled from public/.");
}
