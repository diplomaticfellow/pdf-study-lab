# Shihab usage and download metrics

Shihab does not collect in-app usage telemetry, activity events, heartbeats, or per-install identifiers. Reading a PDF, opening the application, or using Google Drive does not send analytics to the Shihab maintainers.

The project intentionally uses GitHub's aggregate repository and release metrics instead.

## Installer downloads

Open the [GitHub Releases page](https://github.com/diplomaticfellow/Shihab-release/releases). Each published release lists the NSIS setup executable and MSI installer. GitHub exposes a separate download count for each release asset to people with write access. The [Releases REST API](https://docs.github.com/en/rest/releases/releases) exposes a `download_count` on every release asset.

These counts are downloads, not unique people, successful installations, or active devices. Re-downloading the same installer can increase the count. GitHub Actions test-artifact downloads are separate from published Release asset downloads.

## Repository traffic

Open the repository and select **Insights → Traffic**: https://github.com/diplomaticfellow/Shihab-release/graphs/traffic

GitHub shows repository page views and unique visitors, full clones (not ordinary fetches), referring websites, and popular repository pages for the last 14 days. The dashboard is available to people with write access. GitHub aggregates this data; it is not a count of Shihab installations.

## What cannot be measured

Without optional app telemetry, Shihab cannot know how many people successfully installed or opened it, how many devices remain active, or how often users read, annotate, or sync. Do not describe release downloads or repository visitors as unique users or active installations.
