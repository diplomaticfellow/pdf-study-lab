# Shihab v1 architecture

This document describes the application that is currently in the repository. It is not a roadmap or a claim that the outstanding acceptance tests have passed.

## Product

- **Product:** Shihab (شهاب).
- **Application:** Windows desktop, built with Tauri 2, React, TypeScript, and Rust.
- **Version:** 1.0.0 release candidate.
- **Website:** a separate static product website under `website/`. It is not a browser-based version of the application.
- The desktop application does not require a Shihab-hosted service for ordinary local use.

## Application structure

- `src/App.tsx` coordinates the library, reader, notes, storage, and Knowledge workspace.
- `src/StartupRouter.tsx` controls onboarding, the branded splash screen, and workspace entry.
- `src/components/` contains the PDF reader, rich-text editor, graph, dialogs, and language switcher.
- `src/utils/` contains library persistence, PDF helpers, folders, notes, search, references, preferences, and startup configuration.
- `src-tauri/src/` contains the native Rust library and Drive synchronization implementation.

## Library and user data

- A first-time user chooses a local library folder during onboarding or explicitly connects Google Drive.
- Local storage is account-free. The app stores the library in the location selected by the user; application setup preferences live separately in per-user application data.
- The installer does not contain the user's PDFs, annotations, pins, notes, or library folders. A fresh user starts with an empty library.
- Updates and reinstallations do not automatically remove an existing user-selected library. Users should export a backup before manually changing or removing it.
- The repository includes an automated bundle guard to prevent personal PDF files from being added to application assets.

## PDF handling

- Original PDFs are the canonical files and are retained unchanged.
- The reader opens originals through byte-range reads and a virtualised continuous-page view.
- A rasterised compatibility reading copy is generated only when the original cannot be opened or read reliably by the reader. It never replaces the original.
- The ordinary reader path does not need to materialise every PDF into application memory at library startup.
- Magnification is controlled through the reader's explicit zoom buttons. Mouse-wheel and touchpad scrolling navigate pages; pinch/gesture zoom is intentionally unsupported.

## Study and Knowledge features

- PDF annotations include highlights, underlines, brackets, revision symbols, text, and image annotations.
- Numbered pins are anchored to PDF page positions and can contain rich study notes.
- Standalone notes can link to PDFs, pages, pins, and other notes.
- Tags, wikilinks, backlinks, and the Knowledge graph connect related study material.
- The Knowledge workspace contains Tags & backlinks, Graph view, and Notes. A separate Revision dashboard is not part of v1.
- Global search covers PDF filenames, standalone notes, numbered pin notes, annotations, and tags. It does not currently index the printed text of PDF pages.
- PDF and standalone-note folders are separate, nested collections. Items have one folder assignment and can remain Unfiled.
- Library backups can include PDFs and study data; standalone notes can also be exported as Markdown.

## Storage and Google Drive

### Local mode

- Local mode is the default and does not require an account or sign-in.
- Documents and study data remain in the user's selected library folder.
- The user can work offline after installation.

### Optional Drive mode

- Google sign-in occurs only when the user chooses Google Drive or explicitly enables Drive backup.
- The application uses the installed-app OAuth flow with a loopback callback, state validation, PKCE, the `drive.file` scope, and standard identity scopes.
- Shihab does not request Gmail or mailbox scopes.
- Drive is the user's storage, not a Shihab-hosted document service.
- The local cache remains usable offline. The sync engine uses immutable objects and revision events, content hashes, resumable uploads, deletion tombstones, and conflict preservation.
- Readable Drive copies are maintained under Books, Notes, and Study Notes. The internal `_objects` and `_events` store remains authoritative.

The implementation is present, but live-account acceptance is still required for token refresh/revocation, multi-device sync, offline edits, simultaneous changes, deletion propagation, and conflict resolution. See [Google Drive setup](google-drive-setup.md).

## Privacy and analytics

- There is no central Shihab user-account database for local users.
- The desktop app does not send mandatory usage telemetry, heartbeats, reading activity, document content, filenames, notes, or annotations to Shihab.
- No Gmail access is requested.
- GitHub Release asset download counts and repository traffic are aggregate indicators, not unique people, installations, or active devices.
- The static website is separate from the desktop library and does not receive PDFs or study data.

See [PRIVACY.md](../PRIVACY.md) and [usage analytics](usage-analytics.md).

## Build and release

- Node.js 24 and Rust stable are used by the build.
- GitHub Actions checks the frontend build and tests, Rust tests, Windows executable/NSIS/MSI packaging, and Store MSIX packaging.
- The CI Store-submission MSIX is unsigned and intended for Partner Center. The separate development-signed MSIX is for local smoke testing only.
- The NSIS and MSI test installers are currently unsigned and may trigger Windows publisher/SmartScreen warnings.
- Automated CI does not replace physical Windows install/upgrade/uninstall, display scaling, PDF, backup, offline, and Google Drive acceptance tests.

See the [release checklist](release-checklist.md), [Windows QA checklist](windows-qa-checklist.md), [code-signing notes](code-signing.md), and [Microsoft Store packaging](microsoft-store.md).

## Release scope

The v1 release focuses on PDF reading, annotations, numbered pins, standalone notes, folders, tags, backlinks, the knowledge graph, search, and portable backup/restore.

A separate Revision dashboard, OCR, spaced repetition, EPUB import, hosted Shihab document storage, and mandatory analytics are not part of v1.
