# Microsoft Store listing — Shihab

**Status:** Draft for Partner Center. Review against the exact build submitted for certification before publishing.

## Microsoft Store display name

Shihab Study

The product brand remains **Shihab** in the application and on the website. The MSIX manifest's package display-name fields must use the reserved Store name **Shihab Study**.

## Short description

Read, annotate and organise PDFs in a private Windows study workspace, with linked notes, numbered page pins and optional Google Drive sync.

(Keep the short description under 270 characters; Microsoft's field limit is 1,000.)

## Full description

Shihab is a Windows desktop workspace for people who study from books and long PDF documents. Read your material, mark important passages, write structured notes and connect ideas across your library without scattering your work across separate tools.

**Read and annotate**
- Open and organise PDF books in a library with nested folders.
- Read long documents in a continuous reader.
- Highlight, underline and mark passages; add text and image annotations.
- Place numbered pins on a page and attach formatted notes to the exact location.
- Adjust reading magnification with the reader's zoom controls.

**Build a connected study archive**
- Create standalone notes as well as notes attached to books.
- Organise ideas with tags and link related notes.
- Follow backlinks and explore connections in a knowledge graph.
- Search notes, annotations and tags across your library. Search does not currently index the printed text inside PDF pages.

**Keep control of your library**
- Use a local library folder on your own computer without creating a Shihab account.
- Keep imported original PDFs unchanged; Shihab stores a separate reading copy.
- Create portable backups when you choose.
- Optionally connect Google Drive to keep a library available across your own devices. Google sign-in is only required when you choose Drive storage.

Shihab includes English and Arabic interface options, including right-to-left Arabic layout.

Shihab is a Windows desktop application, not a web-based PDF service. Local library use does not require a subscription, a Shihab account or an internet connection after installation. Google Drive sync requires an internet connection and your own Google account.

## Product features

Use these as separate Partner Center feature entries (each is under 200 characters):

1. Read and organise PDF books in a nested local library.
2. Highlight, underline and annotate passages in PDFs.
3. Attach numbered pins and formatted notes to page locations.
4. Create standalone notes and connect them with tags and links.
5. Browse backlinks and explore a personal knowledge graph.
6. Search notes, annotations and tags across your library.
7. Create portable backups of your library.
8. Choose local storage or optional Google Drive sync.
9. Use the interface in English or Arabic with RTL layout.

## Search keywords

Suggested terms (maximum seven; each no more than 40 characters):

- PDF reader
- PDF annotation
- study notes
- research notes
- knowledge management
- personal knowledge base
- document library

## Suggested Store metadata

| Field | Draft |
|---|---|
| Category | Productivity (review Education if Partner Center offers a more suitable category) |
| Price | Free |
| In-app purchases | None |
| Advertisements | None |
| Website | https://shihab-study.pages.dev/ |
| Privacy policy | https://shihab-study.pages.dev/privacy.html |
| Support | https://github.com/diplomaticfellow/Shihab-release/issues |
| Release notes | Leave blank for the first submission, as Microsoft instructs. |
| Package identity | `DanialJeelani.ShihabStudy` |
| Publisher | `CN=2E4691EB-5CAE-4E18-919E-1AB6C3333D44` |
| Publisher display name | `Danial Jeelani` |

The published-by identity will be supplied by the Partner Center account. Do not enter a business publisher name under an Individual account. The optional "Developed by" field can be left blank unless a truthful, stable value is chosen.

## Screenshot plan

Capture screenshots from the actual release-candidate Windows build, at a consistent desktop resolution and scale. Do not use the website's CSS concept illustration as an app screenshot.

Recommended sequence:

1. **Library:** the real library screen with a few representative folders and books.
2. **Reading:** a real PDF open in the reader, showing the toolbar and page content.
3. **Annotations:** a page with a highlight, underline or other real annotation and a numbered pin.
4. **Study notes:** a formatted note linked to a book or pin.
5. **Knowledge graph:** a real graph with several linked notes/tags.
6. **Arabic:** the actual interface switched to Arabic, demonstrating RTL layout.

Microsoft requires at least one screenshot and recommends at least four for each supported device type. Keep screenshots genuine, legible and free of personal documents, account details, private filenames or sample content you do not have permission to publish.

## Before submitting

- Confirm every listed feature is present and stable in the exact MSIX build.
- Test the MSIX installation and first launch on a clean Windows account or machine.
- Verify the Store package identity and publisher fields against Partner Center exactly.
- Verify the live website and privacy-policy URLs in a normal browser.
- Confirm the selected category, age rating, system requirements and declared capabilities match the actual app.
- Explain the `runFullTrust` capability as required for the Tauri desktop application, using Microsoft's current submission guidance.
- Do not submit until the Windows acceptance checklist and Google Drive tests are complete.
