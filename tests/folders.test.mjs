import test from "node:test";
import assert from "node:assert/strict";
import {
  flattenFolderOptions,
  getFolderPath,
  mergeFolderCollections,
  sanitizeFolderCollection
} from "../src/utils/folders.ts";

test("folder collections preserve nested paths and one-folder assignments", () => {
  const state = sanitizeFolderCollection({
    folders: [
      { id: "root", name: "Aqidah", parentId: null },
      { id: "child", name: "Matn", parentId: "root" }
    ],
    assignments: { "book-1": "child", "book-2": "root", "book-3": "missing" }
  });
  assert.deepEqual(getFolderPath(state.folders, "child").map(folder => folder.name), ["Aqidah", "Matn"]);
  assert.deepEqual(flattenFolderOptions(state.folders).map(item => item.path.join(" / ")), ["Aqidah", "Aqidah / Matn"]);
  assert.deepEqual(state.assignments, { "book-1": "child", "book-2": "root" });
});

test("folder sanitizer drops invalid IDs, missing parents, and cycles", () => {
  const state = sanitizeFolderCollection({
    folders: [
      { id: "one", name: "One", parentId: "two" },
      { id: "two", name: "Two", parentId: "one" },
      { id: "../bad", name: "Bad", parentId: null },
      { id: "orphan", name: "Orphan", parentId: "missing" }
    ],
    assignments: { "book": "one", "other": "missing" }
  });
  assert.equal(state.folders.length, 3);
  const byId = new Map(state.folders.map(folder => [folder.id, folder]));
  assert.equal(byId.get("one")?.parentId, null);
  assert.equal(byId.get("two")?.parentId, "one");
  assert.equal(byId.get("orphan")?.parentId, null);
  assert.deepEqual(getFolderPath(state.folders, "two").map(folder => folder.id), ["one", "two"]);
  assert.deepEqual(state.assignments, { book: "one" });
});

test("merging folder collections keeps both trees and later assignment values", () => {
  const result = mergeFolderCollections(
    sanitizeFolderCollection({ folders: [{ id: "a", name: "A", parentId: null }], assignments: { x: "a" } }),
    sanitizeFolderCollection({ folders: [{ id: "b", name: "B", parentId: null }], assignments: { y: "b" } })
  );
  assert.equal(result.folders.length, 2);
  assert.deepEqual(result.assignments, { x: "a", y: "b" });
});
