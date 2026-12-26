# Microsoft Store MSIX packaging

## Why this route

Microsoft Store MSIX submissions are re-signed by Microsoft after certification. This is the no-purchase certificate route and avoids the browser-download SmartScreen warning for Store installs. The Microsoft Store developer account is currently free. Use an Individual account only if publishing as a personal/hobby project; use a Company account if Shihab is being distributed in connection with a business or profession.

Official references:
- [Publish your first Windows app](https://learn.microsoft.com/en-us/windows/apps/package-and-deploy/publish-first-app)
- [Using WinApp CLI with Tauri](https://learn.microsoft.com/en-us/windows/apps/dev-tools/winapp-cli/guides/tauri)
- [Open a Microsoft Store developer account](https://learn.microsoft.com/en-in/windows/apps/publish/partner-center/open-a-developer-account)

## One-time Partner Center setup

1. Register a Windows developer account in Partner Center and complete identity verification. Microsoft's current onboarding flow lists no registration fee for Individual or Company accounts.
2. Choose the account type carefully: use Individual only when publishing in your own capacity, and Company when publishing as a registered legal business. Microsoft says an Individual account cannot later be converted to a Company account. Choose the correct country/region; Microsoft says it cannot be changed after registration.
3. Create a new app submission and reserve the display name **Shihab Study**. The name must be available; Microsoft allows name reservations up to three months before submission, so do this when the website and package are close to ready.
4. Open the app's Product identity page and confirm these values match exactly:

| Partner Center field | Exact value |
|---|---|
| Package/Identity Name | `DanialJeelani.ShihabStudy` |
| Publisher | `CN=2E4691EB-5CAE-4E18-919E-1AB6C3333D44` |
| Publisher Display Name | `Danial Jeelani` |
| Reserved Store display name | `Shihab Study` |

These values are already configured in `scripts/package-msix.ps1`. Store-submission builds always use the built-in values and reject conflicting environment-variable overrides. You do not need to copy them into your shell.

The MSIX manifest uses **Shihab Study** for the package display-name fields because that is the reserved Store name. The app itself remains branded **Shihab** in its own interface and on the website. Microsoft requires the manifest identity and publisher values to match Partner Center exactly, and the manifest display name to match the name reserved in the Store.

## Local package test

Install Microsoft WinApp CLI on Windows:

```powershell
winget install Microsoft.winappcli --source winget
```

The repository's Windows CI pins the stable **WinApp CLI v0.9.0** release. The unsigned Store build uses `winapp pack --no-sign .\\dist`; older pinned CLI builds did not recognize this Store-submission option and treated it as an input directory.

For a local test only, you may override the built-in production values with a temporary package identity such as `ShihabDevPackage`, publisher `CN=Shihab Development` and display name `Shihab Development`. Build and create a locally installable development package:

```powershell
$env:SHIHAB_MSIX_IDENTITY_NAME = "ShihabDevPackage"
$env:SHIHAB_MSIX_PUBLISHER = "CN=Shihab Development"
$env:SHIHAB_MSIX_PUBLISHER_DISPLAY_NAME = "Shihab Development"
npm run desktop:msix
```

This creates `artifacts/msix/*.msix` and a self-signed `devcert.pfx`. Trust that certificate only on the local test machine using `winapp cert install .\\artifacts\\msix\\devcert.pfx`. Do not distribute the development package or certificate publicly.

## Store-submission package

The real Partner Center identity is already configured in the packaging script. Run:

```powershell
npm run desktop:msix:store
```

This creates an explicitly unsigned MSIX without the local development certificate, using the reserved Shihab Study identity, suitable for the Partner Center Store-submission flow. Microsoft applies its production signature after certification. Review the generated manifest before submission, complete the listing and screenshots, and request the required `runFullTrust` capability with an explanation that Shihab is a Tauri desktop application.

## Important

- The package is x64, matching the current Windows release target.
- The published privacy policy URL for the current Pages site is https://shihab-study.pages.dev/privacy.html. Re-verify it immediately before Store submission.
- Each Store update must use a version higher than the previously submitted package. The script converts the Tauri three-part version to the four-part Windows package version.
- A Store identity is a one-time value; do not rename or reuse another publisher's package identity.
- This does not sign the separate NSIS or MSI installers. Direct downloads still require a compliant OV signing identity and protected signing service.
