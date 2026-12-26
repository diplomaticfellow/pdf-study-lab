# Contributing

Shihab is preparing its first public Windows desktop release. Keep changes focused on the existing local-first PDF study workflow.

## Development environment

- Node.js 24 (see `.nvmrc`).
- Windows 10 or 11 for native desktop development.
- Rust stable, the MSVC toolchain and Microsoft C++ Build Tools for Tauri.
- Microsoft Edge WebView2 Runtime.

## Setup

```bash
npm ci
npm run dev
```

To run the native Windows application:

```bash
npm run desktop:dev
```

## Validation

Before submitting a change, run:

```bash
npm run build
npm test
```

For native changes, also run:

```bash
cargo test --locked --manifest-path src-tauri/Cargo.toml
npm run desktop:build -- --bundles nsis,msi
```

## Pull requests

- Explain the user-visible behaviour being changed.
- Include the affected platform and how it was tested.
- Do not commit PDFs, library exports, credentials, API keys or user data.
- Keep changes compatible with a local-only library; do not introduce a server dependency without an explicit product decision.
- Do not describe a feature as tested on Windows unless it was installed and exercised on Windows.
