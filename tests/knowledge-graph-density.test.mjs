import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { graphNodeLabelOpacity, shouldShowGraphNodeLabels } from "../src/utils/graphLayout.ts";

const read = path => readFile(new URL("../" + path, import.meta.url), "utf8");

test("non-folder labels stay hidden at fit/normal zoom and reveal only at close zoom", async () => {
  assert.equal(shouldShowGraphNodeLabels(.75, false), false);
  assert.equal(shouldShowGraphNodeLabels(1, false), false);
  assert.equal(shouldShowGraphNodeLabels(1.31, false), false);
  assert.equal(shouldShowGraphNodeLabels(1.32, false), true);
  assert.ok(graphNodeLabelOpacity(1.32, true) > 0);
  assert.equal(graphNodeLabelOpacity(1.8, true), 1);
  const graph = await read("src/components/KnowledgeGraph.tsx");
  assert.ok(graph.includes("const nodeLabelAlpha = isKnowledgeFolderNode(node) ? 1 : nonFolderLabelAlpha"));
});

test("node label hysteresis keeps labels visible while zooming out, then hides them below the lower threshold", () => {
  assert.equal(shouldShowGraphNodeLabels(1.2, true), true);
  assert.equal(shouldShowGraphNodeLabels(1.16, true), false);
  assert.equal(shouldShowGraphNodeLabels(1.2, false), false);
});

test("book and notes folders are separate graph groups with distinct default colours", async () => {
  const graph = await read("src/components/KnowledgeGraph.tsx");
  const knowledge = await read("src/utils/knowledge.ts");
  assert.ok(knowledge.includes('type: scope === "pdf" ? "bookFolder" : "noteFolder"'));
  assert.ok(graph.includes('bookFolder: "#48E5F5"'));
  assert.ok(graph.includes('noteFolder: "#FF9F43"'));
  assert.ok(graph.includes('const NODE_ORDER: KnowledgeNodeType[] = ["bookFolder", "noteFolder"'));
  const palette = [...graph.matchAll(/(?:bookFolder|noteFolder|pdf|pin|text|note|tag): "(#[0-9A-Fa-f]{6})"/g)].map(match => match[1]);
  assert.equal(new Set(palette).size, 7, "each graph group must start with a distinct colour");
});
