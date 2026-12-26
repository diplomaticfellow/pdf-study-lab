# Google Drive integration and owner setup

**Implementation status:** the Windows desktop branch contains the native Google OAuth flow and the two-way synchronization engine. The branch includes the public Desktop OAuth client ID in `src-tauri/google-oauth-client-id.txt`, and the GitHub Actions secret `SHIHAB_GOOGLE_OAUTH_CLIENT_SECRET` has been present in a successful Drive-enabled CI build. This confirms that the build configuration is being injected; it does not prove that Google sign-in or multi-device sync has passed live-account testing. The secret is injected only during compilation and is not stored in source control.

## Product and privacy contract

- Local mode remains account-free and works without Google sign-in.
- Google sign-in is requested only when a user explicitly chooses Google Drive.
- PDFs, notes, annotations, folder state, and backups are stored in the user's own visible Google Drive folder and in the local cache. Shihab does not host library content.
- Drive file access is limited to the `drive.file` scope. The OAuth request also includes Google's standard `openid`, `email` and `profile` identity scopes so the app can display the connected account. No Gmail or mailbox scopes are requested.
- Refresh tokens are stored with the Windows credential manager through the OS credential backend. Access tokens remain in memory.
- Disconnect clears local credentials and attempts to revoke the OAuth grant. It switches the app back to local mode; it does not delete the user's Drive library.
- No central Shihab account database, mandatory telemetry, or library-content analytics are involved.

## Implemented native flow

The Windows app uses an installed-app OAuth flow:
1. It creates a loopback listener on `127.0.0.1` using an available local port.
2. It generates a fresh PKCE verifier/challenge and random state for each connection.
3. It opens the system browser for Google consent, validates the callback state, and exchanges the authorization code with PKCE.
4. It creates or finds the visible `Shihab Library` folder in the user's Drive.
5. The refresh token is placed in Windows-protected credential storage; it is not written to the settings JSON or library folder.

Google's current Desktop OAuth documentation labels `client_secret` optional for the authorization-code exchange. However, the token endpoint currently rejects this Desktop client flow when the parameter is omitted (`client_secret is missing`). Shihab therefore sends the generated Desktop client secret in both the authorization-code exchange and refresh-token request. Desktop apps are public clients and cannot keep this value confidential: it is embedded in the distributed executable. PKCE, state validation and the loopback callback remain the protections for the authorization flow. Keep the value out of source control and logs; do not confuse it with a confidential Web application client secret.

## Drive layout and synchronization

Shihab stores immutable content objects and immutable revision-event records under the visible Drive library folder:

```text
Shihab Library/
  _events/
    event-<revision-id>.json
  _objects/
    object-<sha256>
```

The local library format remains the offline cache and the reader never depends on a live connection. The sync engine:

- Scans the local library while excluding internal sync state and partial upload files.
- Uses SHA-256 content hashes and cached file fingerprints to avoid re-hashing unchanged files.
- Uploads immutable content objects with resumable 8 MiB chunks and reconciles interrupted transfers against Google's acknowledged upload range.
- Publishes immutable revision events with parent links, per-device identifiers, tombstones for deletions, and merge parents for explicit conflict resolution.
- Downloads through staging files, verifies SHA-256, and atomically installs only when the expected local version has not changed.
- Preserves divergent remote versions under the local `Conflicts` folder rather than silently overwriting user data.
- Re-checks remote history before publishing explicit local conflict resolutions.
- Keeps the full history so offline devices can reconcile after reconnecting.

The local cache is loaded into the app before the initial network reconciliation starts. Initial sync then runs in the background while the library remains usable. The header shows sync activity; Settings shows the current phase, file count, current path and per-file transfer bytes.

### Human-readable Drive folders

Alongside the private Shihab synchronization store, the app maintains three ordinary folders under `Shihab Library`:

- `Books/`: the original PDFs, retaining their display filenames.
- `Notes/`: standalone knowledge notes exported as Markdown (`.md`).
- `Study Notes/`: a readable Markdown summary per book containing numbered pin notes and textual PDF annotations.

These are convenience copies for browsing, opening and downloading directly in Google Drive. The full editable study data, annotation geometry, embedded images, prepared reading copies and conflict-safe revision history remain in `_objects` and `_events`. The internal store is authoritative. Edit the library inside Shihab; edits made directly to the human-readable copies in Drive are not imported into Shihab and may be replaced on the next sync. Shihab updates managed copies in place and moves obsolete copies to Drive trash when the corresponding library item is deleted.


Automatic synchronization is enabled when the user selects Google Drive as the library, or when the user keeps Local Storage and explicitly opts into Drive backup. After each successful durable local-library write, Shihab queues a debounced background sync (rapid edits are batched rather than uploaded as individual network requests). It also checks for remote changes on startup, after reconnecting, when the app returns to the foreground, and periodically while the app is open. The app saves locally first and continues to work offline; pending uploads are retried when a connection is available. A final cloud pass is attempted on close only when local changes are queued, and a failure never blocks the already-saved local library from closing. A live status indicator appears while sync is running, waiting or reporting an error; Settings retains detailed progress and the manual Sync now action.

Local PDF deletion does not wait for Drive. Shihab writes a separate pending-deletion journal, removes the document from the visible index using a same-volume directory rename, and cleans up the quarantined directory off the UI path. The sync engine excludes journalled paths from uploads and publishes remote deletion tombstones during reconciliation. If a delete races a sync, the journal is retained until the corresponding remote state is safely reconciled; divergent remote history is preserved as a conflict rather than silently erased.

## Configure the Google OAuth client

Use these steps to verify the publisher's Google Cloud configuration or replace the OAuth client. The current branch already contains the Desktop client ID and CI has confirmed that the matching build secret is available. The OAuth consent-screen state and real-account sign-in still need verification:

1. Create or select a Google Cloud project owned by the Shihab publisher.
2. Enable the Google Drive API.
3. Configure the OAuth consent screen and application branding.
4. Configure the `https://www.googleapis.com/auth/drive.file` scope and the standard `openid`, `email` and `profile` identity scopes requested by Shihab. Do not add Gmail or mailbox scopes.
5. Create an OAuth client whose application type is **Desktop app**.
6. Copy the Desktop client ID into `src-tauri/google-oauth-client-id.txt`.
7. In the GitHub repository, open **Settings → Secrets and variables → Actions → New repository secret**. Name it `SHIHAB_GOOGLE_OAUTH_CLIENT_SECRET` and set its value to the generated secret for this same Desktop OAuth client. Do not create a Web application client.
8. Rebuild the Windows installer through GitHub Actions. The pull-request CI workflow can produce a local-only installer when the Actions secret is absent; the tag-triggered release workflow requires the secret and fails clearly without it. Shihab disables Drive connection controls in any build that lacks either OAuth value.
9. Complete Google's applicable OAuth verification before public distribution.

Do not commit the client secret to the repository. For this Desktop client, Google requires it in the token request even though desktop apps cannot keep it confidential; the distributed app necessarily contains it. Store the source value as the GitHub Actions secret above. For a local build, set `SHIHAB_GOOGLE_OAUTH_CLIENT_SECRET` in the build process environment before running `npm run desktop:build`. The client ID is also public configuration, not an authentication credential.

## Required acceptance tests

CI verifies frontend build/tests, Rust unit tests, and Windows NSIS/MSI packaging. Before calling Drive production-ready, test with two Windows installations using the same Google account:

- First connection and first upload of a library containing PDFs, reading copies, notes, annotations and folder metadata.
- Second-device first sync and offline reading from the local cache.
- Local edit, remote edit, simultaneous edit and explicit conflict resolution.
- Local deletion, remote deletion, and deletion while another device is offline.
- Interrupted resumable upload of a large PDF, app restart, token expiry and revoked Google permission.
- Disconnect/reconnect, switch back to local storage, and confirm the Drive library is not deleted.
- Verify that no tokens are written to the selected library folder, settings JSON, backups, or logs.

Do not claim these live-account scenarios are verified solely because CI passes.

## Official Google references

- [OAuth 2.0 for Desktop Apps](https://developers.google.com/identity/protocols/oauth2/native-app)
- [Choose Google Drive API scopes](https://developers.google.com/workspace/drive/api/guides/api-specific-auth)
- [Create and manage files](https://developers.google.com/workspace/drive/api/guides/create-file)
- [Search for files and folders](https://developers.google.com/workspace/drive/api/guides/search-files)
