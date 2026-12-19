import React, { useEffect, useRef, useState } from "react";
import type { PDFDocumentProxy } from "pdfjs-dist/types/src/display/api";
import { ArrowLeft, ChevronLeft, ChevronRight, MapPin, Minus, Plus } from "lucide-react";
import pdfWorkerUrl from "pdfjs-dist/legacy/build/pdf.worker.min.mjs?url";
import type { StudyPin } from "../utils/pinNotes";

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
  onBack: () => void;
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
  onBack
}: Props) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null);
  const [pageCount, setPageCount] = useState(0);
  const [containerWidth, setContainerWidth] = useState(900);
  const [zoom, setZoom] = useState(1);
  const [pageSize, setPageSize] = useState({ width: 0, height: 0 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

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

  const handlePageClick = (event: React.MouseEvent<HTMLDivElement>) => {
    if (!isAddingPin || !canvasRef.current) return;
    if ((event.target as HTMLElement).closest("[data-pin-marker]")) return;
    const rect = canvasRef.current.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const x = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width));
    const y = Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height));
    onPlacePin(pageNumber, x, y);
  };

  return (
    <section className="reader-shell">
      <header className="reader-toolbar">
        <button className="reader-back" type="button" onClick={onBack} title="Back to library">
          <ArrowLeft size={17} /><span>Library</span>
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
          <button type="button" className={isAddingPin ? "add-pin-button active" : "add-pin-button"} onClick={onToggleAddPin}>
            <MapPin size={15}/>{isAddingPin ? "Click page to place pin" : "Add numbered pin"}
          </button>
        </div>
      </header>

      <div ref={scrollRef} className={isAddingPin ? "reader-scroll placing-pin" : "reader-scroll"}>
        {loading && <div className="reader-state">Opening rasterized PDF…</div>}
        {error && <div className="reader-state reader-error">{error}</div>}
        {!loading && !error && pdf && (
          <div className="reader-page-frame" style={{ width: pageSize.width || "auto", height: pageSize.height || "auto" }} onClick={handlePageClick}>
            <canvas ref={canvasRef} className="reader-canvas"/>
            <div className="reader-pin-layer" style={{ width: pageSize.width, height: pageSize.height }}>
              {pagePins.map(pin => (
                <button
                  key={pin.id}
                  type="button"
                  data-pin-marker
                  className="reader-pin"
                  style={{ left: (pin.x * 100) + "%", top: (pin.y * 100) + "%" }}
                  onClick={event => { event.stopPropagation(); onOpenPin(pin); }}
                  aria-label={"Open note for pin " + pin.number}
                  title={"Pin " + pin.number + " · open note"}
                >{pin.number}</button>
              ))}
            </div>
          </div>
        )}
      </div>
      <footer className="reader-footer">
        <span>{pins.length} numbered {pins.length === 1 ? "pin" : "pins"}</span>
        <span>{isAddingPin ? "Select a position on the page to add a note pin." : "Select a numbered pin to open its note."}</span>
      </footer>
    </section>
  );
}
