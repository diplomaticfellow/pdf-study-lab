# Study Lab

A local-first study workspace for reading your own Islamic books, annotating PDFs, writing linked notes, and building a personal knowledge graph.

## Core workflow

1. Upload your PDFs with **Add PDFs**. They are stored in this browser's IndexedDB and remain in your library after refreshes and browser restarts.
2. Organise the library with science, sub-science, study stage, language, and source metadata when importing structured text. PDFs retain their folder paths when they are bundled under `public/pdfs`.
3. Open a PDF in the Study desk, annotate it, and link marks to notes.
4. Write nested notes, link notes with `[[wiki links]]`, connect notes to book passages, and explore the graph.
5. Search Arabic and English notes, metadata, imported passages, and PDF annotations.
6. Export a complete ZIP backup containing the workspace data and locally uploaded PDFs. Restore that ZIP in another browser to move the library.

## Included

- **Library:** one collection for repository PDFs, locally uploaded PDFs, and manually imported text books.
- **PDF reader:** PDF.js reader, page navigation, text/area annotations, note links, and annotated PDF export.
- **Local PDF uploads:** PDF files are stored as binary Blobs in IndexedDB, not temporary object URLs. Uploaded PDFs are restored automatically when the app opens again.
- **Study desk:** split source reader and personal notebook.
- **Rich notes:** headings, formatting, lists, blockquotes, highlighting, tags, nested subnotes, autosave, revision snapshots, and PDF note export.
- **Knowledge links:** passage anchors, note-to-note `[[wiki links]]`, backlinks, parent/child notes, and note/source graph edges.
- **Search:** Arabic-aware normalization for diacritics, alif variants, ya, tatweel, Persian characters, and Arabic-Indic digits.
- **OCR:** browser-side Tesseract OCR for printed Arabic and English page images and scanned PDF page ranges, with manual correction before import.
- **Manual text import:** TXT, Markdown, HTML, EPUB, and structured JSON. No provider account or API credentials are needed.
- **Local-first persistence:** IndexedDB for workspace data and PDF binaries, with migration/fallback for older text workspaces.
- **Portable backup:** ZIP export/restore includes notes, books, annotations, graph layout, and uploaded PDF files.

## Run locally

Requirements: Node.js 24 or later.

```bash
npm install
npm run dev
```

Then open the Vite URL shown in the terminal.

## Adding PDFs

Use **Add PDFs** in the top bar and select one or more PDF files. They are saved to the current browser profile. The files are not uploaded to a server and are not committed to GitHub.

Browser storage is local to that browser profile and device. Export a ZIP backup regularly if the PDFs or notes matter. Restoring a ZIP imports the PDFs and study data into the current browser.

For PDFs that should ship with the website for every visitor, place them under `public/pdfs` in the repository. The PDF manifest generator scans that directory recursively during the build.

## Structured text import

The Import text dialog accepts TXT, Markdown, HTML, EPUB, and JSON. JSON can include title, author, language, science, sub-science, stage, edition, publisher, year, volume, source, source URL, and an ordered array of passages. The schema and example are in `docs/book-import.schema.json` and `docs/book-import.example.json`.

## Deployment

The frontend is a static Vite application and can be deployed to any static hosting provider. No server functions, API credentials, provider integrations, or external catalogue services are required. The workspace and uploaded PDFs remain in each user's browser; this version does not provide accounts or cloud synchronisation.
