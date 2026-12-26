[CmdletBinding()]
param(
    [switch]$StoreSubmission
)

$ErrorActionPreference = "Stop"

function Get-IdentityValue([string]$Name, [string]$DefaultValue) {
    $value = [Environment]::GetEnvironmentVariable($Name)
    if ([string]::IsNullOrWhiteSpace($value)) {
        return $DefaultValue
    }
    return $value.Trim()
}

function ConvertTo-AppxVersion([string]$Version) {
    $parts = @($Version.Split("."))
    if ($parts.Count -gt 4 -or $parts.Count -lt 1) {
        throw "Tauri version '$Version' cannot be converted to a four-part MSIX version."
    }
    foreach ($part in $parts) {
        if ($part -notmatch '^\d+$' -or [int]$part -gt 65535) {
            throw "Tauri version '$Version' contains an invalid MSIX version component."
        }
    }
    while ($parts.Count -lt 4) { $parts += "0" }
    return ($parts -join ".")
}

function Write-LogoAsset(
    [System.Drawing.Image]$Source,
    [string]$OutputPath,
    [int]$Width,
    [int]$Height,
    [double]$MaximumFill
) {
    $bitmap = New-Object System.Drawing.Bitmap($Width, $Height, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
    try {
        $graphics.Clear([System.Drawing.Color]::Transparent)
        $graphics.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
        $graphics.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
        $graphics.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality

        $scale = [Math]::Min(($Width * $MaximumFill) / $Source.Width, ($Height * $MaximumFill) / $Source.Height)
        $drawWidth = [Math]::Max(1, [int][Math]::Round($Source.Width * $scale))
        $drawHeight = [Math]::Max(1, [int][Math]::Round($Source.Height * $scale))
        $left = [int][Math]::Floor(($Width - $drawWidth) / 2)
        $top = [int][Math]::Floor(($Height - $drawHeight) / 2)
        $graphics.DrawImage($Source, $left, $top, $drawWidth, $drawHeight)
        $bitmap.Save($OutputPath, [System.Drawing.Imaging.ImageFormat]::Png)
    }
    finally {
        $graphics.Dispose()
        $bitmap.Dispose()
    }
}

$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path

# These public identity values are copied exactly from Shihab Study's Partner Center Product identity page.
# Store-submission builds always use these values; environment overrides are allowed only for local test packages.
$storeDisplayName = "Shihab Study"
$storeIdentityName = "DanialJeelani.ShihabStudy"
$storePublisher = "CN=2E4691EB-5CAE-4E18-919E-1AB6C3333D44"
$storePublisherDisplayName = "Danial Jeelani"

if ($StoreSubmission) {
    $configuredValues = @(
        @{ Name = "SHIHAB_MSIX_IDENTITY_NAME"; Value = $storeIdentityName },
        @{ Name = "SHIHAB_MSIX_PUBLISHER"; Value = $storePublisher },
        @{ Name = "SHIHAB_MSIX_PUBLISHER_DISPLAY_NAME"; Value = $storePublisherDisplayName }
    )
    foreach ($configured in $configuredValues) {
        $override = [Environment]::GetEnvironmentVariable($configured.Name)
        if (-not [string]::IsNullOrWhiteSpace($override) -and $override.Trim() -ne $configured.Value) {
            throw "$($configured.Name) differs from the reserved Shihab Study Partner Center identity. Clear the override before creating a Store-submission package."
        }
    }
    $identityName = $storeIdentityName
    $publisher = $storePublisher
    $publisherDisplayName = $storePublisherDisplayName
}
else {
    $identityName = Get-IdentityValue "SHIHAB_MSIX_IDENTITY_NAME" $storeIdentityName
    $publisher = Get-IdentityValue "SHIHAB_MSIX_PUBLISHER" $storePublisher
    $publisherDisplayName = Get-IdentityValue "SHIHAB_MSIX_PUBLISHER_DISPLAY_NAME" $storePublisherDisplayName
}

if ($identityName -notmatch '^[A-Za-z][A-Za-z0-9.-]{2,49}$') {
    throw "SHIHAB_MSIX_IDENTITY_NAME must be the 3–50 character package identity name reserved in Partner Center."
}
if ($publisher -notmatch '^CN=') {
    throw "SHIHAB_MSIX_PUBLISHER must be the exact Publisher distinguished name from Partner Center (it normally begins with CN=)."
}

$tauriConfig = Get-Content (Join-Path $repoRoot "src-tauri/tauri.conf.json") -Raw | ConvertFrom-Json
$msixVersion = ConvertTo-AppxVersion ([string]$tauriConfig.version)
$packageRoot = Join-Path $repoRoot "artifacts/msix"
$distRoot = Join-Path $packageRoot "dist"
$assetsRoot = Join-Path $distRoot "Assets"
$logoPath = Join-Path $repoRoot "public/favicon/logo.png"

if (-not (Test-Path $logoPath)) {
    throw "The Shihab logo asset was not found at public/favicon/logo.png."
}
if (-not (Test-Path (Join-Path $repoRoot "src-tauri/target/release/shihab.exe"))) {
    throw "Build the Shihab Windows executable first (npm run desktop:build -- --no-bundle)."
}
if (Test-Path $packageRoot) {
    Remove-Item $packageRoot -Recurse -Force
}
New-Item -ItemType Directory -Path $distRoot -Force | Out-Null
New-Item -ItemType Directory -Path $assetsRoot -Force | Out-Null
Copy-Item (Join-Path $repoRoot "src-tauri/target/release/shihab.exe") (Join-Path $distRoot "shihab.exe")

Add-Type -AssemblyName System.Drawing
$sourceLogo = [System.Drawing.Image]::FromFile($logoPath)
try {
    Write-LogoAsset $sourceLogo (Join-Path $assetsRoot "StoreLogo.png") 50 50 0.86
    Write-LogoAsset $sourceLogo (Join-Path $assetsRoot "Square44x44Logo.png") 44 44 0.86
    Write-LogoAsset $sourceLogo (Join-Path $assetsRoot "Square150x150Logo.png") 150 150 0.82
    Write-LogoAsset $sourceLogo (Join-Path $assetsRoot "Wide310x150Logo.png") 310 150 0.38
}
finally {
    $sourceLogo.Dispose()
}

$escapedIdentity = [System.Security.SecurityElement]::Escape($identityName)
$escapedPublisher = [System.Security.SecurityElement]::Escape($publisher)
$escapedPublisherDisplayName = [System.Security.SecurityElement]::Escape($publisherDisplayName)
$escapedAppDisplayName = [System.Security.SecurityElement]::Escape($storeDisplayName)
$manifestTemplate = @'
<?xml version="1.0" encoding="utf-8"?>
<Package
  xmlns="http://schemas.microsoft.com/appx/manifest/foundation/windows10"
  xmlns:uap="http://schemas.microsoft.com/appx/manifest/uap/windows10"
  xmlns:uap10="http://schemas.microsoft.com/appx/manifest/uap/windows10/10"
  xmlns:rescap="http://schemas.microsoft.com/appx/manifest/foundation/windows10/restrictedcapabilities"
  IgnorableNamespaces="uap uap10 rescap">
  <Identity Name="__IDENTITY_NAME__" Publisher="__PUBLISHER__" Version="__VERSION__" ProcessorArchitecture="x64" />
  <Properties>
    <DisplayName>__APP_DISPLAY_NAME__</DisplayName>
    <PublisherDisplayName>__PUBLISHER_DISPLAY_NAME__</PublisherDisplayName>
    <Logo>Assets\StoreLogo.png</Logo>
    <uap10:PackageIntegrity>
      <uap10:Content Enforcement="on"/>
    </uap10:PackageIntegrity>
  </Properties>
  <Dependencies>
    <TargetDeviceFamily Name="Windows.Desktop" MinVersion="10.0.19041.0" MaxVersionTested="10.0.26100.0" />
  </Dependencies>
  <Resources>
    <Resource Language="en-us"/>
  </Resources>
  <Applications>
    <Application Id="Shihab" Executable="$targetnametoken$.exe" EntryPoint="Windows.FullTrustApplication"
      uap10:TrustLevel="mediumIL" uap10:RuntimeBehavior="packagedClassicApp">
      <uap:VisualElements DisplayName="__APP_DISPLAY_NAME__"
        Description="A focused Windows workspace for PDF study, annotations and connected knowledge."
        BackgroundColor="transparent"
        Square150x150Logo="Assets\Square150x150Logo.png"
        Square44x44Logo="Assets\Square44x44Logo.png">
        <uap:DefaultTile Wide310x150Logo="Assets\Wide310x150Logo.png"/>
      </uap:VisualElements>
    </Application>
  </Applications>
  <Capabilities>
    <rescap:Capability Name="runFullTrust"/>
  </Capabilities>
</Package>
'@
$manifest = $manifestTemplate.Replace("__IDENTITY_NAME__", $escapedIdentity)
$manifest = $manifest.Replace("__PUBLISHER__", $escapedPublisher)
$manifest = $manifest.Replace("__PUBLISHER_DISPLAY_NAME__", $escapedPublisherDisplayName)
$manifest = $manifest.Replace("__APP_DISPLAY_NAME__", $escapedAppDisplayName)
$manifest = $manifest.Replace("__VERSION__", $msixVersion)
Set-Content -Path (Join-Path $distRoot "Package.appxmanifest") -Value $manifest -Encoding utf8

$winapp = Get-Command "winapp" -ErrorAction SilentlyContinue
if (-not $winapp) {
    throw "Microsoft WinApp CLI is required. Install it with: winget install Microsoft.winappcli --source winget"
}

Push-Location $packageRoot
try {
    if ($StoreSubmission) {
        Write-Host "Creating an unsigned Store-submission MSIX. Microsoft Partner Center will apply the production signature after certification."
        & winapp pack --no-sign ".\dist"
    }
    else {
        Write-Host "Creating a locally testable MSIX using a self-signed development certificate."
        & winapp cert generate --manifest ".\dist\Package.appxmanifest" --output ".\devcert.pfx" --if-exists skip
        if ($LASTEXITCODE -ne 0) { throw "winapp could not generate the local development certificate." }
        if (-not (Test-Path ".\devcert.pfx")) { throw "winapp did not create devcert.pfx." }
        & winapp pack ".\dist" --cert ".\devcert.pfx"
    }
    if ($LASTEXITCODE -ne 0) {
        throw "winapp pack failed to create the Shihab MSIX package."
    }
}
finally {
    Pop-Location
}

$packages = @(Get-ChildItem $packageRoot -Filter "*.msix" -File)
if ($packages.Count -lt 1) {
    throw "winapp reported success, but no .msix package was found under artifacts/msix."
}
$latest = $packages | Sort-Object LastWriteTime -Descending | Select-Object -First 1
Write-Host "MSIX package ready: $($latest.FullName)"
