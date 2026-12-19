# Vault structure and Obsidian-style workflow

Study Lab now uses a six-folder vault model inspired by Obsidian. The folders are metadata-backed inside the local browser workspace:

1. **01 · Rough Notes** — quick capture and temporary thoughts. PDF margin/pin notes are placed here by default.
2. **02 · Source Material** — source notes and imported books. PDFs and their annotations remain in the source library; imported book passages are also exported as Markdown source notes.
3. **03 · Tags** — reusable tag notes. A tag is an ordinary note with backlinks, not just a string label.
4. **04 · Indexes** — curated notes that act as contents pages for a subject. Write headings and link the relevant notes with `[[`; backlinks show which notes point to the index.
5. **05 · Templates** — reusable note templates. Create one in this folder or choose **Save as template** on any existing note. The template selector appears above the editor.
6. **06 · Main Notes** — independent evergreen notes, each focused on one idea. Their maturity can be marked Baby, Child or Adult.

Custom folders can also be created from the Vault sidebar. Existing workspaces are migrated without discarding their notes: legacy notes go to Main Notes and older PDF pin notes go to Rough Notes. Existing free-text keywords are retained.

## Tag notes

Create a tag from a note's **Tag Notes → New tag** control, or create a note in the Tags folder. The tag is a reusable note page. Add it to other notes using **Add existing tag**. Study Lab stores the relationship as a normal source reference, so the tag page's **Notes using this tag** list and the graph are derived from the same relationship data.

You can also link to a tag note by typing `[[` in the editor. This works exactly like linking to any other note.

## Index notes

Create a note in Indexes. Add your own headings and link the most useful notes beneath them. An index is intentionally curated; Study Lab does not automatically dump every backlink into the body. The backlinks area beneath the editor shows incoming mentions so you can discover related notes while building the index.

## Templates and maturity

Use **Save as template** on a note to copy its structure into Templates. To apply one, select it from **Apply template** above the editor. Templates are ordinary editable notes and can be reused. Main notes can be marked Baby (new), Child (developing) or Adult (mature).

The built-in starter structures are deliberately minimal:
- Source note: source details, notes/observations, synthesis and references.
- Main note: core idea, explanation in your own words and references.
- Index: short introduction and a Topics section.
- Rough note: blank capture space.

## Portable Markdown vault

Choose **Export Markdown vault** in the left ribbon. Study Lab creates a ZIP with:

- The six folders and custom folders, containing ordinary `.md` notes.
- YAML frontmatter for note ID, type, folder, tags, maturity and timestamps.
- Obsidian-style wikilinks and embeds for note, book-passage and PDF references.
- Imported books as Markdown source files, with stable passage block IDs.
- All PDFs under `Attachments/`.
- Obsidian settings for the default new-note folder and template folder.
- `.study-lab/workspace.json`, a hidden sidecar containing Study Lab's PDF annotation geometry, relationships, metadata and local-PDF restore information.

Extract the ZIP and open the extracted folder as a vault in Obsidian. Restore the same ZIP in Study Lab to recover the Study Lab-specific annotations and workspace state.

## Important storage limitation

The web app currently saves its working state in browser-local IndexedDB, not as live files in an operating-system folder. The Markdown ZIP is a portable snapshot, not continuous two-way folder sync. Changes made later in Obsidian do not automatically flow back into the browser app; export again from Study Lab to produce a new snapshot. A future desktop/native or browser-supported folder-sync layer would be needed for genuine live folder storage. Browser-local PDF annotations remain fully preserved in the sidecar and can be restored in Study Lab.

The Markdown export is intended to make the notes portable and readable in Obsidian; it does not convert Study Lab's movable annotation geometry into native Obsidian PDF highlights. The original PDFs are included, and the annotation data remains recoverable in the hidden sidecar.
