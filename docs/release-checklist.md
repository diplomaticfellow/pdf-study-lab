# First-release checklist

This checklist tracks actual release blockers for the Windows-first Shihab desktop application. A checked item means the implementation or decision is complete; physical Windows acceptance is recorded separately.

## Product decisions

- [x] Product name: Shihab (شهاب).
- [x] Initial launch platform: Windows desktop only.
- [x] Existing Shihab logo, dark/crimson visual identity and Library dashboard direction are selected. Preserve the approved opening screen; do not redesign it during release hardening.
- [x] Local library mode is account-free and stores data in a folder controlled by the user.
- [x] Optional Google Drive storage is approved; Google sign-in is required only for users who choose that storage mode.
- [x] No central Shihab user database, mandatory telemetry, paid backend, automatic billing or paid fallback.
- [ ] Final open-source licence / source publication decision.
- [x] Tag-triggered GitHub workflow builds the Windows executable, NSIS and MSI and creates a clearly labelled unsigned draft release.
- [ ] Do not publish direct-download NSIS/MSI until a compliant OV code-signing identity and protected signing service are configured, or until the Microsoft Store MSIX route is ready.
- [x] Add a reproducible WinApp CLI MSIX packaging script that generates package manifest/assets from the official Shihab logo and uses the exact reserved Partner Center identity for Shihab Study.
- [x] Add a local self-signed MSIX test mode and a separate Store-submission package mode.
- [x] Windows CI parses the PowerShell packager and creates a development-signed MSIX smoke package using Microsoft's WinApp CLI.
- [x] Windows CI also builds an unsigned Store-submission MSIX, verifies its packed manifest against the exact Partner Center identity, and uploads it as a separate 30-day artifact.
- [x] Pin WinApp CLI v0.9.0 for Store packaging and opt out of the packaging tool's own CI telemetry.
- [x] CI publishes the development MSIX smoke package as a separate short-lived artifact (certificate is not included).
- [x] Create the Individual Microsoft Store developer account, reserve the Store name Shihab Study and record its exact package identity and publisher values.
- [ ] Generate the Store-submission MSIX using the reserved identity, install-test it on a clean Windows machine and submit it for certification.
- [x] Support and feedback channel: GitHub Issues.
- [x] Connect Cloudflare Pages to GitHub and publish the static product website at https://shihab-study.pages.dev. A custom domain is optional for the first release.
- [ ] Final distribution and monetisation policy.

## Engineering and release

- [x] Tauri 2 desktop wrapper and native local library persistence.
- [x] Preserve original PDFs; create an image-based compatibility reading copy only when the range-based reader cannot open the original.
- [x] Range-based PDF opening and virtualized long-document reader.
- [x] Multi-file PDF selection and sequential bounded import.
- [x] Native PDF upload now uses raw binary IPC rather than JSON number arrays.
- [x] PDF magnification is controlled by the reader's explicit minus/plus toolbar buttons; browser gesture zoom is disabled.
- [x] Nested PDF folders and separate nested standalone-note folders.
- [x] Single-folder membership, Unfiled state, move/rename/delete actions and folder-safe deletion semantics.
- [x] In-app create/rename/delete folder dialogs; no native browser prompt popups for folder management.
- [x] Folder trees and assignments included in portable backup/restore.
- [x] Portable library backup/restore and standalone Markdown export.
- [x] NSIS and MSI installer targets declared in Tauri configuration.
- [x] CI workflow builds both Windows installer formats.
- [x] Tag-triggered GitHub release workflow creates a draft release with installers attached.
- [x] Commit the JavaScript dependency lockfile; CI installs exact npm dependencies with `npm ci`.
- [x] Commit `src-tauri/Cargo.lock` and enforce locked Rust dependency resolution with `cargo test --locked` in CI and release builds.
- [x] Implement optional Google Drive OAuth, user-owned Drive folder storage, reconnect/disconnect and conflict-preserving sync.
- [x] Add the Google Desktop OAuth Client ID and inject its client secret through GitHub Actions; CI has produced a Drive-enabled Windows build.
- [ ] Verify Google's OAuth consent-screen state, real-account sign-in, token refresh/revocation and cross-device sync.
- [x] Add a first-run storage comparison that keeps local mode account-free and explains that Drive requires a publisher-configured OAuth build.
- [x] Add a persistent English/Arabic language preference, language switcher on primary navigation screens, and document-level RTL direction support.
- [x] English and Arabic interface dictionaries contain matching keys for all currently defined interface messages.
- [ ] Complete linguistic review and physical RTL layout QA across dialogs, tooltips, reader controls, accessibility labels and error states.
- [x] First-run screen explains local storage and optional Google Drive storage; local-only users can continue without an account or sign-in.
- [x] First-run onboarding supports local storage and optional Google Drive connection; no analytics consent question is presented.
- [x] Completing onboarding shows the branded splash before entering the library; Settings can replay onboarding for testing.
- [x] No in-app analytics or telemetry. GitHub Releases download counts and repository Insights → Traffic are the only aggregate adoption signals.
- [x] Desktop development and release builds regenerate the full application icon set from the existing Shihab logo.
- [ ] Verify the rendered icon in the installer, Start menu shortcut, taskbar and executable properties on Windows.
- [x] Draft static product website, privacy page, deployment notes and security headers in `website/`.
- [x] Publish the static product website at https://shihab-study.pages.dev. A custom domain is optional for the first release; GitHub Issues is the selected support route.
- [ ] Release notes and final licence.

## Physical Windows acceptance

- [ ] Install, upgrade, uninstall and reinstall on real Windows 10/11 machines.
- [ ] Offline startup, WebView2 runtime, display scaling, folder permissions and local persistence.
- [ ] Import one PDF and multiple PDFs; test large books, progress, failure cleanup and original-file preservation.
- [ ] Verify mouse-wheel, touchpad and touchscreen vertical scrolling navigate PDF pages; minus/plus toolbar controls adjust magnification.
- [ ] Verify trackpad pinch and touchscreen pinch do not zoom the PDF or the application.
- [ ] Verify PDF folder navigation, nested folders, move operations and folder deletion.
- [ ] Verify standalone-note folder navigation and folder deletion.
- [ ] Export and restore backups containing nested folders, PDFs, annotations, pins and linked notes.

## First-release scope

The first release focuses on PDF reading, annotations, numbered pins, standalone notes, nested folders, tags, cross-references, the knowledge graph and portable backup/restore.

OCR, spaced repetition, the Library Revision Queue, analytics, EPUB import and hosted Shihab document storage remain outside the first release.
