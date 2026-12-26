import { invoke } from "@tauri-apps/api/core";
import type { PDFRangeSource } from "./pdfRangeSource";
import { open, save } from "@tauri-apps/plugin-dialog";
import { notifyLocalLibraryChanged } from "./libraryChangeEvents";

export interface NativeLibraryDocument {
  id: string;
  name: string;
  addedAt: number;
}

export interface NativeStorageSettings {
  mode: "local" | "drive";
  localLibraryRoot: string | null;
  driveCacheRoot: string | null;
  activeLibraryRoot: string | null;
  driveConnected: boolean;
  driveConfigured: boolean;
  driveFolderId: string | null;
  driveAccountEmail: string | null;
  driveAccountName: string | null;
  readableBooks: boolean;
  readableNotes: boolean;
  readableStudyNotes: boolean;
}

export function getNativeStorageSettings(): Promise<NativeStorageSettings> {
  return invoke<NativeStorageSettings>("get_storage_settings");
}

export function setNativeDriveReadableScope(scope: {
  books: boolean;
  notes: boolean;
  studyNotes: boolean;
}): Promise<NativeStorageSettings> {
  return invoke<NativeStorageSettings>("set_drive_readable_scope", scope);
}

export function setNativeDriveSyncPaused(paused: boolean): Promise<void> {
  return invoke<void>("set_drive_sync_paused", { paused });
}

export function prepareNativeDriveLibrary(): Promise<NativeStorageSettings> {
  return invoke<NativeStorageSettings>("prepare_drive_library");
}

export interface NativeDriveSyncConflict {
  relativePath: string;
  reason: string;
  localSha256: string | null;
  remoteRevisionIds: string[];
}

export interface NativeDriveSyncSummary {
  uploadedFiles: number;
  downloadedFiles: number;
  deletedFiles: number;
  readableUploadedFiles: number;
  readableDeletedFiles: number;
  conflicts: NativeDriveSyncConflict[];
  syncedAt: number;
  paused: boolean;
}

export interface NativeDriveSyncProgress {
  phase: string;
  currentFile: string | null;
  completedFiles: number;
  totalFiles: number;
  uploadedFiles: number;
  downloadedFiles: number;
  deletedFiles: number;
  currentFileBytes: number;
  currentFileTotalBytes: number;
}

export interface NativeDriveSyncStatus {
  lastSyncedAt: number | null;
  lastUploadedFiles: number;
  lastDownloadedFiles: number;
  lastDeletedFiles: number;
  lastReadableUploadedFiles: number;
  lastReadableDeletedFiles: number;
  conflicts: NativeDriveSyncConflict[];
}

export function connectNativeGoogleDrive(): Promise<NativeStorageSettings> {
  return invoke<NativeStorageSettings>("connect_google_drive");
}

export function disconnectNativeGoogleDrive(): Promise<NativeStorageSettings> {
  return invoke<NativeStorageSettings>("disconnect_google_drive");
}

export function syncNativeGoogleDrive(): Promise<NativeDriveSyncSummary> {
  return invoke<NativeDriveSyncSummary>("sync_google_drive");
}

export function resolveNativeDriveConflicts(): Promise<number> {
  return invoke<number>("resolve_google_drive_conflicts");
}

export function getNativeDriveSyncStatus(): Promise<NativeDriveSyncStatus> {
  return invoke<NativeDriveSyncStatus>("get_drive_sync_status");
}

export function openNativeDriveLibraryFolder(): Promise<void> {
  return invoke<void>("open_drive_library_folder");
}

export function openNativeDriveConflictsFolder(): Promise<void> {
  return invoke<void>("open_drive_conflicts_folder");
}

export interface NativeStudyData {
  pins: unknown[];
  marks: unknown[];
  nextPinNumber: number;
}

const PDF_TRANSFER_CHUNK_SIZE = 1024 * 1024;

export function isNativeDesktop(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

export async function chooseNativeLibraryFolder(title = "Choose your Shihab library folder"): Promise<string | null> {
  const selected = await open({
    directory: true,
    multiple: false,
    title
  });
  return typeof selected === "string" ? selected : null;
}

export function getNativeLibraryRoot(): Promise<string | null> {
  return invoke<string | null>("get_library_root");
}

export function getNativeDefaultLibraryPath(): Promise<string> {
  return invoke<string>("get_default_library_path");
}

export function setNativeLibraryRoot(path: string): Promise<string> {
  return invoke<string>("set_library_root", { path });
}

export function copyNativeLibraryToFolder(path: string): Promise<string> {
  return invoke<string>("copy_library_to_folder", { path });
}

export function listNativeDocuments(): Promise<NativeLibraryDocument[]> {
  return invoke<NativeLibraryDocument[]>("list_library_documents");
}

export function renameNativeDocument(id: string, name: string): Promise<NativeLibraryDocument> {
  return invoke<NativeLibraryDocument>("rename_library_document", { id, name }).then(document => {
    notifyLocalLibraryChanged();
    return document;
  });
}

export function deleteNativeDocument(id: string): Promise<void> {
  return invoke<void>("delete_library_document", { id }).then(() => notifyLocalLibraryChanged());
}

export function isNativeReadingCopyCurrent(id: string): Promise<boolean> {
  return invoke<boolean>("is_library_reading_copy_current", { id });
}

async function sendBlobInChunks(id: string, kind: "original" | "reading", blob: Blob): Promise<void> {
  for (let offset = 0; offset < blob.size; offset += PDF_TRANSFER_CHUNK_SIZE) {
    const part = blob.slice(offset, Math.min(blob.size, offset + PDF_TRANSFER_CHUNK_SIZE));
    const bytes = new Uint8Array(await part.arrayBuffer());
    await invoke<void>("write_library_pdf_chunk", bytes, {
      headers: {
        "x-document-id": id,
        "x-pdf-kind": kind,
        "x-pdf-offset": String(offset)
      }
    });
  }
}

export async function saveNativeDocument(
  name: string,
  original: Blob,
  readingCopy?: Blob
): Promise<NativeLibraryDocument> {
  let id: string;
  try {
    id = await invoke<string>("begin_library_document_upload", { name });
  } catch (error) {
    throw new Error("Could not create the new document folder in the selected Shihab library. " +
      (error instanceof Error ? error.message : String(error)));
  }

  let saved: NativeLibraryDocument;
  try {
    await sendBlobInChunks(id, "original", original);
  } catch (error) {
    await invoke<void>("cancel_library_pdf_upload", { id, kind: "original" }).catch(() => undefined);
    throw new Error("Could not write the original PDF into the selected Shihab library. " +
      (error instanceof Error ? error.message : String(error)));
  }

  try {
    saved = await invoke<NativeLibraryDocument>("finish_library_document_upload", {
      id,
      name,
      expectedLength: original.size
    });
  } catch (error) {
    await invoke<void>("cancel_library_pdf_upload", { id, kind: "original" }).catch(() => undefined);
    throw new Error("Could not finalise the original PDF in the selected Shihab library. " +
      (error instanceof Error ? error.message : String(error)));
  }

  // Normal imports store only the original PDF. A rasterized compatibility
  // copy is written only if the reader cannot open this original.
  if (readingCopy) {
    try {
      await replaceNativeReadingCopy(saved.id, readingCopy);
    } catch (error) {
      await deleteNativeDocument(saved.id).catch(cleanupError => {
        console.error("Could not clean up an incomplete PDF import.", cleanupError);
      });
      throw new Error("The original PDF was saved, but Shihab could not save the compatibility reading copy. The incomplete library entry was rolled back. " +
        (error instanceof Error ? error.message : String(error)));
    }
  }
  notifyLocalLibraryChanged();
  return saved;
}

/**
 * Open a native library PDF as a seekable byte-range source. The reader asks
 * for only the sections PDF.js needs instead of copying the complete file
 * across the Tauri IPC boundary.
 */
export async function getNativePdfRangeSource(
  id: string,
  kind: "original" | "reading" = "reading"
): Promise<PDFRangeSource> {
  const length = await invoke<number>("get_library_pdf_size", { id, kind });
  if (!Number.isSafeInteger(length) || length <= 0) {
    throw new Error("The stored PDF has an invalid file length.");
  }
  return {
    length,
    async readRange(begin, end) {
      if (!Number.isSafeInteger(begin) || !Number.isSafeInteger(end) || begin < 0 || end <= begin || end > length) {
        throw new RangeError("The requested PDF byte range is invalid.");
      }
      const buffer = await invoke<ArrayBuffer>("read_library_pdf_chunk", {
        id,
        kind,
        offset: begin,
        length: end - begin
      });
      const bytes = new Uint8Array(buffer);
      if (bytes.byteLength !== end - begin) {
        throw new Error("The library returned an incomplete PDF byte range.");
      }
      return bytes;
    }
  };
}

export async function readNativeDocumentPdf(
  id: string,
  kind: "original" | "reading" = "reading"
): Promise<Blob> {
  const chunks: BlobPart[] = [];
  const length = await invoke<number>("get_library_pdf_size", { id, kind });
  if (!Number.isSafeInteger(length) || length <= 0) {
    throw new Error("The stored PDF has an invalid file length.");
  }
  const parallelReads = 4;
  for (let base = 0; base < length; base += parallelReads * PDF_TRANSFER_CHUNK_SIZE) {
    const offsets = Array.from({ length: parallelReads }, (_, index) => base + index * PDF_TRANSFER_CHUNK_SIZE)
      .filter(offset => offset < length);
    const buffers = await Promise.all(offsets.map(offset =>
      invoke<ArrayBuffer>("read_library_pdf_chunk", {
        id,
        kind,
        offset,
        length: Math.min(PDF_TRANSFER_CHUNK_SIZE, length - offset)
      })
    ));
    for (let index = 0; index < buffers.length; index++) {
      const buffer = buffers[index]!;
      const expected = Math.min(PDF_TRANSFER_CHUNK_SIZE, length - offsets[index]!);
      if (buffer.byteLength !== expected) {
        throw new Error("The library returned an incomplete PDF while preparing a backup.");
      }
      chunks.push(buffer);
    }
  }
  return new Blob(chunks, { type: "application/pdf" });
}

export async function replaceNativeReadingCopy(id: string, readingCopy: Blob): Promise<void> {
  await invoke<void>("begin_library_reading_copy_upload", { id });
  try {
    await sendBlobInChunks(id, "reading", readingCopy);
    await invoke<void>("finish_library_reading_copy_upload", {
      id,
      expectedLength: readingCopy.size
    });
    notifyLocalLibraryChanged();
  } catch (error) {
    await invoke<void>("cancel_library_pdf_upload", { id, kind: "reading" }).catch(() => undefined);
    throw error;
  }
}

export function loadNativeStudyData(id: string): Promise<NativeStudyData> {
  return invoke<NativeStudyData>("load_document_study_data", { id });
}

const pendingStudyWrites = new Map<string, Promise<void>>();

export function saveNativeStudyData(
  id: string,
  pins: unknown[],
  marks: unknown[],
  nextPinNumber: number
): Promise<void> {
  const previous = pendingStudyWrites.get(id) ?? Promise.resolve();
  const next = previous.catch(() => undefined).then(() => invoke<void>("save_document_study_data", {
    id,
    pins,
    marks,
    nextPinNumber
  })).then(() => notifyLocalLibraryChanged());
  pendingStudyWrites.set(id, next);
  void next.finally(() => {
    if (pendingStudyWrites.get(id) === next) pendingStudyWrites.delete(id);
  }).catch(() => undefined);
  return next;
}

export async function exportNativeOriginalPdf(id: string, defaultName: string): Promise<boolean> {
  const path = await save({
    title: "Export original PDF",
    defaultPath: defaultName,
    filters: [{ name: "PDF document", extensions: ["pdf"] }]
  });
  if (!path) return false;
  await invoke<void>("export_original_pdf", { id, path });
  return true;
}

export async function writeNativeStudyBackup(blob: Blob): Promise<boolean> {
  const path = await save({
    title: "Export Shihab backup",
    defaultPath: "Shihab-Backup.studybackup",
    filters: [{ name: "Shihab backup", extensions: ["studybackup"] }]
  });
  if (!path) return false;

  const id = await invoke<string>("begin_study_backup", { path });
  try {
    for (let offset = 0; offset < blob.size; offset += PDF_TRANSFER_CHUNK_SIZE) {
      const part = blob.slice(offset, Math.min(blob.size, offset + PDF_TRANSFER_CHUNK_SIZE));
      const bytes = new Uint8Array(await part.arrayBuffer());
      await invoke<void>("write_study_backup_chunk", bytes, {
        headers: {
          "x-backup-id": id,
          "x-backup-offset": String(offset)
        }
      });
    }
    await invoke<void>("finish_study_backup", { id, expectedLength: blob.size });
    return true;
  } catch (error) {
    await invoke<void>("cancel_study_backup", { id }).catch(() => undefined);
    throw error;
  }
}

export function loadNativeNotes(): Promise<unknown[]> {
  return invoke<unknown[]>("load_library_notes");
}

const pendingNotesWrite = { current: Promise.resolve() as Promise<void> };

export function saveNativeNotes(notes: unknown[]): Promise<void> {
  const next = pendingNotesWrite.current.catch(() => undefined).then(() =>
    invoke<void>("save_library_notes", { notes })
  ).then(() => notifyLocalLibraryChanged());
  pendingNotesWrite.current = next;
  return next;
}

export async function writeNativeMarkdownExport(fileName: string, content: string): Promise<boolean> {
  const path = await save({
    title: "Export Markdown note",
    defaultPath: fileName,
    filters: [{ name: "Markdown", extensions: ["md"] }]
  });
  if (!path) return false;
  await invoke<void>("write_markdown_export", { path, content });
  return true;
}


export type NativeFolderKind = "pdf" | "note";

const folderSnapshots = new Map<NativeFolderKind, string>();

export function loadNativeFolderCollection(kind: NativeFolderKind): Promise<unknown> {
  return invoke<unknown>("load_library_folder_state", { kind }).then(state => {
    folderSnapshots.set(kind, JSON.stringify(state));
    return state;
  });
}

const pendingFolderWrites = new Map<NativeFolderKind, Promise<void>>();

export function saveNativeFolderCollection(kind: NativeFolderKind, state: unknown): Promise<void> {
  const snapshot = JSON.stringify(state);
  const changed = folderSnapshots.get(kind) !== snapshot;
  const previous = pendingFolderWrites.get(kind) ?? Promise.resolve();
  const next = previous.catch(() => undefined).then(() =>
    invoke<void>("save_library_folder_state", { kind, state })
  ).then(() => {
    folderSnapshots.set(kind, snapshot);
    if (changed) notifyLocalLibraryChanged();
  });
  pendingFolderWrites.set(kind, next);
  void next.finally(() => {
    if (pendingFolderWrites.get(kind) === next) pendingFolderWrites.delete(kind);
  }).catch(() => undefined);
  return next;
}


/** Wait for queued notes, folder state and annotation writes before switching the active library root. */
export async function flushNativeLibraryWrites(): Promise<void> {
  const queued = [
    ...pendingStudyWrites.values(),
    pendingNotesWrite.current,
    ...pendingFolderWrites.values()
  ];
  await Promise.all(queued);
}
