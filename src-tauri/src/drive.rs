use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine as _};
use keyring::{Entry, Error as KeyringError};
use reqwest::blocking::Client;
use reqwest::header::LOCATION;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    fs::{self, File},
    io::{Cursor, Read, Seek, SeekFrom, Write},
    net::{TcpListener, TcpStream},
    thread,
    time::{Duration, Instant},
};
use url::Url;
use uuid::Uuid;

const KEYRING_SERVICE: &str = "com.shihab.desktop";
const KEYRING_USER: &str = "google-drive-refresh-token";
const OAUTH_ENDPOINT: &str = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_ENDPOINT: &str = "https://oauth2.googleapis.com/token";
const REVOKE_ENDPOINT: &str = "https://oauth2.googleapis.com/revoke";
const DRIVE_API: &str = "https://www.googleapis.com/drive/v3";
const DRIVE_UPLOAD_API: &str = "https://www.googleapis.com/upload/drive/v3";
const DRIVE_SCOPE: &str = "https://www.googleapis.com/auth/drive.file";
const USERINFO_ENDPOINT: &str = "https://openidconnect.googleapis.com/v1/userinfo";
const ROOT_FOLDER_NAME: &str = "Shihab Library";
const ROOT_FOLDER_MIME: &str = "application/vnd.google-apps.folder";

fn valid_drive_file_id(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 200
        && value.chars().all(|character|
            character.is_ascii_alphanumeric() || character == '-' || character == '_'
        )
}

fn validate_drive_file_id(value: &str) -> Result<(), String> {
    if valid_drive_file_id(value) {
        Ok(())
    } else {
        Err("Invalid Google Drive file identifier.".into())
    }
}

fn valid_drive_role(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 80
        && value.chars().all(|character|
            character.is_ascii_alphanumeric() || character == '-' || character == '_'
        )
}

fn validate_upload_session_url(value: &str) -> Result<(), String> {
    let url = Url::parse(value)
        .map_err(|_| "Google Drive returned an invalid resumable upload URL.".to_string())?;
    let path = url.path();
    let valid_path = path == "/upload/drive/v3/files"
        || path.strip_prefix("/upload/drive/v3/files/")
            .is_some_and(valid_drive_file_id);
    if url.scheme() != "https"
        || url.host_str() != Some("www.googleapis.com")
        || url.port().is_some()
        || !url.username().is_empty()
        || url.password().is_some()
        || url.fragment().is_some()
        || !valid_path
    {
        return Err("Google Drive returned an unsafe resumable upload URL.".into());
    }
    Ok(())
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DriveConnection {
    pub folder_id: String,
    pub account_email: Option<String>,
    pub account_name: Option<String>,
}

#[derive(Debug, Deserialize)]
struct GoogleAccountProfile {
    email: Option<String>,
    name: Option<String>,
}

#[derive(Debug, Deserialize)]
struct OAuthTokenResponse {
    access_token: String,
    refresh_token: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct DriveFileList {
    files: Vec<DriveFile>,
    next_page_token: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct DriveFile {
    id: String,
    name: String,
    mime_type: Option<String>,
    app_properties: Option<Value>,
}

#[derive(Debug, Clone)]
pub struct RemoteDriveFile {
    pub id: String,
    pub name: String,
    pub app_properties: Value,
}


/// Narrow storage contract used by the sync engine. Keeping orchestration
/// independent of HTTP lets the complete upload path be tested without a
/// live Google account or a real Drive folder.
pub trait DriveSyncBackend {
    fn ensure_child_folder(&self, parent_id: &str, name: &str, role: &str) -> Result<String, String>;
    fn list_role_files(&self, parent_id: &str, role: &str) -> Result<Vec<RemoteDriveFile>, String>;
    fn upload_reader_with_progress<R, F>(
        &self, parent_id: &str, name: &str, mime_type: &str, app_properties: Value,
        content_length: u64, reader: R, on_progress: F,
    ) -> Result<String, String>
    where R: Read + Seek + Send + 'static, F: FnMut(u64, u64);
    fn upload_bytes(
        &self, parent_id: &str, name: &str, mime_type: &str,
        app_properties: Value, bytes: Vec<u8>,
    ) -> Result<String, String>;
    fn upload_reader_to_file<R, F>(
        &self, parent_id: &str, file_id: Option<&str>, name: &str, mime_type: &str,
        app_properties: Value, content_length: u64, reader: R, on_progress: F,
    ) -> Result<String, String>
    where R: Read + Seek + Send + 'static, F: FnMut(u64, u64);
    fn upload_bytes_to_file(
        &self, parent_id: &str, file_id: Option<&str>, name: &str,
        mime_type: &str, app_properties: Value, bytes: Vec<u8>,
    ) -> Result<String, String>;
    fn download_bytes(&self, file_id: &str) -> Result<Vec<u8>, String>;
    fn download_verified(
        &self, file_id: &str, destination: &std::path::Path,
        expected_sha256: &str, expected_current_sha256: Option<&str>,
    ) -> Result<(), String>;
    fn download_verified_with_progress<F>(
        &self, file_id: &str, destination: &std::path::Path,
        expected_sha256: &str, expected_current_sha256: Option<&str>, on_progress: F,
    ) -> Result<(), String>
    where F: FnMut(u64, u64);
    fn trash_file(&self, file_id: &str) -> Result<(), String>;
}

impl DriveSyncBackend for DriveSession {
    fn ensure_child_folder(&self, parent_id: &str, name: &str, role: &str) -> Result<String, String> {
        DriveSession::ensure_child_folder(self, parent_id, name, role)
    }
    fn list_role_files(&self, parent_id: &str, role: &str) -> Result<Vec<RemoteDriveFile>, String> {
        DriveSession::list_role_files(self, parent_id, role)
    }
    fn upload_reader_with_progress<R, F>(
        &self, parent_id: &str, name: &str, mime_type: &str, app_properties: Value,
        content_length: u64, reader: R, on_progress: F,
    ) -> Result<String, String>
    where R: Read + Seek + Send + 'static, F: FnMut(u64, u64) {
        DriveSession::upload_reader_with_progress(
            self, parent_id, name, mime_type, app_properties, content_length, reader, on_progress
        )
    }
    fn upload_bytes(
        &self, parent_id: &str, name: &str, mime_type: &str,
        app_properties: Value, bytes: Vec<u8>,
    ) -> Result<String, String> {
        DriveSession::upload_bytes(self, parent_id, name, mime_type, app_properties, bytes)
    }
    fn upload_reader_to_file<R, F>(
        &self, parent_id: &str, file_id: Option<&str>, name: &str, mime_type: &str,
        app_properties: Value, content_length: u64, reader: R, on_progress: F,
    ) -> Result<String, String>
    where R: Read + Seek + Send + 'static, F: FnMut(u64, u64) {
        DriveSession::upload_reader_to_file(
            self, parent_id, file_id, name, mime_type, app_properties, content_length, reader, on_progress
        )
    }
    fn upload_bytes_to_file(
        &self, parent_id: &str, file_id: Option<&str>, name: &str,
        mime_type: &str, app_properties: Value, bytes: Vec<u8>,
    ) -> Result<String, String> {
        DriveSession::upload_bytes_to_file(
            self, parent_id, file_id, name, mime_type, app_properties, bytes
        )
    }
    fn download_bytes(&self, file_id: &str) -> Result<Vec<u8>, String> {
        DriveSession::download_bytes(self, file_id)
    }
    fn download_verified(
        &self, file_id: &str, destination: &std::path::Path,
        expected_sha256: &str, expected_current_sha256: Option<&str>,
    ) -> Result<(), String> {
        DriveSession::download_verified(self, file_id, destination, expected_sha256, expected_current_sha256)
    }
    fn download_verified_with_progress<F>(
        &self, file_id: &str, destination: &std::path::Path,
        expected_sha256: &str, expected_current_sha256: Option<&str>, on_progress: F,
    ) -> Result<(), String>
    where F: FnMut(u64, u64) {
        DriveSession::download_verified_with_progress(
            self, file_id, destination, expected_sha256, expected_current_sha256, on_progress
        )
    }
    fn trash_file(&self, file_id: &str) -> Result<(), String> {
        DriveSession::trash_file(self, file_id)
    }
}

/// Authenticated Drive API session. Access tokens are kept only in memory;
/// refresh tokens remain in Windows Credential Manager.
pub struct DriveSession {
    client: Client,
    access_token: String,
}

impl DriveSession {
    pub fn new(library_folder_id: &str) -> Result<Self, String> {
        if library_folder_id.trim().is_empty() {
            return Err("The Shihab Library Drive folder has not been configured.".into());
        }
        let client = http_client()?;
        let access_token = refresh_access_token(&client)?;
        Ok(Self {
            client,
            access_token,
        })
    }

    fn list_query(&self, query: &str) -> Result<Vec<DriveFile>, String> {
        let mut files = Vec::new();
        let mut page_token: Option<String> = None;
        loop {
            let mut params = vec![
                ("q", query.to_string()),
                ("pageSize", "1000".to_string()),
                ("fields", "nextPageToken,files(id,name,mimeType,appProperties)".to_string()),
                ("supportsAllDrives", "true".to_string()),
                ("includeItemsFromAllDrives", "true".to_string()),
            ];
            if let Some(token) = page_token.as_ref() {
                params.push(("pageToken", token.clone()));
            }
            let response = self.client.get(format!("{DRIVE_API}/files"))
                .bearer_auth(&self.access_token)
                .query(&params)
                .send()
                .map_err(|error| format!("Could not list Shihab files in Google Drive: {error}"))?;
            if !response.status().is_success() {
                return Err(google_error(response, "Could not list Shihab files in Google Drive"));
            }
            let listing: DriveFileList = response.json()
                .map_err(|error| format!("Google Drive returned an invalid file listing: {error}"))?;
            files.extend(listing.files);
            page_token = listing.next_page_token;
            if page_token.is_none() { break; }
        }
        Ok(files)
    }

    pub fn ensure_child_folder(&self, parent_id: &str, name: &str, role: &str) -> Result<String, String> {
        validate_drive_file_id(parent_id)?;
        if name.trim().is_empty()
            || name.contains("'")
            || name.contains('\\')
            || name.chars().any(char::is_control)
        {
            return Err("Invalid Google Drive folder name.".into());
        }
        if !valid_drive_role(role) {
            return Err("Invalid Shihab Drive folder role.".into());
        }
        let query = format!(
            "name = '{name}' and mimeType = '{ROOT_FOLDER_MIME}' and '{parent_id}' in parents and trashed = false and appProperties has {{ key='shihabApp' and value='shihab' }} and appProperties has {{ key='shihabRole' and value='{role}' }}"
        );
        let matches = self.list_query(&query)?;
        if matches.len() > 1 {
            return Err(format!("More than one Shihab {name} folder exists in Google Drive. Resolve the duplicates before syncing."));
        }
        if let Some(folder) = matches.first() {
            return Ok(folder.id.clone());
        }
        let response = self.client.post(format!("{DRIVE_API}/files"))
            .bearer_auth(&self.access_token)
            .query(&[("fields", "id,name,mimeType,appProperties")])
            .json(&json!({
                "name": name,
                "mimeType": ROOT_FOLDER_MIME,
                "parents": [parent_id],
                "appProperties": {
                    "shihabApp": "shihab",
                    "shihabRole": role,
                    "shihabSchema": "1"
                }
            }))
            .send()
            .map_err(|error| format!("Could not create the Shihab {name} folder: {error}"))?;
        if !response.status().is_success() {
            return Err(google_error(response, &format!("Could not create the Shihab {name} folder")));
        }
        let folder: DriveFile = response.json()
            .map_err(|error| format!("Google Drive returned invalid {name} folder metadata: {error}"))?;
        Ok(folder.id)
    }

    pub fn list_role_files(&self, parent_id: &str, role: &str) -> Result<Vec<RemoteDriveFile>, String> {
        validate_drive_file_id(parent_id)?;
        if !valid_drive_role(role) {
            return Err("Invalid Shihab Drive folder role.".into());
        }
        let query = format!(
            "'{parent_id}' in parents and trashed = false and appProperties has {{ key='shihabApp' and value='shihab' }} and appProperties has {{ key='shihabRole' and value='{role}' }}"
        );
        Ok(self.list_query(&query)?.into_iter().map(|file| RemoteDriveFile {
            id: file.id,
            name: file.name,
            app_properties: file.app_properties.unwrap_or(Value::Null),
        }).collect())
    }

    /// Creates a Drive resumable-upload session and sends 8 MiB chunks.
    /// A failed request is reconciled against Google's acknowledged byte range
    /// before continuing, so already accepted bytes are not uploaded again.
    pub fn upload_reader<R: Read + Seek + Send + 'static>(
        &self,
        parent_id: &str,
        name: &str,
        mime_type: &str,
        app_properties: Value,
        content_length: u64,
        reader: R,
    ) -> Result<String, String> {
        self.upload_reader_with_progress(
            parent_id, name, mime_type, app_properties, content_length, reader, |_, _| {}
        )
    }

    pub fn upload_reader_with_progress<R, F>(
        &self,
        parent_id: &str,
        name: &str,
        mime_type: &str,
        app_properties: Value,
        content_length: u64,
        reader: R,
        on_progress: F,
    ) -> Result<String, String>
    where
        R: Read + Seek + Send + 'static,
        F: FnMut(u64, u64),
    {
        self.upload_reader_to_file(
            parent_id, None, name, mime_type, app_properties, content_length, reader, on_progress
        )
    }

    pub fn upload_reader_to_file<R, F>(
        &self,
        parent_id: &str,
        file_id: Option<&str>,
        name: &str,
        mime_type: &str,
        app_properties: Value,
        content_length: u64,
        mut reader: R,
        mut on_progress: F,
    ) -> Result<String, String>
    where
        R: Read + Seek + Send + 'static,
        F: FnMut(u64, u64),
    {
        if content_length == 0 {
            return Err("Shihab does not upload empty content objects.".into());
        }
        match file_id {
            Some(id) => validate_drive_file_id(id)?,
            None => validate_drive_file_id(parent_id)?,
        }
        const CHUNK_SIZE: u64 = 8 * 1024 * 1024; // A multiple of Google's 256 KiB alignment.
        let mut metadata = json!({
            "name": name,
            "mimeType": mime_type,
            "appProperties": app_properties
        });
        if file_id.is_none() {
            metadata["parents"] = json!([parent_id]);
        }
        let initiate_url = match file_id {
            Some(id) if !id.is_empty() => format!("{DRIVE_UPLOAD_API}/files/{id}"),
            Some(_) => return Err("Invalid Google Drive file identifier.".into()),
            None => format!("{DRIVE_UPLOAD_API}/files"),
        };
        let initiate_request = if file_id.is_some() {
            self.client.patch(initiate_url)
        } else {
            self.client.post(initiate_url)
        };
        let initiate = initiate_request
            .bearer_auth(&self.access_token)
            .query(&[("uploadType", "resumable"), ("fields", "id,name,mimeType,appProperties")])
            .header("X-Upload-Content-Type", mime_type)
            .header("X-Upload-Content-Length", content_length.to_string())
            .json(&metadata)
            .send()
            .map_err(|error| format!("Could not start a Google Drive upload: {error}"))?;
        if !initiate.status().is_success() {
            return Err(google_error(initiate, "Google Drive rejected the upload request"));
        }
        let mut session_url = initiate.headers().get(LOCATION)
            .and_then(|value| value.to_str().ok())
            .ok_or_else(|| "Google Drive did not return a resumable upload URL.".to_string())?
            .to_string();
        validate_upload_session_url(&session_url)?;

        let mut offset = 0_u64;
        let mut attempts_without_progress = 0_u8;
        loop {
            if offset >= content_length {
                return Err("Google Drive reported an incomplete upload after all file bytes were sent.".into());
            }

            let chunk_length = CHUNK_SIZE.min(content_length - offset);
            let mut chunk = vec![0_u8; chunk_length as usize];
            reader.seek(SeekFrom::Start(offset))
                .map_err(|error| format!("Could not seek the local upload snapshot: {error}"))?;
            reader.read_exact(&mut chunk)
                .map_err(|error| format!("Could not read the next upload chunk: {error}"))?;
            let chunk_end = offset + chunk_length - 1;

            let response = self.client.put(session_url.clone())
                .header("Content-Type", mime_type)
                .header("Content-Length", chunk_length.to_string())
                .header("Content-Range", format!("bytes {offset}-{chunk_end}/{content_length}"))
                .body(chunk)
                .send();

            match response {
                Ok(response) if response.status().as_u16() == 308 => {
                    let accepted_end = parse_upload_range(response.headers().get("Range"), content_length)?;
                    let next_offset = accepted_end.map(|end| end + 1).unwrap_or(0);
                    if next_offset < offset || next_offset > chunk_end + 1 {
                        return Err("Google Drive returned an inconsistent upload byte range.".into());
                    }
                    if next_offset <= offset {
                        attempts_without_progress = attempts_without_progress.saturating_add(1);
                        if attempts_without_progress >= 3 {
                            return Err("Google Drive did not accept upload progress after three attempts.".into());
                        }
                    } else {
                        attempts_without_progress = 0;
                    }
                    if let Some(location) = response.headers().get(LOCATION) {
                        let location = location.to_str()
                            .map_err(|_| "Google Drive returned an invalid upload session URL.".to_string())?;
                        validate_upload_session_url(location)?;
                        session_url = location.to_string();
                    }
                    offset = next_offset;
                    on_progress(offset, content_length);
                }
                Ok(response) if response.status().is_success() => {
                    let file: DriveFile = response.json()
                        .map_err(|error| format!("Google Drive returned invalid uploaded-file metadata: {error}"))?;
                    on_progress(content_length, content_length);
                    return Ok(file.id);
                }
                Ok(response) if response.status().is_server_error() => {
                    let (next_offset, completed, updated_location) = self.query_upload_status(&session_url, content_length)?;
                    if let Some(file) = completed {
                        on_progress(content_length, content_length);
                        return Ok(file.id);
                    }
                    if let Some(location) = updated_location { session_url = location; }
                    if next_offset < offset {
                        return Err("Google Drive reported an upload position earlier than previously acknowledged.".into());
                    }
                    if next_offset <= offset {
                        attempts_without_progress = attempts_without_progress.saturating_add(1);
                        if attempts_without_progress >= 3 {
                            return Err("The Google Drive upload repeatedly failed without making progress.".into());
                        }
                    } else {
                        attempts_without_progress = 0;
                    }
                    offset = next_offset;
                    on_progress(offset, content_length);
                }
                Ok(response) => {
                    return Err(google_error(response, "Google Drive could not finish the file upload"));
                }
                Err(_) => {
                    let (next_offset, completed, updated_location) = self.query_upload_status(&session_url, content_length)?;
                    if let Some(file) = completed {
                        on_progress(content_length, content_length);
                        return Ok(file.id);
                    }
                    if let Some(location) = updated_location { session_url = location; }
                    if next_offset < offset {
                        return Err("Google Drive reported an upload position earlier than previously acknowledged.".into());
                    }
                    if next_offset <= offset {
                        attempts_without_progress = attempts_without_progress.saturating_add(1);
                        if attempts_without_progress >= 3 {
                            return Err("The Google Drive connection was interrupted repeatedly without upload progress.".into());
                        }
                    } else {
                        attempts_without_progress = 0;
                    }
                    offset = next_offset;
                }
            }
        }
    }

    fn query_upload_status(
        &self,
        session_url: &str,
        content_length: u64,
    ) -> Result<(u64, Option<DriveFile>, Option<String>), String> {
        validate_upload_session_url(session_url)?;
        let response = self.client.put(session_url)
            .header("Content-Length", "0")
            .header("Content-Range", format!("bytes */{content_length}"))
            .body(Vec::new())
            .send()
            .map_err(|error| format!("Could not check the Google Drive upload status: {error}"))?;
        let updated_location = match response.headers().get(LOCATION) {
            Some(value) => {
                let location = value.to_str()
                    .map_err(|_| "Google Drive returned an invalid upload session URL.".to_string())?;
                validate_upload_session_url(location)?;
                Some(location.to_string())
            }
            None => None,
        };
        if response.status().as_u16() == 308 {
            let end = parse_upload_range(response.headers().get("Range"), content_length)?;
            return Ok((end.map(|value| value + 1).unwrap_or(0), None, updated_location));
        }
        if response.status().is_success() {
            let file: DriveFile = response.json()
                .map_err(|error| format!("Google Drive returned invalid completed-upload metadata: {error}"))?;
            return Ok((content_length, Some(file), updated_location));
        }
        Err(google_error(response, "Could not resume the Google Drive upload"))
    }
    pub fn upload_bytes(
        &self,
        parent_id: &str,
        name: &str,
        mime_type: &str,
        app_properties: Value,
        bytes: Vec<u8>,
    ) -> Result<String, String> {
        let length = bytes.len() as u64;
        self.upload_reader(parent_id, name, mime_type, app_properties, length, Cursor::new(bytes))
    }

    pub fn upload_bytes_to_file(
        &self,
        parent_id: &str,
        file_id: Option<&str>,
        name: &str,
        mime_type: &str,
        app_properties: Value,
        bytes: Vec<u8>,
    ) -> Result<String, String> {
        let length = bytes.len() as u64;
        self.upload_reader_to_file(
            parent_id, file_id, name, mime_type, app_properties, length, Cursor::new(bytes), |_, _| {}
        )
    }

    pub fn trash_file(&self, file_id: &str) -> Result<(), String> {
        validate_drive_file_id(file_id)?;
        let response = self.client.patch(format!("{DRIVE_API}/files/{file_id}"))
            .bearer_auth(&self.access_token)
            .query(&[("fields", "id,trashed")])
            .json(&json!({ "trashed": true }))
            .send()
            .map_err(|error| format!("Could not remove an obsolete Shihab Drive copy: {error}"))?;
        if !response.status().is_success() {
            return Err(google_error(response, "Could not remove an obsolete Shihab Drive copy"));
        }
        Ok(())
    }

    pub fn download_bytes(&self, file_id: &str) -> Result<Vec<u8>, String> {
        validate_drive_file_id(file_id)?;
        let response = self.client.get(format!("{DRIVE_API}/files/{file_id}"))
            .bearer_auth(&self.access_token)
            .query(&[("alt", "media")])
            .send()
            .map_err(|error| format!("Could not download a Shihab revision from Google Drive: {error}"))?;
        if !response.status().is_success() {
            return Err(google_error(response, "Google Drive could not download a Shihab revision"));
        }
        response.bytes().map(|bytes| bytes.to_vec())
            .map_err(|error| format!("Could not read the downloaded Shihab revision: {error}"))
    }

    pub fn download_verified(
        &self,
        file_id: &str,
        destination: &std::path::Path,
        expected_sha256: &str,
        expected_current_sha256: Option<&str>,
    ) -> Result<(), String> {
        self.download_verified_with_progress(
            file_id, destination, expected_sha256, expected_current_sha256, |_, _| {}
        )
    }

    pub fn download_verified_with_progress<F>(
        &self,
        file_id: &str,
        destination: &std::path::Path,
        expected_sha256: &str,
        expected_current_sha256: Option<&str>,
        mut on_progress: F,
    ) -> Result<(), String>
    where
        F: FnMut(u64, u64),
    {
        validate_drive_file_id(file_id)?;
        let parent = destination.parent().ok_or_else(|| "Invalid download destination.".to_string())?;
        fs::create_dir_all(parent).map_err(|error| error.to_string())?;
        let response = self.client.get(format!("{DRIVE_API}/files/{file_id}"))
            .bearer_auth(&self.access_token)
            .query(&[("alt", "media")])
            .send()
            .map_err(|error| format!("Could not download a Shihab file from Google Drive: {error}"))?;
        if !response.status().is_success() {
            return Err(google_error(response, "Google Drive could not download a Shihab file"));
        }
        let mut response = response;
        let total_bytes = response.content_length().unwrap_or(0);
        let mut downloaded_bytes = 0_u64;
        let mut buffer = [0_u8; 128 * 1024];
        let mut temp = tempfile::NamedTempFile::new_in(parent).map_err(|error| error.to_string())?;
        on_progress(0, total_bytes);
        loop {
            let count = response.read(&mut buffer)
                .map_err(|error| format!("Could not read the downloaded file: {error}"))?;
            if count == 0 { break; }
            temp.write_all(&buffer[..count])
                .map_err(|error| format!("Could not save the downloaded file: {error}"))?;
            downloaded_bytes += count as u64;
            on_progress(downloaded_bytes, total_bytes);
        }
        temp.flush().map_err(|error| error.to_string())?;
        temp.as_file().sync_all()
            .map_err(|error| format!("Could not flush the downloaded Drive file: {error}"))?;
        let actual = hash_path(temp.path())?;
        if actual != expected_sha256 {
            return Err("The downloaded file failed its SHA-256 integrity check. The existing local copy was left untouched.".into());
        }
        // A save may have happened while the network request was in flight.
        // Refuse to replace a changed or newly-created local file.
        match expected_current_sha256 {
            Some(expected) => {
                if !destination.is_file() || hash_path(destination)? != expected {
                    return Err("This file changed locally while Drive was syncing it. The newer local copy was kept; sync again to reconcile both versions.".into());
                }
            }
            None if destination.exists() => {
                return Err("A local file appeared while Drive was syncing. The new local copy was kept; sync again to reconcile it.".into());
            }
            None => {}
        }
        temp.persist(destination).map_err(|error| error.error.to_string())?;
        crate::sync_parent_directory(destination)?;
        Ok(())
    }
}

fn parse_upload_range(
    range: Option<&reqwest::header::HeaderValue>,
    total_length: u64,
) -> Result<Option<u64>, String> {
    let Some(range) = range else { return Ok(None); };
    let raw = range.to_str().map_err(|error| error.to_string())?;
    let end = raw.rsplit('-').next()
        .ok_or_else(|| "Google Drive returned an invalid upload Range header.".to_string())?
        .parse::<u64>()
        .map_err(|_| "Google Drive returned an invalid upload Range header.".to_string())?;
    if end >= total_length {
        return Err("Google Drive returned an upload Range beyond the file length.".into());
    }
    Ok(Some(end))
}

fn hash_path(path: &std::path::Path) -> Result<String, String> {
    let mut file = File::open(path).map_err(|error| error.to_string())?;
    let mut hasher = Sha256::new();
    let mut buffer = [0_u8; 128 * 1024];
    loop {
        let read = file.read(&mut buffer).map_err(|error| error.to_string())?;
        if read == 0 { break; }
        hasher.update(&buffer[..read]);
    }
    Ok(hasher.finalize().iter().map(|byte| format!("{byte:02x}")).collect())
}

fn token_entry() -> Result<Entry, String> {
    Entry::new(KEYRING_SERVICE, KEYRING_USER).map_err(|error| {
        format!("Windows Credential Manager is unavailable: {error}")
    })
}

fn load_refresh_token() -> Result<Option<String>, String> {
    let entry = token_entry()?;
    match entry.get_password() {
        Ok(token) if !token.trim().is_empty() => Ok(Some(token)),
        Ok(_) => Ok(None),
        Err(KeyringError::NoEntry) => Ok(None),
        Err(error) => Err(format!("Could not read the Google Drive credential: {error}")),
    }
}

fn store_refresh_token(token: &str) -> Result<(), String> {
    token_entry()?
        .set_password(token)
        .map_err(|error| format!("Could not store the Google Drive credential securely: {error}"))
}

fn clear_refresh_token() -> Result<(), String> {
    match token_entry()?.delete_credential() {
        Ok(()) | Err(KeyringError::NoEntry) => Ok(()),
        Err(error) => Err(format!("Could not clear the Google Drive credential: {error}")),
    }
}

fn oauth_client_secret() -> Result<&'static str, String> {
    let secret = option_env!("SHIHAB_GOOGLE_OAUTH_CLIENT_SECRET").unwrap_or("").trim();
    if secret.is_empty() {
        return Err("This Shihab build is missing its Google Desktop OAuth client secret. The publisher must configure the SHIHAB_GOOGLE_OAUTH_CLIENT_SECRET build secret.".into());
    }
    Ok(secret)
}

pub fn is_configured() -> bool {
    !include_str!("../google-oauth-client-id.txt").trim().is_empty()
        && oauth_client_secret().is_ok()
}

pub fn has_refresh_token() -> bool {
    load_refresh_token().ok().flatten().is_some()
}

fn http_client() -> Result<Client, String> {
    Client::builder()
        .connect_timeout(Duration::from_secs(15))
        .timeout(Duration::from_secs(300))
        .build()
        .map_err(|error| format!("Could not initialise secure Google API access: {error}"))
}

fn pkce_pair() -> (String, String) {
    // Two UUIDv4 values produce a high-entropy 64-character verifier accepted by PKCE.
    let verifier = format!("{}{}", Uuid::new_v4().simple(), Uuid::new_v4().simple());
    let digest = Sha256::digest(verifier.as_bytes());
    let challenge = URL_SAFE_NO_PAD.encode(digest);
    (verifier, challenge)
}

fn make_authorization_url(
    client_id: &str,
    redirect_uri: &str,
    state: &str,
    challenge: &str,
) -> Result<String, String> {
    let mut url = Url::parse(OAUTH_ENDPOINT)
        .map_err(|error| format!("Invalid Google OAuth endpoint: {error}"))?;
    url.query_pairs_mut()
        .append_pair("client_id", client_id)
        .append_pair("redirect_uri", redirect_uri)
        .append_pair("response_type", "code")
        .append_pair("scope", &format!("{DRIVE_SCOPE} openid email profile"))
        .append_pair("state", state)
        .append_pair("code_challenge", challenge)
        .append_pair("code_challenge_method", "S256")
        .append_pair("access_type", "offline")
        .append_pair("prompt", "select_account consent");
    Ok(url.into())
}

fn write_browser_response(stream: &mut TcpStream, success: bool) {
    let (status, title, message) = if success {
        ("200 OK", "Shihab is connected", "You can close this tab and return to Shihab.")
    } else {
        ("400 Bad Request", "Connection not completed", "Return to Shihab and try again.")
    };
    let body = format!(
        "<!doctype html><html lang=\"en\"><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width\"><title>{title}</title><body style=\"font-family:system-ui;max-width:38rem;margin:12vh auto;padding:2rem;line-height:1.6\"><h1>{title}</h1><p>{message}</p></body></html>"
    );
    let response = format!(
        "HTTP/1.1 {status}\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\nCache-Control: no-store\r\n\r\n{}",
        body.len(),
        body
    );
    let _ = stream.write_all(response.as_bytes());
    let _ = stream.flush();
}

fn receive_authorization_code(
    listener: TcpListener,
    redirect_uri: &str,
    expected_state: &str,
) -> Result<String, String> {
    listener.set_nonblocking(true).map_err(|error| error.to_string())?;
    let deadline = Instant::now() + Duration::from_secs(300);

    loop {
        if Instant::now() >= deadline {
            return Err("Google sign-in timed out. Start the connection again from Shihab.".into());
        }

        match listener.accept() {
            Ok((mut stream, _address)) => {
                stream.set_read_timeout(Some(Duration::from_secs(10))).ok();
                let mut request = [0_u8; 8192];
                let read = stream.read(&mut request).map_err(|error| {
                    format!("Could not read the Google sign-in response: {error}")
                })?;
                if read == 0 {
                    write_browser_response(&mut stream, false);
                    return Err("Google returned an empty sign-in response.".into());
                }

                let request_text = String::from_utf8_lossy(&request[..read]);
                let request_line = request_text.lines().next().unwrap_or_default();
                let callback_path = request_line.split_whitespace().nth(1).unwrap_or_default();
                let callback_url = Url::parse(&format!("{}{}", redirect_uri, callback_path.strip_prefix("/oauth2callback").unwrap_or("")))
                    .or_else(|_| {
                        let base = Url::parse(redirect_uri).map_err(|error| url::ParseError::from(error))?;
                        let mut callback = base;
                        callback.set_query(callback_path.split_once('?').map(|(_, query)| query));
                        Ok::<Url, url::ParseError>(callback)
                    })
                    .map_err(|error| format!("Invalid Google sign-in callback: {error}"))?;

                let params: std::collections::HashMap<String, String> =
                    callback_url.query_pairs().map(|(key, value)| (key.into_owned(), value.into_owned())).collect();

                let state = params.get("state").map(String::as_str).unwrap_or_default();
                if state != expected_state {
                    write_browser_response(&mut stream, false);
                    return Err("Google sign-in state validation failed. No account was connected.".into());
                }
                if let Some(error) = params.get("error") {
                    write_browser_response(&mut stream, false);
                    return Err(if error == "access_denied" {
                        "Google sign-in was cancelled.".into()
                    } else {
                        "Google sign-in could not be completed.".into()
                    });
                }
                let code = params.get("code").filter(|code| !code.is_empty()).cloned();
                match code {
                    Some(code) => {
                        write_browser_response(&mut stream, true);
                        return Ok(code);
                    }
                    None => {
                        write_browser_response(&mut stream, false);
                        return Err("Google did not return an authorization code.".into());
                    }
                }
            }
            Err(error) if error.kind() == std::io::ErrorKind::WouldBlock => {
                thread::sleep(Duration::from_millis(100));
            }
            Err(error) => return Err(format!("The local Google sign-in listener failed: {error}")),
        }
    }
}

fn google_error(response: reqwest::blocking::Response, context: &str) -> String {
    let status = response.status();
    let body = response.text().unwrap_or_default();
    let parsed: Value = serde_json::from_str(&body).unwrap_or(Value::Null);
    let description = parsed
        .get("error_description")
        .or_else(|| parsed.get("error").and_then(|error| error.get("message")))
        .and_then(Value::as_str)
        .unwrap_or("Google returned an unexpected response.");
    format!("{context} ({status}): {description}")
}

fn authorization_code_token_params<'a>(
    client_id: &'a str,
    client_secret: &'a str,
    code: &'a str,
    verifier: &'a str,
    redirect_uri: &'a str,
) -> [(&'static str, &'a str); 6] {
    [
        ("client_id", client_id),
        ("client_secret", client_secret),
        ("code", code),
        ("code_verifier", verifier),
        ("grant_type", "authorization_code"),
        ("redirect_uri", redirect_uri),
    ]
}

fn refresh_token_params<'a>(
    client_id: &'a str,
    client_secret: &'a str,
    refresh_token: &'a str,
) -> [(&'static str, &'a str); 4] {
    [
        ("client_id", client_id),
        ("client_secret", client_secret),
        ("refresh_token", refresh_token),
        ("grant_type", "refresh_token"),
    ]
}

fn exchange_authorization_code(
    client: &Client,
    client_id: &str,
    code: &str,
    verifier: &str,
    redirect_uri: &str,
) -> Result<OAuthTokenResponse, String> {
    let client_secret = oauth_client_secret()?;
    let params = authorization_code_token_params(client_id, client_secret, code, verifier, redirect_uri);
    let response = client.post(TOKEN_ENDPOINT)
        .form(&params)
        .send()
        .map_err(|error| format!("Could not exchange the Google authorization code: {error}"))?;
    if !response.status().is_success() {
        return Err(google_error(response, "Google rejected the authorization code"));
    }
    response.json::<OAuthTokenResponse>()
        .map_err(|error| format!("Google returned an invalid token response: {error}"))
}

fn refresh_access_token(client: &Client) -> Result<String, String> {
    let refresh_token = load_refresh_token()?
        .ok_or_else(|| "Google Drive is not connected. Connect your Google account again.".to_string())?;
    let client_id = include_str!("../google-oauth-client-id.txt").trim();
    if client_id.is_empty() {
        return Err("The public Google Desktop OAuth Client ID has not been configured in this Shihab build.".into());
    }

    let client_secret = oauth_client_secret()?;
    let params = refresh_token_params(client_id, client_secret, refresh_token.as_str());
    let response = client.post(TOKEN_ENDPOINT)
        .form(&params)
        .send()
        .map_err(|error| format!("Could not refresh Google Drive authorization: {error}"))?;
    if !response.status().is_success() {
        let message = google_error(response, "Google Drive authorization needs attention");
        if message.contains("invalid_grant") {
            let _ = clear_refresh_token();
        }
        return Err(message);
    }
    let token = response.json::<OAuthTokenResponse>()
        .map_err(|error| format!("Google returned an invalid refresh response: {error}"))?;
    Ok(token.access_token)
}

fn find_or_create_library_folder(client: &Client, access_token: &str) -> Result<String, String> {
    let query = "name = 'Shihab Library' and mimeType = 'application/vnd.google-apps.folder' and 'root' in parents and trashed = false and appProperties has { key='shihabApp' and value='shihab' } and appProperties has { key='shihabRole' and value='library-root' }";
    let response = client.get(format!("{DRIVE_API}/files"))
        .bearer_auth(access_token)
        .query(&[
            ("q", query),
            ("pageSize", "100"),
            ("fields", "files(id,name,mimeType,appProperties),nextPageToken"),
        ])
        .send()
        .map_err(|error| format!("Could not find the Shihab Drive folder: {error}"))?;
    if !response.status().is_success() {
        return Err(google_error(response, "Could not search Google Drive"));
    }
    let listing: DriveFileList = response.json()
        .map_err(|error| format!("Google Drive returned an invalid folder listing: {error}"))?;

    let matching: Vec<_> = listing.files.into_iter()
        .filter(|file| file.name == ROOT_FOLDER_NAME && file.mime_type.as_deref() == Some(ROOT_FOLDER_MIME))
        .collect();
    if matching.len() > 1 {
        return Err("More than one Shihab Library folder is registered for this app. Resolve the duplicate folders in Google Drive before connecting.".into());
    }
    if let Some(folder) = matching.first() {
        return Ok(folder.id.clone());
    }

    let response = client.post(format!("{DRIVE_API}/files"))
        .bearer_auth(access_token)
        .query(&[("fields", "id,name,mimeType,appProperties")])
        .json(&json!({
            "name": ROOT_FOLDER_NAME,
            "mimeType": ROOT_FOLDER_MIME,
            "appProperties": {
                "shihabApp": "shihab",
                "shihabRole": "library-root",
                "shihabSchema": "1"
            }
        }))
        .send()
        .map_err(|error| format!("Could not create the Shihab Drive folder: {error}"))?;
    if !response.status().is_success() {
        return Err(google_error(response, "Could not create the Shihab Drive folder"));
    }
    let folder: DriveFile = response.json()
        .map_err(|error| format!("Google Drive returned invalid folder metadata: {error}"))?;
    Ok(folder.id)
}

pub fn connect(client_id: &str) -> Result<DriveConnection, String> {
    if client_id.trim().is_empty() {
        return Err("The public Google Desktop OAuth Client ID is missing.".into());
    }
    oauth_client_secret()?;
    let listener = TcpListener::bind(("127.0.0.1", 0))
        .map_err(|error| format!("Could not start the local Google sign-in listener: {error}"))?;
    let port = listener.local_addr().map_err(|error| error.to_string())?.port();
    let redirect_uri = format!("http://127.0.0.1:{port}/oauth2callback");
    let state = Uuid::new_v4().simple().to_string();
    let (verifier, challenge) = pkce_pair();
    let auth_url = make_authorization_url(client_id, &redirect_uri, &state, &challenge)?;
    open::that(&auth_url).map_err(|error| format!("Could not open your default browser for Google sign-in: {error}"))?;

    let code = receive_authorization_code(listener, &redirect_uri, &state)?;
    let client = http_client()?;
    let tokens = exchange_authorization_code(&client, client_id, &code, &verifier, &redirect_uri)?;

    let refresh_token = match tokens.refresh_token {
        Some(token) if !token.trim().is_empty() => token,
        _ => load_refresh_token()?.ok_or_else(|| {
            "Google did not issue a refresh token. Remove Shihab's existing Google permission in your Google Account and connect again.".to_string()
        })?,
    };
    store_refresh_token(&refresh_token)?;

    let folder_id = find_or_create_library_folder(&client, &tokens.access_token)?;
    // Account identity is optional Drive metadata for Settings only. A profile
    // lookup failure must not prevent an otherwise successful Drive connection.
    let profile = client.get(USERINFO_ENDPOINT)
        .bearer_auth(&tokens.access_token)
        .send()
        .ok()
        .and_then(|response| response.error_for_status().ok())
        .and_then(|response| response.json::<GoogleAccountProfile>().ok());
    Ok(DriveConnection {
        folder_id,
        account_email: profile.as_ref().and_then(|value| value.email.clone()),
        account_name: profile.and_then(|value| value.name),
    })
}

pub fn disconnect() -> Result<(), String> {
    let token = load_refresh_token()?;
    clear_refresh_token()?;
    if let Some(refresh_token) = token {
        let client = http_client()?;
        // Local credentials are cleared even when the network is unavailable.
        let _ = client.post(REVOKE_ENDPOINT)
            .form(&[("token", refresh_token.as_str())])
            .send();
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn drive_file_identifiers_are_restricted_to_safe_api_path_characters() {
        assert!(valid_drive_file_id("abc-123_XYZ"));
        assert!(!valid_drive_file_id(""));
        assert!(!valid_drive_file_id("../private"));
        assert!(!valid_drive_file_id("id?alt=media"));
        assert!(!valid_drive_file_id("id/child"));
        assert!(!valid_drive_file_id(&"a".repeat(201)));
    }

    #[test]
    fn resumable_upload_url_is_limited_to_the_google_drive_upload_endpoint() {
        for url in [
            "https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&upload_id=abc",
            "https://www.googleapis.com/upload/drive/v3/files/file_123?uploadType=resumable&upload_id=abc",
        ] {
            assert!(validate_upload_session_url(url).is_ok(), "{url}");
        }

        for url in [
            "http://www.googleapis.com/upload/drive/v3/files?upload_id=abc",
            "https://evil.example/upload/drive/v3/files?upload_id=abc",
            "https://www.googleapis.com.evil.example/upload/drive/v3/files?upload_id=abc",
            "https://user@www.googleapis.com/upload/drive/v3/files?upload_id=abc",
            "https://www.googleapis.com:444/upload/drive/v3/files?upload_id=abc",
            "https://www.googleapis.com/upload/drive/v3/files/../other?upload_id=abc",
            "https://www.googleapis.com/upload/drive/v3/files?upload_id=abc#fragment",
        ] {
            assert!(validate_upload_session_url(url).is_err(), "{url}");
        }
    }

    #[test]
    fn drive_request_helpers_reject_invalid_ids_before_network_or_filesystem_access() {
        let session = DriveSession {
            client: Client::new(),
            access_token: "not-a-real-token".into(),
        };
        assert!(session.trash_file("../private").is_err());
        assert!(session.download_bytes("id?alt=media").is_err());
        assert!(session.ensure_child_folder("folder/other", "Notes", "notes").is_err());
        assert!(session.ensure_child_folder("safe-folder", "Notes\\' or '1'='1", "notes").is_err());
        assert!(session.list_role_files("folder' or '1'='1", "notes").is_err());
        assert!(session.list_role_files("safe-folder", "notes' or '1'='1").is_err());

        let directory = tempfile::tempdir().unwrap();
        let destination = directory.path().join("not-created").join("book.pdf");
        assert!(session.download_verified_with_progress(
            "../private",
            &destination,
            &"0".repeat(64),
            None,
            |_, _| {},
        ).is_err());
        assert!(!destination.parent().unwrap().exists());
    }

    #[test]
    fn pkce_challenge_is_sha256_base64url_without_padding() {
        let (verifier, challenge) = pkce_pair();
        assert_eq!(verifier.len(), 64);
        assert!(verifier.chars().all(|c| c.is_ascii_hexdigit()));
        assert_eq!(challenge.len(), 43);
        assert!(!challenge.contains('='));
        assert!(challenge.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_'));
    }

    #[test]
    fn upload_range_parser_reads_google_drive_resume_offset() {
        let range = reqwest::header::HeaderValue::from_static("bytes=0-8388607");
        assert_eq!(parse_upload_range(Some(&range), 20_000_000).unwrap(), Some(8_388_607));
        assert_eq!(parse_upload_range(None, 20_000_000).unwrap(), None);
    }

    #[test]
    fn upload_range_parser_rejects_ranges_beyond_the_file() {
        let range = reqwest::header::HeaderValue::from_static("bytes=0-100");
        assert!(parse_upload_range(Some(&range), 100).is_err());
    }

    #[test]
    fn authorization_code_exchange_includes_client_secret_and_pkce_verifier() {
        let params = authorization_code_token_params(
            "desktop-client-id",
            "desktop-client-secret",
            "authorization-code",
            "pkce-verifier",
            "http://127.0.0.1:54321/oauth2callback",
        );
        assert_eq!(params.iter().find(|pair| pair.0 == "client_secret").map(|pair| pair.1), Some("desktop-client-secret"));
        assert_eq!(params.iter().find(|pair| pair.0 == "code_verifier").map(|pair| pair.1), Some("pkce-verifier"));
        assert_eq!(params.iter().find(|pair| pair.0 == "grant_type").map(|pair| pair.1), Some("authorization_code"));
    }

    #[test]
    fn refresh_exchange_includes_client_secret() {
        let params = refresh_token_params("desktop-client-id", "desktop-client-secret", "refresh-token");
        assert_eq!(params.iter().find(|pair| pair.0 == "client_secret").map(|pair| pair.1), Some("desktop-client-secret"));
        assert_eq!(params.iter().find(|pair| pair.0 == "grant_type").map(|pair| pair.1), Some("refresh_token"));
    }

    #[test]
    fn authorization_url_requests_drive_and_userinfo_scopes() {
        let url = make_authorization_url(
            "public-client-id",
            "http://127.0.0.1:54321/oauth2callback",
            "state-value",
            "challenge-value",
        ).unwrap();
        let parsed = Url::parse(&url).unwrap();
        let params: std::collections::HashMap<String, String> = parsed.query_pairs()
            .map(|(key, value)| (key.into_owned(), value.into_owned()))
            .collect();
        assert_eq!(
            params.get("scope").map(String::as_str),
            Some("https://www.googleapis.com/auth/drive.file openid email profile")
        );
        assert_eq!(params.get("code_challenge_method").map(String::as_str), Some("S256"));
        assert_eq!(params.get("state").map(String::as_str), Some("state-value"));
        assert_eq!(params.get("redirect_uri").map(String::as_str), Some("http://127.0.0.1:54321/oauth2callback"));
        assert!(params.get("client_secret").is_none());
    }
}
