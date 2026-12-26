export type WorkspacePayload = { books: unknown[]; notes: unknown[] };
export type StoredLocalPDF = {
  id: string;
  name: string;
  blob: Blob;
  originalBlob?: Blob;
  readingCopyVersion?: 0 | 1;
  addedAt: number;
};
export type StoredLocalPDFMetadata = {
  id: string;
  name: string;
  readingCopyVersion?: 0 | 1;
  addedAt: number;
  readingSize: number;
};
const DB_NAME = "study-lab-workspace";
const DB_VERSION = 3;
const STORE = "documents";
const PDF_STORE = "pdfs";
const PDF_META_STORE = "pdf-metadata";
const KEY = "workspace";
const LEGACY_KEY = "pdf-study-lab:workspace:v1";

function toPDFMetadata(pdf: StoredLocalPDF): StoredLocalPDFMetadata {
  return {
    id: pdf.id,
    name: pdf.name,
    addedAt: pdf.addedAt,
    readingCopyVersion: pdf.readingCopyVersion,
    readingSize: pdf.blob?.size ?? 0
  };
}

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB unavailable"));
      return;
    }
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = event => {
      const db = request.result;
      const transaction = request.transaction;
      if (!transaction) return;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
      if (!db.objectStoreNames.contains(PDF_STORE)) {
        db.createObjectStore(PDF_STORE, { keyPath: "id" });
      }
      const metadata = db.objectStoreNames.contains(PDF_META_STORE)
        ? transaction.objectStore(PDF_META_STORE)
        : db.createObjectStore(PDF_META_STORE, { keyPath: "id" });

      // Backfill a small metadata index when upgrading existing libraries.
      // This reads Blob handles from IndexedDB, not their PDF bytes.
      if ((event as IDBVersionChangeEvent).oldVersion < 3) {
        const cursorRequest = transaction.objectStore(PDF_STORE).openCursor();
        cursorRequest.onsuccess = () => {
          const cursor = cursorRequest.result;
          if (!cursor) return;
          const pdf = cursor.value as StoredLocalPDF;
          metadata.put(toPDFMetadata(pdf));
          cursor.continue();
        };
      }
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => db.close();
      resolve(db);
    };
    request.onerror = () => reject(request.error ?? new Error("Unable to open workspace database"));
    request.onblocked = () => reject(new Error("The workspace database is busy in another window. Close other Shihab windows and try again."));
  });
}

export async function loadWorkspace<T extends WorkspacePayload>(): Promise<T> {
  try {
    const db = await openDatabase();
    const value = await new Promise<T | undefined>((resolve, reject) => {
      const tx = db.transaction(STORE, "readonly");
      const request = tx.objectStore(STORE).get(KEY);
      request.onsuccess = () => resolve(request.result as T | undefined);
      request.onerror = () => reject(request.error);
    });
    db.close();
    if (value) return value;
  } catch (error) {
    console.warn("IndexedDB unavailable; falling back to localStorage.", error);
  }
  try {
    const legacy = localStorage.getItem(LEGACY_KEY);
    if (legacy) {
      const parsed = JSON.parse(legacy) as T;
      await saveWorkspace(parsed);
      return parsed;
    }
  } catch (error) {
    console.warn("Could not migrate the previous local workspace.", error);
  }
  return { books: [], notes: [] } as unknown as T;
}

export async function saveWorkspace<T extends WorkspacePayload>(value: T): Promise<void> {
  try {
    const db = await openDatabase();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, "readwrite");
      tx.objectStore(STORE).put(value, KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("Workspace save failed"));
      tx.onabort = () => reject(tx.error ?? new Error("Workspace save aborted"));
    });
    db.close();
  } catch (error) {
    console.warn("Workspace save failed; preserving the text workspace in localStorage.", error);
    try {
      localStorage.setItem(LEGACY_KEY, JSON.stringify(value));
    } catch (storageError) {
      console.error("Workspace could not be persisted.", storageError);
    }
  }
}

/** Metadata-only startup path. PDF Blob records are not returned to the UI. */
export async function listLocalPDFMetadata(): Promise<StoredLocalPDFMetadata[]> {
  const db = await openDatabase();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(PDF_META_STORE, "readonly");
      const request = tx.objectStore(PDF_META_STORE).getAll();
      request.onsuccess = () => resolve((request.result ?? []) as StoredLocalPDFMetadata[]);
      request.onerror = () => reject(request.error);
    });
  } finally {
    db.close();
  }
}

/** Read one document record. IndexedDB returns a Blob handle; bytes remain lazy. */
export async function loadLocalPDF(id: string): Promise<StoredLocalPDF | undefined> {
  const db = await openDatabase();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(PDF_STORE, "readonly");
      const request = tx.objectStore(PDF_STORE).get(id);
      request.onsuccess = () => resolve(request.result as StoredLocalPDF | undefined);
      request.onerror = () => reject(request.error);
    });
  } finally {
    db.close();
  }
}

/** Full enumeration is reserved for explicit backup/export operations. */
export async function loadLocalPDFs(): Promise<StoredLocalPDF[]> {
  const db = await openDatabase();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(PDF_STORE, "readonly");
      const request = tx.objectStore(PDF_STORE).getAll();
      request.onsuccess = () => resolve((request.result ?? []) as StoredLocalPDF[]);
      request.onerror = () => reject(request.error);
    });
  } finally {
    db.close();
  }
}

export async function saveLocalPDF(pdf: StoredLocalPDF): Promise<void> {
  const db = await openDatabase();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction([PDF_STORE, PDF_META_STORE], "readwrite");
      tx.objectStore(PDF_STORE).put(pdf);
      tx.objectStore(PDF_META_STORE).put(toPDFMetadata(pdf));
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("PDF save failed"));
      tx.onabort = () => reject(tx.error ?? new Error("PDF save aborted"));
    });
  } finally {
    db.close();
  }
}

/**
 * Rename a PDF's library display name without replacing or reading its Blob bytes.
 * Both the full record (used by backups) and the metadata index are updated atomically.
 */
export async function renameLocalPDF(id: string, name: string): Promise<void> {
  const db = await openDatabase();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction([PDF_STORE, PDF_META_STORE], "readwrite");
      const documents = tx.objectStore(PDF_STORE);
      const request = documents.get(id);
      let missing = false;
      request.onsuccess = () => {
        const pdf = request.result as StoredLocalPDF | undefined;
        if (!pdf) {
          missing = true;
          tx.abort();
          return;
        }
        const renamed = { ...pdf, name };
        documents.put(renamed);
        tx.objectStore(PDF_META_STORE).put(toPDFMetadata(renamed));
      };
      request.onerror = () => reject(request.error ?? new Error("Could not read the PDF metadata."));
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("PDF rename failed."));
      tx.onabort = () => reject(missing
        ? new Error("This PDF is no longer present in the local library.")
        : tx.error ?? new Error("PDF rename was cancelled."));
    });
  } finally {
    db.close();
  }
}

export async function deleteLocalPDF(id: string): Promise<void> {
  const db = await openDatabase();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction([PDF_STORE, PDF_META_STORE], "readwrite");
      tx.objectStore(PDF_STORE).delete(id);
      tx.objectStore(PDF_META_STORE).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("PDF deletion failed"));
      tx.onabort = () => reject(tx.error ?? new Error("PDF deletion failed"));
    });
  } finally {
    db.close();
  }
}
