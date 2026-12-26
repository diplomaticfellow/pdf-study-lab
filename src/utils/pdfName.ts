export type PDFNameError = "required" | "invalid" | "reserved";

export type PDFNameValidation =
  | { ok: true; name: string }
  | { ok: false; reason: PDFNameError };

/** Normalize a user-entered library title while keeping the PDF extension app-managed. */
export function normalizePDFDisplayName(input: string): PDFNameValidation {
  const trimmed = input.trim();
  const baseName = trimmed.replace(/\.pdf$/i, "").trim();
  if (!baseName) return { ok: false, reason: "required" };
  if (
    baseName.length > 180 ||
    /[<>:"/\\|?*\u0000-\u001f]/.test(baseName) ||
    /[ .]$/.test(baseName)
  ) {
    return { ok: false, reason: "invalid" };
  }
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(baseName)) {
    return { ok: false, reason: "reserved" };
  }
  return { ok: true, name: baseName + ".pdf" };
}
