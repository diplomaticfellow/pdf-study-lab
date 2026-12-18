# Study Lab

A local-first, web-based knowledge workspace for students of knowledge: linked notes, source reading, PDF annotation and a connected knowledge graph.

## Current foundation

- **Library:** imported structured text and PDFs in one source list, with title search and language/source filters. Book records can carry science, sub-science, study stage, edition, publisher, year, volume, source type and source URL metadata.
- **Study desk:** split source/notebook view; import pasted text, `.txt`, `.md`, `.html`, `.epub`, or structured `.json`; stable passage IDs; select a quotation and anchor it to a note. JSON imports preserve bibliographic metadata.
- **Rich notes:** Tiptap formatting (headings, bold, italic, underline, highlight, lists, blockquotes), autosaved locally, with Obsidian-style `[[Note title]]` links; delete notes, save manual revision snapshots, restore versions, and print/export individual notes with source references to PDF.
- **Passage references:** stable numbered note references, selected-quotation anchors, whole-passage links, backlinks, and note-to-note `[[wiki links]]`.
- **Graph:** visual graph of note and book/source nodes, connected by wiki links and shared source passages, with title/content/tag filtering, draggable note/source nodes, pan, zoom and saved layouts.
- **Search:** searches note titles/content/tags, book metadata, imported text and PDF annotation text, with case-insensitive Arabic diacritic, alif, ya, tatweel, Persian character and Arabic-digit normalization.
- **PDF reader:** retains PDF.js annotations and annotated-PDF export; individual PDF marks can be linked bidirectionally to notes and appear in note PDF exports.
- **Persistence:** IndexedDB workspace storage with localStorage migration/fallback; PDF annotations remain browser-local.
- **Backup:** export and restore the workspace as JSON, including PDF annotations, note-to-PDF links and graph layout.
- **OCR:** browser-side Tesseract OCR for batches of printed Arabic and English page images and selected page ranges in scanned PDFs, with a manual correction step before import.

## Run

```bash
npm install
npm run dev
```

## Current limitations and next steps

This is the first functional architecture slice, not the finished Obsidian replacement. Text import is currently pasted plain text split into passages; note linking uses title-based wiki links; the graph layout and search index are basic; OCR and Shamela/Turath source adapters are not yet implemented. The next engineering steps are robust text formats and import adapters, stable text-range anchors, graph filtering/layout, full Arabic-aware indexing, OCR ingestion/correction, and optional synchronization.

No external credentials are required for local-first features. Source integrations must respect each provider's access and redistribution terms.

## Structured book import

The importer accepts TXT, Markdown, HTML, EPUB, or JSON using the [book import schema](docs/book-import.schema.json). See the [Arabic book example](docs/book-import.example.json). Include passages as strings or objects with a `text` field; optional metadata includes science, sub-science, stage, language, edition and source provenance. Native Shamela/Turath database formats are not yet imported directly; convert authorized exports into this documented JSON shape first.

See [Shamela and Turath import notes](docs/shamela-turath-import.md) for the supported JSON structures and provenance guidance.
