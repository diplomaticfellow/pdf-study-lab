import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL("../" + path, import.meta.url), "utf8");

test("npm package and lockfile share the Shihab identity", () => {
  const pkg = JSON.parse(read("package.json"));
  const lock = JSON.parse(read("package-lock.json"));
  assert.equal(pkg.name, "shihab");
  assert.equal(lock.name, pkg.name);
  assert.equal(lock.packages[""].name, pkg.name);
  assert.match(pkg.scripts["icons:generate"], /tauri icon public\/favicon\/logo\.png/);
  assert.match(pkg.scripts["desktop:build"], /icons:generate/);
  assert.match(pkg.scripts["desktop:msix"], /package-msix\.ps1/);
  assert.match(pkg.scripts["desktop:msix:store"], /-StoreSubmission/);
});

test("Microsoft Store MSIX packaging requires the reserved Partner Center identity", () => {
  const script = read("scripts/package-msix.ps1");
  assert.match(script, /SHIHAB_MSIX_IDENTITY_NAME/);
  assert.match(script, /SHIHAB_MSIX_PUBLISHER/);
  assert.match(script, /SHIHAB_MSIX_PUBLISHER_DISPLAY_NAME/);
  assert.match(script, /Package\.appxmanifest/);
  assert.match(script, /Join-Path \$distRoot "Assets"/);
  assert.match(script, /Join-Path \$distRoot "Package\.appxmanifest"/);
  assert.match(script, /winapp pack/);
  assert.match(script, /winapp pack --no-sign/);
  assert.match(script, /DanialJeelani\.ShihabStudy/);
  assert.match(script, /CN=2E4691EB-5CAE-4E18-919E-1AB6C3333D44/);
  assert.match(script, /Danial Jeelani/);
  assert.match(script, /Shihab Study/);
  assert.match(script, /cert generate --manifest/);
  assert.match(script, /public\/favicon\/logo\.png/);
  assert.match(script, /\[switch\]\$StoreSubmission/);
  assert.match(script, /devcert\.pfx/);
});

test("the native executable and Tauri entry point are branded Shihab", () => {
  const cargo = read("src-tauri/Cargo.toml");
  const main = read("src-tauri/src/main.rs");
  const config = JSON.parse(read("src-tauri/tauri.conf.json"));
  assert.match(cargo, /^name = "shihab"$/m);
  assert.match(cargo, /^name = "shihab_lib"$/m);
  assert.match(main, /shihab_lib::run\(\)/);
  assert.equal(config.productName, "Shihab");
  // Keep this ID stable to retain the existing per-user library preference.
  assert.equal(config.identifier, "com.studylab.desktop");
});

test("build workflow validates the app binary while public tag releases attach one NSIS setup installer", () => {
  const build = read(".github/workflows/build.yml");
  const release = read(".github/workflows/release.yml");
  assert.match(build, /npm ci/);
  assert.match(build, /cargo test --locked --manifest-path src-tauri\/Cargo\.toml/);
  assert.match(build, /shihab\.exe/);
  assert.match(release, /npm ci/);
  assert.match(release, /cargo test --locked --manifest-path src-tauri\/Cargo\.toml/);
  assert.match(release, /--bundles nsis/);
  assert.match(release, /bundle\/nsis/);
  assert.match(release, /\$assets = @\(\$installers\[0\]\.FullName\)/);
  assert.doesNotMatch(release, /src-tauri\/target\/release\/shihab\.exe/);
  assert.doesNotMatch(release, /bundle\/msi/);
});

test("gesture-based zoom is removed while explicit PDF toolbar zoom remains", () => {
  const app = read("src/App.tsx");
  const reader = read("src/components/PDFReader.tsx");
  const native = read("src-tauri/src/lib.rs");
  const styles = read("src/styles.css");
  assert.match(app, /blockApplicationZoomShortcuts/);
  assert.doesNotMatch(app + reader, /shihab:ctrl-wheel-zoom|touchPointersRef|pinchGestureRef|handleReaderPointerDownCapture|suppressPinchClick|pinchZoom/);
  assert.match(reader, /onClick=\{\(\) => adjustZoom\(-\.1\)\}/);
  assert.match(reader, /onClick=\{\(\) => adjustZoom\(\.1\)\}/);
  assert.match(native, /SetIsZoomControlEnabled\(false\)/);
  assert.match(native, /SetIsPinchZoomEnabled\(false\)/);
  assert.doesNotMatch(styles, /\.reader-scroll\s*\{\s*touch-action:\s*pan-y/);
  assert.match(styles, /\.reader-page-frame\s*\{[^}]*touch-action:\s*pan-y/);
  assert.match(styles, /\.reader-page-frame\.page-placement-mode\s*\{\s*touch-action:\s*none/);
});

test("folder management uses in-app dialogs rather than native prompt and confirm popups", () => {
  const app = read("src/App.tsx");
  const styles = read("src/styles.css");
  assert.match(app, /folder-action-dialog/);
  assert.match(app, /commitFolderDialog/);
  const folderHandlers = app.slice(app.indexOf("const createPdfFolder"), app.indexOf("const moveNoteToFolder"));
  assert.doesNotMatch(folderHandlers, /window\.(?:prompt|confirm)\(/);
  assert.match(styles, /\.folder-action-dialog/);
});

test("release workflows use Node 24 actions and the built-in GitHub CLI", () => {
  const build = read(".github/workflows/build.yml");
  const release = read(".github/workflows/release.yml");
  const snapshots = read(".github/workflows/release-download-snapshots.yml");
  for (const workflow of [build, release, snapshots]) {
    assert.match(workflow, /actions\/checkout@v7/);
    assert.doesNotMatch(workflow, /actions\/checkout@v[456]/);
    assert.doesNotMatch(workflow, /actions\/setup-node@v[456]/);
    assert.doesNotMatch(workflow, /actions\/upload-artifact@v[456]/);
  }
  assert.match(build, /actions\/setup-node@v7/);
  assert.match(build, /Validate Microsoft Store MSIX packaging script syntax/);
  assert.match(build, /Parser\]::ParseFile/);
  assert.match(build, /microsoft\/setup-WinAppCli@v0\.3\.0/);
  assert.match(build, /version: v0\.9\.0/);
  assert.match(build, /WINAPP_CLI_TELEMETRY_OPTOUT: '1'/);
  assert.match(build, /Build and verify the unsigned Store-submission MSIX/);
  assert.match(build, /Upload the unsigned Store-submission MSIX/);
  assert.match(build, /DanialJeelani\.ShihabStudy/);
  assert.match(build, /2E4691EB-5CAE-4E18-919E-1AB6C3333D44/);
  assert.match(build, /PublisherDisplayName/);
  assert.match(build, /Build a development-signed Microsoft Store MSIX smoke package/);
  assert.match(build, /scripts\/package-msix\.ps1/);
  assert.match(build, /actions\/upload-artifact@v7/);
  assert.match(release, /"release", "create"/);
  assert.match(release, /"--verify-tag"/);
  assert.match(release, /"--draft"/);
  assert.match(release, /persist-credentials: false/);
  assert.match(release, /TEST BUILD — NOT SIGNED/);
  assert.match(release, /SHIHAB_GOOGLE_OAUTH_CLIENT_SECRET/);
  assert.doesNotMatch(release, /azure\/artifact-signing|SHIHAB_AZURE_CLIENT_ID|Missing signing configuration/);
  assert.doesNotMatch(release, /softprops\/action-gh-release/);
});

test("the Rust dependency lockfile is committed and enforced in CI and release builds", () => {
  const cargoLock = read("src-tauri/Cargo.lock");
  const build = read(".github/workflows/build.yml");
  const release = read(".github/workflows/release.yml");
  assert.match(cargoLock, /^version = 4$/m);
  assert.match(cargoLock, /\[\[package\]\]\nname = "shihab"\nversion = "1.0.0"/);
  assert.ok(build.includes("cargo test --locked --manifest-path src-tauri/Cargo.toml"));
  assert.ok(release.includes("cargo test --locked --manifest-path src-tauri/Cargo.toml"));
  assert.doesNotMatch(build, /cargo generate-lockfile/);
  assert.doesNotMatch(build, /commit-rust-lockfile/);
});
