# The On-Book Study Method

Study Lab is designed around a simple principle: **the book should become the student's working summary**. The annotations, explanations, research notes, index, source key, and revision priorities should remain attached to the same PDF rather than scattering the work across a stack of unrelated notebooks.

This is a digital adaptation of the method taught in the SOK Academy orientation lecture by Ustādh ʿAbd al-ʿAzīz al-Ḥaqqān. It is a study workflow, not a claim that a particular annotation proves a scholarly position.

## 1. Make the PDF your working copy

Open a PDF and annotate directly over its pages. The original PDF remains the source layer; Study Lab stores annotations as a separate overlay, so you can edit or remove your marks without permanently altering the source file. Export an annotated PDF when you want a flattened copy to print, share, or archive.

Use the optional separate notes pane only when a longer standalone note is useful. The default study view is book-only so that page annotations remain the primary summary.

## 2. Build a source key before taking multiple explanations

Open **Index & key** and add a key for each explanation, teacher, or other source. Give each one a short code and a distinct colour. Select the active key before adding annotations.

Every new mark records its source key and colour. Text notes display the source code beside the note; highlights, underlines, brackets, and revision marks use the selected source colour. The annotation list also displays the source code. This lets one PDF accumulate several explanations without confusing who said what.

Use codes that remain unambiguous years later. Each book can also use a marking legend. The same glyph does not have one universal meaning: in the Book study & revision profile, □ means very important; in the Memorisation-focused profile, □ means memorise the exact wording. Every new symbol stores a snapshot of its profile and meaning, so changing the active legend does not silently reinterpret marks already on the page.

Use codes that remain unambiguous years later. For example:

| Code | Source |
| --- | --- |
| A | Ustādh ʿAbd al-ʿAzīz al-Ḥaqqān |
| J | Shaykh ʿUbayd al-Jābirī |
| T | Shaykh Muḥammad Hishām aṭ-Ṭāhirī |

Those are illustrative entries only; add the sources you actually studied.

## 3. Use marks consistently

| Mark | Meaning in this workspace | How to use it |
| --- | --- | --- |
| ✓ Tick | Highest priority; must-read; summary of the summary | Place beside the point you never want to skip in a rapid revision. A tick automatically bookmarks its page. |
| □ Square | Very important | Place beside an item or point that deserves attention in a deeper revision. |
| ➜ Arrow | Read/revise the whole passage | Place beside a paragraph or passage you want to return to in full. |
| ★ / ★★ / ★★★ | Graded importance | Choose one, two, or three stars for increasing importance. |
| Underline | This sentence or passage matters | Drag across the relevant line. |
| Brackets | This bounded portion matters | Drag a bracket around the relevant passage/range. |
| Highlight | Visual emphasis | Use when a coloured area is more useful than an underline. |
| Text object | A personal note, clarification, translation, reference, or quotation | Place it on the page and format it as needed. |

The mark itself is a navigation and revision instruction. Do not mark everything as the highest priority. The distinction between ticks, squares, arrows, stars, and ordinary underlining is what makes layered revision useful.

## 4. Write proper margin notes on the page

Choose **Text** and drag a small area where the note should sit. A saved text object is transparent by default and has no permanent border. Select it to reveal its formatting controls:

- Move it by dragging; resize it from any of its eight handles. In Select mode, revision symbols, highlights, underlines, and brackets can also be repositioned by dragging.
- Change font family, font size, text colour, bold, italic, underline, alignment, and optional background.
- Reduce the font down to 6 px for a compact margin note, or enlarge it for a longer note.
- Add a reference number so the note can correspond to a numbered mark or passage.
- Attribute the note to the active source key; its key code appears alongside it.

Use a numbered note to record a researched clarification, a quoted fatwā, a translation, a hadith grading, or a comparison of scholarly statements. Keep enough source information in the note to find the original reference again. A short note may fit beside the passage; longer research can be placed in a wider free-form text object or linked to an optional rich note.

**Research and verify before recording a scholarly quotation or hadith grading.** Study Lab does not independently authenticate quotations, fatwas, narrations, or attributions. An annotation is your record of what you checked, not a verification by the software.

## 5. Keep an index inside the book workspace

Use **Index & key** to add entries in the form:

- Subject / issue / benefit
- PDF page number
- Optional source key

Entries are sorted by page, and clicking a page number takes you directly there. Add entries as you encounter useful subjects, including topics written in your own margin notes. This serves as the front-and-back index in the digital copy.

## 6. Bookmark the folded pages

Use the bookmark control to fold or unfold the current page. Adding a tick automatically bookmarks that page. The page itself displays a folded-corner marker.

The bookmarks list is intentionally distinct from the marks list: a bookmark is a navigation destination, while a tick is a priority instruction. A tick automatically bookmarks its page, but you can also bookmark any other page you want to revisit. The folded-page revision layer includes every bookmarked page.

## 7. Revise in layers

Open **Revise** to switch between these navigation passes:

1. **Complete — underlines + all marks:** visit every page where you left a mark or annotation.
2. **Symbols only:** visit pages with ticks, squares, arrows, stars, or brackets.
3. **Ticks — summary of summary:** visit only pages containing ticks.
4. **Folded pages — bookmarks:** visit every bookmarked page. Tick pages are included automatically, and you can fold additional pages manually.

The page chips jump directly to those pages. Use the mark hierarchy within each page: ticks first, then squares/arrows/stars, then the precise underlined or bracketed portions. The full PDF is always available for the deepest revision.

## 8. Cross-reference the whole workspace

References should connect the notebook and the book rather than leave ideas isolated.

- `[[Note title]]` links one note to another by title.
- `@{Note title}` is an explicit mention/reference to another note. It also creates a graph relationship and a backlink.
- `#topic` references a topic/tag. Use the same tag on related notes to connect them in the knowledge graph.
- A PDF annotation can also be explicitly linked to a note using the link control in the annotation list. The graph then connects that note to the PDF source.

Use the exact note title inside `[[...]]` or `@{...}`. These references are textual and local; they do not call an external service.

## 9. Keyboard shortcuts

When the PDF reader is active and focus is not inside a text field or editor:

| Shortcut | Tool |
| --- | --- |
| Ctrl/Cmd + S | Select / move |
| Ctrl/Cmd + T | Text |
| Ctrl/Cmd + H | Highlight |
| Ctrl/Cmd + U | Underline |
| Ctrl/Cmd + B | Bracket |
| Ctrl/Cmd + 1 / 2 / 3 / 4 | Tick / square / arrow / star |
| Ctrl/Cmd + Z | Undo last annotation |
| Escape | Select / move |

Shortcuts are intentionally disabled while typing in an input, textarea, select, or contenteditable editor so they do not hijack normal writing commands.

## 10. Preserve the book and the work

- Annotation overlays and per-book study metadata are stored locally in the browser profile.
- Workspace ZIP backups include PDF annotations, source keys, index entries, bookmarks, and locally uploaded PDF files.
- Export an annotated PDF when you need a portable flattened copy. Keep the ZIP backup as the editable workspace backup.
- A browser's local storage is not cloud sync. Keep backups in another location if the material is important.

## Digital-only differences and current limits

- Brackets and area marks are geometric overlays over the rendered page. They are not semantic text selections in the PDF's embedded text layer.
- Index entries are added manually; Study Lab does not infer the topic from a mark.
- Source attribution is applied when a new annotation is created. Changing the active source key does not retroactively reattribute earlier marks.
- Text annotations are page overlays, not edits to the PDF's original text. Export renders rich text objects into the PDF; browser font availability can affect the exact appearance of Arabic and other scripts.
- Study Lab does not currently provide automatic scholarly source checking, hadith grading, or fatwa verification.
