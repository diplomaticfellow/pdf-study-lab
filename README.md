# Study Lab

A local-first, web-based knowledge workspace for students of knowledge: linked notes, source reading, PDF annotation and a connected knowledge graph.

## Current foundation

- **Library:** imported structured text and PDFs in one source list.
- **Study desk:** split source/notebook view; import pasted Arabic or English text; passage-level IDs.
- **Notes:** independent notes, autosaved locally, with linked passage references and Obsidian-style `[[Note title]]` links.
- **Graph:** visualizes note-to-note links.
- **Search:** searches note titles/content and imported text, with basic Arabic normalization.
- **PDF reader:** retains the existing PDF.js annotation tools and annotated PDF export.
- **Backup:** export the local workspace as JSON.

## Run

```bash
npm install
npm run dev
```

## Roadmap and current limitations

This is the first architecture slice, not the finished Obsidian replacement. Workspace data currently lives in browser localStorage; imported text is paragraph-based; note editing is a textarea rather than a full rich-text editor; graph layout is a simple deterministic placement; global search is in-browser.

Next: IndexedDB persistence, rich-text editing, robust graph layout/filtering, passage-range anchors, permitted Shamela/Turath import adapters, OCR ingestion/correction, and optional synchronization.

No external credentials are required for the local-first features. Source integrations must respect each provider's access and redistribution terms.
