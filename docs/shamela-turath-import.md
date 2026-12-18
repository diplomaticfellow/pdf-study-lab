# Shamela and Turath imports

Study Lab accepts exported book data locally; it does not scrape either service or bypass their access controls.

## Shamela

The JSON adapter recognizes the structured output produced by Shamela extraction pipelines:

- top-level `title`, `authors`, `category`, `book_date`
- `parts[]`, each containing `part` and `pages[]`
- page fields such as `page_number`, `page_id`, `body`, `title`, and `footnote`

The [Shamela extractor](https://github.com/ammusto/shamela-extractor) documents a pipeline that converts a local Shamela installation into per-book JSON with page structure, authors, categories, headings and footnotes. Study Lab can import those JSON files directly. A raw `.bok` file is not imported directly; export it to the supported JSON shape first.

## Turath

The importer also accepts page-based JSON dumps. It recognizes a root `pages[]` array (or a nested `book.pages[]`) with page text in `content`, `body`, or `text`, and page labels in `page_number`, `page`, `number`, or `id`.

The community [Turath SDK](https://github.com/ragaeeb/turath-sdk) documents a `getBookFile` JSON export and page-level access. Response shapes can evolve, so inspect a downloaded JSON file if its metadata or page text does not map cleanly. Study Lab's generic JSON importer remains available for manual mapping.

## What the adapter preserves

- Book title and author(s)
- Science/category
- Source label
- Publication year when present
- Volume/part labels
- Page labels
- Page body and footnotes

The imported page label is retained in the passage text so that source references remain readable. The importer does not silently discard a page that has footnotes; it appends them to that page's text.

## Rights and provenance

Only import files you are permitted to use. Keep the original source, edition, publisher and provenance metadata when available. A local import does not grant redistribution rights.

## EPUB imports

Study Lab also accepts EPUB 3 files. The importer reads the OPF metadata, follows the spine reading order, and extracts chapter headings and paragraph/list text from each XHTML document. This is a practical interchange route for libraries that offer EPUB export; footnote popups and complex page layout may be flattened into reading-order text.
