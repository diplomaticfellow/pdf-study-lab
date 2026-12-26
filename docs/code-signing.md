# Windows distribution, code signing and SmartScreen

## Why Windows displays "Unknown publisher"

The current NSIS and MSI installers are unsigned. Windows therefore cannot display a verified publisher. This is not a malware verdict, but users may see a serious SmartScreen prompt and some Windows 11 devices with Smart App Control may block the installer outright.

## The two legitimate first-release routes

### Route A — Microsoft Store (recommended, no signing-certificate purchase)

Publish Shihab as an MSIX package through the Microsoft Store. Microsoft re-signs accepted MSIX submissions with its own trusted certificate. Users install Shihab from the Store without a browser-download SmartScreen warning, and Store distribution includes hosting and update delivery. A Microsoft Store developer account is currently free. Select an Individual account for a personal/hobby publication; select a Company account when the app is distributed as part of a business or profession.

Shihab bundles NSIS and MSI with Tauri and now has a WinApp CLI MSIX packager. The reserved Store name is **Shihab Study**. The package identity, publisher distinguished name and publisher display name supplied by Partner Center are configured in `scripts/package-msix.ps1`. The Store-submission mode always uses those exact values and rejects conflicting environment overrides. Windows CI has already smoke-tested the MSIX packaging path with a development certificate; a Store-submission package still needs to be generated and installed/validated on a clean Windows machine before certification.

Microsoft's official Tauri + WinApp CLI guide: https://learn.microsoft.com/en-us/windows/apps/dev-tools/winapp-cli/guides/tauri

### Route B — Direct GitHub download (paid signing identity)

For direct NSIS/MSI distribution, obtain a trusted OV code-signing certificate from a CA such as DigiCert or Sectigo. Microsoft's current overview gives a typical range of USD 150–300/year. The issuing CA verifies a legally registered organization and requires the signing private key to be protected by a compliant hardware security module or token. The provider must confirm eligibility and its supported signing integration.

Azure Artifact Signing is **not available to an individual developer in India**. Microsoft currently limits public-trust individual accounts to the United States and Canada, and public-trust organizations to the US, Canada, EU and UK. Do not create Azure Artifact Signing resources for this Indian individual account.

Even a validly signed first release may still show a SmartScreen warning while its publisher/file reputation is new. Use the same certificate for every release; there is no longer an EV instant-reputation bypass.

## Current release-workflow behaviour

The tag workflow builds the executable, NSIS and MSI and creates a **draft** GitHub Release. It explicitly labels the assets as unsigned test builds. Do not publish the draft as a public release while these direct-download installers remain unsigned.

## References

- Microsoft SmartScreen reputation: https://learn.microsoft.com/en-us/windows/apps/package-and-deploy/smartscreen-reputation
- Microsoft code-signing choices: https://learn.microsoft.com/en-us/windows/apps/package-and-deploy/code-signing-options
- Microsoft Store app publishing: https://learn.microsoft.com/en-us/windows/apps/package-and-deploy/publish-first-app
- Tauri Windows signing: https://v2.tauri.app/distribute/sign/windows/
