import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { PDFDocumentProxy, PDFPageProxy } from "pdfjs-dist/types/src/display/api";
import {
  ArrowLeft, MapPin, Minus, Plus, MousePointer, Highlighter, Underline, Brackets, Grip,
  Square, Check, ArrowRight, Star, Type, ImagePlus, Crop, Trash2, X, Save,
  Download, PanelLeft, Lock, Unlock, Bold, Italic, Quote, AlignLeft, AlignCenter, AlignRight, Keyboard, Palette, Undo2, Redo2, Network
} from "lucide-react";
import pdfWorkerUrl from "pdfjs-dist/legacy/build/pdf.worker.min.mjs?url";
import { sortPinsForRevisionGuide, type StudyPin } from "../utils/pinNotes";
import { createPDFEditHistory, recordPDFEdit, undoPDFEdit, redoPDFEdit } from "../utils/pdfEditHistory";
import { translate, type AppLanguage, type TranslationKey } from "../utils/preferences";
import { isEditableKeyboardTarget } from "../utils/keyboardTargets.ts";
import type { PDFMark, PDFMarkSymbol } from "../utils/pdfMarks";
import type { PDFAnnotation } from "./pdfTypes";
import { MARK_MEANINGS } from "./pdfTypes";
import { exportAnnotatedPdf } from "../utils/pdfExport";
import { clampMarkPoint } from "../utils/pdfMarks";
import { getLocalPDFJSAssetUrls } from "../utils/pdfjsAssets";
import { readPDFRangeSourceBlob, type PDFRangeSource } from "../utils/pdfRangeSource";
import { RichTextEditor } from "./RichTextEditor";
import { AppDialog, type AppDialogConfig } from "./AppDialog";
import { plainTextToRichHtml, richHtmlToPlainText } from "./knowledgeMarks";
import type { KnowledgeBacklink, PDFReferenceOption, PinReferenceOption, TagSummary } from "../utils/knowledge";
import type { NoteReferenceOption } from "../utils/standaloneNotes";
import {
  DEFAULT_READER_SHORTCUTS, findReaderToolForShortcut, loadReaderShortcuts,
  normalizeShortcutEvent, READER_TOOL_IDS, saveReaderShortcuts,
  validateReaderShortcut, type ReaderToolId, type ReaderShortcutMap
} from "../utils/readerShortcuts";

type MarkTool = ReaderToolId;
type NewPDFMark = Omit<PDFMark, "id" | "createdAt" | "updatedAt">;
type Handle = "n" | "ne" | "e" | "se" | "s" | "sw" | "w" | "nw";
type Interaction = { id: string; mode: "move" | "resize"; handle?: Handle; start: { x: number; y: number }; initial: PDFMark };
type PinInteraction = { pin: StudyPin; start: { x: number; y: number }; moved: boolean };
type RevisionFilter = "tick" | "memorise" | "square" | "arrow" | "optional-arrow" | "star" | "pins";
interface ZoomAnchor {
  fromZoom: number;
  scrollLeft: number;
  scrollTop: number;
  startX: number;
  startY: number;
  currentX: number;
  currentY: number;
}
function isEditableTarget(target: EventTarget | null): boolean {
  return isEditableKeyboardTarget(target, document.activeElement);
}

interface Props {
  language: AppLanguage;
  title: string;
  pdfSource: PDFRangeSource;
  onPrepareReadingCopy?: () => Promise<void>;
  pageNumber: number;
  initialMarkId?: string | null;
  onPageChange: (page: number) => void;
  pins: StudyPin[];
  isAddingPin: boolean;
  onToggleAddPin: () => void;
  onPlacePin: (page: number, x: number, y: number) => void;
  onUpdatePin: (id: string, patch: Partial<StudyPin>) => void;
  onOpenPin: (pin: StudyPin) => void;
  onRestoreDocumentState: (pins: StudyPin[], marks: PDFMark[]) => void;
  marks: PDFMark[];
  onAddMark: (mark: NewPDFMark) => string;
  onUpdateMark: (id: string, patch: Partial<PDFMark>) => void;
  onDeleteMark: (id: string) => void;
  onDeleteAllMarks: () => void;
  onBack: () => void;
  backlinks?: readonly KnowledgeBacklink[];
  onOpenBacklink?: (backlink: KnowledgeBacklink) => void;
  pinOptions?: readonly PinReferenceOption[];
  noteOptions?: readonly NoteReferenceOption[];
  pdfOptions?: readonly PDFReferenceOption[];
  tagOptions?: readonly TagSummary[];
  onOpenTag?: (tag: string) => void;
  onNavigatePinReference?: (pinId: string) => void;
  onNavigateNote?: (noteId: string) => void;
  onNavigatePDFReference?: (fileId: string, page?: number) => void;
}

const MARK_TOOL_TRANSLATION_KEYS: Record<MarkTool, TranslationKey> = {
  select: "toolSelect", highlight: "toolHighlight", underline: "toolUnderline",
  bracket: "toolBracket", tick: "toolMustRevise", square: "toolImportant",
  arrow: "toolReadPassage", "optional-arrow": "toolOptional", star: "toolStars",
  memorise: "toolMemorise", text: "toolText", area: "toolAreaMarker"
};
const MARK_TOOLS: { id: MarkTool; label: string; icon: React.ReactNode }[] = [
  { id: "select", label: "Select", icon: <MousePointer size={15}/> },
  { id: "highlight", label: "Highlight", icon: <Highlighter size={15}/> },
  { id: "underline", label: "Underline", icon: <Underline size={15}/> },
  { id: "bracket", label: "Bracket", icon: <Brackets size={15}/> },
  { id: "tick", label: "Must revise", icon: <Check size={15}/> },
  { id: "square", label: "Important", icon: <Square size={14}/> },
  { id: "arrow", label: "Read passage", icon: <ArrowRight size={15}/> },
  { id: "optional-arrow", label: "Optional", icon: <ArrowRight size={15}/> },
  { id: "star", label: "Stars", icon: <Star size={15}/> },
  { id: "memorise", label: "Memorise", icon: <Type size={15}/> },
  { id: "text", label: "Text", icon: <Type size={15}/> },
  { id: "area", label: "Area marker", icon: <Crop size={15}/> }
];

const COLORS = ["#7aa2f7", "#bb9af7", "#9ece6a", "#e0af68", "#f7768e"] as const;
const TEXT_COLORS = ["#171310", "#3b3b3b", "#d8323c", "#9a6712", "#245aa8", "#28734d", "#6740a5", "#ffffff"] as const;
const DEFAULT_TEXT_COLOR = "#171310";
const REVISION_FILTERS: { id: Exclude<RevisionFilter, "pins">; label: string; description: string; glyph: string }[] = [
  { id: "tick", label: "Bookmarks", description: MARK_MEANINGS.tick.label || "Highest priority; do not skip.", glyph: "✓" },
  { id: "memorise", label: "Memorise", description: MARK_MEANINGS.memorise.label || "Memorise exact wording.", glyph: "M" },
  { id: "square", label: "Important", description: MARK_MEANINGS.square.label || "Read the complete numbered item.", glyph: "□" },
  { id: "arrow", label: "Read passage", description: MARK_MEANINGS.arrow.label || "Read the complete passage.", glyph: "➜" },
  { id: "optional-arrow", label: "Optional", description: MARK_MEANINGS["optional-arrow"].label || "Lower-priority optional reading.", glyph: "⇢" },
  { id: "star", label: "Star ratings", description: "Use the number of stars to grade importance.", glyph: "★" }
];

function markLabel(mark: PDFMark, t: (key: TranslationKey) => string): string {
  if (mark.type === "text") return (mark.text || t("annotationTextNote")).slice(0, 60);
  if (mark.type === "image") return mark.alt || t("annotationImage");
  if (mark.type === "crop") return t("annotationAreaMarker") + " · " + t("page") + " " + mark.page;
  if (mark.type === "highlight") return t("annotationHighlight");
  if (mark.type === "underline") return t("annotationUnderline");
  if (mark.type === "bracket") return t("annotationBracket");
  if (mark.type === "symbol") {
    if (mark.symbol === "tick") return "✓ " + t("annotationMustRevise");
    if (mark.symbol === "square") return "□ " + t("annotationImportant");
    if (mark.symbol === "arrow") return "➜ " + t("annotationReadPassage");
    if (mark.symbol === "optional-arrow") return "⇢ " + t("annotationOptional");
    if (mark.symbol === "memorise") return "M " + t("annotationMemorise");
    return "★".repeat(mark.stars || 1);
  }
  return t("annotationDefault");
}

function symbolGlyph(mark: PDFMark): string {
  if (mark.symbol === "tick") return "✓";
  if (mark.symbol === "square") return "□";
  if (mark.symbol === "arrow") return "➜";
  if (mark.symbol === "optional-arrow") return "⇢";
  if (mark.symbol === "memorise") return "M";
  return "★".repeat(mark.stars || 1);
}

function isLockableMark(mark: PDFMark): boolean {
  return mark.type === "highlight" || mark.type === "bracket" || mark.type === "crop" || mark.type === "text" || mark.type === "image";
}

function markBounds(mark: PDFMark) {
  if (mark.type === "symbol") {
    const size = Math.max(.014, Number(mark.size) || .026);
    const width = size * Math.max(1, mark.symbol === "star" ? Number(mark.stars) || 1 : 1);
    return { x: (mark.x ?? .5) - width / 2, y: (mark.y ?? .5) - size / 2, w: width, h: size };
  }
  if (mark.type === "underline") {
    const x1 = mark.x1 ?? .1, y1 = mark.y1 ?? .5, x2 = mark.x2 ?? x1 + .05, y2 = mark.y2 ?? y1;
    return { x: Math.min(x1, x2), y: Math.min(y1, y2) - .012, w: Math.max(.012, Math.abs(x2 - x1)), h: Math.max(.025, Math.abs(y2 - y1) + .024) };
  }
  return { x: mark.x ?? .1, y: mark.y ?? .1, w: Math.max(.012, mark.w ?? .08), h: Math.max(.012, mark.h ?? .05) };
}

function moveMark(mark: PDFMark, dx: number, dy: number): PDFMark {
  if (mark.type === "symbol") {
    const size = markBounds(mark);
    return { ...mark, x: clampMarkPoint((mark.x ?? .5) + dx), y: clampMarkPoint((mark.y ?? .5) + dy), size: Number(mark.size) || size.h };
  }
  if (mark.type === "underline") {
    const y = clampMarkPoint((mark.y1 ?? .5) + dy);
    return { ...mark, x1: clampMarkPoint((mark.x1 ?? .1) + dx), x2: clampMarkPoint((mark.x2 ?? .2) + dx), y1: y, y2: y };
  }
  const bounds = markBounds(mark);
  const x = Math.max(0, Math.min(1 - bounds.w, bounds.x + dx));
  const y = Math.max(0, Math.min(1 - bounds.h, bounds.y + dy));
  return { ...mark, x, y };
}

function resizeMark(mark: PDFMark, handle: Handle, dx: number, dy: number): PDFMark {
  if (mark.type === "symbol") {
    const initial = Math.max(.014, Number(mark.size) || .026);
    const outwardX = handle.includes("e") ? Math.sign(dx) : handle.includes("w") ? -Math.sign(dx) : 0;
    const outwardY = handle.includes("s") ? Math.sign(dy) : handle.includes("n") ? -Math.sign(dy) : 0;
    const direction = (outwardX + outwardY) / (Number(Boolean(outwardX)) + Number(Boolean(outwardY)) || 1);
    const size = Math.max(.014, Math.min(.16, initial + direction * Math.max(Math.abs(dx), Math.abs(dy)) * 2));
    return { ...mark, size };
  }
  if (mark.type === "underline") {
    const x1 = mark.x1 ?? .1, x2 = mark.x2 ?? .2;
    const y = clampMarkPoint(mark.y1 ?? mark.y2 ?? .5);
    const moveFirstEndpoint = handle === "w" || handle === "nw" || handle === "sw" ? x1 <= x2 : x1 > x2;
    if (moveFirstEndpoint) return { ...mark, x1: clampMarkPoint(x1 + dx), y1: y, y2: y };
    return { ...mark, x2: clampMarkPoint(x2 + dx), y1: y, y2: y };
  }
  const initial = markBounds(mark);
  let left = initial.x, top = initial.y, right = initial.x + initial.w, bottom = initial.y + initial.h;
  if (handle.includes("w")) left += dx;
  if (handle.includes("e")) right += dx;
  if (handle.includes("n")) top += dy;
  if (handle.includes("s")) bottom += dy;
  left = Math.max(0, Math.min(.992, left));
  top = Math.max(0, Math.min(.992, top));
  right = Math.max(left + .008, Math.min(1, right));
  bottom = Math.max(top + .008, Math.min(1, bottom));
  const nextWidth = right - left, nextHeight = bottom - top;
  const patch: Partial<PDFMark> = {};
  if (mark.type === "text") {
    const areaScale = Math.sqrt((nextWidth * nextHeight) / Math.max(.0001, initial.w * initial.h));
    patch.fontSize = Math.max(7, Math.min(48, (mark.fontSize ?? 12) * areaScale));
  }
  return { ...mark, ...patch, x: left, y: top, w: nextWidth, h: nextHeight };
}

interface PageSurfaceProps {
  language: AppLanguage;
  document: PDFDocumentProxy;
  onPageSize: (pageNumber: number, size: { width: number; height: number }) => void;
  pageNumber: number;
  width: number;
  height: number;
  zoom: number;
  scrollRoot: HTMLDivElement | null;
  pins: StudyPin[];
  marks: PDFMark[];
  activeTool: MarkTool;
  activeColor: string;
  starCount: number;
  isAddingPin: boolean;
  selectedMarkId: string | null;
  onSelectMark: (id: string | null) => void;
  onTextMarkPlaced: () => void;
  onPlacePin: (page: number, x: number, y: number) => void;
  onUpdatePin: (id: string, patch: Partial<StudyPin>) => void;
  onOpenPin: (pin: StudyPin) => void;
  onAddMark: (mark: NewPDFMark) => string;
  onUpdateMark: (id: string, patch: Partial<PDFMark>) => void;
  pinOptions: readonly PinReferenceOption[];
  noteOptions: readonly NoteReferenceOption[];
  pdfOptions: readonly PDFReferenceOption[];
  tagOptions: readonly TagSummary[];
  onOpenTag?: (tag: string) => void;
  onNavigatePinReference?: (pinId: string) => void;
  onNavigateNote?: (noteId: string) => void;
  onNavigatePDFReference?: (fileId: string, page?: number) => void;
}

function PageSurface({
  language, document, onPageSize, pageNumber, width, height, zoom, scrollRoot, pins, marks, activeTool, activeColor,
  starCount, isAddingPin, selectedMarkId, onSelectMark, onTextMarkPlaced, onPlacePin, onUpdatePin, onOpenPin, onAddMark, onUpdateMark, pinOptions, noteOptions, pdfOptions, tagOptions, onOpenTag, onNavigatePinReference, onNavigateNote, onNavigatePDFReference
}: PageSurfaceProps) {
  const t = (key: TranslationKey) => translate(language, key);
  const frameRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const interactionRef = useRef<Interaction | null>(null);
  const pinInteractionRef = useRef<PinInteraction | null>(null);
  const skipPinClickRef = useRef<{ id: string; at: number } | null>(null);
  const [nearViewport, setNearViewport] = useState(false);
  const [page, setPage] = useState<PDFPageProxy | null>(null);
  const [drawStart, setDrawStart] = useState<{ x: number; y: number } | null>(null);
  const [drawPoint, setDrawPoint] = useState<{ x: number; y: number } | null>(null);
  const [interactionPreview, setInteractionPreview] = useState<PDFMark | null>(null);
  const [pinPreview, setPinPreview] = useState<StudyPin | null>(null);
  const [focusNewText, setFocusNewText] = useState(false);
  const [editingTextMarkId, setEditingTextMarkId] = useState<string | null>(null);

  useEffect(() => {
    const element = frameRef.current;
    if (!element) return;
    if (typeof IntersectionObserver === "undefined") {
      setNearViewport(true);
      return;
    }
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) setNearViewport(true);
    }, { root: scrollRoot, rootMargin: "1000px 0px" });
    observer.observe(element);
    return () => observer.disconnect();
  }, [scrollRoot]);

  // Fetch page objects only as they approach the viewport. The reader can
  // display the first page without waiting for metadata from every page.
  useEffect(() => {
    if (!nearViewport) return;
    let cancelled = false;
    setPage(null);
    void document.getPage(pageNumber).then(nextPage => {
      if (cancelled) return;
      const viewport = nextPage.getViewport({ scale: 1 });
      setPage(nextPage);
      onPageSize(pageNumber, { width: viewport.width, height: viewport.height });
    }).catch(error => {
      if (!cancelled) console.error("Page " + pageNumber + " could not be loaded.", error);
    });
    return () => { cancelled = true; };
  }, [document, pageNumber, nearViewport, onPageSize]);

  useEffect(() => {
    if ((!focusNewText && !editingTextMarkId) || !selectedMarkId || activeTool !== "select") return;
    const frame = window.requestAnimationFrame(() => {
      frameRef.current?.querySelector<HTMLElement>(`[data-mark-id="${selectedMarkId}"] [contenteditable="true"]`)?.focus();
    });
    setFocusNewText(false);
    return () => window.cancelAnimationFrame(frame);
  }, [focusNewText, selectedMarkId, activeTool, editingTextMarkId]);

  useEffect(() => {
    if (!page || !nearViewport || !canvasRef.current) return;
    let cancelled = false;
    let renderTask: { cancel: () => void } | null = null;
    const render = async () => {
      try {
        const viewport = page.getViewport({ scale: width / page.getViewport({ scale: 1 }).width });
        const canvas = canvasRef.current;
        if (!canvas) return;
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        canvas.width = Math.max(1, Math.floor(viewport.width * dpr));
        canvas.height = Math.max(1, Math.floor(viewport.height * dpr));
        canvas.style.width = viewport.width + "px";
        canvas.style.height = viewport.height + "px";
        const context = canvas.getContext("2d", { alpha: false });
        if (!context) throw new Error("Your browser could not render this PDF page.");
        context.setTransform(dpr, 0, 0, dpr, 0, 0);
        // PDF.js paints the configured white page background itself.
        renderTask = page.render({ canvas, canvasContext: context, viewport, background: "#ffffff" });
        await (renderTask as unknown as { promise: Promise<void> }).promise;
        page.cleanup();
      } catch (cause) {
        if (!cancelled && !(cause instanceof Error && cause.name === "RenderingCancelledException")) {
          console.error("Page " + pageNumber + " could not render.", cause);
        }
      }
    };
    void render();
    return () => {
      cancelled = true;
      try { renderTask?.cancel(); } catch { /* render may already be complete */ }
    };
  }, [page, pageNumber, width, zoom, nearViewport]);

  const pointFromEvent = (event: React.PointerEvent | React.MouseEvent) => {
    const rect = frameRef.current?.getBoundingClientRect();
    if (!rect || !rect.width || !rect.height) return { x: .5, y: .5 };
    return {
      x: clampMarkPoint((event.clientX - rect.left) / rect.width),
      y: clampMarkPoint((event.clientY - rect.top) / rect.height)
    };
  };

  const beginMarkInteraction = (event: React.PointerEvent<HTMLDivElement>, mark: PDFMark) => {
    if (activeTool !== "select") return;
    event.stopPropagation();
    onSelectMark(mark.id);
    if (mark.locked) return;
    const target = event.target as HTMLElement;
    if (target.closest("[contenteditable=true]")) return;
    const tagOrReference = target.closest("[data-study-tag], [data-pin-ref]");
    if (mark.type === "text" && tagOrReference && editingTextMarkId !== mark.id) return;
    const handle = target.closest("[data-resize-handle]")?.getAttribute("data-resize-handle") as Handle | null;
    const isTextDragHandle = !!target.closest("[data-text-drag-handle]");
    // A normal click enters text editing. The explicit grip moves the box.
    if (mark.type === "text" && !handle && !isTextDragHandle) {
      setEditingTextMarkId(mark.id);
      setFocusNewText(false);
      return;
    }
    const start = pointFromEvent(event);
    interactionRef.current = {
      id: mark.id,
      mode: handle ? "resize" : "move",
      handle: handle || undefined,
      start,
      initial: mark
    };
    frameRef.current?.setPointerCapture(event.pointerId);
  };

  const handlePinPointerDown = (event: React.PointerEvent<HTMLButtonElement>, pin: StudyPin) => {
    if (activeTool !== "select" || isAddingPin) return;
    event.stopPropagation();
    onSelectMark(null);
    pinInteractionRef.current = { pin, start: pointFromEvent(event), moved: false };
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const handlePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (isAddingPin || (event.target as HTMLElement).closest("[data-reader-marker],[data-reader-pin]")) return;
    if (activeTool === "select") {
      onSelectMark(null);
      return;
    }
    const point = pointFromEvent(event);
    setDrawStart(point);
    setDrawPoint(point);
    frameRef.current?.setPointerCapture(event.pointerId);
  };

  const handlePointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const point = pointFromEvent(event);
    if (pinInteractionRef.current) {
      const active = pinInteractionRef.current;
      const dx = point.x - active.start.x;
      const dy = point.y - active.start.y;
      if (!active.moved && Math.hypot(dx, dy) > .003) active.moved = true;
      if (active.moved) {
        setPinPreview({
          ...active.pin,
          x: clampMarkPoint(active.pin.x + dx),
          y: clampMarkPoint(active.pin.y + dy)
        });
      }
      return;
    }
    if (interactionRef.current) {
      const active = interactionRef.current;
      const dx = point.x - active.start.x;
      const dy = point.y - active.start.y;
      setInteractionPreview(active.mode === "move" ? moveMark(active.initial, dx, dy) : resizeMark(active.initial, active.handle || "se", dx, dy));
      return;
    }
    if (drawStart) setDrawPoint(point);
  };

  const handlePointerUp = (event: React.PointerEvent<HTMLDivElement>) => {
    const point = pointFromEvent(event);
    if (pinInteractionRef.current) {
      const active = pinInteractionRef.current;
      pinInteractionRef.current = null;
      if (active.moved) {
        const dx = point.x - active.start.x;
        const dy = point.y - active.start.y;
        onUpdatePin(active.pin.id, {
          x: clampMarkPoint(active.pin.x + dx),
          y: clampMarkPoint(active.pin.y + dy)
        });
        skipPinClickRef.current = { id: active.pin.id, at: Date.now() };
      }
      setPinPreview(null);
      return;
    }
    if (interactionRef.current) {
      const active = interactionRef.current;
      const dx = point.x - active.start.x;
      const dy = point.y - active.start.y;
      const next = active.mode === "move" ? moveMark(active.initial, dx, dy) : resizeMark(active.initial, active.handle || "se", dx, dy);
      if (Math.hypot(dx, dy) > .003) onUpdateMark(active.id, next);
      interactionRef.current = null;
      setInteractionPreview(null);
      return;
    }
    if (!drawStart) return;
    const start = drawStart;
    const end = point;
    const dx = Math.abs(end.x - start.x);
    const dy = Math.abs(end.y - start.y);
    setDrawStart(null);
    setDrawPoint(null);
    if (activeTool === "highlight" || activeTool === "bracket" || activeTool === "area") {
      if (dx < .008 || dy < .006) return;
      const x = Math.min(start.x, end.x), y = Math.min(start.y, end.y);
      const base = {
        page: pageNumber, color: activeColor, x, y,
        w: Math.min(1 - x, Math.max(.012, dx)),
        h: Math.min(1 - y, Math.max(.008, dy))
      };
      onAddMark({ ...base, type: activeTool === "highlight" ? "highlight" : activeTool === "bracket" ? "bracket" : "crop" });
    } else if (activeTool === "underline") {
      if (dx < .008) return;
      // Underlines represent a baseline, not a freehand stroke.
      const baselineY = clampMarkPoint((start.y + end.y) / 2);
      onAddMark({ type: "underline", page: pageNumber, color: activeColor, x1: start.x, y1: baselineY, x2: end.x, y2: baselineY });
    } else if (activeTool === "text") {
      const id = onAddMark({
        type: "text", page: pageNumber, color: activeColor,
        x: Math.min(end.x, .72), y: Math.min(end.y, .9), w: .26, h: .09,
        fontSize: 16, text: ""
      });
      onSelectMark(id);
      setEditingTextMarkId(id);
      setFocusNewText(true);
      onTextMarkPlaced();
    } else {
      const symbol = activeTool as PDFMarkSymbol;
      onAddMark({ type: "symbol", page: pageNumber, color: activeColor, x: end.x, y: end.y, symbol, size: .026, stars: symbol === "star" ? starCount : undefined });
    }
  };

  const cancelPointerInteraction = () => {
    interactionRef.current = null;
    pinInteractionRef.current = null;
    setPinPreview(null);
    setInteractionPreview(null);
    setDrawStart(null);
    setDrawPoint(null);
  };

  const handleClick = (event: React.MouseEvent<HTMLDivElement>) => {
    if (isAddingPin && !(event.target as HTMLElement).closest("[data-reader-marker],[data-reader-pin]")) {
      const point = pointFromEvent(event);
      onPlacePin(pageNumber, point.x, point.y);
    }
  };

  const previewRect = drawStart && drawPoint ? {
    x: Math.min(drawStart.x, drawPoint.x),
    y: Math.min(drawStart.y, drawPoint.y),
    w: Math.abs(drawPoint.x - drawStart.x),
    h: Math.abs(drawPoint.y - drawStart.y)
  } : null;

  const renderHandles = (mark: PDFMark) => {
    const handles: Handle[] = mark.type === "underline" ? ["w", "e"] :
      mark.type === "symbol" ? ["nw", "ne", "se", "sw"] :
      ["nw", "n", "ne", "e", "se", "s", "sw", "w"];
    return <>
      {mark.type === "text" && <button type="button" data-reader-marker data-text-drag-handle
        className="reader-text-drag-handle" aria-label={t("moveTextAnnotation")} title={t("dragToMoveText")}
        onPointerDown={event => { event.stopPropagation(); beginMarkInteraction(event as unknown as React.PointerEvent<HTMLDivElement>, mark); }}>
        <Grip size={12}/>
      </button>}
      {handles.map(handle => <button key={handle} type="button" data-reader-marker data-resize-handle={handle}
        className={"reader-resize-handle handle-" + handle} aria-label={t("resizeAnnotation") + ": " + markLabel(mark, t)} title={t("dragToResize")}
        onPointerDown={event => { event.stopPropagation(); beginMarkInteraction(event as unknown as React.PointerEvent<HTMLDivElement>, mark); }}/>)}
    </>;
  };

  return (
    <div ref={frameRef} className={"reader-page-frame" + (activeTool !== "select" || isAddingPin ? " page-placement-mode" : "")}
      style={{ width, height }} data-page-number={pageNumber}
      onPointerDown={handlePointerDown} onPointerMove={handlePointerMove} onPointerUp={handlePointerUp}
      onPointerCancel={cancelPointerInteraction} onLostPointerCapture={cancelPointerInteraction}
      onClick={handleClick}>
      {nearViewport && page ? <canvas ref={canvasRef} className="reader-canvas"/> : <div className="reader-page-placeholder" style={{ width, height }}/>}
      <div className="reader-annotation-layer" style={{ width, height, pointerEvents: activeTool === "select" ? "auto" : "none" }}>
        {marks.map(original => {
          const mark = interactionPreview?.id === original.id ? interactionPreview : original;
          const selected = selectedMarkId === original.id;
          const bounds = markBounds(mark);
          const wrapperStyle: React.CSSProperties = {
            left: bounds.x * 100 + "%", top: bounds.y * 100 + "%",
            width: bounds.w * 100 + "%", height: bounds.h * 100 + "%"
          };
          const interactionProps = {
            onPointerDown: (event: React.PointerEvent<HTMLDivElement>) => beginMarkInteraction(event, original),
            onDoubleClick: (event: React.MouseEvent<HTMLDivElement>) => {
              event.stopPropagation();
              onSelectMark(mark.id);
              if (mark.type === "text" && !mark.locked) setEditingTextMarkId(mark.id);
            }
          };
          let visual: React.ReactNode = null;
          if (mark.type === "highlight") visual = <div className="reader-mark-highlight" style={{ background: mark.color + "66" }}/>;
          else if (mark.type === "bracket") visual = <div className="reader-mark-bracket" style={{ borderColor: mark.color }}/>;
          else if (mark.type === "crop") visual = <div className="reader-mark-area" style={{ borderColor: mark.color }}/>;
          else if (mark.type === "underline") {
            const left = (Math.min(mark.x1 ?? .1, mark.x2 ?? .2) - bounds.x) * width;
            const top = ((mark.y1 ?? .5) - bounds.y) * height;
            const lineWidth = Math.max(2, Math.abs((mark.x2 ?? .2) - (mark.x1 ?? .1)) * width);
            visual = <div className="reader-mark-underline-visual" style={{ left, top, width: lineWidth, background: mark.color }}/>;
          } else if (mark.type === "symbol") {
            visual = <div className="reader-mark-symbol-visual" style={{ color: mark.color, fontSize: Math.max(14, (Number(mark.size) || .026) * height * 1.1) + "px" }}>{symbolGlyph(mark)}</div>;
          } else if (mark.type === "text") {
            visual = <div className={"reader-mark-text-visual" + (mark.quote ? " quoted" : "")}
              dir="auto"
              style={{
                color: mark.textColor || DEFAULT_TEXT_COLOR, background: "transparent", fontSize: (mark.fontSize ?? 16) + "px",
                fontWeight: mark.bold ? 700 : 400, fontStyle: mark.italic ? "italic" : "normal",
                textDecoration: mark.underline ? "underline" : "none",
                textAlign: mark.textAlign || "left"
              }}>
              <RichTextEditor language={language}
                value={typeof mark.textHtml === "string" ? mark.textHtml : plainTextToRichHtml(mark.text || "")}
                editable={selected && editingTextMarkId === mark.id && activeTool === "select" && !mark.locked}
                compact showToolbar={false} placeholder={t("writeYourNote")}
                pinOptions={pinOptions} noteOptions={noteOptions} pdfOptions={pdfOptions} tagOptions={tagOptions} onOpenTag={onOpenTag} onNavigatePinReference={onNavigatePinReference} onNavigateNote={onNavigateNote} onNavigatePDFReference={onNavigatePDFReference}
                onChange={html => onUpdateMark(mark.id, { textHtml: html, text: richHtmlToPlainText(html) })}
                onEditFinished={() => setEditingTextMarkId(null)}
              />
            </div>;
          } else if (mark.type === "image" && mark.src) {
            visual = <img className="reader-mark-image-visual" src={mark.src} alt={mark.alt || "PDF annotation image"}/>;
          }
          return (
            <div key={mark.id} data-reader-marker data-mark-id={mark.id} className={"reader-mark-object mark-" + mark.type + (selected ? " selected" : "") + (mark.locked ? " locked" : "")}
              style={wrapperStyle} {...interactionProps}>
              {visual}
              {selected && !mark.locked && renderHandles(mark)}
              {selected && isLockableMark(mark) && <button type="button" data-reader-marker className="reader-mark-lock-control"
                title={mark.locked ? t("unlockAnnotation") : t("lockAnnotation")} aria-label={mark.locked ? t("unlockAnnotation") : t("lockAnnotation")}
                onPointerDown={event => event.stopPropagation()}
                onClick={event => { event.stopPropagation(); onUpdateMark(mark.id, { locked: !mark.locked }); }}>
                {mark.locked ? <Unlock size={12}/> : <Lock size={12}/>}
              </button>}
            </div>
          );
        })}
        {previewRect && <div className={"reader-mark-preview " + activeTool} style={{
          left: previewRect.x * 100 + "%", top: previewRect.y * 100 + "%",
          width: Math.max(.01, previewRect.w * 100) + "%", height: Math.max(.01, previewRect.h * 100) + "%",
          borderColor: activeColor, background: activeTool === "highlight" ? activeColor + "55" : "transparent"
        }}/>}
      </div>
      <div className="reader-pin-layer" style={{ width, height }}>
        {pins.map(originalPin => {
          const pin = pinPreview?.id === originalPin.id ? pinPreview : originalPin;
          return <button key={pin.id} type="button" data-reader-pin data-reader-marker className="reader-pin"
            style={{ left: pin.x * 100 + "%", top: pin.y * 100 + "%" }}
            onPointerDown={event => handlePinPointerDown(event, originalPin)}
            onClick={event => {
              event.stopPropagation();
              const skipped = skipPinClickRef.current;
              if (skipped?.id === pin.id && Date.now() - skipped.at < 500) {
                skipPinClickRef.current = null;
                return;
              }
              onOpenPin(pin);
            }}
            aria-label={t("openNoteForPin").replace("{number}", String(pin.number))}
            title={t("pinOpenNote").replace("{number}", String(pin.number))}>{pin.number}</button>;
        })}
      </div>
    </div>
  );
}

export function PDFReader({
  language, title, pdfSource, onPrepareReadingCopy, pageNumber, initialMarkId = null, onPageChange, pins, isAddingPin, onToggleAddPin, onPlacePin, onUpdatePin, onOpenPin, onRestoreDocumentState,
  marks, onAddMark, onUpdateMark, onDeleteMark, onDeleteAllMarks, onBack, backlinks = [], onOpenBacklink,
  pinOptions = [], noteOptions = [], pdfOptions = [], tagOptions = [], onOpenTag, onNavigatePinReference, onNavigateNote, onNavigatePDFReference
}: Props) {
  const t = (key: TranslationKey) => translate(language, key);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const zoomAnchorRef = useRef<ZoomAnchor | null>(null);
  const zoomRef = useRef(1);
  const initialPage = useRef(pageNumber);
  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null);
  const [pageSizes, setPageSizes] = useState<{ width: number; height: number }[]>([]);
  const [pageWindow, setPageWindow] = useState({ start: 0, end: 10 });
  const [containerWidth, setContainerWidth] = useState(900);
  const [zoom, setZoom] = useState(1);
  const previousZoom = useRef(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [activeTool, setActiveTool] = useState<MarkTool>("select");
  const [activeColor, setActiveColor] = useState<string>(COLORS[0]);
  const [starCount, setStarCount] = useState(1);
  const [selectedMarkId, setSelectedMarkId] = useState<string | null>(initialMarkId);
  const [showRevisionGuide, setShowRevisionGuide] = useState(false);
  const [showBacklinks, setShowBacklinks] = useState(false);
  const [revisionFilter, setRevisionFilter] = useState<RevisionFilter>("tick");
  const [exporting, setExporting] = useState(false);
  const [showShortcutHelp, setShowShortcutHelp] = useState(false);
  const [shortcutBindings, setShortcutBindings] = useState<ReaderShortcutMap>(() => loadReaderShortcuts());
  const [recordingShortcutAction, setRecordingShortcutAction] = useState<MarkTool | null>(null);
  const [shortcutValidationMessage, setShortcutValidationMessage] = useState("");
  const editHistoryRef = useRef(createPDFEditHistory<StudyPin, PDFMark>());
  const [historyAvailability, setHistoryAvailability] = useState({ canUndo: false, canRedo: false });
  const refreshHistoryAvailability = useCallback(() => {
    const history = editHistoryRef.current;
    setHistoryAvailability({ canUndo: history.past.length > 0, canRedo: history.future.length > 0 });
  }, []);
  const undoEdit = useCallback(() => {
    const snapshot = undoPDFEdit(editHistoryRef.current);
    if (!snapshot) return;
    onRestoreDocumentState(snapshot.pins, snapshot.marks);
    setSelectedMarkId(null);
    refreshHistoryAvailability();
  }, [onRestoreDocumentState, refreshHistoryAvailability]);
  const redoEdit = useCallback(() => {
    const snapshot = redoPDFEdit(editHistoryRef.current);
    if (!snapshot) return;
    onRestoreDocumentState(snapshot.pins, snapshot.marks);
    setSelectedMarkId(null);
    refreshHistoryAvailability();
  }, [onRestoreDocumentState, refreshHistoryAvailability]);
  const [appDialog, setAppDialog] = useState<AppDialogConfig | null>(null);
  const updatePageSize = useCallback((targetPage: number, size: { width: number; height: number }) => {
    setPageSizes(current => {
      const index = targetPage - 1;
      if (index < 0 || index >= current.length) return current;
      const previous = current[index]!;
      if (Math.abs(previous.width - size.width) < .1 && Math.abs(previous.height - size.height) < .1) return current;
      const next = current.slice();
      next[index] = size;
      return next;
    });
  }, []);

  useEffect(() => { setSelectedMarkId(initialMarkId); }, [initialMarkId]);

  useEffect(() => {
    recordPDFEdit(editHistoryRef.current, { pins, marks });
    refreshHistoryAvailability();
  }, [pins, marks, refreshHistoryAvailability]);

  useEffect(() => {
    let cancelled = false;
    let destroy: (() => Promise<void>) | undefined;
    let fallbackPromise: Promise<boolean> | undefined;

    const prepareFallback = (cause: unknown): Promise<boolean> => {
      if (cancelled || !onPrepareReadingCopy) return Promise.resolve(false);
      if (fallbackPromise) return fallbackPromise;
      fallbackPromise = (async () => {
        setPdf(null);
        setPageSizes([]);
        setError("");
        setLoading(true);
        try {
          await onPrepareReadingCopy();
          // The parent swaps pdfSource to the locally prepared compatibility
          // copy, so this effect runs again and retries PDF.js against that copy.
          return true;
        } catch (fallbackCause) {
          if (!cancelled) {
            const originalMessage = cause instanceof Error ? cause.message : String(cause);
            const fallbackMessage = fallbackCause instanceof Error ? fallbackCause.message : String(fallbackCause);
            setError(originalMessage + " Shihab could not prepare a compatible reading copy: " + fallbackMessage);
            setLoading(false);
          }
          return true;
        }
      })();
      return fallbackPromise;
    };

    initialPage.current = pageNumber;
    setPdf(null);
    setPageSizes([]);
    setPageWindow({ start: 0, end: 10 });
    setLoading(true);
    setError("");
    const load = async () => {
      let loadingTask: { promise: Promise<PDFDocumentProxy>; destroy: () => Promise<void> } | null = null;
      const stopLoadingTask = async () => {
        const task = loadingTask;
        loadingTask = null;
        destroy = undefined;
        if (task) await task.destroy().catch(() => undefined);
      };
      try {
        const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
        if (cancelled) return;
        pdfjs.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

        class StoredPDFRangeTransport extends pdfjs.PDFDataRangeTransport {
          requestDataRange(begin: number, end: number) {
            void pdfSource.readRange(begin, end).then(bytes => {
              if (cancelled) return;
              if (bytes.byteLength !== end - begin) {
                throw new Error("The PDF library returned an incomplete byte range.");
              }
              this.onDataRange(begin, bytes);
            }).catch(async cause => {
              if (cancelled) return;
              await stopLoadingTask();
              const handled = await prepareFallback(cause);
              if (!handled && !cancelled) {
                setError(cause instanceof Error ? cause.message : "Could not read the stored PDF.");
                setLoading(false);
              }
            });
          }
        }

        const rangeTransport = new StoredPDFRangeTransport(pdfSource.length, new Uint8Array(0));
        loadingTask = pdfjs.getDocument({
          range: rangeTransport,
          rangeChunkSize: 256 * 1024,
          disableAutoFetch: true,
          disableStream: true,
          ...getLocalPDFJSAssetUrls(),
          cMapPacked: true,
          useWorkerFetch: true,
          useSystemFonts: true,
          useWasm: true
        });
        destroy = () => loadingTask ? loadingTask.destroy() : Promise.resolve();
        const document = await loadingTask.promise;
        if (cancelled) { await stopLoadingTask(); return; }

        // Only resolve the page the user is going to see first. The remaining
        // pages are described by estimates and fetched as they enter the window.
        const firstPageNumber = Math.max(1, Math.min(initialPage.current, document.numPages));
        const firstPage = await document.getPage(firstPageNumber);
        const firstViewport = firstPage.getViewport({ scale: 1 });
        if (cancelled) return;
        setPdf(document);
        setPageSizes(Array.from({ length: document.numPages }, () => ({
          width: firstViewport.width,
          height: firstViewport.height
        })));
        setPageWindow({
          start: Math.max(0, firstPageNumber - 4),
          end: Math.min(document.numPages, firstPageNumber + 7)
        });
        setLoading(false);
      } catch (cause) {
        if (cancelled) return;
        await stopLoadingTask();
        const handled = await prepareFallback(cause);
        if (!handled && !cancelled) {
          setError(cause instanceof Error ? cause.message : "The PDF could not be opened.");
          setLoading(false);
        }
      }
    };
    if (pdfSource.length > 0) void load();
    else { setLoading(false); setError("The PDF source is not ready yet."); }
    return () => { cancelled = true; if (destroy) void destroy(); };
  }, [pdfSource, onPrepareReadingCopy]);

  useEffect(() => {
    const element = scrollRef.current;
    if (!element) return;
    const update = () => setContainerWidth(Math.max(280, element.clientWidth - 56));
    update();
    if (typeof ResizeObserver === "undefined") {
      window.addEventListener("resize", update);
      return () => window.removeEventListener("resize", update);
    }
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  }, [showRevisionGuide]);

  const fitScale = pageSizes.length ? Math.min(1.35, containerWidth / pageSizes[0]!.width) : 1;
  const renderedPageSizes = useMemo(
    () => pageSizes.map(size => ({ width: size.width * fitScale * zoom, height: size.height * fitScale * zoom })),
    [pageSizes, fitScale, zoom]
  );
  const pageLayout = useMemo(() => {
    const offsets: number[] = [];
    let totalHeight = 0;
    for (const size of renderedPageSizes) {
      offsets.push(totalHeight);
      totalHeight += size.height + 20;
    }
    return { offsets, totalHeight };
  }, [renderedPageSizes]);

  useLayoutEffect(() => {
    const element = scrollRef.current;
    const previous = previousZoom.current;
    if (element && previous !== zoom && previous > 0) {
      const anchor = zoomAnchorRef.current;
      if (anchor && anchor.fromZoom > 0) {
        const ratio = zoom / anchor.fromZoom;
        element.scrollLeft = Math.max(0, (anchor.scrollLeft + anchor.startX) * ratio - anchor.currentX);
        element.scrollTop = Math.max(0, (anchor.scrollTop + anchor.startY) * ratio - anchor.currentY);
      } else {
        const ratio = zoom / previous;
        const centerX = element.clientWidth / 2;
        const centerY = element.clientHeight / 2;
        element.scrollLeft = Math.max(0, (element.scrollLeft + centerX) * ratio - centerX);
        element.scrollTop = Math.max(0, (element.scrollTop + centerY) * ratio - centerY);
      }
    }
    previousZoom.current = zoom;
    zoomRef.current = zoom;
    zoomAnchorRef.current = null;
  }, [zoom]);

  useEffect(() => {
    if (!renderedPageSizes.length) return;
    const target = Math.max(1, Math.min(renderedPageSizes.length, initialPage.current));
    setPageWindow({
      start: Math.max(0, target - 4),
      end: Math.min(renderedPageSizes.length, target + 7)
    });
    const frame = window.requestAnimationFrame(() => {
      const element = scrollRef.current;
      if (element) element.scrollTop = 24 + (pageLayout.offsets[target - 1] ?? 0);
    });
    return () => window.cancelAnimationFrame(frame);
  }, [pageSizes.length]);

  const setZoomAt = (nextZoom: number, viewportX: number, viewportY: number) => {
    const element = scrollRef.current;
    if (!element) return;
    const next = Math.max(.5, Math.min(4, nextZoom));
    if (Math.abs(next - zoomRef.current) < .001) return;
    zoomAnchorRef.current = {
      fromZoom: zoomRef.current,
      scrollLeft: element.scrollLeft,
      scrollTop: element.scrollTop,
      startX: viewportX,
      startY: viewportY,
      currentX: viewportX,
      currentY: viewportY
    };
    zoomRef.current = next;
    setZoom(next);
  };

  const adjustZoom = (amount: number) => {
    const element = scrollRef.current;
    if (!element) return;
    setZoomAt(zoomRef.current + amount, element.clientWidth / 2, element.clientHeight / 2);
  };

  const handleScroll = () => {
    const element = scrollRef.current;
    if (!element || !pageLayout.offsets.length) return;
    const contentTop = Math.max(0, element.scrollTop - 24);
    const contentBottom = Math.max(contentTop, element.scrollTop + element.clientHeight - 24);
    const findPage = (offset: number) => {
      let low = 0;
      let high = pageLayout.offsets.length - 1;
      while (low < high) {
        const middle = Math.floor((low + high + 1) / 2);
        if (pageLayout.offsets[middle]! <= offset) low = middle;
        else high = middle - 1;
      }
      return low;
    };
    const firstVisible = findPage(contentTop);
    const lastVisible = findPage(contentBottom);
    const nextStart = Math.max(0, firstVisible - 3);
    const nextEnd = Math.min(pageLayout.offsets.length, lastVisible + 5);
    setPageWindow(current => current.start === nextStart && current.end === nextEnd
      ? current
      : { start: nextStart, end: nextEnd });

    const centerPage = findPage(contentTop + Math.min(element.clientHeight * .42, 320));
    const nextPage = centerPage + 1;
    if (nextPage !== pageNumber) onPageChange(nextPage);
  };

  useEffect(() => { saveReaderShortcuts(shortcutBindings); }, [shortcutBindings]);

  const chooseTool = (tool: MarkTool) => {
    setActiveTool(tool);
    setSelectedMarkId(null);
    if (isAddingPin) onToggleAddPin();
  };

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.repeat) return;

      if (recordingShortcutAction) {
        if (event.key === "Escape") {
          event.preventDefault();
          setRecordingShortcutAction(null);
          setShortcutValidationMessage("");
          return;
        }
        const shortcut = normalizeShortcutEvent(event);
        if (!shortcut) return;
        event.preventDefault();
        const validation = validateReaderShortcut(shortcut, shortcutBindings, recordingShortcutAction);
        if (validation) {
          setShortcutValidationMessage(t(validation.includes("already assigned") ? "shortcutDuplicate" : validation.includes("reserved") ? "shortcutReserved" : "shortcutRequired"));
          return;
        }
        setShortcutBindings(current => ({ ...current, [recordingShortcutAction]: shortcut }));
        setRecordingShortcutAction(null);
        setShortcutValidationMessage("");
        return;
      }

      const editable = isEditableTarget(event.target);
      if ((event.ctrlKey || event.metaKey) && !editable) {
        const key = event.key.toLowerCase();
        if (key === "z") {
          event.preventDefault();
          if (event.shiftKey) redoEdit();
          else undoEdit();
          return;
        }
        if (key === "y") {
          event.preventDefault();
          redoEdit();
          return;
        }
      }
      if (editable) return;

      if (event.key === "Delete" || event.key === "Backspace") {
        if (!selectedMarkId || !marks.some(mark => mark.id === selectedMarkId)) return;
        event.preventDefault();
        onDeleteMark(selectedMarkId);
        setSelectedMarkId(null);
        return;
      }

      if (event.key === "Escape") {
        const hasActiveTool = activeTool !== "select" || isAddingPin || selectedMarkId !== null || showShortcutHelp;
        if (!hasActiveTool) return;
        event.preventDefault();
        if (isAddingPin) onToggleAddPin();
        setActiveTool("select");
        setSelectedMarkId(null);
        setShowShortcutHelp(false);
        return;
      }

      const shortcut = normalizeShortcutEvent(event);
      const tool = findReaderToolForShortcut(shortcut, shortcutBindings);
      if (!tool) return;
      event.preventDefault();
      chooseTool(tool);
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [activeTool, isAddingPin, marks, onDeleteMark, onToggleAddPin, recordingShortcutAction,
    selectedMarkId, showShortcutHelp, shortcutBindings, undoEdit, redoEdit]);

  const pageMarks = marks.filter(mark => mark.page === pageNumber);
  const selectedMark = marks.find(mark => mark.id === selectedMarkId) ?? null;
  const chooseAnnotationColor = (color: string) => {
    setActiveColor(color);
    if (selectedMark && selectedMark.type !== "text" && selectedMark.type !== "image" && selectedMark.color !== color) {
      onUpdateMark(selectedMark.id, { color });
    }
  };

  const revisionPages = useMemo(() => {
    const grouped = new Map<number, PDFMark[]>();
    if (revisionFilter !== "pins") {
      marks.filter(mark => mark.type === "symbol" && mark.symbol === revisionFilter)
        .forEach(mark => grouped.set(mark.page, [...(grouped.get(mark.page) ?? []), mark]));
    }
    return Array.from(grouped.entries()).sort((a, b) => a[0] - b[0]);
  }, [marks, revisionFilter]);
  const revisionPins = useMemo(() => sortPinsForRevisionGuide(pins), [pins]);

  const jumpToPage = (page: number) => {
    const target = Math.max(1, Math.min(pageSizes.length, page));
    setPageWindow({
      start: Math.max(0, target - 4),
      end: Math.min(pageSizes.length, target + 7)
    });
    window.requestAnimationFrame(() => {
      const element = scrollRef.current;
      if (element) element.scrollTo({
        top: 24 + (pageLayout.offsets[target - 1] ?? 0),
        behavior: "smooth"
      });
    });
    onPageChange(target);
  };

  const exportMarks = async () => {
    setExporting(true);
    try {
      const completePdf = await readPDFRangeSourceBlob(pdfSource);
      await exportAnnotatedPdf(completePdf, title, marks.filter(mark => mark.type !== "text" || !!mark.text?.trim()) as unknown as PDFAnnotation[], pins);
    } catch (cause) {
      setAppDialog({ title: t("exportErrorTitle"), message: cause instanceof Error ? cause.message : t("couldNotExportAnnotatedPdf"), confirmLabel: t("dialogClose") });
    } finally { setExporting(false); }
  };

  const addImage = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.currentTarget.value = "";
    if (!file) return;
    try {
      if (file.size > 8 * 1024 * 1024) throw new Error(t("imageTooLarge"));
      const bitmap = await createImageBitmap(file);
      const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      const context = canvas.getContext("2d");
      if (!context) throw new Error(t("imageProcessingUnavailable"));
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      bitmap.close();
      const src = canvas.toDataURL("image/jpeg", .82);
      const ratio = canvas.height / canvas.width;
      onAddMark({ type: "image", page: pageNumber, color: activeColor, x: .08, y: .08, w: .3, h: Math.min(.48, .3 * ratio), src, alt: file.name });
    } catch (cause) {
      setAppDialog({ title: t("imageErrorTitle"), message: cause instanceof Error ? cause.message : t("couldNotAddImage"), confirmLabel: t("dialogClose") });
    }
  };

  const deleteAll = () => {
    if (!marks.length) return;
    setAppDialog({
      title: t("deleteAnnotationsTitle"),
      message: t("confirmDeleteAnnotations").replace("{count}", String(marks.length)),
      confirmLabel: t("deleteAllAnnotationsButton"),
      cancelLabel: t("dialogCancel"),
      destructive: true,
      onConfirm: () => {
        onDeleteAllMarks();
        setSelectedMarkId(null);
      }
    });
  };

  return (
    <section className="reader-shell">
      <header className="reader-toolbar">
        <button className="reader-back" type="button" onClick={onBack} title={t("readerBackToLibrary")}><ArrowLeft size={17}/><span>{t("library")}</span></button>
        <div className="reader-title" title={title}>{title}</div>
        <div className="reader-controls">
          <span className="reader-page-count">{t("page")} {pageNumber} / {pageSizes.length || "—"}</span>
          <span className="reader-control-divider"/>
          <button type="button" onClick={() => adjustZoom(-.1)} disabled={zoom <= .5} title={t("zoomOut")}><Minus size={16}/></button>
          <span className="reader-zoom">{Math.round(zoom * 100)}%</span>
          <button type="button" onClick={() => adjustZoom(.1)} disabled={zoom >= 4} title={t("zoomIn")}><Plus size={16}/></button>
          <button type="button" onClick={() => void exportMarks()} disabled={exporting || loading || (!marks.length && !pins.length)} title={t("exportAnnotatedPdf")}><Download size={15}/></button>
          <button type="button" className="reader-history-button" onClick={undoEdit} disabled={!historyAvailability.canUndo}
            title={t("undo") + " (Ctrl+Z)"} aria-label={t("undo")}><Undo2 size={16}/></button>
          <button type="button" className="reader-history-button" onClick={redoEdit} disabled={!historyAvailability.canRedo}
            title={t("redo") + " (Ctrl+Y / Ctrl+Shift+Z)"} aria-label={t("redo")}><Redo2 size={16}/></button>
          <button type="button" className={showBacklinks ? "reader-history-button active" : "reader-history-button"}
            onClick={() => setShowBacklinks(value => !value)} aria-expanded={showBacklinks}
            title={t("backlinks")}><Network size={15}/></button>
          <button type="button" className={showRevisionGuide ? "revision-toggle active" : "revision-toggle"} onClick={() => setShowRevisionGuide(value => !value)} title={t("showHideRevisionGuide")}><PanelLeft size={15}/><span>{t("revisionGuide")}</span></button>
          <button type="button" className={isAddingPin ? "add-pin-button active" : "add-pin-button"} onClick={onToggleAddPin}><MapPin size={15}/>{isAddingPin ? t("clickPageToPlacePin") : t("addNumberedPin")}</button>
        </div>
      </header>

      {showBacklinks && (
        <aside className="reader-backlinks-drawer">
          <div className="reader-backlinks-heading">
            <strong>{t("referencedByNotes").replace("{count}", String(backlinks.length))}</strong>
            <button type="button" className="icon-button" onClick={() => setShowBacklinks(false)} aria-label={t("close")}><X size={15}/></button>
          </div>
          {backlinks.length ? backlinks.map(backlink => (
            <button key={backlink.id} type="button" className="reader-backlink-item" onClick={() => {
              setShowBacklinks(false);
              onOpenBacklink?.(backlink);
            }}>
              <span>{backlink.title}</span><small>{backlink.description}</small>
            </button>
          )) : <p className="reader-backlinks-empty">{t("noBacklinks")}</p>}
        </aside>
      )}

      <div className="annotation-toolbar">
        <div className="annotation-tool-buttons">
          {MARK_TOOLS.map(tool => {
            const label = t(MARK_TOOL_TRANSLATION_KEYS[tool.id]);
            const description = tool.id === "area" ? t("outlineArea") : label;
            return (
              <button key={tool.id} type="button" title={description + " · " + shortcutBindings[tool.id]} aria-label={label + " (" + shortcutBindings[tool.id] + ")" }
                className={activeTool === tool.id ? "annotation-tool active" : "annotation-tool"}
                onClick={() => chooseTool(tool.id)}>{tool.icon}<span>{label}</span></button>
            );
          })}
          <label className="annotation-tool image-tool" title={t("insertImage")}>
            <ImagePlus size={15}/><span>{t("image")}</span>
            <input type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={event => void addImage(event)}/>
          </label>
          <button type="button" className={showShortcutHelp ? "reader-shortcuts-toggle active" : "reader-shortcuts-toggle"}
            onClick={() => setShowShortcutHelp(value => !value)} aria-expanded={showShortcutHelp} title={t("showReaderShortcuts")}>
            <Keyboard size={15}/><span>{t("readerShortcuts")}</span>
          </button>
          <button type="button" className="annotation-delete-all" onClick={deleteAll} disabled={!marks.length} title={t("deleteAllPdfAnnotations")}><Trash2 size={15}/></button>
          {activeTool === "star" && <select className="annotation-star-select" aria-label={t("starPriority")} value={starCount} onChange={event => setStarCount(Number(event.target.value))}>
            {Array.from({ length: 7 }, (_, index) => index + 1).map(value => <option key={value} value={value}>{"★".repeat(value)}</option>)}
          </select>}
          {selectedMark?.type === "text" && (
            <div className="pdf-text-format-tools" role="toolbar" aria-label={t("textFormatting")}>
              <span className="pdf-format-label">{t("toolText")}</span>
              <select aria-label={t("textSize")} value={selectedMark.fontSize ?? 16}
                onMouseDown={event => event.stopPropagation()}
                onChange={event => onUpdateMark(selectedMark.id, { fontSize: Number(event.target.value) })}>
                {[10, 12, 14, 16, 18, 22, 26, 32, 40].map(size => <option key={size} value={size}>{size}px</option>)}
              </select>
              <button type="button" aria-label={t("bold")} title={t("bold")} aria-pressed={!!selectedMark.bold}
                className={selectedMark.bold ? "active" : ""} onMouseDown={event => event.preventDefault()}
                onClick={() => onUpdateMark(selectedMark.id, { bold: !selectedMark.bold })}><Bold size={15}/></button>
              <button type="button" aria-label={t("italic")} title={t("italic")} aria-pressed={!!selectedMark.italic}
                className={selectedMark.italic ? "active" : ""} onMouseDown={event => event.preventDefault()}
                onClick={() => onUpdateMark(selectedMark.id, { italic: !selectedMark.italic })}><Italic size={15}/></button>
              <button type="button" aria-label={t("underline")} title={t("underline")} aria-pressed={!!selectedMark.underline}
                className={selectedMark.underline ? "active" : ""} onMouseDown={event => event.preventDefault()}
                onClick={() => onUpdateMark(selectedMark.id, { underline: !selectedMark.underline })}><Underline size={15}/></button>
              <button type="button" aria-label={t("quoteStyle")} title={t("quoteBlock")} aria-pressed={!!selectedMark.quote}
                className={selectedMark.quote ? "active" : ""} onMouseDown={event => event.preventDefault()}
                onClick={() => onUpdateMark(selectedMark.id, { quote: !selectedMark.quote })}><Quote size={15}/></button>
              <select aria-label={t("textAlignment")} value={selectedMark.textAlign || "left"}
                onMouseDown={event => event.preventDefault()}
                onChange={event => onUpdateMark(selectedMark.id, { textAlign: event.target.value as "left" | "center" | "right" })}>
                <option value="left">{t("left")}</option><option value="center">{t("center")}</option><option value="right">{t("right")}</option>
              </select>
              <div className="pdf-text-color-palette" role="group" aria-label={t("textColour")}>
                <Palette size={14}/>
                {TEXT_COLORS.map(color => <button key={color} type="button"
                  className={"pdf-text-color-swatch" + ((selectedMark.textColor || DEFAULT_TEXT_COLOR) === color ? " active" : "")}
                  style={{ background: color }}
                  aria-label={t("setTextColour") + " " + color}
                  aria-pressed={(selectedMark.textColor || DEFAULT_TEXT_COLOR) === color}
                  onMouseDown={event => event.preventDefault()}
                  onClick={() => onUpdateMark(selectedMark.id, { textColor: color })}/>)}
                <input className="pdf-text-color-custom" type="color" value={selectedMark.textColor || DEFAULT_TEXT_COLOR}
                  aria-label={t("chooseCustomTextColour")} title={t("chooseCustomTextColour")}
                  onMouseDown={event => event.preventDefault()}
                  onChange={event => onUpdateMark(selectedMark.id, { textColor: event.target.value })}/>
              </div>
            </div>
          )}
        </div>
        <div className="annotation-colors" aria-label={t("annotationColour")}>
          {COLORS.map(color => <button key={color} type="button" aria-label={"Choose " + color + " annotation colour"}
            className={activeColor === color ? "annotation-color active" : "annotation-color"}
            style={{ background: color }} onClick={() => chooseAnnotationColor(color)}/>)}
        </div>
      </div>

      {showShortcutHelp && (
        <div className="reader-shortcut-panel" role="region" aria-label={t("readerShortcutsAria")}>
          <div className="reader-shortcut-panel-heading">
            <strong>{t("readerShortcutPanelTitle")}</strong>
            <button type="button" className="quiet-button" onClick={() => {
              setShortcutBindings({ ...DEFAULT_READER_SHORTCUTS });
              setRecordingShortcutAction(null);
              setShortcutValidationMessage("");
            }}>{t("restoreDefaults")}</button>
          </div>
          {READER_TOOL_IDS.map(id => {
            const label = t(MARK_TOOL_TRANSLATION_KEYS[id]);
            return <div className="reader-shortcut-item" key={id}>
              <span>{label}</span>
              <kbd>{shortcutBindings[id]}</kbd>
              <button type="button" className={recordingShortcutAction === id ? "quiet-button active" : "quiet-button"}
                onClick={() => { setRecordingShortcutAction(id); setShortcutValidationMessage(t("shortcutCaptureHint")); }}>
                {recordingShortcutAction === id ? t("pressKeys") : t("changeShortcut")}
              </button>
            </div>;
          })}
          <p className="reader-shortcut-note">{t("shortcutFocusHint")}</p>
          {shortcutValidationMessage && <p className="reader-shortcut-note" role="status">{shortcutValidationMessage}</p>}
        </div>
      )}

      <div className="reader-content">
        {showRevisionGuide && (
          <aside className="revision-sidebar">
            <div className="revision-sidebar-header"><div><strong>{t("revisionGuide")}</strong><small>{t("chooseMarkForPages")}</small></div>
              <button type="button" onClick={() => setShowRevisionGuide(false)} title={t("closeRevisionGuide")}><X size={15}/></button>
            </div>
            <div className="revision-filter-list">
              {REVISION_FILTERS.map(item => {
                const count = marks.filter(mark => mark.type === "symbol" && mark.symbol === item.id).length;
                return <button key={item.id} type="button" className={revisionFilter === item.id ? "revision-filter active" : "revision-filter"}
                  onClick={() => setRevisionFilter(item.id)}>
                  <span className="revision-glyph">{item.glyph}</span><span>{t(({ tick: "toolMustRevise", memorise: "toolMemorise", square: "toolImportant", arrow: "toolReadPassage", "optional-arrow": "toolOptional", star: "toolStars" } as const)[item.id])}</span><small>{count}</small>
                </button>;
              })}
              <button type="button" className={revisionFilter === "pins" ? "revision-filter active" : "revision-filter"}
                onClick={() => setRevisionFilter("pins")}>
                <span className="revision-glyph">#</span><span>{t("revisionPins")}</span><small>{pins.length}</small>
              </button>
            </div>
            <p className="revision-description">{revisionFilter === "pins" ? t("revisionPinsDescription") : t(({ tick: "revisionBookmarkDescription", memorise: "revisionMemoriseDescription", square: "revisionImportantDescription", arrow: "revisionPassageDescription", "optional-arrow": "revisionOptionalDescription", star: "revisionStarsDescription" } as const)[revisionFilter])}</p>
            {revisionFilter === "tick" && <p className="revision-bookmark-note">{t("bookmarkExplanation")}</p>}
            <div className="revision-page-list">
              {revisionFilter === "pins" ? (
                revisionPins.length ? revisionPins.map(pin => (
                  <button type="button" key={pin.id} onClick={() => { jumpToPage(pin.page); onOpenPin(pin); }}
                    className={pageNumber === pin.page ? "revision-page revision-pin-item active" : "revision-page revision-pin-item"}>
                    <span>{t("numberedPin")} {pin.number}{pin.noteTitle.trim() && pin.noteTitle !== "Pin " + pin.number ? " · " + pin.noteTitle : ""}</span>
                    <small>{t("page")} {pin.page}</small>
                  </button>
                )) : <div className="revision-empty">{t("noNumberedPinsYet")}</div>
              ) : revisionPages.length ? revisionPages.map(([page, pageMarks]) => (
                <button type="button" key={page} onClick={() => jumpToPage(page)} className={pageNumber === page ? "revision-page active" : "revision-page"}>
                  <span>{t("page")} {page}</span><small>{pageMarks.length === 1 ? t("pageMark").replace("{count}", "1") : t("pageMarks").replace("{count}", String(pageMarks.length))}</small>
                </button>
              )) : <div className="revision-empty">{t("noPagesWithMark")}</div>}
            </div>
          </aside>
        )}

        <div ref={scrollRef} className={(isAddingPin || activeTool !== "select") ? "reader-scroll placing-pin" : "reader-scroll"}
          onScroll={handleScroll}
>
          {loading && <div className="reader-state">{t("openingPdf")}</div>}
          {error && <div className="reader-state reader-error">{error}</div>}
          {!loading && !error && pdf && pageSizes.length > 0 && (
            <>
              <div className="reader-virtual-spacer" style={{ height: pageLayout.offsets[pageWindow.start] ?? 0 }} aria-hidden="true"/>
              {pageSizes.slice(pageWindow.start, pageWindow.end).map((size, relativeIndex) => {
                const index = pageWindow.start + relativeIndex;
                const currentPage = index + 1;
                const rendered = renderedPageSizes[index]!;
                return <div key={currentPage} className="reader-page-slot">
                  <PageSurface language={language} document={pdf} pageNumber={currentPage} onPageSize={updatePageSize}
                    width={rendered.width} height={rendered.height} zoom={zoom} scrollRoot={scrollRef.current}
                    pins={pins.filter(pin => pin.page === currentPage)} marks={marks.filter(mark => mark.page === currentPage)}
                    activeTool={activeTool} activeColor={activeColor} starCount={starCount} isAddingPin={isAddingPin}
                    selectedMarkId={selectedMarkId} onSelectMark={setSelectedMarkId} onTextMarkPlaced={() => setActiveTool("select")} onPlacePin={onPlacePin}
                    onUpdatePin={onUpdatePin} onOpenPin={onOpenPin} onAddMark={onAddMark} onUpdateMark={onUpdateMark}
                    pinOptions={pinOptions} noteOptions={noteOptions} pdfOptions={pdfOptions} tagOptions={tagOptions}
                    onOpenTag={onOpenTag} onNavigatePinReference={onNavigatePinReference} onNavigateNote={onNavigateNote}
                    onNavigatePDFReference={onNavigatePDFReference}/>
                </div>;
              })}
              <div className="reader-virtual-spacer" style={{ height: Math.max(0, pageLayout.totalHeight - (pageLayout.offsets[pageWindow.end] ?? pageLayout.totalHeight)) }} aria-hidden="true"/>
            </>
          )}
        </div>
      </div>

      <footer className="reader-footer">
        <span>{t("readerCounts").replace("{pins}", String(pins.length)).replace("{marks}", String(marks.length))}</span>
        <span>{isAddingPin ? t("readerPinPlaceHint") : activeTool === "select" ? t("readerScrollZoomHint") : activeTool === "text" ? t("readerTextPlaceHint") : t("readerDrawPrefix") + " " + (activeTool === "area" ? t("toolAreaMarker") : t(MARK_TOOL_TRANSLATION_KEYS[activeTool])) + "."}</span>
      </footer>

      {pageMarks.length > 0 && (
        <section className="annotation-list">
          <div className="annotation-list-heading"><strong>{t("pageAnnotations").replace("{page}", String(pageNumber))}</strong><span>{pageMarks.length}</span></div>
          <div className="annotation-list-items">
            {pageMarks.map(mark => <div key={mark.id} className={selectedMarkId === mark.id ? "annotation-list-item selected" : "annotation-list-item"}>
              <button type="button" className="annotation-list-select" onClick={() => setSelectedMarkId(mark.id)}>{markLabel(mark, t)}</button>
              <button type="button" title={t("deleteAnnotation")} onClick={() => { onDeleteMark(mark.id); if (selectedMarkId === mark.id) setSelectedMarkId(null); }}><Trash2 size={13}/></button>
            </div>)}
          </div>
        </section>
      )}
      {appDialog && <AppDialog {...appDialog} closeLabel={t("dialogClose")} onClose={() => setAppDialog(null)}/>}
    </section>
  );
}
