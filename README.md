# Study Lab

A local-first, web-based knowledge workspace for students of knowledge: linked notes, source reading, PDF annotation and a connected knowledge graph.

## Current foundation

- **Library:** imported structured text and PDFs in one source list, with title search and language/source filters. Provider-imported books retain their source provider IDs and canonical source links.
- **External catalogue:** combined server-side search across the official Shamela MCP endpoint and the Turath SDK. Results retain provider identity and can be imported into the local Study workspace. Book records can carry science, sub-science, study stage, edition, publisher, year, volume, source type and source URL metadata.
- **Study desk:** split source/notebook view; import pasted text, `.txt`, `.md`, `.html`, `.epub`, or structured `.json`; stable passage IDs; select a quotation and anchor it to a note. JSON imports preserve bibliographic metadata.
- **Rich notes:** Tiptap formatting (headings, bold, italic, underline, highlight, lists, blockquotes), autosaved locally, with nested subnotes, Obsidian-style `[[Note title]]` links; delete notes, save manual revision snapshots, restore versions, and print/export individual notes with source references to PDF.
- **Passage references:** stable numbered note references, selected-quotation anchors, whole-passage links, backlinks, and note-to-note `[[wiki links]]`.
- **Graph:** visual graph of note and book/source nodes, connected by parent-child subnote relationships, wiki links and shared source passages, with title/content/tag filtering, draggable note/source nodes, pan, zoom and saved layouts.
- **Search:** searches note titles/content/tags, book metadata, imported text and PDF annotation text, with case-insensitive Arabic diacritic, alif, ya, tatweel, Persian character and Arabic-digit normalization.
- **PDF reader:** retains PDF.js annotations and annotated-PDF export; individual PDF marks can be linked bidirectionally to notes and appear in note PDF exports.
- **Persistence:** IndexedDB workspace storage with localStorage migration/fallback; PDF annotations remain browser-local.
- **Backup:** export and restore the workspace as JSON, including PDF annotations, note-to-PDF links and graph layout.
- **OCR:** browser-side Tesseract OCR for batches of printed Arabic and English page images and selected page ranges in scanned PDFs, with a manual correction step before import.

## Run

```bash
npm install
cp .env.example .env.local
npm run dev
```

## Current limitations and next steps

This is the first functional architecture slice, not the finished Obsidian replacement. The provider catalogue is implemented as server-side API routes. Turath full-book import first uses the public JSON dump and falls back to the indexed page API when the dump is unavailable. A title still cannot be imported if its page index or pages are unavailable. Shamela catalogue search uses its official free, read-only MCP endpoint. Full Shamela book import uses the Shamela SDK and requires an API key issued by Shamela. Configure that key only as a server environment secret. Provider routes run locally through the companion Node API server and on Vercel through serverless functions. Provider access is read-only and must respect each service's usage and redistribution terms.

No external credentials are required for local-first features or Turath access. Shamela full-book download requires credentials; its official MCP search is free and read-only. Source integrations must respect each provider's access and redistribution terms.

## Structured book import

The importer accepts TXT, Markdown, HTML, EPUB, or JSON using the [book import schema](docs/book-import.schema.json). See the [Arabic book example](docs/book-import.example.json). Include passages as strings or objects with a `text` field; optional metadata includes science, sub-science, stage, language, edition and source provenance. Local Shamela/Turath database files are not imported through the generic file picker; the provider catalogue handles direct API retrieval. Convert other authorized source exports into this documented JSON shape first.

See [Shamela and Turath import notes](docs/shamela-turath-import.md) for the supported JSON structures and provenance guidance.


## Provider integration and deployment

- Run `npm run dev` to start Vite and the local Node 24 API server together. Provider routes are proxied under `/api/providers`.
- The project includes Vercel configuration for the static Vite build and Node 24 provider functions. Deploy the repository to Vercel to enable the same API routes in production.
- Turath search, full JSON book-file retrieval, and indexed page-by-page fallback use the public `turath-sdk` package. The importer reports a retrieval failure rather than saving a metadata-only record as a complete book.
- Shamela search uses the official read-only MCP server at `https://mcp.shamela.ws` and does not require a key. Full-book import requires a Shamela API key. Add `SHAMELA_API_KEY`, `SHAMELA_API_BOOKS_ENDPOINT`, and `SHAMELA_API_MASTER_PATCH_ENDPOINT` as server-side environment variables in the hosting provider. Never add credentials to the frontend or commit them to Git.
- See [provider integration and setup](docs/provider-integration.md) for credential boundaries, provider limitations, and troubleshooting.
