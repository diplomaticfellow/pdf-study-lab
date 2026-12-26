import { performance } from "node:perf_hooks";
import { buildKnowledgeGraph, buildKnowledgeIndex } from "../src/utils/knowledge.ts";
import { layoutKnowledgeGraph } from "../src/utils/graphLayout.ts";
import { searchLibrary } from "../src/utils/globalSearch.ts";
import { sortLibraryPDFs, sortLibraryNotes } from "../src/utils/libraryOrdering.ts";
import { sanitizeFolderCollection } from "../src/utils/folders.ts";
import { findNoteBacklinks, findPDFBacklinks } from "../src/utils/knowledge.ts";
import { READER_TOOL_IDS } from "../src/utils/readerShortcuts.ts";

const mib = value => Math.round(value / (1024 * 1024) * 100) / 100;
const now = () => performance.now();
function timed(fn) {
  const started = now();
  const value = fn();
  return { value, ms: Math.round((now() - started) * 100) / 100 };
}
function makeFolders(count, depth, scope, assignments) {
  const folders = Array.from({ length: count }, (_, index) => ({
    id: scope + "-folder-" + index,
    name: scope + " collection " + index,
    parentId: index === 0 || index >= depth ? null : scope + "-folder-" + (index - 1)
  }));
  const links = {};
  for (const [itemId, index] of assignments) {
    if (folders.length) links[itemId] = folders[index % folders.length].id;
  }
  return sanitizeFolderCollection({ folders, assignments: links });
}
function makeFixture({ pdfCount, noteCount, folderCount, folderDepth }) {
  const files = Array.from({ length: pdfCount }, (_, index) => ({
    id: "book-" + index,
    name: "Study book " + String(index + 1).padStart(5, "0") + ".pdf",
    pageCount: index % 17 === 0 ? 1400 : index % 5 === 0 ? 500 : 100
  }));
  const pinsByFile = {};
  const marksByFile = {};
  for (let index = 0; index < files.length; index++) {
    const fileId = files[index].id;
    pinsByFile[fileId] = [{
      id: "pin-" + index, type: "pin", page: Math.min(files[index].pageCount, 2 + index % 30),
      x: .32, y: .41, color: "#e2b45b", number: 1,
      noteTitle: "Definition " + index,
      noteContent: "<p>#topic-" + (index % 31) + " reference definition " + index + "</p>",
      createdAt: index, updatedAt: index + 1
    }];
    marksByFile[fileId] = [
      {
        id: "text-" + index, page: 1, type: "text", color: "#e2b45b",
        text: "Text annotation " + index,
        textHtml: "<p>#topic-" + (index % 31) + " extracted study excerpt " + index + "</p>",
        createdAt: index, updatedAt: index + 2
      },
      {
        id: "symbol-" + index, page: 2, type: "symbol", symbol: "tick", color: "#e2b45b",
        createdAt: index, updatedAt: index + 3
      },
      {
        id: "highlight-" + index, page: 3, type: "highlight", color: "#e2b45b",
        createdAt: index, updatedAt: index + 4
      }
    ];
  }
  const notes = Array.from({ length: noteCount }, (_, index) => ({
    id: "note-" + index,
    title: "Research note " + String(index + 1).padStart(5, "0"),
    content: "<p>#topic-" + (index % 31) + " #chapter-" + (index % 19) +
      " linked note body " + index +
      " <span data-note-ref=\"note-" + ((index + 1) % noteCount) + "\">related note</span>" +
      " <span data-pdf-ref=\"book-" + (index % pdfCount) + "\" data-pdf-page=\"1\">book reference</span></p>",
    createdAt: index,
    updatedAt: index + 1
  }));
  const pdfFolders = makeFolders(folderCount, folderDepth, "pdf", files.map((file, index) => [file.id, index]));
  const noteFolders = makeFolders(Math.max(1, Math.floor(folderCount / 2)), folderDepth, "note", notes.map((note, index) => [note.id, index]));
  return { files, pinsByFile, marksByFile, notes, pdfFolders, noteFolders };
}
function runTier(tier) {
  if (global.gc) global.gc();
  const memoryBefore = process.memoryUsage();
  const fixture = makeFixture(tier);
  const memoryAfterFixture = process.memoryUsage();

  const index = timed(() => buildKnowledgeIndex(
    fixture.files, fixture.pinsByFile, fixture.marksByFile, fixture.notes
  ));
  const graph = timed(() => buildKnowledgeGraph(
    fixture.files, fixture.pinsByFile, fixture.marksByFile, index.value,
    fixture.pdfFolders, fixture.noteFolders
  ));
  const layout = timed(() => layoutKnowledgeGraph(graph.value));
  const persistedPositions = new Map(graph.value.nodes.map((node, index) => [
    node.id, { x: (index % 240) * 72, y: Math.floor(index / 240) * 72 }
  ]));
  const reopenedLayout = timed(() => layoutKnowledgeGraph(graph.value, persistedPositions));
  const search = timed(() => searchLibrary(
    "topic", fixture.files, index.value.sources, index.value.tags,
    [...fixture.pdfFolders.folders.map(folder => ({ ...folder, scope: "pdf" })),
      ...fixture.noteFolders.folders.map(folder => ({ ...folder, scope: "note" }))],
    40
  ));
  const backlinks = timed(() => ({
    notes: findNoteBacklinks(index.value, "note-0").length,
    pdfs: findPDFBacklinks(index.value, "book-0").length
  }));
  const sorting = timed(() => ({
    pdfs: sortLibraryPDFs(fixture.files, [], "name").length,
    notes: sortLibraryNotes(fixture.notes, "updated").length
  }));
  const serializedBytes = Buffer.byteLength(JSON.stringify({
    files: fixture.files, pins: fixture.pinsByFile, marks: fixture.marksByFile,
    notes: fixture.notes, pdfFolders: fixture.pdfFolders, noteFolders: fixture.noteFolders
  }));
  const memoryAfter = process.memoryUsage();
  const stages = [
    ["knowledge-index", index.ms],
    ["graph-build", graph.ms],
    ["graph-layout", layout.ms],
    ["persisted-graph-reopen", reopenedLayout.ms],
    ["global-search", search.ms],
    ["backlink-lookup", backlinks.ms],
    ["library-sort", sorting.ms]
  ].sort((left, right) => right[1] - left[1]);

  return {
    tier: tier.name,
    pdfs: fixture.files.length,
    pdfPageCountMix: "100 / 500 / 1400 pages (metadata only)",
    notes: fixture.notes.length,
    folders: fixture.pdfFolders.folders.length + fixture.noteFolders.folders.length,
    requestedFolderDepth: tier.folderDepth,
    pins: Object.values(fixture.pinsByFile).reduce((sum, list) => sum + list.length, 0),
    marks: Object.values(fixture.marksByFile).reduce((sum, list) => sum + list.length, 0),
    tags: index.value.tags.length,
    indexedSources: index.value.sources.length,
    graphNodes: graph.value.nodes.length,
    graphEdges: graph.value.edges.length,
    timingsMs: {
      index: index.ms, graphBuild: graph.ms, graphLayout: layout.ms, persistedGraphReopen: reopenedLayout.ms,
      globalSearch: search.ms, backlinks: backlinks.ms, sorting: sorting.ms
    },
    firstCpuBottleneck: stages[0][0] + " (" + stages[0][1] + " ms)",
    searchResultCount: search.value.length,
    noteBacklinkCountForFirstNote: backlinks.value.notes,
    pdfBacklinkCountForFirstBook: backlinks.value.pdfs,
    configurableReaderShortcutActions: READER_TOOL_IDS.length,
    inMemoryFixtureJsonMiB: mib(serializedBytes),
    heapDeltaMiB: mib(memoryAfter.heapUsed - memoryBefore.heapUsed),
    rssDeltaMiB: mib(memoryAfter.rss - memoryBefore.rss),
    processRssMiB: mib(memoryAfterFixture.rss),
    rssDeltaPercentOf8GiBBudget: Math.round((memoryAfter.rss - memoryBefore.rss) / (8 * 1024 ** 3) * 10000) / 100,
    browserDomNodes: null,
    windowsWebViewWorkingSet: null,
    notesTypingLatency: null,
    pdfRenderLatency: null,
    driveSyncTimeAndPayload: null
  };
}

const tiers = [
  { name: "starter", pdfCount: 25, noteCount: 100, folderCount: 8, folderDepth: 4 },
  { name: "regular", pdfCount: 100, noteCount: 500, folderCount: 20, folderDepth: 8 },
  { name: "large", pdfCount: 300, noteCount: 2000, folderCount: 48, folderDepth: 16 },
  { name: "v1-target", pdfCount: 500, noteCount: 5000, folderCount: 80, folderDepth: 24 },
  { name: "beyond-v1", pdfCount: 1000, noteCount: 10000, folderCount: 128, folderDepth: 32 }
];

console.log("SHIHAB_LIBRARY_SCALE_BENCHMARK v1");
console.log("Fixture is generated in memory only; no real library files, IndexedDB, or Google Drive data are read or written.");
console.log("Indexing, backlink lookup, graph layout, global search and sorting are measured in Node CI; browser rendering, active multi-panel UI, typing, PDF rasterization, actual Windows RAM and Drive transfers require Windows/WebView2 acceptance tests.");
for (const tier of tiers) console.log(JSON.stringify(runTier(tier)));
