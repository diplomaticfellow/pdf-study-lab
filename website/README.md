# Shihab public website

This directory contains Shihab's **static product website**. It is separate from the Tauri desktop application and is not a browser-based PDF reader. The website does not receive or store users' PDFs, annotations, pins, notes, or library data.

## Pages and assets

- `index.html` — product overview and feature summary.
- `privacy.html` — website and application privacy statement.
- `404.html` — branded not-found page.
- `robots.txt` — crawler policy.
- `styles.css` — responsive dark/crimson styling.
- `assets/shihab-logo.png` — Shihab branding.
- `_headers` — static response security headers.

## Public site

The current Pages project used for the public site is:

- **URL:** https://shihab-study.pages.dev
- **Privacy page:** https://shihab-study.pages.dev/privacy.html
- **Host:** Cloudflare Pages
- **Repository source:** `website/` on the `main` branch

The website is informational only. It does not provide a hosted application or user-library storage.

## Deployment

The site is plain HTML and CSS; it does not need a framework build or dependency installation. See [DEPLOYMENT.md](DEPLOYMENT.md) for the Cloudflare Pages settings and release checks.

Before announcing a public desktop release, review the website wording against the exact shipped application, confirm that the privacy page reflects the production Google Drive configuration, and test the homepage, privacy page, not-found page, mobile layout, and response headers.
