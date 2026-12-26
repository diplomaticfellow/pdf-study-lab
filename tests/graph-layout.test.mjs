import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { calculateGraphViewportFit, layoutKnowledgeGraph, rebaseGraphCamera, relaxKnowledgeGraph } from "../src/utils/graphLayout.ts";

const styles = readFileSync(new URL("../src/styles-polish.css", import.meta.url), "utf8");

const nodes = [
  { id: "pdf:a", type: "pdf", label: "Usul al-Thalatha.pdf" },
  { id: "pin:a1", type: "pin", label: "Pin 1" },
  { id: "pin:a2", type: "pin", label: "Pin 2" },
  { id: "tag:tawheed", type: "tag", label: "#Tawheed" },
  { id: "note:one", type: "note", label: "Meaning of worship" },
  { id: "pdf:b", type: "pdf", label: "Kashf al-Shubuhat.pdf" }
];
const edges = [
  { id: "a1", source: "pdf:a", target: "pin:a1", type: "contains" },
  { id: "a2", source: "pdf:a", target: "pin:a2", type: "contains" },
  { id: "a3", source: "pin:a1", target: "tag:tawheed", type: "tag" },
  { id: "a4", source: "note:one", target: "pin:a2", type: "reference" },
  { id: "a5", source: "pdf:b", target: "tag:tawheed", type: "contains" }
];
const data = { nodes, edges };

test("force-directed graph layout is deterministic for the same graph", () => {
  const first = layoutKnowledgeGraph(data);
  const second = layoutKnowledgeGraph(data);
  assert.deepEqual(Array.from(first.entries()), Array.from(second.entries()));
});

test("layout creates finite positions and draws connected ideas together", () => {
  const positions = layoutKnowledgeGraph(data);
  assert.equal(positions.size, nodes.length);
  for (const point of positions.values()) {
    assert.ok(Number.isFinite(point.x));
    assert.ok(Number.isFinite(point.y));
  }
  const pdf = positions.get("pdf:a"), pin = positions.get("pin:a1"), otherPdf = positions.get("pdf:b");
  assert.ok(pdf && pin && otherPdf);
  assert.ok(Math.hypot(pdf.x - pin.x, pdf.y - pin.y) < Math.hypot(pdf.x - otherPdf.x, pdf.y - otherPdf.y));
});

test("saved node positions are kept while new connected nodes are added", () => {
  const saved = new Map([["pdf:a", { x: 900, y: -320 }]]);
  const positions = layoutKnowledgeGraph(data, saved);
  assert.deepEqual(positions.get("pdf:a"), { x: 900, y: -320 });
  assert.ok(positions.get("pin:a1"));
  assert.ok(Math.hypot(positions.get("pin:a1").x - 900, positions.get("pin:a1").y + 320) < 400);
});

test("local settle keeps the dragged node pinned and retains all graph nodes", () => {
  const initial = layoutKnowledgeGraph(data);
  const dragged = new Map(initial);
  dragged.set("pin:a1", { x: 420, y: -210 });
  const relaxed = relaxKnowledgeGraph(data, dragged, new Set(["pin:a1"]), 18);
  assert.deepEqual(relaxed.get("pin:a1"), { x: 420, y: -210 });
  assert.equal(relaxed.size, nodes.length);
  for (const point of relaxed.values()) {
    assert.ok(Number.isFinite(point.x));
    assert.ok(Number.isFinite(point.y));
  }
});

test("graph camera rebases to a smaller snap viewport without clipping the graph bounds", () => {
  const bounds = { minX: -200, minY: -100, maxX: 200, maxY: 100 };
  const camera = { x: 100, y: 50, k: 1, viewportWidth: 800, viewportHeight: 600 };
  const next = rebaseGraphCamera(camera, 800, 600, 400, 240, bounds);
  assert.equal(next.k, calculateGraphViewportFit(400, 240, bounds));
  assert.ok(next.k < camera.k);
  const oldCenter = { x: (400 - camera.x) / camera.k, y: (300 - camera.y) / camera.k };
  const newCenter = { x: (200 - next.x) / next.k, y: (120 - next.y) / next.k };
  assert.ok(Math.abs(oldCenter.x - newCenter.x) < 1e-9);
  assert.ok(Math.abs(oldCenter.y - newCenter.y) < 1e-9);
  assert.equal(next.viewportWidth, 400);
  assert.equal(next.viewportHeight, 240);
});

test("graph camera does not change user zoom when the viewport grows", () => {
  const bounds = { minX: -100, minY: -80, maxX: 100, maxY: 80 };
  const camera = { x: 30, y: -15, k: .5 };
  const next = rebaseGraphCamera(camera, 400, 240, 1200, 900, bounds);
  assert.equal(next.k, .5);
  assert.equal(next.viewportWidth, 1200);
  assert.equal(next.viewportHeight, 900);
});

test("graph page and canvas retain bottom breathing room and remain scrollable at snapped sizes", () => {
  const page = styles.match(/\.knowledge-page\.knowledge-page-graph\s*\{([^}]*)\}/s);
  assert.ok(page);
  assert.match(page[1], /overflow-y:\s*auto/);
  assert.match(page[1], /padding-bottom:\s*max\(88px/);
  const canvas = styles.match(/\.knowledge-page-graph\s+\.knowledge-graph-canvas\s*\{([^}]*)\}/s);
  assert.ok(canvas);
  assert.match(canvas[1], /height:\s*clamp\(/);
  assert.match(canvas[1], /flex:\s*0\s+0\s+auto/);
});


test("reopening a fully positioned graph preserves every saved coordinate", () => {
  const data = {
    nodes: [
      { id: "a", type: "note", label: "A" },
      { id: "b", type: "note", label: "B" },
      { id: "c", type: "tag", label: "#c" }
    ],
    edges: [
      { id: "ab", source: "a", target: "b", type: "reference" },
      { id: "bc", source: "b", target: "c", type: "tag" }
    ]
  };
  const saved = new Map([
    ["a", { x: 12, y: 34 }],
    ["b", { x: 56, y: 78 }],
    ["c", { x: 90, y: 12 }]
  ]);
  const reopened = layoutKnowledgeGraph(data, saved);
  assert.deepEqual([...reopened.entries()], [...saved.entries()]);
});

test("adding a new node preserves saved anchors and gives the new node a finite position", () => {
  const data = {
    nodes: [
      { id: "a", type: "note", label: "A" },
      { id: "b", type: "note", label: "B" },
      { id: "c", type: "tag", label: "#c" }
    ],
    edges: [
      { id: "ab", source: "a", target: "b", type: "reference" },
      { id: "bc", source: "b", target: "c", type: "tag" }
    ]
  };
  const saved = new Map([
    ["a", { x: 12, y: 34 }],
    ["b", { x: 56, y: 78 }]
  ]);
  const result = layoutKnowledgeGraph(data, saved);
  assert.deepEqual(result.get("a"), { x: 12, y: 34 });
  assert.deepEqual(result.get("b"), { x: 56, y: 78 });
  assert.ok(Number.isFinite(result.get("c")?.x));
  assert.ok(Number.isFinite(result.get("c")?.y));
});
