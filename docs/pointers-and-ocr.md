# Source pointers, graph and local OCR

This document describes the common reference model used across the PDF reader, rich notes, book passages and graph. The underlying PDF/image binaries are never rewritten just to create links. Pointer URIs and annotation geometry are stored as workspace metadata.

## One linking model

There is one persistent relationship shape:

```ts
type PointerReference = {
  source: string;
  target: string;
  createdAt: number;
};
```

The graph and backlinks are derived from these records and from URI nodes embedded in note content. The UI should not need separate relationship systems for note-to-note, note-to-passage and PDF-mark-to-note.

### Supported URI forms

| URI | Meaning |
| --- | --- |
| `note://<note-id>` | Note/document |
| `note://<note-id>#^<block-id>` | A specific paragraph, heading, quote block or list item |
| `pdf://<pdf-id>#page=<n>` | Exact PDF page |
| `pdf://<pdf-id>#page=<n>&selection=<start>,<end>` | Text offsets within the page's PDF.js text content |
| `pdf://<pdf-id>#page=<n>&rect=<x>,<y>,<width>,<height>` | Rectangular crop/region, with coordinates in percentages (0–100) |
| `media://<media-id>#t=<seconds>` | Media timestamp pointer |

For a rectangle, the coordinates refer to the page's full rendered bounds, not the current viewport. A resize, zoom or device change therefore does not change the reference location.

`note://` also addresses imported book passages as document blocks. This lets the same note editor link to a structured text book without introducing a second passage-link system.

## Creating and following links

### In notes

Type `[[` and search the source suggestions. Search matches note titles, PDF names, book titles and passage text. Press Enter to insert a clickable link. Type `![[` to insert a source embed card with a cached preview where one is available. The editor toolbar buttons open these same link/embed pickers.

Suggestions include notes, note blocks, imported book passages, PDF pages, pins, marks, crops, and recently selected PDF quotes.

### In the PDF reader

- Select actual PDF text to show **Copy quote link** and **Embed in note**.
- Use **Shift + drag** in Select mode to place a rectangular crop pointer. Select the crop and choose **Embed crop** to put a cropped preview in the active note. The original PDF is not changed.
- The page counter has a copy-page-pointer control and an **Add page to note** action.
- In the annotation list or selected text-annotation toolbar, use **Add to note** to embed the annotation in a study note.
- Ordinary cross-references are made in the note editor with `[[`. There is no need to paste or manually construct pointer URIs.

A quote pointer is based on PDF.js text offsets within one page. It requires a real embedded PDF text layer. Scanned-only pages have no selectable text until a text layer/OCR integration exists; use rectangular crop pointers for diagrams/manuscript areas in the meantime.

### Backlinks

Backlinks are calculated by reversing the same source-to-target relationships. The note footer, PDF view and imported book passage view display linked mentions pointing at the current source. Click a backlink to jump back to the note/source that mentioned it. There is no manually maintained backlinks list.

## What the graph means

- A **node** is a source or source fragment: PDF page, PDF mark, crop, note, note block, imported passage, book, or a referenced timestamp.
- A **line** means there is a relationship or containment edge. For example, a PDF page contains a mark; a note block references a PDF quote.
- A **cluster** is a set of nodes connected through those relationships. Isolated nodes have no links yet.
- Clicking a node opens the source. Dragging rearranges the graph. The graph is an automatically generated view of your references, not another document you must keep manually organised.

The default graph is a **reference graph**: it shows only nodes that participate in a real reference. Unlinked books and PDFs are hidden so the view is not cluttered. It does not draw automatic book → passage, note → paragraph or page → annotation lines. Those are containment relationships, not links you deliberately made.

Choose **Show document structure** to display all books, PDFs, passages, paragraphs and annotations plus their automatic containment lines. Use **References only** to return to the actual knowledge network. A source appears in that view once a real reference points to or from it.

## Persistence and portability

The local vault folder model, six note categories, reusable tag notes, templates, and Obsidian-compatible Markdown ZIP export are documented in [obsidian-vault.md](./obsidian-vault.md). The ZIP includes PDFs and a hidden Study Lab sidecar for restoring the custom PDF annotation layer.

- Relationships are saved with workspace data.
- Note block IDs are stored in note HTML.
- PDF text offsets and crop coordinates are stored as URIs/annotation metadata; PDF/image binaries are unchanged.
- ZIP workspace backups include note content, connections, PDF annotations/crops and manually uploaded PDFs.
- The current graph layout is stored locally in the browser and included in ZIP workspace backups.
- A future server/cloud store can persist `PointerReference` records with the same schema.

## Current limits

- PDF quote links use offsets in the page's PDF.js text content, not a full Unicode glyph-level semantic index. Complex mixed RTL/LTR text and irregular reading order should be visually checked.
- Text selection pointers are not yet available for scanned-only pages. The handwriting OCR tool creates editable transcriptions from page/image uploads; it does not yet synthesize a fully selectable transparent OCR layer over each original scanned PDF page.
- Embedded crop images are snapshots for fast preview. The URI is the canonical source; the snapshot is not a dynamically regenerated crop if the source PDF changes.
- `media://` timestamps are parsed and can appear as graph nodes, but this application does not yet contain a media library/player that can seek to those timestamps.
- Local browser storage is not cloud sync. Keep ZIP backups.

## Handwritten OCR

Printed OCR and handwritten OCR are separate paths:

- **Printed**: Tesseract.js `ara+eng`.
- **Handwritten**: local FastAPI service with the open-weight `sherif1313/Arabic-English-handwritten-OCR-v3` model, based on Qwen2.5-VL-3B.
- The handwritten model is Apache-2.0 according to its Hugging Face model card and is approximately 7.5 GB. The model revision is pinned to `a404b5b`.
- The model's loading recipe requires `trust_remote_code=True`; this allows repository-provided Python code to execute locally. Review the model repository before changing the pinned revision.
- The model card's published CER headline is inconsistent: it reports 3.82% in its introduction and 1.78% elsewhere. These are publisher claims, not an independently verified guarantee for your handwriting.
- OCR is local-only in this app. Every result is labelled machine-generated and unverified. Correct it before treating it as a study note.

From the repository root on Fedora, start the service with `bash scripts/start-ocr.sh`. The script creates a local virtual environment, installs CPU PyTorch and the OCR dependencies, then launches the server. The first model download is about 7.5 GB. Keep the terminal open. The browser now distinguishes an offline server from a server that is downloading/loading the model and polls health automatically.

For NVIDIA/CUDA, install the matching PyTorch build first using the [official PyTorch selector](https://pytorch.org/get-started/locally/); see [services/ocr/README.md](../services/ocr/README.md) for the launcher override.
