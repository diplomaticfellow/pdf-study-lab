# Study Lab

A deliberately small PDF study workspace. It has three jobs: keep PDFs readable, let you place numbered pins on exact page locations, and keep one study note attached to each pin.

## The workflow

1. Upload one or more PDFs. Each page is rendered by PDF.js and rebuilt into an image-only PDF before it enters the Library.
2. Open a PDF and choose **Add numbered pin**. Click the point on the page where the pin belongs.
3. Study Lab assigns the next number and opens the note editor for that pin.
4. Write the explanation or reminder and save it. The note is stored with that pin, not in a separate notes area.
5. Later, click the numbered pin to open its note in read-only study mode. Choose **Edit note** only when you want to change it.
6. Search the Library's **Search pin notes** field to find text inside pin titles and notes. The printed words on PDF pages are not indexed.

## PDF rasterization

- Uploaded PDFs are rasterized in the browser before they are saved to the Library.
- PDFs already bundled under `public/pdfs` are rasterized the first time they are opened, then the normalized copy is cached locally.
- PDF.js renders each source page to a high-resolution image; PDF-lib rebuilds those images into an image-only PDF.
- The original uploaded PDF is retained separately in IndexedDB. The normalized copy is the one shown in the reader.
- Rasterization uses browser CPU/canvas. It does not require a GPU or OCR.
- The normalized PDF preserves page appearance, not the source's text layer. Text selection, PDF word search, vector objects, hyperlinks, forms and embedded text are not retained. Search is intentionally limited to pin-note content.

Rasterization can fix embedded-font display inconsistencies only when PDF.js itself can render the source correctly. If PDF.js renders the input incorrectly, rasterization cannot recover information that was already rendered incorrectly.

## Numbered pins and notes

A pin stores its own identifier, page, normalized position, number, note title and note text. Pin numbering continues after the highest existing pin number in that PDF. Clicking a pin opens its note in read-only mode; editing is a deliberate separate action.

Legacy pin notes from the previous workspace are migrated into the corresponding pins when possible. Standalone notes, tags, graph links and other old knowledge-workspace features are no longer part of the interface. Existing legacy data is left in the browser's old storage key rather than being destructively deleted.

## Local storage

This version is browser-local:
- Normalized PDFs and retained originals: IndexedDB.
- Numbered pin notes and pin positions: browser localStorage.

There are no accounts, server uploads or cross-device sync. Browser data clearing can remove local PDFs and pin notes. Keep your own copies of the original PDFs. A production multi-user version would need authentication, a database for pin metadata and private object storage for PDFs; that backend is not implemented here.

## Run locally

Requirements: Node.js 24 or later.

```bash
npm install
npm run dev
```

Then open the Vite URL shown in the terminal.
