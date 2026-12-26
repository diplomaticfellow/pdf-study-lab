# Shihab project metrics

## Desktop application

The Windows desktop application does not send telemetry or usage heartbeats. There is no Shihab-operated analytics endpoint or database for desktop usage.

## GitHub release downloads

The workflow `.github/workflows/release-download-snapshots.yml` runs daily and can also be triggered manually. It records GitHub's cumulative `download_count` for each published release asset in `release-downloads.csv`.

These are GitHub-reported asset download counters. They are not unique users, active installations, or verified people.

## Repository traffic

GitHub provides aggregate repository traffic statistics, including views and clones, subject to its retention window and availability. These metrics are directional indicators only and must not be represented as unique users.

## Website metrics

The website host may provide aggregate request analytics. If enabled, disclose the provider and its relevant data handling in the website privacy policy. Website analytics must remain separate from the desktop application.
