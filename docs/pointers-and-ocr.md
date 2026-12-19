# Source pointers, graph and searchable annotations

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

A quote pointer is based on PDF.js text offsets within one page and therefore requires an embedded PDF text layer. Scanned-only pages do not have selectable text. For scans, annotate the page, add a written note, and link that note to the exact PDF page. The written note and annotation text are searchable; the pixels in the scan are not.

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
- Scanned-only pages are image pages, not searchable text. Users can add written annotations and notes linked to exact pages; those user-authored texts are searchable and take users back to the source page.
- Embedded crop images are snapshots for fast preview. The URI is the canonical source; the snapshot is not a dynamically regenerated crop if the source PDF changes.
- `media://` timestamps are parsed and can appear as graph nodes, but this application does not yet contain a media library/player that can seek to those timestamps.
- Local browser storage is not cloud sync. Keep ZIP backups.
