import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  ExternalLink,
  Highlighter,
  Underline,
  MousePointer,
  Type,
  Undo2,
  Trash2,
  Download,
  ChevronLeft,
  ChevronRight,
  ZoomIn,
  ZoomOut,
  List,
  Clock,
  X,
  Link2,
} from "lucide-react";
import type { PDFDocumentProxy } from "pdfjs-dist/types/src/display/api";
import pdfWorkerUrl from "pdfjs-dist/legacy/build/pdf.worker.min.mjs?url";

import type { NewPDFAnnotationInput, PDFAnnotation } from "./pdfTypes";
import { formatTimestamp } from "./pdfTypes";
import { exportAnnotatedPdf } from "../utils/pdfExport";
import { PDFPageCanvas, type PDFToolMode } from "./PDFPageCanvas";


interface PDFAnnotationPanelProps {
 pdfUrl:string; pdfFilename:string; annotations:PDFAnnotation[];
 onAddAnnotation:(input:NewPDFAnnotationInput)=>void;
 onUpdateAnnotation:(annotationId:string,updates:{text?:string;x?:number;y?:number;w?:number;h?:number;fontSize?:number})=>void;
 onDeleteAnnotation:(annotationId:string)=>void; onUndoAnnotation:()=>void; onClearAnnotations:()=>void; minFrameHeight?:string;\n activeNoteId?:string; onLinkAnnotation?:(annotationId:string,noteId:string|null)=>void;
}

const HIGHLIGHT_COLORS = [
  { id: "#9A641F", label: "Antique Gold" },
  { id: "#590810", label: "Deep Crimson" },
  { id: "#3F6D48", label: "Forest Sage" },
  { id: "#70442B", label: "Dark Umber" },
] as const;

export function PDFAnnotationPanel({pdfUrl,pdfFilename,annotations,onAddAnnotation,onUpdateAnnotation,onDeleteAnnotation,onUndoAnnotation,onClearAnnotations,minFrameHeight,activeNoteId,onLinkAnnotation}:PDFAnnotationPanelProps) {

  const [activeTool, setActiveTool] = useState<PDFToolMode>("select");
  const [activeColor, setActiveColor] = useState<string>("#9A641F");
  const [currentPage, setCurrentPage] = useState<number>(1);
  const [numPages, setNumPages] = useState<number>(0);
  const [zoom, setZoom] = useState<number>(1);
  const [defaultAspectRatio, setDefaultAspectRatio] = useState<number>(1.414);
  const [pdfDoc, setPdfDoc] = useState<PDFDocumentProxy | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isLoadingPdf, setIsLoadingPdf] = useState<boolean>(true);
  const [isExporting, setIsExporting] = useState<boolean>(false);
  const [exportError, setExportError] = useState<string | null>(null);

  const [containerWidth, setContainerWidth] = useState<number>(420);
  const [showMarksList, setShowMarksList] = useState<boolean>(false);

  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const pinchStateRef = useRef<{ distance: number } | null>(null);

  // Two-finger pinch on touchscreens and pinch gestures from trackpads both control PDF zoom.
  useEffect(() => {
    const root = scrollContainerRef.current;
    if (!root) return;

    const distance = (touches: TouchList) => {
      const first = touches.item(0);
      const second = touches.item(1);
      if (!first || !second) return 0;
      return Math.hypot(first.clientX - second.clientX, first.clientY - second.clientY);
    };
    const onTouchStart = (event: TouchEvent) => {
      if (event.touches.length === 2) {
        pinchStateRef.current = { distance: distance(event.touches) };
      }
    };
    const onTouchMove = (event: TouchEvent) => {
      if (event.touches.length !== 2 || !pinchStateRef.current) return;
      event.preventDefault();
      const nextDistance = distance(event.touches);
      const previousDistance = pinchStateRef.current.distance;
      if (previousDistance <= 0 || nextDistance <= 0) return;
      pinchStateRef.current.distance = nextDistance;
      const factor = nextDistance / previousDistance;
      setZoom((current) => Math.max(0.6, Math.min(2.4, +(current * factor).toFixed(2))));
    };
    const onTouchEnd = (event: TouchEvent) => {
      if (event.touches.length < 2) pinchStateRef.current = null;
    };
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      setZoom((current) => Math.max(0.6, Math.min(2.4, +(current * Math.exp(-event.deltaY * 0.002)).toFixed(2))));
    };

    root.addEventListener("touchstart", onTouchStart, { passive: true });
    root.addEventListener("touchmove", onTouchMove, { passive: false });
    root.addEventListener("touchend", onTouchEnd, { passive: true });
    root.addEventListener("touchcancel", onTouchEnd, { passive: true });
    root.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      root.removeEventListener("touchstart", onTouchStart);
      root.removeEventListener("touchmove", onTouchMove);
      root.removeEventListener("touchend", onTouchEnd);
      root.removeEventListener("touchcancel", onTouchEnd);
      root.removeEventListener("wheel", onWheel);
    };
  }, []);
  const pageRefs = useRef<Map<number, HTMLDivElement>>(new Map());

  const registerPageElement = useCallback((pageNumber: number, el: HTMLDivElement | null) => {
    if (el) {
      pageRefs.current.set(pageNumber, el);
    } else {
      pageRefs.current.delete(pageNumber);
    }
  }, []);

  // Measure scrollable PDF container width for responsive fit-width scaling
  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const updateWidth = () => {
      if (el.clientWidth > 0) setContainerWidth(el.clientWidth);
    };
    updateWidth();

    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(updateWidth);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Load PDF document via pdfjs-dist (dynamic import so TanStack Start SSR stays safe)
  useEffect(() => {
    if (typeof window === "undefined") return;
    let cancelled = false;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let loadingTask: any = null;

    setIsLoadingPdf(true);
    setLoadError(null);
    setPdfDoc(null);
    setNumPages(0);
    setCurrentPage(1);

    (async () => {
      try {
        const pdfjsLib = await import("pdfjs-dist/legacy/build/pdf.mjs");
        pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
        const pdfjsAssetBase = `https://cdn.jsdelivr.net/npm/pdfjs-dist@${pdfjsLib.version}/`;

        loadingTask = pdfjsLib.getDocument({
          url: pdfUrl,
          cMapUrl: `${pdfjsAssetBase}cmaps/`,
          cMapPacked: true,
          standardFontDataUrl: `${pdfjsAssetBase}standard_fonts/`,
          useWorkerFetch: true,
          useSystemFonts: true,
        });
        const doc = await loadingTask.promise;
        if (cancelled) {
          if (typeof doc.destroy === "function") {
            doc.destroy().catch(() => {});
          }
          return;
        }

        const firstPage = await doc.getPage(1);
        const vp = firstPage.getViewport({ scale: 1 });
        if (!cancelled) {
          setDefaultAspectRatio(vp.height / vp.width);
          setNumPages(doc.numPages);
          setPdfDoc(doc);
          setIsLoadingPdf(false);
        }
      } catch (err) {
        if (!cancelled) {
          console.error("Failed to load PDF with pdfjs-dist:", err);
          setLoadError("Unable to load PDF document.");
          setIsLoadingPdf(false);
        }
      }
    })();

    return () => {
      cancelled = true;
      // Cancel the in-flight load task (works whether promise resolved or not)
      if (loadingTask && typeof loadingTask.destroy === "function") {
        loadingTask.destroy().catch(() => {});
      }
    };
  }, [pdfUrl]);

  // Automatically update `p. X / Total` as the user scrolls through rendered pages
  useEffect(() => {
    const root = scrollContainerRef.current;
    if (!root || numPages === 0 || typeof IntersectionObserver === "undefined") return;

    const ratios = new Map<number, number>();
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const pageAttr = entry.target.getAttribute("data-page");
          if (!pageAttr) continue;
          ratios.set(Number(pageAttr), entry.intersectionRatio);
        }

        let bestPage = currentPage;
        let bestRatio = -1;
        for (const [pageNum, ratio] of ratios.entries()) {
          if (ratio > bestRatio) {
            bestRatio = ratio;
            bestPage = pageNum;
          }
        }
        if (bestRatio > 0) {
          setCurrentPage(bestPage);
        }
      },
      {
        root,
        threshold: [0.1, 0.25, 0.5, 0.75],
      }
    );

    for (const el of pageRefs.current.values()) {
      observer.observe(el);
    }

    return () => observer.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [numPages, pdfDoc]);

  const scrollToPage = (targetPage: number) => {
    const clamped = Math.max(1, Math.min(numPages || 1, targetPage));
    setCurrentPage(clamped);
    const root = scrollContainerRef.current;
    const el = pageRefs.current.get(clamped);
    if (root && el) {
      // Scroll only the PDF pane. scrollIntoView() can also move the outer Study View.
      const top = root.scrollTop + el.getBoundingClientRect().top - root.getBoundingClientRect().top;
      if (typeof root.scrollTo === "function") root.scrollTo({ top, behavior: "smooth" });
      else root.scrollTop = top;
    }
  };

  const handleExportPdf = async () => {
    setExportError(null);
    setIsExporting(true);
    try {
      await exportAnnotatedPdf(pdfUrl, pdfFilename, annotations);
    } catch (err) {
      console.error("Failed to export annotated PDF:", err);
      setExportError("Export failed. Please try again.");
    } finally {
      setIsExporting(false);
    }
  };

  return (
    <div className="flex flex-col gap-2 h-full min-h-0">
      {/* Annotation & Navigation Toolbar */}
      <div className="bg-[#14100E] border border-[#362822] px-2.5 py-1.5 flex items-center justify-between gap-2 flex-wrap flex-shrink-0">
        {/* READ / HIGHLIGHT / UNDERLINE / TEXT BOX */}
        <div className="flex items-center gap-1" role="toolbar" aria-label="PDF annotation tools">
          {(
            [
              { id: "select", label: "SELECT", Icon: MousePointer },
              { id: "highlight", label: "HIGHLIGHT", Icon: Highlighter },
              { id: "underline", label: "UNDERLINE", Icon: Underline },
              { id: "text", label: "TEXT BOX", Icon: Type },
            ] as const
          ).map(({ id, label, Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => setActiveTool(id)}
              title={label}
              aria-label={label}
              className={`inline-flex items-center gap-1 px-2 py-1 text-[10px] font-body uppercase tracking-[0.08em] border transition-colors cursor-pointer ${
                activeTool === id
                  ? "bg-[#710912] border-[#C28D39] text-[#EFE5D2]"
                  : "bg-[#0D0D0D] border-[#362822] text-[#EFE5D2]/75 hover:border-[#C28D39]/60"
              }`}
            >
              <Icon size={11} />
              <span className="hidden 2xl:inline">{label}</span>
            </button>
          ))}
        </div>

        {/* Color Swatches */}
        <div className="flex items-center gap-1" aria-label="Annotation color">
          {HIGHLIGHT_COLORS.map((c) => (
            <button
              key={c.id}
              type="button"
              onClick={() => setActiveColor(c.id)}
              title={`Color: ${c.label}`}
              aria-label={`Color ${c.label}`}
              className={`w-3.5 h-3.5 border transition-transform cursor-pointer ${
                activeColor === c.id ? "border-[#EFE5D2] scale-110" : "border-[#362822]"
              }`}
              style={{ backgroundColor: c.id }}
            />
          ))}
        </div>

        {/* Page Navigation, Zoom, Undo/Clear, Marks Drawer & Export Download */}
        <div className="flex items-center gap-1 flex-wrap">
          {/* p. X / Total */}
          <div className="flex items-center border border-[#362822] bg-[#0D0D0D]">
            <button
              type="button"
              onClick={() => scrollToPage(currentPage - 1)}
              disabled={currentPage <= 1}
              className="p-1 text-[#EFE5D2]/70 hover:text-[#C28D39] disabled:opacity-35 cursor-pointer"
              aria-label="Previous page"
            >
              <ChevronLeft size={11} />
            </button>
            <span
              className="px-1.5 text-[10px] font-body text-[#EFE5D2]/85 tabular-nums whitespace-nowrap"
              data-testid="pdf-page-indicator"
            >
              p. <span className="text-[#C28D39]">{currentPage}</span> / {numPages || "—"}
            </span>
            <button
              type="button"
              onClick={() => scrollToPage(currentPage + 1)}
              disabled={numPages > 0 && currentPage >= numPages}
              className="p-1 text-[#EFE5D2]/70 hover:text-[#C28D39] disabled:opacity-35 cursor-pointer"
              aria-label="Next page"
            >
              <ChevronRight size={11} />
            </button>
          </div>

          {/* Zoom - / + */}
          <div className="flex items-center border border-[#362822] bg-[#0D0D0D]">
            <button
              type="button"
              onClick={() => setZoom((z) => Math.max(0.6, +(z - 0.15).toFixed(2)))}
              className="p-1 text-[#EFE5D2]/70 hover:text-[#C28D39] cursor-pointer"
              aria-label="Zoom out"
              title="Zoom out"
            >
              <ZoomOut size={11} />
            </button>
            <span className="px-1 text-[10px] font-body text-[#EFE5D2]/70 tabular-nums">
              {Math.round(zoom * 100)}%
            </span>
            <button
              type="button"
              onClick={() => setZoom((z) => Math.min(2.4, +(z + 0.15).toFixed(2)))}
              className="p-1 text-[#EFE5D2]/70 hover:text-[#C28D39] cursor-pointer"
              aria-label="Zoom in"
              title="Zoom in"
            >
              <ZoomIn size={11} />
            </button>
          </div>

          {/* Undo & Clear */}
          <button
            type="button"
            onClick={() => onUndoAnnotation()}
            disabled={annotations.length === 0}
            className="p-1 bg-[#0D0D0D] border border-[#362822] hover:border-[#C28D39] text-[#EFE5D2]/75 disabled:opacity-35 cursor-pointer"
            title="Undo last annotation"
            aria-label="Undo annotation"
          >
            <Undo2 size={11} />
          </button>
          <button
            type="button"
            onClick={() => {
              onClearAnnotations();
            }}
            disabled={annotations.length === 0}
            className="p-1 bg-[#0D0D0D] border border-[#362822] hover:border-[#710912] text-[#EFE5D2]/75 hover:text-[#710912] disabled:opacity-35 cursor-pointer"
            title="Clear all annotations on this PDF"
            aria-label="Clear annotations"
          >
            <Trash2 size={11} />
          </button>

          {/* Saved Marks Drawer */}
          <button
            type="button"
            onClick={() => setShowMarksList((v) => !v)}
            className={`inline-flex items-center gap-1 px-1.5 py-1 text-[10px] font-body border cursor-pointer ${
              showMarksList
                ? "bg-[#362822] border-[#C28D39] text-[#C28D39]"
                : "bg-[#0D0D0D] border-[#362822] text-[#EFE5D2]/75 hover:border-[#C28D39]"
            }`}
            title="View saved annotations"
            aria-label="Saved annotations list"
          >
            <List size={11} />
            <span className="tabular-nums">{annotations.length}</span>
          </button>

          {/* Export / Download Annotated PDF */}
          <button
            type="button"
            onClick={handleExportPdf}
            disabled={isExporting || isLoadingPdf}
            className="inline-flex items-center gap-1 px-2 py-1 bg-[#710912] hover:bg-[#8a0d18] disabled:opacity-45 border border-[#C28D39]/45 text-[#EFE5D2] text-[10px] font-body uppercase tracking-[0.08em] cursor-pointer"
            title="Download annotated PDF"
            aria-label="Download annotated PDF"
          >
            <Download size={11} />
            <span className="hidden xl:inline">{isExporting ? "..." : "PDF"}</span>
          </button>
        </div>
      </div>

      {exportError && (
        <p className="font-body text-[11px] text-[#C28D39] px-1 flex-shrink-0">{exportError}</p>
      )}

      {/* Optional Saved Marks List */}
      {showMarksList && (
        <div className="bg-[#14100E] border border-[#362822] p-2 max-h-40 overflow-y-auto editorial-scroll space-y-1.5 flex-shrink-0">
          <div className="flex items-center justify-between pb-1 border-b border-[#362822]">
            <span className="font-body text-[10px] uppercase tracking-[0.12em] text-[#C28D39]">
              Saved Marks ({annotations.length})
            </span>
            <button
              type="button"
              onClick={() => setShowMarksList(false)}
              className="text-[#EFE5D2]/60 hover:text-[#EFE5D2] cursor-pointer"
            >
              <X size={12} />
            </button>
          </div>

          {annotations.length === 0 ? (
            <p className="font-body text-[11px] text-[#EFE5D2]/55 py-2 text-center">
              Select HIGHLIGHT, UNDERLINE, or TEXT BOX above to mark on any page.
            </p>
          ) : (
            annotations.map((annot) => (
              <div
                key={annot.id}
                className="bg-[#0D0D0D] border border-[#362822] px-2 py-1.5 text-xs flex items-center justify-between gap-2"
                style={{ borderLeftWidth: "3px", borderLeftColor: annot.color }}
              >
                <div className="min-w-0 flex-1 flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      scrollToPage(annot.page);

                    }}
                    className="px-1.5 py-0.5 bg-[#362822] text-[#EFE5D2] text-[10px] font-body tabular-nums hover:text-[#C28D39] cursor-pointer flex-shrink-0"
                  >
                    p. {annot.page}
                  </button>
                  <span className="text-[10px] uppercase tracking-[0.08em] text-[#C28D39] font-body flex-shrink-0">
                    {annot.type === "text" ? "TEXT" : annot.type}
                  </span>
                  <span className="font-body text-[#EFE5D2]/80 truncate">
                    {annot.type === "text" ? annot.text : ""}
                  </span>

                </div>
                {activeNoteId&&onLinkAnnotation&&<button type="button" onClick={()=>onLinkAnnotation(annot.id,annot.noteId===activeNoteId?null:activeNoteId)} className={annot.noteId===activeNoteId?"text-[#C28D39] cursor-pointer flex-shrink-0":"text-[#EFE5D2]/50 hover:text-[#C28D39] cursor-pointer flex-shrink-0"} title={annot.noteId===activeNoteId?"Unlink from active note":"Link to active note"}><Link2 size={12}/></button>}\n                <button
                  type="button"
                  onClick={() => onDeleteAnnotation(annot.id)}
                  className="text-[#EFE5D2]/50 hover:text-[#710912] cursor-pointer flex-shrink-0"
                  title="Delete mark"
                >
                  <Trash2 size={11} />
                </button>
              </div>
            ))
          )}
        </div>
      )}

      {/* Scrollable PDF.js Canvas Container */}
      <div
        ref={scrollContainerRef}
        className="flex-1 bg-[#1b1613] border border-[#362822] overflow-y-auto overflow-x-auto editorial-scroll p-3 space-y-4"
        style={{ ...(minFrameHeight ? { minHeight: minFrameHeight } : {}), touchAction: "pan-x pan-y" }}
      >
        {isLoadingPdf && (
          <div className="h-full min-h-[240px] flex items-center justify-center font-display text-sm text-[#EFE5D2]/70">
            Rendering PDF pages...
          </div>
        )}

        {loadError && (
          <div className="h-full min-h-[240px] flex flex-col items-center justify-center text-center p-4 gap-2">
            <p className="font-body text-xs text-[#C28D39]">{loadError}</p>
            <a
              href={pdfUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-xs text-[#EFE5D2] underline"
            >
              Open PDF directly <ExternalLink size={11} />
            </a>
          </div>
        )}

        {pdfDoc &&
          Array.from({ length: numPages }, (_, i) => i + 1).map((pageNum) => (
            <PDFPageCanvas
              key={`${pdfFilename}-${pageNum}`}
              pdfDoc={pdfDoc}
              pageNumber={pageNum}
              containerWidth={containerWidth}
              zoom={zoom}
              defaultAspectRatio={defaultAspectRatio}
              activeTool={activeTool}
              activeColor={activeColor}
              annotations={annotations.filter((a) => a.page === pageNum)}
              currentLessonNumber={0}
              currentLessonTitle=""
              liveSeconds={0}
              playerReady={false}
              onAddAnnotation={(input) => onAddAnnotation(input)}
              onUpdateText={(id, updates) => onUpdateAnnotation(id, updates)}
              onDeleteAnnotation={(id) => onDeleteAnnotation(id)}
              onJumpToLectureTimestamp={() => {}}
              registerPageElement={registerPageElement}
            />
          ))}
      </div>

      {/* Bottom PDF Footer Bar */}
      <div className="flex items-center justify-between bg-[#14100E] border border-[#362822] px-3 py-2 flex-shrink-0 gap-2">
        <span className="font-body text-xs text-[#EFE5D2]/70 truncate">
          PDF · {pdfFilename}
        </span>
        <a
          href={pdfUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1.5 text-xs text-[#C28D39] hover:text-[#EFE5D2] font-body font-medium transition-colors flex-shrink-0"
        >
          Open PDF <ExternalLink size={12} />
        </a>
      </div>
    </div>
  );
}
