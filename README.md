# Study Lab

A deliberately small PDF study workspace. Read rasterized PDFs, annotate page content, and attach one study note to each numbered pin. General PDF annotations and pin-linked notes are separate systems.

## The workflow

1. Upload a PDF. Each page is rendered by PDF.js and rebuilt into an image-only PDF before it enters the Library.
2. Open a PDF in the continuous vertical reader. Scroll through pages naturally, use the zoom controls, or pinch on a supported desktop trackpad to zoom (50%–400%).
3. Use the annotation toolbar for highlights, underlines, brackets, revision symbols, inline text, images and area markers. Select any annotation to move or resize it. Optional locks are available for text, image, highlight, bracket and area annotations.
4. Select the **Text** tool and click the page to place text directly on the PDF. Type in place; double-click an existing text object to edit it. Formatting controls appear only while a text object is selected.
5. Choose **Add numbered pin** and click a page location to create a numbered study-note pin. Study Lab assigns the next number and opens that pin's note editor.
6. Format pin notes with headings, bold, italic, underline, strikethrough, highlighting, quotes, lists, undo and redo. Clicking the pin later opens the formatted note in read-only mode; choose **Edit note** to change it.
7. Search the Library's **Search notes & annotations** field to find pin-note text, annotation text, and annotation labels. Printed words on PDF pages are not indexed.

## PDF rasterization

- Uploaded PDFs are rasterized in the browser before they are saved to the Library.
- PDFs already bundled under `public/pdfs` are rasterized the first time they are opened, then the normalized copy is cached locally.
- PDF.js renders each source page to a high-resolution image; PDF-lib rebuilds those images into an image-only PDF.
- The original uploaded PDF is retained separately in IndexedDB. The normalized copy is the one shown in the reader.
- Rasterization uses browser CPU/canvas. It does not require a GPU or OCR.
- The normalized PDF preserves page appearance, not the source's text layer. Text selection, PDF word search, vector objects, hyperlinks, forms and embedded text are not retained. Search is intentionally limited to pin notes and PDF annotations.

Rasterization can fix embedded-font display inconsistencies only when PDF.js itself can render the source correctly. If PDF.js renders the input incorrectly, rasterization cannot recover information that was already rendered incorrectly.

There is no document-wide page-count or file-size cap in the importer. To reduce peak memory use, pages are rasterized in small concurrent batches. Very large documents can still take time or fail when the browser runs out of memory or the browser's local IndexedDB storage quota is exhausted.

## PDF annotations

PDF annotations are independent from numbered pins. They do not create notes and do not open the pin-note dialog.

Available page annotations:
- Highlights, underlines, brackets and area markers. An area marker is a dashed outline around a region; it does not crop or remove page content.
- Revision symbols: must-revise tick, important square, read-passage arrow, optional arrow, graded stars and memorise marker.
- Continuous page scrolling, zoom controls and desktop trackpad pinch zoom. Every annotation type can be moved and resized. Optional locks are available for highlights, brackets, area markers, text and images.
- PDF text is edited inline on the page, with contextual controls for font size, bold, italic, underline, quote styling and alignment. Only numbered pins open the separate note dialog.
- Pin-linked notes use rich text with headings, bold, italic, underline, strikethrough, highlight, quote blocks, lists, undo and redo.
- The collapsible Revision guide groups pages by symbol. Tick pages are the bookmark list (highest-priority must-revise material); memorise, important, passage and optional marks have their own page filters.
- **Delete all annotations** removes PDF annotations from the current document after confirmation. It deliberately keeps numbered pin notes, which are a separate feature.
- Free-text annotations and inserted image annotations.
- Annotation text and labels are included in search. PDF page words are not.

Older annotations saved by the previous Study Lab version are migrated into the annotation layer when the PDF is opened. Legacy pins are migrated separately into the numbered-pin note system. Old browser data is not destructively erased during migration.

## Numbered pins and notes

A pin stores its own identifier, page, normalized position, number, note title and note text. Pin numbering continues after the highest number used for that PDF, including numbers that were previously deleted. Clicking a pin opens its note in read-only mode; editing is a deliberate separate action.

Standalone notes, tags, graph links and the old notes sidebar are not part of the interface.

## Local-first desktop library

The Windows desktop application uses a user-selected library folder. Each document is stored under `documents/<document-id>/`:
- `original.pdf`: the imported source PDF.
- `reading.pdf`: the rasterized PDF shown by the reader.
- `study.json`: numbered pin notes, PDF annotation geometry/content and the next pin number.
- `library-index.json`: the library's document list.

The selected library folder is remembered in the application's per-user configuration. The library itself consists of ordinary files and can be copied or backed up using File Explorer. Study Lab does not upload PDFs or study notes to a Study Lab server.

Metadata writes use temporary-file replacement. The browser development build retains its IndexedDB/localStorage backend; the Windows desktop build uses the native filesystem library. Google Drive import/synchronisation and accounts/usage analytics are not included yet.

## Windows desktop application

Study Lab is a Windows-first Tauri 2 desktop application. It reuses the React/TypeScript interface, PDF reader and annotation tools inside a native, resizable window. The window starts at 1440 × 920, has a 720 × 520 minimum size and retains responsive frontend breakpoints.

### Run the browser development version

Requirements: Node.js 24 or later.

```bash
npm install
npm run dev
```

### Run the Windows desktop version

Requirements:
- Windows 10 or 11
- Node.js 24 or later
- Rust stable and the MSVC toolchain
- Microsoft C++ Build Tools
- Microsoft Edge WebView2 Runtime

```bash
npm install
npm run desktop:dev
```

Build the Windows installer bundles:

```bash
npm run desktop:build
```

GitHub Actions also compiles the Windows executable. Manual installation and runtime QA on a physical Windows machine are still required.
