# Study Lab

A local-first, web-based knowledge workspace for students of knowledge: linked notes, source reading, PDF annotation and a connected knowledge graph.

## Current foundation

- **Library:** imported structured text and PDFs in one source list.
- **Study desk:** split source/notebook view; import pasted Arabic or English text; stable passage IDs.
- **Rich notes:** Tiptap formatting (headings, bold, italic, underline, highlight, lists, blockquotes), autosaved locally, with Obsidian-style `[[Note title]]` links.
- **Passage references:** link notes to passages and open the linked note from a numbered marker in the source.
- **Graph:** initial visual graph of note-to-note links.
- **Search:** searches note titles/content and imported text, with basic Arabic normalization.
- **PDF reader:** retains PDF.js annotations and annotated PDF export.
- **Persistence:** IndexedDB workspace storage with localStorage migration/fallback; PDF annotations remain browser-local.
- **Backup:** export the workspace as JSON.

## Run

```bash
npm install
npm run dev
```

## Current limitations and next steps

This is the first functional architecture slice, not the finished Obsidian replacement. Text import is currently pasted plain text split into passages; note linking uses title-based wiki links; the graph layout and search index are basic; OCR and Shamela/Turath source adapters are not yet implemented. The next engineering steps are robust text formats and import adapters, stable text-range anchors, graph filtering/layout, full Arabic-aware indexing, OCR ingestion/correction, and optional synchronization.

No external credentials are required for local-first features. Source integrations must respect each provider's access and redistribution terms.
