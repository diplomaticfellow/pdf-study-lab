# Study Lab

A local-first study workspace for reading your own Islamic books, annotating PDFs, writing linked notes, and building a personal knowledge graph.

## Core workflow

1. Upload PDFs from the Library dashboard. Every uploaded PDF is rasterized page-by-page into an image-only viewing PDF so the appearance does not depend on the source PDF's embedded Arabic font encoding. The original upload is also preserved.
2. Organise the library with science, sub-science, study stage, language, and source metadata when importing structured text. PDFs retain their folder paths when they are bundled under `public/pdfs`.
3. Open a PDF in the Study desk. Build its source key and index, then annotate the pages directly as you study.
4. Use tick, square, arrow, stars, underlines, brackets, and transparent text objects to turn the PDF into your layered summary.
5. Revise through the complete-mark, symbols-only, tick-only, and folded-tick-page passes.
6. Write simple notes alongside a document. Link notes to other notes or exact PDF pages with `[[wiki links]]`; backlinks show the reverse connections.
7. Search Arabic and English notes, metadata, imported passages, and user-written PDF annotation text. Scanned page images themselves are not text-searchable.
8. Export a complete ZIP backup containing workspace data, per-book annotations, source keys, page indices, bookmarks, and locally uploaded PDFs. Restore that ZIP in another browser to move the library.

## Included

- **Library:** one collection for repository PDFs, locally uploaded PDFs, and manually imported text books.
- **On-book study method:** per-book teacher/source key with colour attribution, topic-to-page index, foldable bookmarks, reference-numbered margin notes, and four layered revision passes (complete marks, symbols, ticks, all bookmarked pages).
- **Revision marks:** tick (highest priority), square, arrow, one-to-three stars, underline, brackets, and highlights; ticks automatically bookmark their pages.
- **Free-form PDF text objects:** transparent by default, no permanent outline, draggable and resizable from eight handles, with font family/size, bold, italic, underline, colour, alignment, and optional background controls.
- **PDF reader:** PDF.js reader, page navigation, on-page annotation overlays, note links, and annotated PDF export.
- **PDF normalization:** uploaded PDFs are rendered through PDF.js and rebuilt as image-only PDFs at approximately 200 DPI. The original upload is retained separately so the source is not lost. Rasterization uses browser CPU/canvas; no GPU or OCR is involved. Text selection, embedded text search, links, forms and vector content are not retained in the normalized viewing copy.
- **Local PDF uploads:** original and normalized PDF Blobs are stored in IndexedDB, not temporary object URLs. Uploaded PDFs are restored automatically when the app opens again.
- **Study desk:** split source reader and personal notebook.
- **Rich notes:** headings, formatting, lists, blockquotes, highlighting, autosave, and links/backlinks.
- **Knowledge links:** passage anchors, note-to-note `[[wiki links]]`, backlinks, parent/child notes, and note/source graph edges.
- **Search:** Arabic-aware normalization for diacritics, alif variants, ya, tatweel, Persian characters, and Arabic-Indic digits.
- **Manual text import:** TXT, Markdown, HTML, EPUB, and structured JSON. No provider account or API credentials are needed.
- **Local-first persistence:** IndexedDB for workspace data and PDF binaries, with migration/fallback for older text workspaces.
- **Portable backup:** ZIP export/restore includes notes, books, annotations, graph layout, and uploaded PDF files.

## Study method

The PDF reader implements an on-book, layered revision workflow inspired by the SOK Academy orientation lecture. The book is the primary summary: source keys keep multiple explanations attributed, index entries map subjects to pages, ticks/squares/arrows/stars encode revision priority, and tick pages are bookmarked for rapid review. Text objects are transparent, borderless unless selected, and freely positionable/resizable with presentation-style formatting controls. The separate notes pane remains optional. See [`docs/study-method.md`](docs/study-method.md) for the complete guide and limitations.

## Run locally

Requirements: Node.js 24 or later.

```bash
npm install
npm run dev
```

Then open the Vite URL shown in the terminal.

## Adding PDFs

Use **Add PDFs** on the Library dashboard. Each file is rasterized in the browser before it appears in the Library. The normalized copy is used for reading and annotation; the original upload is retained in IndexedDB and included in ZIP backups. Rasterization is lossy for text and vector features by design; it preserves page appearance, not selectable text.

Current storage is local to the browser profile and device:
- Notes and book metadata: IndexedDB.
- Uploaded original and normalized PDFs: IndexedDB as binary Blobs.
- PDF annotations and some reader metadata: browser localStorage.

Nothing is uploaded to a server in this version. Clearing browser data, using another browser/profile, or changing devices will not transfer the library. Export a ZIP backup regularly.

For PDFs that should ship with the website for every visitor, place them under `public/pdfs` in the repository. The PDF manifest generator scans that directory recursively during the build.

## Structured text import

The Import text dialog accepts TXT, Markdown, HTML, EPUB, and JSON. JSON can include title, author, language, science, sub-science, stage, edition, publisher, year, volume, source, source URL, and an ordered array of passages. The schema and example are in `docs/book-import.schema.json` and `docs/book-import.example.json`.

## Deployment

The frontend can be deployed as a static Vite site, but that alone does not make it a multi-user product. Production needs authentication, a shared database for notes/relationships/annotation metadata, and private object storage for original and normalized PDFs. A practical first production architecture is PostgreSQL plus S3-compatible object storage (or Supabase Auth + Postgres + Storage), with per-user access policies and signed file URLs. This backend is not yet implemented; the current release remains browser-local.
