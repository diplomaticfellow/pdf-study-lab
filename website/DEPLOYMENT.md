# Cloudflare Pages deployment

The Shihab website is a static Cloudflare Pages project connected to this GitHub repository. The desktop application is not deployed to Pages.

## Production project

| Setting | Value |
| --- | --- |
| Cloudflare Pages project | `shihab-study` |
| Public hostname | `shihab-study.pages.dev` |
| Git repository | `diplomaticfellow/Shihab-release` |
| Production branch | `main` |
| Framework preset | None |
| Repository root directory | `/` |
| Build command | `exit 0` |
| Build output directory | `website` |
| Included build paths | `website/*` |
| Environment variables | None |

The website uses plain HTML and CSS. There is no Vite build for the website and no Node dependency installation is needed. The root `index.html` for publication is `website/index.html`.

Only changes under `website/` should trigger a website deployment. Changes to the desktop application, its Rust backend, or the user's library do not belong in the website output.

## Verify a deployment

After a website change reaches `main`:

1. Open the Cloudflare Pages project and confirm the deployment is associated with the expected `main` commit.
2. Wait for the queued, initialize, clone, build, and deploy stages to report success.
3. Open https://shihab-study.pages.dev and check the homepage, logo, mobile layout, and navigation.
4. Open https://shihab-study.pages.dev/privacy.html and compare its statements against the actual application and storage configuration.
5. Open an unknown path and confirm the branded 404 page appears.
6. Inspect the response headers and confirm the rules in `_headers` are active.
7. Confirm the site's GitHub Releases and Issues links point to the correct repository.

## Release hygiene

- Keep website deployment independent from the Windows desktop build.
- Do not upload user PDFs, sample libraries, backups, credentials, or build artifacts to the website.
- Keep the website download link pointed at a verified public GitHub Release. Do not publish an unsigned test artifact as a public installer.
- Re-review `privacy.html` whenever application storage or website analytics changes.
- Add a custom domain only after selecting it and completing DNS/ownership verification.
