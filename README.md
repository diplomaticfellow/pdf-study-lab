# Shihab

**A focused Windows workspace for reading PDFs, annotating books, and connecting what you learn.**

![Shihab logo](public/favicon/logo.png)

[![Shihab CI](https://github.com/diplomaticfellow/Shihab-release/actions/workflows/build.yml/badge.svg?branch=main)](https://github.com/diplomaticfellow/Shihab-release/actions/workflows/build.yml)
[Website](https://shihab-study.pages.dev) · [Privacy policy](PRIVACY.md) · [Report an issue](https://github.com/diplomaticfellow/Shihab-release/issues)

Shihab (شهاب) is a **Windows desktop application** for serious reading and study. It combines a PDF library, page-level annotations, numbered study pins, standalone notes, tags, backlinks, and a knowledge graph in one local-first workspace.

Shihab is not a browser-based PDF application. The website in `website/` is a separate, static product website.

## Project status

**Version 1.0.0 — external-testing release candidate.**

The current `main` branch contains the latest Windows desktop application. Automated frontend, Rust, Windows installer, and Microsoft Store packaging checks have passed on the current candidate. Physical Windows acceptance testing and live Google Drive multi-device testing are still required before a public release.

There is no published public installer release yet. CI installer artifacts are temporary test builds:

- The NSIS and MSI installers are currently unsigned. Windows may display an unknown-publisher or SmartScreen warning.
- The Store-submission MSIX is unsigned and is intended for Partner Center submission, not direct installation.
- The development-signed MSIX is for local smoke testing only. Do not distribute it.

See the [release checklist](docs/release-checklist.md), [Windows QA checklist](docs/windows-qa-checklist.md), and [code-signing notes](docs/code-signing.md).

## What Shihab does

### Read and annotate PDFs

- Import PDF books into a library you control.
- Organise books in nested folders and find them by filename.
- Read long documents in a continuous, virtualised reader.
- Preserve the original PDF. A rasterised compatibility copy is created only when the reader cannot use the original.
- Add highlights, underlines, brackets, revision symbols, text annotations, and image annotations.
- Place numbered pins on pages and attach formatted study notes to each pin.
- Adjust PDF magnification with the reader's explicit zoom controls. Mouse-wheel and touchpad scrolling navigate the document; gesture-based pinch zoom is not supported.

### Build connected study notes

- Create standalone notes as well as notes attached to numbered pins.
- Use `#tags` to organise concepts.
- Link notes with `[[wikilinks]]` and reference numbered pins with `@`.
- Follow backlinks and explore relationships in the interactive knowledge graph.
- Keep PDF folders and standalone-note folders separate, with nested folders and an Unfiled view.

The Knowledge workspace in v1 contains **Tags & backlinks**, **Graph view**, and **Notes**. A separate Revision dashboard is not part of v1.

### Search and export

- Open global search with `Ctrl+K`.
- Search PDF filenames, standalone notes, numbered pin notes, PDF annotations, and tags.
- Printed text inside PDF pages is not currently indexed.
- Export a portable backup of the library and restore it later.
- Export standalone notes as Markdown.
- Customise PDF tool shortcuts in the reader.

### English and Arabic

Shihab includes English and Arabic interface languages, with right-to-left layout support for Arabic.

## A fresh installation

On first launch, a new user sees:

1. **Onboarding:** choose English or Arabic and select a local library folder, or connect Google Drive if they explicitly want Drive storage.
2. **Shihab splash:** the application prepares the workspace.
3. **Library:** the user starts with an empty library and imports their own PDFs or creates their own notes.

Shihab does not ship with a preloaded library or sample PDFs. Your PDFs, annotations, pins, notes, and folder structure are user data stored separately from the application files. Installing Shihab on another Windows account or computer does not copy your personal library.

Reinstalling or updating on the same Windows account does not automatically erase the existing library. Keep a portable backup before changing or removing a library folder.

## Storage and privacy

Shihab offers two storage modes:

**Local library (default)**

- Stores PDFs and study data in a folder selected by the user.
- Requires no Shihab account, Google sign-in, or internet connection for normal local study.
- Keeps the user's library under their control.

**Optional Google Drive**

- Google sign-in is requested only when the user chooses Google Drive.
- Uses the user's own Google account and the narrow `drive.file` permission, plus standard identity scopes.
- Keeps a local offline cache and synchronises the user's library between their own devices.
- Preserves conflicting versions rather than silently overwriting them.
- Also maintains readable Drive copies in Books, Notes, and Study Notes folders.

The application does not operate a Shihab-hosted library, central Shihab user-account database, or mandatory in-app telemetry service. It does not request Gmail access. GitHub release-download counts and repository traffic are aggregate indicators, not unique-user or active-installation counts.

Live Google sign-in, token refresh/revocation, and two-device conflict scenarios still require final acceptance testing. Read the [Google Drive setup and test notes](docs/google-drive-setup.md) and [privacy policy](PRIVACY.md).

## Run Shihab from source

Shihab's supported product runtime is the Windows desktop application.

### Requirements

- Windows 10 or Windows 11
- Node.js 24 (the required version is recorded in `.nvmrc`)
- Rust stable toolchain
- Microsoft C++ Build Tools with the MSVC toolchain
- Microsoft Edge WebView2 Runtime

### Install dependencies and run the desktop app

Open PowerShell in the repository root:

```powershell
npm ci
npm run desktop:dev
```

### Build Windows installers

```powershell
npm run desktop:build -- --bundles nsis,msi
```

The executable and NSIS/MSI bundles are written under `src-tauri/target/release/`.

### Build a Microsoft Store MSIX

Install Microsoft's WinApp CLI on Windows:

```powershell
winget install Microsoft.winappcli --source winget
```

For a locally installable development-signed smoke package:

```powershell
npm run desktop:msix
```

For an unsigned package prepared for Microsoft Store submission:

```powershell
npm run desktop:msix:store
```

The Store package uses the reserved **Shihab Study** Store identity. Microsoft applies its production signature after Store certification. Never distribute the development-signed package as a public installer. See [Microsoft Store packaging](docs/microsoft-store.md).

### Run automated checks

```powershell
npm run build
npm test
cargo test --locked --manifest-path src-tauri/Cargo.toml
npm run benchmark:library
```

Automated checks are necessary, but they do not replace installation, upgrade, uninstall, PDF, display-scaling, offline, and real-account tests on physical Windows devices.

## Repository structure

The repository keeps application code, native code, tests, documentation, and website files separate. Conventional GitHub files such as `README.md`, `CONTRIBUTING.md`, `SECURITY.md`, and `PRIVACY.md` remain at the root so GitHub can recognise them.

| Directory or file | Purpose |
| --- | --- |
| `.github/workflows/` | Main CI, Windows test-release packaging, and release-download snapshots |
| `src/` | React application, PDF reader, Knowledge workspace, UI components, and client-side utilities |
| `src-tauri/` | Tauri configuration and Rust backend for the Windows desktop application |
| `public/` | Application branding and static assets; no personal PDF library |
| `scripts/` | Build helpers, PDF.js asset preparation, library guard, benchmark, and MSIX packaging |
| `tests/` | Automated frontend, storage, PDF, Knowledge, startup, packaging, and regression tests |
| `docs/` | Architecture, setup, privacy/metrics, QA, and release documentation |
| `website/` | Separate static product website; it does not host the desktop application or user libraries |
| `analytics/` | Aggregate GitHub Release asset-download snapshots only |

## Documentation

Start with the [documentation index](docs/README.md).

| Topic | Document |
| --- | --- |
| Architecture and implemented v1 behaviour | [Production architecture](docs/production-architecture.md) |
| Google Drive configuration and acceptance tests | [Google Drive setup](docs/google-drive-setup.md) |
| Data collection and aggregate metrics | [Usage analytics](docs/usage-analytics.md) |
| Windows installation and Store distribution | [Code signing](docs/code-signing.md) · [Microsoft Store](docs/microsoft-store.md) |
| Release readiness | [Release checklist](docs/release-checklist.md) |
| Physical Windows testing | [Windows QA checklist](docs/windows-qa-checklist.md) |
| Microsoft Store listing draft | [Store listing](docs/store-listing.md) |
| Library scale benchmark | [Benchmark notes](docs/v1-scale-benchmark.md) |
| Static website | [Website README](website/README.md) · [Deployment notes](website/DEPLOYMENT.md) |

## Support and contributions

- **Bug reports and product feedback:** [GitHub Issues](https://github.com/diplomaticfellow/Shihab-release/issues)
- **Contribution guidance:** [CONTRIBUTING.md](CONTRIBUTING.md)
- **Security reporting:** [SECURITY.md](SECURITY.md)
- **Privacy:** [PRIVACY.md](PRIVACY.md)

## Licence

A software licence has not yet been selected or added. The repository is publicly readable, but public visibility alone does not grant permission to reuse, modify, or redistribute the source. A licence must be chosen before the project can accurately be described as open source.
