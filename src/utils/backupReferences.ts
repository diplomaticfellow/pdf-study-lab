export interface BackupReferenceIdMaps {
  noteIds: ReadonlyMap<string, string>;
  pdfIds: ReadonlyMap<string, string>;
  pinIds: ReadonlyMap<string, string>;
}

function replaceReferenceAttribute(
  html: string,
  attribute: string,
  mapping: ReadonlyMap<string, string>
): string {
  if (!mapping.size) return html;
  const pattern = new RegExp(`(${attribute}\\s*=\\s*)(["'])([^"']+)(["'])`, "g");
  return html.replace(pattern, (whole, prefix: string, quote: string, id: string, suffix: string) => {
    const replacement = mapping.get(id);
    return replacement ? prefix + quote + replacement + suffix : whole;
  });
}

export function remapBackupReferenceIds(html: string, maps: BackupReferenceIdMaps): string {
  let next = html || "";
  next = replaceReferenceAttribute(next, "data-note-ref", maps.noteIds);
  next = replaceReferenceAttribute(next, "data-pdf-ref", maps.pdfIds);
  next = replaceReferenceAttribute(next, "data-pin-file", maps.pdfIds);
  next = replaceReferenceAttribute(next, "data-pin-ref", maps.pinIds);
  for (const [oldId, newId] of maps.noteIds) {
    next = next
      .split("[[note:" + oldId + "|").join("[[note:" + newId + "|")
      .split("[[note:" + oldId + "]]").join("[[note:" + newId + "]]");
  }
  return next;
}
