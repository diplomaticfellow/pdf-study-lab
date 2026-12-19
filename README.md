# Study Lab

A deliberately small PDF study workspace. Read rasterized PDFs, annotate page content, and attach one study note to each numbered pin. General PDF annotations and pin-linked notes are separate systems.

## The workflow

1. Upload a PDF. Each page is rendered by PDF.js and rebuilt into an image-only PDF before it enters the Library.
2. Open a PDF in the continuous vertical reader. Scroll through pages naturally and zoom from 50% to 400%.
3. Use the annotation toolbar for highlights, underlines, brackets, revision symbols, free-text notes, images and area markers. Select any annotation to move or resize it. Text, image, highlight, bracket and area annotations can also be locked; the lock control stays in the editing controls and is not drawn onto the page.
4. Choose **Add numbered pin** and click a page location to create a numbered study-note pin.
5. Study Lab assigns the next number and opens the note editor for that pin. Save the explanation or reminder with the pin.
6. Later, click the pin to open its note in read-only study mode. Choose **Edit note** only when you want to change it.
7. Search the Library's **Search notes & annotations** field to find pin-note text, annotation text, and annotation labels. Printed words on PDF pages are not indexed.

## PDF rasterization

- Uploaded PDFs are rasterized in the browser before they are saved to the Library.
- PDFs already bundled under `public/pdfs` are rasterized the first time they are opened, then the normalized copy is cached locally.
- PDF.js renders each source page to a high-resolution image; PDF-lib rebuilds those images into an image-only PDF.
- The original uploaded PDF is retained separately in IndexedDB. The normalized copy is the one shown in the reader.
- Rasterization uses browser CPU/canvas. It does not require a GPU or OCR.
- The normalized PDF preserves page appearance, not the source's text layer. Text selection, PDF word search, vector objects, hyperlinks, forms and embedded text are not retained. Search is intentionally limited to pin notes and PDF annotations.

Rasterization can fix embedded-font display inconsistencies only when PDF.js itself can render the source correctly. If PDF.js renders the input incorrectly, rasterization cannot recover information that was already rendered incorrectly.

## PDF annotations

PDF annotations are independent from numbered pins. They do not create notes and do not open the pin-note dialog.

Available page annotations:
- Highlights, underlines, brackets and area markers. An area marker is a dashed outline around a region; it does not crop or remove page content.
- Revision symbols: must-revise tick, important square, read-passage arrow, optional arrow, graded stars and memorise marker.
- Continuous page scrolling, zoom, move/resize controls for every annotation type, and optional locks for rectangular, text and image annotations.
- The collapsible Revision guide groups pages by symbol. Tick pages are the bookmark list (highest-priority must-revise material); memorise, important, passage and optional marks have their own page filters.
- **Delete all annotations** removes PDF annotations from the current document after confirmation. It deliberately keeps numbered pin notes, which are a separate feature.
- Free-text annotations and inserted image annotations.
- Annotation text and labels are included in search. PDF page words are not.

Older annotations saved by the previous Study Lab version are migrated into the annotation layer when the PDF is opened. Legacy pins are migrated separately into the numbered-pin note system. Old browser data is not destructively erased during migration.

## Numbered pins and notes

A pin stores its own identifier, page, normalized position, number, note title and note text. Pin numbering continues after the highest number used for that PDF, including numbers that were previously deleted. Clicking a pin opens its note in read-only mode; editing is a deliberate separate action.

Standalone notes, tags, graph links and the old notes sidebar are not part of the interface.

## Local storage

This version is browser-local:
- Normalized PDFs and retained originals: IndexedDB.
- Numbered pin notes and pin positions: browser localStorage.
- PDF annotations and their positions/text: browser localStorage.

There are no accounts, server uploads or cross-device sync. Browser data clearing can remove local PDFs, pin notes and annotations. Keep your own copies of the original PDFs. A production multi-user version would need authentication, a database for pin and annotation metadata, and private object storage for PDFs; that backend is not implemented here.

## Run locally

Requirements: Node.js 24 or later.

```bash
npm install
npm run dev
```

Then open the Vite URL shown in the terminal.
