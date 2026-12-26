import type { KnowledgeEdge, KnowledgeGraphData, KnowledgeNode } from "./knowledge";

export interface GraphPoint { x: number; y: number; }
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));

function hashUnit(value: string): number {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index++) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0) / 0xffffffff;
}
function validPoint(value: GraphPoint | undefined): value is GraphPoint {
  return Boolean(value && Number.isFinite(value.x) && Number.isFinite(value.y));
}
function preferredLength(edge: KnowledgeEdge): number {
  if (edge.type === "tag") return 118;
  if (edge.type === "reference") return 154;
  return 132;
}

function forceSettle(
  nodes: readonly KnowledgeNode[],
  edges: readonly KnowledgeEdge[],
  positions: Map<string, GraphPoint>,
  fixed: ReadonlySet<string>,
  iterations: number
): Map<string, GraphPoint> {
  const active = nodes.map(node => node.id);
  if (active.length < 2 || iterations <= 0) return positions;
  // Fixed/saved nodes are collision anchors, not simulation participants.
  const movable = active.filter(id => !fixed.has(id));
  if (!movable.length) return positions;
  const velocities = new Map(movable.map(id => [id, { x: 0, y: 0 }]));
  const nodeIds = new Set(active);
  const relevantEdges = edges.filter(edge => nodeIds.has(edge.source) && nodeIds.has(edge.target));
  const cellSize = 190;

  for (let step = 0; step < iterations; step++) {
    const buckets = new Map<string, string[]>();
    for (const id of active) {
      const point = positions.get(id)!;
      const key = Math.floor(point.x / cellSize) + ":" + Math.floor(point.y / cellSize);
      const bucket = buckets.get(key);
      if (bucket) bucket.push(id);
      else buckets.set(key, [id]);
    }
    const forces = new Map(movable.map(id => [id, { x: 0, y: 0 }]));
    for (const id of movable) {
      const point = positions.get(id)!;
      const cellX = Math.floor(point.x / cellSize);
      const cellY = Math.floor(point.y / cellSize);
      const force = forces.get(id)!;
      force.x -= point.x * .00025;
      force.y -= point.y * .00025;
      for (let dxCell = -1; dxCell <= 1; dxCell++) {
        for (let dyCell = -1; dyCell <= 1; dyCell++) {
          const others = buckets.get((cellX + dxCell) + ":" + (cellY + dyCell));
          if (!others) continue;
          for (const otherId of others) {
            if (otherId === id || (!fixed.has(otherId) && otherId <= id)) continue;
            const other = positions.get(otherId)!;
            let dx = point.x - other.x;
            let dy = point.y - other.y;
            let distanceSquared = dx * dx + dy * dy;
            if (distanceSquared < 1) {
              const angle = hashUnit(id + "|" + otherId) * Math.PI * 2;
              dx = Math.cos(angle);
              dy = Math.sin(angle);
              distanceSquared = 1;
            }
            const magnitude = 180 / (distanceSquared + 60);
            const fx = dx * magnitude;
            const fy = dy * magnitude;
            force.x += fx;
            force.y += fy;
            const otherForce = forces.get(otherId);
            if (otherForce) {
              otherForce.x -= fx;
              otherForce.y -= fy;
            }
          }
        }
      }
    }

    for (const edge of relevantEdges) {
      const source = positions.get(edge.source), target = positions.get(edge.target);
      const sourceForce = forces.get(edge.source), targetForce = forces.get(edge.target);
      if ((!sourceForce && !targetForce) || !source || !target) continue;
      const dx = target.x - source.x, dy = target.y - source.y;
      const distance = Math.hypot(dx, dy) || 1;
      const pull = (distance - preferredLength(edge)) * .13;
      const fx = dx / distance * pull, fy = dy / distance * pull;
      if (sourceForce) {
        sourceForce.x += fx;
        sourceForce.y += fy;
      }
      if (targetForce) {
        targetForce.x -= fx;
        targetForce.y -= fy;
      }
    }

    const cooling = 1 - step / iterations;
    const maxStep = 5.8 * cooling + .4;
    for (const id of movable) {
      const force = forces.get(id)!;
      const velocity = velocities.get(id)!;
      velocity.x = (velocity.x + force.x) * .58;
      velocity.y = (velocity.y + force.y) * .58;
      const speed = Math.hypot(velocity.x, velocity.y) || 1;
      const scale = Math.min(1, maxStep / speed);
      const point = positions.get(id)!;
      positions.set(id, { x: point.x + velocity.x * scale, y: point.y + velocity.y * scale });
    }
  }
  return positions;
}

/** Deterministic force-directed layout. Saved positions remain anchored as new
 * nodes are seeded beside their connected neighbours and relaxed into place. */
export function layoutKnowledgeGraph(
  data: Pick<KnowledgeGraphData, "nodes" | "edges">,
  savedPositions: ReadonlyMap<string, GraphPoint> = new Map()
): Map<string, GraphPoint> {
  const positions = new Map<string, GraphPoint>();
  const nodeIds = new Set(data.nodes.map(node => node.id));
  const fixed = new Set<string>();
  for (const [id, point] of savedPositions) {
    if (nodeIds.has(id) && validPoint(point)) {
      positions.set(id, { x: point.x, y: point.y });
      fixed.add(id);
    }
  }

  // Every node already has a valid persisted coordinate. Do not build the
  // adjacency map or rerun the force simulation just to reopen the same graph.
  if (positions.size === data.nodes.length) return positions;

  const linked = new Map<string, string[]>();
  for (const edge of data.edges) {
    if (!nodeIds.has(edge.source) || !nodeIds.has(edge.target)) continue;
    if (!linked.has(edge.source)) linked.set(edge.source, []);
    if (!linked.has(edge.target)) linked.set(edge.target, []);
    linked.get(edge.source)!.push(edge.target);
    linked.get(edge.target)!.push(edge.source);
  }

  let unseededIndex = 0;
  for (const node of data.nodes) {
    if (positions.has(node.id)) continue;
    const knownNeighbours = (linked.get(node.id) || [])
      .map(id => positions.get(id))
      .filter((point): point is GraphPoint => Boolean(point));
    if (knownNeighbours.length) {
      const anchor = knownNeighbours.reduce((sum, point) => ({
        x: sum.x + point.x / knownNeighbours.length,
        y: sum.y + point.y / knownNeighbours.length
      }), { x: 0, y: 0 });
      const angle = hashUnit(node.id) * Math.PI * 2 + unseededIndex * GOLDEN_ANGLE;
      const radius = 52 + Math.sqrt(unseededIndex + 1) * 28;
      positions.set(node.id, { x: anchor.x + Math.cos(angle) * radius, y: anchor.y + Math.sin(angle) * radius });
    } else {
      const angle = unseededIndex * GOLDEN_ANGLE + hashUnit(node.id) * .2;
      const radius = 56 + Math.sqrt(unseededIndex + 1) * 64;
      positions.set(node.id, { x: Math.cos(angle) * radius, y: Math.sin(angle) * radius });
    }
    unseededIndex++;
  }

  const iterations = data.nodes.length > 700 ? 26 : data.nodes.length > 300 ? 42 : 68;
  forceSettle(data.nodes, data.edges, positions, fixed, iterations);

  if (fixed.size === 0 && positions.size) {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const point of positions.values()) {
      minX = Math.min(minX, point.x); minY = Math.min(minY, point.y);
      maxX = Math.max(maxX, point.x); maxY = Math.max(maxY, point.y);
    }
    const centerX = (minX + maxX) / 2, centerY = (minY + maxY) / 2;
    for (const [id, point] of positions) positions.set(id, { x: point.x - centerX, y: point.y - centerY });
  }
  return positions;
}

/** Small local settle after the user releases a dragged node. */
export function relaxKnowledgeGraph(
  data: Pick<KnowledgeGraphData, "nodes" | "edges">,
  currentPositions: ReadonlyMap<string, GraphPoint>,
  pinnedIds: ReadonlySet<string>,
  iterations = 22
): Map<string, GraphPoint> {
  const positions = new Map<string, GraphPoint>();
  for (const node of data.nodes) {
    const point = currentPositions.get(node.id);
    if (validPoint(point)) positions.set(node.id, { x: point.x, y: point.y });
  }
  for (const node of data.nodes) {
    if (!positions.has(node.id)) positions.set(node.id, { x: 0, y: 0 });
  }
  return forceSettle(data.nodes, data.edges, positions, pinnedIds, iterations);
}


/** Canvas camera data is stored in screen coordinates plus the viewport size
 * that gave those coordinates meaning. Keep the world centre stable when the
 * Windows window changes size, and reduce zoom only when the new viewport would
 * otherwise crop the graph. */
export interface GraphViewportCamera {
  x: number;
  y: number;
  k: number;
  viewportWidth?: number;
  viewportHeight?: number;
}

export interface GraphViewportBounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export function calculateGraphViewportFit(
  viewportWidth: number,
  viewportHeight: number,
  bounds: GraphViewportBounds,
  padding = 56
): number {
  const availableWidth = Math.max(1, viewportWidth - padding * 2);
  const availableHeight = Math.max(1, viewportHeight - padding * 2);
  const graphWidth = Math.max(120, bounds.maxX - bounds.minX);
  const graphHeight = Math.max(120, bounds.maxY - bounds.minY);
  const proposed = Math.min(availableWidth / graphWidth, availableHeight / graphHeight);
  return Math.max(.12, Math.min(2.6, Number.isFinite(proposed) ? proposed : .12));
}

export function rebaseGraphCamera(
  camera: GraphViewportCamera,
  previousWidth: number,
  previousHeight: number,
  nextWidth: number,
  nextHeight: number,
  bounds: GraphViewportBounds,
  padding = 56
): GraphViewportCamera {
  if (![previousWidth, previousHeight, nextWidth, nextHeight].every(value => Number.isFinite(value) && value > 0)) {
    return { ...camera };
  }
  const currentScale = Number.isFinite(camera.k) && camera.k > 0
    ? Math.max(.12, Math.min(5, camera.k))
    : 1;
  const worldCenterX = (previousWidth / 2 - camera.x) / currentScale;
  const worldCenterY = (previousHeight / 2 - camera.y) / currentScale;
  const nextScale = Math.min(currentScale, calculateGraphViewportFit(nextWidth, nextHeight, bounds, padding));
  return {
    ...camera,
    x: nextWidth / 2 - worldCenterX * nextScale,
    y: nextHeight / 2 - worldCenterY * nextScale,
    k: nextScale,
    viewportWidth: nextWidth,
    viewportHeight: nextHeight
  };
}


/** Hysteresis prevents node labels flickering at the close-zoom boundary. */
const GRAPH_NODE_LABEL_SHOW_ZOOM = 1.32;
const GRAPH_NODE_LABEL_HIDE_ZOOM = 1.16;

export function shouldShowGraphNodeLabels(relativeZoom: number, currentlyVisible: boolean): boolean {
  if (!Number.isFinite(relativeZoom)) return currentlyVisible;
  return currentlyVisible
    ? relativeZoom > GRAPH_NODE_LABEL_HIDE_ZOOM
    : relativeZoom >= GRAPH_NODE_LABEL_SHOW_ZOOM;
}

/** Fade non-folder labels in only after entering the close-zoom range. */
export function graphNodeLabelOpacity(relativeZoom: number, labelsVisible: boolean): number {
  if (!labelsVisible || !Number.isFinite(relativeZoom)) return 0;
  return Math.max(0, Math.min(1, (relativeZoom - GRAPH_NODE_LABEL_HIDE_ZOOM) / .46));
}

/**
 * Return the bounded subgraph that should travel with a dragged node.
 * Ordinary nodes carry their direct neighbours. Folder nodes carry all
 * containment descendants (including a PDF's pins/snippets), plus one direct
 * hop around that local group. The final hop is deliberately not recursive:
 * shared tags/references must not pull the entire graph into one drag.
 */
export function collectGraphDragGroupIds(
  startId: string,
  nodes: readonly KnowledgeNode[],
  edges: readonly KnowledgeEdge[]
): Set<string> {
  const nodeById = new Map(nodes.map(node => [node.id, node]));
  const start = nodeById.get(startId);
  const result = new Set<string>();
  if (!start) return result;
  result.add(startId);

  if (start.type === "bookFolder" || start.type === "noteFolder") {
    const pending = [startId];
    const expanded = new Set<string>();
    while (pending.length) {
      const current = pending.pop()!;
      if (expanded.has(current)) continue;
      expanded.add(current);
      for (const edge of edges) {
        if (edge.type !== "contains" || edge.source !== current || !nodeById.has(edge.target)) continue;
        if (!result.has(edge.target)) result.add(edge.target);
        if (!expanded.has(edge.target)) pending.push(edge.target);
      }
    }

    // Snapshot the descendants before adding the one-hop boundary nodes.
    const descendants = new Set(result);
    for (const edge of edges) {
      if (descendants.has(edge.source) && nodeById.has(edge.target)) result.add(edge.target);
      if (descendants.has(edge.target) && nodeById.has(edge.source)) result.add(edge.source);
    }
  } else {
    for (const edge of edges) {
      if (edge.source === startId && nodeById.has(edge.target)) result.add(edge.target);
      if (edge.target === startId && nodeById.has(edge.source)) result.add(edge.source);
    }
  }
  return result;
}

/** Translate a drag group's saved positions by the root node's world-space delta. */
export function translateGraphDragGroup(
  currentPositions: Map<string, GraphPoint>,
  dragStartPositions: ReadonlyMap<string, GraphPoint>,
  delta: GraphPoint
): Map<string, GraphPoint> {
  if (!Number.isFinite(delta.x) || !Number.isFinite(delta.y)) return currentPositions;
  for (const [id, start] of dragStartPositions) {
    if (!validPoint(start)) continue;
    currentPositions.set(id, { x: start.x + delta.x, y: start.y + delta.y });
  }
  return currentPositions;
}
