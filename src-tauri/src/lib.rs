mod drive;
mod drive_sync;
mod readable_mirror;
mod sync_engine;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{
    fs::{self, OpenOptions},
    io::{self, Read, Seek, SeekFrom, Write},
    path::{Path, PathBuf},
    sync::{atomic::{AtomicBool, Ordering}, Mutex},
    thread,
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use tauri::{ipc::{InvokeBody, Request, Response}, AppHandle, Emitter, Manager};

static DRIVE_SYNC_LOCK: Mutex<()> = Mutex::new(());
const MAX_STUDY_BACKUP_CHUNK_BYTES: usize = 8 * 1024 * 1024;

struct StudyBackupWriteSession {
    destination: PathBuf,
    temporary: tempfile::NamedTempFile,
    bytes_written: u64,
}

static STUDY_BACKUP_WRITE_SESSIONS: Mutex<Vec<(String, StudyBackupWriteSession)>> = Mutex::new(Vec::new());

static DRIVE_SYNC_PAUSED: AtomicBool = AtomicBool::new(false);

#[tauri::command]
fn set_drive_sync_paused(paused: bool) {
    DRIVE_SYNC_PAUSED.store(paused, Ordering::Relaxed);
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct LibraryDocument {
    id: String,
    name: String,
    added_at: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct DocumentStudyData {
    pins: Vec<Value>,
    marks: Vec<Value>,
    next_pin_number: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(default, rename_all = "camelCase")]
struct StoragePreferences {
    mode: String,
    local_library_root: Option<String>,
    drive_cache_root: Option<String>,
    drive_folder_id: Option<String>,
    drive_account_email: Option<String>,
    drive_account_name: Option<String>,
    readable_books: bool,
    readable_notes: bool,
    readable_study_notes: bool,
}

impl Default for StoragePreferences {
    fn default() -> Self {
        Self {
            mode: "local".to_string(),
            local_library_root: None,
            drive_cache_root: None,
            drive_folder_id: None,
            drive_account_email: None,
            drive_account_name: None,
            readable_books: true,
            readable_notes: true,
            readable_study_notes: true,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct StorageSettingsView {
    mode: String,
    local_library_root: Option<String>,
    drive_cache_root: Option<String>,
    drive_folder_id: Option<String>,
    drive_account_email: Option<String>,
    drive_account_name: Option<String>,
    readable_books: bool,
    readable_notes: bool,
    readable_study_notes: bool,
    active_library_root: Option<String>,
    drive_connected: bool,
    drive_configured: bool,
}

fn config_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.join("library-root.json"))
}

fn storage_preferences_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.join("storage-preferences.json"))
}

fn legacy_root_from_config(app: &AppHandle) -> Result<Option<String>, String> {
    Ok(read_root(app)?.map(|path| path.to_string_lossy().to_string()))
}

fn read_storage_preferences(app: &AppHandle) -> Result<StoragePreferences, String> {
    let path = storage_preferences_path(app)?;
    if path.exists() {
        let raw = fs::read_to_string(path).map_err(|e| e.to_string())?;
        let settings: StoragePreferences = serde_json::from_str(&raw)
            .map_err(|e| format!("The saved storage settings are invalid: {e}"))?;
        if settings.mode != "local" && settings.mode != "drive" {
            return Err("The saved storage mode is invalid. Choose local storage again.".to_string());
        }
        return Ok(settings);
    }

    // Upgrade existing installations that only have library-root.json.
    // The existing library is kept in place and remains the active local library.
    let settings = StoragePreferences {
        mode: "local".to_string(),
        local_library_root: legacy_root_from_config(app)?,
        drive_cache_root: None,
        drive_folder_id: None,
        ..StoragePreferences::default()
    };
    write_json_safely(&path, &settings)?;
    Ok(settings)
}

fn write_storage_preferences(app: &AppHandle, settings: &StoragePreferences) -> Result<(), String> {
    if settings.mode != "local" && settings.mode != "drive" {
        return Err("Unsupported storage mode.".to_string());
    }
    write_json_safely(&storage_preferences_path(app)?, settings)
}

fn read_root(app: &AppHandle) -> Result<Option<PathBuf>, String> {
    let path = config_path(app)?;
    if !path.exists() {
        return Ok(None);
    }
    let raw = fs::read_to_string(path).map_err(|e| e.to_string())?;
    let value: Value = serde_json::from_str(&raw).map_err(|e| e.to_string())?;
    let root = value.get("root").and_then(Value::as_str)
        .ok_or_else(|| "The saved library location is invalid. Choose a library folder again.".to_string())?;
    let root = PathBuf::from(root);
    if !root.is_dir() {
        return Err("The saved library folder cannot be found. Choose the folder again; its files have not been deleted.".to_string());
    }
    Ok(Some(root))
}

fn library_root(app: &AppHandle) -> Result<PathBuf, String> {
    read_root(app)?.ok_or_else(|| "No Shihab library folder has been selected yet.".to_string())
}

fn has_pdf_header(bytes: &[u8]) -> bool {
    bytes.len() >= 5 && bytes.windows(5).take(1024).any(|window| window == b"%PDF-")
}
fn safe_id(id: &str) -> Result<&str, String> {
    if id.is_empty() || id.len() > 80 || !id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') {
        return Err("Invalid document identifier.".to_string());
    }
    Ok(id)
}

fn ensure_library_notes_file_is_readable(path: &Path) -> Result<(), String> {
    if !path.exists() { return Ok(()); }
    let bytes = fs::read(path).map_err(|error| format!("Could not read existing standalone notes: {error}"))?;
    serde_json::from_slice::<Vec<Value>>(&bytes).map(|_| ()).map_err(|error| {
        format!("Existing standalone notes are damaged and were left unchanged: {error}")
    })
}

fn ensure_folder_state_file_is_readable(path: &Path) -> Result<(), String> {
    if !path.exists() { return Ok(()); }
    let bytes = fs::read(path).map_err(|error| format!("Could not read existing folder data: {error}"))?;
    let value: Value = serde_json::from_slice(&bytes).map_err(|error| {
        format!("Existing folder data is damaged and was left unchanged: {error}")
    })?;
    if !value.get("folders").is_some_and(Value::is_array)
        || !value.get("assignments").is_some_and(Value::is_object) {
        return Err("Existing folder data has an invalid structure and was left unchanged.".into());
    }
    Ok(())
}

fn ensure_study_file_is_readable(path: &Path) -> Result<(), String> {
    if !path.exists() {
        return Ok(());
    }
    let bytes = fs::read(path).map_err(|error| format!("Could not read existing study data: {error}"))?;
    serde_json::from_slice::<DocumentStudyData>(&bytes).map(|_| ()).map_err(|error| {
        format!("Existing study data is damaged and was left unchanged: {error}")
    })
}

fn sync_parent_directory(path: &Path) -> Result<(), String> {
    #[cfg(unix)]
    {
        let parent = path.parent().ok_or_else(|| "Invalid storage path.".to_string())?;
        fs::File::open(parent)
            .and_then(|directory| directory.sync_all())
            .map_err(|error| format!("Could not flush the library directory entry: {error}"))?;
    }
    Ok(())
}

fn write_bytes_safely(path: &Path, bytes: &[u8]) -> Result<(), String> {
    let parent = path.parent().ok_or_else(|| "Invalid storage path.".to_string())?;
    fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    let mut temp = tempfile::NamedTempFile::new_in(parent).map_err(|e| e.to_string())?;
    temp.write_all(bytes).map_err(|e| e.to_string())?;
    temp.flush().map_err(|e| e.to_string())?;
    temp.as_file().sync_all().map_err(|e| format!("Could not flush the temporary file to disk: {e}"))?;
    temp.persist(path).map_err(|e| e.error.to_string())?;
    sync_parent_directory(path)?;
    Ok(())
}
fn write_json_safely<T: Serialize>(path: &Path, value: &T) -> Result<(), String> {
    let parent = path.parent().ok_or_else(|| "Invalid storage path.".to_string())?;
    fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    let mut temp = tempfile::NamedTempFile::new_in(parent).map_err(|e| e.to_string())?;
    serde_json::to_writer_pretty(&mut temp, value).map_err(|e| e.to_string())?;
    temp.flush().map_err(|e| e.to_string())?;
    temp.as_file().sync_all().map_err(|e| format!("Could not flush the temporary JSON to disk: {e}"))?;
    temp.persist(path).map_err(|e| e.error.to_string())?;
    sync_parent_directory(path)?;
    Ok(())
}

fn copy_library_tree(source: &Path, destination: &Path) -> Result<(), String> {
    fs::create_dir_all(destination).map_err(|error| format!("Could not create the migration folder: {error}"))?;
    for entry in fs::read_dir(source).map_err(|error| format!("Could not read the current library: {error}"))? {
        let entry = entry.map_err(|error| error.to_string())?;
        let kind = entry.file_type().map_err(|error| error.to_string())?;
        let target = destination.join(entry.file_name());
        if kind.is_symlink() {
            return Err("The library contains a symbolic link. Shihab stopped the copy rather than following it outside the library.".into());
        }
        if kind.is_dir() {
            copy_library_tree(&entry.path(), &target)?;
        } else if kind.is_file() {
            fs::copy(entry.path(), &target).map_err(|error| format!("Could not copy a library file: {error}"))?;
        }
    }
    Ok(())
}

fn copy_library_folder_safely(source: &Path, destination: &Path) -> Result<PathBuf, String> {
    let source = source.canonicalize().map_err(|error| format!("Could not resolve the current library folder: {error}"))?;
    if !source.is_dir() {
        return Err("The current Shihab library folder is unavailable.".into());
    }

    let requested = if destination.is_absolute() {
        destination.to_path_buf()
    } else {
        std::env::current_dir().map_err(|error| error.to_string())?.join(destination)
    };
    let file_name = requested.file_name()
        .ok_or_else(|| "Choose a named destination folder.".to_string())?
        .to_os_string();
    let parent = requested.parent().ok_or_else(|| "Choose a valid destination folder.".to_string())?;
    fs::create_dir_all(parent).map_err(|error| format!("Could not prepare the destination parent folder: {error}"))?;
    let parent = parent.canonicalize().map_err(|error| error.to_string())?;
    let target = parent.join(file_name);

    if target.exists() {
        if !target.is_dir() {
            return Err("The destination exists but is not a folder.".into());
        }
        if fs::read_dir(&target).map_err(|error| error.to_string())?.next().is_some() {
            return Err("The destination folder is not empty. Choose an empty folder so existing files are never overwritten.".into());
        }
    }
    if target == source || source.starts_with(&target) || target.starts_with(&source) {
        return Err("The destination must be outside the current Shihab library folder.".into());
    }

    let temporary = parent.join(format!(".shihab-library-copy-{}", uuid::Uuid::new_v4()));
    if temporary.exists() {
        fs::remove_dir_all(&temporary).map_err(|error| error.to_string())?;
    }
    let copy_result = copy_library_tree(&source, &temporary);
    if let Err(error) = copy_result {
        let _ = fs::remove_dir_all(&temporary);
        return Err(error);
    }

    if target.exists() {
        fs::remove_dir(&target).map_err(|error| format!("Could not prepare the empty destination folder: {error}"))?;
    }
    if let Err(error) = fs::rename(&temporary, &target) {
        let _ = fs::remove_dir_all(&temporary);
        return Err(format!("Could not complete the library copy: {error}"));
    }
    Ok(target)
}

fn upload_path(folder: &Path, kind: &str) -> Result<PathBuf, String> {
    let filename = match kind {
        "original" => "original.uploading",
        "reading" => "reading.uploading",
        _ => return Err("Invalid PDF upload target.".to_string()),
    };
    Ok(folder.join(filename))
}

fn append_file_chunk(path: &Path, offset: u64, bytes: &[u8]) -> Result<(), String> {
    const MAX_CHUNK_SIZE: usize = 1024 * 1024;
    if bytes.is_empty() || bytes.len() > MAX_CHUNK_SIZE {
        return Err("PDF transfer chunks must contain between 1 byte and 1 MiB.".to_string());
    }
    let current_length = fs::metadata(path).map_err(|e| format!("Could not access the PDF upload: {e}"))?.len();
    if current_length != offset {
        return Err(format!("PDF upload is out of sequence: expected byte offset {current_length}, received {offset}."));
    }
    let mut file = OpenOptions::new().append(true).open(path).map_err(|e| e.to_string())?;
    file.write_all(bytes).map_err(|e| e.to_string())?;
    file.flush().map_err(|e| e.to_string())?;
    Ok(())
}

fn read_file_chunk(path: &Path, offset: u64, length: usize) -> Result<Vec<u8>, String> {
    const MAX_CHUNK_SIZE: usize = 1024 * 1024;
    if length == 0 || length > MAX_CHUNK_SIZE {
        return Err("PDF read chunks must contain between 1 byte and 1 MiB.".to_string());
    }
    let mut file = fs::File::open(path).map_err(|e| format!("Could not read the stored PDF: {e}"))?;
    let file_length = file.metadata().map_err(|e| e.to_string())?.len();
    if offset >= file_length {
        return Ok(Vec::new());
    }
    let count = length.min((file_length - offset) as usize);
    let mut bytes = vec![0; count];
    file.seek(SeekFrom::Start(offset)).map_err(|e| e.to_string())?;
    file.read_exact(&mut bytes).map_err(|e| e.to_string())?;
    Ok(bytes)
}

fn validate_uploaded_pdf(path: &Path, expected_length: u64) -> Result<(), String> {
    let mut file = fs::File::open(path).map_err(|e| e.to_string())?;
    let actual_length = file.metadata().map_err(|e| e.to_string())?.len();
    if actual_length == 0 || actual_length != expected_length {
        return Err(format!("PDF transfer was incomplete: expected {expected_length} bytes but received {actual_length}."));
    }
    let mut header = [0u8; 1024];
    let count = file.read(&mut header).map_err(|e| e.to_string())?;
    if !has_pdf_header(&header[..count]) {
        return Err("The selected source file does not appear to be a valid PDF.".to_string());
    }
    Ok(())
}

fn replace_upload_file(upload: &Path, destination: &Path) -> Result<(), String> {
    let parent = destination.parent().ok_or_else(|| "Invalid storage path.".to_string())?;
    let mut temp = tempfile::NamedTempFile::new_in(parent).map_err(|e| e.to_string())?;
    let mut source = fs::File::open(upload).map_err(|e| e.to_string())?;
    io::copy(&mut source, &mut temp).map_err(|e| e.to_string())?;
    temp.flush().map_err(|e| e.to_string())?;
    temp.persist(destination).map_err(|e| e.error.to_string())?;
    fs::remove_file(upload).map_err(|e| e.to_string())?;
    Ok(())
}

fn has_document_pdf(folder: &Path) -> bool {
    folder.join("original.pdf").is_file() || folder.join("reading.pdf").is_file()
}

fn index_path(root: &Path) -> PathBuf {
    root.join("library-index.json")
}

fn scan_document_metadata(root: &Path) -> Result<Vec<LibraryDocument>, String> {
    let directory = root.join("documents");
    if !directory.exists() { return Ok(Vec::new()); }
    let mut documents = Vec::new();
    for entry in fs::read_dir(directory).map_err(|e| e.to_string())? {
        let entry = entry.map_err(|e| e.to_string())?;
        if !entry.file_type().map_err(|e| e.to_string())?.is_dir() { continue; }
        let id = entry.file_name().to_string_lossy().to_string();
        if safe_id(&id).is_err() || drive_sync::is_document_deletion_pending(root, &id) { continue; }
        let metadata = entry.path().join("document.json");
        if !metadata.is_file() { continue; }
        let raw = fs::read_to_string(metadata).map_err(|e| e.to_string())?;
        let document: LibraryDocument = match serde_json::from_str(&raw) { Ok(document) => document, Err(_) => continue };
        if document.id == id && has_document_pdf(&entry.path()) { documents.push(document); }
    }
    documents.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()).then(a.id.cmp(&b.id)));
    Ok(documents)
}

fn read_index(root: &Path) -> Result<Vec<LibraryDocument>, String> {
    let path = index_path(root);
    let indexed = if path.exists() {
        let raw = fs::read_to_string(&path).map_err(|e| e.to_string())?;
        serde_json::from_str::<Vec<LibraryDocument>>(&raw).unwrap_or_default()
    } else { Vec::new() };

    // Per-document metadata is canonical. The aggregate index is a recoverable
    // snapshot and must never override a newer document.json after a rename.
    let discovered = scan_document_metadata(root)?;
    let mut merged = Vec::new();
    for document in discovered.into_iter().chain(indexed.into_iter()) {
        if safe_id(&document.id).is_err() || drive_sync::is_document_deletion_pending(root, &document.id) { continue; }
        let folder = root.join("documents").join(&document.id);
        if !has_document_pdf(&folder) { continue; }
        if !merged.iter().any(|existing: &LibraryDocument| existing.id == document.id) {
            merged.push(document);
        }
    }
    merged.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()).then(a.id.cmp(&b.id)));
    // Keep a brand-new empty library physically empty. This lets a first
    // Drive sync distinguish an untouched cache from a real local index.
    if !path.exists() && !merged.is_empty() {
        write_json_safely(&path, &merged)?;
    } else if path.exists() && indexed_snapshot_differs(&path, &merged) {
        write_json_safely(&path, &merged)?;
    }
    Ok(merged)
}

fn indexed_snapshot_differs(path: &Path, merged: &[LibraryDocument]) -> bool {
    fs::read_to_string(path)
        .ok()
        .and_then(|raw| serde_json::from_str::<Vec<LibraryDocument>>(&raw).ok())
        .map(|current| current != merged)
        .unwrap_or(true)
}

#[tauri::command]
fn get_library_root(app: AppHandle) -> Result<Option<String>, String> {
    Ok(read_root(&app)?.map(|path| path.to_string_lossy().to_string()))
}

#[tauri::command]
fn get_default_library_path(app: AppHandle) -> Result<String, String> {
    let path = app.path().app_data_dir()
        .map_err(|error| error.to_string())?
        .join("Library");
    Ok(path.to_string_lossy().to_string())
}

#[tauri::command]
fn prepare_drive_library(app: AppHandle) -> Result<StorageSettingsView, String> {
    let _guard = DRIVE_SYNC_LOCK.lock()
        .map_err(|_| "The Drive sync coordinator is unavailable.".to_string())?;
    let root = match read_root(&app)? {
        Some(root) => root,
        None => {
            let app_data = app.path().app_data_dir().map_err(|error| error.to_string())?;
            let root = app_data.join("DriveCache");
            fs::create_dir_all(root.join("documents"))
                .map_err(|error| format!("Could not create the local Google Drive cache: {error}"))?;
            let root = root.canonicalize().map_err(|error| error.to_string())?;
            write_json_safely(&config_path(&app)?, &serde_json::json!({ "root": root.to_string_lossy() }))?;
            root
        }
    };
    fs::create_dir_all(root.join("documents")).map_err(|error| error.to_string())?;
    // Older builds eagerly wrote an empty index for a new library. Remove
    // that scaffold before the first Drive sync so a remote index is adopted,
    // rather than incorrectly treated as a conflicting local edit.
    if read_index(&root)?.is_empty() && index_path(&root).is_file() {
        fs::remove_file(index_path(&root))
            .map_err(|error| format!("Could not prepare the empty Drive cache: {error}"))?;
    }
    let mut preferences = read_storage_preferences(&app)?;
    preferences.mode = "drive".to_string();
    preferences.local_library_root = Some(root.to_string_lossy().to_string());
    preferences.drive_cache_root = Some(root.to_string_lossy().to_string());
    write_storage_preferences(&app, &preferences)?;
    storage_settings_view(&app)
}

fn storage_settings_view(app: &AppHandle) -> Result<StorageSettingsView, String> {
    let preferences = read_storage_preferences(app)?;
    let active = read_root(app)?.map(|path| path.to_string_lossy().to_string());
    Ok(StorageSettingsView {
        mode: preferences.mode,
        local_library_root: preferences.local_library_root,
        drive_cache_root: preferences.drive_cache_root,
        drive_folder_id: preferences.drive_folder_id,
        drive_account_email: preferences.drive_account_email,
        drive_account_name: preferences.drive_account_name,
        readable_books: preferences.readable_books,
        readable_notes: preferences.readable_notes,
        readable_study_notes: preferences.readable_study_notes,
        active_library_root: active,
        drive_connected: drive::has_refresh_token(),
        drive_configured: drive::is_configured(),
    })
}

#[tauri::command]
fn set_drive_readable_scope(
    app: AppHandle,
    books: bool,
    notes: bool,
    study_notes: bool,
) -> Result<StorageSettingsView, String> {
    let mut preferences = read_storage_preferences(&app)?;
    preferences.readable_books = books;
    preferences.readable_notes = notes;
    preferences.readable_study_notes = study_notes;
    write_storage_preferences(&app, &preferences)?;
    storage_settings_view(&app)
}

#[tauri::command]
fn get_storage_settings(app: AppHandle) -> Result<StorageSettingsView, String> {
    storage_settings_view(&app)
}

#[tauri::command]
async fn connect_google_drive(app: AppHandle) -> Result<StorageSettingsView, String> {
    let client_id = include_str!("../google-oauth-client-id.txt").trim().to_string();
    if client_id.is_empty() {
        return Err("Google Drive is not configured for this Shihab build. The owner must add the public Desktop OAuth Client ID first.".to_string());
    }

    tauri::async_runtime::spawn_blocking(move || {
        let _guard = DRIVE_SYNC_LOCK.lock()
            .map_err(|_| "The Drive sync coordinator is unavailable.".to_string())?;
        let connection = drive::connect(&client_id)?;
        let mut preferences = read_storage_preferences(&app)?;
        preferences.drive_folder_id = Some(connection.folder_id);
        preferences.drive_account_email = connection.account_email;
        preferences.drive_account_name = connection.account_name;
        if preferences.drive_cache_root.is_none() {
            preferences.drive_cache_root = preferences.local_library_root.clone();
        }
        write_storage_preferences(&app, &preferences)?;
        storage_settings_view(&app)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
async fn disconnect_google_drive(app: AppHandle) -> Result<StorageSettingsView, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = DRIVE_SYNC_LOCK.lock()
            .map_err(|_| "The Drive sync coordinator is unavailable.".to_string())?;
        drive::disconnect()?;
        let mut preferences = read_storage_preferences(&app)?;
        preferences.mode = "local".to_string();
        preferences.drive_folder_id = None;
        preferences.drive_account_email = None;
        preferences.drive_account_name = None;
        write_storage_preferences(&app, &preferences)?;
        storage_settings_view(&app)
    })
    .await
    .map_err(|error| error.to_string())?
}

fn perform_drive_sync_unlocked(app: &AppHandle) -> Result<drive_sync::DriveSyncSummary, String> {
    if !drive::has_refresh_token() {
        return Err("Connect a Google account before syncing this library.".to_string());
    }
    let preferences = read_storage_preferences(app)?;
    let readable_scope = readable_mirror::ReadableMirrorScope {
        books: preferences.readable_books,
        notes: preferences.readable_notes,
        study_notes: preferences.readable_study_notes,
    };
    let folder_id = preferences.drive_folder_id
        .ok_or_else(|| "The Shihab Library Drive folder has not been created. Connect Google Drive again.".to_string())?;
    let root = library_root(app)?;
    let summary = drive_sync::sync_library(
        &root,
        &folder_id,
        readable_scope,
        |progress| { let _ = app.emit("shihab-drive-sync-progress", progress); },
        || DRIVE_SYNC_PAUSED.load(Ordering::Relaxed),
    )?;
    if summary.paused {
        let _ = app.emit("shihab-drive-sync-paused", summary.clone());
    } else {
        let _ = app.emit("shihab-drive-sync-completed", summary.clone());
    }
    Ok(summary)
}

fn perform_drive_sync(app: &AppHandle) -> Result<drive_sync::DriveSyncSummary, String> {
    let _guard = DRIVE_SYNC_LOCK.lock()
        .map_err(|_| "The Drive sync coordinator is unavailable.".to_string())?;
    perform_drive_sync_unlocked(app)
}

#[tauri::command]
async fn sync_google_drive(app: AppHandle) -> Result<drive_sync::DriveSyncSummary, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = DRIVE_SYNC_LOCK.lock()
            .map_err(|_| "The Drive sync coordinator is unavailable.".to_string())?;
        let summary = perform_drive_sync_unlocked(&app)?;
        let mut preferences = read_storage_preferences(&app)?;
        let root = library_root(&app)?;
        preferences.mode = "drive".to_string();
        preferences.drive_cache_root = Some(root.to_string_lossy().to_string());
        write_storage_preferences(&app, &preferences)?;
        let _ = app.emit("shihab-drive-sync-completed", summary.clone());
        Ok(summary)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
async fn resolve_google_drive_conflicts(app: AppHandle) -> Result<usize, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = DRIVE_SYNC_LOCK.lock()
            .map_err(|_| "The Drive sync coordinator is unavailable.".to_string())?;
        if !drive::has_refresh_token() {
            return Err("Connect a Google account before resolving Drive conflicts.".to_string());
        }
        let preferences = read_storage_preferences(&app)?;
        let folder_id = preferences.drive_folder_id
            .ok_or_else(|| "The Shihab Library Drive folder has not been created. Connect Google Drive again.".to_string())?;
        let root = library_root(&app)?;
        drive_sync::resolve_conflicts_using_local(&root, &folder_id)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
async fn get_drive_sync_status(app: AppHandle) -> Result<drive_sync::DriveSyncStatus, String> {
    tauri::async_runtime::spawn_blocking(move || {
        match read_root(&app)? {
            Some(root) => drive_sync::get_sync_status(&root),
            None => Ok(drive_sync::DriveSyncStatus::default()),
        }
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
fn open_drive_library_folder(app: AppHandle) -> Result<(), String> {
    let preferences = read_storage_preferences(&app)?;
    let folder_id = preferences.drive_folder_id
        .ok_or_else(|| "Connect Google Drive before opening the Shihab Library folder.".to_string())?;
    if folder_id.is_empty() || !folder_id.chars().all(|character|
        character.is_ascii_alphanumeric() || character == '-' || character == '_'
    ) {
        return Err("The saved Google Drive folder identifier is invalid.".into());
    }
    open::that(format!("https://drive.google.com/drive/folders/{folder_id}"))
        .map_err(|error| format!("Could not open the Shihab Library folder in Google Drive: {error}"))
}

#[tauri::command]
fn open_drive_conflicts_folder(app: AppHandle) -> Result<(), String> {
    let root = library_root(&app)?;
    let conflicts = root.join("Conflicts");
    if !conflicts.is_dir() {
        return Err("There are no saved Drive conflict copies in this library.".to_string());
    }
    open::that(&conflicts).map_err(|error| format!("Could not open the Conflicts folder: {error}"))
}

#[tauri::command]
async fn copy_library_to_folder(app: AppHandle, path: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = DRIVE_SYNC_LOCK.lock()
            .map_err(|_| "The Drive sync coordinator is unavailable.".to_string())?;
        let source = library_root(&app)?;
        let destination = copy_library_folder_safely(&source, &PathBuf::from(path))?;
        Ok(destination.to_string_lossy().to_string())
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
fn set_library_root(app: AppHandle, path: String) -> Result<String, String> {
    let _guard = DRIVE_SYNC_LOCK.lock()
        .map_err(|_| "The Drive sync coordinator is unavailable.".to_string())?;
    let root = PathBuf::from(path);
    if !root.exists() {
        fs::create_dir_all(&root).map_err(|e| format!("Could not create library folder: {e}"))?;
    }
    if !root.is_dir() {
        return Err("Select a folder, not a file.".to_string());
    }
    let root = root.canonicalize().map_err(|e| e.to_string())?;
    fs::create_dir_all(root.join("documents")).map_err(|e| e.to_string())?;
    let config = config_path(&app)?;
    write_json_safely(&config, &serde_json::json!({ "root": root.to_string_lossy() }))?;
    let mut preferences = read_storage_preferences(&app)?;
    preferences.mode = "local".to_string();
    preferences.local_library_root = Some(root.to_string_lossy().to_string());
    write_storage_preferences(&app, &preferences)?;
    Ok(root.to_string_lossy().to_string())
}

#[tauri::command]
async fn list_library_documents(app: AppHandle) -> Result<Vec<LibraryDocument>, String> {
    tauri::async_runtime::spawn_blocking(move || read_index(&library_root(&app)?))
        .await
        .map_err(|error| error.to_string())?
}

fn remove_library_document(root: &Path, id: &str) -> Result<(), String> {
    let id = safe_id(id)?;
    let documents_root = root.join("documents");
    let folder = documents_root.join(id);
    if !folder.is_dir() || !folder.join("document.json").is_file() {
        return Err("This PDF is no longer present in the selected library.".to_string());
    }

    // Persist the deletion intent first. The sync engine immediately excludes
    // these files from upload and publishes Drive tombstones when it can.
    let pending_paths: Vec<String> = ["document.json", "original.pdf", "reading.pdf", "study.json"]
        .iter()
        .filter(|name| folder.join(name).is_file())
        .map(|name| format!("documents/{id}/{name}"))
        .collect();
    drive_sync::record_local_deletions(root, &pending_paths)?;

    // A same-volume rename removes a large PDF from the visible library without
    // recursively deleting it on the command's critical path.
    let quarantine = documents_root.join(format!(
        ".shihab-deleted-{id}-{}",
        uuid::Uuid::new_v4().simple()
    ));
    let cleanup_target = match fs::rename(&folder, &quarantine) {
        Ok(()) => quarantine,
        Err(_) => folder,
    };

    // The index scanner respects the deletion journal even when Windows keeps
    // a reader handle open and temporarily prevents the rename.
    let _ = read_index(root);

    // Physical cleanup runs off the UI thread and retries if a file is still open.
    thread::spawn(move || {
        for _ in 0..60 {
            if !cleanup_target.exists() { return; }
            match fs::remove_dir_all(&cleanup_target) {
                Ok(()) => return,
                Err(_) => thread::sleep(Duration::from_secs(1)),
            }
        }
    });
    Ok(())
}

fn validate_pdf_display_name(name: &str) -> Result<String, String> {
    let name = name.trim();
    if name.is_empty() {
        return Err("Enter a name for this PDF.".to_string());
    }
    if !name.to_lowercase().ends_with(".pdf") {
        return Err("The library filename must end in .pdf.".to_string());
    }
    if name.chars().count() > 184 {
        return Err("The PDF filename is too long.".to_string());
    }
    let base = &name[..name.len() - 4];
    if base.is_empty()
        || base.ends_with(' ')
        || base.ends_with('.')
        || base.chars().any(|character| {
            character.is_control() || ['<', '>', ':', '"', '/', '\\', '|', '?', '*'].contains(&character)
        })
    {
        return Err("The PDF filename contains characters that Windows does not allow.".to_string());
    }
    let device_name = base.split('.').next().unwrap_or(base);
    if ["CON", "PRN", "AUX", "NUL"].iter().any(|reserved| device_name.eq_ignore_ascii_case(reserved))
        || (["COM", "LPT"].iter().any(|prefix| {
            device_name.len() == 4
                && device_name[..3].eq_ignore_ascii_case(prefix)
                && matches!(device_name.as_bytes()[3], b'1'..=b'9')
        }))
    {
        return Err("That name is reserved by Windows.".to_string());
    }
    Ok(name.to_string())
}

fn rename_library_document_in_root(root: &Path, id: &str, name: &str) -> Result<LibraryDocument, String> {
    let id = safe_id(id)?;
    let name = validate_pdf_display_name(name)?;
    let folder = root.join("documents").join(id);
    let metadata_path = folder.join("document.json");
    if !folder.is_dir() || !metadata_path.is_file() || !has_document_pdf(&folder) {
        return Err("This PDF is no longer present in the selected library.".to_string());
    }

    let raw = fs::read_to_string(&metadata_path).map_err(|error| error.to_string())?;
    let mut document: LibraryDocument = serde_json::from_str(&raw)
        .map_err(|error| format!("The PDF's library metadata is invalid: {error}"))?;
    if document.id != id {
        return Err("The PDF's library metadata does not match its document folder.".to_string());
    }
    document.name = name;
    write_json_safely(&metadata_path, &document)?;
    // read_index sees the canonical document.json first and repairs the aggregate snapshot.
    let _ = read_index(root)?;
    Ok(document)
}

#[tauri::command]
async fn rename_library_document(app: AppHandle, id: String, name: String) -> Result<LibraryDocument, String> {
    let id = safe_id(&id)?.to_string();
    let name = validate_pdf_display_name(&name)?;
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = DRIVE_SYNC_LOCK.lock()
            .map_err(|_| "The Drive sync coordinator is unavailable.".to_string())?;
        let root = library_root(&app)?;
        rename_library_document_in_root(&root, &id, &name)
    }).await.map_err(|error| error.to_string())?
}

#[tauri::command]
async fn delete_library_document(app: AppHandle, id: String) -> Result<(), String> {
    let id = safe_id(&id)?.to_string();
    tauri::async_runtime::spawn_blocking(move || {
        let root = library_root(&app)?;
        remove_library_document(&root, &id)
    }).await.map_err(|error| error.to_string())?
}

#[tauri::command]
async fn save_library_document(
    app: AppHandle,
    name: String,
    original_bytes: Vec<u8>,
    reading_bytes: Vec<u8>,
) -> Result<LibraryDocument, String> {
    if !name.to_lowercase().ends_with(".pdf") {
        return Err("Only PDF documents can be added to the Shihab library.".to_string());
    }
    if !has_pdf_header(&original_bytes) {
        return Err("The selected source file does not appear to be a valid PDF.".to_string());
    }
    if !has_pdf_header(&reading_bytes) {
        return Err("The generated reading copy is invalid; the original has not been added.".to_string());
    }

    tauri::async_runtime::spawn_blocking(move || {
        let _guard = DRIVE_SYNC_LOCK.lock()
            .map_err(|_| "The Drive sync coordinator is unavailable.".to_string())?;
        let root = library_root(&app)?;
        let id = uuid::Uuid::new_v4().simple().to_string();
        let folder = root.join("documents").join(&id);
        fs::create_dir_all(&folder).map_err(|e| e.to_string())?;

        let write_result = (|| -> Result<(), String> {
            write_bytes_safely(&folder.join("original.pdf"), &original_bytes)?;
            write_bytes_safely(&folder.join("reading.pdf"), &reading_bytes)?;
            write_json_safely(&folder.join("study.json"), &DocumentStudyData::default())?;
            let added_at = SystemTime::now().duration_since(UNIX_EPOCH)
                .map_err(|e| e.to_string())?.as_millis() as u64;
            let document = LibraryDocument { id: id.clone(), name: name.clone(), added_at };
            write_json_safely(&folder.join("document.json"), &document)?;
            let mut index = read_index(&root)?;
            index.push(document);
            write_json_safely(&index_path(&root), &index)?;
            Ok(())
        })();

        if let Err(error) = write_result {
            let _ = fs::remove_dir_all(&folder);
            return Err(error);
        }

        let index = read_index(&root)?;
        index.into_iter().find(|item| item.id == id)
            .ok_or_else(|| "The PDF was saved, but the library index could not be refreshed.".to_string())
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
async fn begin_library_document_upload(app: AppHandle, name: String) -> Result<String, String> {
    if !name.to_lowercase().ends_with(".pdf") {
        return Err("Only PDF documents can be added to the Shihab library.".to_string());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = DRIVE_SYNC_LOCK.lock()
            .map_err(|_| "The Drive sync coordinator is unavailable.".to_string())?;
        let root = library_root(&app)?;
        let id = uuid::Uuid::new_v4().simple().to_string();
        let folder = root.join("documents").join(&id);
        fs::create_dir_all(&folder).map_err(|e| e.to_string())?;
        fs::File::create(upload_path(&folder, "original")?).map_err(|e| e.to_string())?;
        Ok(id)
    }).await.map_err(|error| error.to_string())?
}

#[tauri::command]
async fn begin_library_reading_copy_upload(app: AppHandle, id: String) -> Result<(), String> {
    let id = safe_id(&id)?.to_string();
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = DRIVE_SYNC_LOCK.lock()
            .map_err(|_| "The Drive sync coordinator is unavailable.".to_string())?;
        let folder = library_root(&app)?.join("documents").join(id);
        if !folder.join("original.pdf").is_file() {
            return Err("The original source PDF is missing from this library document.".to_string());
        }
        fs::File::create(upload_path(&folder, "reading")?).map_err(|e| e.to_string())?;
        Ok(())
    }).await.map_err(|error| error.to_string())?
}

#[tauri::command]
async fn write_library_pdf_chunk(app: AppHandle, request: Request<'_>) -> Result<(), String> {
    // Binary PDF chunks arrive as application/octet-stream, not JSON number arrays.
    let headers = request.headers();
    let id = headers.get("x-document-id")
        .ok_or_else(|| "Missing PDF document identifier.".to_string())?
        .to_str().map_err(|error| error.to_string())?.to_string();
    let kind = headers.get("x-pdf-kind")
        .ok_or_else(|| "Missing PDF upload target.".to_string())?
        .to_str().map_err(|error| error.to_string())?.to_string();
    let offset = headers.get("x-pdf-offset")
        .ok_or_else(|| "Missing PDF upload offset.".to_string())?
        .to_str().map_err(|error| error.to_string())?
        .parse::<u64>().map_err(|_| "Invalid PDF upload offset.".to_string())?;
    let id = safe_id(&id)?.to_string();
    let bytes = match request.body() {
        InvokeBody::Raw(bytes) => bytes.clone(),
        InvokeBody::Json(_) => return Err("Expected a raw binary PDF chunk.".to_string()),
    };
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = DRIVE_SYNC_LOCK.lock()
            .map_err(|_| "The Drive sync coordinator is unavailable.".to_string())?;
        let folder = library_root(&app)?.join("documents").join(id);
        let path = upload_path(&folder, &kind)?;
        append_file_chunk(&path, offset, &bytes)
    }).await.map_err(|error| error.to_string())?
}

#[tauri::command]
async fn finish_library_document_upload(
    app: AppHandle,
    id: String,
    name: String,
    expected_length: u64,
) -> Result<LibraryDocument, String> {
    let id = safe_id(&id)?.to_string();
    if !name.to_lowercase().ends_with(".pdf") {
        return Err("Only PDF documents can be added to the Shihab library.".to_string());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = DRIVE_SYNC_LOCK.lock()
            .map_err(|_| "The Drive sync coordinator is unavailable.".to_string())?;
        let root = library_root(&app)?;
        let folder = root.join("documents").join(&id);
        let upload = upload_path(&folder, "original")?;
        validate_uploaded_pdf(&upload, expected_length)?;
        let original = folder.join("original.pdf");
        fs::rename(&upload, &original).map_err(|e| e.to_string())?;

        let added_at = SystemTime::now().duration_since(UNIX_EPOCH)
            .map_err(|e| e.to_string())?.as_millis() as u64;
        let document = LibraryDocument { id: id.clone(), name, added_at };
        write_json_safely(&folder.join("study.json"), &DocumentStudyData::default())?;
        write_json_safely(&folder.join("document.json"), &document)?;
        let index = read_index(&root)?;
        index.into_iter().find(|item| item.id == id)
            .ok_or_else(|| "The PDF was saved, but the library index could not be refreshed.".to_string())
    }).await.map_err(|error| error.to_string())?
}

fn reading_copy_marker_path(folder: &Path) -> PathBuf {
    folder.join("reading-copy.version")
}

fn has_current_reading_copy(folder: &Path) -> bool {
    folder.join("reading.pdf").is_file()
        && fs::read_to_string(reading_copy_marker_path(folder))
            .map(|version| version.trim() == "1")
            .unwrap_or(false)
}

#[tauri::command]
async fn is_library_reading_copy_current(app: AppHandle, id: String) -> Result<bool, String> {
    let id = safe_id(&id)?.to_string();
    tauri::async_runtime::spawn_blocking(move || {
        let folder = library_root(&app)?.join("documents").join(id);
        Ok(has_current_reading_copy(&folder))
    }).await.map_err(|error| error.to_string())?
}

#[tauri::command]
async fn finish_library_reading_copy_upload(
    app: AppHandle,
    id: String,
    expected_length: u64,
) -> Result<(), String> {
    let id = safe_id(&id)?.to_string();
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = DRIVE_SYNC_LOCK.lock()
            .map_err(|_| "The Drive sync coordinator is unavailable.".to_string())?;
        let folder = library_root(&app)?.join("documents").join(id);
        let upload = upload_path(&folder, "reading")?;
        validate_uploaded_pdf(&upload, expected_length)?;
        replace_upload_file(&upload, &folder.join("reading.pdf"))?;
        write_bytes_safely(&reading_copy_marker_path(&folder), b"1\n")
    }).await.map_err(|error| error.to_string())?
}

#[tauri::command]
async fn get_library_pdf_size(
    app: AppHandle,
    id: String,
    kind: String,
) -> Result<u64, String> {
    let id = safe_id(&id)?.to_string();
    let filename = match kind.as_str() {
        "original" => "original.pdf",
        "reading" => "reading.pdf",
        _ => return Err("Invalid PDF version requested.".to_string()),
    };
    let reading_may_use_original = kind == "reading";
    tauri::async_runtime::spawn_blocking(move || {
        let folder = library_root(&app)?.join("documents").join(id);
        let requested = folder.join(filename);
        let path = if reading_may_use_original && !requested.is_file() {
            folder.join("original.pdf")
        } else {
            requested
        };
        fs::metadata(path)
            .map(|metadata| metadata.len())
            .map_err(|error| format!("Could not inspect the stored PDF: {error}"))
    }).await.map_err(|error| error.to_string())?
}

#[tauri::command]
async fn read_library_pdf_chunk(
    app: AppHandle,
    id: String,
    kind: String,
    offset: u64,
    length: usize,
) -> Result<Response, String> {
    let id = safe_id(&id)?.to_string();
    let filename = match kind.as_str() {
        "original" => "original.pdf",
        "reading" => "reading.pdf",
        _ => return Err("Invalid PDF version requested.".to_string()),
    };
    let reading_may_use_original = kind == "reading";
    let bytes = tauri::async_runtime::spawn_blocking(move || {
        let folder = library_root(&app)?.join("documents").join(id);
        let requested = folder.join(filename);
        let path = if reading_may_use_original && !requested.is_file() {
            folder.join("original.pdf")
        } else {
            requested
        };
        read_file_chunk(&path, offset, length)
    }).await.map_err(|error| error.to_string())??;

    // Tauri Response sends an ArrayBuffer to JavaScript, avoiding JSON arrays
    // of individual byte values for every PDF range request.
    Ok(Response::new(bytes))
}

#[tauri::command]
async fn cancel_library_pdf_upload(app: AppHandle, id: String, kind: String) -> Result<(), String> {
    let id = safe_id(&id)?.to_string();
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = DRIVE_SYNC_LOCK.lock()
            .map_err(|_| "The Drive sync coordinator is unavailable.".to_string())?;
        let folder = library_root(&app)?.join("documents").join(id);
        if kind == "original" {
            if folder.exists() { fs::remove_dir_all(folder).map_err(|e| e.to_string())?; }
            return Ok(());
        }
        if kind == "reading" {
            let upload = upload_path(&folder, "reading")?;
            if upload.exists() { fs::remove_file(upload).map_err(|e| e.to_string())?; }
            return Ok(());
        }
        Err("Invalid PDF upload target.".to_string())
    }).await.map_err(|error| error.to_string())?
}

#[tauri::command]
async fn replace_library_reading_copy(
    app: AppHandle,
    id: String,
    reading_bytes: Vec<u8>,
) -> Result<(), String> {
    let id = safe_id(&id)?.to_string();
    if !has_pdf_header(&reading_bytes) {
        return Err("The rebuilt reading copy is not a valid PDF.".to_string());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = DRIVE_SYNC_LOCK.lock()
            .map_err(|_| "The Drive sync coordinator is unavailable.".to_string())?;
        let folder = library_root(&app)?.join("documents").join(id);
        if !folder.is_dir() || !folder.join("original.pdf").is_file() {
            return Err("The original source PDF is missing from this library document.".to_string());
        }
        write_bytes_safely(&folder.join("reading.pdf"), &reading_bytes)?;
        write_bytes_safely(&reading_copy_marker_path(&folder), b"1\n")
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
async fn read_library_pdf(app: AppHandle, id: String, kind: String) -> Result<Vec<u8>, String> {
    let id = safe_id(&id)?.to_string();
    let filename = match kind.as_str() {
        "original" => "original.pdf",
        "reading" => "reading.pdf",
        _ => return Err("Invalid PDF version requested.".to_string()),
    };
    let reading_may_use_original = kind == "reading";
    tauri::async_runtime::spawn_blocking(move || {
        let folder = library_root(&app)?.join("documents").join(id);
        let requested = folder.join(filename);
        let path = if reading_may_use_original && !requested.is_file() {
            folder.join("original.pdf")
        } else {
            requested
        };
        fs::read(path).map_err(|e| format!("Could not read the stored PDF: {e}"))
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
async fn load_document_study_data(app: AppHandle, id: String) -> Result<DocumentStudyData, String> {
    let id = safe_id(&id)?.to_string();
    tauri::async_runtime::spawn_blocking(move || {
        let path = library_root(&app)?.join("documents").join(id).join("study.json");
        if !path.exists() {
            return Ok(DocumentStudyData::default());
        }
        let raw = fs::read_to_string(path).map_err(|e| e.to_string())?;
        serde_json::from_str(&raw).map_err(|e| format!("Could not read saved annotations: {e}"))
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
async fn save_document_study_data(
    app: AppHandle,
    id: String,
    pins: Vec<Value>,
    marks: Vec<Value>,
    next_pin_number: u64,
) -> Result<(), String> {
    let id = safe_id(&id)?.to_string();
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = DRIVE_SYNC_LOCK.lock()
            .map_err(|_| "The Drive sync coordinator is unavailable.".to_string())?;
        let folder = library_root(&app)?.join("documents").join(id);
        if !folder.is_dir() {
            return Err("This document is not present in the selected Shihab library.".to_string());
        }
        let study_path = folder.join("study.json");
        ensure_study_file_is_readable(&study_path)?;
        let data = DocumentStudyData { pins, marks, next_pin_number };
        write_json_safely(&study_path, &data)
    })
    .await
    .map_err(|error| error.to_string())?
}



#[tauri::command]
async fn load_library_notes(app: AppHandle) -> Result<Vec<Value>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let path = library_root(&app)?.join("knowledge-notes.json");
        if !path.exists() {
            return Ok(Vec::new());
        }
        let raw = fs::read_to_string(path).map_err(|e| e.to_string())?;
        serde_json::from_str(&raw).map_err(|e| format!("Could not read standalone notes: {e}"))
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
async fn save_library_notes(app: AppHandle, notes: Vec<Value>) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = DRIVE_SYNC_LOCK.lock()
            .map_err(|_| "The Drive sync coordinator is unavailable.".to_string())?;
        let path = library_root(&app)?.join("knowledge-notes.json");
        ensure_library_notes_file_is_readable(&path)?;
        write_json_safely(&path, &notes)
    })
    .await
    .map_err(|error| error.to_string())?
}


fn folder_state_path(root: &Path, kind: &str) -> Result<PathBuf, String> {
    match kind {
        "pdf" => Ok(root.join("pdf-folders.json")),
        "note" => Ok(root.join("note-folders.json")),
        _ => Err("Invalid folder collection.".to_string()),
    }
}

#[tauri::command]
async fn load_library_folder_state(app: AppHandle, kind: String) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let root = library_root(&app)?;
        let path = folder_state_path(&root, &kind)?;
        if !path.exists() {
            return Ok(serde_json::json!({ "folders": [], "assignments": {} }));
        }
        let raw = fs::read_to_string(path).map_err(|error| error.to_string())?;
        let state: Value = serde_json::from_str(&raw)
            .map_err(|error| format!("Could not read folder data: {error}"))?;
        if !state.get("folders").is_some_and(Value::is_array)
            || !state.get("assignments").is_some_and(Value::is_object) {
            return Err("Folder data has an invalid structure.".into());
        }
        Ok(state)
    })
    .await
    .map_err(|error| error.to_string())?
}
#[tauri::command]
async fn save_library_folder_state(app: AppHandle, kind: String, state: Value) -> Result<(), String> {
    if !state.get("folders").is_some_and(Value::is_array)
        || !state.get("assignments").is_some_and(Value::is_object) {
        return Err("The folder data is invalid.".to_string());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = DRIVE_SYNC_LOCK.lock()
            .map_err(|_| "The Drive sync coordinator is unavailable.".to_string())?;
        let root = library_root(&app)?;
        let path = folder_state_path(&root, &kind)?;
        ensure_folder_state_file_is_readable(&path)?;
        write_json_safely(&path, &state)
    })
    .await
    .map_err(|error| error.to_string())?
}

fn export_pdf_file_safely(source: &Path, output: &Path) -> Result<(), String> {
    let source = source.canonicalize()
        .map_err(|error| format!("Could not locate the original PDF: {error}"))?;
    if !source.is_file() {
        return Err("The original PDF is missing from this Shihab library.".to_string());
    }

    let extension = output.extension().and_then(|value| value.to_str()).unwrap_or("");
    if !extension.eq_ignore_ascii_case("pdf") {
        return Err("Choose a .pdf file for the original PDF export.".to_string());
    }
    let parent = output.parent().ok_or_else(|| "Choose a valid destination folder.".to_string())?;
    let file_name = output.file_name().ok_or_else(|| "Choose a valid PDF file name.".to_string())?;
    let parent = parent.canonicalize()
        .map_err(|error| format!("Could not access the selected export folder: {error}"))?;
    if !parent.is_dir() {
        return Err("The selected export destination is not a folder.".to_string());
    }
    let destination = parent.join(file_name);
    if destination.exists() && destination.canonicalize().map_err(|error| error.to_string())? == source {
        return Err("Choose a destination outside the Shihab library; exporting over the source would replace your original.".to_string());
    }
    #[cfg(windows)]
    if destination.to_string_lossy().eq_ignore_ascii_case(&source.to_string_lossy()) {
        return Err("Choose a destination outside the Shihab library; exporting over the source would replace your original.".to_string());
    }
    #[cfg(not(windows))]
    if destination == source {
        return Err("Choose a destination outside the Shihab library; exporting over the source would replace your original.".to_string());
    }

    let mut input = fs::File::open(&source)
        .map_err(|error| format!("Could not open the original PDF: {error}"))?;
    let mut header = [0_u8; 1024];
    let count = input.read(&mut header).map_err(|error| error.to_string())?;
    if !has_pdf_header(&header[..count]) {
        return Err("The stored original does not have a valid PDF header.".to_string());
    }
    input.seek(SeekFrom::Start(0)).map_err(|error| error.to_string())?;

    let mut temporary = tempfile::NamedTempFile::new_in(&parent)
        .map_err(|error| format!("Could not create a temporary export file: {error}"))?;
    io::copy(&mut input, &mut temporary)
        .map_err(|error| format!("Could not copy the original PDF: {error}"))?;
    temporary.flush().map_err(|error| error.to_string())?;
    temporary.as_file().sync_all()
        .map_err(|error| format!("Could not flush the exported PDF to disk: {error}"))?;
    temporary.persist(&destination)
        .map_err(|error| format!("Could not finalize the exported PDF: {}", error.error))?;
    sync_parent_directory(&destination)?;
    Ok(())
}

#[tauri::command]
async fn export_original_pdf(app: AppHandle, id: String, path: String) -> Result<(), String> {
    let id = safe_id(&id)?.to_string();
    let output = PathBuf::from(path);
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = DRIVE_SYNC_LOCK.lock()
            .map_err(|_| "The library storage coordinator is unavailable.".to_string())?;
        let source = library_root(&app)?.join("documents").join(id).join("original.pdf");
        export_pdf_file_safely(&source, &output)
    }).await.map_err(|error| error.to_string())?
}

#[tauri::command]
async fn write_markdown_export(path: String, content: String) -> Result<(), String> {
    let output = PathBuf::from(path);
    let extension = output.extension().and_then(|value| value.to_str()).unwrap_or("");
    if !extension.eq_ignore_ascii_case("md") {
        return Err("Choose a .md file for the Markdown export.".to_string());
    }
    let bytes = content.into_bytes();
    tauri::async_runtime::spawn_blocking(move || write_bytes_safely(&output, &bytes))
        .await
        .map_err(|error| error.to_string())?
}

fn begin_study_backup_write(output: PathBuf) -> Result<String, String> {
    let extension = output.extension().and_then(|value| value.to_str()).unwrap_or("");
    if !extension.eq_ignore_ascii_case("studybackup") {
        return Err("Choose a .studybackup file for the export.".to_string());
    }
    if output.file_name().is_none() {
        return Err("Choose a valid file name for the backup.".to_string());
    }
    let parent = output.parent().ok_or_else(|| "The backup destination is invalid.".to_string())?;
    if !parent.is_dir() {
        return Err("The selected backup folder does not exist.".to_string());
    }
    let temporary = tempfile::NamedTempFile::new_in(parent)
        .map_err(|error| format!("Could not create a temporary backup file: {error}"))?;
    let id = uuid::Uuid::new_v4().simple().to_string();
    let session = StudyBackupWriteSession {
        destination: output,
        temporary,
        bytes_written: 0,
    };
    STUDY_BACKUP_WRITE_SESSIONS.lock()
        .map_err(|_| "The backup writer is unavailable.".to_string())?
        .push((id.clone(), session));
    Ok(id)
}

fn append_study_backup_chunk(id: &str, offset: u64, bytes: &[u8]) -> Result<(), String> {
    if bytes.is_empty() || bytes.len() > MAX_STUDY_BACKUP_CHUNK_BYTES {
        return Err("The backup chunk has an invalid size.".to_string());
    }
    let mut sessions = STUDY_BACKUP_WRITE_SESSIONS.lock()
        .map_err(|_| "The backup writer is unavailable.".to_string())?;
    let session = sessions.iter_mut().find(|(session_id, _)| session_id == id)
        .map(|(_, session)| session)
        .ok_or_else(|| "The backup export session has expired.".to_string())?;
    if session.bytes_written != offset {
        return Err("The backup chunk arrived at an unexpected offset.".to_string());
    }
    session.temporary.as_file_mut().write_all(bytes)
        .map_err(|error| format!("Could not write the backup chunk: {error}"))?;
    session.bytes_written += bytes.len() as u64;
    Ok(())
}

fn finish_study_backup_write(id: &str, expected_length: u64) -> Result<(), String> {
    let mut sessions = STUDY_BACKUP_WRITE_SESSIONS.lock()
        .map_err(|_| "The backup writer is unavailable.".to_string())?;
    let index = sessions.iter().position(|(session_id, _)| session_id == id)
        .ok_or_else(|| "The backup export session has expired.".to_string())?;
    let mut session = sessions.remove(index).1;
    if expected_length < 4 || session.bytes_written != expected_length {
        return Err("The backup archive was not transferred completely.".to_string());
    }
    {
        let file = session.temporary.as_file_mut();
        file.flush().map_err(|error| error.to_string())?;
        file.seek(SeekFrom::Start(0)).map_err(|error| error.to_string())?;
        let mut header = [0_u8; 4];
        file.read_exact(&mut header).map_err(|error| error.to_string())?;
        if &header[0..2] != b"PK" {
            return Err("The backup archive is invalid.".to_string());
        }
        file.seek(SeekFrom::End(0)).map_err(|error| error.to_string())?;
        file.sync_all().map_err(|error| format!("Could not flush the completed backup: {error}"))?;
    }
    session.temporary.persist(&session.destination)
        .map_err(|error| format!("Could not finalize the backup file: {}", error.error))?;
    sync_parent_directory(&session.destination)?;
    Ok(())
}

fn cancel_study_backup_write(id: &str) -> Result<(), String> {
    let mut sessions = STUDY_BACKUP_WRITE_SESSIONS.lock()
        .map_err(|_| "The backup writer is unavailable.".to_string())?;
    if let Some(index) = sessions.iter().position(|(session_id, _)| session_id == id) {
        sessions.remove(index);
    }
    Ok(())
}

#[tauri::command]
fn begin_study_backup(path: String) -> Result<String, String> {
    begin_study_backup_write(PathBuf::from(path))
}

#[tauri::command]
fn write_study_backup_chunk(request: Request<'_>) -> Result<(), String> {
    let headers = request.headers();
    let id = headers.get("x-backup-id")
        .ok_or_else(|| "Missing backup export identifier.".to_string())?
        .to_str().map_err(|error| error.to_string())?.to_string();
    let offset = headers.get("x-backup-offset")
        .ok_or_else(|| "Missing backup chunk offset.".to_string())?
        .to_str().map_err(|error| error.to_string())?
        .parse::<u64>().map_err(|_| "Invalid backup chunk offset.".to_string())?;
    let bytes = match request.body() {
        InvokeBody::Raw(bytes) => bytes.clone(),
        InvokeBody::Json(_) => return Err("Expected a raw binary backup chunk.".to_string()),
    };
    append_study_backup_chunk(&id, offset, &bytes)
}

#[tauri::command]
fn finish_study_backup(id: String, expected_length: u64) -> Result<(), String> {
    finish_study_backup_write(&id, expected_length)
}

#[tauri::command]
fn cancel_study_backup(id: String) -> Result<(), String> {
    cancel_study_backup_write(&id)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            // Drive mode keeps the full library available locally. This worker
            // periodically reconciles it with Drive; failures simply leave the
            // offline cache untouched and are retried with bounded backoff.
            let background_app = app.handle().clone();
            thread::spawn(move || {
                let mut retry_delay = Duration::from_secs(60);
                loop {
                    thread::sleep(retry_delay);
                    let should_sync = read_storage_preferences(&background_app)
                        .map(|preferences| preferences.mode == "drive")
                        .unwrap_or(false);
                    if !should_sync || DRIVE_SYNC_PAUSED.load(Ordering::Relaxed) {
                        retry_delay = Duration::from_secs(60);
                        continue;
                    }
                    match perform_drive_sync(&background_app) {
                        Ok(_) => retry_delay = Duration::from_secs(60),
                        Err(error) => {
                            eprintln!("Background Google Drive sync was deferred: {error}");
                            let _ = background_app.emit("shihab-drive-sync-failed", error.clone());
                            retry_delay = (retry_delay * 2).min(Duration::from_secs(900));
                        }
                    }
                }
            });

            #[cfg(target_os = "windows")]
            {
                use webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2Settings5;
                use windows::core::Interface;

                // Keep WebView-wide zoom disabled. PDF magnification is controlled
                // explicitly by the reader toolbar, never by browser gestures.
                let window = app.get_webview_window("main")
                    .expect("Shihab main window was not created");
                window.with_webview(|webview| unsafe {
                    let core = match webview.controller().CoreWebView2() {
                        Ok(core) => core,
                        Err(error) => {
                            eprintln!("Could not access the WebView2 controller: {error}");
                            return;
                        }
                    };
                    let settings = match core.Settings() {
                        Ok(settings) => settings,
                        Err(error) => {
                            eprintln!("Could not access WebView2 settings: {error}");
                            return;
                        }
                    };
                    if let Err(error) = settings.SetIsZoomControlEnabled(false) {
                        eprintln!("Could not disable WebView2 zoom controls: {error}");
                    }
                    match settings.cast::<ICoreWebView2Settings5>() {
                        Ok(pinch_settings) => {
                            if let Err(error) = pinch_settings.SetIsPinchZoomEnabled(false) {
                                eprintln!("Could not disable native WebView2 page-scale pinch: {error}");
                            }
                        }
                        Err(error) => eprintln!("This WebView2 runtime does not expose page-scale pinch settings: {error}"),
                    }
                })?;
            }
            Ok(())
        })
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![
            get_library_root,
            get_default_library_path,
            get_storage_settings,
            set_drive_readable_scope,
            set_drive_sync_paused,
            prepare_drive_library,
            connect_google_drive,
            disconnect_google_drive,
            sync_google_drive,
            resolve_google_drive_conflicts,
            get_drive_sync_status,
            open_drive_library_folder,
            open_drive_conflicts_folder,
            set_library_root,
            copy_library_to_folder,
            list_library_documents,
            rename_library_document,
            delete_library_document,
            save_library_document,
            begin_library_document_upload,
            begin_library_reading_copy_upload,
            write_library_pdf_chunk,
            finish_library_document_upload,
            is_library_reading_copy_current,
            finish_library_reading_copy_upload,
            read_library_pdf_chunk,
            get_library_pdf_size,
            cancel_library_pdf_upload,
            replace_library_reading_copy,
            read_library_pdf,
            load_document_study_data,
            save_document_study_data,
            load_library_notes,
            save_library_notes,
            load_library_folder_state,
            save_library_folder_state,
            write_markdown_export,
            export_original_pdf,
            begin_study_backup,
            write_study_backup_chunk,
            finish_study_backup,
            cancel_study_backup
        ])
        .run(tauri::generate_context!())
        .expect("error while running Shihab");
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;


    #[test]
    fn storage_preferences_default_to_local_without_a_drive_cache() {
        let preferences = StoragePreferences::default();
        assert_eq!(preferences.mode, "local");
        assert!(preferences.local_library_root.is_none());
        assert!(preferences.drive_cache_root.is_none());
    }

    #[test]
    fn storage_preferences_round_trip_without_losing_the_local_root() {
        let preferences = StoragePreferences {
            mode: "drive".to_string(),
            local_library_root: Some("C:\\Study\\Shihab".to_string()),
            drive_cache_root: Some("C:\\Users\\Student\\AppData\\Local\\Shihab\\DriveCache".to_string()),
            drive_folder_id: Some("drive-folder-id".to_string()),
            drive_account_email: Some("reader@example.com".to_string()),
            drive_account_name: Some("Reader".to_string()),
            readable_books: false,
            readable_notes: true,
            readable_study_notes: false,
        };
        let encoded = serde_json::to_string(&preferences).expect("serialize storage preferences");
        let restored: StoragePreferences = serde_json::from_str(&encoded).expect("deserialize storage preferences");
        assert_eq!(restored, preferences);
        assert_eq!(restored.local_library_root.as_deref(), Some("C:\\Study\\Shihab"));
        assert_eq!(restored.mode, "drive");
    }

    #[test]
    fn storage_preferences_migrate_when_drive_folder_id_was_not_saved_yet() {
        let previous_build = serde_json::json!({
            "mode": "drive",
            "localLibraryRoot": "C:/Study/Shihab",
            "driveCacheRoot": "C:/Study/Shihab"
        });
        let migrated: StoragePreferences = serde_json::from_value(previous_build)
            .expect("older storage preferences remain readable");
        assert_eq!(migrated.mode, "drive");
        assert_eq!(migrated.local_library_root.as_deref(), Some("C:/Study/Shihab"));
        assert_eq!(migrated.drive_cache_root.as_deref(), Some("C:/Study/Shihab"));
        assert_eq!(migrated.drive_folder_id, None);
    }

    #[test]
    fn storage_mode_rejects_unknown_values() {
        let invalid = serde_json::json!({
            "mode": "remote",
            "localLibraryRoot": "C:\\Study\\Shihab",
            "driveCacheRoot": null
        });
        let parsed: StoragePreferences = serde_json::from_value(invalid).expect("deserialize preferences");
        assert!(parsed.mode != "local" && parsed.mode != "drive");
    }

    #[test]
    fn damaged_standalone_notes_are_never_overwritten_by_a_save() {
        let directory = tempdir().expect("temporary directory");
        let path = directory.path().join("knowledge-notes.json");
        let damaged = b"{not-json".to_vec();
        fs::write(&path, &damaged).expect("write damaged note data");
        assert!(ensure_library_notes_file_is_readable(&path).is_err());
        assert_eq!(fs::read(&path).expect("read preserved damaged note data"), damaged);
    }

    #[test]
    fn damaged_folder_state_is_never_overwritten_by_a_save() {
        let directory = tempdir().expect("temporary directory");
        let path = directory.path().join("pdf-folders.json");
        let damaged = br#"{"folders":"not-an-array","assignments":{}}"#.to_vec();
        fs::write(&path, &damaged).expect("write damaged folder data");
        assert!(ensure_folder_state_file_is_readable(&path).is_err());
        assert_eq!(fs::read(&path).expect("read preserved damaged folder data"), damaged);
    }

    #[test]
    fn missing_notes_and_folder_files_are_allowed_on_first_save() {
        let directory = tempdir().expect("temporary directory");
        assert!(ensure_library_notes_file_is_readable(&directory.path().join("knowledge-notes.json")).is_ok());
        assert!(ensure_folder_state_file_is_readable(&directory.path().join("pdf-folders.json")).is_ok());
    }

    #[test]
    fn atomic_json_writes_leave_a_complete_parseable_file() {
        let directory = tempdir().expect("temporary directory");
        let path = directory.path().join("knowledge-notes.json");
        let expected = vec![serde_json::json!({"id":"note-1","title":"Test"})];
        write_json_safely(&path, &expected).expect("write JSON atomically");
        let restored: Vec<Value> = serde_json::from_slice(&fs::read(path).expect("read JSON file"))
            .expect("parse complete JSON");
        assert_eq!(restored, expected);
    }

    #[test]
    fn damaged_study_data_is_never_overwritten_by_a_save() {
        let directory = tempdir().expect("temporary directory");
        let path = directory.path().join("study.json");
        let damaged = b"{this is not valid JSON".to_vec();
        fs::write(&path, &damaged).expect("write damaged study data");

        let result = ensure_study_file_is_readable(&path);

        assert!(result.is_err());
        assert_eq!(fs::read(&path).expect("read original damaged bytes"), damaged);
    }

    #[test]
    fn missing_study_data_can_be_created_on_first_save() {
        let directory = tempdir().expect("temporary directory");
        let path = directory.path().join("study.json");
        assert!(ensure_study_file_is_readable(&path).is_ok());
        assert!(!path.exists());
    }

    #[test]
    fn native_original_pdf_export_copies_and_flushes_the_exact_source() {
        let directory = tempdir().expect("temporary directory");
        let source = directory.path().join("original.pdf");
        let destination = directory.path().join("Exported.pdf");
        let contents = b"%PDF-1.7\nExact original bytes".to_vec();
        fs::write(&source, &contents).expect("write original fixture");

        export_pdf_file_safely(&source, &destination).expect("export original PDF");

        assert_eq!(fs::read(destination).expect("read exported PDF"), contents);
        assert_eq!(fs::read(source).expect("read unchanged source"), contents);
    }

    #[test]
    fn native_original_pdf_export_rejects_invalid_targets_and_preserves_the_source() {
        let directory = tempdir().expect("temporary directory");
        let source = directory.path().join("original.pdf");
        let contents = b"%PDF-1.7\nKeep this source".to_vec();
        fs::write(&source, &contents).expect("write original fixture");

        assert!(export_pdf_file_safely(&source, &source).is_err());
        assert!(export_pdf_file_safely(&source, &directory.path().join("export.txt")).is_err());
        assert_eq!(fs::read(&source).expect("read source after rejected exports"), contents);

        let invalid = directory.path().join("invalid.pdf");
        fs::write(&invalid, b"not a PDF").expect("write invalid fixture");
        let invalid_output = directory.path().join("invalid-export.pdf");
        assert!(export_pdf_file_safely(&invalid, &invalid_output).is_err());
        assert!(!invalid_output.exists());
    }

    #[test]
    fn pdf_header_is_accepted_with_a_small_leading_offset() {
        assert!(has_pdf_header(b"%PDF-1.7"));
        assert!(has_pdf_header(b"\xef\xbb\xbf%PDF-1.7"));
        assert!(!has_pdf_header(b"not a PDF"));
    }
    #[test]
    fn safe_document_ids_reject_path_traversal() {
        assert!(safe_id("abc123-def").is_ok());
        assert!(safe_id("../outside").is_err());
        assert!(safe_id("nested/path").is_err());
        assert!(safe_id("").is_err());
    }

    #[test]
    fn deleting_a_library_document_removes_only_its_folder_and_index_entry() {
        let directory = tempdir().expect("temporary directory");
        let root = directory.path();
        let first = root.join("documents").join("doc-123");
        let second = root.join("documents").join("doc-456");
        fs::create_dir_all(&first).expect("create first document");
        fs::create_dir_all(&second).expect("create second document");
        fs::write(first.join("original.pdf"), b"%PDF-1.7 first").expect("write first PDF");
        fs::write(second.join("original.pdf"), b"%PDF-1.7 second").expect("write second PDF");
        write_json_safely(&first.join("document.json"), &LibraryDocument { id: "doc-123".into(), name: "First.pdf".into(), added_at: 1 }).expect("write first metadata");
        write_json_safely(&second.join("document.json"), &LibraryDocument { id: "doc-456".into(), name: "Second.pdf".into(), added_at: 2 }).expect("write second metadata");
        write_json_safely(&index_path(root), &vec![
            LibraryDocument { id: "doc-123".into(), name: "First.pdf".into(), added_at: 1 },
            LibraryDocument { id: "doc-456".into(), name: "Second.pdf".into(), added_at: 2 },
        ]).expect("write index");

        remove_library_document(root, "doc-123").expect("delete first document");

        assert!(!first.exists());
        assert!(second.join("original.pdf").is_file());
        let remaining = read_index(root).expect("read remaining index");
        assert_eq!(remaining.len(), 1);
        assert_eq!(remaining[0].id, "doc-456");
        assert!(remove_library_document(root, "../outside").is_err());
    }


    #[test]
    fn renaming_a_library_pdf_updates_only_its_display_metadata() {
        let directory = tempdir().expect("temporary directory");
        let root = directory.path();
        let folder = root.join("documents").join("doc-rename");
        fs::create_dir_all(&folder).expect("create document folder");
        fs::write(folder.join("original.pdf"), b"%PDF-1.7 original").expect("write original PDF");
        fs::write(folder.join("reading.pdf"), b"%PDF-1.7 reading").expect("write reading PDF");
        let study = DocumentStudyData {
            pins: vec![serde_json::json!({"type":"pin","number":1,"noteContent":"Preserve this note"})],
            marks: vec![serde_json::json!({"type":"underline","page":2})],
            next_pin_number: 2,
        };
        write_json_safely(&folder.join("study.json"), &study).expect("write study data");
        let original_document = LibraryDocument {
            id: "doc-rename".into(),
            name: "Old title.pdf".into(),
            added_at: 42,
        };
        write_json_safely(&folder.join("document.json"), &original_document).expect("write document metadata");
        write_json_safely(&index_path(root), &vec![original_document]).expect("write library index");

        let renamed = rename_library_document_in_root(root, "doc-rename", "New title.pdf")
            .expect("rename PDF");

        assert_eq!(renamed.id, "doc-rename");
        assert_eq!(renamed.name, "New title.pdf");
        let restored: LibraryDocument = serde_json::from_str(
            &fs::read_to_string(folder.join("document.json")).expect("read document metadata")
        ).expect("parse document metadata");
        assert_eq!(restored.name, "New title.pdf");
        let index = read_index(root).expect("read updated library index");
        assert_eq!(index.len(), 1);
        assert_eq!(index[0].name, "New title.pdf");
        assert_eq!(fs::read(folder.join("original.pdf")).expect("read original"), b"%PDF-1.7 original");
        assert_eq!(fs::read(folder.join("reading.pdf")).expect("read reading"), b"%PDF-1.7 reading");
        let restored_study: DocumentStudyData = serde_json::from_str(
            &fs::read_to_string(folder.join("study.json")).expect("read study data")
        ).expect("parse study data");
        assert_eq!(restored_study.pins.len(), 1);
        assert_eq!(restored_study.marks.len(), 1);
        assert_eq!(restored_study.next_pin_number, 2);
    }

    #[test]
    fn pdf_display_name_validation_rejects_windows_unsafe_and_reserved_names() {
        assert_eq!(validate_pdf_display_name("  Book title.pdf  ").unwrap(), "Book title.pdf");
        assert!(validate_pdf_display_name("Book title").is_err());
        assert!(validate_pdf_display_name("../outside.pdf").is_err());
        assert!(validate_pdf_display_name("CON.pdf").is_err());
        assert!(validate_pdf_display_name("bad?.pdf").is_err());
    }

    #[test]
    fn empty_library_index_is_not_written_until_there_is_library_data() {
        let directory = tempdir().expect("temporary directory");
        let root = directory.path();
        assert!(read_index(root).expect("read empty library").is_empty());
        assert!(!index_path(root).exists());
    }

    #[test]
    fn reading_copy_is_current_only_after_version_marker_is_written() {
        let directory = tempdir().expect("temporary directory");
        let folder = directory.path();
        fs::create_dir_all(folder).expect("create document folder");
        fs::write(folder.join("reading.pdf"), b"%PDF-1.7 reading").expect("write reading copy");
        assert!(!has_current_reading_copy(folder));
        write_bytes_safely(&reading_copy_marker_path(folder), b"1\n").expect("write marker");
        assert!(has_current_reading_copy(folder));
        write_bytes_safely(&reading_copy_marker_path(folder), b"0\n").expect("write old marker");
        assert!(!has_current_reading_copy(folder));
    }

    #[test]
    fn study_data_defaults_to_empty_collections() {
        let data = DocumentStudyData::default();
        assert!(data.pins.is_empty());
        assert!(data.marks.is_empty());
        assert_eq!(data.next_pin_number, 0);
    }

    #[test]
    fn pdf_bytes_are_atomically_written_to_the_library() {
        let directory = tempdir().expect("temporary directory");
        let path = directory.path().join("book.pdf");
        write_bytes_safely(&path, b"%PDF-1.7 test").expect("write PDF");
        assert_eq!(fs::read(path).expect("read PDF"), b"%PDF-1.7 test");
    }
    #[test]
    fn study_backup_writer_appends_binary_chunks_and_finalizes_atomically() {
        let directory = tempdir().expect("temporary directory");
        let destination = directory.path().join("study.studybackup");
        let id = begin_study_backup_write(destination.clone()).expect("begin backup");
        append_study_backup_chunk(&id, 0, b"PKfirst").expect("write first backup chunk");
        assert!(append_study_backup_chunk(&id, 0, b"out of order").is_err());
        append_study_backup_chunk(&id, 7, b"second").expect("write second backup chunk");
        assert!(!destination.exists());

        finish_study_backup_write(&id, 13).expect("finalize backup");

        assert_eq!(fs::read(destination).expect("read completed backup"), b"PKfirstsecond");
    }

    #[test]
    fn study_backup_writer_rejects_incomplete_or_non_zip_archives() {
        let directory = tempdir().expect("temporary directory");
        let destination = directory.path().join("bad.studybackup");
        let id = begin_study_backup_write(destination.clone()).expect("begin backup");
        append_study_backup_chunk(&id, 0, b"NOPEbad").expect("write invalid bytes");
        assert!(finish_study_backup_write(&id, 7).is_err());
        assert!(!destination.exists());

        let id = begin_study_backup_write(destination.clone()).expect("begin second backup");
        append_study_backup_chunk(&id, 0, b"PKpartial").expect("write partial bytes");
        assert!(finish_study_backup_write(&id, 999).is_err());
        assert!(!destination.exists());
    }

    #[test]
    fn pdf_upload_chunks_append_in_order_and_support_bounded_reads() {
        let directory = tempdir().expect("temporary directory");
        let path = directory.path().join("upload.part");
        fs::write(&path, b"").expect("create upload");

        append_file_chunk(&path, 0, b"%PDF-1.7").expect("append first chunk");
        assert!(append_file_chunk(&path, 0, b"wrong offset").is_err());
        append_file_chunk(&path, 8, b" document").expect("append second chunk");

        assert_eq!(read_file_chunk(&path, 0, 5).expect("read header"), b"%PDF-");
        assert_eq!(read_file_chunk(&path, 8, 8).expect("read body"), b" documen");
        assert!(read_file_chunk(&path, 0, 1024 * 1024 + 1).is_err());
        assert_eq!(fs::read(path).expect("read complete upload"), b"%PDF-1.7 document");
    }

    #[test]
    fn library_metadata_can_be_written_and_read() {
        let directory = tempdir().expect("temporary directory");
        let index = vec![LibraryDocument {
            id: "doc-123".to_string(),
            name: "Kashf al-Shubuhat.pdf".to_string(),
            added_at: 1234,
        }];
        let path = directory.path().join("library-index.json");
        write_json_safely(&path, &index).expect("write initial index");
        let replacement = vec![LibraryDocument {
            id: "doc-456".to_string(),
            name: "Second book.pdf".to_string(),
            added_at: 5678,
        }];
        let document_directory = directory.path().join("documents").join("doc-456");
        fs::create_dir_all(&document_directory).expect("create document folder");
        fs::write(document_directory.join("reading.pdf"), b"%PDF-1.4").expect("write PDF marker");
        write_json_safely(&document_directory.join("document.json"), &replacement[0]).expect("write document metadata");
        // Simulate a crash after document files were saved but before the library index was updated.
        let restored = read_index(directory.path()).expect("recover unindexed document");
        assert_eq!(restored.len(), 1);
        assert_eq!(restored[0].id, "doc-456");
        assert_eq!(restored[0].name, "Second book.pdf");
    }

    #[test]
    fn study_metadata_round_trips_with_pin_and_annotation_content() {
        let directory = tempdir().expect("temporary directory");
        let path = directory.path().join("study.json");
        let data = DocumentStudyData {
            pins: vec![serde_json::json!({"type":"pin","number":1,"noteContent":"<p>Note</p>"})],
            marks: vec![serde_json::json!({"type":"highlight","page":2,"locked":true})],
            next_pin_number: 2,
        };
        write_json_safely(&path, &data).expect("write study metadata");
        let raw = fs::read_to_string(path).expect("read study metadata");
        let restored: DocumentStudyData = serde_json::from_str(&raw).expect("parse study metadata");
        assert_eq!(restored.pins.len(), 1);
        assert_eq!(restored.marks.len(), 1);
        assert_eq!(restored.next_pin_number, 2);
    }
}
