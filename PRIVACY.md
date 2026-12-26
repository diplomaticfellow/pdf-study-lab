# Shihab Privacy

Shihab is a local-first Windows desktop application. A Shihab account is not required for local storage.

## Local library

In local mode, PDFs, reading copies, annotations, numbered pins, notes, tags, folder organisation and study metadata are stored in the library folder selected by the user. Shihab does not upload local library content to a Shihab-operated server.

## Optional Google Drive

Google Drive is optional. It is used only when a user chooses to connect their own Google account and enable synchronisation. Shihab uses Google's installed-app OAuth flow with PKCE. Drive file access is limited to the narrow `drive.file` permission, which lets Shihab manage the files it creates or opens for the app rather than granting general access to the user's entire Drive. The OAuth request also asks for Google's standard `openid`, `email` and `profile` identity scopes to display the connected account. It does not request Gmail or mailbox scopes.

The OAuth access token is held in memory and the refresh token is stored in the operating system's credential store. Shihab stores revisioned sync objects and events, plus optional readable copies, in the user's own Google Drive. The application does not request Gmail access and does not read or collect Gmail messages, contacts or mailbox data. Google account identity is used only to establish and display the Drive connection; it is not sent to Shihab analytics.

## Application analytics

The desktop application does not send usage telemetry or a daily heartbeat. It does not transmit an installation identifier, app usage events, document content, filenames, notes, annotations, tags, search terms, library paths or Google account details to a Shihab analytics service.

For high-level adoption estimates, the project uses aggregate statistics made available by GitHub, including release asset download counts and repository traffic. These are platform-reported metrics, not verified unique users or exact active-user counts.

## Backups

Portable backup files are created at the user's request and saved to a destination they choose. A backup may contain PDFs and study data, so it should be treated as private.

## Website and third-party services

The source code and release downloads are hosted by GitHub. The public website is served by its configured hosting provider. Those providers may process ordinary request and security logs under their own policies. This is separate from the desktop application; Shihab does not use the website to collect a user's library data.

## User control

Users can work entirely offline in local mode without signing in. Google Drive access is optional and can be disconnected in the application. Shihab has no central user-account database, no mandatory desktop telemetry and no paid backend or automatic billing.
