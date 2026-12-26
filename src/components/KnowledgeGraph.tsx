import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Maximize2, Minus, Plus, RotateCcw, Search, X } from "lucide-react";
import { findKnowledgeHoverNodeIds, isKnowledgeHoverEdgeVisible, isKnowledgeFolderNode, type KnowledgeGraphData, type KnowledgeNode, type KnowledgeNodeType } from "../utils/knowledge";
import { calculateGraphViewportFit, collectGraphDragGroupIds, graphNodeLabelOpacity, layoutKnowledgeGraph, rebaseGraphCamera, relaxKnowledgeGraph, shouldShowGraphNodeLabels, translateGraphDragGroup, type GraphPoint } from "../utils/graphLayout";
import { translate, type AppLanguage, type TranslationKey } from "../utils/preferences";

export type GraphColours = Record<KnowledgeNodeType, string> & { tagOverrides?: Record<string, string> };
interface Props {
  language?: AppLanguage;
  data: KnowledgeGraphData;
  colours: GraphColours;
  onColoursChange: (colours: GraphColours) => void;
  onOpenNode: (node: KnowledgeNode) => void;
}
interface Camera { x: number; y: number; k: number; viewportWidth?: number; viewportHeight?: number; }
interface HoveredNode { node: KnowledgeNode; x: number; y: number; }
type GraphInteraction =
  | { kind: "pan"; pointerId: number; start: GraphPoint; camera: Camera; moved: boolean }
  | { kind: "node"; pointerId: number; nodeId: string; start: GraphPoint; origin: GraphPoint; dragStartPositions: Map<string, GraphPoint>; moved: boolean };

const NODE_ORDER: KnowledgeNodeType[] = ["bookFolder", "noteFolder", "pdf", "pin", "text", "note", "tag"];
const NODE_LABELS: Record<KnowledgeNodeType, string> = {
  bookFolder: "Book folders", noteFolder: "Notes folders", pdf: "PDFs", pin: "Numbered pins", text: "Text snippets", note: "Standalone notes", tag: "Tags"
};
function graphNodeLabel(language: AppLanguage, type: KnowledgeNodeType): string {
  const keys: Record<KnowledgeNodeType, TranslationKey> = {
    bookFolder: "graphTypeBookFolders", noteFolder: "graphTypeNoteFolders", pdf: "graphTypePdfs", pin: "graphTypePins", text: "graphTypeText", note: "graphTypeNotes", tag: "graphTypeTags"
  };
  return translate(language, keys[type]);
}
const DEFAULT_COLOURS: GraphColours = {
  bookFolder: "#48E5F5", noteFolder: "#FF9F43", pdf: "#648CFF", pin: "#F4D35E", text: "#74D99F", note: "#F0719B", tag: "#B08CFF"
};
const CAMERA_KEY = "study-lab:knowledge-graph-camera:v2";
const POSITIONS_KEY = "study-lab:knowledge-graph-positions:v2";
const CLICK_SLOP = 4;

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}
function readCamera(): Camera | null {
  try {
    const raw = localStorage.getItem(CAMERA_KEY);
    if (!raw) return null;
    const value = JSON.parse(raw) as Partial<Camera>;
    if (
      typeof value.x === "number" && Number.isFinite(value.x) &&
      typeof value.y === "number" && Number.isFinite(value.y) &&
      typeof value.k === "number" && Number.isFinite(value.k) && value.k > 0
    ) return {
      x: value.x, y: value.y, k: clamp(value.k, .12, 5),
      ...(typeof value.viewportWidth === "number" && Number.isFinite(value.viewportWidth) && value.viewportWidth > 0 ? { viewportWidth: value.viewportWidth } : {}),
      ...(typeof value.viewportHeight === "number" && Number.isFinite(value.viewportHeight) && value.viewportHeight > 0 ? { viewportHeight: value.viewportHeight } : {})
    };
  } catch { /* Corrupt camera data is treated as a first visit. */ }
  return null;
}
function readPositions(): Map<string, GraphPoint> {
  try {
    const raw = localStorage.getItem(POSITIONS_KEY);
    if (!raw) return new Map();
    const parsed = JSON.parse(raw) as Record<string, Partial<GraphPoint>>;
    const positions = new Map<string, GraphPoint>();
    for (const [id, point] of Object.entries(parsed)) {
      if (point && typeof point.x === "number" && Number.isFinite(point.x) &&
          typeof point.y === "number" && Number.isFinite(point.y)) {
        positions.set(id, { x: point.x, y: point.y });
      }
    }
    return positions;
  } catch { /* Rebuild a clean layout if the stored positions are invalid. */ }
  return new Map();
}
function persistPositions(positions: ReadonlyMap<string, GraphPoint>): void {
  try {
    const stored: Record<string, GraphPoint> = {};
    for (const [id, point] of positions) stored[id] = point;
    localStorage.setItem(POSITIONS_KEY, JSON.stringify(stored));
  } catch (error) { console.warn("Could not persist knowledge graph positions.", error); }
}
function persistCamera(camera: Camera): void {
  try { localStorage.setItem(CAMERA_KEY, JSON.stringify(camera)); }
  catch (error) { console.warn("Could not persist the knowledge graph camera.", error); }
}
function nodeRadius(node: KnowledgeNode, degree: number): number {
  // Folder hubs are deliberately the most prominent, followed by PDFs.
  if (isKnowledgeFolderNode(node)) return 21;
  if (node.type === "pdf") return 16;
  if (node.type === "tag") return 8 + Math.min(6, degree * .65);
  if (node.type === "note") return 9.5;
  if (node.type === "pin") return 8.5;
  return 7.5;
}
function nodeColour(node: KnowledgeNode, colours: GraphColours): string {
  if (node.type === "tag" && node.tag && colours.tagOverrides?.[node.tag]) return colours.tagOverrides[node.tag]!;
  return colours[node.type] || DEFAULT_COLOURS[node.type];
}
function rgba(hex: string, alpha: number): string {
  const clean = hex.replace("#", "");
  const expanded = clean.length === 3 ? clean.split("").map(value => value + value).join("") : clean;
  const value = Number.parseInt(expanded, 16);
  if (!Number.isFinite(value)) return "rgba(130,145,175," + alpha + ")";
  return "rgba(" + ((value >> 16) & 255) + "," + ((value >> 8) & 255) + "," + (value & 255) + "," + alpha + ")";
}
function shortLabel(value: string, max = 28): string {
  const label = value.replace(/\s+/g, " ").trim();
  return label.length > max ? label.slice(0, max - 1) + "…" : label;
}
function graphBounds(positions: ReadonlyMap<string, GraphPoint>) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const point of positions.values()) {
    minX = Math.min(minX, point.x); minY = Math.min(minY, point.y);
    maxX = Math.max(maxX, point.x); maxY = Math.max(maxY, point.y);
  }
  if (!Number.isFinite(minX)) return { minX: -100, minY: -100, maxX: 100, maxY: 100, centerX: 0, centerY: 0 };
  return { minX, minY, maxX, maxY, centerX: (minX + maxX) / 2, centerY: (minY + maxY) / 2 };
}

export function KnowledgeGraph({ language = "en", data, colours, onColoursChange, onOpenNode }: Props) {
  const t = (key: TranslationKey) => translate(language, key);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const positionsRef = useRef<Map<string, GraphPoint>>(new Map());
  const cameraRef = useRef<Camera>({ x: 0, y: 0, k: 1 });
  const savedCameraRef = useRef<Camera | null>(readCamera());
  const cameraInitializedRef = useRef(false);
  const fitScaleRef = useRef(1);
  const closeZoomLabelsRef = useRef(false);
  const interactionRef = useRef<GraphInteraction | null>(null);
  const drawRef = useRef<() => void>(() => undefined);
  const fitRef = useRef<() => void>(() => undefined);

  const [query, setQuery] = useState("");
  const [zoomPercent, setZoomPercent] = useState(100);
  const [hovered, setHovered] = useState<HoveredNode | null>(null);
  const [visible, setVisible] = useState<Record<KnowledgeNodeType, boolean>>({
    bookFolder: true, noteFolder: true, pdf: true, pin: true, text: true, note: true, tag: true
  });
  const [showPDFNoteEdges, setShowPDFNoteEdges] = useState(true);
  const [positionsVersion, setPositionsVersion] = useState(0);

  const layout = useMemo(() => layoutKnowledgeGraph(data, readPositions()), [data]);
  useEffect(() => {
    positionsRef.current = layout;
    persistPositions(layout);
    setPositionsVersion(value => value + 1);
  }, [layout]);

  const visibleNodes = useMemo(() => {
    const normalized = query.trim().toLocaleLowerCase();
    return data.nodes.filter(node => {
      if (!visible[node.type]) return false;
      return !normalized || (node.label + " " + (node.subtitle || "")).toLocaleLowerCase().includes(normalized);
    });
  }, [data.nodes, visible, query]);
  const visibleIds = useMemo(() => new Set(visibleNodes.map(node => node.id)), [visibleNodes]);
  useEffect(() => {
    if (hovered && !visibleIds.has(hovered.node.id)) setHovered(null);
  }, [hovered, visibleIds]);
  const visibleEdges = useMemo(
    () => data.edges.filter(edge =>
      visibleIds.has(edge.source) && visibleIds.has(edge.target) &&
      (showPDFNoteEdges || edge.type !== "pdf-reference")
    ),
    [data.edges, visibleIds, showPDFNoteEdges]
  );
  // Ordinary nodes reveal only their immediate neighbours. Folder nodes
  // expand their hierarchy and the bounded networks of their own contents.
  const hoverFocusIds = useMemo(() => {
    if (!hovered) return new Set<string>();
    return findKnowledgeHoverNodeIds(hovered.node.id, data.nodes, visibleEdges);
  }, [hovered?.node.id, hovered?.node.type, data.nodes, visibleEdges]);
  const degree = useMemo(() => {
    const counts = new Map<string, number>();
    for (const edge of visibleEdges) {
      counts.set(edge.source, (counts.get(edge.source) || 0) + 1);
      counts.set(edge.target, (counts.get(edge.target) || 0) + 1);
    }
    return counts;
  }, [visibleEdges]);
  const visibleNodesRef = useRef(visibleNodes);
  visibleNodesRef.current = visibleNodes;

  const pickNodeAt = useCallback((screenX: number, screenY: number): KnowledgeNode | null => {
    const camera = cameraRef.current;
    const positions = positionsRef.current;
    let picked: KnowledgeNode | null = null;
    let bestDistance = Infinity;
    for (const node of visibleNodesRef.current) {
      const point = positions.get(node.id);
      if (!point) continue;
      const radius = nodeRadius(node, degree.get(node.id) || 0) * camera.k + 11;
      const x = point.x * camera.k + camera.x;
      const y = point.y * camera.k + camera.y;
      const distance = Math.hypot(screenX - x, screenY - y);
      if (distance <= radius && distance < bestDistance) {
        picked = node;
        bestDistance = distance;
      }
    }
    return picked;
  }, [degree]);

  const draw = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const width = canvas.clientWidth, height = canvas.clientHeight;
    if (width <= 0 || height <= 0) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const context = canvas.getContext("2d");
    if (!context) return;
    context.setTransform(dpr, 0, 0, dpr, 0, 0);
    context.clearRect(0, 0, width, height);
    context.fillStyle = "#141417";
    context.fillRect(0, 0, width, height);

    const camera = cameraRef.current;
    const spacing = 38;
    const offsetX = ((camera.x % spacing) + spacing) % spacing;
    const offsetY = ((camera.y % spacing) + spacing) % spacing;
    context.fillStyle = "rgba(180,180,188,.085)";
    for (let x = offsetX; x < width; x += spacing) {
      for (let y = offsetY; y < height; y += spacing) context.fillRect(x, y, 1.1, 1.1);
    }

    const positions = positionsRef.current;
    const hoverId = hovered?.node.id ?? null;
    const relativeZoom = camera.k / Math.max(.001, fitScaleRef.current);
    const showNonFolderLabels = shouldShowGraphNodeLabels(relativeZoom, closeZoomLabelsRef.current);
    closeZoomLabelsRef.current = showNonFolderLabels;
    const nonFolderLabelAlpha = graphNodeLabelOpacity(relativeZoom, showNonFolderLabels);

    context.save();
    context.translate(camera.x, camera.y);
    context.scale(camera.k, camera.k);

    const hasHoverFocus = hoverFocusIds.size > 0;
    const hoverConnectedIds = new Set<string>();
    if (hasHoverFocus) {
      for (const id of hoverFocusIds) hoverConnectedIds.add(id);
    } else if (hoverId) {
      hoverConnectedIds.add(hoverId);
      for (const edge of visibleEdges) {
        if (edge.source === hoverId || edge.target === hoverId) {
          hoverConnectedIds.add(edge.source);
          hoverConnectedIds.add(edge.target);
        }
      }
    }
    const focusColour = hovered ? nodeColour(hovered.node, colours) : "#F4F4F5";

    for (const edge of visibleEdges) {
      const source = positions.get(edge.source), target = positions.get(edge.target);
      if (!source || !target) continue;
      const sourceNode = data.nodes.find(node => node.id === edge.source);
      const targetNode = data.nodes.find(node => node.id === edge.target);
      if (!sourceNode || !targetNode) continue;
      const sourceRadius = nodeRadius(sourceNode, degree.get(sourceNode.id) || 0);
      const targetRadius = nodeRadius(targetNode, degree.get(targetNode.id) || 0);
      const dx = target.x - source.x, dy = target.y - source.y;
      const distance = Math.hypot(dx, dy) || 1;
      const ux = dx / distance, uy = dy / distance;
      const x1 = source.x + ux * sourceRadius, y1 = source.y + uy * sourceRadius;
      const x2 = target.x - ux * targetRadius, y2 = target.y - uy * targetRadius;
      context.beginPath();
      context.moveTo(x1, y1);
      context.lineTo(x2, y2);
      const isFocusedEdge = !!hoverId && (edge.source === hoverId || edge.target === hoverId);
      const isFolderHover = hovered ? isKnowledgeFolderNode(hovered.node) : false;
      const insideFocus = !hasHoverFocus || (!!hovered && isKnowledgeHoverEdgeVisible(hovered.node, edge, hoverFocusIds));
      const isHighlightedEdge = isFocusedEdge || (isFolderHover && insideFocus);
      context.globalAlpha = insideFocus ? 1 : .08;
      context.lineWidth = (isHighlightedEdge ? 2.05 : edge.type === "reference" || edge.type === "pdf-reference" ? 1.65 : 1.05) / camera.k;
      context.strokeStyle = isFocusedEdge ? rgba(focusColour, .98)
        : isFolderHover && insideFocus
          ? edge.type === "tag" ? rgba("#bb9af7", .82)
            : edge.type === "reference" ? rgba("#e0af68", .92)
            : edge.type === "pdf-reference" ? rgba("#7294e8", .88)
            : rgba("#8091b4", .72)
        : edge.type === "tag" ? rgba("#bb9af7", hoverId ? .17 : .52)
        : edge.type === "reference" ? rgba("#e0af68", hoverId ? .24 : .82)
        : edge.type === "pdf-reference" ? rgba("#7294e8", hoverId ? .2 : .72)
        : rgba("#8091b4", hoverId ? .13 : .34);
      if (edge.type === "contains") context.setLineDash([3 / camera.k, 5 / camera.k]);
      else context.setLineDash([]);
      context.stroke();
      context.setLineDash([]);
      if (edge.type === "reference" || edge.type === "pdf-reference") {
        const angle = Math.atan2(y2 - y1, x2 - x1);
        const length = 7 / camera.k;
        context.beginPath();
        context.moveTo(x2, y2);
        context.lineTo(x2 - Math.cos(angle - .48) * length, y2 - Math.sin(angle - .48) * length);
        context.lineTo(x2 - Math.cos(angle + .48) * length, y2 - Math.sin(angle + .48) * length);
        context.closePath();
        context.fillStyle = isFocusedEdge ? rgba(focusColour, .98)
          : isFolderHover && insideFocus
            ? edge.type === "pdf-reference" ? rgba("#7294e8", .9) : rgba("#e0af68", .94)
          : edge.type === "pdf-reference" ? rgba("#7294e8", hoverId ? .2 : .8)
          : rgba("#e0af68", hoverId ? .24 : .9);
        context.fill();
      }
      context.globalAlpha = 1;
    }

    for (const node of visibleNodes) {
      const point = positions.get(node.id);
      if (!point) continue;
      const radius = nodeRadius(node, degree.get(node.id) || 0);
      const colour = nodeColour(node, colours);
      const isHovered = hoverId === node.id;
      const isConnected = hoverConnectedIds.has(node.id);
      const isInFocus = !hasHoverFocus || hoverFocusIds.has(node.id);
      context.globalAlpha = isInFocus ? 1 : .10;
      const x = point.x, y = point.y;
      const glowRadius = radius * (isHovered ? 3.4 : isConnected ? 3.0 : 2.35);
      const glowAlpha = hoverId ? (isConnected ? (isHovered ? .78 : .56) : hasHoverFocus ? .025 : .24) : .17;
      const glow = context.createRadialGradient(x, y, radius * .35, x, y, glowRadius);
      glow.addColorStop(0, rgba(colour, glowAlpha));
      glow.addColorStop(1, rgba(colour, 0));
      context.fillStyle = glow;
      context.beginPath();
      context.arc(x, y, glowRadius, 0, Math.PI * 2);
      context.fill();

      context.beginPath();
      if (node.type === "tag") {
        context.moveTo(x, y - radius);
        context.lineTo(x + radius, y);
        context.lineTo(x, y + radius);
        context.lineTo(x - radius, y);
        context.closePath();
      } else if (node.type === "text") {
        const side = radius * 1.55;
        context.rect(x - side / 2, y - side / 2, side, side);
      } else {
        context.arc(x, y, radius, 0, Math.PI * 2);
      }
      context.fillStyle = colour;
      context.fill();
      context.lineWidth = (isHovered ? 2.7 : isConnected ? 2.1 : 1.35) / camera.k;
      context.strokeStyle = isHovered ? "#F4F4F5" : isConnected ? rgba(focusColour, .96) : "rgba(12,12,14,.94)";
      context.stroke();

      if (node.type === "pdf" || node.type === "note") {
        context.beginPath();
        context.arc(x, y, radius * .43, 0, Math.PI * 2);
        context.strokeStyle = "rgba(20,20,23,.88)";
        context.lineWidth = 1.4 / camera.k;
        context.stroke();
      }
      const nodeLabelAlpha = isKnowledgeFolderNode(node) ? 1 : nonFolderLabelAlpha;
      if (nodeLabelAlpha > .015) {
        context.globalAlpha = nodeLabelAlpha;
        context.font = (isHovered || isConnected ? "600 " : "500 ") + (11 / camera.k) + "px Inter, system-ui, sans-serif";
        context.textAlign = "center";
        context.textBaseline = "top";
        context.fillStyle = isConnected ? "#FFFFFF" : "#F4F4F5";
        context.fillText(shortLabel(node.label, 32), x, y + radius + 7 / camera.k, 176 / camera.k);
        context.globalAlpha = isInFocus ? 1 : .10;
      }
      context.globalAlpha = 1;
    }
    context.restore();
  }, [data, visibleNodes, visibleEdges, degree, colours, hovered, hoverFocusIds]);

  drawRef.current = draw;
  useEffect(() => { draw(); }, [draw, positionsVersion]);

  const fitGraph = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const width = canvas.clientWidth, height = canvas.clientHeight;
    if (width <= 0 || height <= 0) return;
    const bounds = graphBounds(positionsRef.current);
    const graphWidth = Math.max(120, bounds.maxX - bounds.minX);
    const graphHeight = Math.max(120, bounds.maxY - bounds.minY);
    const k = clamp(Math.min((width - 112) / graphWidth, (height - 112) / graphHeight), .12, 2.6);
    fitScaleRef.current = k;
    const next = { x: width / 2 - bounds.centerX * k, y: height / 2 - bounds.centerY * k, k, viewportWidth: width, viewportHeight: height };
    cameraRef.current = next;
    setZoomPercent(Math.round(k * 100));
    persistCamera(next);
    drawRef.current();
    cameraInitializedRef.current = true;
  }, []);
  fitRef.current = fitGraph;

  const applyCamera = (next: Camera, persist = false) => {
    const canvas = canvasRef.current;
    const sized = { ...next, viewportWidth: canvas?.clientWidth || next.viewportWidth, viewportHeight: canvas?.clientHeight || next.viewportHeight };
    cameraRef.current = sized;
    setZoomPercent(Math.round(sized.k * 100));
    if (persist) persistCamera(sized);
    drawRef.current();
  };
  const zoomAt = (screenX: number, screenY: number, multiplier: number) => {
    const current = cameraRef.current;
    const k = clamp(current.k * multiplier, .12, 5);
    const worldX = (screenX - current.x) / current.k;
    const worldY = (screenY - current.y) / current.k;
    applyCamera({ x: screenX - worldX * k, y: screenY - worldY * k, k }, true);
  };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let previousWidth = 0;
    let previousHeight = 0;
    let resizeFrame: number | null = null;
    const resizeNow = () => {
      const width = canvas.clientWidth, height = canvas.clientHeight;
      if (!width || !height) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const pixelWidth = Math.round(width * dpr), pixelHeight = Math.round(height * dpr);
      if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
        canvas.width = pixelWidth;
        canvas.height = pixelHeight;
      }
      const bounds = graphBounds(positionsRef.current);
      fitScaleRef.current = calculateGraphViewportFit(width, height, bounds);

      if (!cameraInitializedRef.current) {
        const saved = savedCameraRef.current;
        if (saved && saved.viewportWidth && saved.viewportHeight) {
          cameraRef.current = rebaseGraphCamera(
            saved, saved.viewportWidth, saved.viewportHeight, width, height, bounds
          );
          setZoomPercent(Math.round(cameraRef.current.k * 100));
          persistCamera(cameraRef.current);
          cameraInitializedRef.current = true;
        } else {
          // Old camera records lack viewport dimensions and cannot be safely rebased.
          fitRef.current();
        }
      } else if (previousWidth > 0 && previousHeight > 0 &&
          (previousWidth !== width || previousHeight !== height)) {
        cameraRef.current = rebaseGraphCamera(
          cameraRef.current, previousWidth, previousHeight, width, height, bounds
        );
        setZoomPercent(Math.round(cameraRef.current.k * 100));
        persistCamera(cameraRef.current);
      }
      previousWidth = width;
      previousHeight = height;
      drawRef.current();
    };
    // WebView2 can report several intermediate sizes during Windows snap
    // layouts. Coalesce them to one canvas measurement per animation frame.
    const resize = () => {
      if (resizeFrame !== null) cancelAnimationFrame(resizeFrame);
      resizeFrame = requestAnimationFrame(() => {
        resizeFrame = null;
        resizeNow();
      });
    };
    const observer = new ResizeObserver(resize);
    observer.observe(canvas);
    if (canvas.parentElement) observer.observe(canvas.parentElement);
    window.addEventListener("resize", resize, { passive: true });
    resize();
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", resize);
      if (resizeFrame !== null) cancelAnimationFrame(resizeFrame);
    };
  }, []);

  const zoomAtRef = useRef(zoomAt);
  zoomAtRef.current = zoomAt;

  // Use a native non-passive listener: React's delegated wheel listener may be
  // passive in some WebView versions, allowing the page to scroll underneath.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const handleWheel = (event: WheelEvent) => {
      event.preventDefault();
      event.stopPropagation();
      const rect = canvas.getBoundingClientRect();
      const deltaY = event.deltaMode === 1
        ? event.deltaY * 16
        : event.deltaMode === 2
          ? event.deltaY * rect.height
          : event.deltaY;
      const multiplier = Math.exp(-deltaY * .0014);
      zoomAtRef.current(event.clientX - rect.left, event.clientY - rect.top, multiplier);
    };
    canvas.addEventListener("wheel", handleWheel, { passive: false });
    return () => canvas.removeEventListener("wheel", handleWheel);
  }, []);
  const handlePointerDown = (event: React.PointerEvent<HTMLCanvasElement>) => {
    if (event.button !== 0) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const point = { x: event.clientX - rect.left, y: event.clientY - rect.top };
    const node = pickNodeAt(point.x, point.y);
    event.currentTarget.setPointerCapture(event.pointerId);
    if (node) {
      const origin = positionsRef.current.get(node.id);
      if (!origin) return;
      const dragGroupIds = collectGraphDragGroupIds(node.id, visibleNodes, visibleEdges);
      const dragStartPositions = new Map<string, GraphPoint>();
      for (const id of dragGroupIds) {
        const memberPosition = positionsRef.current.get(id);
        if (memberPosition) dragStartPositions.set(id, { ...memberPosition });
      }
      if (!dragStartPositions.has(node.id)) dragStartPositions.set(node.id, { ...origin });
      interactionRef.current = {
        kind: "node", pointerId: event.pointerId, nodeId: node.id,
        start: point, origin: { ...origin }, dragStartPositions, moved: false
      };
      event.currentTarget.style.cursor = "grabbing";
      event.preventDefault();
      return;
    }
    interactionRef.current = {
      kind: "pan", pointerId: event.pointerId, start: point,
      camera: { ...cameraRef.current }, moved: false
    };
    event.currentTarget.style.cursor = "grabbing";
    setHovered(null);
  };
  const handlePointerMove = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const point = { x: event.clientX - rect.left, y: event.clientY - rect.top };
    const interaction = interactionRef.current;
    if (interaction && interaction.pointerId === event.pointerId) {
      if (Math.hypot(point.x - interaction.start.x, point.y - interaction.start.y) > CLICK_SLOP) interaction.moved = true;
      if (interaction.kind === "pan") {
        applyCamera({
          ...interaction.camera,
          x: interaction.camera.x + point.x - interaction.start.x,
          y: interaction.camera.y + point.y - interaction.start.y
        });
      } else if (interaction.moved) {
        const camera = cameraRef.current;
        const target = {
          x: (point.x - camera.x) / camera.k,
          y: (point.y - camera.y) / camera.k
        };
        translateGraphDragGroup(positionsRef.current, interaction.dragStartPositions, {
          x: target.x - interaction.origin.x,
          y: target.y - interaction.origin.y
        });
        drawRef.current();
      }
      return;
    }
    const node = pickNodeAt(point.x, point.y);
    event.currentTarget.style.cursor = node ? "pointer" : "grab";
    setHovered(current => current?.node.id === node?.id
      ? current
      : node ? { node, x: point.x, y: point.y } : null);
  };
  const handlePointerUp = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const interaction = interactionRef.current;
    if (!interaction || interaction.pointerId !== event.pointerId) return;
    interactionRef.current = null;
    event.currentTarget.style.cursor = "grab";
    try { event.currentTarget.releasePointerCapture(event.pointerId); } catch { /* capture may already be gone */ }
    if (interaction.kind === "pan") {
      if (interaction.moved) persistCamera(cameraRef.current);
      return;
    }
    if (!interaction.moved) {
      const node = data.nodes.find(item => item.id === interaction.nodeId);
      if (node) onOpenNode(node);
      return;
    }
    positionsRef.current = relaxKnowledgeGraph(data, positionsRef.current, new Set(interaction.dragStartPositions.keys()), 22);
    persistPositions(positionsRef.current);
    setPositionsVersion(value => value + 1);
    drawRef.current();
  };
  const handlePointerCancel = (event: React.PointerEvent<HTMLCanvasElement>) => {
    interactionRef.current = null;
    event.currentTarget.style.cursor = "grab";
    drawRef.current();
  };
  const handlePointerLeave = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const related = event.relatedTarget as Node | null;
    if (related && event.currentTarget.parentElement?.contains(related)) return;
    if (!interactionRef.current) setHovered(null);
  };
  const handleZoomIn = () => {
    const canvas = canvasRef.current;
    if (canvas) zoomAt(canvas.clientWidth / 2, canvas.clientHeight / 2, 1.22);
  };
  const handleZoomOut = () => {
    const canvas = canvasRef.current;
    if (canvas) zoomAt(canvas.clientWidth / 2, canvas.clientHeight / 2, 1 / 1.22);
  };
  const handleResetLayout = () => {
    try { localStorage.removeItem(POSITIONS_KEY); } catch { /* best effort */ }
    positionsRef.current = layoutKnowledgeGraph(data, new Map());
    persistPositions(positionsRef.current);
    setPositionsVersion(value => value + 1);
    fitRef.current();
  };

  if (!data.nodes.length) {
    return <div className="knowledge-graph-empty">{t("graphEmpty")}</div>;
  }

  return (
    <section className="knowledge-graph-panel">
      <div className="knowledge-graph-toolbar">
        <label className="knowledge-graph-search">
          <Search size={15}/>
          <input value={query} onChange={event => setQuery(event.target.value)} placeholder={t("searchGraph")}/>
          {query && <button type="button" onClick={() => setQuery("")} title={t("clearGraphSearch")} aria-label={t("clearGraphSearch")}><X size={13}/></button>}
        </label>
        <div className="knowledge-graph-zoom">
          <button type="button" title={t("zoomOut")} aria-label={t("zoomOut")} onClick={handleZoomOut}><Minus size={15}/></button>
          <span>{zoomPercent}%</span>
          <button type="button" title={t("zoomIn")} aria-label={t("zoomIn")} onClick={handleZoomIn}><Plus size={15}/></button>
          <button type="button" title={t("fitGraph")} aria-label={t("fitGraph")} onClick={() => fitRef.current()}><Maximize2 size={14}/></button>
          <button type="button" title={t("resetNodeLayout")} aria-label={t("resetNodeLayout")} onClick={handleResetLayout}><RotateCcw size={14}/></button>
        </div>
      </div>
      <div className="knowledge-graph-layout">
        <div className="knowledge-graph-canvas">
          <canvas
            ref={canvasRef}
            className="knowledge-graph-surface"
            role="img"
            aria-label={t("graphAccessible")}
            tabIndex={0}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerCancel}
            onPointerLeave={handlePointerLeave}
          />
          {hovered && (
            <div className="knowledge-graph-tooltip" style={{
              left: clamp(hovered.x + 15, 8, Math.max(8, (canvasRef.current?.clientWidth || 400) - 270)),
              top: clamp(hovered.y + 15, 8, Math.max(8, (canvasRef.current?.clientHeight || 400) - 92))
            }}>
              <span className="knowledge-graph-tooltip-type">{graphNodeLabel(language, hovered.node.type)}</span>
              <strong>{hovered.node.label}</strong>
              {hovered.node.subtitle && <small>{hovered.node.subtitle}</small>}
            </div>
          )}
          <div className="knowledge-graph-hint">{t("graphHint")}</div>
        </div>
        <aside className="knowledge-graph-settings">
          <div className="knowledge-graph-settings-heading">
            <strong>{t("graphFilters")}</strong>
            <span>{visibleNodes.length} / {data.nodes.length} {t("nodes")}</span>
          </div>
          <label className="graph-toggle-row">
            <input type="checkbox" checked={showPDFNoteEdges} onChange={event => setShowPDFNoteEdges(event.target.checked)}/>
            <span className="graph-colour-dot" style={{ background: "#7294e8" }}/>
            {t("showPDFNoteEdges")}
            <small>{data.edges.filter(edge => edge.type === "pdf-reference").length}</small>
          </label>
          {NODE_ORDER.map(type => (
            <label key={type} className="graph-toggle-row">
              <input type="checkbox" checked={visible[type]} onChange={event => setVisible(current => ({ ...current, [type]: event.target.checked }))}/>
              <span className="graph-colour-dot" style={{ background: colours[type] || DEFAULT_COLOURS[type] }}/>
              {graphNodeLabel(language, type)}
              <small>{data.nodes.filter(node => node.type === type).length}</small>
            </label>
          ))}
          <div className="graph-settings-divider"/>
          <strong>{t("groupColours")}</strong>
          {NODE_ORDER.map(type => (
            <label key={type} className="graph-colour-row">
              <span>{graphNodeLabel(language, type)}</span>
              <input type="color" value={colours[type] || DEFAULT_COLOURS[type]}
                onChange={event => onColoursChange({ ...colours, [type]: event.target.value })}/>
            </label>
          ))}
          <details className="graph-tag-colour-settings">
            <summary>{t("individualTagColours")}</summary>
            <div className="graph-tag-colour-list">
              {data.nodes.filter(node => node.type === "tag" && node.tag).map(node => (
                <label key={node.id} className="graph-colour-row">
                  <span>{node.label}</span>
                  <input type="color" value={colours.tagOverrides?.[node.tag!] || colours.tag || DEFAULT_COLOURS.tag}
                    onChange={event => onColoursChange({
                      ...colours, tagOverrides: { ...colours.tagOverrides, [node.tag!]: event.target.value }
                    })}/>
                </label>
              ))}
              {!data.nodes.some(node => node.type === "tag") && <small className="graph-no-tags">{t("noTagsToCustomise")}</small>}
            </div>
          </details>
          <button type="button" className="graph-reset-colours" onClick={() => onColoursChange(DEFAULT_COLOURS)}>{t("resetColours")}</button>
          <div className="knowledge-graph-legend">
            <span><i className="contains"/>{t("belongsToPdf")}</span>
            <span><i className="tag"/>{t("usesTag")}</span>
            <span><i className="reference"/>{t("linksToNoteOrPin")}</span>
            <span><i className="pdf-reference"/>{t("showPDFNoteEdges")}</span>
          </div>
        </aside>
      </div>
    </section>
  );
}

export default KnowledgeGraph;
