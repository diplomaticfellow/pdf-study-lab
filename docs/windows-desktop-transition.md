# Windows desktop application

## Implemented

- Tauri 2 wraps the existing React + TypeScript Study Lab interface.
- The Windows window is resizable, starts at 1440 × 920, and has a 720 × 520 minimum size.
- Existing responsive CSS breakpoints remain in place.
- The bundled PDF test library contains only the Arabic Kashf al-Shubuhat sample.

## Native library storage

The Windows desktop application asks the user to choose a library folder on first launch. The selected path is saved in the app's per-user configuration; the library files themselves remain in the user-selected folder.

```text
Study Lab library/
  library-index.json
  documents/
    <document-id>/
      document.json
      original.pdf
      reading.pdf
      study.json
```

- `original.pdf` is the imported source.
- `reading.pdf` is the rasterized, continuous-reader copy.
- `study.json` stores numbered pin notes, PDF annotations, and the next pin number.
- `document.json` is per-document index metadata used to recover a missing or damaged library index.
- `library-index.json` lists documents for the library dashboard.

Metadata is written through temporary-file replacement. Per-document study writes are serialised in the frontend to prevent older writes overwriting newer annotations. The native backend validates document IDs before composing paths.

The browser development build continues to use its existing IndexedDB/localStorage adapter. Native production builds use Tauri filesystem commands.

## Remaining release work

1. Run the Windows installer and exercise the library picker, import, PDF reader, pins, note editing, annotations and close/reopen persistence on a real Windows machine.
2. Test a large PDF on a typical Windows machine and watch memory usage during import and reopening.
3. Add an explicit export/backup command and a safe migration path for any earlier browser-local Study Lab data.
4. Add optional Google Drive import/synchronisation only after local library reliability is established.
5. Add account sign-in and privacy-preserving usage analytics as a separate, optional product service.

## Portability rules

- React components must remain independent of platform-specific paths.
- Native filesystem operations stay behind Tauri commands.
- Use user-selected directories; never hard-code Windows paths.
- Keep sidecar JSON data schemas platform-neutral.
- Preserve responsive CSS and test window sizing, display scaling, and embedded WebView rendering on each supported OS.
