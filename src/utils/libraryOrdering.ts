export interface LibraryPDFForOrdering {
  id: string;
  name: string;
  addedAt?: number;
}

export interface LibraryNoteForOrdering {
  id: string;
  title: string;
  updatedAt: number;
}

export type PDFSortMode = "added" | "name" | "recent";
export type NoteSortMode = "updated" | "title";

export function sortLibraryPDFs<T extends LibraryPDFForOrdering>(
  files: readonly T[],
  recentIds: readonly string[],
  mode: PDFSortMode
): T[] {
  const result = [...files];
  if (mode === "name") {
    return result.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
  }
  if (mode === "recent") {
    const rank = new Map(recentIds.map((id, index) => [id, index]));
    return result.sort((a, b) => {
      const left = rank.get(a.id);
      const right = rank.get(b.id);
      if (left !== undefined && right !== undefined) return left - right;
      if (left !== undefined) return -1;
      if (right !== undefined) return 1;
      return 0;
    });
  }
  // Native and browser metadata record import time. Keep stable source order
  // for legacy entries that did not persist a timestamp.
  return result.sort((a, b) => (Number(b.addedAt) || 0) - (Number(a.addedAt) || 0));
}

export function sortLibraryNotes<T extends LibraryNoteForOrdering>(
  notes: readonly T[],
  mode: NoteSortMode
): T[] {
  const result = [...notes];
  if (mode === "title") {
    return result.sort((a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: "base" }));
  }
  return result.sort((a, b) => b.updatedAt - a.updatedAt);
}
