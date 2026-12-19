# Windows desktop transition

## Current milestone

- Tauri 2 shell wraps the existing React + TypeScript application.
- Windows desktop builds are run in GitHub Actions.
- The main window is resizable, starts at 1440 × 920, and has a 720 × 520 minimum size.
- Existing responsive CSS breakpoints remain in place; no fixed desktop-only layout was introduced.
- The current bundled sample library contains only the Arabic Kashf al-Shubuhat PDF at `public/pdfs/[AR] kashf al shubuhat.pdf`.

## Important storage boundary

The initial native shell still uses the existing browser persistence APIs (IndexedDB and localStorage) inside the Tauri WebView. Those stores persist in the application's per-user WebView data directory, but they are not yet a user-selected, human-readable library folder. Do not describe this milestone as completing the Obsidian-style filesystem library.

## Next implementation milestones

1. Add first-run library setup: create or open a user-selected library directory.
2. Introduce a storage adapter so the React UI uses the same document, pin and annotation interfaces in browser development and native production.
3. Store original PDFs and rasterized reading copies as files in the library; store structured notebook metadata and annotation records in SQLite.
4. Add transactional writes, schema migrations, recovery and explicit backup/export.
5. Migrate existing IndexedDB/localStorage records into the new library without deleting the old data until the user confirms the migration succeeded.
6. Add Google Drive import and optional synchronisation only after local storage is reliable.

## Portability rules

- Keep React components independent of platform-specific filesystem paths.
- Keep native filesystem operations behind Tauri commands.
- Use app-relative or user-selected directories, never hard-coded Windows paths.
- Keep data schema and database migrations platform-neutral.
- Preserve responsive CSS and test window sizes, display scaling and WebView rendering on each supported OS.
