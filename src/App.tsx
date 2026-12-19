import React, { useEffect, useMemo, useState } from "react";
import { FileText, FolderOpen, MapPin, Plus, Search, Upload, X, Pencil, Trash2, Save, ArrowLeft } from "lucide-react";
import pdfManifest from "./pdf-manifest.json";
import { PDFReader } from "./components/PDFReader";
import { RichTextEditor } from "./components/RichTextEditor";
import { rasterizePdfForLibrary } from "./utils/pdfRasterizer";
import { loadLocalPDFs, loadWorkspace, saveLocalPDF } from "./utils/workspaceStorage";
import { nextPinNumber, normalizeSearchText, searchPinNotes, type StudyPin } from "./utils/pinNotes";
import { migratePDFMarks, searchPDFMarks, type PDFMark } from "./utils/pdfMarks";
import { chooseNativeLibraryFolder, getNativeLibraryRoot, isNativeDesktop, listNativeDocuments, loadNativeStudyData, readNativeDocumentPdf, saveNativeDocument, saveNativeStudyData, setNativeLibraryRoot } from "./utils/nativeLibrary";

interface PDFEntry {
  id: string;
  path: string;
  name: string;
}
interface LegacyNote {
  id: string;
  title?: string;
  content?: string;
}
interface LegacyWorkspace {
  books: unknown[];
  notes: LegacyNote[];
}
interface LegacyPin {
  id?: string;
  type?: string;
  page?: number;
  x?: number;
  y?: number;
  color?: string;
  number?: number;
  noteId?: string;
  noteTitle?: string;
  noteContent?: string;
  createdAt?: number;
  updatedAt?: number;
}
interface PinDialog {
  fileId: string;
  pinId: string;
  mode: "view" | "edit";
  isNew: boolean;
}

const initialFiles: PDFEntry[] = (pdfManifest as { path: string; name: string }[]).map(file => ({
  id: file.path,
  path: file.path,
  name: file.name
}));
const legacyAnnotationKey = (path: string) => "pdf-study-lab:annotations:" + path;
const pinStorageKey = (path: string) => "study-lab:pins:v1:" + path;
const pinCounterKey = (path: string) => "study-lab:pin-counter:v1:" + path;
const markStorageKey = (path: string) => "study-lab:pdf-marks:v1:" + path;
const uid = () => crypto.randomUUID();

function legacyHtmlToText(value: string): string {
  if (!value || typeof DOMParser === "undefined") return value.replace(/<[^>]*>/g, " ").replace(/\\s+/g, " ").trim();
  const document = new DOMParser().parseFromString(value, "text/html");
  return (document.body.innerText || document.body.textContent || "").replace(/\\u00a0/g, " ").replace(/\\n{3,}/g, "\\n\\n").trim();
}

function readPDFMarks(path: string): PDFMark[] {
  try {
    const current = localStorage.getItem(markStorageKey(path));
    if (current) return migratePDFMarks(JSON.parse(current));
    const legacy = localStorage.getItem(legacyAnnotationKey(path));
    const migrated = migratePDFMarks(legacy ? JSON.parse(legacy) : []);
    if (migrated.length) localStorage.setItem(markStorageKey(path), JSON.stringify(migrated));
    return migrated;
  } catch (error) {
    console.warn("Could not restore PDF annotations for " + path, error);
    return [];
  }
}

function readPins(path: string, legacyNotes: ReadonlyMap<string, LegacyNote>): StudyPin[] {
  const newStorage = localStorage.getItem(pinStorageKey(path));
  try {
    if (newStorage) {
      const parsed = JSON.parse(newStorage) as StudyPin[];
      return Array.isArray(parsed) ? parsed.filter(pin => pin && pin.type === "pin") : [];
    }

    const oldValue = localStorage.getItem(legacyAnnotationKey(path));
    const oldAnnotations = oldValue ? JSON.parse(oldValue) as LegacyPin[] : [];
    const migrated = (Array.isArray(oldAnnotations) ? oldAnnotations : [])
      .filter(item => item && item.type === "pin")
      .map((item, index): StudyPin => {
        const legacyNote = item.noteId ? legacyNotes.get(item.noteId) : undefined;
        const number = Number.isFinite(item.number) && Number(item.number) > 0 ? Number(item.number) : index + 1;
        return {
          id: item.id || uid(),
          type: "pin",
          page: Math.max(1, Number(item.page) || 1),
          x: Math.max(0, Math.min(1, Number(item.x) || 0)),
          y: Math.max(0, Math.min(1, Number(item.y) || 0)),
          color: item.color || "#7aa2f7",
          number,
          noteTitle: item.noteTitle || legacyNote?.title || "Pin " + number,
          noteContent: item.noteContent || legacyHtmlToText(legacyNote?.content || ""),
          createdAt: item.createdAt || Date.now(),
          updatedAt: item.updatedAt || Date.now()
        };
      });
    if (migrated.length || oldValue) localStorage.setItem(pinStorageKey(path), JSON.stringify(migrated));
    return migrated;
  } catch (error) {
    console.warn("Could not read saved pin notes for " + path, error);
    return [];
  }
}

async function hydrateNativeLibrary(): Promise<{
  files: PDFEntry[];
  urls: Record<string, string>;
  pins: Record<string, StudyPin[]>;
  marks: Record<string, PDFMark[]>;
}> {
  let documents = await listNativeDocuments();
  for (const sample of initialFiles) {
    if (documents.some(document => document.name.toLocaleLowerCase() === sample.name.toLocaleLowerCase())) continue;
    const encodedPath = sample.path.split("/").map(encodeURIComponent).join("/");
    const response = await fetch("/pdfs/" + encodedPath);
    if (!response.ok) throw new Error("Could not load the bundled sample PDF (HTTP " + response.status + ").");
    const original = await response.blob();
    const source = new File([original], sample.name, { type: "application/pdf" });
    const reading = await rasterizePdfForLibrary(source);
    await saveNativeDocument(sample.name, original, reading);
  }
  documents = await listNativeDocuments();
  const files: PDFEntry[] = [];
  const urls: Record<string, string> = {};
  const pins: Record<string, StudyPin[]> = {};
  const marks: Record<string, PDFMark[]> = {};
  for (const document of documents) {
    const id = "native:" + document.id;
    const reading = await readNativeDocumentPdf(document.id, "reading");
    files.push({ id, path: id, name: document.name });
    urls[id] = URL.createObjectURL(reading);
    const study = await loadNativeStudyData(document.id);
    const restoredPins = Array.isArray(study.pins) ? study.pins.filter((pin): pin is StudyPin => Boolean(pin && typeof pin === "object" && (pin as StudyPin).type === "pin")) : [];
    const restoredMarks = migratePDFMarks(study.marks);
    pins[id] = restoredPins;
    marks[id] = restoredMarks;
    const next = Math.max(Number(study.nextPinNumber) || 1, nextPinNumber(restoredPins));
    localStorage.setItem(pinCounterKey(id), String(next));
  }
  return { files, urls, pins, marks };
}

function App() {
  const [files, setFiles] = useState<PDFEntry[]>(initialFiles);
  const [pinsByFile, setPinsByFile] = useState<Record<string, StudyPin[]>>({});
  const [marksByFile, setMarksByFile] = useState<Record<string, PDFMark[]>>({});
  const [localUrls, setLocalUrls] = useState<Record<string, string>>({});
  const [ready, setReady] = useState(false);
  const [libraryRoot, setLibraryRoot] = useState<string | null>(null);
  const [librarySetupError, setLibrarySetupError] = useState("");
  const [choosingLibrary, setChoosingLibrary] = useState(false);
  const [selectedSource, setSelectedSource] = useState("");
  const [mode, setMode] = useState<"library" | "study">("library");
  const [pageNumber, setPageNumber] = useState(1);
  const [documentQuery, setDocumentQuery] = useState("");
  const [noteQuery, setNoteQuery] = useState("");
  const [isAddingPin, setIsAddingPin] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadStatus, setUploadStatus] = useState("");
  const [preparingSource, setPreparingSource] = useState(false);
  const [sourceError, setSourceError] = useState("");
  const [dialog, setDialog] = useState<PinDialog | null>(null);
  const [draftTitle, setDraftTitle] = useState("");
  const [draftContent, setDraftContent] = useState("");

  useEffect(() => {
    let cancelled = false;
    const initialize = async () => {
      if (isNativeDesktop()) {
        try {
          const root = await getNativeLibraryRoot();
          if (cancelled) return;
          if (!root) { setReady(true); return; }
          setChoosingLibrary(true);
          const restored = await hydrateNativeLibrary();
          if (cancelled) { Object.values(restored.urls).forEach(URL.revokeObjectURL); return; }
          setLibraryRoot(root);
          setFiles(restored.files);
          setLocalUrls(restored.urls);
          setPinsByFile(restored.pins);
          setMarksByFile(restored.marks);
          setReady(true);
          setChoosingLibrary(false);
        } catch (error) {
          if (!cancelled) { setChoosingLibrary(false); setLibraryRoot(null); setLibrarySetupError(error instanceof Error ? error.message : "Could not open the Study Lab library."); setReady(true); }
        }
        return;
      }
      const [storedPDFs, legacyWorkspace] = await Promise.all([
        loadLocalPDFs().catch(error => {
          console.warn("Could not restore locally uploaded PDFs.", error);
          return [];
        }),
        loadWorkspace<LegacyWorkspace>().catch(error => {
          console.warn("Could not read the previous notes workspace for pin migration.", error);
          return { books: [], notes: [] };
        })
      ]);
      if (cancelled) return;

      const legacyNotes = new Map((legacyWorkspace.notes ?? []).map(note => [note.id, note]));
      const restoredFiles: PDFEntry[] = [];
      const restoredUrls: Record<string, string> = {};

      for (const item of storedPDFs) {
        const url = URL.createObjectURL(item.blob);
        if (item.id.startsWith("bundled:")) {
          const bundledId = item.id.slice("bundled:".length);
          restoredUrls[bundledId] = url;
        } else {
          const id = "local:" + item.id;
          restoredFiles.push({ id, path: id, name: item.name });
          restoredUrls[id] = url;
        }
      }

      const allFiles = [...initialFiles, ...restoredFiles];
      const restoredPins: Record<string, StudyPin[]> = {};
      const restoredMarks: Record<string, PDFMark[]> = {};
      for (const file of allFiles) {
        restoredMarks[file.id] = readPDFMarks(file.path);
        const pins = readPins(file.path, legacyNotes);
        restoredPins[file.id] = pins;
        const storedNext = Number(localStorage.getItem(pinCounterKey(file.path))) || 0;
        if (storedNext < nextPinNumber(pins)) localStorage.setItem(pinCounterKey(file.path), String(nextPinNumber(pins)));
      }

      setFiles(allFiles);
      setLocalUrls(restoredUrls);
      setPinsByFile(restoredPins);
      setMarksByFile(restoredMarks);
      setReady(true);
    };

    void initialize();
    return () => { cancelled = true; };
  }, []);

  const createOrOpenLibrary = async () => {
    setChoosingLibrary(true);
    setLibrarySetupError("");
    try {
      const selected = await chooseNativeLibraryFolder();
      if (!selected) return;
      const root = await setNativeLibraryRoot(selected);
      const restored = await hydrateNativeLibrary();
      setLibraryRoot(root);
      setFiles(restored.files);
      setLocalUrls(restored.urls);
      setPinsByFile(restored.pins);
      setMarksByFile(restored.marks);
      setReady(true);
    } catch (error) {
      setLibraryRoot(null);
      setLibrarySetupError(error instanceof Error ? error.message : "Could not create the Study Lab library.");
    } finally { setChoosingLibrary(false); }
  };

  const persistNativeStudy = (fileId: string, pins: StudyPin[], marks: PDFMark[]) => {
    if (!fileId.startsWith("native:")) return;
    const documentId = fileId.slice("native:".length);
    const nextPin = Number(localStorage.getItem(pinCounterKey(fileId))) || nextPinNumber(pins);
    void saveNativeStudyData(documentId, pins, marks, nextPin).catch(error => {
      console.error("Could not save the Study Lab document metadata.", error);
      setUploadStatus("A study-data save failed. Keep the application open and check the library folder is writable.");
    });
  };

  const selectedFile = files.find(file => file.id === selectedSource);
  const selectedPins = selectedSource ? pinsByFile[selectedSource] ?? [] : [];
  const selectedMarks = selectedSource ? marksByFile[selectedSource] ?? [] : [];
  const activePin = dialog
    ? (pinsByFile[dialog.fileId] ?? []).find(pin => pin.id === dialog.pinId) ?? null
    : null;

  const filteredFiles = useMemo(() => {
    const query = normalizeSearchText(documentQuery);
    return files.filter(file => !query || normalizeSearchText(file.name).includes(query));
  }, [files, documentQuery]);

  const pinResults = useMemo(
    () => searchPinNotes(files, pinsByFile, noteQuery),
    [files, pinsByFile, noteQuery]
  );
  const markResults = useMemo(
    () => searchPDFMarks(files, marksByFile, noteQuery),
    [files, marksByFile, noteQuery]
  );

  const saveMarks = (fileId: string, nextMarks: PDFMark[]) => {
    const file = files.find(item => item.id === fileId);
    if (!file) return;
    if (!isNativeDesktop()) localStorage.setItem(markStorageKey(file.path), JSON.stringify(nextMarks));
    setMarksByFile(current => ({ ...current, [fileId]: nextMarks }));
    persistNativeStudy(fileId, pinsByFile[fileId] ?? [], nextMarks);
  };

  const addMark = (fileId: string, mark: Omit<PDFMark, "id" | "createdAt" | "updatedAt">): string => {
    const current = marksByFile[fileId] ?? [];
    const now = Date.now();
    const id = uid();
    saveMarks(fileId, [...current, { ...mark, id, createdAt: now, updatedAt: now } as PDFMark]);
    return id;
  };

  const updateMark = (fileId: string, markId: string, patch: Partial<PDFMark>) => {
    const current = marksByFile[fileId] ?? [];
    saveMarks(fileId, current.map(mark => mark.id === markId ? { ...mark, ...patch, updatedAt: Date.now() } : mark));
  };

  const deleteMark = (fileId: string, markId: string) => {
    const current = marksByFile[fileId] ?? [];
    saveMarks(fileId, current.filter(mark => mark.id !== markId));
  };

  const deleteAllMarks = (fileId: string) => saveMarks(fileId, []);

  const savePins = (fileId: string, nextPins: StudyPin[]) => {
    const file = files.find(item => item.id === fileId);
    if (!file) return;
    if (!isNativeDesktop()) localStorage.setItem(pinStorageKey(file.path), JSON.stringify(nextPins));
    setPinsByFile(current => ({ ...current, [fileId]: nextPins }));
    persistNativeStudy(fileId, nextPins, marksByFile[fileId] ?? []);
  };

  useEffect(() => {
    if (mode !== "study" || !selectedFile || localUrls[selectedFile.id]) {
      if (!selectedFile || localUrls[selectedFile.id]) setPreparingSource(false);
      return;
    }
    if (selectedFile.id.startsWith("local:")) {
      setSourceError("This locally uploaded PDF is missing from browser storage.");
      setPreparingSource(false);
      return;
    }

    let cancelled = false;
    const normalizeBundledPDF = async () => {
      setPreparingSource(true);
      setSourceError("");
      setUploadStatus("Preparing " + selectedFile.name + " for reading…");
      try {
        const encodedPath = selectedFile.path.split("/").map(encodeURIComponent).join("/");
        const response = await fetch("/pdfs/" + encodedPath);
        if (!response.ok) throw new Error("Could not load this PDF (HTTP " + response.status + ").");
        const originalBlob = await response.blob();
        const sourceFile = new File([originalBlob], selectedFile.name, { type: "application/pdf" });
        const rasterized = await rasterizePdfForLibrary(sourceFile);
        await saveLocalPDF({
          id: "bundled:" + selectedFile.path,
          name: selectedFile.name,
          blob: rasterized,
          originalBlob,
          addedAt: Date.now()
        });
        const url = URL.createObjectURL(rasterized);
        if (cancelled) {
          URL.revokeObjectURL(url);
          return;
        }
        setLocalUrls(current => ({ ...current, [selectedFile.id]: url }));
        setUploadStatus(selectedFile.name + " is now using its rasterized reading copy.");
      } catch (error) {
        if (!cancelled) setSourceError(error instanceof Error ? error.message : "Could not prepare this PDF.");
      } finally {
        if (!cancelled) setPreparingSource(false);
      }
    };

    void normalizeBundledPDF();
    return () => { cancelled = true; };
  }, [mode, selectedSource, selectedFile?.path, localUrls[selectedSource]]);

  const openDocument = (file: PDFEntry, targetPage = 1) => {
    setSelectedSource(file.id);
    setPageNumber(targetPage);
    setIsAddingPin(false);
    setDialog(null);
    setSourceError("");
    setUploadStatus("");
    setMode("study");
  };

  const openPinView = (fileId: string, pin: StudyPin) => {
    setDraftTitle(pin.noteTitle || "Pin " + pin.number);
    setDraftContent(pin.noteContent || "");
    setDialog({ fileId, pinId: pin.id, mode: "view", isNew: false });
  };

  const openPinEditor = (fileId: string, pin: StudyPin, isNew = false) => {
    setDraftTitle(pin.noteTitle || "Pin " + pin.number);
    setDraftContent(pin.noteContent || "");
    setDialog({ fileId, pinId: pin.id, mode: "edit", isNew });
  };

  const placePin = (page: number, x: number, y: number) => {
    if (!selectedFile) return;
    const currentPins = pinsByFile[selectedFile.id] ?? [];
    const counterKey = pinCounterKey(selectedFile.path);
    const number = Math.max(nextPinNumber(currentPins), Number(localStorage.getItem(counterKey)) || 1);
    localStorage.setItem(counterKey, String(number + 1));
    const now = Date.now();
    const pin: StudyPin = {
      id: uid(),
      type: "pin",
      page,
      x,
      y,
      color: "#7aa2f7",
      number,
      noteTitle: "Pin " + number,
      noteContent: "",
      createdAt: now,
      updatedAt: now
    };
    savePins(selectedFile.id, [...currentPins, pin]);
    setIsAddingPin(false);
    openPinEditor(selectedFile.id, pin, true);
  };

  const savePinNote = () => {
    if (!dialog || !activePin) return;
    const currentPins = pinsByFile[dialog.fileId] ?? [];
    const updated = {
      ...activePin,
      noteTitle: draftTitle.trim() || "Pin " + activePin.number,
      noteContent: draftContent,
      updatedAt: Date.now()
    };
    savePins(dialog.fileId, currentPins.map(pin => pin.id === updated.id ? updated : pin));
    setDialog(null);
  };

  const cancelPinEditor = () => {
    if (dialog?.isNew) {
      const currentPins = pinsByFile[dialog.fileId] ?? [];
      savePins(dialog.fileId, currentPins.filter(pin => pin.id !== dialog.pinId));
    }
    setDialog(null);
  };

  const deletePin = () => {
    if (!dialog) return;
    const currentPins = pinsByFile[dialog.fileId] ?? [];
    savePins(dialog.fileId, currentPins.filter(pin => pin.id !== dialog.pinId));
    setDialog(null);
  };

  const uploadPDFs = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const picked = Array.from(event.target.files ?? []).filter(file =>
      file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf")
    );
    event.currentTarget.value = "";
    if (!picked.length) return;

    setUploading(true);
    setUploadStatus("");
    const additions: PDFEntry[] = [];
    const urls: Record<string, string> = {};
    const emptyPins: Record<string, StudyPin[]> = {};
    const emptyMarks: Record<string, PDFMark[]> = {};
    try {
      for (let index = 0; index < picked.length; index++) {
        const file = picked[index]!;
        setUploadStatus("Rasterizing " + file.name + " · document " + (index + 1) + " of " + picked.length);
        const rasterized = await rasterizePdfForLibrary(file, (page, total) => {
          setUploadStatus("Rasterizing " + file.name + " · page " + page + " of " + total);
        });
        let entryId: string;
        if (isNativeDesktop()) {
          const saved = await saveNativeDocument(file.name, file, rasterized);
          entryId = "native:" + saved.id;
        } else {
          const id = uid();
          entryId = "local:" + id;
          await saveLocalPDF({ id, name: file.name, blob: rasterized, originalBlob: file, addedAt: Date.now() });
        }
        additions.push({ id: entryId, path: entryId, name: file.name });
        urls[entryId] = URL.createObjectURL(rasterized);
        emptyPins[entryId] = [];
        emptyMarks[entryId] = [];
      }

      setFiles(current => [...current, ...additions]);
      setLocalUrls(current => ({ ...current, ...urls }));
      setPinsByFile(current => ({ ...current, ...emptyPins }));
      setMarksByFile(current => ({ ...current, ...emptyMarks }));
      setUploadStatus("Imported " + additions.length + " PDF" + (additions.length === 1 ? "" : "s") + ". All pages were rasterized.");
      setDocumentQuery("");
    } catch (error) {
      if (additions.length) {
        setFiles(current => [...current, ...additions]);
        setLocalUrls(current => ({ ...current, ...urls }));
        setPinsByFile(current => ({ ...current, ...emptyPins }));
        setMarksByFile(current => ({ ...current, ...emptyMarks }));
      }
      const message = error instanceof Error ? error.message : "PDF import failed. Check the file and available browser storage.";
      setUploadStatus(additions.length
        ? "Imported " + additions.length + " PDF" + (additions.length === 1 ? "" : "s") + ". Another file could not be imported: " + message
        : message);
    } finally {
      setUploading(false);
    }
  };

  const openMarkSearchResult = (fileId: string, mark: PDFMark) => {
    const file = files.find(item => item.id === fileId);
    if (!file) return;
    openDocument(file, mark.page);
  };

  const openSearchResult = (fileId: string, pin: StudyPin) => {
    const file = files.find(item => item.id === fileId);
    if (!file) return;
    openDocument(file, pin.page);
    openPinView(fileId, pin);
  };

  const closeDialog = () => setDialog(null);

  return (
    <main className="app-shell">
      {mode === "library" && (
        isNativeDesktop() && !libraryRoot ? (
          <section className="library-page library-setup-page">
            <header className="library-header">
              <div className="brand-mark"><FileText size={19}/></div>
              <div className="brand-copy"><h1>Study Lab</h1><p>Your study materials stay in a folder you control.</p></div>
            </header>
            <section className="library-setup-card">
              <FolderOpen size={38}/>
              <h2>Choose your Study Lab library folder</h2>
              <p>Imported PDFs, reading copies, numbered pin notes and PDF annotations will be stored inside this folder. You can back it up or move it like any other folder.</p>
              <button type="button" className="primary-button" onClick={() => void createOrOpenLibrary()} disabled={choosingLibrary}>
                <FolderOpen size={16}/>{choosingLibrary ? "Preparing library…" : "Choose library folder"}
              </button>
              {librarySetupError && <p className="library-setup-error" role="alert">{librarySetupError}</p>}
            </section>
          </section>
        ) : (
        <section className="library-page">
          <header className="library-header">
            <div className="brand-mark"><FileText size={19}/></div>
            <div className="brand-copy">
              <h1>Study Lab</h1>
              <p>Read PDFs. Place numbered pins. Keep the note with its source.</p>
            </div>
            <label className="upload-button">
              <Upload size={16}/><span>{uploading ? "Importing…" : "Upload PDFs"}</span>
              <input type="file" accept="application/pdf,.pdf" multiple hidden disabled={!ready || uploading} onChange={event => void uploadPDFs(event)}/>
            </label>
          </header>

          {uploadStatus && <div className="status-message" role="status">{uploadStatus}</div>}

          <section className="library-section">
            <div className="section-heading">
              <div><h2>Your PDFs</h2><p>{files.length} {files.length === 1 ? "document" : "documents"}</p></div>
            </div>
            <div className="search-field document-search">
              <Search size={17}/>
              <input value={documentQuery} onChange={event => setDocumentQuery(event.target.value)} placeholder="Find a PDF by filename…"/>
            </div>

            {!ready ? <div className="empty-state">Loading your local library…</div> :
              filteredFiles.length ? (
                <div className="document-grid">
                  {filteredFiles.map(file => (
                    <button key={file.id} type="button" className="document-card" onClick={() => openDocument(file)}>
                      <span className="document-icon"><FileText size={20}/></span>
                      <strong>{file.name}</strong>
                      <span>{(pinsByFile[file.id] ?? []).length} pins · {(marksByFile[file.id] ?? []).length} annotations</span>
                    </button>
                  ))}
                </div>
              ) : <div className="empty-state">{files.length ? "No PDFs match that filename." : "Your library is empty. Upload a PDF to begin."}</div>
            }
          </section>

          <section className="library-section pin-search-section">
            <div className="section-heading">
              <div><h2>Search notes &amp; annotations</h2><p>Searches pin notes and annotation text/labels. Words printed on PDF pages are not indexed.</p></div>
            </div>
            <div className="search-field">
              <Search size={17}/>
              <input value={noteQuery} onChange={event => setNoteQuery(event.target.value)} placeholder="Search Arabic or English notes and annotations…"/>
              {noteQuery && <button type="button" onClick={() => setNoteQuery("")} aria-label="Clear search"><X size={15}/></button>}
            </div>
            {noteQuery.trim() && (
              <div className="pin-search-results">
                {pinResults.map(result => (
                  <button key={result.fileId + ":" + result.pin.id} type="button" className="pin-result" onClick={() => openSearchResult(result.fileId, result.pin)}>
                    <span className="pin-result-number">{result.pin.number}</span>
                    <span className="pin-result-copy">
                      <strong>{result.pin.noteTitle || "Pin " + result.pin.number}</strong>
                      <small>{result.fileName} · page {result.pin.page}</small>
                      {result.pin.noteContent && <span>{legacyHtmlToText(result.pin.noteContent).slice(0, 180)}</span>}
                    </span>
                  </button>
                ))}
                {markResults.map(result => (
                  <button key={result.fileId + ":mark:" + result.mark.id} type="button" className="pin-result" onClick={() => openMarkSearchResult(result.fileId, result.mark)}>
                    <span className="pin-result-number">✎</span>
                    <span className="pin-result-copy">
                      <strong>{result.mark.text || (result.mark.symbol ? result.mark.symbol + " annotation" : result.mark.type + " annotation")}</strong>
                      <small>{result.fileName} · page {result.mark.page} · PDF annotation</small>
                    </span>
                  </button>
                ))}
                {!pinResults.length && !markResults.length && <div className="empty-state compact">No notes or annotations match this search.</div>}
              </div>
            )}
          </section>

          <footer className="library-footer">
            {isNativeDesktop() ? "Library folder: " + (libraryRoot ?? "") + " · PDFs and study data are stored locally." : "PDF pages are stored as rasterized images. Search covers pin notes and annotations, never the words printed on a PDF page."}
          </footer>
        </section>
        )
      )}

      {mode === "study" && selectedFile && (
        preparingSource ? (
          <div className="reader-preparing"><div className="spinner"/><strong>Preparing document</strong><span>Converting pages into a consistent image-only PDF…</span></div>
        ) : sourceError ? (
          <div className="reader-preparing reader-preparing-error"><strong>Could not open this PDF</strong><span>{sourceError}</span><button type="button" onClick={() => setMode("library")}>Back to library</button></div>
        ) : localUrls[selectedFile.id] ? (
          <PDFReader
            title={selectedFile.name}
            pdfUrl={localUrls[selectedFile.id]!}
            pageNumber={pageNumber}
            onPageChange={setPageNumber}
            pins={selectedPins}
            isAddingPin={isAddingPin}
            onToggleAddPin={() => setIsAddingPin(value => !value)}
            onPlacePin={placePin}
            onOpenPin={pin => openPinView(selectedFile.id, pin)}
            marks={selectedMarks}
            onAddMark={mark => addMark(selectedFile.id, mark)}
            onUpdateMark={(id, patch) => updateMark(selectedFile.id, id, patch)}
            onDeleteMark={id => deleteMark(selectedFile.id, id)}
            onDeleteAllMarks={() => deleteAllMarks(selectedFile.id)}
            onBack={() => { setIsAddingPin(false); setDialog(null); setMode("library"); }}
          />
        ) : (
          <div className="reader-preparing"><div className="spinner"/><strong>Loading document</strong><span>Getting the rasterized reading copy…</span></div>
        )
      )}

      {mode === "study" && !selectedFile && (
        <div className="reader-preparing"><strong>No PDF selected</strong><button type="button" onClick={() => setMode("library")}>Back to library</button></div>
      )}

      {dialog && activePin && (
        <div className="modal-backdrop" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) closeDialog(); }}>
          <section className="pin-note-dialog" role="dialog" aria-modal="true" aria-labelledby="pin-note-heading">
            <header className="pin-note-header">
              <div className="pin-note-badge"><MapPin size={15}/>{activePin.number}</div>
              <div className="pin-note-heading-copy">
                <span>PDF NOTE · PAGE {activePin.page}</span>
                <h2 id="pin-note-heading">{dialog.mode === "view" ? (activePin.noteTitle || "Pin " + activePin.number) : "Edit pin note"}</h2>
              </div>
              <button type="button" className="icon-button" onClick={dialog.mode === "edit" ? cancelPinEditor : closeDialog} title="Close"><X size={18}/></button>
            </header>

            {dialog.mode === "view" ? (
              <>
                {activePin.noteContent.trim()
                  ? <RichTextEditor value={activePin.noteContent} editable={false} className="pin-rich-note"/>
                  : <div className="pin-note-readonly note-empty">This pin has no note yet.</div>}
                <footer className="pin-note-actions">
                  <span/>
                  <button type="button" className="primary-button" onClick={() => openPinEditor(dialog.fileId, activePin)}><Pencil size={14}/> Edit note</button>
                </footer>
              </>
            ) : (
              <>
                <label className="note-field-label">TITLE</label>
                <input className="pin-title-input" value={draftTitle} onChange={event => setDraftTitle(event.target.value)} placeholder={"Pin " + activePin.number}/>
                <label className="note-field-label">NOTE</label>
                <RichTextEditor value={draftContent} editable={true} onChange={setDraftContent}
                  placeholder="Write the explanation or reminder for this page…" className="pin-rich-note pin-rich-note-edit"/>
                <footer className="pin-note-actions">
                  <button type="button" className="danger-text-button" onClick={dialog.isNew ? cancelPinEditor : deletePin}><Trash2 size={14}/> {dialog.isNew ? "Discard pin" : "Delete pin"}</button>
                  <span/>
                  <button type="button" className="quiet-button" onClick={cancelPinEditor}>Cancel</button>
                  <button type="button" className="primary-button" onClick={savePinNote}><Save size={14}/> Save note</button>
                </footer>
              </>
            )}
          </section>
        </div>
      )}
    </main>
  );
}

export default App;
