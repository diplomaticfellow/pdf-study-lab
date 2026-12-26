import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { createPortal } from "react-dom";
import { listen } from "@tauri-apps/api/event";
import JSZip from "jszip";
import { ChevronDown, Cloud, FileText, FolderOpen, MapPin, Plus, Search, Upload, X, Pencil, Trash2, Save, Download, ArrowLeft, ArrowRight, Network, Tags, Link2, BookOpen, Type, MoreVertical, Settings, Star } from "lucide-react";
import { PDFReader } from "./components/PDFReader";
import { RichTextEditor } from "./components/RichTextEditor";
import { decoratePlainHashtags, escapeRichText, renameHashtagInPlainText, renameHashtagInRichHtml, richHtmlToPlainText, updateNoteReferenceLabelInRichHtml, updatePDFReferenceLabelInRichHtml } from "./components/knowledgeMarks";
import { KnowledgeGraph, type GraphColours } from "./components/KnowledgeGraph";
import { rasterizePdfForLibrary } from "./utils/pdfRasterizer";
import { deleteLocalPDF, listLocalPDFMetadata, loadLocalPDF, loadLocalPDFs, loadWorkspace, renameLocalPDF, saveLocalPDF } from "./utils/workspaceStorage";
import { nextPinNumber, normalizeSearchText, type StudyPin } from "./utils/pinNotes";
import { migratePDFMarks, type PDFMark, type PDFMarkSymbol } from "./utils/pdfMarks";
import { buildKnowledgeGraph, buildKnowledgeIndex, createPDFReferenceOptions, createPinReferenceOptions, extractPDFReferenceTargets, extractPinReferenceIds, findNoteBacklinks, findPDFBacklinks, isKnowledgeFolderNode, normalizeTag, type KnowledgeBacklink, type KnowledgeNode, type TagOccurrence } from "./utils/knowledge";
import { createNoteReferenceOptions, markdownFilename, richHtmlToMarkdown, type StudyNote } from "./utils/standaloneNotes";
import { EMPTY_FOLDER_COLLECTION, flattenFolderOptions, getFolderPath, mergeFolderCollections, sanitizeFolderCollection, type FolderCollection, type StudyFolder } from "./utils/folders";
import { chooseNativeLibraryFolder, copyNativeLibraryToFolder, deleteNativeDocument, getNativeLibraryRoot, getNativeStorageSettings, setNativeDriveReadableScope, setNativeDriveSyncPaused, prepareNativeDriveLibrary, flushNativeLibraryWrites, type NativeStorageSettings, type NativeDriveSyncSummary, type NativeDriveSyncStatus, type NativeDriveSyncProgress, connectNativeGoogleDrive, disconnectNativeGoogleDrive, syncNativeGoogleDrive, resolveNativeDriveConflicts, getNativeDriveSyncStatus, openNativeDriveConflictsFolder, openNativeDriveLibraryFolder, getNativePdfRangeSource, isNativeDesktop, listNativeDocuments, loadNativeStudyData, readNativeDocumentPdf, replaceNativeReadingCopy, saveNativeDocument, saveNativeStudyData, setNativeLibraryRoot, writeNativeStudyBackup, exportNativeOriginalPdf, loadNativeNotes, saveNativeNotes, writeNativeMarkdownExport, loadNativeFolderCollection, saveNativeFolderCollection, renameNativeDocument, isNativeReadingCopyCurrent } from "./utils/nativeLibrary";
import { createBlobPDFRangeSource, type PDFRangeSource } from "./utils/pdfRangeSource";
import { LOCAL_LIBRARY_CHANGED_EVENT } from "./utils/libraryChangeEvents";
import { isEditableKeyboardTarget } from "./utils/keyboardTargets.ts";
import { searchLibrary, type GlobalSearchFolder, type GlobalSearchResult } from "./utils/globalSearch.ts";
import { sortLibraryPDFs, sortLibraryNotes, type PDFSortMode, type NoteSortMode } from "./utils/libraryOrdering.ts";
import { getTextDirection, loadPreferredLanguage, savePreferredLanguage, translate, type AppLanguage, type TranslationKey } from "./utils/preferences";
import { LanguageSwitcher } from "./components/LanguageSwitcher";
import { AppDialog, type AppDialogConfig } from "./components/AppDialog";
import { useStartupConfig } from "./utils/startupConfig";
import { sanitizeWindowsDisplayPath } from "./utils/displayPath";
import { normalizePDFDisplayName } from "./utils/pdfName";
import { remapBackupReferenceIds } from "./utils/backupReferences";

interface PDFEntry {
  id: string;
  path: string;
  name: string;
  addedAt?: number;
}

type ActionMenuTarget =
  | { kind: "pdf"; id: string }
  | { kind: "pdf-folder"; id: string }
  | { kind: "note-folder"; id: string }
  | { kind: "note"; id: string };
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
interface FolderDialog {
  scope: "pdf" | "note";
  action: "create" | "rename" | "delete";
  folder: StudyFolder | null;
  parentId: string | null;
  name: string;
}
interface PDFRenameDialog {
  fileId: string;
  name: string;
}

const legacyAnnotationKey = (path: string) => "pdf-study-lab:annotations:" + path;
const pinStorageKey = (path: string) => "study-lab:pins:v1:" + path;
const pinCounterKey = (path: string) => "study-lab:pin-counter:v1:" + path;
const markStorageKey = (path: string) => "study-lab:pdf-marks:v1:" + path;
const uid = () => crypto.randomUUID();
const GRAPH_COLOUR_KEY = "study-lab:knowledge-graph-colours:v1";
const STANDALONE_NOTES_KEY = "study-lab:standalone-notes:v1";
const DEFAULT_GRAPH_COLOURS: GraphColours = { bookFolder: "#48E5F5", noteFolder: "#FF9F43", pdf: "#648CFF", pin: "#F4D35E", text: "#74D99F", note: "#F0719B", tag: "#B08CFF" };
const PDF_FOLDER_STORAGE_KEY = "shihab:pdf-folders:v1";
const NOTE_FOLDER_STORAGE_KEY = "shihab:note-folders:v1";
const FAVOURITES_STORAGE_PREFIX = "shihab:favourites:v1:";
const RECENT_STORAGE_PREFIX = "shihab:recent-pdfs:v1:";
const UNFILED_FOLDER_ID = "__unfiled__";

function readStoredIdList(key: string, maximum: number): string[] {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(key) || "[]");
    if (!Array.isArray(stored)) return [];
    return [...new Set(stored.filter((value): value is string => typeof value === "string" && value.length > 0))].slice(0, maximum);
  } catch { return []; }
}

function readLocalFolderCollection(key: string): FolderCollection {
  try {
    return sanitizeFolderCollection(JSON.parse(localStorage.getItem(key) || "null"));
  } catch (error) {
    console.warn("Could not restore folder organization.", error);
    return { ...EMPTY_FOLDER_COLLECTION, folders: [], assignments: {} };
  }
}

function legacyHtmlToText(value: string): string {
  if (!value || typeof DOMParser === "undefined") return value.replace(/<[^>]*>/g, " ").replace(/\\s+/g, " ").trim();
  const document = new DOMParser().parseFromString(value, "text/html");
  return (document.body.innerText || document.body.textContent || "").replace(/\\u00a0/g, " ").replace(/\\n{3,}/g, "\\n\\n").trim();
}

function sanitizeStandaloneNotes(value: unknown): StudyNote[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item): StudyNote[] => {
    if (!item || typeof item !== "object") return [];
    const note = item as Record<string, unknown>;
    if (typeof note.id !== "string" || !note.id.trim()) return [];
    const now = Date.now();
    return [{
      id: note.id,
      title: typeof note.title === "string" ? note.title : "",
      content: typeof note.content === "string" ? note.content : "<p></p>",
      createdAt: Number(note.createdAt) || now,
      updatedAt: Number(note.updatedAt) || now
    }];
  });
}

function readStandaloneNotes(): StudyNote[] {
  try {
    return sanitizeStandaloneNotes(JSON.parse(localStorage.getItem(STANDALONE_NOTES_KEY) || "[]"));
  } catch (error) {
    console.warn("Could not restore standalone notes.", error);
    return [];
  }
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
  pins: Record<string, StudyPin[]>;
  marks: Record<string, PDFMark[]>;
  errors: string[];
}> {
  const documents = await listNativeDocuments();
  const files: PDFEntry[] = [];
  const pins: Record<string, StudyPin[]> = {};
  const marks: Record<string, PDFMark[]> = {};
  const errors: string[] = [];
  // A damaged study.json must not make every other book disappear. Keep that
  // document visible, leave its file untouched, and report that its annotations
  // could not be loaded.
  let nextDocumentIndex = 0;
  const workerCount = Math.min(8, documents.length);
  await Promise.all(Array.from({ length: workerCount }, async () => {
    while (true) {
      const index = nextDocumentIndex++;
      if (index >= documents.length) return;
      const document = documents[index]!;
      const id = "native:" + document.id;
      const study = await loadNativeStudyData(document.id).catch(error => {
        errors.push(document.name + ": " + (error instanceof Error ? error.message : String(error)));
        return null;
      });
      const restoredPins = study && Array.isArray(study.pins)
        ? study.pins.filter((pin): pin is StudyPin => Boolean(pin && typeof pin === "object" && (pin as StudyPin).type === "pin"))
        : [];
      const restoredMarks = study ? migratePDFMarks(study.marks) : [];
      files[index] = { id, path: id, name: document.name, addedAt: document.addedAt };
      pins[id] = restoredPins;
      marks[id] = restoredMarks;
      const next = study
        ? Math.max(Number(study.nextPinNumber) || 1, nextPinNumber(restoredPins))
        : nextPinNumber(restoredPins);
      localStorage.setItem(pinCounterKey(id), String(next));
    }
  }));
  return { files, pins, marks, errors };
}

interface NativeLibraryMetadata {
  notes: StudyNote[];
  pdfFolders: FolderCollection;
  noteFolders: FolderCollection;
  warnings: string[];
}

async function loadNativeLibraryMetadata(
  translateMessage: (key: TranslationKey) => string
): Promise<NativeLibraryMetadata> {
  const warnings: string[] = [];
  const describe = (error: unknown) => error instanceof Error ? error.message : String(error);
  const [notesRaw, pdfFoldersRaw, noteFoldersRaw] = await Promise.all([
    loadNativeNotes().catch(error => {
      warnings.push(translateMessage("notesCouldNotLoad").replace("{message}", describe(error)));
      return [];
    }),
    loadNativeFolderCollection("pdf").catch(error => {
      warnings.push(translateMessage("pdfFoldersCouldNotLoad").replace("{message}", describe(error)));
      return EMPTY_FOLDER_COLLECTION;
    }),
    loadNativeFolderCollection("note").catch(error => {
      warnings.push(translateMessage("noteFoldersCouldNotLoad").replace("{message}", describe(error)));
      return EMPTY_FOLDER_COLLECTION;
    })
  ]);
  return {
    notes: sanitizeStandaloneNotes(notesRaw),
    pdfFolders: sanitizeFolderCollection(pdfFoldersRaw),
    noteFolders: sanitizeFolderCollection(noteFoldersRaw),
    warnings
  };
}


export function WorkspaceApp({ onReady }: { onReady?: () => void }) {
  const [files, setFiles] = useState<PDFEntry[]>([]);
  const [pinsByFile, setPinsByFile] = useState<Record<string, StudyPin[]>>({});
  const [marksByFile, setMarksByFile] = useState<Record<string, PDFMark[]>>({});
  const [pdfSources, setPdfSources] = useState<Record<string, PDFRangeSource>>({});
  const [ready, setReady] = useState(false);
  const [startupConfig, setStartupConfig] = useStartupConfig();
  const startupConfigRef = useRef(startupConfig);
  startupConfigRef.current = startupConfig;
  const [language, setLanguage] = useState<AppLanguage>(() => loadPreferredLanguage());
  const t = (key: TranslationKey) => translate(language, key);
  const [libraryRoot, setLibraryRoot] = useState<string | null>(null);
  const [nativeStorageSettings, setNativeStorageSettings] = useState<NativeStorageSettings | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [driveBusy, setDriveBusy] = useState(false);
  const [driveSyncRunning, setDriveSyncRunning] = useState(false);
  const [driveSyncProgress, setDriveSyncProgress] = useState<NativeDriveSyncProgress | null>(null);
  const [driveError, setDriveError] = useState("");
  const [driveSyncSummary, setDriveSyncSummary] = useState<NativeDriveSyncSummary | null>(null);
  const [driveSyncStatus, setDriveSyncStatus] = useState<NativeDriveSyncStatus | null>(null);
  const initialDriveSyncStarted = useRef(false);
  const nativeDriveSyncPromiseRef = useRef<Promise<NativeDriveSyncSummary> | null>(null);
  const runNativeDriveSync = useCallback((): Promise<NativeDriveSyncSummary> => {
    if (nativeDriveSyncPromiseRef.current) return nativeDriveSyncPromiseRef.current;
    let tracked: Promise<NativeDriveSyncSummary>;
    tracked = syncNativeGoogleDrive().finally(() => {
      if (nativeDriveSyncPromiseRef.current === tracked) nativeDriveSyncPromiseRef.current = null;
    });
    nativeDriveSyncPromiseRef.current = tracked;
    return tracked;
  }, []);
  const autoDriveSyncTimerRef = useRef<number | null>(null);
  const autoDriveSyncInFlightRef = useRef(false);
  const autoDriveSyncQueuedRef = useRef(false);
  const [autoDriveSyncPending, setAutoDriveSyncPending] = useState(false);
  const currentDriveConflicts = driveSyncStatus?.conflicts ?? driveSyncSummary?.conflicts ?? [];
  const driveProgressPercent = driveSyncProgress && driveSyncProgress.totalFiles > 0
    ? Math.min(100, Math.round((
        driveSyncProgress.completedFiles +
        (driveSyncProgress.currentFileTotalBytes > 0
          ? driveSyncProgress.currentFileBytes / driveSyncProgress.currentFileTotalBytes
          : 0)
      ) / driveSyncProgress.totalFiles * 100))
    : 0;
  const driveProgressPhaseLabel = (phase: string) => {
    const labels: Record<string, string> = {
      connecting: "Connecting to Drive",
      scanning_local: "Checking local files",
      reading_remote_history: "Reading Drive history",
      listing_remote_objects: "Listing Drive files",
      processing: "Processing library",
      uploading: "Uploading",
      downloading: "Downloading",
      publishing_deletion: "Syncing deletion",
      deleting_local: "Applying remote deletion",
      publishing_readable_copies: "Updating readable Drive copies",
      removing_readable_copies: "Removing obsolete Drive copies",
      paused: "Paused",
      complete: "Complete"
    };
    return labels[phase] || "Syncing with Drive";
  };
  const [librarySetupError, setLibrarySetupError] = useState("");
  const [choosingLibrary, setChoosingLibrary] = useState(false);
  const [selectedSource, setSelectedSource] = useState("");
  const [initialMarkId, setInitialMarkId] = useState<string | null>(null);
  const [mode, setMode] = useState<"library" | "study" | "knowledge">("library");
  const [knowledgeTab, setKnowledgeTab] = useState<"tags" | "graph" | "notes">("tags");
  const [notes, setNotes] = useState<StudyNote[]>([]);
  const notesRef = useRef<StudyNote[]>([]);
  notesRef.current = notes;
  const saveStandaloneNoteRef = useRef<(preserveEditorState?: boolean) => void>(() => undefined);
  const [selectedNoteId, setSelectedNoteId] = useState<string | null>(null);
  const [activeActionMenu, setActiveActionMenu] = useState<ActionMenuTarget | null>(null);
  const [actionMenuPosition, setActionMenuPosition] = useState<{ top: number; left: number } | null>(null);
  const actionMenuTriggerRefs = useRef(new Map<string, HTMLButtonElement>());
  const actionMenuPanelRef = useRef<HTMLDivElement | null>(null);
  const [pdfFolderState, setPdfFolderState] = useState<FolderCollection>(() => readLocalFolderCollection(PDF_FOLDER_STORAGE_KEY));
  const [noteFolderState, setNoteFolderState] = useState<FolderCollection>(() => readLocalFolderCollection(NOTE_FOLDER_STORAGE_KEY));
  const [pdfFoldersExpanded, setPdfFoldersExpanded] = useState(false);
  const [noteFoldersExpanded, setNoteFoldersExpanded] = useState(false);
  const [selectedPdfFolderId, setSelectedPdfFolderId] = useState<string | null>(null);
  const [selectedNoteFolderId, setSelectedNoteFolderId] = useState<string | null>(null);
  const [noteDraftTitle, setNoteDraftTitle] = useState("");
  const [noteDraftContent, setNoteDraftContent] = useState("");
  const selectedNoteIdRef = useRef<string | null>(null);
  selectedNoteIdRef.current = selectedNoteId;
  const noteDraftTitleRef = useRef(noteDraftTitle);
  noteDraftTitleRef.current = noteDraftTitle;
  const noteDraftContentRef = useRef(noteDraftContent);
  noteDraftContentRef.current = noteDraftContent;
  const applySyncedNotes = (syncedNotes: StudyNote[]) => {
    const activeNoteId = selectedNoteIdRef.current;
    const localActiveNote = activeNoteId
      ? notesRef.current.find(note => note.id === activeNoteId)
      : undefined;
    if (activeNoteId && localActiveNote) {
      const title = noteDraftTitleRef.current.trim() || t("untitledNote");
      const content = noteDraftContentRef.current;
      const remoteActiveNote = syncedNotes.find(note => note.id === activeNoteId);
      const mustPersistDraft = !remoteActiveNote ||
        remoteActiveNote.title !== title || remoteActiveNote.content !== content;
      const preservedActive = {
        ...localActiveNote,
        title,
        content,
        ...(mustPersistDraft ? { updatedAt: Date.now() } : {})
      };
      const merged = [...syncedNotes.filter(note => note.id !== activeNoteId), preservedActive];
      notesRef.current = merged;
      setNotes(merged);
      if (isNativeDesktop() && mustPersistDraft) {
        // Preserve the remote collection while persisting the live active
        // draft. Its local-write event queues a follow-up Drive sync.
        void saveNativeNotes(merged).catch(error => {
          setUploadStatus(error instanceof Error ? error.message : t("standaloneNoteSaveFailed"));
        });
      }
      return;
    }
    notesRef.current = syncedNotes;
    setNotes(syncedNotes);
  };
  const updateNoteDraftTitle = (value: string) => {
    noteDraftTitleRef.current = value;
    setNoteDraftTitle(value);
  };
  const updateNoteDraftContent = (value: string) => {
    noteDraftContentRef.current = value;
    setNoteDraftContent(value);
  };
  const [knowledgeQuery, setKnowledgeQuery] = useState("");
  const [selectedTag, setSelectedTag] = useState<string | null>(null);
  const [tagRenameDraft, setTagRenameDraft] = useState("");
  const [graphColours, setGraphColours] = useState<GraphColours>(() => {
    try {
      const saved = localStorage.getItem(GRAPH_COLOUR_KEY);
      if (!saved) return DEFAULT_GRAPH_COLOURS;
      const stored = JSON.parse(saved) as Partial<GraphColours> & { folder?: string };
      delete stored.folder;
      return { ...DEFAULT_GRAPH_COLOURS, ...stored };
    } catch { return DEFAULT_GRAPH_COLOURS; }
  });
  const [pageNumber, setPageNumber] = useState(1);
  const [documentQuery, setDocumentQuery] = useState("");
  const [pdfSortMode, setPdfSortMode] = useState<PDFSortMode>("added");
  const [noteSortMode, setNoteSortMode] = useState<NoteSortMode>("updated");
  const [pdfVisibleLimit, setPdfVisibleLimit] = useState(120);
  const [noteVisibleLimit, setNoteVisibleLimit] = useState(60);
  const [pdfFolderVisibleLimit, setPdfFolderVisibleLimit] = useState(40);
  const [noteFolderVisibleLimit, setNoteFolderVisibleLimit] = useState(40);
  const [globalSearchOpen, setGlobalSearchOpen] = useState(false);
  const [globalSearchQuery, setGlobalSearchQuery] = useState("");
  const [globalSearchIndexQuery, setGlobalSearchIndexQuery] = useState("");
  const [favouritePdfIds, setFavouritePdfIds] = useState<string[]>([]);
  const [recentPdfIds, setRecentPdfIds] = useState<string[]>([]);
  const [loadedLibraryPreferencesKey, setLoadedLibraryPreferencesKey] = useState<string | null>(null);
  const [isAddingPin, setIsAddingPin] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [rasterizedFallbackFiles, setRasterizedFallbackFiles] = useState<Record<string, boolean>>({});
  const [backupBusy, setBackupBusy] = useState(false);
  const [uploadStatus, setUploadStatus] = useState("");
  const [preparingSource, setPreparingSource] = useState(false);
  const [preparingMessage, setPreparingMessage] = useState("Loading the PDF from your library…");
  const [sourceError, setSourceError] = useState("");
  const [dialog, setDialog] = useState<PinDialog | null>(null);
  const [folderDialog, setFolderDialog] = useState<FolderDialog | null>(null);
  const [pdfRenameDialog, setPdfRenameDialog] = useState<PDFRenameDialog | null>(null);
  const [pdfRenameError, setPdfRenameError] = useState("");
  const [renamingPdf, setRenamingPdf] = useState(false);
  const [appDialog, setAppDialog] = useState<AppDialogConfig | null>(null);
  const [draftTitle, setDraftTitle] = useState("");
  const [draftContent, setDraftContent] = useState("");
  const [showNoteBacklinks, setShowNoteBacklinks] = useState(false);

  useEffect(() => {
    document.documentElement.lang = language;
    document.documentElement.dir = getTextDirection(language);
    savePreferredLanguage(language);
  }, [language]);

  useEffect(() => {
    if (startupConfig.language !== language || startupConfig.textDirection !== getTextDirection(language)) {
      setStartupConfig({ language, textDirection: getTextDirection(language) });
    }
  }, [language]);

  // Do not let browser keyboard shortcuts scale the WebView. PDF magnification
  // remains available through the reader's explicit minus/plus controls.
  useEffect(() => {
    const blockApplicationZoomShortcuts = (event: KeyboardEvent) => {
      if (!event.ctrlKey && !event.metaKey) return;
      const zoomKeys = ["+", "=", "-", "_", "0"];
      const zoomCodes = ["Equal", "Minus", "NumpadAdd", "NumpadSubtract", "Digit0", "Numpad0"];
      if (!zoomKeys.includes(event.key) && !zoomCodes.includes(event.code)) return;
      event.preventDefault();
      event.stopPropagation();
    };

    document.addEventListener("keydown", blockApplicationZoomShortcuts, true);
    return () => document.removeEventListener("keydown", blockApplicationZoomShortcuts, true);
  }, []);

  useEffect(() => {
    if (ready) onReady?.();
  }, [ready, onReady]);

  useEffect(() => {
    let cancelled = false;
    const initialize = async () => {
      if (isNativeDesktop()) {
        try {
          const [root, storage] = await Promise.all([getNativeLibraryRoot(), getNativeStorageSettings()]);
          if (cancelled) return;
          setNativeStorageSettings(storage);
          if (!root) { setReady(true); return; }
          setChoosingLibrary(true);
          const [restored, metadata] = await Promise.all([
            hydrateNativeLibrary(),
            loadNativeLibraryMetadata(t)
          ]);
          if (cancelled) return;
          setLibraryRoot(root);
          setNotes(metadata.notes);
          setPdfFolderState(metadata.pdfFolders);
          setNoteFolderState(metadata.noteFolders);
          setFiles(restored.files);
          setPinsByFile(restored.pins);
          setMarksByFile(restored.marks);
          const metadataWarnings = [
            ...metadata.warnings,
            ...restored.errors.map(details => t("bookStudyDataCouldNotLoad").replace("{details}", details))
          ];
          if (metadataWarnings.length) setUploadStatus(metadataWarnings.join(" "));
          setReady(true);
          setChoosingLibrary(false);
        } catch (error) {
          if (!cancelled) { setChoosingLibrary(false); setLibraryRoot(null); setLibrarySetupError(error instanceof Error ? error.message : "Could not open the Shihab library."); setReady(true); }
        }
        return;
      }
      const [storedPDFs, legacyWorkspace] = await Promise.all([
        listLocalPDFMetadata().catch(error => {
          console.warn("Could not restore local PDF metadata.", error);
          return [];
        }),
        loadWorkspace<LegacyWorkspace>().catch(error => {
          console.warn("Could not read the previous notes workspace for pin migration.", error);
          return { books: [], notes: [] };
        })
      ]);
      if (cancelled) return;
      setNotes(readStandaloneNotes());

      const legacyNotes = new Map((legacyWorkspace.notes ?? []).map(note => [note.id, note]));
      const restoredFiles: PDFEntry[] = storedPDFs
        .filter(item => !item.id.startsWith("bundled:"))
        .map(item => {
          const id = "local:" + item.id;
          return { id, path: id, name: item.name, addedAt: item.addedAt };
        });

      const allFiles = restoredFiles;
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
      setPdfSources({});
      setPinsByFile(restoredPins);
      setMarksByFile(restoredMarks);
      setReady(true);
    };

    void initialize();
    return () => { cancelled = true; };
  }, []);

  // Background sync can continue while a PDF or note is open. It pauses only
  // around imports, backups, configuration changes and short-lived dialogs.
  useEffect(() => {
    if (!isNativeDesktop()) return;
    // A running manual, startup or automatic sync owns the pause flag.
    const driveSyncEnabled = Boolean(nativeStorageSettings?.driveConnected && (
      nativeStorageSettings.mode === "drive" || startupConfig.driveSyncEnabled
    ));
    // Pause between sync passes during imports, backups, configuration changes and dialogs.
    // The active sync itself owns the pause flag and cannot be interrupted by this effect.
    const pause = !driveSyncRunning && (
      !ready || !libraryRoot || !driveSyncEnabled || uploading || backupBusy || choosingLibrary
      || driveBusy || settingsOpen || folderDialog !== null || pdfRenameDialog !== null
    );
    void setNativeDriveSyncPaused(pause).catch(error => {
      console.warn("Could not update background Drive sync scheduling.", error);
    });
  }, [backupBusy, choosingLibrary, driveBusy, driveSyncRunning, folderDialog, libraryRoot, ready, settingsOpen, nativeStorageSettings?.driveConnected, nativeStorageSettings?.mode, startupConfig.driveSyncEnabled, uploading, pdfRenameDialog]);

  // All three-dot menus share one portal, one active state and one dismissal
  // policy. Pointer-down inside a trigger is allowed through so its click can
  // replace the active target; pointer-down anywhere else closes the menu.
  useEffect(() => {
    const handleGlobalMenuPointerDown = (event: PointerEvent) => {
      const target = event.target;
      const element = target instanceof Element ? target : null;
      if (element?.closest("[data-global-action-menu-trigger], [data-global-action-menu]")) return;
      setActiveActionMenu(null);
    };
    const handleGlobalMenuKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setActiveActionMenu(null);
    };
    document.addEventListener("pointerdown", handleGlobalMenuPointerDown, true);
    document.addEventListener("keydown", handleGlobalMenuKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handleGlobalMenuPointerDown, true);
      document.removeEventListener("keydown", handleGlobalMenuKeyDown);
    };
  }, []);

  // Every menu renders under document.body, outside cards, grids and scroll
  // regions. Position it against its trigger, prefer the inward/right side in
  // Arabic, and clamp to viewport edges. Captured scroll events keep it aligned.
  useLayoutEffect(() => {
    if (!activeActionMenu) {
      setActionMenuPosition(null);
      return;
    }
    const key = activeActionMenu.kind + ":" + activeActionMenu.id;
    const updatePosition = () => {
      const trigger = actionMenuTriggerRefs.current.get(key);
      const panel = actionMenuPanelRef.current;
      if (!trigger || !panel) return;
      const rect = trigger.getBoundingClientRect();
      if (rect.bottom < 0 || rect.top > window.innerHeight) {
        setActiveActionMenu(null);
        return;
      }
      const panelWidth = panel.offsetWidth || 248;
      const panelHeight = panel.offsetHeight || 140;
      const margin = 10;
      const fits = (left: number) => left >= margin && left + panelWidth <= window.innerWidth - margin;
      const preferredLeft = language === "ar" ? rect.left : rect.right - panelWidth;
      const alternateLeft = language === "ar" ? rect.right - panelWidth : rect.left;
      const left = fits(preferredLeft)
        ? preferredLeft
        : fits(alternateLeft)
          ? alternateLeft
          : Math.max(margin, Math.min(preferredLeft, window.innerWidth - panelWidth - margin));
      const below = rect.bottom + 6;
      const top = below + panelHeight <= window.innerHeight - margin
        ? below
        : Math.max(margin, rect.top - panelHeight - 6);
      setActionMenuPosition(current =>
        current && Math.abs(current.left - left) < 0.5 && Math.abs(current.top - top) < 0.5
          ? current
          : { left, top }
      );
    };
    updatePosition();
    window.addEventListener("resize", updatePosition);
    window.addEventListener("scroll", updatePosition, true);
    return () => {
      window.removeEventListener("resize", updatePosition);
      window.removeEventListener("scroll", updatePosition, true);
    };
  }, [activeActionMenu, language]);

  const openSettings = async () => {
    if (isNativeDesktop()) {
      try {
        const [storage, status] = await Promise.all([getNativeStorageSettings(), getNativeDriveSyncStatus()]);
        setNativeStorageSettings(storage);
        setDriveSyncStatus(status);
      } catch (error) {
        setUploadStatus(error instanceof Error ? error.message : "Could not read storage settings.");
      }
    }
    setSettingsOpen(true);
  };

  const startGoogleDriveSetup = async () => {
    if (!isNativeDesktop() || driveBusy || choosingLibrary || driveSyncRunning) return;
    setDriveBusy(true);
    setDriveError("");
    setLibrarySetupError("");
    try {
      await connectNativeGoogleDrive();
      const settings = await prepareNativeDriveLibrary();
      const root = settings.activeLibraryRoot;
      if (!root) throw new Error("Shihab could not prepare the local Drive cache.");

      // The app becomes usable as soon as the local cache is ready. Network
      // synchronization runs afterwards and never blocks the first library view.
      setLibraryRoot(root);
      setNativeStorageSettings(settings);
      const [restored, metadata, status] = await Promise.all([
        hydrateNativeLibrary(),
        loadNativeLibraryMetadata(t),
        getNativeDriveSyncStatus()
      ]);
      setNotes(metadata.notes);
      setPdfFolderState(metadata.pdfFolders);
      setNoteFolderState(metadata.noteFolders);
      setFiles(restored.files);
      setPinsByFile(restored.pins);
      setMarksByFile(restored.marks);
      const metadataWarnings = [
        ...metadata.warnings,
        ...restored.errors.map(details => t("bookStudyDataCouldNotLoad").replace("{details}", details))
      ];
      if (metadataWarnings.length) setUploadStatus(metadataWarnings.join(" "));
      setDriveSyncStatus(status);
      setReady(true);
      setDriveBusy(false);

      setDriveSyncRunning(true);
      setDriveSyncProgress(null);
      void (async () => {
        try {
          await setNativeDriveSyncPaused(false);
          if (selectedNoteIdRef.current) saveStandaloneNoteRef.current(true);
          await flushNativeLibraryWrites();
          const summary = await runNativeDriveSync();
          setDriveSyncSummary(summary);
          setNativeStorageSettings(await getNativeStorageSettings());
          setDriveSyncStatus(await getNativeDriveSyncStatus());
          if (summary.paused) {
            setDriveSyncProgress(current => current ? { ...current, phase: "paused" } : null);
          }
        } catch (syncError) {
          setDriveError(syncError instanceof Error ? syncError.message : String(syncError));
          setDriveSyncProgress(null);
        } finally {
          setDriveSyncRunning(false);
        }
      })();
    } catch (error) {
      setDriveError(error instanceof Error ? error.message : String(error));
      setDriveBusy(false);
      try {
        setNativeStorageSettings(await getNativeStorageSettings());
      } catch { /* Keep the setup error visible if settings cannot be read. */ }
    }
  };

  const refreshDriveLibraryInView = async () => {
    if (selectedNoteIdRef.current) saveStandaloneNoteRef.current(true);
        await flushNativeLibraryWrites();
    const [restored, metadata] = await Promise.all([
      hydrateNativeLibrary(),
      loadNativeLibraryMetadata(t)
    ]);
    setFiles(restored.files);
    setPinsByFile(restored.pins);
    setMarksByFile(restored.marks);
    applySyncedNotes(metadata.notes);
    setPdfFolderState(metadata.pdfFolders);
    setNoteFolderState(metadata.noteFolders);
    const metadataWarnings = [
      ...metadata.warnings,
      ...restored.errors.map(details => t("bookStudyDataCouldNotLoad").replace("{details}", details))
    ];
    if (metadataWarnings.length) setUploadStatus(metadataWarnings.join(" "));
  };

  const runAutomaticDriveSync = useCallback(async () => {
    const enabled = Boolean(nativeStorageSettings?.driveConnected && (
      nativeStorageSettings.mode === "drive" || startupConfig.driveSyncEnabled
    ));
    if (!isNativeDesktop() || !ready || !libraryRoot || !enabled) {
      autoDriveSyncQueuedRef.current = false;
      setAutoDriveSyncPending(false);
      return;
    }
    // Let the one-time opt-in sync establish the first remote revision lineage.
    if (startupConfig.driveSyncEnabled && nativeStorageSettings?.mode !== "drive" && !initialDriveSyncStarted.current) {
      autoDriveSyncQueuedRef.current = true;
      return;
    }
    if (autoDriveSyncInFlightRef.current) {
      autoDriveSyncQueuedRef.current = true;
      return;
    }
    if (driveBusy || driveSyncRunning || uploading || backupBusy || choosingLibrary || settingsOpen || folderDialog !== null || pdfRenameDialog !== null) {
      autoDriveSyncQueuedRef.current = true;
      if (autoDriveSyncTimerRef.current !== null) window.clearTimeout(autoDriveSyncTimerRef.current);
      autoDriveSyncTimerRef.current = window.setTimeout(() => {
        autoDriveSyncTimerRef.current = null;
        void runAutomaticDriveSync();
      }, 3500);
      return;
    }
    if (!navigator.onLine) {
      autoDriveSyncQueuedRef.current = true;
      setAutoDriveSyncPending(true);
      return;
    }

    autoDriveSyncInFlightRef.current = true;
    autoDriveSyncQueuedRef.current = false;
    setAutoDriveSyncPending(false);
    setDriveSyncRunning(true);
    setDriveSyncProgress(null);
    setDriveError("");
    let retryDelayMs = 1800;
    try {
      await setNativeDriveSyncPaused(false);
      if (selectedNoteIdRef.current) saveStandaloneNoteRef.current(true);
        await flushNativeLibraryWrites();
      const summary = await runNativeDriveSync();
      setDriveSyncSummary(summary);
      setNativeStorageSettings(await getNativeStorageSettings());
      setDriveSyncStatus(await getNativeDriveSyncStatus());
      if (!summary.paused) await refreshDriveLibraryInView();
      if (summary.conflicts.length) {
        setDriveError("Some Drive changes need your attention. Review the conflicts in Settings before continuing.");
      }
    } catch (error) {
      setDriveError(error instanceof Error ? error.message : String(error));
      autoDriveSyncQueuedRef.current = true;
      retryDelayMs = 30000;
    } finally {
      autoDriveSyncInFlightRef.current = false;
      setDriveSyncRunning(false);
      if (autoDriveSyncQueuedRef.current && navigator.onLine) {
        if (autoDriveSyncTimerRef.current !== null) window.clearTimeout(autoDriveSyncTimerRef.current);
        autoDriveSyncTimerRef.current = window.setTimeout(() => {
          autoDriveSyncTimerRef.current = null;
          void runAutomaticDriveSync();
        }, retryDelayMs);
      } else if (autoDriveSyncQueuedRef.current) {
        setAutoDriveSyncPending(true);
      }
    }
  }, [
    backupBusy, choosingLibrary, driveBusy, driveSyncRunning, folderDialog, libraryRoot, pdfRenameDialog, settingsOpen,
    nativeStorageSettings?.driveConnected, nativeStorageSettings?.mode,
    ready, startupConfig.driveSyncEnabled, uploading
  ]);

  const queueAutomaticDriveSync = useCallback((delayMs = 1800) => {
    const enabled = Boolean(nativeStorageSettings?.driveConnected && (
      nativeStorageSettings.mode === "drive" || startupConfig.driveSyncEnabled
    ));
    if (!isNativeDesktop() || !ready || !libraryRoot || !enabled) return;
    autoDriveSyncQueuedRef.current = true;
    setAutoDriveSyncPending(true);
    if (autoDriveSyncTimerRef.current !== null) window.clearTimeout(autoDriveSyncTimerRef.current);
    autoDriveSyncTimerRef.current = window.setTimeout(() => {
      autoDriveSyncTimerRef.current = null;
      void runAutomaticDriveSync();
    }, delayMs);
  }, [
    libraryRoot, nativeStorageSettings?.driveConnected, nativeStorageSettings?.mode,
    ready, runAutomaticDriveSync, startupConfig.driveSyncEnabled
  ]);

  // Every successful local library write emits one event. Batch rapid PDF
  // annotation and note edits, but upload automatically without requiring the
  // student to remember an end-of-day manual sync.
  useEffect(() => {
    if (!isNativeDesktop()) return;
    const handleLibraryChanged = () => queueAutomaticDriveSync(1600);
    window.addEventListener(LOCAL_LIBRARY_CHANGED_EVENT, handleLibraryChanged);
    return () => {
      window.removeEventListener(LOCAL_LIBRARY_CHANGED_EVENT, handleLibraryChanged);
      if (autoDriveSyncTimerRef.current !== null) window.clearTimeout(autoDriveSyncTimerRef.current);
    };
  }, [queueAutomaticDriveSync]);

  // A local edit can arrive while a user-triggered sync/import is active.
  // Re-schedule it immediately once the operation releases the library.
  useEffect(() => {
    if (driveSyncRunning || driveBusy || uploading || backupBusy || choosingLibrary || settingsOpen || folderDialog !== null || pdfRenameDialog !== null) return;
    if (autoDriveSyncQueuedRef.current && navigator.onLine) queueAutomaticDriveSync(500);
  }, [backupBusy, choosingLibrary, driveBusy, driveSyncRunning, folderDialog, pdfRenameDialog, queueAutomaticDriveSync, settingsOpen, uploading]);

  // Pull remote changes on startup, reconnect and when the user returns to the
  // application. A low-frequency foreground check also catches edits from a
  // second computer while this one remains open.
  useEffect(() => {
    if (
      !isNativeDesktop() || !ready || !libraryRoot ||
      !nativeStorageSettings?.driveConnected ||
      (nativeStorageSettings.mode !== "drive" && !startupConfig.driveSyncEnabled)
    ) return;
    queueAutomaticDriveSync(900);
    const handleOnline = () => queueAutomaticDriveSync(500);
    const handleFocus = () => {
      if (document.visibilityState === "visible") queueAutomaticDriveSync(500);
    };
    window.addEventListener("online", handleOnline);
    window.addEventListener("focus", handleFocus);
    document.addEventListener("visibilitychange", handleFocus);
    const interval = window.setInterval(() => {
      if (document.visibilityState === "visible") queueAutomaticDriveSync(250);
    }, 120000);
    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("focus", handleFocus);
      document.removeEventListener("visibilitychange", handleFocus);
      window.clearInterval(interval);
    };
  }, [
    libraryRoot, nativeStorageSettings?.driveConnected, nativeStorageSettings?.mode,
    queueAutomaticDriveSync, ready, startupConfig.driveSyncEnabled
  ]);

  // Start an onboarding opt-in only after local hydration; ordinary local
  // startup never waits on Google Drive.
  useEffect(() => {
    if (
      !isNativeDesktop() ||
      !ready ||
      !libraryRoot ||
      !startupConfig.driveSyncEnabled ||
      !nativeStorageSettings?.driveConnected ||
      nativeStorageSettings.mode === "drive" ||
      initialDriveSyncStarted.current
    ) return;

    initialDriveSyncStarted.current = true;
    setDriveSyncRunning(true);
    setDriveSyncProgress(null);
    setDriveError("");
    void (async () => {
      try {
        await setNativeDriveSyncPaused(false);
        if (selectedNoteIdRef.current) saveStandaloneNoteRef.current(true);
        await flushNativeLibraryWrites();
        const summary = await runNativeDriveSync();
        setDriveSyncSummary(summary);
        setNativeStorageSettings(await getNativeStorageSettings());
        setDriveSyncStatus(await getNativeDriveSyncStatus());
        if (!summary.paused) await refreshDriveLibraryInView();
      } catch (error) {
        setDriveError(error instanceof Error ? error.message : String(error));
      } finally {
        setDriveSyncRunning(false);
      }
    })();
  }, [ready, libraryRoot, startupConfig.driveSyncEnabled, nativeStorageSettings?.driveConnected, nativeStorageSettings?.mode]);

  useEffect(() => {
    if (!isNativeDesktop()) return;
    let active = true;
    let unlisten: (() => void) | undefined;
    void listen<NativeDriveSyncSummary>("shihab-drive-sync-completed", event => {
      if (!active) return;
      setDriveSyncSummary(event.payload);
      setDriveSyncProgress(null);
      setDriveSyncRunning(false);
      // Sync may finish while the user is in Knowledge. Refresh the persisted
      // collection without replacing the active draft; a later save then starts
      // from the complete, newly synchronized note list.
      void loadNativeNotes().then(storedNotes => {
        if (!active) return;
        // Merge the current title/body refs over the remote snapshot and keep
        // the active note in the collection. The controlled editor's value
        // never changes because of a sync refresh, so it cannot be unmounted
        // or have its caret reset by remote metadata updates.
        applySyncedNotes(sanitizeStandaloneNotes(storedNotes));
      }).catch(error => {
        if (active) setDriveError(error instanceof Error ? error.message : String(error));
      });
      void Promise.all([getNativeStorageSettings(), getNativeDriveSyncStatus()])
        .then(([storage, status]) => {
          if (!active) return;
          setNativeStorageSettings(storage);
          setDriveSyncStatus(status);
        })
        .catch(error => {
          if (active) setDriveError(error instanceof Error ? error.message : String(error));
        });
      // Never replace a file or note view while the user is working in it.
      // The library view is refreshed immediately after background syncs.
      if (!driveBusy && !uploading && !backupBusy && !choosingLibrary && mode === "library" && !selectedNoteId) {
        void refreshDriveLibraryInView().catch(error => {
          if (active) setDriveError(error instanceof Error ? error.message : String(error));
        });
      }
    }).then(dispose => {
      if (active) unlisten = dispose;
      else dispose();
    }).catch(error => {
      if (active) setDriveError(error instanceof Error ? error.message : String(error));
    });
    return () => {
      active = false;
      unlisten?.();
    };
  }, [backupBusy, choosingLibrary, driveBusy, mode, selectedNoteId, uploading]);

  useEffect(() => {
    if (!isNativeDesktop()) return;
    let active = true;
    let unlisteners: Array<() => void> = [];
    void Promise.all([
      listen<NativeDriveSyncProgress>("shihab-drive-sync-progress", event => {
        if (!active) return;
        setDriveSyncProgress(event.payload);
        setDriveSyncRunning(true);
      }),
      listen<NativeDriveSyncSummary>("shihab-drive-sync-paused", event => {
        if (!active) return;
        setDriveSyncSummary(event.payload);
        setDriveSyncProgress(current => current ? { ...current, phase: "paused" } : current);
        setDriveSyncRunning(false);
        void getNativeDriveSyncStatus().then(setDriveSyncStatus).catch(error => {
          setDriveError(error instanceof Error ? error.message : String(error));
        });
      }),
      listen<string>("shihab-drive-sync-failed", event => {
        if (!active) return;
        setDriveError(event.payload);
        setDriveSyncProgress(null);
        setDriveSyncRunning(false);
      })
    ]).then(dispose => {
      if (active) unlisteners = dispose;
      else dispose.forEach(unlisten => unlisten());
    }).catch(error => {
      if (active) setDriveError(error instanceof Error ? error.message : String(error));
    });
    return () => {
      active = false;
      unlisteners.forEach(unlisten => unlisten());
    };
  }, []);

  const connectGoogleDrive = async () => {
    if (!isNativeDesktop() || driveBusy || driveSyncRunning) return;
    setDriveBusy(true);
    setDriveError("");
    try {
      const settings = await connectNativeGoogleDrive();
      setNativeStorageSettings(settings);
      setDriveSyncSummary(null);
    } catch (error) {
      setDriveError(error instanceof Error ? error.message : String(error));
    } finally {
      setDriveBusy(false);
    }
  };

  const syncGoogleDrive = async () => {
    if (!isNativeDesktop() || driveBusy || driveSyncRunning) return;
    setDriveSyncRunning(true);
    setDriveSyncProgress(null);
    setDriveError("");
    try {
      await setNativeDriveSyncPaused(false);
      if (selectedNoteIdRef.current) saveStandaloneNoteRef.current(true);
        await flushNativeLibraryWrites();
      const summary = await runNativeDriveSync();
      setDriveSyncSummary(summary);
      setStartupConfig({
        storageMode: "drive",
        driveSyncEnabled: true,
        localStoragePath: nativeStorageSettings?.localLibraryRoot ?? libraryRoot
      });
      setNativeStorageSettings(await getNativeStorageSettings());
      setDriveSyncStatus(await getNativeDriveSyncStatus());
      if (!summary.paused) await refreshDriveLibraryInView();
    } catch (error) {
      setDriveError(error instanceof Error ? error.message : String(error));
    } finally {
      setDriveSyncRunning(false);
    }
  };

  const openDriveLibraryFolder = async () => {
    if (!isNativeDesktop()) return;
    try {
      await openNativeDriveLibraryFolder();
    } catch (error) {
      setDriveError(error instanceof Error ? error.message : String(error));
    }
  };

  const openDriveConflictsFolder = async () => {
    if (!isNativeDesktop()) return;
    try {
      await openNativeDriveConflictsFolder();
    } catch (error) {
      setDriveError(error instanceof Error ? error.message : String(error));
    }
  };

  const resolveDriveConflictsUsingLocal = async () => {
    if (!isNativeDesktop() || driveBusy || driveSyncRunning) return;
    setDriveBusy(true);
    setDriveSyncRunning(true);
    setDriveError("");
    try {
      await setNativeDriveSyncPaused(false);
      if (selectedNoteIdRef.current) saveStandaloneNoteRef.current(true);
        await flushNativeLibraryWrites();
      await resolveNativeDriveConflicts();
      const summary = await runNativeDriveSync();
      setDriveSyncSummary(summary);
      setNativeStorageSettings(await getNativeStorageSettings());
      setDriveSyncStatus(await getNativeDriveSyncStatus());
      if (!summary.paused) await refreshDriveLibraryInView();
    } catch (error) {
      setDriveError(error instanceof Error ? error.message : String(error));
    } finally {
      setDriveSyncRunning(false);
      setDriveBusy(false);
    }
  };

  const updateDriveReadableScope = async (key: "books" | "notes" | "studyNotes", enabled: boolean) => {
    if (!isNativeDesktop() || !nativeStorageSettings || driveBusy || driveSyncRunning) return;
    const scope = {
      books: nativeStorageSettings.readableBooks,
      notes: nativeStorageSettings.readableNotes,
      studyNotes: nativeStorageSettings.readableStudyNotes
    };
    scope[key] = enabled;
    setDriveBusy(true);
    setDriveError("");
    try {
      setNativeStorageSettings(await setNativeDriveReadableScope(scope));
    } catch (error) {
      setDriveError(error instanceof Error ? error.message : String(error));
    } finally {
      setDriveBusy(false);
    }
  };

  const switchGoogleDriveAccount = async () => {
    if (!isNativeDesktop() || driveBusy || driveSyncRunning) return;
    setDriveBusy(true);
    setDriveError("");
    setDriveSyncSummary(null);
    try {
      const disconnected = await disconnectNativeGoogleDrive();
      setNativeStorageSettings(disconnected);
      setStartupConfig({ storageMode: "local", driveSyncEnabled: false });
      const connected = await connectNativeGoogleDrive();
      setNativeStorageSettings(connected);
    } catch (error) {
      setNativeStorageSettings(await getNativeStorageSettings().catch(() => nativeStorageSettings));
      setDriveError(error instanceof Error ? error.message : String(error));
    } finally {
      setDriveBusy(false);
    }
  };

  const disconnectGoogleDrive = async () => {
    if (!isNativeDesktop() || driveBusy || driveSyncRunning) return;
    setDriveBusy(true);
    setDriveError("");
    try {
      const settings = await disconnectNativeGoogleDrive();
      setNativeStorageSettings(settings);
      setDriveSyncSummary(null);
      setStartupConfig({ storageMode: "local", driveSyncEnabled: false });
    } catch (error) {
      setDriveError(error instanceof Error ? error.message : String(error));
    } finally {
      setDriveBusy(false);
    }
  };

  const copyLocalLibraryFolder = async () => {
    if (!isNativeDesktop() || choosingLibrary || uploading || backupBusy || driveBusy || !libraryRoot) return;
    const selected = await chooseNativeLibraryFolder(t("chooseLocalFolder"));
    if (!selected) return;
    const current = nativeStorageSettings?.activeLibraryRoot ?? libraryRoot;
    if (current.toLowerCase() === selected.toLowerCase()) return;

    setAppDialog({
      title: t("copyLibraryTitle"),
      message: t("copyLibraryConfirm"),
      confirmLabel: t("copyLibraryButton"),
      cancelLabel: t("dialogCancel"),
      onConfirm: async () => {
        setChoosingLibrary(true);
        setLibrarySetupError("");
        try {
          if (selectedNoteIdRef.current) saveStandaloneNoteRef.current(true);
        await flushNativeLibraryWrites();
          await copyNativeLibraryToFolder(selected);
          const root = await setNativeLibraryRoot(selected);
          try {
            const [storage, restored, metadata] = await Promise.all([
              getNativeStorageSettings(),
              hydrateNativeLibrary(),
              loadNativeLibraryMetadata(t)
            ]);
            setLibraryRoot(root);
            setNativeStorageSettings(storage);
            setFiles(restored.files);
            setPinsByFile(restored.pins);
            setMarksByFile(restored.marks);
            setPdfSources({});
            setNotes(metadata.notes);
            setPdfFolderState(metadata.pdfFolders);
            setNoteFolderState(metadata.noteFolders);
            if (metadata.warnings.length) setUploadStatus(metadata.warnings.join(" "));
            setSelectedSource("");
            setSelectedNoteId(null);
            setSelectedTag(null);
            setSelectedPdfFolderId(null);
            setSelectedNoteFolderId(null);
            setNoteDraftTitle("");
            setNoteDraftContent("");
            setMode("library");
            setUploadStatus(t("libraryCopied"));
            setReady(true);
            setStartupConfig({ localStoragePath: root, storageMode: "local", driveSyncEnabled: false });
          } catch (error) {
            await setNativeLibraryRoot(current);
            setNativeStorageSettings(await getNativeStorageSettings());
            throw error;
          }
        } catch (error) {
          setLibrarySetupError(error instanceof Error ? error.message : String(error));
          setUploadStatus(error instanceof Error ? error.message : String(error));
        } finally {
          setChoosingLibrary(false);
        }
      }
    });
  };

  const changeLocalLibraryFolder = async () => {
    if (!isNativeDesktop() || choosingLibrary || uploading || backupBusy || driveBusy) return;
    const selected = await chooseNativeLibraryFolder(t("chooseLocalFolder"));
    if (!selected) return;
    const current = nativeStorageSettings?.activeLibraryRoot ?? libraryRoot;
    if (current && current.toLowerCase() === selected.toLowerCase()) return;
    setAppDialog({
      title: t("libraryFolderChangeTitle"),
      message: t("libraryFolderChangeMessage"),
      confirmLabel: t("changeLocalFolder"),
      cancelLabel: t("dialogCancel"),
      onConfirm: async () => {
        setChoosingLibrary(true);
        const previousActiveRoot = nativeStorageSettings?.activeLibraryRoot ?? libraryRoot;
        try {
          if (selectedNoteIdRef.current) saveStandaloneNoteRef.current(true);
        await flushNativeLibraryWrites();
          const root = await setNativeLibraryRoot(selected);
          try {
            const [storage, restored, metadata] = await Promise.all([
              getNativeStorageSettings(),
              hydrateNativeLibrary(),
              loadNativeLibraryMetadata(t)
            ]);
            setLibraryRoot(root);
            setNativeStorageSettings(storage);
            setStartupConfig({ localStoragePath: root, storageMode: "local", driveSyncEnabled: false });
            setFiles(restored.files);
            setPinsByFile(restored.pins);
            setMarksByFile(restored.marks);
            setPdfSources({});
            setNotes(metadata.notes);
            setPdfFolderState(metadata.pdfFolders);
            setNoteFolderState(metadata.noteFolders);
            if (metadata.warnings.length) setUploadStatus(metadata.warnings.join(" "));
            setSelectedSource("");
            setSelectedNoteId(null);
            setSelectedTag(null);
            setSelectedPdfFolderId(null);
            setSelectedNoteFolderId(null);
            setNoteDraftTitle("");
            setNoteDraftContent("");
            setMode("library");
            setUploadStatus(t("libraryFolderChanged"));
            setReady(true);
          } catch (error) {
            if (previousActiveRoot) {
              await setNativeLibraryRoot(previousActiveRoot);
              setNativeStorageSettings(await getNativeStorageSettings());
            }
            throw error;
          }
        } finally {
          setChoosingLibrary(false);
        }
      }
    });
  };

  const createOrOpenLibrary = async () => {
    setChoosingLibrary(true);
    setLibrarySetupError("");
    try {
      const selected = await chooseNativeLibraryFolder(t("chooseLocalFolder"));
      if (!selected) return;
      const root = await setNativeLibraryRoot(selected);
      const [storage, restored, metadata] = await Promise.all([
        getNativeStorageSettings(),
        hydrateNativeLibrary(),
        loadNativeLibraryMetadata(t)
      ]);
      setLibraryRoot(root);
      setNativeStorageSettings(storage);
      setNotes(metadata.notes);
      setPdfFolderState(metadata.pdfFolders);
      setNoteFolderState(metadata.noteFolders);
      if (metadata.warnings.length) setUploadStatus(metadata.warnings.join(" "));
      setFiles(restored.files);
      setPinsByFile(restored.pins);
      setMarksByFile(restored.marks);
      setReady(true);
    } catch (error) {
      setLibraryRoot(null);
      setLibrarySetupError(error instanceof Error ? error.message : t("couldNotCreateLibrary"));
    } finally { setChoosingLibrary(false); }
  };

  const persistNativeStudy = (fileId: string, pins: StudyPin[], marks: PDFMark[]) => {
    if (!fileId.startsWith("native:")) return;
    const documentId = fileId.slice("native:".length);
    const nextPin = Number(localStorage.getItem(pinCounterKey(fileId))) || nextPinNumber(pins);
    void saveNativeStudyData(documentId, pins, marks, nextPin).catch(error => {
      console.error("Could not save the Shihab document metadata.", error);
      setUploadStatus(t("studyDataSaveFailed"));
    });
  };

  const saveDocumentStudy = (fileId: string, nextPins: StudyPin[], nextMarks: PDFMark[]) => {
    const file = files.find(item => item.id === fileId);
    if (!file) return;
    if (!isNativeDesktop()) {
      localStorage.setItem(pinStorageKey(file.path), JSON.stringify(nextPins));
      localStorage.setItem(markStorageKey(file.path), JSON.stringify(nextMarks));
    }
    setPinsByFile(current => ({ ...current, [fileId]: nextPins }));
    setMarksByFile(current => ({ ...current, [fileId]: nextMarks }));
    persistNativeStudy(fileId, nextPins, nextMarks);
  };

  const saveStandaloneNotes = (nextNotes: StudyNote[]) => {
    notesRef.current = nextNotes;
    setNotes(nextNotes);
    if (isNativeDesktop()) {
      void saveNativeNotes(nextNotes).catch(error => {
        console.error("Could not save standalone notes.", error);
        setUploadStatus(t("standaloneNoteSaveFailed"));
      });
    } else {
      try { localStorage.setItem(STANDALONE_NOTES_KEY, JSON.stringify(nextNotes)); }
      catch (error) {
        console.error("Could not save standalone notes.", error);
        setUploadStatus(t("standaloneNoteStorageUnavailable"));
      }
    }
  };

  useEffect(() => {
    if (!ready) return;
    if (isNativeDesktop()) {
      if (!libraryRoot) return;
      void saveNativeFolderCollection("pdf", pdfFolderState).catch(error => {
        console.error("Could not save PDF folder organization.", error);
        setUploadStatus(t("pdfFolderSaveFailed"));
      });
    } else {
      try { localStorage.setItem(PDF_FOLDER_STORAGE_KEY, JSON.stringify(pdfFolderState)); }
      catch (error) {
        console.error("Could not save PDF folder organization.", error);
        setUploadStatus(t("pdfFolderStorageUnavailable"));
      }
    }
  }, [ready, libraryRoot, pdfFolderState]);

  useEffect(() => {
    if (!ready) return;
    if (isNativeDesktop()) {
      if (!libraryRoot) return;
      void saveNativeFolderCollection("note", noteFolderState).catch(error => {
        console.error("Could not save note folder organization.", error);
        setUploadStatus(t("noteFolderSaveFailed"));
      });
    } else {
      try { localStorage.setItem(NOTE_FOLDER_STORAGE_KEY, JSON.stringify(noteFolderState)); }
      catch (error) {
        console.error("Could not save note folder organization.", error);
        setUploadStatus(t("noteFolderStorageUnavailable"));
      }
    }
  }, [ready, libraryRoot, noteFolderState]);

  const selectedFile = files.find(file => file.id === selectedSource);
  const prepareSelectedRasterizedFallback = useCallback(async () => {
    if (!selectedFile) throw new Error("No PDF is selected.");
    setUploadStatus(t("preparingCompatibilityCopy").replace("{name}", selectedFile.name));
    if (selectedFile.id.startsWith("native:")) {
      const documentId = selectedFile.id.slice("native:".length);
      if (await isNativeReadingCopyCurrent(documentId)) {
        // Older installations may already contain a usable rasterized copy.
        const existingSource = await getNativePdfRangeSource(documentId, "reading");
        setPdfSources(current => ({ ...current, [selectedFile.id]: existingSource }));
      } else {
        const original = await readNativeDocumentPdf(documentId, "original");
        const reading = await rasterizePdfForLibrary(
          new File([original], selectedFile.name, { type: "application/pdf" }),
          (page, total) => setUploadStatus(t("preparingPdfPage").replace("{name}", selectedFile.name).replace("{page}", String(page)).replace("{total}", String(total)))
        );
        await replaceNativeReadingCopy(documentId, reading);
        const source = await getNativePdfRangeSource(documentId, "reading");
        setPdfSources(current => ({ ...current, [selectedFile.id]: source }));
      }
    } else {
      const localId = selectedFile.id.slice("local:".length);
      const stored = await loadLocalPDF(localId);
      if (!stored) throw new Error("The original PDF could not be found in browser storage.");
      if (stored.readingCopyVersion === 1) {
        // A previous build already generated a compatibility copy; use it.
        setPdfSources(current => ({ ...current, [selectedFile.id]: createBlobPDFRangeSource(stored.blob) }));
      } else {
        const original = stored.originalBlob ?? stored.blob;
        const reading = await rasterizePdfForLibrary(
          new File([original], selectedFile.name, { type: "application/pdf" }),
          (page, total) => setUploadStatus(t("preparingPdfPage").replace("{name}", selectedFile.name).replace("{page}", String(page)).replace("{total}", String(total)))
        );
        await saveLocalPDF({ ...stored, blob: reading, originalBlob: original, readingCopyVersion: 1 });
        setPdfSources(current => ({ ...current, [selectedFile.id]: createBlobPDFRangeSource(reading) }));
      }
    }
    setRasterizedFallbackFiles(current => ({ ...current, [selectedFile.id]: true }));
    setUploadStatus(t("compatibilityCopyReady").replace("{name}", selectedFile.name));
  }, [selectedFile?.id, selectedFile?.name]);
  const selectedPins = selectedSource ? pinsByFile[selectedSource] ?? [] : [];
  const selectedMarks = selectedSource ? marksByFile[selectedSource] ?? [] : [];
  const activePin = dialog
    ? (pinsByFile[dialog.fileId] ?? []).find(pin => pin.id === dialog.pinId) ?? null
    : null;
  const pdfFolderOptions = useMemo(() => flattenFolderOptions(pdfFolderState.folders), [pdfFolderState.folders]);
  const noteFolderOptions = useMemo(() => flattenFolderOptions(noteFolderState.folders), [noteFolderState.folders]);
  const visiblePdfFolders = useMemo(() => selectedPdfFolderId && selectedPdfFolderId !== UNFILED_FOLDER_ID
    ? pdfFolderState.folders.filter(folder => folder.parentId === selectedPdfFolderId)
    : selectedPdfFolderId === UNFILED_FOLDER_ID ? [] : pdfFolderState.folders.filter(folder => folder.parentId === null),
    [pdfFolderState.folders, selectedPdfFolderId]);
  const visiblePdfFolderCards = visiblePdfFolders.slice(0, pdfFolderVisibleLimit);
  useEffect(() => { setPdfFolderVisibleLimit(40); }, [selectedPdfFolderId, pdfFolderState.folders.length]);
  const visibleNoteFolders = useMemo(() => selectedNoteFolderId && selectedNoteFolderId !== UNFILED_FOLDER_ID
    ? noteFolderState.folders.filter(folder => folder.parentId === selectedNoteFolderId)
    : selectedNoteFolderId === UNFILED_FOLDER_ID ? [] : noteFolderState.folders.filter(folder => folder.parentId === null),
    [noteFolderState.folders, selectedNoteFolderId]);
  const visibleNoteFolderCards = visibleNoteFolders.slice(0, noteFolderVisibleLimit);
  useEffect(() => { setNoteFolderVisibleLimit(40); }, [selectedNoteFolderId, noteFolderState.folders.length]);
  const filteredFiles = useMemo(() => {
    const query = normalizeSearchText(documentQuery);
    const matching = files.filter(file => {
      const folderId = pdfFolderState.assignments[file.id];
      const inFolder = selectedPdfFolderId === null
        || (selectedPdfFolderId === UNFILED_FOLDER_ID ? !folderId : folderId === selectedPdfFolderId);
      return inFolder && (!query || normalizeSearchText(file.name).includes(query));
    });
    return sortLibraryPDFs(matching, recentPdfIds, pdfSortMode);
  }, [files, documentQuery, pdfFolderState.assignments, selectedPdfFolderId, recentPdfIds, pdfSortMode]);
  const visibleFiles = filteredFiles.slice(0, pdfVisibleLimit);
  const filteredStandaloneNotes = useMemo(() => {
    const query = normalizeSearchText(knowledgeQuery);
    const matching = notes.filter(note => {
      const folderId = noteFolderState.assignments[note.id];
      const inFolder = selectedNoteFolderId === null
        || (selectedNoteFolderId === UNFILED_FOLDER_ID ? !folderId : folderId === selectedNoteFolderId);
      return inFolder && (!query || normalizeSearchText(note.title + " " + legacyHtmlToText(note.content)).includes(query));
    });
    return sortLibraryNotes(matching, noteSortMode);
  }, [notes, knowledgeQuery, noteFolderState.assignments, selectedNoteFolderId, noteSortMode]);
  const visibleNotes = filteredStandaloneNotes.slice(0, noteVisibleLimit);
  const lastOpenedPdf = recentPdfIds.map(id => files.find(file => file.id === id)).find((file): file is PDFEntry => Boolean(file));
  useEffect(() => { setPdfVisibleLimit(120); }, [documentQuery, selectedPdfFolderId, pdfSortMode, files.length]);
  useEffect(() => { setNoteVisibleLimit(60); }, [knowledgeQuery, selectedNoteFolderId, noteSortMode, notes.length]);

  const createPdfFolder = () => {
    const parentId = selectedPdfFolderId === UNFILED_FOLDER_ID ? null : selectedPdfFolderId;
    setFolderDialog({ scope: "pdf", action: "create", folder: null, parentId, name: "" });
  };

  const renamePdfFolder = (folder: StudyFolder) => {
    setFolderDialog({ scope: "pdf", action: "rename", folder, parentId: folder.parentId, name: folder.name });
  };

  const deletePdfFolder = (folder: StudyFolder) => {
    setFolderDialog({ scope: "pdf", action: "delete", folder, parentId: folder.parentId, name: folder.name });
  };

  const movePdfToFolder = (fileId: string, folderId: string) => {
    setPdfFolderState(current => {
      const assignments = { ...current.assignments };
      if (folderId) assignments[fileId] = folderId;
      else delete assignments[fileId];
      return { ...current, assignments };
    });
  };

  const createNoteFolder = () => {
    const parentId = selectedNoteFolderId === UNFILED_FOLDER_ID ? null : selectedNoteFolderId;
    setFolderDialog({ scope: "note", action: "create", folder: null, parentId, name: "" });
  };

  const renameNoteFolder = (folder: StudyFolder) => {
    setFolderDialog({ scope: "note", action: "rename", folder, parentId: folder.parentId, name: folder.name });
  };

  const deleteNoteFolder = (folder: StudyFolder) => {
    setFolderDialog({ scope: "note", action: "delete", folder, parentId: folder.parentId, name: folder.name });
  };

  const commitFolderDialog = () => {
    if (!folderDialog) return;
    const { scope, action, folder, parentId } = folderDialog;
    const collection = scope === "pdf" ? pdfFolderState : noteFolderState;
    const cleanName = folderDialog.name.trim().slice(0, 100);

    if (action !== "delete") {
      if (!cleanName) {
        setUploadStatus(t("folderNameRequired"));
        return;
      }
      if (collection.folders.some(item =>
        item.id !== folder?.id &&
        item.parentId === parentId &&
        item.name.toLocaleLowerCase() === cleanName.toLocaleLowerCase()
      )) {
        setUploadStatus(t("folderAlreadyExists"));
        return;
      }
    }
    if (action !== "create" && !folder) return;

    const created = action === "create" ? { id: uid(), name: cleanName, parentId } satisfies StudyFolder : null;
    if (action === "create" && created) {
      if (scope === "pdf") setSelectedPdfFolderId(created.id);
      else { setSelectedNoteFolderId(created.id); setSelectedNoteId(null); }
    }
    if (action === "delete" && folder) {
      if (scope === "pdf" && selectedPdfFolderId === folder.id) setSelectedPdfFolderId(folder.parentId);
      if (scope === "note" && selectedNoteFolderId === folder.id) setSelectedNoteFolderId(folder.parentId);
    }

    const update = (current: FolderCollection): FolderCollection => {
      if (action === "create" && created) return { ...current, folders: [...current.folders, created] };
      if (action === "rename" && folder) {
        return { ...current, folders: current.folders.map(item => item.id === folder.id ? { ...item, name: cleanName } : item) };
      }
      if (action === "delete" && folder) {
        const assignments: Record<string, string> = {};
        for (const [itemId, assignedFolder] of Object.entries(current.assignments)) {
          const destination = assignedFolder === folder.id ? folder.parentId : assignedFolder;
          if (destination) assignments[itemId] = destination;
        }
        return {
          folders: current.folders.filter(item => item.id !== folder.id).map(item => item.parentId === folder.id ? { ...item, parentId: folder.parentId } : item),
          assignments
        };
      }
      return current;
    };

    if (scope === "pdf") setPdfFolderState(update);
    else setNoteFolderState(update);
    setFolderDialog(null);
  };

  const moveNoteToFolder = (noteId: string, folderId: string) => {
    setNoteFolderState(current => {
      const assignments = { ...current.assignments };
      if (folderId) assignments[noteId] = folderId;
      else delete assignments[noteId];
      return { ...current, assignments };
    });
  };

  const knowledgeIndex = useMemo(
    () => buildKnowledgeIndex(files, pinsByFile, marksByFile, notes),
    [files, pinsByFile, marksByFile, notes]
  );
  useEffect(() => {
    const timer = window.setTimeout(() => setGlobalSearchIndexQuery(globalSearchQuery), 140);
    return () => window.clearTimeout(timer);
  }, [globalSearchQuery]);

  const globalSearchFolders = useMemo<GlobalSearchFolder[]>(() => [
    ...pdfFolderState.folders.map(folder => ({ id: folder.id, name: folder.name, scope: "pdf" as const })),
    ...noteFolderState.folders.map(folder => ({ id: folder.id, name: folder.name, scope: "note" as const }))
  ], [pdfFolderState.folders, noteFolderState.folders]);
  const globalSearchResults = useMemo(
    () => searchLibrary(globalSearchIndexQuery, files, knowledgeIndex.sources, knowledgeIndex.tags, globalSearchFolders),
    [globalSearchIndexQuery, files, knowledgeIndex.sources, knowledgeIndex.tags, globalSearchFolders]
  );
  const libraryPreferencesKey = libraryRoot || (isNativeDesktop() ? null : "browser");
  useEffect(() => {
    setLoadedLibraryPreferencesKey(null);
    if (!libraryPreferencesKey) return;
    setFavouritePdfIds(readStoredIdList(FAVOURITES_STORAGE_PREFIX + libraryPreferencesKey, 10000));
    setRecentPdfIds(readStoredIdList(RECENT_STORAGE_PREFIX + libraryPreferencesKey, 12));
    setLoadedLibraryPreferencesKey(libraryPreferencesKey);
  }, [libraryPreferencesKey]);
  useEffect(() => {
    if (!libraryPreferencesKey || loadedLibraryPreferencesKey !== libraryPreferencesKey) return;
    try { localStorage.setItem(FAVOURITES_STORAGE_PREFIX + libraryPreferencesKey, JSON.stringify(favouritePdfIds)); }
    catch (error) { console.warn("Could not save favourite PDFs.", error); }
  }, [favouritePdfIds, libraryPreferencesKey, loadedLibraryPreferencesKey]);
  useEffect(() => {
    if (!libraryPreferencesKey || loadedLibraryPreferencesKey !== libraryPreferencesKey) return;
    try { localStorage.setItem(RECENT_STORAGE_PREFIX + libraryPreferencesKey, JSON.stringify(recentPdfIds.slice(0, 12))); }
    catch (error) { console.warn("Could not save recently opened PDFs.", error); }
  }, [recentPdfIds, libraryPreferencesKey, loadedLibraryPreferencesKey]);
  const knowledgeGraph = useMemo(
    () => buildKnowledgeGraph(files, pinsByFile, marksByFile, knowledgeIndex, pdfFolderState, noteFolderState),
    [files, pinsByFile, marksByFile, knowledgeIndex, pdfFolderState, noteFolderState]
  );
  const pinReferenceOptions = useMemo(
    () => createPinReferenceOptions(files, pinsByFile),
    [files, pinsByFile]
  );
  const pdfReferenceOptions = useMemo(() => createPDFReferenceOptions(files), [files]);
  const noteReferenceOptions = useMemo(() => createNoteReferenceOptions(notes), [notes]);
  const selectedPDFBacklinks = useMemo(
    () => selectedFile ? findPDFBacklinks(knowledgeIndex, selectedFile.id) : [],
    [knowledgeIndex, selectedFile?.id]
  );
  const selectedNoteBacklinks = useMemo(
    () => selectedNoteId ? findNoteBacklinks(knowledgeIndex, selectedNoteId) : [],
    [knowledgeIndex, selectedNoteId]
  );
  const draftPDFCitationCount = extractPDFReferenceTargets(noteDraftContent).length;
  const draftPinCitationCount = extractPinReferenceIds(noteDraftContent).length;
  const filteredKnowledgeTags = useMemo(() => {
    const query = normalizeSearchText(knowledgeQuery);
    return knowledgeIndex.tags.filter(item => !query || normalizeSearchText(item.tag).includes(query));
  }, [knowledgeIndex.tags, knowledgeQuery]);
  const selectedTagOccurrences = useMemo(() => selectedTag
    ? knowledgeIndex.occurrences.filter(item => normalizeTag(item.tag) === selectedTag)
    : [], [knowledgeIndex.occurrences, selectedTag]);

  useEffect(() => {
    if (!selectedTag) { setTagRenameDraft(""); return; }
    const label = knowledgeIndex.tags.find(item => item.normalized === selectedTag)?.tag || selectedTag;
    setTagRenameDraft(label);
  }, [selectedTag, knowledgeIndex.tags]);

  useEffect(() => {
    try { localStorage.setItem(GRAPH_COLOUR_KEY, JSON.stringify(graphColours)); }
    catch (error) { console.warn("Could not persist graph colour preferences.", error); }
  }, [graphColours]);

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

  const updatePin = (fileId: string, pinId: string, patch: Partial<StudyPin>) => {
    const currentPins = pinsByFile[fileId] ?? [];
    savePins(fileId, currentPins.map(pin => pin.id === pinId
      ? { ...pin, ...patch, updatedAt: Date.now() }
      : pin));
  };

  useEffect(() => {
    if (mode !== "study" || !selectedFile || pdfSources[selectedFile.id]) {
      if (!selectedFile || pdfSources[selectedFile.id]) setPreparingSource(false);
      return;
    }
    let cancelled = false;
    const loadSelectedPDF = async () => {
      setPreparingSource(true);
      setPreparingMessage("Opening " + selectedFile.name + "…");
      setSourceError("");
      try {
        let source: PDFRangeSource;
        if (selectedFile.id.startsWith("native:")) {
          // Prefer the original file. Older rasterized copies are reserved for
          // the explicit compatibility fallback if PDF.js cannot open it.
          const documentId = selectedFile.id.slice("native:".length);
          source = await getNativePdfRangeSource(documentId, "original");
        } else {
          const storedId = selectedFile.id.slice("local:".length);
          const item = await loadLocalPDF(storedId);
          if (!item) throw new Error(t("pdfNotFound"));

          // Open the stored bytes directly; there are no bundled PDFs.
          const storedBlob = item.originalBlob?.size ? item.originalBlob : item.blob;
          if (!storedBlob?.size) throw new Error(t("storedPdfUnavailable"));
          source = createBlobPDFRangeSource(storedBlob);
        }

        if (cancelled) return;
        setPdfSources(current => ({ ...current, [selectedFile.id]: source }));
      } catch (error) {
        if (!cancelled) setSourceError(error instanceof Error ? error.message : "Could not open this PDF.");
      } finally {
        if (!cancelled) setPreparingSource(false);
      }
    };
    void loadSelectedPDF();
    return () => { cancelled = true; };
  }, [mode, selectedSource, selectedFile?.path, pdfSources[selectedSource]]);

  const openDocument = (file: PDFEntry, targetPage = 1, targetMarkId: string | null = null) => {
    setRecentPdfIds(current => [file.id, ...current.filter(id => id !== file.id)].slice(0, 12));
    setSelectedSource(file.id);
    setInitialMarkId(targetMarkId);
    setPageNumber(targetPage);
    setIsAddingPin(false);
    setDialog(null);
    setSourceError("");
    setUploadStatus("");
    setMode("study");
  };

  const exportOriginalPDF = async (file: PDFEntry) => {
    try {
      if (file.id.startsWith("native:")) {
        const saved = await exportNativeOriginalPdf(file.id.slice("native:".length), file.name);
        setUploadStatus(saved
          ? t("exportedOriginalPdf").replace("{name}", file.name)
          : t("originalPdfExportCancelled"));
        return;
      }
      if (!file.id.startsWith("local:")) {
        throw new Error("This PDF is not stored in the library.");
      }
      const stored = await loadLocalPDFs();
      const item = stored.find(pdf => "local:" + pdf.id === file.id);
      if (!item) throw new Error("The original PDF could not be found in browser storage.");
      const blob = item.originalBlob ?? item.blob;
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = file.name;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1500);
      setUploadStatus(t("exportedOriginalPdf").replace("{name}", file.name));
    } catch (error) {
      setUploadStatus(error instanceof Error ? error.message : t("couldNotExportOriginalPdf"));
    }
  };

  const removePDF = (file: PDFEntry) => {
    const canDelete = file.id.startsWith("native:") || file.id.startsWith("local:");
    if (!canDelete) {
      setUploadStatus(t("bundledPdfCannotDelete"));
      return;
    }
    setAppDialog({
      title: t("deletePdfTitle"),
      message: t("removePdfConfirm").replace("{name}", file.name),
      confirmLabel: t("removeFromLibrary"),
      cancelLabel: t("dialogCancel"),
      destructive: true,
      onConfirm: async () => {
        try {
          if (file.id.startsWith("native:")) {
            await deleteNativeDocument(file.id.slice("native:".length));
          } else {
            await deleteLocalPDF(file.id.slice("local:".length));
            localStorage.removeItem(pinStorageKey(file.path));
            localStorage.removeItem(pinCounterKey(file.path));
            localStorage.removeItem(markStorageKey(file.path));
            localStorage.removeItem(legacyAnnotationKey(file.path));
          }
          setPdfSources(current => { const next = { ...current }; delete next[file.id]; return next; });
          setPinsByFile(current => { const next = { ...current }; delete next[file.id]; return next; });
          setMarksByFile(current => { const next = { ...current }; delete next[file.id]; return next; });
          setFiles(current => current.filter(item => item.id !== file.id));
          setPdfFolderState(current => {
            const assignments = { ...current.assignments };
            delete assignments[file.id];
            return { ...current, assignments };
          });
          if (selectedSource === file.id) {
            setSelectedSource("");
            setMode("library");
          }
          setUploadStatus(t("removedPdfAndStudyData").replace("{name}", file.name));
        } catch (error) {
          setUploadStatus(error instanceof Error ? error.message : t("couldNotRemovePdf"));
        }
      }
    });
  };

  const openRenamePDF = (file: PDFEntry) => {
    setPdfRenameError("");
    setPdfRenameDialog({
      fileId: file.id,
      name: file.name.replace(/\.pdf$/i, "")
    });
  };

  const commitRenamePDF = async () => {
    if (!pdfRenameDialog || renamingPdf) return;
    const normalized = normalizePDFDisplayName(pdfRenameDialog.name);
    if (!normalized.ok) {
      setPdfRenameError(
        normalized.reason === "required" ? t("pdfNameRequired") :
        normalized.reason === "reserved" ? t("pdfNameReserved") : t("pdfNameInvalid")
      );
      return;
    }

    const file = files.find(item => item.id === pdfRenameDialog.fileId);
    if (!file) {
      setPdfRenameDialog(null);
      return;
    }
    if (file.name === normalized.name) {
      setPdfRenameDialog(null);
      return;
    }

    setRenamingPdf(true);
    setPdfRenameError("");
    try {
      if (file.id.startsWith("native:")) {
        await renameNativeDocument(file.id.slice("native:".length), normalized.name);
      } else if (file.id.startsWith("local:")) {
        await renameLocalPDF(file.id.slice("local:".length), normalized.name);
      } else {
        throw new Error(t("bundledPdfCannotRename"));
      }
      const rewriteReferenceLabels = (content: string) =>
        content.includes(file.id) ? updatePDFReferenceLabelInRichHtml(content, file.id, normalized.name) : content;
      const updatedNotes = notes.map(note => {
        const content = rewriteReferenceLabels(note.content);
        return content === note.content ? note : { ...note, content, updatedAt: Date.now() };
      });
      if (updatedNotes.some((note, index) => note !== notes[index])) saveStandaloneNotes(updatedNotes);
      for (const otherFile of files) {
        const currentPins = pinsByFile[otherFile.id] ?? [];
        let pinsChanged = false;
        const nextPins = currentPins.map(pin => {
          const noteContent = rewriteReferenceLabels(pin.noteContent || "");
          if (noteContent === pin.noteContent) return pin;
          pinsChanged = true;
          return { ...pin, noteContent, updatedAt: Date.now() };
        });
        const currentMarks = marksByFile[otherFile.id] ?? [];
        let marksChanged = false;
        const nextMarks = currentMarks.map(mark => {
          if (mark.type !== "text" || typeof mark.textHtml !== "string") return mark;
          const textHtml = rewriteReferenceLabels(mark.textHtml);
          if (textHtml === mark.textHtml) return mark;
          marksChanged = true;
          return { ...mark, textHtml, text: richHtmlToPlainText(textHtml), updatedAt: Date.now() };
        });
        if (pinsChanged || marksChanged) saveDocumentStudy(otherFile.id, nextPins, nextMarks);
      }
      setFiles(current => current.map(item =>
        item.id === file.id ? { ...item, name: normalized.name } : item
      ));
      setUploadStatus(t("pdfRenamed").replace("{name}", normalized.name));
      setPdfRenameDialog(null);
    } catch (error) {
      setPdfRenameError(error instanceof Error ? error.message : t("pdfRenameFailed"));
    } finally {
      setRenamingPdf(false);
    }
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
      noteContent: decoratePlainHashtags(draftContent, true),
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
    const input = event.currentTarget;
    const picked = Array.from(input.files ?? []).filter(file =>
      file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf")
    );
    if (!picked.length) {
      input.value = "";
      return;
    }

    setUploading(true);
    setUploadStatus("");
    const destinationFolderId = selectedPdfFolderId && selectedPdfFolderId !== UNFILED_FOLDER_ID
      ? selectedPdfFolderId
      : null;
    const additions: PDFEntry[] = [];
    const publishImportedPDFs = () => {
      if (!additions.length) return;
      setFiles(current => [...current, ...additions]);
      setPinsByFile(current => ({ ...current, ...emptyPins }));
      setMarksByFile(current => ({ ...current, ...emptyMarks }));
      if (destinationFolderId) {
        setPdfFolderState(current => {
          const assignments = { ...current.assignments };
          for (const item of additions) assignments[item.id] = destinationFolderId;
          return { ...current, assignments };
        });
      }
    };
    const emptyPins: Record<string, StudyPin[]> = {};
    const emptyMarks: Record<string, PDFMark[]> = {};
    let currentFileName = "";
    let currentStage = "reading the selected file";

    try {
      for (let index = 0; index < picked.length; index++) {
        const selectedFile = picked[index]!;
        currentFileName = selectedFile.name;
        currentStage = "reading the selected file";

        setUploadStatus(t("readingPdfDocument").replace("{name}", selectedFile.name).replace("{current}", String(index + 1)).replace("{total}", String(picked.length)));

        // Snapshot the user's selection immediately. A File obtained from the
        // picker may still be backed by a path on disk; later reads during
        // compatibility fallback or chunked saving must not depend on that path staying
        // available. Keep the input selection alive until this batch finishes.
        let sourceBuffer: ArrayBuffer;
        try {
          sourceBuffer = await selectedFile.arrayBuffer();
        } catch (cause) {
          const detail = cause instanceof Error ? cause.message : String(cause);
          throw new Error(
            "The selected file could not be read from its original location. " +
            "Make sure it is available locally (not an offline cloud placeholder), has not been moved, and try again. " + detail
          );
        }
        if (sourceBuffer.byteLength !== selectedFile.size) {
          throw new Error("The selected file could not be read completely. Select it again and retry.");
        }

        const sourceBytes = new Uint8Array(sourceBuffer);
        const header = new TextDecoder().decode(sourceBytes.subarray(0, 1024));
        if (!header.includes("%PDF-")) {
          throw new Error(selectedFile.name + " does not appear to be a valid PDF.");
        }

        // Use a memory-backed File for all later work. This avoids reopening the
        // original picker-backed file separately for rasterization and saving.
        const stableOriginal = new File([sourceBytes], selectedFile.name, {
          type: selectedFile.type || "application/pdf",
          lastModified: selectedFile.lastModified
        });

        currentStage = "saving the original PDF";
        setUploadStatus(t("savingOriginalPdf").replace("{name}", selectedFile.name));
        let entryId: string;
        if (isNativeDesktop()) {
          const saved = await saveNativeDocument(selectedFile.name, stableOriginal);
          entryId = "native:" + saved.id;
        } else {
          const id = uid();
          entryId = "local:" + id;
          await saveLocalPDF({
            id, name: selectedFile.name, blob: stableOriginal,
            readingCopyVersion: 0, addedAt: Date.now()
          });
        }

        additions.push({ id: entryId, path: entryId, name: selectedFile.name, addedAt: Date.now() });
        emptyPins[entryId] = [];
        emptyMarks[entryId] = [];
      }

      publishImportedPDFs();
      setUploadStatus(t("importedPdfSummary").replace("{count}", String(additions.length)));
      setDocumentQuery("");
    } catch (error) {
      publishImportedPDFs();
      const message = error instanceof Error ? error.message : "PDF import failed. Check the file and available storage.";
      const failure = t("pdfImportFailure")
        .replace("{stage}", currentStage === "saving the original PDF" ? t("savingOriginalPdfStage") : t("readingPdfStage"))
        .replace("{name}", currentFileName || "")
        .replace("{message}", message);
      setUploadStatus(additions.length
        ? t("partialPdfImportFailure").replace("{count}", String(additions.length)).replace("{failure}", failure)
        : t("noPdfImportFailure").replace("{failure}", failure));
    } finally {
      // Do not invalidate the picker-backed File handles before the app has
      // read and saved the selected documents. Clearing here still permits
      // selecting the same file again after the operation completes.
      input.value = "";
      setUploading(false);
    }
  };

  const exportLibraryBackup = async () => {
    if (!files.length && !notes.length) {
      setUploadStatus(t("emptyBackupLibrary"));
      return;
    }
    setBackupBusy(true);
    setUploadStatus(t("preparingLibraryBackup"));
    try {
      const archive = new JSZip();
      const browserPDFs = isNativeDesktop() ? [] : await loadLocalPDFs();
      const manifestDocuments: { folder: string; id: string; name: string; addedAt: number }[] = [];

      for (let index = 0; index < files.length; index++) {
        const file = files[index]!;
        let original: Blob;
        if (file.id.startsWith("native:")) {
          original = await readNativeDocumentPdf(file.id.slice("native:".length), "original");
        } else {
          const storedId = file.id.slice("local:".length);
          const stored = browserPDFs.find(item => item.id === storedId);
          if (!stored) throw new Error("Could not retrieve the original PDF for " + file.name + ".");
          original = stored.originalBlob ?? stored.blob;
        }

        const folder = "documents/" + String(index + 1).padStart(4, "0");
        const pins = pinsByFile[file.id] ?? [];
        const marks = marksByFile[file.id] ?? [];
        const nextNumber = Math.max(
          Number(localStorage.getItem(pinCounterKey(file.path))) || 1,
          nextPinNumber(pins)
        );
        archive.file(folder + "/original.pdf", original);
        archive.file(folder + "/study.json", JSON.stringify({
          pins,
          marks,
          nextPinNumber: nextNumber
        }, null, 2));
        manifestDocuments.push({ folder, id: file.id, name: file.name, addedAt: Date.now() });
        setUploadStatus(t("addingPdfToBackup").replace("{name}", file.name).replace("{current}", String(index + 1)).replace("{total}", String(files.length)));
      }

      archive.file("knowledge-notes.json", JSON.stringify(notes, null, 2));
      archive.file("pdf-folders.json", JSON.stringify(pdfFolderState, null, 2));
      archive.file("note-folders.json", JSON.stringify(noteFolderState, null, 2));
      archive.file("README.txt", [
        "SHIHAB BACKUP",
        "",
        "This file is a ZIP archive with a .studybackup extension.",
        "To inspect it outside Shihab, open it with 7-Zip or rename a copy to .zip and open it with your archive utility.",
        "To restore it, choose Import backup in Shihab and select this .studybackup or .zip file.",
        "",
        "CONTENTS",
        "- manifest.json: backup format version and document index.",
        "- documents/0001/original.pdf: the original PDF as imported.",
        "- The reader opens the original PDF directly. A compatible rasterized copy is prepared locally only when necessary.",
        "- documents/0001/study.json: numbered pins, pin notes, PDF annotations and next pin number.",
        "- knowledge-notes.json: standalone knowledge notes.",
        "- pdf-folders.json and note-folders.json: nested folders and item assignments.",
        "",
        "The documents folder repeats this structure for each PDF. Keep the complete archive together when restoring."
      ].join("\n"));
      archive.file("manifest.json", JSON.stringify({
        format: "study-lab-backup",
        version: 1,
        createdAt: new Date().toISOString(),
        documents: manifestDocuments,
        includesStandaloneNotes: true
      }, null, 2));

      const backup = await archive.generateAsync({
        type: "blob",
        compression: "DEFLATE",
        compressionOptions: { level: 5 }
      });

      if (isNativeDesktop()) {
        const saved = await writeNativeStudyBackup(backup);
        setUploadStatus(saved
          ? t("backupExportSuccess").replace("{count}", String(manifestDocuments.length))
          : t("backupExportCancelled"));
      } else {
        const url = URL.createObjectURL(backup);
        const anchor = document.createElement("a");
        anchor.href = url;
        anchor.download = "Shihab-Backup-" + new Date().toISOString().slice(0, 10) + ".studybackup";
        document.body.appendChild(anchor);
        anchor.click();
        anchor.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 1500);
        setUploadStatus(t("backupDownloaded").replace("{count}", String(manifestDocuments.length)));
      }
    } catch (error) {
      setUploadStatus(t("backupExportFailure").replace("{message}", error instanceof Error ? error.message : t("unknownError")));
    } finally {
      setBackupBusy(false);
    }
  };

  const importLibraryBackup = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const backupFile = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (!backupFile) return;
    setBackupBusy(true);
    setUploadStatus(t("readingLibraryBackup"));

    const importedFiles: PDFEntry[] = [];
    const importedPins: Record<string, StudyPin[]> = {};
    const importedMarks: Record<string, PDFMark[]> = {};
    let importedPdfFolders: FolderCollection | null = null;
    let importedNoteFolders: FolderCollection | null = null;
    let committed = false;

    try {
      const archive = await JSZip.loadAsync(backupFile);
      const manifestFile = archive.file("manifest.json");
      if (!manifestFile) throw new Error("This archive is missing its Shihab manifest.");
      const manifest = JSON.parse(await manifestFile.async("string")) as {
        format?: string;
        version?: number;
        documents?: { folder?: string; id?: string; name?: string; addedAt?: number }[];
      };
      if (manifest.format !== "study-lab-backup" || manifest.version !== 1 || !Array.isArray(manifest.documents)) {
        throw new Error("Unsupported or invalid Shihab backup format.");
      }

      const notesFile = archive.file("knowledge-notes.json");
      const backupNotes = notesFile
        ? sanitizeStandaloneNotes(JSON.parse(await notesFile.async("string")))
        : [];
      const pdfFoldersFile = archive.file("pdf-folders.json");
      const noteFoldersFile = archive.file("note-folders.json");
      const backupPdfFolders = sanitizeFolderCollection(pdfFoldersFile ? JSON.parse(await pdfFoldersFile.async("string")) : null);
      const backupNoteFolders = sanitizeFolderCollection(noteFoldersFile ? JSON.parse(await noteFoldersFile.async("string")) : null);
      if (!manifest.documents.length && !backupNotes.length) {
        throw new Error("The backup contains no documents or standalone notes.");
      }

      const noteIdMap = new Map(backupNotes.map(note => [note.id, uid()]));
      const pdfFolderIdMap = new Map(backupPdfFolders.folders.map(folder => [folder.id, uid()]));
      const noteFolderIdMap = new Map(backupNoteFolders.folders.map(folder => [folder.id, uid()]));
      const documentIdMap = new Map<string, string>();
      const pinIdMap = new Map<string, string>();

      type PreparedBackupDocument = {
        item: { folder: string; id: string; name: string; addedAt?: number };
        originalBytes: Uint8Array;
        pins: StudyPin[];
        marks: PDFMark[];
        nextPinNumber: number;
      };
      const preparedDocuments: PreparedBackupDocument[] = [];
      const seenFolders = new Set<string>();
      const seenDocumentIds = new Set<string>();
      const seenPinIds = new Set<string>();

      // Validate every archive entry before writing the first user file.
      for (const rawItem of manifest.documents) {
        const item = rawItem as PreparedBackupDocument["item"];
        if (!item.folder || !/^documents\/\d{4}$/.test(item.folder)
          || !item.name?.trim() || typeof item.id !== "string" || !item.id.trim()) {
          throw new Error("The backup contains an invalid document entry.");
        }
        if (seenFolders.has(item.folder) || seenDocumentIds.has(item.id)) {
          throw new Error("The backup contains duplicate document identifiers.");
        }
        seenFolders.add(item.folder);
        seenDocumentIds.add(item.id);

        const originalFile = archive.file(item.folder + "/original.pdf");
        const studyFile = archive.file(item.folder + "/study.json");
        if (!originalFile || !studyFile) {
          throw new Error("The backup is incomplete for " + item.name + ".");
        }
        const [originalBytes, studyText] = await Promise.all([
          originalFile.async("uint8array"),
          studyFile.async("string")
        ]);
        if (!new TextDecoder().decode(originalBytes.subarray(0, 1024)).includes("%PDF-")) {
          throw new Error("A PDF in the backup is invalid: " + item.name + ".");
        }

        const studyValue = JSON.parse(studyText) as { pins?: unknown; marks?: unknown; nextPinNumber?: number };
        if (!studyValue || typeof studyValue !== "object" || Array.isArray(studyValue)) {
          throw new Error("Study data is invalid for " + item.name + ".");
        }
        const pins = Array.isArray(studyValue.pins)
          ? studyValue.pins.filter((pin): pin is StudyPin => Boolean(
              pin && typeof pin === "object"
              && (pin as StudyPin).type === "pin"
              && typeof (pin as StudyPin).id === "string"
              && (pin as StudyPin).id.trim()
            ))
          : [];
        for (const pin of pins) {
          if (seenPinIds.has(pin.id)) {
            throw new Error("The backup contains duplicate numbered-pin identifiers.");
          }
          seenPinIds.add(pin.id);
          pinIdMap.set(pin.id, uid());
        }
        const marks = migratePDFMarks(studyValue.marks);
        preparedDocuments.push({
          item,
          originalBytes,
          pins,
          marks,
          nextPinNumber: Math.max(Math.floor(Number(studyValue.nextPinNumber) || 1), nextPinNumber(pins))
        });
      }

      importedPdfFolders = {
        folders: backupPdfFolders.folders.map(folder => ({
          ...folder,
          id: pdfFolderIdMap.get(folder.id)!,
          parentId: folder.parentId ? (pdfFolderIdMap.get(folder.parentId) ?? null) : null
        })),
        assignments: {}
      };
      importedNoteFolders = {
        folders: backupNoteFolders.folders.map(folder => ({
          ...folder,
          id: noteFolderIdMap.get(folder.id)!,
          parentId: folder.parentId ? (noteFolderIdMap.get(folder.parentId) ?? null) : null
        })),
        assignments: {}
      };

      for (let index = 0; index < preparedDocuments.length; index++) {
        const prepared = preparedDocuments[index]!;
        const originalBuffer = new ArrayBuffer(prepared.originalBytes.byteLength);
        new Uint8Array(originalBuffer).set(prepared.originalBytes);
        const original = new Blob([originalBuffer], { type: "application/pdf" });
        setUploadStatus(t("savingRestoredPdf").replace("{name}", prepared.item.name));

        let entryId: string;
        if (isNativeDesktop()) {
          const saved = await saveNativeDocument(prepared.item.name, original);
          entryId = "native:" + saved.id;
        } else {
          const id = uid();
          entryId = "local:" + id;
          await saveLocalPDF({
            id,
            name: prepared.item.name,
            blob: original,
            readingCopyVersion: 0,
            addedAt: Number(prepared.item.addedAt) || Date.now()
          });
        }
        importedFiles.push({ id: entryId, path: entryId, name: prepared.item.name, addedAt: Number(prepared.item.addedAt) || Date.now() });
        documentIdMap.set(prepared.item.id, entryId);
        setUploadStatus(t("restoringPdfProgress").replace("{name}", prepared.item.name).replace("{current}", String(index + 1)).replace("{total}", String(preparedDocuments.length)));
      }

      const remapContent = (value: string) => remapBackupReferenceIds(value || "", {
        noteIds: noteIdMap,
        pdfIds: documentIdMap,
        pinIds: pinIdMap
      });

      // Resolve forward references only after every new document and pin ID
      // is known. This includes promoted-pin links and embedded text notes.
      for (const prepared of preparedDocuments) {
        const entryId = documentIdMap.get(prepared.item.id);
        if (!entryId) throw new Error("Could not map a restored document identifier.");
        const pins = prepared.pins.map(pin => ({
          ...pin,
          id: pinIdMap.get(pin.id) || uid(),
          noteContent: remapContent(pin.noteContent || "")
        }));
        const marks = prepared.marks.map(mark => {
          if (mark.type !== "text" || typeof mark.textHtml !== "string") return mark;
          const textHtml = remapContent(mark.textHtml);
          return { ...mark, textHtml, text: richHtmlToPlainText(textHtml) };
        });
        const nextNumber = Math.max(prepared.nextPinNumber, nextPinNumber(pins));

        if (isNativeDesktop()) {
          await saveNativeStudyData(entryId.slice("native:".length), pins, marks, nextNumber);
        } else {
          localStorage.setItem(pinStorageKey(entryId), JSON.stringify(pins));
          localStorage.setItem(markStorageKey(entryId), JSON.stringify(marks));
        }
        localStorage.setItem(pinCounterKey(entryId), String(nextNumber));
        importedPins[entryId] = pins;
        importedMarks[entryId] = marks;

        const oldFolderId = backupPdfFolders.assignments[prepared.item.id];
        const mappedFolderId = oldFolderId ? pdfFolderIdMap.get(oldFolderId) : undefined;
        if (mappedFolderId && importedPdfFolders) importedPdfFolders.assignments[entryId] = mappedFolderId;
      }

      const restoredNotes = backupNotes.map(note => ({
        ...note,
        id: noteIdMap.get(note.id) || uid(),
        content: remapContent(note.content)
      }));
      for (const note of backupNotes) {
        const oldFolderId = backupNoteFolders.assignments[note.id];
        const mappedFolderId = oldFolderId ? noteFolderIdMap.get(oldFolderId) : undefined;
        const mappedNoteId = noteIdMap.get(note.id);
        if (mappedFolderId && mappedNoteId && importedNoteFolders) {
          importedNoteFolders.assignments[mappedNoteId] = mappedFolderId;
        }
      }

      if (restoredNotes.length) {
        // A long restore must not overwrite keystrokes made in the active note
        // while PDFs were being imported.
        if (selectedNoteIdRef.current) saveStandaloneNoteRef.current();
        const mergedNotes = [...notesRef.current, ...restoredNotes];
        if (isNativeDesktop()) await saveNativeNotes(mergedNotes);
        else localStorage.setItem(STANDALONE_NOTES_KEY, JSON.stringify(mergedNotes));
        notesRef.current = mergedNotes;
        setNotes(mergedNotes);
      }

      committed = true;
      if (importedNoteFolders && (importedNoteFolders.folders.length || Object.keys(importedNoteFolders.assignments).length)) {
        setNoteFolderState(current => mergeFolderCollections(current, importedNoteFolders!));
      }
      setUploadStatus(t("backupRestoreSuccess").replace("{documents}", String(importedFiles.length)).replace("{notes}", String(restoredNotes.length)));
      setDocumentQuery("");
    } catch (error) {
      const rollbackErrors: string[] = [];
      for (const file of [...importedFiles].reverse()) {
        try {
          if (file.id.startsWith("native:")) {
            await deleteNativeDocument(file.id.slice("native:".length));
          } else if (file.id.startsWith("local:")) {
            await deleteLocalPDF(file.id.slice("local:".length));
          }
        } catch (rollbackError) {
          rollbackErrors.push(file.name + ": " + (rollbackError instanceof Error ? rollbackError.message : String(rollbackError)));
        }
        localStorage.removeItem(pinStorageKey(file.path));
        localStorage.removeItem(markStorageKey(file.path));
        localStorage.removeItem(pinCounterKey(file.path));
      }
      importedFiles.length = 0;
      const failure = error instanceof Error ? error.message : String(error);
      const rollback = rollbackErrors.length
        ? " " + t("backupRollbackWarning").replace("{details}", rollbackErrors.join("; "))
        : "";
      setUploadStatus(t("backupRestoreFailure").replace("{message}", failure).replace("{rollback}", rollback));
    } finally {
      if (committed && importedFiles.length) {
        setFiles(current => [...current, ...importedFiles]);
        setPinsByFile(current => ({ ...current, ...importedPins }));
        setMarksByFile(current => ({ ...current, ...importedMarks }));
      }
      if (committed && importedPdfFolders && (importedPdfFolders.folders.length || Object.keys(importedPdfFolders.assignments).length)) {
        setPdfFolderState(current => mergeFolderCollections(current, importedPdfFolders!));
      }
      setBackupBusy(false);
    }
  };

  const openMarkSearchResult = (fileId: string, mark: PDFMark) => {
    const file = files.find(item => item.id === fileId);
    if (!file) return;
    openDocument(file, mark.page, mark.id);
  };

  const openSearchResult = (fileId: string, pin: StudyPin) => {
    const file = files.find(item => item.id === fileId);
    if (!file) return;
    openDocument(file, pin.page);
    openPinView(fileId, pin);
  };

  const openStandaloneNote = (noteId: string) => {
    if (selectedNoteIdRef.current && selectedNoteIdRef.current !== noteId) saveStandaloneNoteRef.current();
    const note = notesRef.current.find(item => item.id === noteId);
    if (!note) return;
    setSelectedNoteFolderId(noteFolderState.assignments[note.id] || UNFILED_FOLDER_ID);
    selectedNoteIdRef.current = note.id;
    noteDraftTitleRef.current = note.title;
    noteDraftContentRef.current = note.content;
    setSelectedNoteId(note.id);
    setNoteDraftTitle(note.title);
    setNoteDraftContent(note.content);
    setSelectedTag(null);
    setKnowledgeTab("notes");
    setMode("knowledge");
  };

  const createStandaloneNote = () => {
    if (selectedNoteIdRef.current) saveStandaloneNoteRef.current();
    const now = Date.now();
    const note: StudyNote = {
      id: uid(),
      title: t("untitledNote"),
      content: "<p></p>",
      createdAt: now,
      updatedAt: now
    };
    saveStandaloneNotes([...notesRef.current, note]);
    if (selectedNoteFolderId && selectedNoteFolderId !== UNFILED_FOLDER_ID) {
      setNoteFolderState(current => ({ ...current, assignments: { ...current.assignments, [note.id]: selectedNoteFolderId } }));
    }
    selectedNoteIdRef.current = note.id;
    noteDraftTitleRef.current = note.title;
    noteDraftContentRef.current = note.content;
    setSelectedNoteId(note.id);
    setNoteDraftTitle(note.title);
    setNoteDraftContent(note.content);
    setSelectedTag(null);
    setKnowledgeTab("notes");
    setMode("knowledge");
  };

  const createStandaloneNoteFromPin = () => {
    if (selectedNoteIdRef.current) saveStandaloneNoteRef.current();
    if (!dialog || !activePin) return;
    const file = files.find(item => item.id === dialog.fileId);
    if (!file) return;
    const now = Date.now();
    const pdfLabel = "[[" + file.name + "#p=" + activePin.page + "]]";
    const pinLabel = "[[" + file.name + "#pin=" + activePin.number + "]]";
    const sourceContent =
      '<p>' + escapeRichText(t("source")) + ': ' +
      '<span data-pdf-ref="' + escapeRichText(file.id) + '" data-pdf-name="' + escapeRichText(file.name) +
      '" data-pdf-page="' + activePin.page + '" data-pdf-label="' + escapeRichText(pdfLabel) + '">' + escapeRichText(pdfLabel) + '</span> · ' +
      '<span data-pin-ref="' + escapeRichText(activePin.id) + '" data-pin-file="' + escapeRichText(file.id) +
      '" data-pin-number="' + activePin.number + '" data-pin-file-name="' + escapeRichText(file.name) +
      '" data-pin-label="' + escapeRichText(pinLabel) + '">' + escapeRichText(pinLabel) + '</span></p><p></p>';
    const originalPinContent = activePin.noteContent.trim();
    const promotedContent = /<\/?[a-z][\s\S]*>/i.test(originalPinContent)
      ? originalPinContent
      : originalPinContent ? "<p>" + escapeRichText(originalPinContent) + "</p>" : "<p></p>";
    const note: StudyNote = {
      id: uid(),
      title: activePin.noteTitle.trim() || t("pinTitle").replace("{number}", String(activePin.number)),
      content: sourceContent + promotedContent, createdAt: now, updatedAt: now
    };
    saveStandaloneNotes([...notesRef.current, note]);
    if (selectedNoteFolderId && selectedNoteFolderId !== UNFILED_FOLDER_ID) {
      setNoteFolderState(current => ({ ...current, assignments: { ...current.assignments, [note.id]: selectedNoteFolderId } }));
    }
    setDialog(null);
    selectedNoteIdRef.current = note.id;
    noteDraftTitleRef.current = note.title;
    noteDraftContentRef.current = note.content;
    setSelectedNoteId(note.id);
    setNoteDraftTitle(note.title);
    setNoteDraftContent(note.content);
    setSelectedTag(null);
    setKnowledgeTab("notes");
    setShowNoteBacklinks(false);
    setMode("knowledge");
  };

  const exportStudyPacket = async (noteId: string) => {
    const note = notes.find(item => item.id === noteId);
    if (!note) return;
    const pdfTargets = extractPDFReferenceTargets(note.content);
    const pinIds = extractPinReferenceIds(note.content);
    const pdfLines = pdfTargets.map(target => {
      const file = files.find(item => item.id === target.fileId);
      return file ? "- " + file.name + (target.page ? " · page " + target.page : "") : null;
    }).filter((line): line is string => !!line);
    const pinLines = pinIds.map(pinId => {
      for (const file of files) {
        const pin = (pinsByFile[file.id] ?? []).find(item => item.id === pinId);
        if (!pin) continue;
        const quote = richHtmlToMarkdown(pin.noteContent || "").trim();
        return "- " + file.name + " · pin #" + pin.number + " · page " + pin.page +
          (pin.noteTitle ? " · " + pin.noteTitle : "") + (quote ? "\n  > " + quote.replace(/\n/g, "\n  > ") : "");
      }
      return null;
    }).filter((line): line is string => !!line);
    const packet = [
      "# " + note.title, "",
      richHtmlToMarkdown(note.content).trim(), "",
      "## Linked books and pages", "",
      ...(pdfLines.length ? pdfLines : ["- No linked books."]), "",
      "## Numbered pin citations", "",
      ...(pinLines.length ? pinLines : ["- No linked numbered pins."]), ""
    ].join("\n");
    const fileName = markdownFilename(note.title).replace(/\.md$/i, "-study-packet.md");
    try {
      if (isNativeDesktop()) {
        const saved = await writeNativeMarkdownExport(fileName, packet);
        setUploadStatus(saved ? t("studyPacketExported").replace("{name}", fileName) : t("markdownExportCancelled"));
      } else {
        const blob = new Blob([packet], { type: "text/markdown;charset=utf-8" });
        const url = URL.createObjectURL(blob);
        const anchor = document.createElement("a");
        anchor.href = url;
        anchor.download = fileName;
        document.body.appendChild(anchor);
        anchor.click();
        anchor.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 1500);
        setUploadStatus(t("studyPacketExported").replace("{name}", fileName));
      }
    } catch (error) {
      setUploadStatus(error instanceof Error ? "Study packet export failed: " + error.message : t("couldNotExportMarkdown"));
    }
  };

  const exportStandaloneNote = async (noteId: string) => {
    const note = notes.find(item => item.id === noteId);
    if (!note) return;
    const markdown = richHtmlToMarkdown(note.content);
    const fileName = markdownFilename(note.title);
    try {
      if (isNativeDesktop()) {
        const saved = await writeNativeMarkdownExport(fileName, markdown);
        setUploadStatus(saved ? t("markdownExported").replace("{name}", fileName) : t("markdownExportCancelled"));
      } else {
        const blob = new Blob([markdown], { type: "text/markdown;charset=utf-8" });
        const url = URL.createObjectURL(blob);
        const anchor = document.createElement("a");
        anchor.href = url;
        anchor.download = fileName;
        document.body.appendChild(anchor);
        anchor.click();
        anchor.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 1500);
        setUploadStatus(t("markdownExported").replace("{name}", fileName));
      }
    } catch (error) {
      setUploadStatus(error instanceof Error ? "Markdown export failed: " + error.message : t("couldNotExportMarkdown"));
    }
  };

  const saveStandaloneNote = (preserveEditorState = false) => {
    const activeNoteId = selectedNoteIdRef.current;
    if (!activeNoteId) return;
    const currentNotes = notesRef.current;
    const currentNote = currentNotes.find(note => note.id === activeNoteId);
    if (!currentNote) return;
    const currentDraftTitle = noteDraftTitleRef.current;
    const currentDraftContent = noteDraftContentRef.current;
    const nextTitle = currentDraftTitle.trim() || t("untitledNote");
    const nextContent = decoratePlainHashtags(currentDraftContent, true);
    if (currentNote.title === nextTitle && currentNote.content === nextContent) return;
    const now = Date.now();
    const previousTitle = currentNote.title || t("untitledNote");
    let next = currentNotes.map(note => note.id === activeNoteId
      ? { ...note, title: nextTitle, content: nextContent, updatedAt: now }
      : note);

    if (previousTitle !== nextTitle) {
      next = next.map(note => {
        const content = updateNoteReferenceLabelInRichHtml(note.content, activeNoteId, nextTitle);
        return content === note.content ? note : { ...note, content, updatedAt: now };
      });
      for (const file of files) {
        const currentPins = pinsByFile[file.id] ?? [];
        let pinsChanged = false;
        const nextPins = currentPins.map(pin => {
          const content = updateNoteReferenceLabelInRichHtml(pin.noteContent || "", activeNoteId, nextTitle);
          if (content !== pin.noteContent) { pinsChanged = true; return { ...pin, noteContent: content, updatedAt: now }; }
          return pin;
        });
        const currentMarks = marksByFile[file.id] ?? [];
        let marksChanged = false;
        const nextMarks = currentMarks.map(mark => {
          if (mark.type !== "text" || typeof mark.textHtml !== "string") return mark;
          const textHtml = updateNoteReferenceLabelInRichHtml(mark.textHtml, activeNoteId, nextTitle);
          if (textHtml !== mark.textHtml) { marksChanged = true; return { ...mark, textHtml, text: richHtmlToPlainText(textHtml), updatedAt: now }; }
          return mark;
        });
        if (pinsChanged || marksChanged) saveDocumentStudy(file.id, nextPins, nextMarks);
      }
    }

    saveStandaloneNotes(next);
    if (!preserveEditorState) {
      setNoteDraftTitle(nextTitle);
      const savedSelected = next.find(note => note.id === activeNoteId);
      if (savedSelected) {
        setNoteDraftContent(savedSelected.content);
        setNoteDraftTitle(savedSelected.title);
      }
    }
  };
  saveStandaloneNoteRef.current = saveStandaloneNote;

  // A note stays selected only while its editor is mounted. Leaving Notes for
  // Tags, Graph, Library or a PDF saves the latest draft and releases any
  // deferred remote snapshot refresh.
  useEffect(() => {
    if (mode === "knowledge" && knowledgeTab === "notes") return;
    const activeNoteId = selectedNoteIdRef.current;
    if (!activeNoteId) return;
    saveStandaloneNoteRef.current();
    selectedNoteIdRef.current = null;
    noteDraftTitleRef.current = "";
    noteDraftContentRef.current = "";
    setSelectedNoteId(null);
    setNoteDraftTitle("");
    setNoteDraftContent("");
  }, [mode, knowledgeTab]);

  // Notes are persisted while editing, not only when the explicit Save button
  // is pressed. This bounds the amount of work that can be lost on navigation.
  useEffect(() => {
    if (!selectedNoteId) return;
    const current = notesRef.current.find(note => note.id === selectedNoteId);
    const nextTitle = noteDraftTitle.trim() || t("untitledNote");
    if (!current || (current.title === nextTitle && current.content === noteDraftContent)) return;
    const timer = window.setTimeout(() => saveStandaloneNoteRef.current(), 450);
    return () => window.clearTimeout(timer);
  }, [selectedNoteId, noteDraftTitle, noteDraftContent, notes]);

  // Intercept native window close so queued note, pin and annotation writes are
  // flushed before the Tauri window is destroyed.
  useEffect(() => {
    if (!isNativeDesktop()) return;
    let active = true;
    let closing = false;
    let unlisten: (() => void) | undefined;
    void getCurrentWindow().onCloseRequested(async event => {
      if (closing) return;
      event.preventDefault();
      closing = true;
      try {
        saveStandaloneNoteRef.current();
        if (selectedNoteIdRef.current) saveStandaloneNoteRef.current(true);
        await flushNativeLibraryWrites();

        // A last local edit may still be inside the debounce window, or a
        // previous sync may have started before this close request. Drain it,
        // then run one final pass so closing Shihab does not silently discard
        // the most recent cloud backup opportunity.
        const storage = await getNativeStorageSettings();
        const driveSyncEnabled = storage.driveConnected && (
          storage.mode === "drive" || startupConfigRef.current.driveSyncEnabled
        );
        const inFlightSync = nativeDriveSyncPromiseRef.current;
        if (inFlightSync) {
          try { await inFlightSync; }
          catch (syncError) { console.warn("A previous Drive sync failed before close; retrying the final pass.", syncError); }
        }
        const hasPendingLocalChanges = autoDriveSyncQueuedRef.current;
        if (autoDriveSyncTimerRef.current !== null) {
          window.clearTimeout(autoDriveSyncTimerRef.current);
          autoDriveSyncTimerRef.current = null;
        }
        autoDriveSyncQueuedRef.current = false;
        if (driveSyncEnabled && hasPendingLocalChanges && navigator.onLine) {
          try {
            await setNativeDriveSyncPaused(false);
            await runNativeDriveSync();
          } catch (syncError) {
            // Local persistence has already completed. Do not trap the user
            // in the app because their network or Google session is unavailable.
            console.warn("The local library is safe, but its final Google Drive sync did not complete. Shihab will retry next time.", syncError);
          }
        }
        await getCurrentWindow().destroy();
      } catch (error) {
        closing = false;
        if (active) setUploadStatus("Shihab could not finish saving your latest changes. The window was kept open. " + (error instanceof Error ? error.message : String(error)));
      }
    }).then(dispose => {
      if (active) unlisten = dispose;
      else dispose();
    }).catch(error => {
      if (active) setUploadStatus("Window-close save protection could not be installed: " + (error instanceof Error ? error.message : String(error)));
    });
    return () => {
      active = false;
      unlisten?.();
    };
  }, []);

  const deleteStandaloneNote = () => {
    if (!selectedNoteId) return;
    setAppDialog({
      title: t("deleteNoteTitle"),
      message: t("deleteStandaloneConfirm"),
      confirmLabel: t("delete"),
      cancelLabel: t("dialogCancel"),
      destructive: true,
      onConfirm: () => {
        saveStandaloneNotes(notesRef.current.filter(note => note.id !== selectedNoteId));
        setNoteFolderState(current => {
          const assignments = { ...current.assignments };
          delete assignments[selectedNoteId];
          return { ...current, assignments };
        });
        setSelectedNoteId(null);
        setNoteDraftTitle("");
        setNoteDraftContent("");
      }
    });
  };

  const renameSelectedTag = () => {
    if (!selectedTag) return;
    // Flush a live editor draft before renaming text in persisted note titles/content.
    if (selectedNoteId) saveStandaloneNoteRef.current();
    const nextTag = tagRenameDraft.trim().replace(/^#+/, "");
    if (!/^[\p{L}\p{N}][\p{L}\p{N}\p{M}_/-]*$/u.test(nextTag)) {
      setUploadStatus(t("tagValidation"));
      return;
    }
    const currentLabel = knowledgeIndex.tags.find(item => item.normalized === selectedTag)?.tag || selectedTag;
    const nextNormalized = normalizeTag(nextTag);
    let changedSources = 0;

    for (const file of files) {
      const currentPins = pinsByFile[file.id] ?? [];
      let pinsChanged = false;
      const nextPins = currentPins.map(pin => {
        const content = renameHashtagInRichHtml(pin.noteContent || "", currentLabel, nextTag);
        const noteTitle = renameHashtagInPlainText(pin.noteTitle || "", currentLabel, nextTag);
        if (content !== pin.noteContent || noteTitle !== pin.noteTitle) {
          pinsChanged = true;
          changedSources++;
          return { ...pin, noteTitle, noteContent: content, updatedAt: Date.now() };
        }
        return pin;
      });

      const currentMarks = marksByFile[file.id] ?? [];
      let marksChanged = false;
      const nextMarks = currentMarks.map(mark => {
        if (mark.type !== "text") return mark;
        const nextHtml = typeof mark.textHtml === "string"
          ? renameHashtagInRichHtml(mark.textHtml, currentLabel, nextTag)
          : undefined;
        const nextText = renameHashtagInPlainText(mark.text || "", currentLabel, nextTag);
        if (nextHtml !== mark.textHtml || nextText !== mark.text) {
          marksChanged = true;
          changedSources++;
          return { ...mark, ...(nextHtml !== undefined ? { textHtml: nextHtml, text: richHtmlToPlainText(nextHtml) } : { text: nextText }), updatedAt: Date.now() };
        }
        return mark;
      });

      if (pinsChanged || marksChanged) saveDocumentStudy(file.id, nextPins, nextMarks);
    }

    const currentNotes = notesRef.current;
    const nextNotes = currentNotes.map(note => {
      const content = renameHashtagInRichHtml(note.content, currentLabel, nextTag);
      const title = renameHashtagInPlainText(note.title || "", currentLabel, nextTag);
      if (content !== note.content || title !== note.title) {
        changedSources++;
        return { ...note, title, content, updatedAt: Date.now() };
      }
      return note;
    });
    if (nextNotes.some((note, index) => note !== currentNotes[index])) {
      saveStandaloneNotes(nextNotes);
      const activeNote = selectedNoteId ? nextNotes.find(note => note.id === selectedNoteId) : undefined;
      if (activeNote) {
        setNoteDraftTitle(activeNote.title);
        setNoteDraftContent(activeNote.content);
      }
    }

    setSelectedTag(nextNormalized);
    setTagRenameDraft(nextTag);
    setUploadStatus(
      nextNormalized === selectedTag
        ? t("updatedTagDisplay").replace("{old}", currentLabel).replace("{next}", nextTag).replace("{count}", String(changedSources))
        : t("renamedTagAndMerged").replace("{old}", currentLabel).replace("{next}", nextTag).replace("{count}", String(changedSources))
    );
  };

  const openKnowledgeTag = (tag: string) => {
    if (selectedNoteIdRef.current) saveStandaloneNoteRef.current();
    setDialog(null);
    setSelectedTag(normalizeTag(tag));
    setKnowledgeQuery("");
    setKnowledgeTab("tags");
    setMode("knowledge");
  };

  const openGlobalSearchResult = (result: GlobalSearchResult) => {
    setGlobalSearchOpen(false);
    setGlobalSearchQuery("");
    if (result.kind === "pdf") {
      const file = files.find(item => item.id === result.fileId);
      if (file) openDocument(file);
      return;
    }
    if (result.kind === "note") { openStandaloneNote(result.noteId); return; }
    if (result.kind === "pin" && result.pinId) { openPinReference(result.pinId); return; }
    if (result.kind === "text") {
      const file = files.find(item => item.id === result.fileId);
      if (file) openDocument(file, result.page, result.markId ?? null);
      return;
    }
    if (result.kind === "tag") { openKnowledgeTag(result.tag); return; }
    if (result.kind === "folder") {
      if (result.scope === "pdf") {
        setMode("library");
        setSelectedPdfFolderId(result.folderId);
      } else {
        setMode("knowledge");
        setKnowledgeTab("notes");
        if (selectedNoteIdRef.current) saveStandaloneNoteRef.current();
        setSelectedNoteFolderId(result.folderId);
        setSelectedNoteId(null);
      }
    }
  };

  const toggleFavouritePdf = (fileId: string) => {
    setFavouritePdfIds(current => current.includes(fileId)
      ? current.filter(id => id !== fileId)
      : [fileId, ...current]);
  };

  useEffect(() => {
    const handleGlobalShortcut = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.key.toLowerCase() !== "k") return;
      if (isEditableKeyboardTarget(event.target, document.activeElement)) return;
      event.preventDefault();
      setGlobalSearchOpen(true);
    };
    window.addEventListener("keydown", handleGlobalShortcut);
    return () => window.removeEventListener("keydown", handleGlobalShortcut);
  }, []);

  const openPDFReference = (fileId: string, targetPage?: number) => {
    const file = files.find(item => item.id === fileId);
    if (!file) return;
    const safePage = Number.isSafeInteger(targetPage) && (targetPage ?? 0) > 0 ? targetPage! : 1;
    openDocument(file, safePage);
  };

  const openKnowledgeBacklink = (backlink: KnowledgeBacklink) => {
    if (backlink.type === "note" && backlink.noteId) {
      openStandaloneNote(backlink.noteId);
      return;
    }
    if (backlink.fileId && backlink.pinId) {
      const file = files.find(item => item.id === backlink.fileId);
      const pin = (pinsByFile[backlink.fileId] ?? []).find(item => item.id === backlink.pinId);
      if (file && pin) {
        openDocument(file, pin.page);
        openPinView(file.id, pin);
        return;
      }
    }
    if (backlink.fileId) {
      const file = files.find(item => item.id === backlink.fileId);
      if (file) openDocument(file, backlink.page || 1, backlink.markId ?? null);
    }
  };

  const openPinReference = (pinId: string) => {
    for (const file of files) {
      const pin = (pinsByFile[file.id] ?? []).find(item => item.id === pinId);
      if (pin) {
        openDocument(file, pin.page);
        openPinView(file.id, pin);
        return;
      }
    }
  };

  const openTagOccurrence = (occurrence: TagOccurrence) => {
    if (occurrence.type === "note" && occurrence.noteId) { openStandaloneNote(occurrence.noteId); return; }
    const file = files.find(item => item.id === occurrence.fileId);
    if (!file) return;
    if (occurrence.type === "pin" && occurrence.pinId) {
      const pin = (pinsByFile[file.id] ?? []).find(item => item.id === occurrence.pinId);
      if (pin) {
        openDocument(file, occurrence.page);
        openPinView(file.id, pin);
        return;
      }
    }
    openDocument(file, occurrence.page, occurrence.type === "text" ? occurrence.markId ?? null : null);
  };

  const openKnowledgeNode = (node: KnowledgeNode) => {
    if (selectedNoteIdRef.current && !(node.type === "note" && node.noteId === selectedNoteIdRef.current)) saveStandaloneNoteRef.current();
    if (node.type === "tag" && node.tag) { openKnowledgeTag(node.tag); return; }
    if (node.type === "note" && node.noteId) { openStandaloneNote(node.noteId); return; }
    if (isKnowledgeFolderNode(node) && node.folderId && node.folderScope) {
      if (node.folderScope === "pdf") {
        setMode("library");
        setSelectedPdfFolderId(node.folderId);
        setSelectedSource("");
      } else {
        setMode("knowledge");
        setKnowledgeTab("notes");
        setSelectedNoteFolderId(node.folderId);
        setSelectedNoteId(null);
      }
      return;
    }
    const file = files.find(item => item.id === node.fileId);
    if (!file) return;
    if (node.type === "pin" && node.pinId) {
      const pin = (pinsByFile[file.id] ?? []).find(item => item.id === node.pinId);
      if (pin) {
        openDocument(file, node.page || pin.page);
        openPinView(file.id, pin);
        return;
      }
    }
    openDocument(file, node.page || 1, node.type === "text" ? node.markId ?? null : null);
  };

  const closeDialog = () => setDialog(null);

  const activeMenuFile = activeActionMenu?.kind === "pdf"
    ? files.find(file => file.id === activeActionMenu.id) ?? null
    : null;
  const activeMenuPdfFolder = activeActionMenu?.kind === "pdf-folder"
    ? pdfFolderState.folders.find(folder => folder.id === activeActionMenu.id) ?? null
    : null;
  const activeMenuNoteFolder = activeActionMenu?.kind === "note-folder"
    ? noteFolderState.folders.find(folder => folder.id === activeActionMenu.id) ?? null
    : null;
  const activeMenuNote = activeActionMenu?.kind === "note"
    ? notes.find(note => note.id === activeActionMenu.id) ?? null
    : null;
  const searchShortcutLabel = typeof navigator !== "undefined" && /(Mac|iPhone|iPad)/i.test(navigator.platform) ? "⌘K" : "Ctrl+K";

  return (
    <main className="app-shell" dir={getTextDirection(language)}>
      {nativeStorageSettings?.driveConnected &&
        (nativeStorageSettings.mode === "drive" || startupConfig.driveSyncEnabled) &&
        (driveSyncRunning || autoDriveSyncPending || Boolean(driveError)) && (
          <div className={driveError ? "drive-global-sync-status error" : "drive-global-sync-status"} role="status" aria-live="polite">
            <Cloud size={14}/>
            <span>{driveError || (driveSyncRunning ? t("driveSyncing") : t("driveSyncPendingShort"))}</span>
            {driveError && <button type="button" onClick={() => void openSettings()}>{t("settingsButton")}</button>}
          </div>
        )}
      {globalSearchOpen && (
        <div className="global-search-backdrop" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) setGlobalSearchOpen(false); }}>
          <section className="global-search-dialog" role="dialog" aria-modal="true" aria-label={t("globalSearchDialogLabel")}>
            <div className="global-search-input-row"><Search size={18}/><input autoFocus value={globalSearchQuery} onChange={event => setGlobalSearchQuery(event.target.value)} onKeyDown={event => { if (event.key === "Escape") setGlobalSearchOpen(false); }} placeholder={t("globalSearchPlaceholder")}/><kbd>Esc</kbd><button type="button" onClick={() => setGlobalSearchOpen(false)} aria-label="Close search"><X size={16}/></button></div>
            <div className="global-search-results">
              {!globalSearchQuery.trim() ? <p>{t("globalSearchHelp")}</p> : globalSearchResults.length ? globalSearchResults.map(result => {
                const sourceFileName = "fileId" in result ? files.find(file => file.id === result.fileId)?.name || "" : "";
                const count = Number(result.detail.match(/^\d+/)?.[0] || 0);
                const detail = result.kind === "folder" ? t(result.scope === "pdf" ? "pdfFolderSearchResult" : "noteFolderSearchResult")
                  : result.kind === "pdf" ? t("globalSearchPdfSource")
                  : result.kind === "note" ? t("standaloneNote")
                  : result.kind === "pin" ? sourceFileName + " · " + t("page") + " " + result.page + " · " + t("numberedPin")
                  : result.kind === "text" ? sourceFileName + " · " + t("page") + " " + result.page + " · " + t("globalSearchTextAnnotation")
                  : t("taggedOccurrences").replace("{count}", String(count)).replace("(s)", count === 1 ? "" : "s");
                return <button type="button" key={result.id} onClick={() => openGlobalSearchResult(result)}><span><strong>{result.title}</strong><small>{detail}</small></span><ArrowRight size={15}/></button>;
              }) : <p>{t("globalSearchNoResults")}</p>}
            </div>
            <footer>{t("globalSearchFooter")}</footer>
          </section>
        </div>
      )}
      {mode === "knowledge" && (
        <section className={knowledgeTab === "notes" ? "knowledge-page knowledge-page-notes" : knowledgeTab === "graph" ? "knowledge-page knowledge-page-graph" : "knowledge-page"}>
          <header className="knowledge-header">
            <button type="button" className="knowledge-back-button" onClick={() => { saveStandaloneNoteRef.current(); setMode("library"); setSelectedTag(null); }}>
              <ArrowLeft size={16}/> {t("library")}
            </button>
            <div className="knowledge-heading-copy">
              <span>{t("knowledgeEyebrow")}</span>
              <h1>{t("knowledgeTitle")}</h1>
              <p>{t("knowledgeDescription")}</p>
            </div>
            <div className="knowledge-header-actions">
              <button type="button" className="global-search-button" onClick={() => setGlobalSearchOpen(true)} title={t("globalSearch") + " · " + searchShortcutLabel}><Search size={15}/><span>{t("globalSearch")}</span></button>
              <LanguageSwitcher language={language} onChange={setLanguage}/>
              {isNativeDesktop() && <button type="button" className="settings-button" onClick={() => void openSettings()} title={t("settingsButton")} aria-label={t("settingsButton")}><Settings size={16}/></button>}
            </div>
            <div className="knowledge-header-stats">
              <div><strong>{knowledgeIndex.tags.length}</strong><span>{t("tags")}</span></div>
              <div><strong>{knowledgeIndex.sources.length}</strong><span>{t("notesAndSnippets")}</span></div>
              <div><strong>{knowledgeGraph.edges.length}</strong><span>{t("connections")}</span></div>
            </div>
          </header>

          <div className="knowledge-tabs" role="tablist" aria-label={t("knowledgeViews")}>
            <button type="button" role="tab" aria-selected={knowledgeTab === "tags"}
              className={knowledgeTab === "tags" ? "knowledge-tab active" : "knowledge-tab"}
              onClick={() => { if (selectedNoteIdRef.current) saveStandaloneNoteRef.current(); setKnowledgeTab("tags"); }}><Tags size={15}/> {t("tagsAndBacklinks")}</button>
            <button type="button" role="tab" aria-selected={knowledgeTab === "graph"}
              className={knowledgeTab === "graph" ? "knowledge-tab active" : "knowledge-tab"}
              onClick={() => { if (selectedNoteIdRef.current) saveStandaloneNoteRef.current(); setKnowledgeTab("graph"); }}><Network size={15}/> {t("graphView")}</button>
            <button type="button" role="tab" aria-selected={knowledgeTab === "notes"}
              className={knowledgeTab === "notes" ? "knowledge-tab active" : "knowledge-tab"}
              onClick={() => setKnowledgeTab("notes")}><BookOpen size={15}/> {t("notes")} <span>{notes.length}</span></button>
          </div>

          {knowledgeTab === "tags" ? (
            <section className="knowledge-browser">
              <div className="search-field knowledge-search">
                <Search size={16}/>
                <input value={knowledgeQuery} onChange={event => setKnowledgeQuery(event.target.value)} placeholder={t("searchTagConcept")}/>
                {knowledgeQuery && <button type="button" onClick={() => setKnowledgeQuery("")} aria-label={t("clearSearch")}><X size={14}/></button>}
              </div>
              {selectedTag ? (
                <div className="knowledge-tag-detail">
                  <div className="knowledge-detail-heading">
                    <button type="button" className="quiet-button" onClick={() => setSelectedTag(null)}><ArrowLeft size={14}/> {t("allTags")}</button>
                    <div className="knowledge-tag-heading-copy"><span className="knowledge-eyebrow">{t("tagMatches").replace("{count}", String(selectedTagOccurrences.length))}</span><h2>#{knowledgeIndex.tags.find(item => item.normalized === selectedTag)?.tag || selectedTag}</h2></div>
                    <div className="knowledge-tag-rename">
                      <input aria-label={t("renameTagLabel")} value={tagRenameDraft} onChange={event => setTagRenameDraft(event.target.value)} onKeyDown={event => { if (event.key === "Enter") renameSelectedTag(); }} placeholder={t("newTagName")}/>
                      <button type="button" className="quiet-button" onClick={renameSelectedTag}>{t("renameMerge")}</button>
                    </div>
                  </div>
                  {selectedTagOccurrences.length ? (
                    <div className="knowledge-occurrence-list">
                      {selectedTagOccurrences.map((occurrence, index) => (
                        <button type="button" key={occurrence.id + ":" + index} className="knowledge-occurrence-card" onClick={() => openTagOccurrence(occurrence)}>
                          <span className={"knowledge-source-icon " + occurrence.type}>
                            {occurrence.type === "pin" ? <MapPin size={16}/> : occurrence.type === "note" ? <BookOpen size={16}/> : <Type size={16}/>}
                          </span>
                          <span className="knowledge-occurrence-copy">
                            <strong>{occurrence.title}</strong>
                            <small>{occurrence.type === "note" ? t("standaloneNote") : occurrence.fileName + " · " + t("page") + " " + occurrence.page + " · " + (occurrence.type === "pin" ? t("numberedPin") : t("pdfTextSnippet"))}</small>
                            <span>{occurrence.snippet}</span>
                          </span>
                          <ArrowRight size={16}/>
                        </button>
                      ))}
                    </div>
                  ) : <div className="empty-state">{t("noTagSources")}</div>}
                </div>
              ) : (
                <>
                  <div className="knowledge-section-heading">
                    <div><h2>{t("tagsInLibrary")}</h2><p>{t("hashtagIndexDescription")}</p></div>
                    <span>{t("shownCount").replace("{count}", String(filteredKnowledgeTags.length))}</span>
                  </div>
                  {filteredKnowledgeTags.length ? (
                    <div className="knowledge-tag-grid">
                      {filteredKnowledgeTags.map(item => (
                        <button type="button" key={item.normalized} className="knowledge-tag-card" onClick={() => setSelectedTag(item.normalized)}>
                          <span className="knowledge-tag-card-name">#{item.tag}</span>
                          <span>{t("mentionCount").replace("{count}", String(item.count)).replace("{plural}", item.count === 1 ? "" : "s")}</span>
                        </button>
                      ))}
                    </div>
                  ) : <div className="empty-state">{knowledgeIndex.tags.length ? t("noTagSearchMatch") : t("noHashtagsYet")}</div>}
                </>
              )}
            </section>
          ) : knowledgeTab === "graph" ? (
            <KnowledgeGraph language={language} data={knowledgeGraph} colours={graphColours} onColoursChange={setGraphColours} onOpenNode={openKnowledgeNode}/>
          ) : (
            <section className="knowledge-notes-layout">
              <aside className="knowledge-notes-sidebar">
                <div className="knowledge-notes-sidebar-heading">
                  <div><h2>{t("standaloneNotes")}</h2><p>{t("standaloneNotesDescription")}</p></div>
                  <button type="button" className="primary-button" onClick={createStandaloneNote}><Plus size={14}/> {t("newNote")}</button>
                </div>
                                <div className="folder-browser note-folder-browser" aria-label={t("standaloneNoteFolders")}>
                  <div className="folder-browser-toolbar">
                    <button
                      type="button"
                      className="folder-collapse-toggle"
                      aria-label={t("folders")}
                      aria-expanded={noteFoldersExpanded}
                      aria-controls="standalone-note-folder-options"
                      title={t("folders")}
                      onClick={() => setNoteFoldersExpanded(expanded => !expanded)}
                    ><ChevronDown size={15}/></button>
                    <div><strong>{t("folders")}</strong><small>{t("organiseNotes")}</small></div>
                    <button type="button" className="quiet-button" onClick={createNoteFolder}><Plus size={13}/> {t("new")}</button>
                  </div>
                  <div className="folder-navigation">
                    <button type="button" className={selectedNoteFolderId === null ? "active" : ""} onClick={() => { if (selectedNoteIdRef.current) saveStandaloneNoteRef.current(); setSelectedNoteFolderId(null); setSelectedNoteId(null); }}>{t("allNotes")}</button>
                    {selectedNoteFolderId === UNFILED_FOLDER_ID && <button type="button" className="active" onClick={() => { if (selectedNoteIdRef.current) saveStandaloneNoteRef.current(); setSelectedNoteFolderId(UNFILED_FOLDER_ID); setSelectedNoteId(null); }}>{t("unfiled")}</button>}
                    {getFolderPath(noteFolderState.folders, selectedNoteFolderId === UNFILED_FOLDER_ID ? null : selectedNoteFolderId).map(folder => (
                      <React.Fragment key={folder.id}><span>/</span><button type="button" className={selectedNoteFolderId === folder.id ? "active" : ""} onClick={() => { if (selectedNoteIdRef.current) saveStandaloneNoteRef.current(); setSelectedNoteFolderId(folder.id); setSelectedNoteId(null); }}>{folder.name}</button></React.Fragment>
                    ))}
                    <button type="button" className="folder-unfiled-link" onClick={() => { if (selectedNoteIdRef.current) saveStandaloneNoteRef.current(); setSelectedNoteFolderId(UNFILED_FOLDER_ID); setSelectedNoteId(null); }}>
                      {t("unfiledCount").replace("{count}", String(notes.filter(note => !noteFolderState.assignments[note.id]).length))}
                    </button>
                  </div>
                  {noteFoldersExpanded && visibleNoteFolders.length > 0 && (
                    <div id="standalone-note-folder-options" className="folder-card-grid note-folder-card-grid">
                      {visibleNoteFolderCards.map(folder => (
                        <article key={folder.id} className="folder-card">
                          <button type="button" className="folder-card-open" onClick={() => { if (selectedNoteIdRef.current) saveStandaloneNoteRef.current(); setSelectedNoteFolderId(folder.id); setSelectedNoteId(null); }}>
                            <FolderOpen size={16}/><strong>{folder.name}</strong>
                            <small>{t("subfolderCount").replace("{notes}", String(notes.filter(note => noteFolderState.assignments[note.id] === folder.id).length)).replace("{folders}", String(noteFolderState.folders.filter(item => item.parentId === folder.id).length))}</small>
                          </button>
                          <button
                            ref={element => {
                              const key = "note-folder:" + folder.id;
                              if (element) actionMenuTriggerRefs.current.set(key, element);
                              else actionMenuTriggerRefs.current.delete(key);
                            }}
                            type="button"
                            className="action-menu-trigger folder-card-actions-trigger"
                            data-global-action-menu-trigger
                            aria-haspopup="menu"
                            aria-expanded={activeActionMenu?.kind === "note-folder" && activeActionMenu.id === folder.id}
                            aria-label={t("folderActions") + ": " + folder.name}
                            title={t("folderActions")}
                            onClick={() => setActiveActionMenu(current =>
                              current?.kind === "note-folder" && current.id === folder.id ? null : { kind: "note-folder", id: folder.id }
                            )}>
                            <MoreVertical size={14}/>
                          </button>
                        </article>
                      ))}
                    </div>
                  )}
                  {noteFoldersExpanded && visibleNoteFolders.length > visibleNoteFolderCards.length && <button type="button" className="library-show-more" onClick={() => setNoteFolderVisibleLimit(value => value + 40)}>{t("showMoreLibraryItems").replace("{count}", String(visibleNoteFolders.length - visibleNoteFolderCards.length))}</button>}
                </div>
                <div className="knowledge-search-controls">
                  <div className="search-field knowledge-search">
                    <Search size={15}/>
                    <input value={knowledgeQuery} onChange={event => setKnowledgeQuery(event.target.value)} placeholder={t("searchStandaloneNotes")}/>
                    {knowledgeQuery && <button type="button" onClick={() => setKnowledgeQuery("")} aria-label={t("clearNoteSearch")}><X size={14}/></button>}
                  </div>
                  <select className="library-sort-select" aria-label={t("sortNotes")} value={noteSortMode} onChange={event => setNoteSortMode(event.target.value as NoteSortMode)}>
                    <option value="updated">{t("sortUpdatedRecently")}</option>
                    <option value="title">{t("sortTitle")}</option>
                  </select>
                </div>
                <div className="knowledge-note-list">
                  {visibleNotes.map(note => (
                    <div className="knowledge-note-row" key={note.id}>
                      <button type="button"
                        className={selectedNoteId === note.id ? "knowledge-note-list-item active" : "knowledge-note-list-item"}
                        onClick={() => openStandaloneNote(note.id)}>
                        <strong>{note.title || t("untitledNote")}</strong>
                        <span>{legacyHtmlToText(note.content).slice(0, 110) || t("noContent")}</span>
                        <small>{t("updated")} {new Date(note.updatedAt).toLocaleDateString(language === "ar" ? "ar" : "en")}</small>
                      </button>
                      <button
                        ref={element => {
                          const key = "note:" + note.id;
                          if (element) actionMenuTriggerRefs.current.set(key, element);
                          else actionMenuTriggerRefs.current.delete(key);
                        }}
                        type="button"
                        className="action-menu-trigger knowledge-note-menu-trigger"
                        data-global-action-menu-trigger
                        aria-haspopup="menu"
                        aria-expanded={activeActionMenu?.kind === "note" && activeActionMenu.id === note.id}
                        aria-label={t("noteActions") + ": " + note.title}
                        title={t("noteActions")}
                        onClick={() => setActiveActionMenu(current =>
                          current?.kind === "note" && current.id === note.id ? null : { kind: "note", id: note.id }
                        )}>
                        <MoreVertical size={14}/>
                      </button>
                    </div>
                  ))}
                  {!filteredStandaloneNotes.length && <div className="empty-state compact">{notes.length ? t("noNotesInFolderMatch") : t("noStandaloneNotes")}</div>}
                  {filteredStandaloneNotes.length > visibleNotes.length && <button type="button" className="library-show-more" onClick={() => setNoteVisibleLimit(value => value + 60)}>{t("showMoreLibraryItems").replace("{count}", String(filteredStandaloneNotes.length - visibleNotes.length))}</button>}
                </div>
              </aside>
              <main className={selectedNoteId && notes.some(note => note.id === selectedNoteId)
                  ? "knowledge-note-editor knowledge-note-editor-active"
                  : "knowledge-note-editor"}>
                {selectedNoteId && notes.some(note => note.id === selectedNoteId) ? (
                  <>
                    <div className="knowledge-note-editor-heading">
                      <div><span className="knowledge-eyebrow">{t("standaloneKnowledgeNote")}</span><p>{t("noteLinkInstructions")}</p></div>
                      <div className="knowledge-note-header-actions">
                        <button type="button" className="quiet-button" onClick={() => void exportStandaloneNote(selectedNoteId)}><Download size={13}/> {t("exportMarkdown")}</button>
                        <button type="button" className="quiet-button" onClick={() => void exportStudyPacket(selectedNoteId)}><Network size={13}/> {t("exportStudyPacket")}</button>
                        <button type="button" className="quiet-button" onClick={() => setShowNoteBacklinks(value => !value)} aria-expanded={showNoteBacklinks}>
                          <Link2 size={13}/> {t("noteBacklinksHeading").replace("{count}", String(selectedNoteBacklinks.length))}
                        </button>
                        <button type="button" className="danger-text-button" onClick={deleteStandaloneNote}><Trash2 size={14}/> {t("delete")}</button>
                      </div>
                    </div>
                    {showNoteBacklinks && (
                      <aside className="knowledge-backlinks-panel">
                        <strong>{selectedNoteBacklinks.length ? t("noteBacklinksHeading").replace("{count}", String(selectedNoteBacklinks.length)) : t("noBacklinks")}</strong>
                        {selectedNoteBacklinks.map(backlink => (
                          <button key={backlink.id} type="button" onClick={() => openKnowledgeBacklink(backlink)}>
                            <span>{backlink.title}</span><small>{backlink.description}</small>
                          </button>
                        ))}
                      </aside>
                    )}
                    <div className="knowledge-note-citation-summary">
                      {t("noteCitesSummary").replace("{pdfs}", String(draftPDFCitationCount)).replace("{pins}", String(draftPinCitationCount))}
                    </div>
                    <input className="knowledge-note-title-input" value={noteDraftTitle} onChange={event => updateNoteDraftTitle(event.target.value)} onBlur={() => saveStandaloneNoteRef.current()} placeholder={t("noteTitle")}/>
                    <RichTextEditor language={language} value={noteDraftContent} editable={true} onChange={updateNoteDraftContent} onEditFinished={() => saveStandaloneNoteRef.current()}
                      placeholder={t("developNote")} className="knowledge-standalone-editor"
                      pinOptions={pinReferenceOptions} noteOptions={noteReferenceOptions} pdfOptions={pdfReferenceOptions}
                      onOpenTag={openKnowledgeTag} onNavigatePinReference={openPinReference}
                      onNavigateNote={openStandaloneNote} onNavigatePDFReference={openPDFReference} tagOptions={knowledgeIndex.tags}/>
                    <div className="knowledge-note-editor-actions">
                      <span>{t("changesSavedOnSave")}</span>
                      <button type="button" className="primary-button" onClick={() => saveStandaloneNote()}><Save size={14}/> {t("saveNote")}</button>
                    </div>
                  </>
                ) : (
                  <div className="knowledge-note-empty">
                    <BookOpen size={28}/>
                    <h2>{t("yourNotesConnected")}</h2>
                    <p>{t("connectedNotesDescription")}</p>
                    <button type="button" className="primary-button" onClick={createStandaloneNote}><Plus size={14}/> {t("createFirstNote")}</button>
                  </div>
                )}
              </main>
            </section>
          )}
        </section>
      )}

      {mode === "library" && (
        isNativeDesktop() && !libraryRoot ? (
          <section className="library-page library-setup-page">
            <header className="library-header">
              <div className="library-brand">
                <div className="brand-mark"><img src="/favicon/logo.png" alt="" /></div>
                <div className="brand-copy"><h1>{language === "ar" ? "شهاب" : "Shihab"}</h1><p>{t("setupTagline")}</p></div>
              </div>
              <div className="library-header-actions">
                <LanguageSwitcher language={language} onChange={setLanguage}/>
              </div>
            </header>
            <section className="library-setup-card library-setup-card-wide">
              <div className="library-setup-intro">
                <span className="dashboard-eyebrow">{t("storageHeading")}</span>
                <h2>{t("setupTitle")}</h2>
                <p>{t("setupDescription")}</p>
              </div>
              <div className="library-setup-storage-grid">
                <article className="library-storage-choice">
                  <div className="library-storage-choice-copy">
                    <FolderOpen size={28}/>
                    <h3>{t("localStorageTitle")}</h3>
                    <p>{t("localStorageDescription")}</p>
                  </div>
                  <button type="button" className="primary-button" onClick={() => void createOrOpenLibrary()} disabled={choosingLibrary}>
                    <FolderOpen size={16}/>{choosingLibrary ? t("preparingLibrary") : t("chooseLocalFolder")}
                  </button>
                </article>
                <article className="library-storage-choice">
                  <div className="library-storage-choice-copy">
                    <Cloud size={28}/>
                    <h3>{t("driveStorageTitle")}</h3>
                    <p>{t("driveStorageDescription")}</p>
                  </div>
                  <button type="button" className="primary-button" onClick={() => void startGoogleDriveSetup()} disabled={!nativeStorageSettings?.driveConfigured || driveBusy || choosingLibrary}>
                    <Cloud size={16}/>{driveBusy ? t("driveConnecting") : t("driveStartSetup")}
                  </button>
                  <p className="library-storage-note">{t("driveOfflineCacheSetup")}</p>
                  {nativeStorageSettings && !nativeStorageSettings.driveConfigured && <p className="library-setup-error" role="status">{t("driveNotReady")}</p>}
                </article>
              </div>
              <p className="library-setup-privacy">{t("localPrivacy")}</p>
              {librarySetupError && <p className="library-setup-error" role="alert">{librarySetupError}</p>}
              {driveError && <p className="library-setup-error" role="alert">{driveError}</p>}
            </section>
          </section>
        ) : (
        <section className="library-page">
          <header className="library-header">
            <div className="library-brand">
              <div className="brand-mark"><img src="/favicon/logo.png" alt="" /></div>
              <div className="brand-copy">
                <h1>{language === "ar" ? "شهاب" : "Shihab"}</h1>
                <p>{t("dashboardTagline")}</p>
              </div>
            </div>
            <div className="library-header-actions">
              <button type="button" className="global-search-button" onClick={() => setGlobalSearchOpen(true)} title={t("globalSearch") + " · " + searchShortcutLabel}><Search size={15}/><span>{t("globalSearch")}</span></button>
              <LanguageSwitcher language={language} onChange={setLanguage}/>
              {isNativeDesktop() && (
                <div className={driveSyncRunning ? "drive-sync-slot is-active" : "drive-sync-slot is-inactive"} aria-hidden={!driveSyncRunning}>
                  {driveSyncRunning && (
                    <span className="drive-sync-indicator" role="status" title={driveSyncProgress?.currentFile || "Google Drive synchronization"}>
                      <i/>
                      <span>{driveSyncProgress ? driveProgressPhaseLabel(driveSyncProgress.phase) : "Syncing with Drive"}</span>
                      {driveSyncProgress && driveSyncProgress.totalFiles > 0 && (
                        <small>{driveSyncProgress.completedFiles}/{driveSyncProgress.totalFiles}</small>
                      )}
                    </span>
                  )}
                </div>
              )}
              {isNativeDesktop() && <button type="button" className="settings-button" onClick={() => void openSettings()} title={t("settingsButton")} aria-label={t("settingsButton")}><Settings size={16}/></button>}
              <div className="library-header-file-actions" aria-label={t("backupExportTitle")}>
                <label className="upload-button">
                  <Upload size={16}/><span>{uploading ? t("importing") : t("uploadPdfs")}</span>
                  <input type="file" accept="application/pdf,.pdf" multiple hidden disabled={!ready || uploading} onChange={event => void uploadPDFs(event)}/>
                </label>
                <button type="button" className="backup-action-button" title={t("backupExportTitle")} onClick={() => void exportLibraryBackup()} disabled={!ready || backupBusy || uploading}>
                  <Download size={15}/><span>{backupBusy ? t("working") : t("exportBackup")}</span>
                </button>
                <label className="backup-action-button backup-import-button" title={t("backupImportTitle")} aria-disabled={!ready || backupBusy || uploading}>
                  <FolderOpen size={15}/><span>{t("importBackup")}</span>
                  <input type="file" accept=".studybackup,.zip,application/zip" hidden disabled={!ready || backupBusy || uploading} onChange={event => void importLibraryBackup(event)}/>
                </label>
              </div>
            </div>
          </header>
          <section className="library-section library-global-search-launcher" aria-label={t("searchYourKnowledge")}>
            <div className="section-heading">
              <div><h2>{t("searchYourKnowledge")}</h2><p>{t("searchKnowledgeDescription")}</p></div>
            </div>
            <div className="search-field" role="search">
              <Search size={17}/>
              <input type="search" readOnly value={globalSearchQuery}
                onClick={() => setGlobalSearchOpen(true)}
                onFocus={() => setGlobalSearchOpen(true)}
                onKeyDown={event => {
                  if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    setGlobalSearchOpen(true);
                  }
                }}
                placeholder={t("searchNotesAndAnnotations")}
                dir={getTextDirection(language)}
                aria-haspopup="dialog"
                aria-label={t("globalSearchDialogLabel")}/>
              <kbd>{searchShortcutLabel}</kbd>
            </div>
          </section>
          <section className="dashboard-hero" aria-label={t("shihabOverview")}>
            <div className="dashboard-hero-copy">
              <span className="dashboard-eyebrow">{t("yourStudyWorkspace")}</span>
              <h2>{t("heroTitle")}<br/><span>{t("heroSecondLine")}</span></h2>
              <p>{t("heroDescription")}</p>
              <div className="dashboard-hero-foot">
                <span>{t("storedInLibrary")}</span>
                {lastOpenedPdf && (
                  <button type="button" className="dashboard-resume-button" onClick={() => openDocument(lastOpenedPdf)} title={lastOpenedPdf.name}>
                    <BookOpen size={14}/>
                    <span>{t("resumeLastPdf")}</span>
                    <bdi dir="auto">{lastOpenedPdf.name}</bdi>
                    <ArrowRight size={14}/>
                  </button>
                )}
              </div>
            </div>
            <div className="dashboard-hero-visual" aria-hidden="true">
              <div className="dashboard-visual-orbit orbit-one"/>
              <div className="dashboard-visual-orbit orbit-two"/>
              <div className="dashboard-visual-line line-one"/>
              <div className="dashboard-visual-line line-two"/>
              <div className="dashboard-flow-card source-card">
                <span className="dashboard-flow-icon"><FileText size={17}/></span>
                <span><strong>{t("sourceMaterial")}</strong><small>{t("originalPdf")}</small></span>
                <b>01</b>
              </div>
              <div className="dashboard-flow-card annotation-card">
                <span className="dashboard-flow-icon"><MapPin size={17}/></span>
                <span><strong>{t("annotations")}</strong><small>{t("marksAndNotes")}</small></span>
                <b>02</b>
              </div>
              <div className="dashboard-flow-card knowledge-card">
                <span className="dashboard-flow-icon"><Network size={17}/></span>
                <span><strong>{t("connectedKnowledge")}</strong><small>{t("tagsAndBacklinks")}</small></span>
                <b>03</b>
              </div>
              <span className="dashboard-visual-caption">{t("readAnnotateConnect")}</span>
            </div>
          </section>
          <section className="dashboard-metrics" aria-label={t("libraryOverview")}>
            <div><strong>{files.length}</strong><span>{t("sources")}</span></div>
            <div><strong>{Object.values(pinsByFile).reduce((total, items) => total + items.length, 0)}</strong><span>{t("numberedPins")}</span></div>
            <div><strong>{Object.values(marksByFile).reduce((total, items) => total + items.length, 0)}</strong><span>{t("annotations")}</span></div>
            <div><strong>{knowledgeIndex.tags.length}</strong><span>{t("topics")}</span></div>
          </section>

          <nav className="workspace-nav" aria-label={t("workspace")}>
            <button type="button" className={mode === "library" ? "workspace-nav-item active" : "workspace-nav-item"} onClick={() => setMode("library")}>
              <BookOpen size={15}/> {t("library")} <span>{files.length}</span>
            </button>
            <button type="button" className="workspace-nav-item" onClick={() => { setMode("knowledge"); setSelectedTag(null); }}>
              <Network size={15}/> {t("knowledge")} <span>{t("tagsCount").replace("{count}", String(knowledgeIndex.tags.length))}</span>
            </button>
          </nav>

          {uploadStatus && <div className="status-message" role="status">{uploadStatus}</div>}

          <section className="library-section">
            <div className="section-heading">
              <div><h2>{t("yourPdfs")}</h2><p>{t("documentCount").replace("{count}", String(files.length)).replace("{plural}", files.length === 1 ? "" : "s")}</p></div>
            </div>
            {(favouritePdfIds.length > 0 || recentPdfIds.length > 0) && (
              <div className="library-quick-access">
                {favouritePdfIds.length > 0 && (
                  <div className="library-quick-access-group"><strong><Star size={13}/> {t("favourites")}</strong><div>{favouritePdfIds.map(id => files.find(file => file.id === id)).filter((file): file is PDFEntry => Boolean(file)).map(file => <button key={file.id} type="button" onClick={() => openDocument(file)}><bdi dir="auto">{file.name}</bdi></button>)}</div></div>
                )}
                {recentPdfIds.length > 0 && (
                  <div className="library-quick-access-group"><strong><FileText size={13}/> {t("recentlyOpened")}</strong><div>{recentPdfIds.map(id => files.find(file => file.id === id)).filter((file): file is PDFEntry => Boolean(file)).slice(0, 8).map(file => <button key={file.id} type="button" onClick={() => openDocument(file)}><bdi dir="auto">{file.name}</bdi></button>)}</div></div>
                )}
              </div>
            )}
            <div className="folder-browser" aria-label={t("pdfFoldersLabel")}>
              <div className="folder-browser-toolbar">
                <button
                  type="button"
                  className="folder-collapse-toggle"
                  aria-label={t("folders")}
                  aria-expanded={pdfFoldersExpanded}
                  aria-controls="pdf-folder-options"
                  title={t("folders")}
                  onClick={() => setPdfFoldersExpanded(expanded => !expanded)}
                ><ChevronDown size={15}/></button>
                <div><strong>{t("folders")}</strong><small>{t("organiseBooks")}</small></div>
                <button type="button" className="quiet-button" onClick={createPdfFolder}><Plus size={14}/> {t("newFolder")}</button>
              </div>
              <div className="folder-navigation">
                <button type="button" className={selectedPdfFolderId === null ? "active" : ""} onClick={() => setSelectedPdfFolderId(null)}>{t("allPdfs")}</button>
                {selectedPdfFolderId === UNFILED_FOLDER_ID && <button type="button" className="active" onClick={() => setSelectedPdfFolderId(UNFILED_FOLDER_ID)}>{t("unfiled")}</button>}
                {getFolderPath(pdfFolderState.folders, selectedPdfFolderId === UNFILED_FOLDER_ID ? null : selectedPdfFolderId).map(folder => (
                  <React.Fragment key={folder.id}><span>/</span><button type="button" className={selectedPdfFolderId === folder.id ? "active" : ""} onClick={() => setSelectedPdfFolderId(folder.id)} title={folder.name}>{folder.name}</button></React.Fragment>
                ))}
                <button type="button" className={selectedPdfFolderId === UNFILED_FOLDER_ID ? "active folder-unfiled-link" : "folder-unfiled-link"}
                  onClick={() => setSelectedPdfFolderId(UNFILED_FOLDER_ID)}>
                  {t("unfiledCount").replace("{count}", String(files.filter(file => !pdfFolderState.assignments[file.id]).length))}
                </button>
              </div>
              {pdfFoldersExpanded && visiblePdfFolders.length > 0 && (
                <div id="pdf-folder-options" className="folder-card-grid">
                  {visiblePdfFolderCards.map(folder => (
                    <article key={folder.id} className="folder-card">
                      <button type="button" className="folder-card-open" onClick={() => setSelectedPdfFolderId(folder.id)} title={folder.name}>
                        <FolderOpen size={18}/>
                        <strong>{folder.name}</strong>
                        <small>{t("pdfsAndSubfolders").replace("{pdfs}", String(files.filter(file => pdfFolderState.assignments[file.id] === folder.id).length)).replace("{folders}", String(pdfFolderState.folders.filter(item => item.parentId === folder.id).length))}</small>
                      </button>
                      <button
                        ref={element => {
                          const key = "pdf-folder:" + folder.id;
                          if (element) actionMenuTriggerRefs.current.set(key, element);
                          else actionMenuTriggerRefs.current.delete(key);
                        }}
                        type="button"
                        className="action-menu-trigger folder-card-actions-trigger"
                        data-global-action-menu-trigger
                        aria-haspopup="menu"
                        aria-expanded={activeActionMenu?.kind === "pdf-folder" && activeActionMenu.id === folder.id}
                        aria-label={t("folderActions") + ": " + folder.name}
                        title={t("folderActions")}
                        onClick={() => setActiveActionMenu(current =>
                          current?.kind === "pdf-folder" && current.id === folder.id ? null : { kind: "pdf-folder", id: folder.id }
                        )}>
                        <MoreVertical size={15}/>
                      </button>
                    </article>
                  ))}
                </div>
              )}
              {pdfFoldersExpanded && visiblePdfFolders.length > visiblePdfFolderCards.length && <button type="button" className="library-show-more" onClick={() => setPdfFolderVisibleLimit(value => value + 40)}>{t("showMoreLibraryItems").replace("{count}", String(visiblePdfFolders.length - visiblePdfFolderCards.length))}</button>}
            </div>
            <div className="library-search-controls">
              <div className="search-field document-search">
                <Search size={17}/>
                <input value={documentQuery} onChange={event => setDocumentQuery(event.target.value)} placeholder={t("findPdf")} dir="auto"/>
              </div>
              <select className="library-sort-select" aria-label={t("sortPdfs")} value={pdfSortMode} onChange={event => setPdfSortMode(event.target.value as PDFSortMode)}>
                <option value="added">{t("sortAddedNewest")}</option>
                <option value="recent">{t("sortRecentlyOpened")}</option>
                <option value="name">{t("sortName")}</option>
              </select>
            </div>

            {!ready ? <div className="empty-state">{t("loadingLocalLibrary")}</div> :
              filteredFiles.length ? (
                <>
                <div className="document-grid">
                  {visibleFiles.map(file => (
                    <article key={file.id} className="document-card">
                      <button type="button" className="document-card-open" onClick={() => openDocument(file)} aria-label={t("openFile").replace("{name}", file.name)} title={file.name}>
                        <span className="document-icon"><FileText size={20}/></span>
                        <strong><bdi dir="auto">{file.name}</bdi></strong>
                        <span>{t("pinAndAnnotationCounts").replace("{pins}", String((pinsByFile[file.id] ?? []).length)).replace("{marks}", String((marksByFile[file.id] ?? []).length))}</span>
                      </button>
                      <button type="button" className={favouritePdfIds.includes(file.id) ? "document-card-favourite active" : "document-card-favourite"}
                        aria-pressed={favouritePdfIds.includes(file.id)} aria-label={favouritePdfIds.includes(file.id) ? t("removeFavourite") : t("addFavourite")}
                        title={favouritePdfIds.includes(file.id) ? t("removeFavourite") : t("addFavourite")}
                        onClick={() => toggleFavouritePdf(file.id)}><Star size={15} fill={favouritePdfIds.includes(file.id) ? "currentColor" : "none"}/></button>
                      <button
                        ref={element => {
                          const key = "pdf:" + file.id;
                          if (element) actionMenuTriggerRefs.current.set(key, element);
                          else actionMenuTriggerRefs.current.delete(key);
                        }}
                        type="button"
                        className="action-menu-trigger document-card-menu-trigger"
                        data-global-action-menu-trigger
                        aria-haspopup="menu"
                        aria-expanded={activeActionMenu?.kind === "pdf" && activeActionMenu.id === file.id}
                        aria-label={"More actions for " + file.name}
                        title={t("moreActions")}
                        onClick={() => setActiveActionMenu(current =>
                          current?.kind === "pdf" && current.id === file.id ? null : { kind: "pdf", id: file.id }
                        )}>
                        <MoreVertical size={17}/>
                      </button>
                    </article>
                  ))}
                </div>
                {filteredFiles.length > visibleFiles.length && <button type="button" className="library-show-more" onClick={() => setPdfVisibleLimit(value => value + 120)}>{t("showMoreLibraryItems").replace("{count}", String(filteredFiles.length - visibleFiles.length))}</button>}
                </>
              ) : (
                <div className="library-empty-state">
                  <div className="library-empty-icon"><FileText size={23}/></div>
                  <div className="library-empty-copy">
                    <strong>{files.length ? t("noPdfsSearch") : t("startWithPdf")}</strong>
                    <span>{files.length ? t("tryAnotherFilename") : t("addBookDescription")}</span>
                  </div>
                  {!files.length && (
                    <label className="empty-upload-button">
                      <Upload size={15}/> {t("uploadFirstPdf")}
                      <input type="file" accept="application/pdf,.pdf" multiple hidden disabled={!ready || uploading} onChange={event => void uploadPDFs(event)}/>
                    </label>
                  )}
                </div>
              )
            }
          </section>

          <footer className="library-footer">
            {isNativeDesktop() ? t("nativeLibraryFooter").replace("{path}", sanitizeWindowsDisplayPath(libraryRoot)) : t("browserLibraryFooter")}
          </footer>
        </section>
        )
      )}

      {mode === "study" && selectedFile && (
        preparingSource ? (
          <div className="reader-preparing"><div className="spinner"/><strong>{t("prepareDocument")}</strong><span>{preparingMessage}</span></div>
        ) : sourceError ? (
          <div className="reader-preparing reader-preparing-error"><strong>{t("couldNotOpenPdf")}</strong><span>{sourceError}</span><button type="button" onClick={() => setMode("library")}>{t("readerBackToLibrary")}</button></div>
        ) : pdfSources[selectedFile.id] ? (
          <PDFReader
            key={selectedFile.id}
            language={language}
            title={selectedFile.name}
            pdfSource={pdfSources[selectedFile.id]!}
            onPrepareReadingCopy={rasterizedFallbackFiles[selectedFile.id] ? undefined : prepareSelectedRasterizedFallback}
            pageNumber={pageNumber}
            initialMarkId={initialMarkId}
            onPageChange={setPageNumber}
            pins={selectedPins}
            isAddingPin={isAddingPin}
            onToggleAddPin={() => setIsAddingPin(value => !value)}
            onPlacePin={placePin}
            onUpdatePin={(id, patch) => updatePin(selectedFile.id, id, patch)}
            onRestoreDocumentState={(nextPins, nextMarks) => saveDocumentStudy(selectedFile.id, nextPins, nextMarks)}
            onOpenPin={pin => openPinView(selectedFile.id, pin)}
            marks={selectedMarks}
            onAddMark={mark => addMark(selectedFile.id, mark)}
            onUpdateMark={(id, patch) => updateMark(selectedFile.id, id, patch)}
            onDeleteMark={id => deleteMark(selectedFile.id, id)}
            onDeleteAllMarks={() => deleteAllMarks(selectedFile.id)}
            onBack={() => { setIsAddingPin(false); setDialog(null); setMode("library"); }}
            backlinks={selectedPDFBacklinks} onOpenBacklink={openKnowledgeBacklink}
            pinOptions={pinReferenceOptions} noteOptions={noteReferenceOptions} pdfOptions={pdfReferenceOptions}
            onOpenTag={openKnowledgeTag} onNavigatePinReference={openPinReference}
            onNavigateNote={openStandaloneNote} onNavigatePDFReference={openPDFReference} tagOptions={knowledgeIndex.tags}
          />
        ) : (
          <div className="reader-preparing"><div className="spinner"/><strong>{t("loadingDocument")}</strong><span>{t("preparingPdf")}</span></div>
        )
      )}

      {mode === "study" && !selectedFile && (
        <div className="reader-preparing"><strong>{t("noPdfSelected")}</strong><button type="button" onClick={() => setMode("library")}>{t("readerBackToLibrary")}</button></div>
      )}

      {folderDialog && (
        <div className="modal-backdrop" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) setFolderDialog(null); }}>
          <form className="folder-action-dialog" role="dialog" aria-modal="true" aria-labelledby="folder-action-heading"
            onSubmit={event => { event.preventDefault(); commitFolderDialog(); }}>
            <header className="folder-action-header">
              <div>
                <span className="note-field-label">{folderDialog.scope === "pdf" ? t("pdfLibrary") : t("knowledgeNotes")}</span>
                <h2 id="folder-action-heading">{folderDialog.action === "create" ? t("createFolder") : folderDialog.action === "rename" ? t("renameFolder") : t("deleteFolderQuestion")}</h2>
              </div>
              <button type="button" className="icon-button" onClick={() => setFolderDialog(null)} aria-label={t("close")}><X size={18}/></button>
            </header>
            {folderDialog.action === "delete" ? (
              <p className="folder-action-description">
                {t("deleteFolderDescription").replace(language === "ar" ? "هذا المجلد" : "this folder", folderDialog.folder?.name || t("thisFolder"))}
              </p>
            ) : (
              <label className="folder-action-field">
                <span className="note-field-label">{t("folderName")}</span>
                <input autoFocus maxLength={100} value={folderDialog.name} onChange={event => setFolderDialog(current => current ? { ...current, name: event.target.value } : current)} placeholder={t("folderNamePlaceholder")}/>
              </label>
            )}
            <footer className="folder-action-footer">
              <button type="button" className="quiet-button" onClick={() => setFolderDialog(null)}>{t("cancel")}</button>
              <button type="submit" className={folderDialog.action === "delete" ? "danger-button" : "primary-button"}>
                {folderDialog.action === "delete" ? <><Trash2 size={14}/> {t("deleteFolder")}</> : folderDialog.action === "rename" ? <><Save size={14}/> {t("saveChanges")}</> : <><Plus size={14}/> {t("createFolder")}</>}
              </button>
            </footer>
          </form>
        </div>
      )}

      {pdfRenameDialog && (
        <div className="modal-backdrop" role="presentation" onMouseDown={event => {
          if (event.target === event.currentTarget && !renamingPdf) setPdfRenameDialog(null);
        }}>
          <form className="folder-action-dialog" role="dialog" aria-modal="true" aria-labelledby="pdf-rename-heading"
            onSubmit={event => { event.preventDefault(); void commitRenamePDF(); }}
            onKeyDown={event => {
              if (event.key === "Escape" && !renamingPdf) {
                event.preventDefault();
                setPdfRenameDialog(null);
              }
            }}>
            <header className="folder-action-header">
              <div>
                <span className="note-field-label">{t("pdfLibrary")}</span>
                <h2 id="pdf-rename-heading">{t("renamePdfTitle")}</h2>
              </div>
              <button type="button" className="icon-button" onClick={() => setPdfRenameDialog(null)}
                disabled={renamingPdf} aria-label={t("close")}><X size={18}/></button>
            </header>
            <label className="folder-action-field">
              <span className="note-field-label">{t("pdfName")}</span>
              <input autoFocus maxLength={180} value={pdfRenameDialog.name}
                onChange={event => {
                  setPdfRenameError("");
                  setPdfRenameDialog(current => current ? { ...current, name: event.target.value } : current);
                }}
                placeholder={t("pdfNamePlaceholder")} dir="auto" disabled={renamingPdf}/>
            </label>
            <p className="folder-action-description">{t("pdfNameHint")}</p>
            {pdfRenameError && <p className="app-dialog-error" role="alert">{pdfRenameError}</p>}
            <footer className="folder-action-footer">
              <button type="button" className="quiet-button" onClick={() => setPdfRenameDialog(null)} disabled={renamingPdf}>{t("cancel")}</button>
              <button type="submit" className="primary-button" disabled={renamingPdf}>
                <Save size={14}/> {renamingPdf ? t("working") : t("saveChanges")}
              </button>
            </footer>
          </form>
        </div>
      )}

      {dialog && activePin && (
        <div className="modal-backdrop" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) closeDialog(); }}>
          <section className="pin-note-dialog" role="dialog" aria-modal="true" aria-labelledby="pin-note-heading">
            <header className="pin-note-header">
              <div className="pin-note-badge"><MapPin size={15}/>{activePin.number}</div>
              <div className="pin-note-heading-copy">
                <span>{t("pdfNotePage").replace("{page}", String(activePin.page))}</span>
                <h2 id="pin-note-heading">{dialog.mode === "view" ? (activePin.noteTitle || "Pin " + activePin.number) : t("editPinNote")}</h2>
              </div>
              <button type="button" className="icon-button" onClick={dialog.mode === "edit" ? cancelPinEditor : closeDialog} title={t("close")}><X size={18}/></button>
            </header>

            {dialog.mode === "view" ? (
              <>
                {activePin.noteContent.trim()
                  ? <RichTextEditor language={language} value={activePin.noteContent} editable={false} className="pin-rich-note" pinOptions={pinReferenceOptions} noteOptions={noteReferenceOptions} pdfOptions={pdfReferenceOptions} onOpenTag={openKnowledgeTag} onNavigatePinReference={openPinReference} onNavigateNote={openStandaloneNote} onNavigatePDFReference={openPDFReference} tagOptions={knowledgeIndex.tags}/>
                  : <div className="pin-note-readonly note-empty">{t("pinHasNoNote")}</div>}
                <footer className="pin-note-actions">
                  <button type="button" className="quiet-button" onClick={createStandaloneNoteFromPin}><BookOpen size={14}/> {t("promotePin")}</button>
                  <span/>
                  <button type="button" className="primary-button" onClick={() => openPinEditor(dialog.fileId, activePin)}><Pencil size={14}/> {t("editNote")}</button>
                </footer>
              </>
            ) : (
              <>
                <label className="note-field-label">{t("title")}</label>
                <input className="pin-title-input" value={draftTitle} onChange={event => setDraftTitle(event.target.value)} placeholder={"Pin " + activePin.number}/>
                <label className="note-field-label">{t("note")}</label>
                <RichTextEditor language={language} value={draftContent} editable={true} onChange={setDraftContent}
                  placeholder={t("writePinNote")} className="pin-rich-note pin-rich-note-edit"
                  pinOptions={pinReferenceOptions} noteOptions={noteReferenceOptions} pdfOptions={pdfReferenceOptions} onOpenTag={openKnowledgeTag} onNavigatePinReference={openPinReference} onNavigateNote={openStandaloneNote} onNavigatePDFReference={openPDFReference} tagOptions={knowledgeIndex.tags}/>
                <footer className="pin-note-actions">
                  <button type="button" className="danger-text-button" onClick={dialog.isNew ? cancelPinEditor : deletePin}><Trash2 size={14}/> {dialog.isNew ? t("discardPin") : t("deletePin")}</button>
                  <span/>
                  <button type="button" className="quiet-button" onClick={cancelPinEditor}>{t("cancel")}</button>
                  <button type="button" className="primary-button" onClick={savePinNote}><Save size={14}/> {t("saveNote")}</button>
                </footer>
              </>
            )}
          </section>
        </div>
      )}
      {appDialog && <AppDialog {...appDialog} closeLabel={t("dialogClose")} onClose={() => setAppDialog(null)}/>}
      {settingsOpen && (
        <div className="modal-backdrop" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) setSettingsOpen(false); }}>
          <section className="folder-action-dialog shihab-settings-dialog" role="dialog" aria-modal="true" aria-labelledby="settings-heading">
            <header className="folder-action-header">
              <div>
                <span className="dashboard-eyebrow">{t("settingsButton")}</span>
                <h2 id="settings-heading">{t("settingsTitle")}</h2>
                <p className="settings-dialog-intro">{t("settingsDescription")}</p>
              </div>
              <button type="button" className="icon-button" onClick={() => setSettingsOpen(false)} aria-label={t("settingsClose")}><X size={18}/></button>
            </header>
            <div className="settings-section">
              <h3>{t("settingsLanguage")}</h3>
              <LanguageSwitcher language={language} onChange={setLanguage}/>
            </div>
            <div className="settings-section">
              <h3>{t("storageMode")}</h3>
              <div className="settings-storage-row">
                <div className="settings-storage-copy">
                  <strong>{t("localStorageMode")}</strong>
                  <p>{t("localStorageNoAccount")}</p>
                </div>
                <span className="library-storage-status">{nativeStorageSettings?.mode === "drive" ? t("driveModeLabel") : t("driveLocalModeLabel")}</span>
              </div>
              <div className="settings-path-block">
                <span className="note-field-label">{t("currentLibraryFolder")}</span>
                <code
                  dir="ltr"
                  title={nativeStorageSettings?.activeLibraryRoot || nativeStorageSettings?.localLibraryRoot || libraryRoot || ""}
                >{sanitizeWindowsDisplayPath(nativeStorageSettings?.activeLibraryRoot || nativeStorageSettings?.localLibraryRoot || libraryRoot) || t("noLibraryFolder")}</code>
                <button type="button" className="quiet-button" onClick={() => void changeLocalLibraryFolder()} disabled={choosingLibrary || uploading || backupBusy || driveBusy}>
                  <FolderOpen size={14}/>{choosingLibrary ? t("preparingLibrary") : t("changeLocalFolder")}
                </button>
                <button type="button" className="quiet-button" onClick={() => void copyLocalLibraryFolder()} disabled={choosingLibrary || uploading || backupBusy || driveBusy || !libraryRoot}>
                  <FolderOpen size={14}/>{t("copyLibraryButton")}
                </button>
              </div>
              <p className="settings-privacy-note">{t("settingsLocalPrivacy")}</p>
            </div>
            <div className="settings-section settings-drive-section">
              <div className="settings-drive-heading">
                <h3>{t("settingsDriveHeading")}</h3>
                <span className="library-storage-status">{!nativeStorageSettings?.driveConfigured ? t("notAvailable") : nativeStorageSettings.driveConnected ? t("driveConnectedLabel") : t("driveNotConnected")}</span>
              </div>
              <p>{t("driveSetupDescription")}</p>
              {nativeStorageSettings?.driveConnected && (nativeStorageSettings.mode === "drive" || startupConfig.driveSyncEnabled) && <p className="settings-privacy-note">{t("driveAutoSyncDescription")}</p>}
              {nativeStorageSettings?.driveConnected && (
                <div className="settings-drive-account">
                  <span>{t("driveAccountMetadata")}</span>
                  <strong>{nativeStorageSettings.driveAccountName || nativeStorageSettings.driveAccountEmail || t("driveConnectedLabel")}</strong>
                  {nativeStorageSettings.driveAccountEmail && <code>{nativeStorageSettings.driveAccountEmail}</code>}
                </div>
              )}
              {!nativeStorageSettings?.driveConfigured ? (
                <p className="settings-privacy-note" role="status">{t("driveNotReady")}</p>
              ) : !nativeStorageSettings.driveConnected ? (
                <button type="button" className="primary-button" onClick={() => void connectGoogleDrive()} disabled={driveBusy || !ready}>
                  <Cloud size={15}/>{driveBusy ? t("driveConnecting") : t("driveConnectButton")}
                </button>
              ) : (
                <div className="settings-drive-actions">
                  <button type="button" className="primary-button" onClick={() => void syncGoogleDrive()} disabled={driveBusy || driveSyncRunning || !ready}>
                    <Cloud size={15}/>{driveBusy || driveSyncRunning ? t("driveSyncing") : nativeStorageSettings.mode === "drive" ? t("driveSyncNow") : t("driveSyncAndEnable")}
                  </button>
                  <button type="button" className="quiet-button" onClick={() => void switchGoogleDriveAccount()} disabled={driveBusy || driveSyncRunning}>
                    {t("driveSwitchAccount")}
                  </button>
                  <button type="button" className="quiet-button" onClick={() => void disconnectGoogleDrive()} disabled={driveBusy || driveSyncRunning}>
                    {t("driveDisconnect")}
                  </button>
                </div>
              )}
              {autoDriveSyncPending && nativeStorageSettings?.driveConnected && (nativeStorageSettings.mode === "drive" || startupConfig.driveSyncEnabled) && !driveSyncRunning && <p className="settings-privacy-note" role="status">{t("driveSyncPending")}</p>}
              {driveError && <p className="settings-drive-error" role="alert">{driveError}</p>}
              {driveSyncRunning && driveSyncProgress && (
                <div className="drive-sync-progress" role="status" aria-live="polite">
                  <div className="drive-sync-progress-heading">
                    <strong>{driveProgressPhaseLabel(driveSyncProgress.phase)}</strong>
                    <span>{driveSyncProgress.totalFiles > 0
                      ? `${driveSyncProgress.completedFiles} / ${driveSyncProgress.totalFiles} files`
                      : "Preparing sync…"}</span>
                  </div>
                  <div className="drive-sync-progress-track">
                    <div style={{ width: driveSyncProgress.totalFiles > 0 ? `${driveProgressPercent}%` : "24%" }}/>
                  </div>
                  {driveSyncProgress.currentFile && <code>{driveSyncProgress.currentFile}</code>}
                  {driveSyncProgress.currentFileTotalBytes > 0 && (
                    <small>{(driveSyncProgress.currentFileBytes / 1048576).toFixed(1)} / {(driveSyncProgress.currentFileTotalBytes / 1048576).toFixed(1)} MB</small>
                  )}
                </div>
              )}
              {nativeStorageSettings?.driveConnected && (
                <div className="settings-drive-scope">
                  <strong>{t("driveBackupScope")}</strong>
                  <p>{t("driveScopeExplanation")}</p>
                  <label><input type="checkbox" checked={nativeStorageSettings.readableBooks} disabled={driveBusy || driveSyncRunning} onChange={event => void updateDriveReadableScope("books", event.target.checked)}/><span>Books</span></label>
                  <label><input type="checkbox" checked={nativeStorageSettings.readableNotes} disabled={driveBusy || driveSyncRunning} onChange={event => void updateDriveReadableScope("notes", event.target.checked)}/><span>Notes</span></label>
                  <label><input type="checkbox" checked={nativeStorageSettings.readableStudyNotes} disabled={driveBusy || driveSyncRunning} onChange={event => void updateDriveReadableScope("studyNotes", event.target.checked)}/><span>Study Notes</span></label>
                </div>
              )}
              {nativeStorageSettings?.driveConnected && (
                <div className="settings-drive-overview">
                  <div className="settings-drive-overview-heading">
                    <div>
                      <strong>{t("driveReadableLibrary")}</strong>
                      <p>{t("driveReadableDescription")}</p>
                    </div>
                    <button type="button" className="quiet-button" onClick={() => void openDriveLibraryFolder()}>
                      <FolderOpen size={14}/>{t("driveOpenLibrary")}
                    </button>
                  </div>
                  <div className="settings-drive-folder-grid">
                    <div><strong>Books</strong><span>{files.length} PDF</span></div>
                    <div><strong>Notes</strong><span>{notes.length} {t("driveNoteCountLabel")}</span></div>
                    <div><strong>Study Notes</strong><span>{t("driveStudyNotesLabel")}</span></div>
                  </div>
                  <p className="settings-privacy-note">{t("driveReadableWarning")}</p>
                </div>
              )}
              {(driveSyncSummary || driveSyncStatus) && (
                <div className="settings-drive-result" role="status" aria-live="polite">
                  <div className="settings-drive-result-heading">
                    <strong>{t("driveRecentActivity")}</strong>
                    {driveSyncStatus?.lastSyncedAt && <span>{new Date(driveSyncStatus.lastSyncedAt * 1000).toLocaleString()}</span>}
                  </div>
                  {(driveSyncSummary || driveSyncStatus?.lastSyncedAt) && <>
                    <div className="settings-drive-activity-row"><span>{t("driveSyncUploaded")}</span><strong>{driveSyncSummary?.uploadedFiles ?? driveSyncStatus?.lastUploadedFiles ?? 0}</strong></div>
                    <div className="settings-drive-activity-row"><span>{t("driveSyncDownloaded")}</span><strong>{driveSyncSummary?.downloadedFiles ?? driveSyncStatus?.lastDownloadedFiles ?? 0}</strong></div>
                    <div className="settings-drive-activity-row"><span>{t("driveSyncDeleted")}</span><strong>{driveSyncSummary?.deletedFiles ?? driveSyncStatus?.lastDeletedFiles ?? 0}</strong></div>
                    <div className="settings-drive-activity-row"><span>{t("driveReadableUpdated")}</span><strong>{driveSyncSummary?.readableUploadedFiles ?? driveSyncStatus?.lastReadableUploadedFiles ?? 0}</strong></div>
                    <div className="settings-drive-activity-row"><span>{t("driveReadableRemoved")}</span><strong>{driveSyncSummary?.readableDeletedFiles ?? driveSyncStatus?.lastReadableDeletedFiles ?? 0}</strong></div>
                  </>}
                  {!driveSyncStatus?.lastSyncedAt && !driveSyncSummary && <p>{t("driveNoSyncYet")}</p>}
                  <p>{t("driveConflicts")}: {currentDriveConflicts.length}</p>
                  {currentDriveConflicts.slice(0, 4).map(conflict => (
                    <code key={conflict.relativePath}>{conflict.relativePath} · {conflict.reason}</code>
                  ))}
                  {currentDriveConflicts.length > 4 && <span>{t("driveMoreConflicts").replace("{count}", String(currentDriveConflicts.length - 4))}</span>}
                  {currentDriveConflicts.length > 0 && (
                    <>
                      <p>{t("driveResolveExplanation")}</p>
                      <div className="settings-drive-actions">
                        <button type="button" className="quiet-button" onClick={() => void openDriveConflictsFolder()}>
                          <FolderOpen size={14}/>{t("driveOpenConflictsFolder")}
                        </button>
                        <button type="button" className="quiet-button" onClick={() => void resolveDriveConflictsUsingLocal()} disabled={driveBusy || driveSyncRunning}>
                          {driveBusy || driveSyncRunning ? t("driveSyncing") : t("driveResolveUsingLocal")}
                        </button>
                      </div>
                    </>
                  )}
                </div>
              )}
              {nativeStorageSettings?.driveConfigured && <p className="settings-privacy-note">{t("driveConflictSafety")}</p>}
            </div>
            <div className="settings-section">
              <h3>{t("developerHeading")}</h3>
              <p className="settings-privacy-note">{t("developerDescription")}</p>
              <div className="settings-drive-actions">
                <button type="button" className="quiet-button" onClick={() => {
                  setStartupConfig({ onboardingCompleted: false });
                  window.dispatchEvent(new CustomEvent("shihab:preview-startup", { detail: { screen: "onboarding" } }));
                }}>{t("previewOnboarding")}</button>
                <button type="button" className="quiet-button" onClick={() => window.dispatchEvent(new CustomEvent("shihab:preview-startup", { detail: { screen: "splash" } }))}>{t("previewSplash")}</button>
              </div>
            </div>
            <footer className="folder-action-footer">
              <button type="button" className="quiet-button" onClick={() => setSettingsOpen(false)}>{t("settingsClose")}</button>
            </footer>
          </section>
        </div>
      )}
      {activeActionMenu && createPortal(
        <div
          ref={actionMenuPanelRef}
          className="global-action-menu"
          data-global-action-menu
          role="menu"
          dir={language === "ar" ? "rtl" : "ltr"}
          style={{
            position: "fixed",
            top: actionMenuPosition?.top ?? 0,
            left: actionMenuPosition?.left ?? 0,
            right: "auto",
            zIndex: 2147483000,
            visibility: actionMenuPosition ? "visible" : "hidden"
          }}>
          {activeMenuFile && (
            <>
              <button type="button" role="menuitem" onClick={() => { setActiveActionMenu(null); openDocument(activeMenuFile); }}>
                <BookOpen size={14}/> {t("open")}
              </button>
              {(activeMenuFile.id.startsWith("native:") || activeMenuFile.id.startsWith("local:")) && (
                <button type="button" role="menuitem" onClick={() => { setActiveActionMenu(null); openRenamePDF(activeMenuFile); }}>
                  <Pencil size={14}/> {t("renamePdf")}
                </button>
              )}
              <button type="button" role="menuitem" onClick={() => { setActiveActionMenu(null); void exportOriginalPDF(activeMenuFile); }}>
                <Download size={14}/> {t("exportOriginalPdf")}
              </button>
              <button type="button" role="menuitem" onClick={() => { setActiveActionMenu(null); createPdfFolder(); }}>
                <FolderOpen size={14}/> {t("newFolderHerePdf")}
              </button>
              <label className="global-action-menu-folder">
                <span>{t("moveToFolder")}</span>
                <select
                  aria-label={"Move " + activeMenuFile.name + " to folder"}
                  value={pdfFolderState.assignments[activeMenuFile.id] || ""}
                  onChange={event => {
                    movePdfToFolder(activeMenuFile.id, event.target.value);
                    setActiveActionMenu(null);
                  }}>
                  <option value="">{t("unfiled")}</option>
                  {pdfFolderOptions.map(option => <option key={option.folder.id} value={option.folder.id}>{option.path.join(" / ")}</option>)}
                </select>
              </label>
              {(activeMenuFile.id.startsWith("native:") || activeMenuFile.id.startsWith("local:")) && (
                <button type="button" role="menuitem" className="global-action-menu-danger" onClick={() => { setActiveActionMenu(null); void removePDF(activeMenuFile); }}>
                  <Trash2 size={14}/> {t("removeFromLibrary")}
                </button>
              )}
            </>
          )}
          {activeMenuPdfFolder && (
            <>
              <button type="button" role="menuitem" onClick={() => { setActiveActionMenu(null); renamePdfFolder(activeMenuPdfFolder); }}>
                <Pencil size={13}/> {t("rename")}
              </button>
              <button type="button" role="menuitem" className="global-action-menu-danger" onClick={() => { setActiveActionMenu(null); deletePdfFolder(activeMenuPdfFolder); }}>
                <Trash2 size={13}/> {t("deleteFolder")}
              </button>
            </>
          )}
          {activeMenuNoteFolder && (
            <>
              <button type="button" role="menuitem" onClick={() => { setActiveActionMenu(null); renameNoteFolder(activeMenuNoteFolder); }}>
                <Pencil size={12}/> {t("rename")}
              </button>
              <button type="button" role="menuitem" className="global-action-menu-danger" onClick={() => { setActiveActionMenu(null); deleteNoteFolder(activeMenuNoteFolder); }}>
                <Trash2 size={12}/> {t("deleteFolder")}
              </button>
            </>
          )}
          {activeMenuNote && (
            <>
              <button type="button" role="menuitem" onClick={() => { setActiveActionMenu(null); createNoteFolder(); }}>
                <FolderOpen size={12}/> {t("newFolderHere")}
              </button>
              <label className="global-action-menu-folder">
                <span>{t("moveToFolder")}</span>
                <select
                  aria-label={"Move " + activeMenuNote.title + " to folder"}
                  value={noteFolderState.assignments[activeMenuNote.id] || ""}
                  onChange={event => {
                    moveNoteToFolder(activeMenuNote.id, event.target.value);
                    setActiveActionMenu(null);
                  }}>
                  <option value="">{t("unfiled")}</option>
                  {noteFolderOptions.map(option => <option key={option.folder.id} value={option.folder.id}>{option.path.join(" / ")}</option>)}
                </select>
              </label>
            </>
          )}
        </div>,
        document.body
      )}
    </main>
  );
}

