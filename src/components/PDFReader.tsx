import React, { useEffect, useMemo, useRef, useState } from "react";
import type { PDFDocumentProxy, PDFPageProxy } from "pdfjs-dist/types/src/display/api";
import {
  ArrowLeft, MapPin, Minus, Plus, MousePointer, Highlighter, Underline, Brackets,
  Square, Check, ArrowRight, Star, Type, ImagePlus, Crop, Trash2, X, Save,
  Download, PanelLeft, Lock, Unlock, Bold, Italic, Quote, AlignLeft, AlignCenter, AlignRight
} from "lucide-react";
import pdfWorkerUrl from "pdfjs-dist/legacy/build/pdf.worker.min.mjs?url";
import type { StudyPin } from "../utils/pinNotes";
import type { PDFMark, PDFMarkSymbol } from "../utils/pdfMarks";
import type { PDFAnnotation } from "./pdfTypes";
import { MARK_MEANINGS } from "./pdfTypes";
import { exportAnnotatedPdf } from "../utils/pdfExport";
import { clampMarkPoint } from "../utils/pdfMarks";

type MarkTool = "select" | "highlight" | "underline" | "bracket" | "area" | PDFMarkSymbol | "text";
type NewPDFMark = Omit<PDFMark, "id" | "createdAt" | "updatedAt">;
type Handle = "n" | "ne" | "e" | "se" | "s" | "sw" | "w" | "nw";
type Interaction = { id: string; mode: "move" | "resize"; handle?: Handle; start: { x: number; y: number }; initial: PDFMark };
type RevisionFilter = "tick" | "memorise" | "square" | "arrow" | "optional-arrow" | "star";

interface Props {
  title: string;
  pdfUrl: string;
  pageNumber: number;
  onPageChange: (page: number) => void;
  pins: StudyPin[];
  isAddingPin: boolean;
  onToggleAddPin: () => void;
  onPlacePin: (page: number, x: number, y: number) => void;
  onOpenPin: (pin: StudyPin) => void;
  marks: PDFMark[];
  onAddMark: (mark: NewPDFMark) => string;
  onUpdateMark: (id: string, patch: Partial<PDFMark>) => void;
  onDeleteMark: (id: string) => void;
  onDeleteAllMarks: () => void;
  onBack: () => void;
}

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
const REVISION_FILTERS: { id: RevisionFilter; label: string; description: string; glyph: string }[] = [
  { id: "tick", label: "Bookmarks", description: MARK_MEANINGS.tick.label || "Highest priority; do not skip.", glyph: "✓" },
  { id: "memorise", label: "Memorise", description: MARK_MEANINGS.memorise.label || "Memorise exact wording.", glyph: "M" },
  { id: "square", label: "Important", description: MARK_MEANINGS.square.label || "Read the complete numbered item.", glyph: "□" },
  { id: "arrow", label: "Read passage", description: MARK_MEANINGS.arrow.label || "Read the complete passage.", glyph: "➜" },
  { id: "optional-arrow", label: "Optional", description: MARK_MEANINGS["optional-arrow"].label || "Lower-priority optional reading.", glyph: "⇢" },
  { id: "star", label: "Star ratings", description: "Use the number of stars to grade importance.", glyph: "★" }
];

function markLabel(mark: PDFMark): string {
  if (mark.type === "text") return (mark.text || "Text note").slice(0, 60);
  if (mark.type === "image") return mark.alt || "Image";
  if (mark.type === "crop") return "Area marker · page " + mark.page;
  if (mark.type === "highlight") return "Highlight";
  if (mark.type === "underline") return "Underline";
  if (mark.type === "bracket") return "Bracket";
  if (mark.type === "symbol") {
    if (mark.symbol === "tick") return "✓ Must revise";
    if (mark.symbol === "square") return "□ Important";
    if (mark.symbol === "arrow") return "➜ Read passage";
    if (mark.symbol === "optional-arrow") return "⇢ Optional";
    if (mark.symbol === "memorise") return "M Memorise";
    return "★".repeat(mark.stars || 1);
  }
  return "Annotation";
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
    return { ...mark, x1: clampMarkPoint((mark.x1 ?? .1) + dx), x2: clampMarkPoint((mark.x2 ?? .2) + dx), y1: clampMarkPoint((mark.y1 ?? .5) + dy), y2: clampMarkPoint((mark.y2 ?? mark.y1 ?? .5) + dy) };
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
    const moveFirstEndpoint = handle === "w" || handle === "nw" || handle === "sw" ? x1 <= x2 : x1 > x2;
    if (moveFirstEndpoint) return { ...mark, x1: clampMarkPoint(x1 + dx), y1: clampMarkPoint((mark.y1 ?? .5) + dy) };
    return { ...mark, x2: clampMarkPoint(x2 + dx), y2: clampMarkPoint((mark.y2 ?? mark.y1 ?? .5) + dy) };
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
  page: PDFPageProxy;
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
  onOpenPin: (pin: StudyPin) => void;
  onAddMark: (mark: NewPDFMark) => string;
  onUpdateMark: (id: string, patch: Partial<PDFMark>) => void;
}

function PageSurface({
  page, pageNumber, width, height, zoom, scrollRoot, pins, marks, activeTool, activeColor,
  starCount, isAddingPin, selectedMarkId, onSelectMark, onTextMarkPlaced, onPlacePin, onOpenPin, onAddMark, onUpdateMark
}: PageSurfaceProps) {
  const frameRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const interactionRef = useRef<Interaction | null>(null);
  const [nearViewport, setNearViewport] = useState(false);
  const [drawStart, setDrawStart] = useState<{ x: number; y: number } | null>(null);
  const [drawPoint, setDrawPoint] = useState<{ x: number; y: number } | null>(null);
  const [interactionPreview, setInteractionPreview] = useState<PDFMark | null>(null);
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

  useEffect(() => {
    if ((!focusNewText && !editingTextMarkId) || !selectedMarkId || activeTool !== "select") return;
    const frame = window.requestAnimationFrame(() => {
      frameRef.current?.querySelector<HTMLElement>(`[data-mark-id="${selectedMarkId}"] [contenteditable="true"]`)?.focus();
    });
    setFocusNewText(false);
    return () => window.cancelAnimationFrame(frame);
  }, [focusNewText, selectedMarkId, activeTool, editingTextMarkId]);

  useEffect(() => {
    if (!nearViewport || !canvasRef.current) return;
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
        context.fillStyle = "#ffffff";
        context.fillRect(0, 0, viewport.width, viewport.height);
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
    const handle = target.closest("[data-resize-handle]")?.getAttribute("data-resize-handle") as Handle | null;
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
    if (interactionRef.current) {
      const active = interactionRef.current;
      const dx = point.x - active.start.x;
      const dy = point.y - active.start.y;
      const next = active.mode === "move" ? moveMark(active.initial, dx, dy) : resizeMark(active.initial, active.handle || "se", dx, dy);
      onUpdateMark(active.id, next);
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
      if (dx < .008 && dy < .008) return;
      onAddMark({ type: "underline", page: pageNumber, color: activeColor, x1: start.x, y1: start.y, x2: end.x, y2: end.y });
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
    return handles.map(handle => <button key={handle} type="button" data-reader-marker data-resize-handle={handle}
      className={"reader-resize-handle handle-" + handle} aria-label={"Resize " + markLabel(mark)} title="Drag to resize"
      onPointerDown={event => { event.stopPropagation(); beginMarkInteraction(event as unknown as React.PointerEvent<HTMLDivElement>, mark); }}/>);
  };

  return (
    <div ref={frameRef} className={"reader-page-frame" + (activeTool !== "select" || isAddingPin ? " page-placement-mode" : "")}
      style={{ width, height }} data-page-number={pageNumber}
      onPointerDown={handlePointerDown} onPointerMove={handlePointerMove} onPointerUp={handlePointerUp}
      onPointerCancel={() => { interactionRef.current = null; setInteractionPreview(null); setDrawStart(null); setDrawPoint(null); }}
      onClick={handleClick}>
      {nearViewport ? <canvas ref={canvasRef} className="reader-canvas"/> : <div className="reader-page-placeholder" style={{ width, height }}/>}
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
            const left = ((mark.x1 ?? .1) - bounds.x) * width;
            const top = ((mark.y1 ?? .5) - bounds.y) * height;
            const lineWidth = Math.max(2, Math.hypot(((mark.x2 ?? .2) - (mark.x1 ?? .1)) * width, ((mark.y2 ?? mark.y1 ?? .5) - (mark.y1 ?? .5)) * height));
            const angle = Math.atan2(((mark.y2 ?? mark.y1 ?? .5) - (mark.y1 ?? .5)) * height, ((mark.x2 ?? .2) - (mark.x1 ?? .1)) * width) * 180 / Math.PI;
            visual = <div className="reader-mark-underline-visual" style={{ left, top, width: lineWidth, transform: "rotate(" + angle + "deg)", background: mark.color }}/>;
          } else if (mark.type === "symbol") {
            visual = <div className="reader-mark-symbol-visual" style={{ color: mark.color, fontSize: Math.max(14, (Number(mark.size) || .026) * height * 1.1) + "px" }}>{symbolGlyph(mark)}</div>;
          } else if (mark.type === "text") {
            visual = <div className={"reader-mark-text-visual" + (mark.quote ? " quoted" : "")}
              dir="auto" contentEditable={selected && editingTextMarkId === mark.id && activeTool === "select" && !mark.locked}
              suppressContentEditableWarning
              data-placeholder="Type here…"
              style={{
                color: "#202335", fontSize: (mark.fontSize ?? 16) + "px",
                fontWeight: mark.bold ? 700 : 400, fontStyle: mark.italic ? "italic" : "normal",
                textDecoration: mark.underline ? "underline" : "none",
                textAlign: mark.textAlign || "left"
              }}
              onBlur={event => { onUpdateMark(mark.id, { text: event.currentTarget.innerText }); setEditingTextMarkId(null); }}
            >{mark.text}</div>;
          } else if (mark.type === "image" && mark.src) {
            visual = <img className="reader-mark-image-visual" src={mark.src} alt={mark.alt || "PDF annotation image"}/>;
          }
          return (
            <div key={mark.id} data-reader-marker data-mark-id={mark.id} className={"reader-mark-object mark-" + mark.type + (selected ? " selected" : "") + (mark.locked ? " locked" : "")}
              style={wrapperStyle} {...interactionProps}>
              {visual}
              {selected && !mark.locked && renderHandles(mark)}
              {selected && isLockableMark(mark) && <button type="button" data-reader-marker className="reader-mark-lock-control"
                title={mark.locked ? "Unlock annotation" : "Lock annotation"} aria-label={mark.locked ? "Unlock annotation" : "Lock annotation"}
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
        {pins.map(pin => <button key={pin.id} type="button" data-reader-pin data-reader-marker className="reader-pin"
          style={{ left: pin.x * 100 + "%", top: pin.y * 100 + "%" }}
          onClick={event => { event.stopPropagation(); onOpenPin(pin); }}
          aria-label={"Open note for pin " + pin.number} title={"Pin " + pin.number + " · open note"}>{pin.number}</button>)}
      </div>
    </div>
  );
}

export function PDFReader({
  title, pdfUrl, pageNumber, onPageChange, pins, isAddingPin, onToggleAddPin, onPlacePin, onOpenPin,
  marks, onAddMark, onUpdateMark, onDeleteMark, onDeleteAllMarks, onBack
}: Props) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const pageRefs = useRef<Record<number, HTMLDivElement | null>>({});
  const initialPage = useRef(pageNumber);
  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null);
  const [pageSizes, setPageSizes] = useState<{ width: number; height: number }[]>([]);
  const [pageProxies, setPageProxies] = useState<PDFPageProxy[]>([]);
  const [containerWidth, setContainerWidth] = useState(900);
  const [zoom, setZoom] = useState(1);
  const previousZoom = useRef(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [activeTool, setActiveTool] = useState<MarkTool>("select");
  const [activeColor, setActiveColor] = useState<string>(COLORS[0]);
  const [starCount, setStarCount] = useState(1);
  const [selectedMarkId, setSelectedMarkId] = useState<string | null>(null);
  const [showRevisionGuide, setShowRevisionGuide] = useState(false);
  const [revisionFilter, setRevisionFilter] = useState<RevisionFilter>("tick");
  const [exporting, setExporting] = useState(false);

  useEffect(() => {
    let cancelled = false;
    let destroy: (() => Promise<void>) | undefined;
    setPdf(null);
    setPageSizes([]);
    setPageProxies([]);
    setLoading(true);
    setError("");
    const load = async () => {
      try {
        const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
        if (cancelled) return;
        pdfjs.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
        const task = pdfjs.getDocument({ url: pdfUrl });
        destroy = () => task.destroy();
        const document = await task.promise;
        if (cancelled) { await task.destroy(); return; }
        setPdf(document);
        const loadedPages = await Promise.all(Array.from({ length: document.numPages }, async (_, index) => {
          const page = await document.getPage(index + 1);
          const viewport = page.getViewport({ scale: 1 });
          return { page, size: { width: viewport.width, height: viewport.height } };
        }));
        if (cancelled) return;
        setPageProxies(loadedPages.map(item => item.page));
        setPageSizes(loadedPages.map(item => item.size));
        setLoading(false);
      } catch (cause) {
        if (!cancelled) {
          setError(cause instanceof Error ? cause.message : "The PDF could not be opened.");
          setLoading(false);
        }
      }
    };
    if (pdfUrl) void load();
    else { setLoading(false); setError("The rasterized PDF is not ready yet."); }
    return () => { cancelled = true; if (destroy) void destroy(); };
  }, [pdfUrl]);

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
  const renderedPageSizes = pageSizes.map(size => ({ width: size.width * fitScale * zoom, height: size.height * fitScale * zoom }));

  useEffect(() => {
    const element = scrollRef.current;
    const previous = previousZoom.current;
    if (element && previous !== zoom && previous > 0) {
      const ratio = zoom / previous;
      element.scrollTop *= ratio;
      element.scrollLeft *= ratio;
    }
    previousZoom.current = zoom;
  }, [zoom]);

  useEffect(() => {
    if (!renderedPageSizes.length) return;
    const target = Math.max(1, Math.min(renderedPageSizes.length, initialPage.current));
    const frame = pageRefs.current[target];
    if (frame) frame.scrollIntoView({ block: "start" });
  }, [pageSizes.length]);

  const handleWheel = (event: React.WheelEvent<HTMLDivElement>) => {
    // Firefox and Chromium expose desktop trackpad pinch as a Ctrl+wheel event.
    if (!event.ctrlKey) return;
    event.preventDefault();
    const factor = Math.exp(-event.deltaY * .008);
    setZoom(current => Math.max(.5, Math.min(4, current * factor)));
  };

  const handleScroll = () => {
    const element = scrollRef.current;
    if (!element) return;
    const center = element.getBoundingClientRect().top + Math.min(element.clientHeight * .42, 320);
    let closestPage = pageNumber;
    let closestDistance = Number.POSITIVE_INFINITY;
    for (const [key, frame] of Object.entries(pageRefs.current)) {
      if (!frame) continue;
      const rect = frame.getBoundingClientRect();
      const distance = center < rect.top ? rect.top - center : center > rect.bottom ? center - rect.bottom : 0;
      if (distance < closestDistance) { closestDistance = distance; closestPage = Number(key); }
    }
    if (closestPage && closestPage !== pageNumber) onPageChange(closestPage);
  };

  const chooseTool = (tool: MarkTool) => {
    setActiveTool(tool);
    setSelectedMarkId(null);
    if (isAddingPin) onToggleAddPin();
  };

  const pageMarks = marks.filter(mark => mark.page === pageNumber);
  const selectedMark = marks.find(mark => mark.id === selectedMarkId) ?? null;

  const revisionPages = useMemo(() => {
    const grouped = new Map<number, PDFMark[]>();
    marks.filter(mark => mark.type === "symbol" && mark.symbol === revisionFilter)
      .forEach(mark => grouped.set(mark.page, [...(grouped.get(mark.page) ?? []), mark]));
    return Array.from(grouped.entries()).sort((a, b) => a[0] - b[0]);
  }, [marks, revisionFilter]);

  const jumpToPage = (page: number) => {
    pageRefs.current[page]?.scrollIntoView({ behavior: "smooth", block: "start" });
    onPageChange(page);
  };

  const exportMarks = async () => {
    setExporting(true);
    try {
      await exportAnnotatedPdf(pdfUrl, title, marks.filter(mark => mark.type !== "text" || !!mark.text?.trim()) as unknown as PDFAnnotation[]);
    } catch (cause) {
      window.alert(cause instanceof Error ? cause.message : "Could not export this annotated PDF.");
    } finally { setExporting(false); }
  };

  const addImage = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.currentTarget.value = "";
    if (!file) return;
    try {
      if (file.size > 8 * 1024 * 1024) throw new Error("Choose an image under 8 MB.");
      const bitmap = await createImageBitmap(file);
      const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      const context = canvas.getContext("2d");
      if (!context) throw new Error("Image processing is unavailable.");
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      bitmap.close();
      const src = canvas.toDataURL("image/jpeg", .82);
      const ratio = canvas.height / canvas.width;
      onAddMark({ type: "image", page: pageNumber, color: activeColor, x: .08, y: .08, w: .3, h: Math.min(.48, .3 * ratio), src, alt: file.name });
    } catch (cause) {
      window.alert(cause instanceof Error ? cause.message : "Could not add this image.");
    }
  };

  const deleteAll = () => {
    if (!marks.length) return;
    const confirmed = window.confirm("Delete all " + marks.length + " PDF annotations from this document? Numbered note pins will be kept.");
    if (!confirmed) return;
    onDeleteAllMarks();
    setSelectedMarkId(null);
  };

  return (
    <section className="reader-shell">
      <header className="reader-toolbar">
        <button className="reader-back" type="button" onClick={onBack} title="Back to library"><ArrowLeft size={17}/><span>Library</span></button>
        <div className="reader-title" title={title}>{title}</div>
        <div className="reader-controls">
          <span className="reader-page-count">Page {pageNumber} / {pageSizes.length || "—"}</span>
          <span className="reader-control-divider"/>
          <button type="button" onClick={() => setZoom(value => Math.max(.5, +(value - .1).toFixed(2)))} disabled={zoom <= .5} title="Zoom out"><Minus size={16}/></button>
          <span className="reader-zoom">{Math.round(zoom * 100)}%</span>
          <button type="button" onClick={() => setZoom(value => Math.min(4, +(value + .1).toFixed(2)))} disabled={zoom >= 4} title="Zoom in"><Plus size={16}/></button>
          <button type="button" onClick={() => void exportMarks()} disabled={exporting || loading || !marks.length} title="Download PDF with annotations"><Download size={15}/></button>
          <button type="button" className={showRevisionGuide ? "revision-toggle active" : "revision-toggle"} onClick={() => setShowRevisionGuide(value => !value)} title="Show or hide revision guide"><PanelLeft size={15}/><span>Revision guide</span></button>
          <button type="button" className={isAddingPin ? "add-pin-button active" : "add-pin-button"} onClick={onToggleAddPin}><MapPin size={15}/>{isAddingPin ? "Click page to place pin" : "Add numbered pin"}</button>
        </div>
      </header>

      <div className="annotation-toolbar">
        <div className="annotation-tool-buttons">
          {MARK_TOOLS.map(tool => (
            <button key={tool.id} type="button" title={tool.id === "area" ? "Outline a region for revision; this does not crop the PDF." : tool.label} aria-label={tool.label}
              className={activeTool === tool.id ? "annotation-tool active" : "annotation-tool"}
              onClick={() => chooseTool(tool.id)}>{tool.icon}<span>{tool.label}</span></button>
          ))}
          <label className="annotation-tool image-tool" title="Insert image on the current page">
            <ImagePlus size={15}/><span>Image</span>
            <input type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={event => void addImage(event)}/>
          </label>
          <button type="button" className="annotation-delete-all" onClick={deleteAll} disabled={!marks.length} title="Delete all PDF annotations in this document (keeps numbered note pins)"><Trash2 size={15}/></button>
          {activeTool === "star" && <select className="annotation-star-select" aria-label="Star priority" value={starCount} onChange={event => setStarCount(Number(event.target.value))}>
            {Array.from({ length: 7 }, (_, index) => index + 1).map(value => <option key={value} value={value}>{"★".repeat(value)}</option>)}
          </select>}
          {selectedMark?.type === "text" && (
            <div className="pdf-text-format-tools" role="toolbar" aria-label="Text annotation formatting">
              <span className="pdf-format-label">Text</span>
              <select aria-label="Text size" value={selectedMark.fontSize ?? 16}
                onMouseDown={event => event.stopPropagation()}
                onChange={event => onUpdateMark(selectedMark.id, { fontSize: Number(event.target.value) })}>
                {[10, 12, 14, 16, 18, 22, 26, 32, 40].map(size => <option key={size} value={size}>{size}px</option>)}
              </select>
              <button type="button" aria-label="Bold" title="Bold" aria-pressed={!!selectedMark.bold}
                className={selectedMark.bold ? "active" : ""} onMouseDown={event => event.preventDefault()}
                onClick={() => onUpdateMark(selectedMark.id, { bold: !selectedMark.bold })}><Bold size={15}/></button>
              <button type="button" aria-label="Italic" title="Italic" aria-pressed={!!selectedMark.italic}
                className={selectedMark.italic ? "active" : ""} onMouseDown={event => event.preventDefault()}
                onClick={() => onUpdateMark(selectedMark.id, { italic: !selectedMark.italic })}><Italic size={15}/></button>
              <button type="button" aria-label="Underline" title="Underline" aria-pressed={!!selectedMark.underline}
                className={selectedMark.underline ? "active" : ""} onMouseDown={event => event.preventDefault()}
                onClick={() => onUpdateMark(selectedMark.id, { underline: !selectedMark.underline })}><Underline size={15}/></button>
              <button type="button" aria-label="Quote style" title="Quote block" aria-pressed={!!selectedMark.quote}
                className={selectedMark.quote ? "active" : ""} onMouseDown={event => event.preventDefault()}
                onClick={() => onUpdateMark(selectedMark.id, { quote: !selectedMark.quote })}><Quote size={15}/></button>
              <select aria-label="Text alignment" value={selectedMark.textAlign || "left"}
                onMouseDown={event => event.stopPropagation()}
                onChange={event => onUpdateMark(selectedMark.id, { textAlign: event.target.value as "left" | "center" | "right" })}>
                <option value="left">Left</option><option value="center">Center</option><option value="right">Right</option>
              </select>
            </div>
          )}
        </div>
        <div className="annotation-colors" aria-label="Annotation colour">
          {COLORS.map(color => <button key={color} type="button" aria-label={"Choose " + color + " annotation colour"}
            className={activeColor === color ? "annotation-color active" : "annotation-color"}
            style={{ background: color }} onClick={() => setActiveColor(color)}/>)}
        </div>
      </div>

      <div className="reader-content">
        {showRevisionGuide && (
          <aside className="revision-sidebar">
            <div className="revision-sidebar-header"><div><strong>Revision guide</strong><small>Choose a mark to find its pages.</small></div>
              <button type="button" onClick={() => setShowRevisionGuide(false)} title="Close revision guide"><X size={15}/></button>
            </div>
            <div className="revision-filter-list">
              {REVISION_FILTERS.map(item => {
                const count = marks.filter(mark => mark.type === "symbol" && mark.symbol === item.id).length;
                return <button key={item.id} type="button" className={revisionFilter === item.id ? "revision-filter active" : "revision-filter"}
                  onClick={() => setRevisionFilter(item.id)}>
                  <span className="revision-glyph">{item.glyph}</span><span>{item.label}</span><small>{count}</small>
                </button>;
              })}
            </div>
            <p className="revision-description">{REVISION_FILTERS.find(item => item.id === revisionFilter)?.description}</p>
            {revisionFilter === "tick" && <p className="revision-bookmark-note">A tick is the bookmark: highest priority, must-revise material.</p>}
            <div className="revision-page-list">
              {revisionPages.length ? revisionPages.map(([page, pageMarks]) => (
                <button type="button" key={page} onClick={() => jumpToPage(page)} className={pageNumber === page ? "revision-page active" : "revision-page"}>
                  <span>Page {page}</span><small>{pageMarks.length} mark{pageMarks.length === 1 ? "" : "s"}</small>
                </button>
              )) : <div className="revision-empty">No pages have this mark yet.</div>}
            </div>
          </aside>
        )}

        <div ref={scrollRef} className={(isAddingPin || activeTool !== "select") ? "reader-scroll placing-pin" : "reader-scroll"} onScroll={handleScroll} onWheel={handleWheel}>
          {loading && <div className="reader-state">Opening rasterized PDF…</div>}
          {error && <div className="reader-state reader-error">{error}</div>}
          {!loading && !error && pdf && pageSizes.map((size, index) => {
            const currentPage = index + 1;
            const rendered = renderedPageSizes[index]!;
            return <div key={currentPage} ref={element => { pageRefs.current[currentPage] = element; }} className="reader-page-slot">
              <PageSurface pageNumber={currentPage} page={pageProxies[index]!}
                width={rendered.width} height={rendered.height} zoom={zoom} scrollRoot={scrollRef.current}
                pins={pins.filter(pin => pin.page === currentPage)} marks={marks.filter(mark => mark.page === currentPage)}
                activeTool={activeTool} activeColor={activeColor} starCount={starCount} isAddingPin={isAddingPin}
                selectedMarkId={selectedMarkId} onSelectMark={setSelectedMarkId} onTextMarkPlaced={() => setActiveTool("select")} onPlacePin={onPlacePin}
                onOpenPin={onOpenPin} onAddMark={onAddMark} onUpdateMark={onUpdateMark}/>
            </div>;
          })}
        </div>
      </div>

      <footer className="reader-footer">
        <span>{pins.length} pins · {marks.length} annotations</span>
        <span>{isAddingPin ? "Click a page to place a numbered note pin." : activeTool === "select" ? "Scroll continuously through the PDF. Select an annotation to move or resize it." : activeTool === "text" ? "Click the current page to add a text annotation." : "Draw or click on a page to add " + (activeTool === "area" ? "an area marker" : activeTool) + "."}</span>
      </footer>

      {pageMarks.length > 0 && (
        <section className="annotation-list">
          <div className="annotation-list-heading"><strong>PAGE {pageNumber} ANNOTATIONS</strong><span>{pageMarks.length}</span></div>
          <div className="annotation-list-items">
            {pageMarks.map(mark => <div key={mark.id} className={selectedMarkId === mark.id ? "annotation-list-item selected" : "annotation-list-item"}>
              <button type="button" className="annotation-list-select" onClick={() => setSelectedMarkId(mark.id)}>{markLabel(mark)}</button>
              <button type="button" title="Delete annotation" onClick={() => { onDeleteMark(mark.id); if (selectedMarkId === mark.id) setSelectedMarkId(null); }}><Trash2 size={13}/></button>
            </div>)}
          </div>
        </section>
      )}
    </section>
  );
}
