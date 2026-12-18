# Provider integration

## What the catalogue does

The Sources tab runs a single search against two independent backends in parallel and merges normalized results:

- **Shamela:** official, read-only MCP server at `https://mcp.shamela.ws`. Shamela documents it as free and requiring no API key. The adapter discovers the available MCP search tool at runtime rather than hard-coding a tool name.
- **Turath:** `turath-sdk` 1.1.0, which exposes search, book metadata, page and complete JSON book-file methods.

Each result preserves its provider name, provider ID, source URL and available bibliographic metadata. The source ID is used as the stable local book key, so the same title from two providers remains two distinct editions.

## Import behavior

### Turath

The import route requests both `getBookFile(id)` and `getBookInfo(id)`. When a complete JSON dump exists, it converts every provider page into a stable Study Lab passage, retaining volume, printed page labels and indexed headings. When the JSON dump is unavailable, it uses the SDK page endpoint and the book index to retrieve every page in bounded concurrent batches. If the index or any page is unavailable, import fails clearly; it does not save a metadata stub and call it a book.

### Shamela

The official MCP server is read-only and intended for search and source-grounded retrieval. Its public guide does not promise a complete-book export tool. Study Lab therefore uses MCP for catalogue search, but uses the Shamela TypeScript SDK for full-book retrieval.

A Shamela API key is required for the SDK book API. Request access from `mail@shamela.ws`. The API key and endpoint values belong only in server environment variables:

- `SHAMELA_API_KEY`
- `SHAMELA_API_BOOKS_ENDPOINT` (normally `https://shamela.ws/api/books`)
- `SHAMELA_API_MASTER_PATCH_ENDPOINT` (normally `https://shamela.ws/api/master_patch`)

Never place these values in `src/`, browser storage, a Vite `VITE_*` variable, GitHub commits, or a client-side request. The server function loads the SDK only when a Shamela book is imported. The configured SQL.js WASM asset is included in the Vercel function bundle.

Without a key, Shamela search still works, and each result links back to the original Shamela page. The Add action explains why a complete import is unavailable.

## Local development

Requirements: Node.js 24 or later.

```bash
npm install
cp .env.example .env.local
npm run dev
```

Copy `.env.example` to `.env.local` before running. Vite proxies `/api/providers/*` and `/api/health` to the local Node API server on port 8787. Set `API_PORT` to change that port.

To run a local production preview, use `npm run build` then `npm run preview`; the preview script starts the API server alongside Vite preview.

## Vercel deployment

The included `vercel.json` configures the Vite output and Node 24 API functions. Import the GitHub repository into Vercel and deploy the feature branch as a preview before promoting it to production. Add the three Shamela environment variables above only after Shamela issues the API key. No secrets are needed for Turath.

## Data model and source provenance

The imported book remains local to the user's browser workspace. Its local ID is namespaced by provider and provider ID. Each passage receives a stable provider-scoped ID; notes, selected quotation anchors, backlinks and graph relationships then attach to the local book/passage IDs. The original source URL is retained on the book record.

Study Lab does not mirror the providers' full catalogue, bypass authentication, or attempt to defeat missing downloads. A successful import means the provider returned complete readable text to the server and the browser saved it to the user's local workspace. It does not grant redistribution rights. Users remain responsible for following source provider terms and copyright restrictions.

## Operational limitations

- Provider search depends on upstream availability and schema. The API returns provider-specific success/error status so one outage does not hide results from the other provider.
- Shamela MCP may change tool names or input schemas. The adapter discovers tools and inspects their input schema at runtime, but unusual schema changes can still require adapter updates.
- A provider may return search passages rather than a complete book file. Search hits are not treated as a complete book.
- The workspace is currently browser-local. Provider search and import do not create cloud sync, user accounts, or server-side user libraries.
- Provider API routes are intended for personal read-only research. They do not write to either upstream service.
