export interface StudyFolder {
  id: string;
  name: string;
  parentId: string | null;
}

export interface FolderCollection {
  folders: StudyFolder[];
  /** Each item has at most one folder. Missing entries are unfiled. */
  assignments: Record<string, string>;
}

export interface FolderOption {
  folder: StudyFolder;
  path: string[];
}

export const EMPTY_FOLDER_COLLECTION: FolderCollection = {
  folders: [],
  assignments: {}
};

export function sanitizeFolderCollection(value: unknown): FolderCollection {
  if (!value || typeof value !== "object") return { folders: [], assignments: {} };
  const source = value as Record<string, unknown>;
  const rawFolders = Array.isArray(source.folders) ? source.folders : [];
  const byId = new Map<string, StudyFolder>();
  for (const candidate of rawFolders) {
    if (!candidate || typeof candidate !== "object") continue;
    const raw = candidate as Record<string, unknown>;
    if (typeof raw.id !== "string" || !/^[a-zA-Z0-9-]{1,80}$/.test(raw.id)) continue;
    if (typeof raw.name !== "string" || !raw.name.trim() || byId.has(raw.id)) continue;
    byId.set(raw.id, {
      id: raw.id,
      name: raw.name.trim().slice(0, 100),
      parentId: typeof raw.parentId === "string" ? raw.parentId : null
    });
  }

  // Drop missing parents and break malformed cycles without discarding folders.
  const folders = Array.from(byId.values()).map(folder => ({
    ...folder,
    parentId: folder.parentId && byId.has(folder.parentId) && folder.parentId !== folder.id
      ? folder.parentId
      : null
  }));
  const folderMap = new Map(folders.map(folder => [folder.id, folder]));
  for (const folder of folders) {
    const seen = new Set<string>([folder.id]);
    let parentId = folder.parentId;
    let hasCycle = false;
    while (parentId) {
      if (seen.has(parentId)) { hasCycle = true; break; }
      seen.add(parentId);
      parentId = folderMap.get(parentId)?.parentId ?? null;
    }
    if (hasCycle) folder.parentId = null;
  }

  const validFolderIds = new Set(folders.map(folder => folder.id));
  const assignments: Record<string, string> = {};
  if (source.assignments && typeof source.assignments === "object" && !Array.isArray(source.assignments)) {
    for (const [itemId, folderId] of Object.entries(source.assignments as Record<string, unknown>)) {
      if (itemId && typeof folderId === "string" && validFolderIds.has(folderId)) {
        assignments[itemId] = folderId;
      }
    }
  }
  return { folders, assignments };
}

export function getFolderPath(folders: readonly StudyFolder[], folderId: string | null): StudyFolder[] {
  if (!folderId) return [];
  const byId = new Map(folders.map(folder => [folder.id, folder]));
  const result: StudyFolder[] = [];
  const seen = new Set<string>();
  let current = byId.get(folderId);
  while (current && !seen.has(current.id)) {
    seen.add(current.id);
    result.unshift(current);
    current = current.parentId ? byId.get(current.parentId) : undefined;
  }
  return result;
}

export function flattenFolderOptions(folders: readonly StudyFolder[]): FolderOption[] {
  const children = new Map<string | null, StudyFolder[]>();
  for (const folder of folders) {
    const parent = folder.parentId && folders.some(item => item.id === folder.parentId) ? folder.parentId : null;
    children.set(parent, [...(children.get(parent) ?? []), folder]);
  }
  const result: FolderOption[] = [];
  const visit = (parentId: string | null, ancestors: Set<string>) => {
    const entries = (children.get(parentId) ?? []).slice().sort((a, b) => a.name.localeCompare(b.name));
    for (const folder of entries) {
      if (ancestors.has(folder.id)) continue;
      const path = [...getFolderPath(folders, folder.id)].map(item => item.name);
      result.push({ folder, path });
      const next = new Set(ancestors);
      next.add(folder.id);
      visit(folder.id, next);
    }
  };
  visit(null, new Set());
  return result;
}

export function mergeFolderCollections(current: FolderCollection, incoming: FolderCollection): FolderCollection {
  const combined = sanitizeFolderCollection({
    folders: [...current.folders, ...incoming.folders],
    assignments: { ...current.assignments, ...incoming.assignments }
  });
  return combined;
}
