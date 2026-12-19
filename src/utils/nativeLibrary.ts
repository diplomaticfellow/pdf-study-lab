import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";

export interface NativeLibraryDocument {
  id: string;
  name: string;
  addedAt: number;
}

export interface NativeStudyData {
  pins: unknown[];
  marks: unknown[];
  nextPinNumber: number;
}

export function isNativeDesktop(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

export async function chooseNativeLibraryFolder(): Promise<string | null> {
  const selected = await open({
    directory: true,
    multiple: false,
    title: "Choose your Study Lab library folder"
  });
  return typeof selected === "string" ? selected : null;
}

export function getNativeLibraryRoot(): Promise<string | null> {
  return invoke<string | null>("get_library_root");
}

export function setNativeLibraryRoot(path: string): Promise<string> {
  return invoke<string>("set_library_root", { path });
}

export function listNativeDocuments(): Promise<NativeLibraryDocument[]> {
  return invoke<NativeLibraryDocument[]>("list_library_documents");
}

async function blobBytes(blob: Blob): Promise<number[]> {
  return Array.from(new Uint8Array(await blob.arrayBuffer()));
}

export async function saveNativeDocument(
  name: string,
  original: Blob,
  readingCopy: Blob
): Promise<NativeLibraryDocument> {
  const [originalBytes, readingBytes] = await Promise.all([
    blobBytes(original),
    blobBytes(readingCopy)
  ]);
  return invoke<NativeLibraryDocument>("save_library_document", {
    name,
    originalBytes,
    readingBytes
  });
}

export async function readNativeDocumentPdf(
  id: string,
  kind: "original" | "reading" = "reading"
): Promise<Blob> {
  const bytes = await invoke<number[]>("read_library_pdf", { id, kind });
  return new Blob([new Uint8Array(bytes)], { type: "application/pdf" });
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
  }));
  pendingStudyWrites.set(id, next);
  void next.finally(() => {
    if (pendingStudyWrites.get(id) === next) pendingStudyWrites.delete(id);
  }).catch(() => undefined);
  return next;
}
