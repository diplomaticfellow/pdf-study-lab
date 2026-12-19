import React, { useEffect, useRef, useState } from "react";
import type { PDFDocumentProxy } from "pdfjs-dist/types/src/display/api";
import {
  ArrowLeft, ChevronLeft, ChevronRight, MapPin, Minus, Plus,
  MousePointer, Highlighter, Underline, Brackets, Square, Check,
  ArrowRight, Star, Type, ImagePlus, Crop, Trash2, Pencil, X, Save, Download
} from "lucide-react";
import pdfWorkerUrl from "pdfjs-dist/legacy/build/pdf.worker.min.mjs?url";
import type { StudyPin } from "../utils/pinNotes";
import type { PDFMark, PDFMarkSymbol } from "../utils/pdfMarks";
import type { PDFAnnotation } from "./pdfTypes";
import { exportAnnotatedPdf } from "../utils/pdfExport";
import { clampMarkPoint } from "../utils/pdfMarks";

type MarkTool = "select" | "highlight" | "underline" | "bracket" | "crop" | PDFMarkSymbol | "text";
type NewPDFMark = Omit<PDFMark, "id" | "createdAt" | "updatedAt">;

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
  onAddMark: (mark: NewPDFMark) => void;
  onUpdateMark: (id: string, patch: Partial<PDFMark>) => void;
  onDeleteMark: (id: string) => void;
  onBack: () => void;
}

const MARK_TOOLS: { id: MarkTool; label: string; icon: React.ReactNode }[] = [
  { id: "select", label: "Select", icon: <MousePointer size={15}/> },
  { id: "highlight", label: "Highlight", icon: <Highlighter size={15}/> },
  { id: "underline", label: "Underline", icon: <Underline size={15}/> },
  { id: "bracket", label: "Bracket", icon: <Brackets size={15}/> },
  { id: "tick", label: "Must remember", icon: <Check size={15}/> },
  { id: "square", label: "Important", icon: <Square size={14}/> },
  { id: "arrow", label: "Read passage", icon: <ArrowRight size={15}/> },
  { id: "optional-arrow", label: "Optional", icon: <ArrowRight size={15}/> },
  { id: "star", label: "Stars", icon: <Star size={15}/> },
  { id: "memorise", label: "Memorise", icon: <Type size={15}/> },
  { id: "text", label: "Text", icon: <Type size={15}/> },
  { id: "crop", label: "Area", icon: <Crop size={15}/> }
];

const COLORS = ["#7aa2f7", "#bb9af7", "#9ece6a", "#e0af68", "#f7768e"] as const;

function markLabel(mark: PDFMark): string {
  if (mark.type === "text") return (mark.text || "Text note").slice(0, 60);
  if (mark.type === "image") return mark.alt || "Image";
  if (mark.type === "crop") return "Area · page " + mark.page;
  if (mark.type === "highlight") return "Highlight";
  if (mark.type === "underline") return "Underline";
  if (mark.type === "bracket") return "Bracket";
  if (mark.type === "symbol") {
    if (mark.symbol === "tick") return "✓ Must remember";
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

export function PDFReader({
  title,
  pdfUrl,
  pageNumber,
  onPageChange,
  pins,
  isAddingPin,
  onToggleAddPin,
  onPlacePin,
  onOpenPin,
  marks,
  onAddMark,
  onUpdateMark,
  onDeleteMark,
  onBack
}: Props) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null);
  const [pageCount, setPageCount] = useState(0);
  const [containerWidth, setContainerWidth] = useState(900);
  const [zoom, setZoom] = useState(1);
  const [pageSize, setPageSize] = useState({ width: 0, height: 0 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [activeTool, setActiveTool] = useState<MarkTool>("select");
  const [activeColor, setActiveColor] = useState<string>(COLORS[0]);
  const [dragStart, setDragStart] = useState<{x:number;y:number}|null>(null);
  const [dragPoint, setDragPoint] = useState<{x:number;y:number}|null>(null);
  const [selectedMarkId, setSelectedMarkId] = useState<string | null>(null);
  const [textDraft, setTextDraft] = useState("");
  const [textPosition, setTextPosition] = useState<{x:number;y:number}|null>(null);
  const [editingTextId, setEditingTextId] = useState<string | null>(null);
  const [starCount, setStarCount] = useState(1);
  const [exporting, setExporting] = useState(false);

  useEffect(() => {
    let cancelled = false;
    let destroy: (() => Promise<void>) | undefined;
    setPdf(null);
    setPageCount(0);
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
        if (cancelled) {
          await task.destroy();
          return;
        }
        setPdf(document);
        setPageCount(document.numPages);
        setLoading(false);
      } catch (cause) {
        if (!cancelled) {
          setError(cause instanceof Error ? cause.message : "The PDF could not be opened.");
          setLoading(false);
        }
      }
    };

    if (pdfUrl) void load();
    else {
      setLoading(false);
      setError("The rasterized PDF is not ready yet.");
    }

    return () => {
      cancelled = true;
      if (destroy) void destroy();
    };
  }, [pdfUrl]);

  useEffect(() => {
    const element = scrollRef.current;
    if (!element) return;
    const update = () => setContainerWidth(Math.max(280, element.clientWidth - 48));
    update();
    if (typeof ResizeObserver === "undefined") {
      window.addEventListener("resize", update);
      return () => window.removeEventListener("resize", update);
    }
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!pdf || !pageCount) return;
    if (pageNumber > pageCount) onPageChange(pageCount);
    if (pageNumber < 1) onPageChange(1);
  }, [pdf, pageCount, pageNumber, onPageChange]);

  useEffect(() => {
    if (!pdf || !canvasRef.current || pageNumber < 1 || pageNumber > pdf.numPages) return;
    let cancelled = false;
    let renderTask: { cancel: () => void } | null = null;

    const render = async () => {
      try {
        const page = await pdf.getPage(pageNumber);
        if (cancelled) return;
        const baseViewport = page.getViewport({ scale: 1 });
        const fitScale = Math.min(1.35, containerWidth / baseViewport.width);
        const viewport = page.getViewport({ scale: fitScale * zoom });
        const canvas = canvasRef.current;
        if (!canvas) return;
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        canvas.width = Math.max(1, Math.floor(viewport.width * dpr));
        canvas.height = Math.max(1, Math.floor(viewport.height * dpr));
        canvas.style.width = viewport.width + "px";
        canvas.style.height = viewport.height + "px";
        setPageSize({ width: viewport.width, height: viewport.height });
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
          setError(cause instanceof Error ? cause.message : "This PDF page could not be rendered.");
        }
      }
    };

    void render();
    return () => {
      cancelled = true;
      try { renderTask?.cancel(); } catch { /* render may already be complete */ }
    };
  }, [pdf, pageNumber, containerWidth, zoom]);

  const pagePins = pins.filter(pin => pin.page === pageNumber);
  const pageMarks = marks.filter(mark => mark.page === pageNumber);
  const selectedMark = pageMarks.find(mark => mark.id === selectedMarkId) ?? null;
  const previewRect = dragStart && dragPoint ? {
    x: Math.min(dragStart.x, dragPoint.x),
    y: Math.min(dragStart.y, dragPoint.y),
    w: Math.abs(dragPoint.x - dragStart.x),
    h: Math.abs(dragPoint.y - dragStart.y)
  } : null;

  const pointFromEvent = (event: React.PointerEvent | React.MouseEvent) => {
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect || !rect.width || !rect.height) return {x:.5,y:.5};
    return {
      x: clampMarkPoint((event.clientX - rect.left) / rect.width),
      y: clampMarkPoint((event.clientY - rect.top) / rect.height)
    };
  };

  const chooseTool = (tool: MarkTool) => {
    setActiveTool(tool);
    setSelectedMarkId(null);
    if (isAddingPin) onToggleAddPin();
  };

  const handlePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (isAddingPin || activeTool === "select") return;
    if ((event.target as HTMLElement).closest("[data-reader-marker]")) return;
    const point = pointFromEvent(event);
    setDragStart(point);
    setDragPoint(point);
    try { event.currentTarget.setPointerCapture(event.pointerId); } catch { /* ignored */ }
  };

  const handlePointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!dragStart) return;
    setDragPoint(pointFromEvent(event));
  };

  const handlePointerUp = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!dragStart) return;
    const end = pointFromEvent(event);
    const start = dragStart;
    const dx = Math.abs(end.x - start.x);
    const dy = Math.abs(end.y - start.y);
    setDragStart(null);
    setDragPoint(null);
    try { event.currentTarget.releasePointerCapture(event.pointerId); } catch { /* ignored */ }

    if (activeTool === "highlight" || activeTool === "bracket" || activeTool === "crop") {
      if (dx < .008 || dy < .006) return;
      const base = {
        page: pageNumber, color: activeColor,
        x: Math.min(start.x, end.x), y: Math.min(start.y, end.y),
        w: Math.min(1 - Math.min(start.x, end.x), Math.max(.012, dx)),
        h: Math.min(1 - Math.min(start.y, end.y), Math.max(.008, dy))
      };
      onAddMark({
        ...base,
        type: activeTool === "highlight" ? "highlight" : activeTool === "bracket" ? "bracket" : "crop"
      });
    } else if (activeTool === "underline") {
      if (dx < .01) return;
      onAddMark({
        type: "underline", page: pageNumber, color: activeColor,
        x1: Math.min(start.x, end.x), x2: Math.max(start.x, end.x),
        y1: end.y, y2: end.y
      });
    } else if (activeTool === "text") {
      setTextPosition(end);
      setTextDraft("");
      setEditingTextId(null);
    } else {
      const symbol = activeTool as PDFMarkSymbol;
      onAddMark({
        type: "symbol", page: pageNumber, color: activeColor,
        x: end.x, y: end.y, symbol,
        stars: symbol === "star" ? starCount : undefined
      });
    }
  };

  const handlePageClick = (event: React.MouseEvent<HTMLDivElement>) => {
    if ((event.target as HTMLElement).closest("[data-reader-marker]")) return;
    if (isAddingPin && canvasRef.current) {
      const point = pointFromEvent(event);
      onPlacePin(pageNumber, point.x, point.y);
      return;
    }
    if (activeTool === "select") setSelectedMarkId(null);
  };

  const exportMarks = async () => {
    setExporting(true);
    try {
      await exportAnnotatedPdf(pdfUrl, title, marks as unknown as PDFAnnotation[]);
    } catch (cause) {
      window.alert(cause instanceof Error ? cause.message : "Could not export this annotated PDF.");
    } finally {
      setExporting(false);
    }
  };

  const saveTextMark = (event: React.FormEvent) => {
    event.preventDefault();
    if (!textPosition || !textDraft.trim()) return;
    if (editingTextId) {
      onUpdateMark(editingTextId, { text: textDraft.trim(), updatedAt: Date.now() });
    } else {
      onAddMark({
        type: "text", page: pageNumber, color: activeColor,
        x: Math.min(textPosition.x, .66), y: Math.min(textPosition.y, .88), w: .34, h: .12,
        text: textDraft.trim()
      });
    }
    setTextPosition(null);
    setEditingTextId(null);
  };

  const editMark = (mark: PDFMark) => {
    if (mark.type !== "text") return;
    setTextPosition({x: mark.x ?? .08, y: mark.y ?? .08});
    setTextDraft(mark.text ?? "");
    setEditingTextId(mark.id);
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
      onAddMark({
        type: "image", page: pageNumber, color: activeColor,
        x: .08, y: .08, w: .3, h: Math.min(.48, .3 * ratio),
        src, alt: file.name
      });
    } catch (cause) {
      window.alert(cause instanceof Error ? cause.message : "Could not add this image.");
    }
  };

  const startTextEdit = (mark: PDFMark) => {
    editMark(mark);
    setSelectedMarkId(mark.id);
  };

  return (
    <section className="reader-shell">
      <header className="reader-toolbar">
        <button className="reader-back" type="button" onClick={onBack} title="Back to library">
          <ArrowLeft size={17}/><span>Library</span>
        </button>
        <div className="reader-title" title={title}>{title}</div>
        <div className="reader-controls">
          <button type="button" onClick={() => onPageChange(Math.max(1, pageNumber - 1))} disabled={pageNumber <= 1 || loading} title="Previous page"><ChevronLeft size={17}/></button>
          <span className="reader-page-count">Page {pageNumber} / {pageCount || "—"}</span>
          <button type="button" onClick={() => onPageChange(Math.min(pageCount, pageNumber + 1))} disabled={!pageCount || pageNumber >= pageCount} title="Next page"><ChevronRight size={17}/></button>
          <span className="reader-control-divider"/>
          <button type="button" onClick={() => setZoom(value => Math.max(.6, +(value - .1).toFixed(2)))} disabled={zoom <= .6} title="Zoom out"><Minus size={16}/></button>
          <span className="reader-zoom">{Math.round(zoom * 100)}%</span>
          <button type="button" onClick={() => setZoom(value => Math.min(2, +(value + .1).toFixed(2)))} disabled={zoom >= 2} title="Zoom in"><Plus size={16}/></button>
          <button type="button" onClick={() => void exportMarks()} disabled={exporting || loading || !marks.length} title="Download PDF with annotations"><Download size={15}/></button>
          <button type="button" className={isAddingPin ? "add-pin-button active" : "add-pin-button"} onClick={onToggleAddPin}>
            <MapPin size={15}/>{isAddingPin ? "Click page to place pin" : "Add numbered pin"}
          </button>
        </div>
      </header>

      <div className="annotation-toolbar">
        <div className="annotation-tool-buttons">
          {MARK_TOOLS.map(tool => (
            <button key={tool.id} type="button" title={tool.label} aria-label={tool.label}
              className={activeTool === tool.id ? "annotation-tool active" : "annotation-tool"}
              onClick={() => chooseTool(tool.id)}>{tool.icon}<span>{tool.label}</span></button>
          ))}
          <label className="annotation-tool image-tool" title="Insert image on this page">
            <ImagePlus size={15}/><span>Image</span>
            <input ref={imageInputRef} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={event => void addImage(event)}/>
          </label>
          {activeTool === "star" && (
            <select className="annotation-star-select" aria-label="Star priority" value={starCount}
              onChange={event => setStarCount(Number(event.target.value))}>
              {Array.from({length:7},(_,index)=>index+1).map(value => <option key={value} value={value}>{"★".repeat(value)}</option>)}
            </select>
          )}
        </div>
        <div className="annotation-colors" aria-label="Annotation colour">
          {COLORS.map(color => <button key={color} type="button" aria-label={"Choose " + color + " annotation colour"}
            className={activeColor === color ? "annotation-color active" : "annotation-color"}
            style={{background:color}} onClick={() => setActiveColor(color)}/>)}
        </div>
      </div>

      <div ref={scrollRef} className={(isAddingPin || activeTool !== "select") ? "reader-scroll placing-pin" : "reader-scroll"}>
        {loading && <div className="reader-state">Opening rasterized PDF…</div>}
        {error && <div className="reader-state reader-error">{error}</div>}
        {!loading && !error && pdf && (
          <div className="reader-page-frame" style={{width:pageSize.width || "auto",height:pageSize.height || "auto"}}
            onClick={handlePageClick} onPointerDown={handlePointerDown} onPointerMove={handlePointerMove} onPointerUp={handlePointerUp}
            onPointerCancel={() => {setDragStart(null);setDragPoint(null);}}>
            <canvas ref={canvasRef} className="reader-canvas"/>

            <div className="reader-annotation-layer" style={{width:pageSize.width,height:pageSize.height,pointerEvents:activeTool === "select" ? "auto" : "none"}}>
              {pageMarks.map(mark => {
                const selected = selectedMarkId === mark.id;
                if (mark.type === "highlight" || mark.type === "bracket" || mark.type === "crop") {
                  return <div key={mark.id} data-reader-marker className={"reader-mark-rect " + mark.type + (selected ? " selected" : "")}
                    style={{left:(mark.x ?? 0)*100+"%",top:(mark.y ?? 0)*100+"%",width:(mark.w ?? .08)*100+"%",height:(mark.h ?? .04)*100+"%",background:mark.type === "highlight" ? mark.color + "66" : "transparent",borderColor:mark.color}}
                    onClick={event => {event.stopPropagation();setSelectedMarkId(mark.id);}}/>;
                }
                if (mark.type === "underline") {
                  const x1=mark.x1 ?? 0, x2=mark.x2 ?? x1+.05, y=(mark.y1 ?? 0);
                  const dx=(x2-x1)*pageSize.width, dy=((mark.y2 ?? y)-y)*pageSize.height;
                  const length=Math.hypot(dx,dy);
                  const angle=Math.atan2(dy,dx)*180/Math.PI;
                  return <button key={mark.id} data-reader-marker type="button" title="Select underline"
                    className={"reader-mark-underline" + (selected ? " selected" : "")}
                    style={{left:x1*100+"%",top:y*100+"%",width:length+"px",transform:"rotate("+angle+"deg)",background:mark.color}}
                    onClick={event => {event.stopPropagation();setSelectedMarkId(mark.id);}}/>;
                }
                if (mark.type === "symbol") {
                  return <button key={mark.id} data-reader-marker type="button" title={markLabel(mark)}
                    className={"reader-mark-symbol" + (selected ? " selected" : "")}
                    style={{left:(mark.x ?? 0)*100+"%",top:(mark.y ?? 0)*100+"%",color:mark.color}}
                    onClick={event => {event.stopPropagation();setSelectedMarkId(mark.id);}}>
                    {symbolGlyph(mark)}
                  </button>;
                }
                if (mark.type === "text") {
                  return <button key={mark.id} data-reader-marker type="button" dir="auto" title="Select text annotation"
                    className={"reader-mark-text" + (selected ? " selected" : "")}
                    style={{left:(mark.x ?? 0)*100+"%",top:(mark.y ?? 0)*100+"%",width:(mark.w ?? .34)*100+"%",minHeight:(mark.h ?? .12)*100+"%",color:mark.color}}
                    onClick={event => {event.stopPropagation();setSelectedMarkId(mark.id);}}
                    onDoubleClick={event => {event.stopPropagation();startTextEdit(mark);}}>
                    {mark.text}
                  </button>;
                }
                if (mark.type === "image" && mark.src) {
                  return <button key={mark.id} data-reader-marker type="button" title={mark.alt || "Select image"}
                    className={"reader-mark-image" + (selected ? " selected" : "")}
                    style={{left:(mark.x ?? 0)*100+"%",top:(mark.y ?? 0)*100+"%",width:(mark.w ?? .25)*100+"%",height:(mark.h ?? .2)*100+"%"}}
                    onClick={event => {event.stopPropagation();setSelectedMarkId(mark.id);}}>
                    <img src={mark.src} alt={mark.alt || "PDF annotation image"}/>
                  </button>;
                }
                return null;
              })}
              {previewRect && <div className={"reader-mark-preview " + activeTool} style={{left:previewRect.x*100+"%",top:previewRect.y*100+"%",width:Math.max(.01,previewRect.w*100)+"%",height:Math.max(.01,previewRect.h*100)+"%",borderColor:activeColor,background:activeTool === "highlight" ? activeColor+"55" : "transparent"}}/>}
            </div>

            <div className="reader-pin-layer" style={{width:pageSize.width,height:pageSize.height}}>
              {pagePins.map(pin => (
                <button key={pin.id} type="button" data-reader-marker className="reader-pin"
                  style={{left:pin.x*100+"%",top:pin.y*100+"%"}}
                  onClick={event => {event.stopPropagation();onOpenPin(pin);}}
                  aria-label={"Open note for pin " + pin.number}
                  title={"Pin " + pin.number + " · open note"}>{pin.number}</button>
              ))}
            </div>
          </div>
        )}
      </div>

      <footer className="reader-footer">
        <span>{pins.length} pins · {marks.length} annotations</span>
        <span>{isAddingPin ? "Click anywhere on the page to place a note pin." : activeTool === "select" ? "Choose a PDF tool to annotate, or click a numbered pin to study its note." : activeTool === "text" ? "Click the page to insert a text annotation." : "Click or drag on the page to place " + activeTool + "."}</span>
      </footer>

      {pageMarks.length > 0 && (
        <section className="annotation-list">
          <div className="annotation-list-heading"><strong>PAGE {pageNumber} ANNOTATIONS</strong><span>{pageMarks.length}</span></div>
          <div className="annotation-list-items">
            {pageMarks.map(mark => <div key={mark.id} className={selectedMarkId === mark.id ? "annotation-list-item selected" : "annotation-list-item"}>
              <button type="button" className="annotation-list-select" onClick={() => setSelectedMarkId(mark.id)}>{markLabel(mark)}</button>
              {mark.type === "text" && <button type="button" title="Edit text" onClick={() => startTextEdit(mark)}><Pencil size={13}/></button>}
              <button type="button" title="Delete annotation" onClick={() => {onDeleteMark(mark.id);if(selectedMarkId === mark.id)setSelectedMarkId(null);}}><Trash2 size={13}/></button>
            </div>)}
          </div>
        </section>
      )}

      {textPosition && (
        <div className="modal-backdrop" onMouseDown={event => {if(event.target === event.currentTarget){setTextPosition(null);setEditingTextId(null);}}}>
          <form className="annotation-text-dialog" onSubmit={saveTextMark}>
            <header><strong>{editingTextId ? "Edit PDF annotation" : "Add PDF text annotation"}</strong>
              <button type="button" onClick={() => {setTextPosition(null);setEditingTextId(null);}} aria-label="Close"><X size={17}/></button>
            </header>
            <textarea autoFocus dir="auto" value={textDraft} onChange={event => setTextDraft(event.target.value)} placeholder="Write a note on this page…" />
            <footer><button type="button" className="quiet-button" onClick={() => {setTextPosition(null);setEditingTextId(null);}}>Cancel</button>
              <button type="submit" className="primary-button" disabled={!textDraft.trim()}><Save size={14}/> Save annotation</button></footer>
          </form>
        </div>
      )}
    </section>
  );
}
