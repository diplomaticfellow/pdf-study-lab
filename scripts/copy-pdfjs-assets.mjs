import { access, cp, mkdir } from "node:fs/promises";
import path from "node:path";

const packageRoot = path.resolve("node_modules/pdfjs-dist");
const outputRoot = path.resolve("public/pdfjs");

const resources = ["cmaps", "standard_fonts", "wasm", "iccs"];
for (const resource of resources) {
  const source = path.join(packageRoot, resource);
  const target = path.join(outputRoot, resource);
  try {
    await access(source);
  } catch {
    throw new Error(
      "Required PDF.js asset folder is missing: " + source +
      ". Reinstall dependencies before building Study Lab. CMaps, standard fonts, WebAssembly decoders and ICC colour profiles are required for reliable PDF rendering."
    );
  }
  await mkdir(path.dirname(target), { recursive: true });
  await cp(source, target, { recursive: true, force: true });
}

console.log("Copied PDF.js CMaps, standard fonts and decoder assets into public/pdfjs.");
