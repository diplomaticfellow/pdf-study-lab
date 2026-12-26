import assert from "node:assert/strict";
import test from "node:test";
import {
  collectGraphDragGroupIds,
  translateGraphDragGroup
} from "../src/utils/graphLayout.ts";

const nodes = [
  { id: "folder:main", type: "bookFolder", label: "Main folder" },
  { id: "folder:child", type: "bookFolder", label: "Child folder" },
  { id: "pdf:one", type: "pdf", label: "Book one" },
  { id: "pin:one", type: "pin", label: "Pin one" },
  { id: "tag:shared", type: "tag", label: "#shared" },
  { id: "note:external", type: "note", label: "External note" },
  { id: "pdf:other", type: "pdf", label: "Other book" },
  { id: "tag:loose", type: "tag", label: "#loose" }
];
const edges = [
  { id: "contains-child", source: "folder:main", target: "folder:child", type: "contains" },
  { id: "contains-pdf", source: "folder:child", target: "pdf:one", type: "contains" },
  { id: "contains-pin", source: "pdf:one", target: "pin:one", type: "contains" },
  { id: "pin-tag", source: "pin:one", target: "tag:shared", type: "tag" },
  { id: "external-tag", source: "note:external", target: "tag:shared", type: "tag" },
  { id: "other-tag", source: "pdf:other", target: "tag:loose", type: "tag" }
];

test("dragging a folder carries containment descendants and one connected boundary hop only", () => {
  const group = collectGraphDragGroupIds("folder:main", nodes, edges);
  for (const id of ["folder:main", "folder:child", "pdf:one", "pin:one", "tag:shared"]) {
    assert.ok(group.has(id), "expected " + id + " to move with the folder");
  }
  assert.equal(group.has("note:external"), false, "shared-tag neighbours must not pull in an unrelated note");
  assert.equal(group.has("pdf:other"), false);
  assert.equal(group.has("tag:loose"), false);
});

test("dragging an ordinary hub carries its direct connected neighbours but not a transitive component", () => {
  const group = collectGraphDragGroupIds("tag:shared", nodes, edges);
  assert.deepEqual([...group].sort(), ["note:external", "pin:one", "tag:shared"]);
});

test("translating a drag group preserves its internal geometry and leaves unrelated nodes alone", () => {
  const current = new Map([
    ["folder:main", { x: 0, y: 0 }],
    ["pdf:one", { x: 10, y: 5 }],
    ["pin:one", { x: 15, y: 8 }],
    ["outside", { x: 200, y: 100 }]
  ]);
  const starts = new Map([
    ["folder:main", { x: 0, y: 0 }],
    ["pdf:one", { x: 10, y: 5 }],
    ["pin:one", { x: 15, y: 8 }]
  ]);
  translateGraphDragGroup(current, starts, { x: 24, y: -12 });
  assert.deepEqual(current.get("folder:main"), { x: 24, y: -12 });
  assert.deepEqual(current.get("pdf:one"), { x: 34, y: -7 });
  assert.deepEqual(current.get("pin:one"), { x: 39, y: -4 });
  assert.deepEqual(current.get("outside"), { x: 200, y: 100 });
});
