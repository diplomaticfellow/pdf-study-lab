use crate::{
    drive::{DriveSession, DriveSyncBackend},
    sync_engine::{
        merge_note_collections, note_collections_equal, plan_file_sync,
        LocalFileSnapshot, LocalSyncBaseline, RemoteRevisionEvent, SyncDecision,
    },
};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::{
    collections::{BTreeSet, HashMap, HashSet},
    fs::{self, File},
    io::{Read, Write},
    path::{Path, PathBuf},
    sync::Mutex,
    time::{SystemTime, UNIX_EPOCH},
};
use uuid::Uuid;

const SYNC_STATE_FILE: &str = ".shihab-sync-state.json";
const PENDING_DELETIONS_FILE: &str = ".shihab-pending-deletions.json";
const OBJECT_ROLE: &str = "content-object";
const EVENT_ROLE: &str = "revision-event";
static PENDING_DELETIONS_LOCK: Mutex<()> = Mutex::new(());

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncConflictRecord {
    pub relative_path: String,
    pub reason: String,
    pub local_sha256: Option<String>,
    pub remote_revision_ids: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DriveSyncSummary {
    pub uploaded_files: usize,
    pub downloaded_files: usize,
    pub deleted_files: usize,
    pub readable_uploaded_files: usize,
    pub readable_deleted_files: usize,
    pub conflicts: Vec<SyncConflictRecord>,
    pub synced_at: u64,
    pub paused: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DriveSyncProgress {
    pub phase: String,
    pub current_file: Option<String>,
    pub completed_files: usize,
    pub total_files: usize,
    pub uploaded_files: usize,
    pub downloaded_files: usize,
    pub deleted_files: usize,
    pub current_file_bytes: u64,
    pub current_file_total_bytes: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct DriveSyncStatus {
    pub last_synced_at: Option<u64>,
    pub last_uploaded_files: usize,
    pub last_downloaded_files: usize,
    pub last_deleted_files: usize,
    pub last_readable_uploaded_files: usize,
    pub last_readable_deleted_files: usize,
    pub conflicts: Vec<SyncConflictRecord>,
}

pub fn get_sync_status(root: &Path) -> Result<DriveSyncStatus, String> {
    if !sync_state_path(root).is_file() {
        return Ok(DriveSyncStatus::default());
    }
    let state = load_state(root)?;
    Ok(DriveSyncStatus {
        last_synced_at: state.last_synced_at,
        last_uploaded_files: state.last_uploaded_files,
        last_downloaded_files: state.last_downloaded_files,
        last_deleted_files: state.last_deleted_files,
        last_readable_uploaded_files: state.last_readable_uploaded_files,
        last_readable_deleted_files: state.last_readable_deleted_files,
        conflicts: state.conflicts,
    })
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
struct FileFingerprint {
    size: u64,
    modified_unix_nanos: u64,
    sha256: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
struct DeviceSyncState {
    schema_version: u32,
    device_id: String,
    /// Google Drive root folder whose immutable revision history is represented below.
    /// None identifies sync state written by older app versions.
    library_folder_id: Option<String>,
    baselines: HashMap<String, LocalSyncBaseline>,
    local_fingerprints: HashMap<String, FileFingerprint>,
    remote_event_cache: HashMap<String, RemoteRevisionEvent>,
    conflicts: Vec<SyncConflictRecord>,
    last_synced_at: Option<u64>,
    last_uploaded_files: usize,
    last_downloaded_files: usize,
    last_deleted_files: usize,
    last_readable_uploaded_files: usize,
    last_readable_deleted_files: usize,
}

impl Default for DeviceSyncState {
    fn default() -> Self {
        Self {
            schema_version: 1,
            device_id: String::new(),
            library_folder_id: None,
            baselines: HashMap::new(),
            local_fingerprints: HashMap::new(),
            remote_event_cache: HashMap::new(),
            conflicts: Vec::new(),
            last_synced_at: None,
            last_uploaded_files: 0,
            last_downloaded_files: 0,
            last_deleted_files: 0,
            last_readable_uploaded_files: 0,
            last_readable_deleted_files: 0,
        }
    }
}


/// Starts a new local revision lineage when the connected Drive root changes.
/// The local library files themselves are never touched; only metadata tied to
/// the previous remote history is discarded. Legacy state without a recorded
/// folder ID is reset when the event index is empty; unreferenced CAS objects
/// can be leftovers from an upload that stopped before publishing its event.
fn prepare_remote_library_lineage(
    state: &mut DeviceSyncState,
    library_folder_id: &str,
    remote_history_is_empty: bool,
) -> bool {
    let has_previous_remote_state =
        !state.baselines.is_empty()
        || !state.remote_event_cache.is_empty()
        || state.last_synced_at.is_some();

    let changed = match state.library_folder_id.as_deref() {
        Some(previous) => previous != library_folder_id,
        None => remote_history_is_empty && has_previous_remote_state,
    };

    if changed {
        state.baselines.clear();
        state.local_fingerprints.clear();
        state.remote_event_cache.clear();
        state.conflicts.clear();
        state.last_synced_at = None;
        state.last_uploaded_files = 0;
        state.last_downloaded_files = 0;
        state.last_deleted_files = 0;
        state.last_readable_uploaded_files = 0;
        state.last_readable_deleted_files = 0;
    }

    state.library_folder_id = Some(library_folder_id.to_string());
    changed
}

fn now_unix_seconds() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH)
        .unwrap_or_default().as_secs()
}

fn hex_digest(bytes: impl AsRef<[u8]>) -> String {
    bytes.as_ref().iter().map(|byte| format!("{byte:02x}")).collect()
}

fn sync_state_path(root: &Path) -> PathBuf {
    root.join(SYNC_STATE_FILE)
}

fn pending_deletions_path(root: &Path) -> PathBuf {
    root.join(PENDING_DELETIONS_FILE)
}

fn read_pending_deletions_unlocked(root: &Path) -> Result<HashSet<String>, String> {
    let path = pending_deletions_path(root);
    if !path.is_file() {
        return Ok(HashSet::new());
    }
    let bytes = fs::read(path).map_err(|error| format!("Could not read pending local deletions: {error}"))?;
    let entries: Vec<String> = serde_json::from_slice(&bytes)
        .map_err(|error| format!("Pending local deletion history is invalid: {error}"))?;
    let mut paths = HashSet::new();
    for relative in entries {
        crate::sync_engine::validate_relative_path(&relative)?;
        paths.insert(relative);
    }
    Ok(paths)
}

fn write_pending_deletions_unlocked(root: &Path, paths: &HashSet<String>) -> Result<(), String> {
    let path = pending_deletions_path(root);
    if paths.is_empty() {
        match fs::remove_file(&path) {
            Ok(()) => {
                crate::sync_parent_directory(&path)?;
                return Ok(());
            }
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(()),
            Err(error) => return Err(format!("Could not clear pending local deletions: {error}")),
        }
    }
    let mut ordered: Vec<_> = paths.iter().cloned().collect();
    ordered.sort();
    let mut temp = tempfile::NamedTempFile::new_in(root).map_err(|error| error.to_string())?;
    serde_json::to_writer(&mut temp, &ordered).map_err(|error| error.to_string())?;
    temp.flush().map_err(|error| error.to_string())?;
    temp.as_file().sync_all().map_err(|error| error.to_string())?;
    temp.persist(&path).map_err(|error| format!("Could not persist pending local deletions: {}", error.error))?;
    crate::sync_parent_directory(&path)?;
    Ok(())
}

/// Records explicit local document deletions independently from sync state. This
/// journal survives a deletion that races an in-flight sync or an app restart.
pub fn record_local_deletions(root: &Path, relative_paths: &[String]) -> Result<(), String> {
    let _guard = PENDING_DELETIONS_LOCK.lock()
        .map_err(|_| "The pending deletion journal is unavailable.".to_string())?;
    let mut pending = read_pending_deletions_unlocked(root)?;
    for relative in relative_paths {
        crate::sync_engine::validate_relative_path(relative)?;
        pending.insert(relative.clone());
    }
    write_pending_deletions_unlocked(root, &pending)
}

/// Called after a sync has durably recorded the matching remote tombstones.
fn clear_pending_deletions(root: &Path, processed: &HashSet<String>) -> Result<(), String> {
    if processed.is_empty() { return Ok(()); }
    let _guard = PENDING_DELETIONS_LOCK.lock()
        .map_err(|_| "The pending deletion journal is unavailable.".to_string())?;
    let mut pending = read_pending_deletions_unlocked(root)?;
    for relative in processed { pending.remove(relative); }
    write_pending_deletions_unlocked(root, &pending)
}

pub fn is_document_deletion_pending(root: &Path, document_id: &str) -> bool {
    let Ok(_guard) = PENDING_DELETIONS_LOCK.lock() else { return false; };
    read_pending_deletions_unlocked(root)
        .map(|pending| pending.iter().any(|path| path.starts_with(&format!("documents/{document_id}/"))))
        .unwrap_or(false)
}

fn load_state(root: &Path) -> Result<DeviceSyncState, String> {
    let path = sync_state_path(root);
    let mut state = if path.exists() {
        let bytes = fs::read(&path).map_err(|error| format!("Could not read local sync history: {error}"))?;
        match serde_json::from_slice::<DeviceSyncState>(&bytes) {
            Ok(state) => state,
            Err(error) => {
                // Preserve malformed state for diagnosis/recovery, then rebuild
                // baselines from the remote event journal and local file hashes.
                // The library files and the original state bytes are untouched.
                let backup = root.join(format!(
                    ".shihab-sync-state.corrupt-{}.json",
                    Uuid::new_v4().simple()
                ));
                fs::rename(&path, &backup).map_err(|rename_error| format!(
                    "Local sync history is invalid ({error}) and could not be preserved as {}: {rename_error}",
                    backup.display()
                ))?;
                DeviceSyncState::default()
            }
        }
    } else {
        DeviceSyncState::default()
    };
    if state.schema_version != 1 {
        return Err("This library's sync history uses an unsupported version. Export a backup before changing it.".into());
    }
    if state.device_id.trim().is_empty() {
        state.device_id = Uuid::new_v4().simple().to_string();
    }
    Ok(state)
}

fn save_state(root: &Path, state: &DeviceSyncState) -> Result<(), String> {
    let path = sync_state_path(root);
    let mut temp = tempfile::NamedTempFile::new_in(root).map_err(|error| error.to_string())?;
    serde_json::to_writer_pretty(&mut temp, state).map_err(|error| error.to_string())?;
    temp.flush().map_err(|error| error.to_string())?;
    temp.as_file().sync_all().map_err(|error| error.to_string())?;
    temp.persist(&path).map_err(|error| format!("Could not persist local sync history: {}", error.error))?;
    crate::sync_parent_directory(&path)?;
    Ok(())
}

fn is_link_or_reparse_point(metadata: &fs::Metadata) -> bool {
    let is_link = metadata.file_type().is_symlink();
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        is_link || metadata.file_attributes() & 0x400 != 0
    }
    #[cfg(not(windows))]
    {
        is_link
    }
}

fn is_regular_file_without_following_symlinks(path: &Path) -> bool {
    fs::symlink_metadata(path)
        .map(|metadata| metadata.file_type().is_file() && !is_link_or_reparse_point(&metadata))
        .unwrap_or(false)
}

fn safe_library_path(root: &Path, relative: &str) -> Result<PathBuf, String> {
    crate::sync_engine::validate_relative_path(relative)?;
    let mut result = root.to_path_buf();
    let components: Vec<_> = relative.split('/').collect();

    for (index, component) in components.iter().enumerate() {
        result.push(component);
        match fs::symlink_metadata(&result) {
            Ok(metadata) => {
                if is_link_or_reparse_point(&metadata) {
                    return Err(format!(
                        "Drive sync stopped because {relative} passes through a symbolic link or Windows reparse point. No external path was changed."
                    ));
                }
                let is_last = index + 1 == components.len();
                if (!is_last && !metadata.is_dir()) || (is_last && !metadata.is_file()) {
                    return Err(format!(
                        "Drive sync found an unexpected filesystem entry at {}. No file was changed.",
                        result.display()
                    ));
                }
            }
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                // Keep the complete destination path when its remaining folders
                // have not been created yet (a normal first-sync download).
                for remaining in components.iter().skip(index + 1) {
                    result.push(remaining);
                }
                break;
            }
            Err(error) => {
                return Err(format!("Could not verify the local Drive path {relative}: {error}"));
            }
        }
    }
    Ok(result)
}

fn is_syncable_library_path(relative: &str) -> bool {
    match relative {
        "library-index.json" | "knowledge-notes.json" | "pdf-folders.json" | "note-folders.json" => true,
        _ => {
            let parts: Vec<_> = relative.split('/').collect();
            parts.len() == 3
                && parts[0] == "documents"
                && crate::safe_id(parts[1]).is_ok()
                && matches!(parts[2], "document.json" | "original.pdf" | "reading.pdf" | "study.json")
        }
    }
}

fn collect_files(
    root: &Path,
    current: &Path,
    files: &mut HashMap<String, PathBuf>,
    pending_deletions: &HashSet<String>,
) -> Result<(), String> {
    // Only inspect Shihab-managed locations. Never recurse through arbitrary
    // folders in a user-selected library root (which may be Documents itself).
    if current != root {
        return Err("Drive scanning must start at the selected Shihab library root.".into());
    }

    for entry in fs::read_dir(root).map_err(|error| format!("Could not scan the local library: {error}"))? {
        let entry = entry.map_err(|error| error.to_string())?;
        let entry_path = entry.path();
        let entry_metadata = fs::symlink_metadata(&entry_path)
            .map_err(|error| format!("Could not inspect a local library entry: {error}"))?;
        if is_link_or_reparse_point(&entry_metadata) { continue; }
        let file_type = entry_metadata.file_type();
        let name = entry.file_name().to_string_lossy().to_string();

        if name == "documents" && file_type.is_dir() {
            for document_entry in fs::read_dir(entry.path())
                .map_err(|error| format!("Could not scan Shihab documents: {error}"))?
            {
                let document_entry = document_entry.map_err(|error| error.to_string())?;
                let document_path = document_entry.path();
                let document_metadata = fs::symlink_metadata(&document_path)
                    .map_err(|error| format!("Could not inspect a Shihab document folder: {error}"))?;
                if is_link_or_reparse_point(&document_metadata) || !document_metadata.is_dir() {
                    continue;
                }
                let id = document_entry.file_name().to_string_lossy().to_string();
                if crate::safe_id(&id).is_err() || id.starts_with(".shihab-deleted-") { continue; }

                let folder = document_entry.path();
                let metadata_path = folder.join("document.json");
                if !is_regular_file_without_following_symlinks(&metadata_path) { continue; }
                let metadata_bytes = fs::read(&metadata_path)
                    .map_err(|error| format!("Could not read Shihab document metadata: {error}"))?;
                let metadata: Value = match serde_json::from_slice(&metadata_bytes) {
                    Ok(value) => value,
                    Err(_) => continue,
                };
                // A folder name alone is not enough to make arbitrary files
                // syncable. Require matching Shihab metadata and a real PDF.
                if metadata.get("id").and_then(Value::as_str) != Some(id.as_str())
                    || !metadata.get("name").and_then(Value::as_str).is_some_and(|name| name.to_lowercase().ends_with(".pdf"))
                {
                    continue;
                }
                let original_path = folder.join("original.pdf");
                let reading_path = folder.join("reading.pdf");
                let pdf_path = if is_regular_file_without_following_symlinks(&original_path) {
                    original_path
                } else if is_regular_file_without_following_symlinks(&reading_path) {
                    reading_path
                } else {
                    continue;
                };
                let mut pdf = File::open(&pdf_path).map_err(|error| error.to_string())?;
                let mut header = [0_u8; 1024];
                let count = pdf.read(&mut header).map_err(|error| error.to_string())?;
                if !crate::has_pdf_header(&header[..count]) { continue; }

                for filename in ["document.json", "original.pdf", "reading.pdf", "study.json"] {
                    let path = folder.join(filename);
                    if !is_regular_file_without_following_symlinks(&path) { continue; }
                    let relative = format!("documents/{id}/{filename}");
                    if !is_syncable_library_path(&relative) || pending_deletions.contains(&relative) { continue; }
                    files.insert(relative, path);
                }
            }
            continue;
        }

        if !file_type.is_file() { continue; }
        let relative = name;
        if !is_syncable_library_path(&relative) || pending_deletions.contains(&relative) { continue; }
        files.insert(relative, entry.path());
    }
    Ok(())
}

fn sha256_reader(reader: &mut impl Read) -> Result<String, String> {
    let mut hasher = Sha256::new();
    let mut buffer = [0_u8; 128 * 1024];
    loop {
        let count = reader.read(&mut buffer).map_err(|error| error.to_string())?;
        if count == 0 { break; }
        hasher.update(&buffer[..count]);
    }
    Ok(hex_digest(hasher.finalize()))
}

fn sha256_path(path: &Path) -> Result<String, String> {
    let mut file = File::open(path).map_err(|error| error.to_string())?;
    sha256_reader(&mut file)
}

fn file_metadata_fingerprint(path: &Path) -> Result<(u64, u64), String> {
    let metadata = fs::metadata(path).map_err(|error| error.to_string())?;
    let modified = metadata.modified().map_err(|error| {
        format!("Could not read the modification time for {}: {error}", path.display())
    })?;
    let nanos = modified.duration_since(UNIX_EPOCH).unwrap_or_default().as_nanos();
    Ok((metadata.len(), nanos.min(u64::MAX as u128) as u64))
}

/// Reuses a cached hash while file size and high-resolution modification time
/// are unchanged. If either changes, hashes the file and verifies that it did
/// not change again during that read.
fn fingerprint_file(path: &Path, cached: Option<&FileFingerprint>) -> Result<FileFingerprint, String> {
    let (size, modified_unix_nanos) = file_metadata_fingerprint(path)?;
    if let Some(cached) = cached {
        if cached.size == size && cached.modified_unix_nanos == modified_unix_nanos {
            return Ok(cached.clone());
        }
    }
    for _ in 0..3 {
        let before = file_metadata_fingerprint(path)?;
        let sha256 = sha256_path(path)?;
        let after = file_metadata_fingerprint(path)?;
        if before == after {
            return Ok(FileFingerprint {
                size: after.0,
                modified_unix_nanos: after.1,
                sha256,
            });
        }
    }
    Err(format!(
        "The file {} kept changing while Shihab was checking it. Sync was paused to protect your edits.",
        path.display()
    ))
}

fn sha256_bytes(bytes: &[u8]) -> String {
    hex_digest(Sha256::digest(bytes))
}

fn valid_remote_id(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 200
        && value.chars().all(|character|
            character.is_ascii_alphanumeric() || character == '-' || character == '_'
        )
}

fn validate_remote_event(event: &RemoteRevisionEvent, filename: &str) -> Result<(), String> {
    crate::sync_engine::validate_relative_path(&event.relative_path)?;
    if !valid_remote_id(&event.revision_id)
        || !valid_remote_id(&event.device_id)
        || event.revision_id.len() > 100
        || event.parent_revision_id.as_deref().is_some_and(|parent| {
            !valid_remote_id(parent) || parent == event.revision_id
        })
        || event.merge_parent_revision_ids.iter().any(|parent| {
            !valid_remote_id(parent) || parent == &event.revision_id
        })
    {
        return Err(format!("A Shihab Drive revision record has invalid identifiers ({filename})."));
    }
    let mut parent_ids = HashSet::new();
    if let Some(parent) = event.parent_revision_id.as_deref() {
        parent_ids.insert(parent);
    }
    if event.merge_parent_revision_ids.iter().any(|parent| !parent_ids.insert(parent.as_str())) {
        return Err(format!("A Shihab Drive revision record contains duplicate parents ({filename})."));
    }
    if event.deleted {
        if event.sha256.is_some() || event.object_id.is_some() {
            return Err(format!("A Shihab deletion record unexpectedly contains file content ({filename})."));
        }
    } else {
        let hash = event.sha256.as_deref().unwrap_or_default();
        if hash.len() != 64 || hash != hash.to_ascii_lowercase()
            || !hash.chars().all(|character| character.is_ascii_hexdigit())
            || !valid_remote_id(event.object_id.as_deref().unwrap_or_default())
        {
            return Err(format!("A Shihab Drive revision record has incomplete content metadata ({filename})."));
        }
    }
    Ok(())
}

fn validate_revision_history(events: &[RemoteRevisionEvent]) -> Result<(), String> {
    let mut by_id: HashMap<String, &RemoteRevisionEvent> = HashMap::new();
    let mut windows_paths: HashMap<String, String> = HashMap::new();

    for event in events {
        if by_id.insert(event.revision_id.clone(), event).is_some() {
            return Err(format!("The Shihab Drive history contains duplicate revision ID {}.", event.revision_id));
        }
        let normalized = event.relative_path.to_lowercase();
        if let Some(existing) = windows_paths.get(&normalized) {
            if existing != &event.relative_path {
                return Err(format!(
                    "The Drive library contains two paths that Windows treats as the same file: {existing} and {}. No local files were changed.",
                    event.relative_path
                ));
            }
        } else {
            windows_paths.insert(normalized, event.relative_path.clone());
        }
    }

    for event in events {
        for parent_id in event.parent_revision_id.iter().chain(event.merge_parent_revision_ids.iter()) {
            let parent = by_id.get(parent_id).ok_or_else(|| format!(
                "The Shihab Drive history is incomplete: revision {} refers to missing parent {}.",
                event.revision_id, parent_id
            ))?;
            if parent.relative_path != event.relative_path {
                return Err(format!(
                    "The Shihab Drive history links different files together at revision {}.",
                    event.revision_id
                ));
            }
        }
    }

    fn visit(
        revision_id: &str,
        by_id: &HashMap<String, &RemoteRevisionEvent>,
        visiting: &mut HashSet<String>,
        visited: &mut HashSet<String>,
    ) -> Result<(), String> {
        if visited.contains(revision_id) {
            return Ok(());
        }
        if !visiting.insert(revision_id.to_string()) {
            return Err("The Shihab Drive revision history contains a cycle. No local files were changed.".into());
        }
        if let Some(event) = by_id.get(revision_id) {
            for parent_id in event.parent_revision_id.iter().chain(event.merge_parent_revision_ids.iter()) {
                visit(parent_id, by_id, visiting, visited)?;
            }
        }
        visiting.remove(revision_id);
        visited.insert(revision_id.to_string());
        Ok(())
    }

    let mut visiting = HashSet::new();
    let mut visited = HashSet::new();
    for revision_id in by_id.keys() {
        visit(revision_id, &by_id, &mut visiting, &mut visited)?;
    }
    Ok(())
}

/// Uses Drive appProperties hashes to cache immutable event bodies locally.
/// Existing events without a payload hash are still accepted, but fetched again
/// on subsequent syncs until all supported clients have been upgraded.
fn remote_events<S: DriveSyncBackend>(
    session: &S,
    event_folder_id: &str,
    state: &mut DeviceSyncState,
    report: &mut dyn FnMut(DriveSyncProgress),
) -> Result<(Vec<RemoteRevisionEvent>, HashSet<String>), String> {
    let files = session.list_role_files(event_folder_id, EVENT_ROLE)?;
    let total_files = files.len();
    let mut events = Vec::with_capacity(total_files);
    let mut seen_revision_ids = HashSet::new();

    for (index, file) in files.into_iter().enumerate() {
        report(DriveSyncProgress {
            phase: "reading_remote_history".into(), current_file: Some(file.name.clone()),
            completed_files: index, total_files,
            uploaded_files: 0, downloaded_files: 0, deleted_files: 0,
            current_file_bytes: 0, current_file_total_bytes: 0,
        });
        let revision_id = file.name
            .strip_prefix("event-")
            .and_then(|name| name.strip_suffix(".json"))
            .ok_or_else(|| format!("Unexpected Shihab revision filename: {}", file.name))?;
        if !valid_remote_id(revision_id) || !seen_revision_ids.insert(revision_id.to_string()) {
            return Err(format!("A Shihab Drive revision filename is invalid or duplicated: {}", file.name));
        }

        let payload_hash = file.app_properties.get("shihabHash").and_then(Value::as_str);
        let cached = if let Some(expected_hash) = payload_hash {
            state.remote_event_cache.get(revision_id).and_then(|event| {
                serde_json::to_vec(event).ok().filter(|bytes| sha256_bytes(bytes) == expected_hash)
                    .map(|_| event.clone())
            })
        } else {
            None
        };

        let event = if let Some(event) = cached {
            event
        } else {
            let bytes = session.download_bytes(&file.id)?;
            if let Some(expected_hash) = payload_hash {
                if sha256_bytes(&bytes) != expected_hash {
                    return Err(format!("A Shihab Drive revision record failed its integrity check: {}", file.name));
                }
            }
            let event: RemoteRevisionEvent = serde_json::from_slice(&bytes)
                .map_err(|error| format!("A Shihab Drive revision record is invalid ({}): {error}", file.name))?;
            if payload_hash.is_some() {
                state.remote_event_cache.insert(revision_id.to_string(), event.clone());
            } else {
                state.remote_event_cache.remove(revision_id);
            }
            event
        };

        if event.revision_id != revision_id {
            return Err(format!("A Shihab Drive revision filename does not match its contents: {}", file.name));
        }
        validate_remote_event(&event, &file.name)?;
        events.push(event);
        report(DriveSyncProgress {
            phase: "reading_remote_history".into(), current_file: None,
            completed_files: index + 1, total_files,
            uploaded_files: 0, downloaded_files: 0, deleted_files: 0,
            current_file_bytes: 0, current_file_total_bytes: 0,
        });
    }

    // Keep cached events that disappeared from Drive in the in-memory revision
    // graph. sync_library restores the event only after verifying or rebuilding
    // its referenced content object from an exact local checksum match.
    let missing_cached_revision_ids: HashSet<String> = state.remote_event_cache.keys()
        .filter(|revision_id| !seen_revision_ids.contains(revision_id.as_str()))
        .cloned()
        .collect();
    for revision_id in &missing_cached_revision_ids {
        if let Some(event) = state.remote_event_cache.get(revision_id) {
            validate_remote_event(event, "local sync cache")?;
            events.push(event.clone());
        }
    }
    validate_revision_history(&events)?;
    Ok((events, missing_cached_revision_ids))
}

fn baseline_for(event: &RemoteRevisionEvent) -> LocalSyncBaseline {
    LocalSyncBaseline {
        revision_id: event.revision_id.clone(),
        sha256: event.sha256.clone(),
        deleted: event.deleted,
    }
}

fn app_properties(role: &str, hash: Option<&str>) -> Value {
    let mut properties = serde_json::Map::new();
    properties.insert("shihabApp".into(), Value::String("shihab".into()));
    properties.insert("shihabRole".into(), Value::String(role.into()));
    properties.insert("shihabSchema".into(), Value::String("1".into()));
    if let Some(value) = hash {
        properties.insert("shihabHash".into(), Value::String(value.into()));
    }
    Value::Object(properties)
}

fn ensure_object<S: DriveSyncBackend>(
    session: &S,
    object_folder_id: &str,
    hash: &str,
    local_path: &Path,
    known_objects: &mut HashMap<String, String>,
    on_progress: &mut dyn FnMut(u64, u64),
) -> Result<String, String> {
    if let Some(id) = known_objects.get(hash) {
        return Ok(id.clone());
    }
    let parent = local_path.parent().ok_or_else(|| "Invalid local library path.".to_string())?;
    let mut source = File::open(local_path).map_err(|error| format!("Could not open a local library file for upload: {error}"))?;
    let mut snapshot = tempfile::NamedTempFile::new_in(parent)
        .map_err(|error| format!("Could not stage a safe file snapshot for Drive: {error}"))?;
    std::io::copy(&mut source, &mut snapshot)
        .map_err(|error| format!("Could not stage a local file snapshot for Drive: {error}"))?;
    snapshot.flush().map_err(|error| error.to_string())?;
    snapshot.as_file().sync_all().map_err(|error| error.to_string())?;
    let actual_hash = sha256_path(snapshot.path())?;
    if actual_hash != hash {
        return Err("A library file changed while sync was preparing it. No revision was published for that file; sync again.".into());
    }
    let length = snapshot.as_file().metadata().map_err(|error| error.to_string())?.len();
    let reader = snapshot.reopen().map_err(|error| error.to_string())?;
    let name = format!("object-{hash}");
    let id = session.upload_reader_with_progress(
        object_folder_id,
        &name,
        "application/octet-stream",
        app_properties(OBJECT_ROLE, Some(hash)),
        length,
        reader,
        on_progress,
    )?;
    known_objects.insert(hash.to_string(), id.clone());
    Ok(id)
}

fn publish_event<S: DriveSyncBackend>(
    session: &S,
    event_folder_id: &str,
    event: &RemoteRevisionEvent,
) -> Result<(), String> {
    let bytes = serde_json::to_vec(event).map_err(|error| error.to_string())?;
    let payload_hash = sha256_bytes(&bytes);
    let name = format!("event-{}.json", event.revision_id);
    session.upload_bytes(
        event_folder_id,
        &name,
        "application/json",
        app_properties(EVENT_ROLE, Some(&payload_hash)),
        bytes,
    )?;
    Ok(())
}

fn read_remote_revision_bytes<S: DriveSyncBackend>(
    session: &S,
    root: &Path,
    event: &RemoteRevisionEvent,
) -> Result<Option<Vec<u8>>, String> {
    if event.deleted { return Ok(None); }
    let object_id = event.object_id.as_deref()
        .ok_or_else(|| "A remote note revision is missing its content object.".to_string())?;
    let sha256 = event.sha256.as_deref()
        .ok_or_else(|| "A remote note revision is missing its checksum.".to_string())?;
    let temporary_directory = tempfile::tempdir_in(root)
        .map_err(|error| format!("Could not stage a remote notes revision: {error}"))?;
    let destination = temporary_directory.path().join("notes.json");
    session.download_verified(object_id, &destination, sha256, None)?;
    fs::read(destination).map(Some)
        .map_err(|error| format!("Could not read a verified remote notes revision: {error}"))
}

fn write_synced_file_safely(path: &Path, bytes: &[u8]) -> Result<(), String> {
    let parent = path.parent().ok_or_else(|| "Invalid library file path.".to_string())?;
    fs::create_dir_all(parent).map_err(|error| error.to_string())?;
    let mut temporary = tempfile::NamedTempFile::new_in(parent)
        .map_err(|error| format!("Could not stage merged notes: {error}"))?;
    temporary.write_all(bytes).map_err(|error| error.to_string())?;
    temporary.flush().map_err(|error| error.to_string())?;
    temporary.as_file().sync_all().map_err(|error| format!("Could not flush merged notes: {error}"))?;
    temporary.persist(path)
        .map_err(|error| format!("Could not safely replace the notes file: {}", error.error))?;
    crate::sync_parent_directory(path)?;
    Ok(())
}

fn remote_object_matches_event(
    event: &RemoteRevisionEvent,
    object_hashes_by_id: &HashMap<String, String>,
) -> bool {
    if event.deleted {
        return true;
    }
    match (event.object_id.as_deref(), event.sha256.as_deref()) {
        (Some(object_id), Some(expected_hash)) =>
            object_hashes_by_id.get(object_id).is_some_and(|actual_hash| actual_hash == expected_hash),
        _ => false,
    }
}

fn new_revision(
    relative_path: &str,
    parent_revision_id: Option<String>,
    sha256: Option<String>,
    object_id: Option<String>,
    deleted: bool,
    device_id: &str,
) -> RemoteRevisionEvent {
    RemoteRevisionEvent {
        relative_path: relative_path.to_string(),
        revision_id: Uuid::new_v4().simple().to_string(),
        parent_revision_id,
        merge_parent_revision_ids: Vec::new(),
        sha256,
        object_id,
        deleted,
        device_id: device_id.to_string(),
        created_at: now_unix_seconds(),
    }
}

fn conflict_copy_path(root: &Path, relative_path: &str, revision_id: &str) -> PathBuf {
    let digest = Sha256::digest(relative_path.as_bytes());
    let short_path = hex_digest(digest);
    let short_revision = revision_id.chars().take(8).collect::<String>();
    let file_name = Path::new(relative_path).file_stem()
        .and_then(|value| value.to_str())
        .unwrap_or("file");
    let safe_stem: String = file_name.chars()
        .filter(|character| character.is_ascii_alphanumeric() || *character == '-' || *character == '_')
        .take(48)
        .collect();
    let safe_stem = if safe_stem.is_empty() { "file" } else { safe_stem.as_str() };
    let extension = Path::new(relative_path).extension()
        .and_then(|value| value.to_str())
        .filter(|value| !value.is_empty() && value.len() <= 12 && value.chars().all(|character| character.is_ascii_alphanumeric()))
        .unwrap_or("conflict");
    root.join("Conflicts").join(format!("{safe_stem}-{}-{}.remote.{}", &short_path[..8], short_revision, extension))
}

fn preserve_remote_conflict<S: DriveSyncBackend>(
    session: &S,
    root: &Path,
    event: &RemoteRevisionEvent,
) -> Result<(), String> {
    if event.deleted {
        return Ok(());
    }
    let object_id = event.object_id.as_deref()
        .ok_or_else(|| "A conflict revision is missing its content object.".to_string())?;
    let sha256 = event.sha256.as_deref()
        .ok_or_else(|| "A conflict revision is missing its checksum.".to_string())?;
    let destination = conflict_copy_path(root, &event.relative_path, &event.revision_id);
    let relative_destination = destination.strip_prefix(root)
        .map_err(|_| "Invalid Shihab conflict destination.".to_string())?
        .to_string_lossy()
        .replace('\\', "/");
    let destination = safe_library_path(root, &relative_destination)?;
    if !destination.exists() {
        session.download_verified(object_id, &destination, sha256, None)?;
    } else if sha256_path(&destination)? != sha256 {
        return Err("A conflict-copy filename already exists with different content. The existing file was not overwritten.".into());
    }
    Ok(())
}

/// Synchronizes the complete local library tree using immutable content objects
/// and revision events. Downloads are checksum-verified and atomically installed.
/// Concurrent edits are preserved as visible copies under the Conflicts folder;
/// the original local file is never silently overwritten.
pub fn sync_library<F, P>(
    root: &Path,
    library_folder_id: &str,
    readable_scope: crate::readable_mirror::ReadableMirrorScope,
    report: F,
    should_pause: P,
) -> Result<DriveSyncSummary, String>
where
    F: FnMut(DriveSyncProgress),
    P: Fn() -> bool,
{
    if !root.is_dir() {
        return Err("The local Shihab library folder is unavailable. Choose the library folder again.".into());
    }
    let session = DriveSession::new(library_folder_id)?;
    sync_library_with_backend(&session, root, library_folder_id, readable_scope, report, should_pause)
}

fn sync_library_with_backend<S, F, P>(
    session: &S,
    root: &Path,
    library_folder_id: &str,
    readable_scope: crate::readable_mirror::ReadableMirrorScope,
    mut report: F,
    should_pause: P,
) -> Result<DriveSyncSummary, String>
where
    S: DriveSyncBackend,
    F: FnMut(DriveSyncProgress),
    P: Fn() -> bool,
{
    if !root.is_dir() {
        return Err("The local Shihab library folder is unavailable. Choose the library folder again.".into());
    }
    report(DriveSyncProgress {
        phase: "connecting".into(), current_file: None, completed_files: 0, total_files: 0,
        uploaded_files: 0, downloaded_files: 0, deleted_files: 0,
        current_file_bytes: 0, current_file_total_bytes: 0,
    });
    let event_folder_id = session.ensure_child_folder(library_folder_id, "_events", "events-folder")?;
    let object_folder_id = session.ensure_child_folder(library_folder_id, "_objects", "objects-folder")?;

    // Materialize the visible library folders before any local-state parsing,
    // file enumeration or fingerprinting can abort the sync.
    let _readable_folders =
        crate::readable_mirror::ensure_readable_folders(session, library_folder_id)?;
    let mut readable_summary = crate::readable_mirror::ReadableMirrorSummary::default();

    let mut state = load_state(root)?;
    // Orphaned CAS objects can remain after an interrupted upload that never
    // published its revision event. They do not constitute a committed history.
    let remote_event_files = session.list_role_files(&event_folder_id, EVENT_ROLE)?;
    // A local immutable event cache is also recoverable history. Do not reset
    // it just because the corresponding Drive event file disappeared.
    let remote_history_is_empty =
        remote_event_files.is_empty() && state.remote_event_cache.is_empty();
    let remote_lineage_changed = prepare_remote_library_lineage(
        &mut state,
        library_folder_id,
        remote_history_is_empty,
    );
    // Persist the new root identity before the first remote mutation. An
    // interrupted initial upload can then resume against the same lineage.
    if remote_lineage_changed
        || (
            state.last_synced_at.is_none()
            && state.baselines.is_empty()
            && state.remote_event_cache.is_empty()
            && state.conflicts.is_empty()
        )
    {
        save_state(root, &state)?;
    }
    let mut pending_deletions = {
        let _guard = PENDING_DELETIONS_LOCK.lock()
            .map_err(|_| "The pending deletion journal is unavailable.".to_string())?;
        let mut pending = read_pending_deletions_unlocked(root)?;
        if remote_lineage_changed {
            // Deletion tombstones belong to the old remote history. A genuinely
            // new Drive root starts empty, so those old tombstones must not be
            // published as children of revisions that no longer exist.
            pending.clear();
            write_pending_deletions_unlocked(root, &pending)?;
        }
        pending
    };

    let mut local_files = HashMap::new();
    collect_files(root, root, &mut local_files, &pending_deletions)?;
    let total_local_files = local_files.len();
    let previous_fingerprints = std::mem::take(&mut state.local_fingerprints);
    let mut local_fingerprints = HashMap::new();
    let mut local_hashes = HashMap::new();
    for (index, (relative, path)) in local_files.iter().enumerate() {
        report(DriveSyncProgress {
            phase: "scanning_local".into(), current_file: Some(relative.clone()),
            completed_files: index, total_files: total_local_files,
            uploaded_files: 0, downloaded_files: 0, deleted_files: 0,
            current_file_bytes: 0, current_file_total_bytes: 0,
        });
        let fingerprint = fingerprint_file(path, previous_fingerprints.get(relative))?;
        local_hashes.insert(relative.clone(), fingerprint.sha256.clone());
        local_fingerprints.insert(relative.clone(), fingerprint);
    }
    state.local_fingerprints = local_fingerprints;

    report(DriveSyncProgress {
        phase: "reading_remote_history".into(), current_file: None,
        completed_files: 0, total_files: 0,
        uploaded_files: 0, downloaded_files: 0, deleted_files: 0,
        current_file_bytes: 0, current_file_total_bytes: 0,
    });
    report(DriveSyncProgress {
        phase: "listing_remote_objects".into(), current_file: None,
        completed_files: 0, total_files: 0,
        uploaded_files: 0, downloaded_files: 0, deleted_files: 0,
        current_file_bytes: 0, current_file_total_bytes: 0,
    });
    let remote_object_files = session.list_role_files(&object_folder_id, OBJECT_ROLE)?;
    let mut known_objects: HashMap<String, String> = HashMap::new();
    let mut remote_object_hashes_by_id: HashMap<String, String> = HashMap::new();
    for file in remote_object_files {
        if let Some(hash) = file.app_properties.get("shihabHash").and_then(Value::as_str) {
            remote_object_hashes_by_id.insert(file.id.clone(), hash.to_string());
            known_objects.entry(hash.to_string()).or_insert(file.id);
        }
    }

    let (mut events, mut missing_cached_revision_ids) =
        remote_events(session, &event_folder_id, &mut state, &mut report)?;
    // Older versions scanned every file below the chosen directory. Forget
    // those unrelated paths locally and ignore their remote history; do not
    // upload, download, overwrite or delete arbitrary user files.
    events.retain(|event| is_syncable_library_path(&event.relative_path));
    state.baselines.retain(|relative, _| is_syncable_library_path(relative));
    state.local_fingerprints.retain(|relative, _| is_syncable_library_path(relative));
    state.remote_event_cache.retain(|_, event| is_syncable_library_path(&event.relative_path));
    missing_cached_revision_ids.retain(|revision_id| {
        state.remote_event_cache.get(revision_id)
            .is_some_and(|event| is_syncable_library_path(&event.relative_path))
    });
    pending_deletions.retain(|relative| is_syncable_library_path(relative));
    // A delete may have arrived while remote history was being listed.
    {
        let _guard = PENDING_DELETIONS_LOCK.lock()
            .map_err(|_| "The pending deletion journal is unavailable.".to_string())?;
        pending_deletions.extend(read_pending_deletions_unlocked(root)?);
    }
    let mut all_paths: BTreeSet<String> = local_files.keys().cloned().collect();
    all_paths.extend(state.baselines.keys().cloned());
    all_paths.extend(events.iter().map(|event| event.relative_path.clone()));
    all_paths.extend(pending_deletions.iter().cloned());
    let total_files = all_paths.len();

    let mut uploaded_files = 0usize;
    let mut downloaded_files = 0usize;
    let mut deleted_files = 0usize;
    let mut conflicts = Vec::new();
    let mut resolved_pending_deletions = HashSet::new();
    let mut processed_paths = HashSet::new();
    let mut paused = false;
    let mut incomplete_remote_objects: HashMap<String, Vec<String>> = HashMap::new();

    // Restore cached revision records that vanished from Drive. Reuse only an
    // object whose stored hash matches the event, or rebuild it from local bytes
    // whose checksum exactly matches the historical revision.
    for revision_id in &missing_cached_revision_ids {
        if should_pause() {
            paused = true;
            break;
        }
        let mut event = state.remote_event_cache.get(revision_id).cloned()
            .ok_or_else(|| format!("Cached revision {revision_id} disappeared during recovery."))?;
        if !remote_object_matches_event(&event, &remote_object_hashes_by_id) {
            if !event.deleted {
                let expected_hash = event.sha256.as_deref()
                    .ok_or_else(|| format!("Cached revision {revision_id} has no content checksum."))?;
                let local_matches = !pending_deletions.contains(&event.relative_path)
                    && local_hashes.get(&event.relative_path).map(String::as_str) == Some(expected_hash);
                if !local_matches {
                    return Err(format!(
                        "Drive is missing both revision {} and its content object. Shihab could not find local bytes with the exact historical checksum, so it kept all local files unchanged. Restore that revision from the original device or a backup before syncing again.",
                        event.revision_id
                    ));
                }
                let local_path = local_files.get(&event.relative_path)
                    .ok_or_else(|| format!("The local recovery copy for {} is unavailable.", event.relative_path))?;
                let mut progress = |bytes, total_bytes| report(DriveSyncProgress {
                    phase: "repairing_remote_history".into(),
                    current_file: Some(event.relative_path.clone()),
                    completed_files: 0, total_files,
                    uploaded_files, downloaded_files, deleted_files,
                    current_file_bytes: bytes, current_file_total_bytes: total_bytes,
                });
                let object_id = ensure_object(
                    session, &object_folder_id, expected_hash, local_path,
                    &mut known_objects, &mut progress,
                )?;
                event.object_id = Some(object_id.clone());
                remote_object_hashes_by_id.insert(object_id, expected_hash.to_string());
            }
        }
        publish_event(session, &event_folder_id, &event)?;
        state.remote_event_cache.insert(event.revision_id.clone(), event.clone());
        if let Some(cached) = events.iter_mut().find(|cached| cached.revision_id == event.revision_id) {
            *cached = event;
        }
        uploaded_files += 1;
    }

    // Repair broken current revisions only from a verified local copy. The old
    // event remains immutable; a new child revision points to the replacement
    // object. If no exact local copy exists, the path is retained as a conflict.
    let event_paths: BTreeSet<String> = events.iter()
        .map(|event| event.relative_path.clone())
        .collect();
    for relative_path in event_paths {
        let path_events: Vec<_> = events.iter()
            .filter(|event| event.relative_path == relative_path)
            .cloned()
            .collect();
        let heads = crate::sync_engine::revision_heads(&path_events);
        if heads.is_empty() || heads.iter().any(|head| head.deleted) {
            continue;
        }
        let missing_head = heads.iter()
            .any(|head| !remote_object_matches_event(head, &remote_object_hashes_by_id));
        if !missing_head {
            continue;
        }
        if heads.len() == 1 {
            let head = &heads[0];
            let expected_hash = head.sha256.as_deref().unwrap_or_default();
            let local_matches = !pending_deletions.contains(&relative_path)
                && local_hashes.get(&relative_path).map(String::as_str) == Some(expected_hash);
            if local_matches {
                if should_pause() {
                    paused = true;
                    break;
                }
                let Some(local_path) = local_files.get(&relative_path) else {
                    incomplete_remote_objects.insert(relative_path.clone(), vec![head.revision_id.clone()]);
                    continue;
                };
                report(DriveSyncProgress {
                    phase: "repairing_remote_object".into(),
                    current_file: Some(relative_path.clone()),
                    completed_files: 0, total_files,
                    uploaded_files, downloaded_files, deleted_files,
                    current_file_bytes: 0, current_file_total_bytes: 0,
                });
                let mut progress = |bytes, total_bytes| report(DriveSyncProgress {
                    phase: "repairing_remote_object".into(),
                    current_file: Some(relative_path.clone()),
                    completed_files: 0, total_files,
                    uploaded_files, downloaded_files, deleted_files,
                    current_file_bytes: bytes, current_file_total_bytes: total_bytes,
                });
                let object_id = ensure_object(
                    session, &object_folder_id, expected_hash, local_path,
                    &mut known_objects, &mut progress,
                )?;
                let repaired = new_revision(
                    &relative_path,
                    Some(head.revision_id.clone()),
                    Some(expected_hash.to_string()),
                    Some(object_id.clone()),
                    false,
                    &state.device_id,
                );
                publish_event(session, &event_folder_id, &repaired)?;
                remote_object_hashes_by_id.insert(object_id, expected_hash.to_string());
                state.remote_event_cache.insert(repaired.revision_id.clone(), repaired.clone());
                state.baselines.insert(relative_path.clone(), baseline_for(&repaired));
                events.push(repaired);
                uploaded_files += 1;
            } else {
                incomplete_remote_objects.insert(relative_path.clone(), vec![head.revision_id.clone()]);
            }
        } else {
            incomplete_remote_objects.insert(
                relative_path.clone(),
                heads.iter().map(|head| head.revision_id.clone()).collect(),
            );
        }
    }

    for (completed_before, relative_path) in all_paths.into_iter().enumerate() {
        if paused || should_pause() {
            paused = true;
            break;
        }
        crate::sync_engine::validate_relative_path(&relative_path)?;
        let local_path = safe_library_path(root, &relative_path)?;
        // Refresh the tiny deletion journal at each path boundary. A delete
        // issued during the scan must override the earlier local-file snapshot.
        {
            let _guard = PENDING_DELETIONS_LOCK.lock()
                .map_err(|_| "The pending deletion journal is unavailable.".to_string())?;
            pending_deletions.extend(read_pending_deletions_unlocked(root)?);
        }
        let is_pending_delete = pending_deletions.contains(&relative_path);
        let local_snapshot = if is_pending_delete {
            LocalFileSnapshot::Missing
        } else {
            match local_hashes.get(&relative_path) {
                Some(hash) => LocalFileSnapshot::Present { sha256: hash.clone() },
                None => LocalFileSnapshot::Missing,
            }
        };
        let baseline = state.baselines.get(&relative_path);

        // A local deletion can race the first sync before this device has a
        // baseline. Do not interpret an absent file as permission to redownload
        // a remote copy; preserve that copy as a conflict for explicit review.
        let decision = if let Some(remote_revision_ids) = incomplete_remote_objects.get(&relative_path) {
            SyncDecision::Conflict {
                reason: crate::sync_engine::SyncConflictReason::IncompleteRemoteContent,
                local_sha256: local_hashes.get(&relative_path).cloned(),
                remote_revision_ids: remote_revision_ids.clone(),
            }
        } else if is_pending_delete && baseline.is_none() {
            let path_events: Vec<_> = events.iter()
                .filter(|event| event.relative_path == relative_path)
                .cloned()
                .collect();
            let heads = crate::sync_engine::revision_heads(&path_events);
            if heads.is_empty() {
                resolved_pending_deletions.insert(relative_path.clone());
                SyncDecision::NoChange { revision_id: None }
            } else if heads.len() == 1 && heads[0].deleted {
                SyncDecision::AdoptRemote {
                    revision_id: heads[0].revision_id.clone(),
                    sha256: None,
                    deleted: true,
                }
            } else {
                SyncDecision::Conflict {
                    reason: if heads.len() > 1 {
                        crate::sync_engine::SyncConflictReason::MultipleRemoteHeads
                    } else {
                        crate::sync_engine::SyncConflictReason::IndependentInitialCopies
                    },
                    local_sha256: None,
                    remote_revision_ids: heads.iter().map(|event| event.revision_id.clone()).collect(),
                }
            }
        } else {
            plan_file_sync(&relative_path, &local_snapshot, baseline, &events)?
        };

        report(DriveSyncProgress {
            phase: "processing".into(), current_file: Some(relative_path.clone()),
            completed_files: completed_before, total_files,
            uploaded_files, downloaded_files, deleted_files,
            current_file_bytes: 0, current_file_total_bytes: 0,
        });

        match decision {
            SyncDecision::NoChange { .. } => {}
            SyncDecision::UploadLocal { parent_revision_id, sha256 } => {
                let path = local_files.get(&relative_path)
                    .ok_or_else(|| format!("The local file disappeared during sync: {relative_path}"))?;
                report(DriveSyncProgress {
                    phase: "uploading".into(), current_file: Some(relative_path.clone()),
                    completed_files: completed_before, total_files,
                    uploaded_files, downloaded_files, deleted_files,
                    current_file_bytes: 0, current_file_total_bytes: 0,
                });
                let mut progress = |bytes, total| report(DriveSyncProgress {
                    phase: "uploading".into(), current_file: Some(relative_path.clone()),
                    completed_files: completed_before, total_files,
                    uploaded_files, downloaded_files, deleted_files,
                    current_file_bytes: bytes, current_file_total_bytes: total,
                });
                let object_id = ensure_object(
                    session, &object_folder_id, &sha256, path, &mut known_objects, &mut progress
                )?;
                let event = new_revision(
                    &relative_path, parent_revision_id, Some(sha256.clone()),
                    Some(object_id), false, &state.device_id,
                );
                publish_event(session, &event_folder_id, &event)?;
                state.remote_event_cache.insert(event.revision_id.clone(), event.clone());
                state.baselines.insert(relative_path.clone(), baseline_for(&event));
                uploaded_files += 1;
            }
            SyncDecision::UploadDelete { parent_revision_id } => {
                report(DriveSyncProgress {
                    phase: "publishing_deletion".into(), current_file: Some(relative_path.clone()),
                    completed_files: completed_before, total_files,
                    uploaded_files, downloaded_files, deleted_files,
                    current_file_bytes: 0, current_file_total_bytes: 0,
                });
                let event = new_revision(
                    &relative_path, Some(parent_revision_id), None, None, true, &state.device_id,
                );
                publish_event(session, &event_folder_id, &event)?;
                state.remote_event_cache.insert(event.revision_id.clone(), event.clone());
                state.baselines.insert(relative_path.clone(), baseline_for(&event));
                uploaded_files += 1;
            }
            SyncDecision::DownloadRemote { revision_id, object_id, sha256 } => {
                let expected_current_hash = match &local_snapshot {
                    LocalFileSnapshot::Present { sha256 } => Some(sha256.as_str()),
                    LocalFileSnapshot::Missing => None,
                };
                report(DriveSyncProgress {
                    phase: "downloading".into(), current_file: Some(relative_path.clone()),
                    completed_files: completed_before, total_files,
                    uploaded_files, downloaded_files, deleted_files,
                    current_file_bytes: 0, current_file_total_bytes: 0,
                });
                session.download_verified_with_progress(
                    &object_id, &local_path, &sha256, expected_current_hash,
                    |bytes, total| report(DriveSyncProgress {
                        phase: "downloading".into(), current_file: Some(relative_path.clone()),
                        completed_files: completed_before, total_files,
                        uploaded_files, downloaded_files, deleted_files,
                        current_file_bytes: bytes, current_file_total_bytes: total,
                    }),
                )?;
                let event = events.iter().find(|event| event.revision_id == revision_id)
                    .ok_or_else(|| "A remote revision disappeared from the sync history.".to_string())?;
                state.local_fingerprints.insert(
                    relative_path.clone(),
                    fingerprint_file(&local_path, None)?,
                );
                state.baselines.insert(relative_path.clone(), baseline_for(event));
                downloaded_files += 1;
            }
            SyncDecision::DeleteLocal { revision_id } => {
                report(DriveSyncProgress {
                    phase: "deleting_local".into(), current_file: Some(relative_path.clone()),
                    completed_files: completed_before, total_files,
                    uploaded_files, downloaded_files, deleted_files,
                    current_file_bytes: 0, current_file_total_bytes: 0,
                });
                if local_path.is_file() {
                    let expected = match &local_snapshot {
                        LocalFileSnapshot::Present { sha256 } => sha256,
                        LocalFileSnapshot::Missing => return Err("A local file appeared during Drive sync; it was kept.".into()),
                    };
                    if sha256_path(&local_path)? != *expected {
                        return Err("A local file changed while Drive was syncing a deletion. The local copy was kept; sync again to reconcile it.".into());
                    }
                    fs::remove_file(&local_path)
                        .map_err(|error| format!("Could not apply a remote deletion to {relative_path}: {error}"))?;
                }
                let event = events.iter().find(|event| event.revision_id == revision_id)
                    .ok_or_else(|| "A remote deletion disappeared from the sync history.".to_string())?;
                state.local_fingerprints.remove(&relative_path);
                state.baselines.insert(relative_path.clone(), baseline_for(event));
                deleted_files += 1;
            }
            SyncDecision::AdoptRemote { revision_id, sha256: _, deleted } => {
                let event = events.iter().find(|event| event.revision_id == revision_id)
                    .ok_or_else(|| "A remote revision disappeared from the sync history.".to_string())?;
                state.baselines.insert(relative_path.clone(), baseline_for(event));
                if deleted && is_pending_delete {
                    resolved_pending_deletions.insert(relative_path.clone());
                }
            }
            SyncDecision::Conflict { reason, local_sha256, remote_revision_ids } => {
                let mut merged_notes = false;
                if !incomplete_remote_objects.contains_key(&relative_path)
                    && relative_path == "knowledge-notes.json"
                    && remote_revision_ids.len() == 1
                {
                    if let Some(base) = baseline {
                        let remote_head_id = &remote_revision_ids[0];
                        let base_event = events.iter().find(|event| event.revision_id == base.revision_id);
                        let remote_head = events.iter().find(|event| event.revision_id == *remote_head_id);
                        if let (Some(base_event), Some(remote_head)) = (base_event, remote_head) {
                            if !base.deleted && !base_event.deleted && !remote_head.deleted {
                                if let (Some(base_bytes), Some(remote_bytes)) = (
                                    read_remote_revision_bytes(session, root, base_event)?,
                                    read_remote_revision_bytes(session, root, remote_head)?,
                                ) {
                                    if local_path.is_file() {
                                        let local_bytes = fs::read(&local_path)
                                            .map_err(|error| format!("Could not read local standalone notes for merge: {error}"))?;
                                        if let Some(merged) = merge_note_collections(&base_bytes, &local_bytes, &remote_bytes)? {
                                            let merged_bytes = serde_json::to_vec_pretty(&merged)
                                                .map_err(|error| format!("Could not encode merged standalone notes: {error}"))?;
                                            if note_collections_equal(&merged_bytes, &remote_bytes)? {
                                                // The remote revision already contains every local note edit. Adopt it
                                                // instead of publishing another identical revision.
                                                write_synced_file_safely(&local_path, &remote_bytes)?;
                                                state.local_fingerprints.insert(
                                                    relative_path.clone(),
                                                    fingerprint_file(&local_path, None)?,
                                                );
                                                state.baselines.insert(relative_path.clone(), baseline_for(remote_head));
                                                downloaded_files += 1;
                                            } else {
                                                write_synced_file_safely(&local_path, &merged_bytes)?;
                                                let merged_hash = sha256_path(&local_path)?;
                                                let mut no_progress = |_, _| {};
                                                let object_id = ensure_object(
                                                    session, &object_folder_id, &merged_hash, &local_path,
                                                    &mut known_objects, &mut no_progress
                                                )?;
                                                let event = new_revision(
                                                    &relative_path,
                                                    Some(remote_head.revision_id.clone()),
                                                    Some(merged_hash.clone()),
                                                    Some(object_id),
                                                    false,
                                                    &state.device_id,
                                                );
                                                publish_event(session, &event_folder_id, &event)?;
                                                state.remote_event_cache.insert(event.revision_id.clone(), event.clone());
                                                state.baselines.insert(relative_path.clone(), baseline_for(&event));
                                                state.local_fingerprints.insert(
                                                    relative_path.clone(),
                                                    fingerprint_file(&local_path, None)?,
                                                );
                                                uploaded_files += 1;
                                            }
                                            merged_notes = true;
                                        }
                                    }
                                }
                            }
                        }
                    }
                }

                if !merged_notes {
                    let event_set: HashSet<&str> = remote_revision_ids.iter().map(String::as_str).collect();
                    for event in events.iter().filter(|event|
                        event.relative_path == relative_path && event_set.contains(event.revision_id.as_str())
                    ) {
                        if remote_object_matches_event(event, &remote_object_hashes_by_id) {
                            preserve_remote_conflict(session, root, event)?;
                        }
                    }
                    conflicts.push(SyncConflictRecord {
                        relative_path: relative_path.clone(),
                        reason: format!("{reason:?}"),
                        local_sha256,
                        remote_revision_ids,
                    });
                }
            }
        }

        if is_pending_delete && state.baselines.get(&relative_path).is_some_and(|baseline| baseline.deleted) {
            resolved_pending_deletions.insert(relative_path.clone());
        }
        processed_paths.insert(relative_path.clone());
        report(DriveSyncProgress {
            phase: "processing".into(), current_file: None,
            completed_files: completed_before + 1, total_files,
            uploaded_files, downloaded_files, deleted_files,
            current_file_bytes: 0, current_file_total_bytes: 0,
        });
    }

    // If a deletion arrived after the path set was assembled, abort this pass
    // without committing a misleading sync baseline. The next pass will include
    // the newly journalled paths and reconcile them normally.
    {
        let _guard = PENDING_DELETIONS_LOCK.lock()
            .map_err(|_| "The pending deletion journal is unavailable.".to_string())?;
        let latest_pending = read_pending_deletions_unlocked(root)?;
        if !paused && latest_pending.iter().any(|path| !processed_paths.contains(path)) {
            return Err("The library changed during Drive sync because a PDF was deleted. The deletion was kept locally; sync again to finish reconciliation.".into());
        }
    }

    if !paused && conflicts.is_empty() {
        // Refresh readable exports only after revision reconciliation succeeds.
        // A conflict retains the last good readable copies for manual recovery.
        let final_readable_summary = crate::readable_mirror::sync_readable_library(
            session, root, library_folder_id, readable_scope, true, &mut report, &should_pause,
        )?;
        readable_summary.uploaded_files += final_readable_summary.uploaded_files;
        readable_summary.deleted_files += final_readable_summary.deleted_files;
        if final_readable_summary.paused {
            paused = true;
        }
    }

    if paused {
        let mut remaining_conflicts: Vec<_> = state.conflicts.iter()
            .filter(|existing| !processed_paths.contains(&existing.relative_path))
            .cloned()
            .collect();
        for conflict in conflicts.drain(..) {
            if !remaining_conflicts.iter().any(|existing| existing.relative_path == conflict.relative_path) {
                remaining_conflicts.push(conflict);
            }
        }
        conflicts = remaining_conflicts;
    }
    state.conflicts = conflicts.clone();
    if !paused {
        state.last_synced_at = Some(now_unix_seconds());
        state.last_uploaded_files = uploaded_files;
        state.last_downloaded_files = downloaded_files;
        state.last_deleted_files = deleted_files;
        state.last_readable_uploaded_files = readable_summary.uploaded_files;
        state.last_readable_deleted_files = readable_summary.deleted_files;
    }
    save_state(root, &state)?;
    clear_pending_deletions(root, &resolved_pending_deletions)?;

    let synced_at = state.last_synced_at.unwrap_or_else(now_unix_seconds);
    let summary = DriveSyncSummary {
        uploaded_files,
        downloaded_files,
        deleted_files,
        readable_uploaded_files: readable_summary.uploaded_files,
        readable_deleted_files: readable_summary.deleted_files,
        conflicts,
        synced_at,
        paused,
    };
    report(DriveSyncProgress {
        phase: if paused { "paused" } else { "complete" }.into(),
        current_file: None, completed_files: processed_paths.len(), total_files,
        uploaded_files, downloaded_files, deleted_files,
        current_file_bytes: 0, current_file_total_bytes: 0,
    });
    Ok(summary)
}

/// Publishes an explicit merge revision for each outstanding conflict. The
/// current local bytes are treated as the chosen result, so users can replace
/// a source file with one of its preserved Conflicts copies before invoking
/// this operation. All remote heads remain in the immutable history.
pub fn resolve_conflicts_using_local(root: &Path, library_folder_id: &str) -> Result<usize, String> {
    let session = DriveSession::new(library_folder_id)?;
    let event_folder_id = session.ensure_child_folder(library_folder_id, "_events", "events-folder")?;
    let object_folder_id = session.ensure_child_folder(library_folder_id, "_objects", "objects-folder")?;
    let mut state = load_state(root)?;
    if state.library_folder_id.as_deref().is_some_and(|known| known != library_folder_id) {
        return Err("The connected Google Drive library has changed. Sync the library before resolving its old conflicts.".into());
    }
    if state.conflicts.is_empty() {
        return Ok(0);
    }
    let mut no_progress = |_| {};
    let (events, missing_cached_revision_ids) =
        remote_events(&session, &event_folder_id, &mut state, &mut no_progress)?;
    if !missing_cached_revision_ids.is_empty() {
        return Err("Drive revision history is incomplete. Run Sync now to restore the missing event records before resolving conflicts.".into());
    }
    let remote_object_files = session.list_role_files(&object_folder_id, OBJECT_ROLE)?;
    let mut known_objects: HashMap<String, String> = remote_object_files.into_iter()
        .filter_map(|file| {
            let hash = file.app_properties.get("shihabHash").and_then(Value::as_str)?.to_string();
            Some((hash, file.id))
        }).collect();

    // Validate every conflict before publishing any merge revision.
    let mut planned = Vec::new();
    for conflict in &state.conflicts {
        crate::sync_engine::validate_relative_path(&conflict.relative_path)?;
        if conflict.remote_revision_ids.is_empty() {
            return Err(format!(
                "The conflict for {} does not have complete remote history. Sync again or restore a backup before resolving it.",
                conflict.relative_path
            ));
        }
        let path_events: Vec<_> = events.iter()
            .filter(|event| event.relative_path == conflict.relative_path)
            .cloned()
            .collect();
        let heads = crate::sync_engine::revision_heads(&path_events);
        let mut expected = conflict.remote_revision_ids.clone();
        let mut actual: Vec<_> = heads.iter().map(|event| event.revision_id.clone()).collect();
        expected.sort();
        actual.sort();
        if expected != actual {
            return Err(format!(
                "Remote history for {} changed since the conflict was detected. Run Sync now, review the new result, and then resolve it.",
                conflict.relative_path
            ));
        }
        planned.push((conflict.relative_path.clone(), heads));
    }

    let mut resolved = 0usize;
    for (relative_path, heads) in planned {
        let local_path = root.join(PathBuf::from(&relative_path));
        let exists = local_path.is_file();
        let (sha256, object_id) = if exists {
            let hash = sha256_path(&local_path)?;
            let mut no_progress = |_, _| {};
            let object = ensure_object(
                &session, &object_folder_id, &hash, &local_path, &mut known_objects, &mut no_progress
            )?;
            (Some(hash), Some(object))
        } else {
            (None, None)
        };
        let mut parent_ids = heads.iter().map(|event| event.revision_id.clone());
        let parent = parent_ids.next()
            .ok_or_else(|| format!("No remote revision head exists for {relative_path}."))?;
        let event = RemoteRevisionEvent {
            relative_path: relative_path.clone(),
            revision_id: Uuid::new_v4().simple().to_string(),
            parent_revision_id: Some(parent),
            merge_parent_revision_ids: parent_ids.collect(),
            sha256,
            object_id,
            deleted: !exists,
            device_id: state.device_id.clone(),
            created_at: now_unix_seconds(),
        };
        publish_event(&session, &event_folder_id, &event)?;
        state.remote_event_cache.insert(event.revision_id.clone(), event.clone());
        if exists {
            state.local_fingerprints.insert(relative_path.clone(), fingerprint_file(&local_path, None)?);
        } else {
            state.local_fingerprints.remove(&relative_path);
        }
        state.baselines.insert(relative_path, baseline_for(&event));
        resolved += 1;
    }
    state.conflicts.clear();
    state.last_synced_at = Some(now_unix_seconds());
    save_state(root, &state)?;
    Ok(resolved)
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn sync_state_is_local_and_gets_a_stable_device_id() {
        let directory = tempdir().unwrap();
        let first = load_state(directory.path()).unwrap();
        let mut saved = first.clone();
        save_state(directory.path(), &saved).unwrap();
        saved = load_state(directory.path()).unwrap();
        assert!(!first.device_id.is_empty());
        assert_eq!(saved.device_id, first.device_id);
    }

    #[test]
    fn local_scanner_collects_only_valid_shihab_documents_and_state() {
        let directory = tempdir().unwrap();
        let root = directory.path();
        let folder = root.join("documents/book");
        fs::create_dir_all(&folder).unwrap();
        fs::write(folder.join("document.json"), serde_json::to_vec(&serde_json::json!({
            "id": "book",
            "name": "Book.pdf"
        })).unwrap()).unwrap();
        fs::write(folder.join("original.pdf"), b"%PDF-test").unwrap();
        fs::write(folder.join("original.uploading"), b"partial").unwrap();
        fs::write(root.join(".shihab-sync-state.json"), b"{}").unwrap();
        fs::write(root.join("knowledge-notes.json"), b"[]").unwrap();
        fs::write(root.join(".env"), b"SECRET=value").unwrap();

        let mut files = HashMap::new();
        collect_files(root, root, &mut files, &HashSet::new()).unwrap();
        assert!(files.contains_key("documents/book/document.json"));
        assert!(files.contains_key("documents/book/original.pdf"));
        assert!(files.contains_key("knowledge-notes.json"));
        assert!(!files.contains_key(SYNC_STATE_FILE));
        assert!(!files.contains_key(PENDING_DELETIONS_FILE));
        assert!(!files.contains_key(".env"));
        assert!(!files.contains_key("documents/book/original.uploading"));
    }

    #[cfg(unix)]
    #[test]
    fn safe_library_path_rejects_symlinked_directories_and_files() {
        use std::os::unix::fs::symlink;

        let directory = tempdir().unwrap();
        let root = directory.path();
        let outside = tempdir().unwrap();
        fs::write(outside.path().join("private.pdf"), b"private").unwrap();

        symlink(outside.path(), root.join("linked-folder")).unwrap();
        assert!(safe_library_path(root, "linked-folder/private.pdf").is_err());

        let book = root.join("documents/book");
        fs::create_dir_all(&book).unwrap();
        symlink(outside.path().join("private.pdf"), book.join("original.pdf")).unwrap();
        assert!(safe_library_path(root, "documents/book/original.pdf").is_err());

        fs::create_dir_all(root.join("Conflicts")).unwrap();
        symlink(outside.path(), root.join("Conflicts/external")).unwrap();
        assert!(safe_library_path(root, "Conflicts/external/private.pdf").is_err());

        fs::write(book.join("document.json"), b"{}").unwrap();
        assert!(safe_library_path(root, "documents/book/document.json").is_ok());

        let expected_new_path = root.join("documents/new-book/original.pdf");
        assert_eq!(
            safe_library_path(root, "documents/new-book/original.pdf").unwrap(),
            expected_new_path
        );
    }

    #[cfg(unix)]
    #[test]
    fn drive_scanner_never_follows_symlinks_inside_document_folders() {
        use std::os::unix::fs::symlink;

        let directory = tempdir().unwrap();
        let root = directory.path();
        let outside = tempdir().unwrap();

        let external_metadata = outside.path().join("document.json");
        fs::write(&external_metadata, serde_json::to_vec(&serde_json::json!({
            "id": "metadata-link",
            "name": "Private.pdf",
            "addedAt": 1
        })).unwrap()).unwrap();
        let external_pdf = outside.path().join("private.pdf");
        fs::write(&external_pdf, b"%PDF-1.7 private").unwrap();
        let external_study = outside.path().join("study.json");
        fs::write(&external_study, br#"{"pins":[{"noteContent":"private notes"}]}"#).unwrap();

        let metadata_link = root.join("documents/metadata-link");
        fs::create_dir_all(&metadata_link).unwrap();
        symlink(&external_metadata, metadata_link.join("document.json")).unwrap();
        fs::write(metadata_link.join("original.pdf"), b"%PDF-1.7 book").unwrap();

        let pdf_link = root.join("documents/pdf-link");
        fs::create_dir_all(&pdf_link).unwrap();
        fs::write(pdf_link.join("document.json"), serde_json::to_vec(&serde_json::json!({
            "id": "pdf-link",
            "name": "Book.pdf",
            "addedAt": 1
        })).unwrap()).unwrap();
        symlink(&external_pdf, pdf_link.join("original.pdf")).unwrap();

        let study_link = root.join("documents/study-link");
        fs::create_dir_all(&study_link).unwrap();
        fs::write(study_link.join("document.json"), serde_json::to_vec(&serde_json::json!({
            "id": "study-link",
            "name": "Book.pdf",
            "addedAt": 1
        })).unwrap()).unwrap();
        fs::write(study_link.join("original.pdf"), b"%PDF-1.7 book").unwrap();
        symlink(&external_study, study_link.join("study.json")).unwrap();

        let mut files = HashMap::new();
        collect_files(root, root, &mut files, &HashSet::new()).unwrap();

        assert!(!files.contains_key("documents/metadata-link/document.json"));
        assert!(!files.contains_key("documents/metadata-link/original.pdf"));
        assert!(!files.contains_key("documents/pdf-link/document.json"));
        assert!(!files.contains_key("documents/pdf-link/original.pdf"));
        assert!(files.contains_key("documents/study-link/document.json"));
        assert!(files.contains_key("documents/study-link/original.pdf"));
        assert!(!files.contains_key("documents/study-link/study.json"));
    }

    #[test]
    fn pending_deletion_journal_is_durable_and_can_be_cleared_incrementally() {
        let directory = tempdir().unwrap();
        let paths = vec![
            "documents/book/original.pdf".to_string(),
            "documents/book/reading.pdf".to_string(),
        ];
        record_local_deletions(directory.path(), &paths).unwrap();
        let pending = read_pending_deletions_unlocked(directory.path()).unwrap();
        assert_eq!(pending.len(), 2);
        clear_pending_deletions(directory.path(), &HashSet::from([paths[0].clone()])).unwrap();
        let remaining = read_pending_deletions_unlocked(directory.path()).unwrap();
        assert_eq!(remaining, HashSet::from([paths[1].clone()]));
    }

    #[test]
    fn conflict_copy_names_are_stable_and_do_not_reuse_user_file_names() {
        let root = Path::new("C:/Study/Shihab");
        let first = conflict_copy_path(root, "documents/book/original.pdf", "revision-123456");
        let second = conflict_copy_path(root, "documents/book/original.pdf", "revision-123456");
        assert_eq!(first, second);
        assert!(first.to_string_lossy().contains("Conflicts"));
        assert!(first.file_name().unwrap().to_string_lossy().starts_with("original-"));
        assert!(first.to_string_lossy().ends_with(".remote.pdf"));
    }

    #[test]
    fn sync_status_is_empty_before_first_sync() {
        let directory = tempdir().unwrap();
        let status = get_sync_status(directory.path()).unwrap();
        assert_eq!(status.last_synced_at, None);
        assert!(status.conflicts.is_empty());
    }

    fn revision(
        id: &str,
        parent: Option<&str>,
        path: &str,
    ) -> RemoteRevisionEvent {
        RemoteRevisionEvent {
            relative_path: path.into(),
            revision_id: id.into(),
            parent_revision_id: parent.map(str::to_string),
            merge_parent_revision_ids: Vec::new(),
            sha256: Some("a".repeat(64)),
            object_id: Some(format!("object-{id}")),
            deleted: false,
            device_id: "device-1".into(),
            created_at: 1,
        }
    }

    fn populated_sync_state(library_folder_id: Option<&str>) -> DeviceSyncState {
        let mut state = DeviceSyncState::default();
        state.device_id = "device-stable".into();
        state.library_folder_id = library_folder_id.map(str::to_string);
        state.baselines.insert(
            "documents/book/study.json".into(),
            LocalSyncBaseline {
                revision_id: "revision-1".into(),
                sha256: Some("a".repeat(64)),
                deleted: false,
            },
        );
        state.local_fingerprints.insert(
            "documents/book/study.json".into(),
            FileFingerprint {
                size: 3,
                modified_unix_nanos: 10,
                sha256: sha256_bytes(b"old"),
            },
        );
        let event = revision("revision-1", None, "documents/book/study.json");
        state.remote_event_cache.insert(event.revision_id.clone(), event);
        state.conflicts.push(SyncConflictRecord {
            relative_path: "documents/book/study.json".into(),
            reason: "old remote conflict".into(),
            local_sha256: None,
            remote_revision_ids: vec!["revision-1".into()],
        });
        state.last_synced_at = Some(123);
        state.last_uploaded_files = 4;
        state.last_downloaded_files = 5;
        state.last_deleted_files = 6;
        state.last_readable_uploaded_files = 7;
        state.last_readable_deleted_files = 8;
        state
    }

    #[test]
    fn changing_drive_library_resets_only_remote_lineage_metadata() {
        let mut state = populated_sync_state(Some("old-root"));
        let device_id = state.device_id.clone();

        assert!(prepare_remote_library_lineage(&mut state, "new-root", false));

        assert_eq!(state.device_id, device_id);
        assert_eq!(state.library_folder_id.as_deref(), Some("new-root"));
        assert!(state.baselines.is_empty());
        assert!(state.local_fingerprints.is_empty());
        assert!(state.remote_event_cache.is_empty());
        assert!(state.conflicts.is_empty());
        assert_eq!(state.last_synced_at, None);
        assert_eq!(state.last_uploaded_files, 0);
        assert_eq!(state.last_downloaded_files, 0);
        assert_eq!(state.last_deleted_files, 0);
        assert_eq!(state.last_readable_uploaded_files, 0);
        assert_eq!(state.last_readable_deleted_files, 0);
    }

    #[test]
    fn legacy_sync_state_recovers_when_a_new_remote_root_is_completely_empty() {
        let mut state = populated_sync_state(None);

        assert!(prepare_remote_library_lineage(&mut state, "new-root", true));

        assert_eq!(state.library_folder_id.as_deref(), Some("new-root"));
        assert!(state.remote_event_cache.is_empty());
        assert!(state.baselines.is_empty());
        assert!(state.conflicts.is_empty());
        assert_eq!(state.device_id, "device-stable");
    }

    #[test]
    fn legacy_sync_state_recovers_when_only_orphaned_content_objects_remain() {
        // The event folder and local event cache are empty. Remaining CAS objects
        // can be artifacts of an interrupted upload and are not published history.
        let mut state = populated_sync_state(None);
        state.remote_event_cache.clear();

        assert!(prepare_remote_library_lineage(&mut state, "new-root", true));

        assert_eq!(state.library_folder_id.as_deref(), Some("new-root"));
        assert!(state.remote_event_cache.is_empty());
        assert!(state.baselines.is_empty());
        assert!(state.conflicts.is_empty());
    }

    #[test]
    fn legacy_sync_state_does_not_reset_when_revision_events_still_exist() {
        let mut state = populated_sync_state(None);

        assert!(!prepare_remote_library_lineage(&mut state, "possibly-same-root", false));

        assert_eq!(state.library_folder_id.as_deref(), Some("possibly-same-root"));
        assert!(state.remote_event_cache.contains_key("revision-1"));
        assert!(state.baselines.contains_key("documents/book/study.json"));
    }

    #[test]
    fn remote_object_reference_requires_matching_id_and_sha256() {
        let event = revision("revision-1", None, "documents/book/study.json");
        let mut index = HashMap::new();

        assert!(!remote_object_matches_event(&event, &index));
        index.insert("object-revision-1".into(), "b".repeat(64));
        assert!(!remote_object_matches_event(&event, &index));
        index.insert("object-revision-1".into(), "a".repeat(64));
        assert!(remote_object_matches_event(&event, &index));

        let mut deletion = event;
        deletion.deleted = true;
        deletion.sha256 = None;
        deletion.object_id = None;
        assert!(remote_object_matches_event(&deletion, &HashMap::new()));
    }

    #[test]
    fn corrupt_sync_state_is_preserved_before_rebuilding_metadata() {
        let directory = tempdir().unwrap();
        let root = directory.path();
        let original = sync_state_path(root);
        let bytes = br#"{"deviceId": "#;
        fs::write(&original, bytes).unwrap();

        let state = load_state(root).unwrap();

        assert!(!original.exists());
        assert!(!state.device_id.is_empty());
        let backups: Vec<_> = fs::read_dir(root).unwrap()
            .filter_map(Result::ok)
            .map(|entry| entry.path())
            .filter(|path| path.file_name().unwrap().to_string_lossy().starts_with(".shihab-sync-state.corrupt-"))
            .collect();
        assert_eq!(backups.len(), 1);
        assert_eq!(fs::read(&backups[0]).unwrap(), bytes);
    }

    #[test]
    fn reconnecting_to_the_same_drive_root_preserves_revision_history() {
        let mut state = populated_sync_state(Some("same-root"));

        assert!(!prepare_remote_library_lineage(&mut state, "same-root", true));

        assert!(state.remote_event_cache.contains_key("revision-1"));
        assert!(state.baselines.contains_key("documents/book/study.json"));
    }

    #[test]
    fn remote_drive_identifiers_are_safe_for_api_paths() {
        assert!(valid_remote_id("abc-123_XYZ"));
        assert!(!valid_remote_id("../outside"));
        assert!(!valid_remote_id("id?alt=media"));
        assert!(!valid_remote_id(""));
    }

    #[test]
    fn remote_history_requires_all_parents_and_same_path() {
        let complete = vec![
            revision("r1", None, "documents/book/study.json"),
            revision("r2", Some("r1"), "documents/book/study.json"),
        ];
        assert!(validate_revision_history(&complete).is_ok());

        let missing_parent = vec![
            revision("r2", Some("missing"), "documents/book/study.json"),
        ];
        assert!(validate_revision_history(&missing_parent).is_err());

        let wrong_path = vec![
            revision("r1", None, "documents/first/study.json"),
            revision("r2", Some("r1"), "documents/second/study.json"),
        ];
        assert!(validate_revision_history(&wrong_path).is_err());
    }

    #[test]
    fn remote_history_rejects_cycles_and_windows_case_collisions() {
        let cycle = vec![
            revision("r1", Some("r2"), "documents/book/study.json"),
            revision("r2", Some("r1"), "documents/book/study.json"),
        ];
        assert!(validate_revision_history(&cycle).is_err());

        let case_collision = vec![
            revision("r1", None, "documents/Book/study.json"),
            revision("r2", None, "documents/book/study.json"),
        ];
        assert!(validate_revision_history(&case_collision).is_err());
    }

    #[test]
    fn drive_scanner_only_collects_shihab_managed_files() {
        let directory = tempdir().unwrap();
        let root = directory.path();
        fs::create_dir_all(root.join("Family")).unwrap();
        fs::write(root.join(".env"), b"SECRET=do-not-upload").unwrap();
        fs::write(root.join("tax-return.pdf"), b"%PDF-1.7 private").unwrap();
        fs::write(root.join("Family").join("scan.pdf"), b"%PDF-1.7 private").unwrap();
        fs::write(root.join("knowledge-notes.json"), b"[]").unwrap();
        fs::write(root.join("library-index.json"), b"[]").unwrap();

        let document_id = "abc123-def";
        let document_folder = root.join("documents").join(document_id);
        fs::create_dir_all(&document_folder).unwrap();
        fs::write(document_folder.join("document.json"), serde_json::to_vec(&serde_json::json!({
            "id": document_id,
            "name": "Book.pdf",
            "addedAt": 42
        })).unwrap()).unwrap();
        fs::write(document_folder.join("original.pdf"), b"%PDF-1.7 book").unwrap();
        fs::write(document_folder.join("study.json"), b"{\"pins\":[]}").unwrap();
        fs::write(document_folder.join("personal.txt"), b"not a Shihab file").unwrap();

        let fake_id_folder = root.join("documents").join("tax-records");
        fs::create_dir_all(&fake_id_folder).unwrap();
        fs::write(fake_id_folder.join("document.json"), serde_json::to_vec(&serde_json::json!({
            "id": "different-id",
            "name": "Private.pdf",
            "addedAt": 42
        })).unwrap()).unwrap();
        fs::write(fake_id_folder.join("original.pdf"), b"%PDF-1.7 private").unwrap();

        let mut files = HashMap::new();
        collect_files(root, root, &mut files, &HashSet::new()).unwrap();
        let mut paths: Vec<_> = files.keys().cloned().collect();
        paths.sort();

        assert_eq!(paths, vec![
            "documents/abc123-def/document.json",
            "documents/abc123-def/original.pdf",
            "documents/abc123-def/study.json",
            "knowledge-notes.json",
            "library-index.json",
        ]);
        assert!(!is_syncable_library_path(".env"));
        assert!(!is_syncable_library_path("Family/scan.pdf"));
        assert!(!is_syncable_library_path("documents/abc123-def/personal.txt"));
        assert!(!is_syncable_library_path("documents/../outside/original.pdf"));
    }

    #[test]
    fn drive_sync_allowlist_accepts_only_known_library_state_files() {
        for path in ["library-index.json", "knowledge-notes.json", "pdf-folders.json", "note-folders.json"] {
            assert!(is_syncable_library_path(path), "{path} should be syncable");
        }
        for path in ["README.md", ".env", "Conflicts/private.pdf", "Family/tax-return.pdf"] {
            assert!(!is_syncable_library_path(path), "{path} must not be syncable");
        }
    }

    #[test]
    fn local_fingerprint_is_reused_when_file_metadata_is_unchanged() {
        let directory = tempdir().unwrap();
        let path = directory.path().join("document.pdf");
        fs::write(&path, b"first").unwrap();
        let fresh = fingerprint_file(&path, None).unwrap();
        let reused = fingerprint_file(&path, Some(&fresh)).unwrap();
        assert_eq!(fresh, reused);
    }

    #[test]
    fn local_fingerprint_rehashes_when_file_size_changes() {
        let directory = tempdir().unwrap();
        let path = directory.path().join("document.pdf");
        fs::write(&path, b"first").unwrap();
        let mut cached = fingerprint_file(&path, None).unwrap();
        cached.sha256 = "0".repeat(64);
        cached.size = 0;
        let refreshed = fingerprint_file(&path, Some(&cached)).unwrap();
        assert_eq!(refreshed.sha256, sha256_bytes(b"first"));
        assert_eq!(refreshed.size, 5);
    }

    #[test]
    fn existing_sync_state_migrates_missing_cache_fields() {
        let directory = tempdir().unwrap();
        let legacy = serde_json::json!({
            "schemaVersion": 1,
            "deviceId": "device-123",
            "baselines": {},
            "conflicts": [],
            "lastSyncedAt": null
        });
        fs::write(sync_state_path(directory.path()), serde_json::to_vec(&legacy).unwrap()).unwrap();
        let state = load_state(directory.path()).unwrap();
        assert_eq!(state.device_id, "device-123");
        assert!(state.local_fingerprints.is_empty());
        assert!(state.remote_event_cache.is_empty());
        assert_eq!(state.library_folder_id, None);
    }

    #[test]
    fn sha256_reader_matches_known_digest() {
        let mut input = std::io::Cursor::new(b"abc".to_vec());
        assert_eq!(
            sha256_reader(&mut input).unwrap(),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
    }
    #[derive(Clone)]
    struct FakeDriveEntry {
        name: String,
        parent_id: String,
        app_properties: Value,
        bytes: Vec<u8>,
        is_folder: bool,
    }

    #[derive(Default)]
    struct FakeDrive {
        entries: std::sync::Mutex<HashMap<String, FakeDriveEntry>>,
        next_id: std::sync::atomic::AtomicUsize,
    }

    impl FakeDrive {
        fn insert_entry(
            &self,
            parent_id: &str,
            name: &str,
            app_properties: Value,
            bytes: Vec<u8>,
            is_folder: bool,
        ) -> String {
            let id = format!("remote-{}", self.next_id.fetch_add(1, std::sync::atomic::Ordering::Relaxed));
            self.entries.lock().unwrap().insert(id.clone(), FakeDriveEntry {
                name: name.to_string(),
                parent_id: parent_id.to_string(),
                app_properties,
                bytes,
                is_folder,
            });
            id
        }

        fn folder_id(&self, name: &str) -> String {
            self.entries.lock().unwrap().iter()
                .find(|(_, entry)| entry.is_folder && entry.name == name)
                .map(|(id, _)| id.clone())
                .unwrap_or_else(|| panic!("missing fake Drive folder {name}"))
        }

        fn read_entry(&self, id: &str) -> Vec<u8> {
            self.entries.lock().unwrap().get(id)
                .unwrap_or_else(|| panic!("missing fake Drive file {id}"))
                .bytes.clone()
        }

        fn write_download<F>(
            &self,
            file_id: &str,
            destination: &Path,
            expected_sha256: &str,
            expected_current_sha256: Option<&str>,
            mut on_progress: F,
        ) -> Result<(), String>
        where
            F: FnMut(u64, u64),
        {
            let bytes = self.download_bytes(file_id)?;
            if sha256_bytes(&bytes) != expected_sha256 {
                return Err("Fake Drive download checksum mismatch.".into());
            }
            if let Some(expected_current) = expected_current_sha256 {
                if destination.is_file() && sha256_path(destination)? != expected_current {
                    return Err("Fake Drive destination changed during download.".into());
                }
            }
            let parent = destination.parent().ok_or_else(|| "Invalid fake download path.".to_string())?;
            fs::create_dir_all(parent).map_err(|error| error.to_string())?;
            fs::write(destination, &bytes).map_err(|error| error.to_string())?;
            on_progress(bytes.len() as u64, bytes.len() as u64);
            Ok(())
        }

        fn update_or_insert(
            &self,
            parent_id: &str,
            file_id: Option<&str>,
            name: &str,
            app_properties: Value,
            bytes: Vec<u8>,
        ) -> String {
            if let Some(file_id) = file_id {
                let mut entries = self.entries.lock().unwrap();
                if let Some(entry) = entries.get_mut(file_id) {
                    entry.name = name.to_string();
                    entry.parent_id = parent_id.to_string();
                    entry.app_properties = app_properties;
                    entry.bytes = bytes;
                    return file_id.to_string();
                }
            }
            self.insert_entry(parent_id, name, app_properties, bytes, false)
        }
    }

    impl DriveSyncBackend for FakeDrive {
        fn ensure_child_folder(&self, parent_id: &str, name: &str, role: &str) -> Result<String, String> {
            if let Some((id, _)) = self.entries.lock().unwrap().iter().find(|(_, entry)| {
                entry.is_folder
                    && entry.parent_id == parent_id
                    && entry.name == name
                    && entry.app_properties.get("shihabRole").and_then(Value::as_str) == Some(role)
            }) {
                return Ok(id.clone());
            }
            Ok(self.insert_entry(
                parent_id,
                name,
                serde_json::json!({
                    "shihabApp": "shihab",
                    "shihabRole": role,
                    "shihabSchema": "1"
                }),
                Vec::new(),
                true,
            ))
        }

        fn list_role_files(&self, parent_id: &str, role: &str) -> Result<Vec<crate::drive::RemoteDriveFile>, String> {
            let entries = self.entries.lock().unwrap();
            Ok(entries.iter().filter_map(|(id, entry)| {
                (!entry.is_folder
                    && entry.parent_id == parent_id
                    && entry.app_properties.get("shihabApp").and_then(Value::as_str) == Some("shihab")
                    && entry.app_properties.get("shihabRole").and_then(Value::as_str) == Some(role)
                ).then(|| crate::drive::RemoteDriveFile {
                    id: id.clone(),
                    name: entry.name.clone(),
                    app_properties: entry.app_properties.clone(),
                })
            }).collect())
        }

        fn upload_reader_with_progress<R, F>(
            &self, parent_id: &str, name: &str, _mime_type: &str, app_properties: Value,
            content_length: u64, mut reader: R, mut on_progress: F,
        ) -> Result<String, String>
        where R: std::io::Read + std::io::Seek + Send + 'static, F: FnMut(u64, u64) {
            let mut bytes = Vec::new();
            std::io::Read::read_to_end(&mut reader, &mut bytes).map_err(|error| error.to_string())?;
            if bytes.len() as u64 != content_length {
                return Err("Fake Drive upload length mismatch.".into());
            }
            on_progress(content_length, content_length);
            Ok(self.insert_entry(parent_id, name, app_properties, bytes, false))
        }

        fn upload_bytes(
            &self, parent_id: &str, name: &str, _mime_type: &str,
            app_properties: Value, bytes: Vec<u8>,
        ) -> Result<String, String> {
            Ok(self.insert_entry(parent_id, name, app_properties, bytes, false))
        }

        fn upload_reader_to_file<R, F>(
            &self, parent_id: &str, file_id: Option<&str>, name: &str, _mime_type: &str,
            app_properties: Value, content_length: u64, mut reader: R, mut on_progress: F,
        ) -> Result<String, String>
        where R: std::io::Read + std::io::Seek + Send + 'static, F: FnMut(u64, u64) {
            let mut bytes = Vec::new();
            std::io::Read::read_to_end(&mut reader, &mut bytes).map_err(|error| error.to_string())?;
            if bytes.len() as u64 != content_length {
                return Err("Fake Drive readable-copy length mismatch.".into());
            }
            on_progress(content_length, content_length);
            Ok(self.update_or_insert(parent_id, file_id, name, app_properties, bytes))
        }

        fn upload_bytes_to_file(
            &self, parent_id: &str, file_id: Option<&str>, name: &str, _mime_type: &str,
            app_properties: Value, bytes: Vec<u8>,
        ) -> Result<String, String> {
            Ok(self.update_or_insert(parent_id, file_id, name, app_properties, bytes))
        }

        fn download_bytes(&self, file_id: &str) -> Result<Vec<u8>, String> {
            self.entries.lock().unwrap().get(file_id)
                .map(|entry| entry.bytes.clone())
                .ok_or_else(|| format!("Fake Drive file {file_id} does not exist."))
        }

        fn download_verified(
            &self, file_id: &str, destination: &Path, expected_sha256: &str,
            expected_current_sha256: Option<&str>,
        ) -> Result<(), String> {
            self.write_download(file_id, destination, expected_sha256, expected_current_sha256, |_, _| {})
        }

        fn download_verified_with_progress<F>(
            &self, file_id: &str, destination: &Path, expected_sha256: &str,
            expected_current_sha256: Option<&str>, on_progress: F,
        ) -> Result<(), String>
        where F: FnMut(u64, u64) {
            self.write_download(file_id, destination, expected_sha256, expected_current_sha256, on_progress)
        }

        fn trash_file(&self, file_id: &str) -> Result<(), String> {
            self.entries.lock().unwrap().remove(file_id)
                .map(|_| ())
                .ok_or_else(|| format!("Fake Drive file {file_id} does not exist."))
        }
    }

    #[test]
    fn first_sync_writes_verifiable_pdf_note_and_study_payloads_to_remote_storage() {
        let directory = tempdir().unwrap();
        let root = directory.path();
        let book_id = "book123";
        let book_folder = root.join("documents").join(book_id);
        fs::create_dir_all(&book_folder).unwrap();

        let pdf_bytes = b"%PDF-1.7\\nA real Shihab library PDF fixture".to_vec();
        let study_bytes = serde_json::to_vec(&serde_json::json!({
            "pins": [{
                "type": "pin",
                "number": 1,
                "page": 3,
                "noteTitle": "Definition",
                "noteContent": "<p>Keep this study explanation.</p>"
            }],
            "marks": [],
            "nextPinNumber": 2
        })).unwrap();
        let notes_bytes = serde_json::to_vec(&serde_json::json!([{
            "id": "standalone-1",
            "title": "Standalone note",
            "content": "<p>Keep this standalone note.</p>"
        }])).unwrap();

        fs::write(book_folder.join("document.json"), serde_json::to_vec(&serde_json::json!({
            "id": book_id,
            "name": "Study Book.pdf",
            "addedAt": 1
        })).unwrap()).unwrap();
        fs::write(book_folder.join("original.pdf"), &pdf_bytes).unwrap();
        fs::write(book_folder.join("study.json"), &study_bytes).unwrap();
        fs::write(root.join("knowledge-notes.json"), &notes_bytes).unwrap();

        let remote = FakeDrive::default();
        let summary = sync_library_with_backend(
            &remote,
            root,
            "library-root",
            crate::readable_mirror::ReadableMirrorScope::default(),
            |_| {},
            || false,
        ).expect("first sync should publish the local library");

        let event_folder = remote.folder_id("_events");
        let object_folder = remote.folder_id("_objects");
        let event_files = remote.list_role_files(&event_folder, EVENT_ROLE).unwrap();
        let object_files = remote.list_role_files(&object_folder, OBJECT_ROLE).unwrap();

        assert_eq!(summary.uploaded_files, 4, "every allowlisted local file needs a revision");
        assert_eq!(event_files.len(), 4, "revision event payloads must exist remotely");
        assert_eq!(object_files.len(), 4, "content-addressed object payloads must exist remotely");
        assert_eq!(summary.readable_uploaded_files, 3, "Books, Notes and Study Notes mirrors must upload");

        let object_ids: HashSet<_> = object_files.iter().map(|file| file.id.as_str()).collect();
        let mut published_paths = HashSet::new();
        for event_file in event_files {
            let bytes = remote.download_bytes(&event_file.id).unwrap();
            let event: RemoteRevisionEvent = serde_json::from_slice(&bytes).unwrap();
            assert!(published_paths.insert(event.relative_path.clone()));
            assert!(!event.deleted);
            let object_id = event.object_id.as_deref().expect("live revision references a CAS object");
            assert!(object_ids.contains(object_id), "revision points at a remote object");
            let object_bytes = remote.download_bytes(object_id).unwrap();
            let expected_hash = event.sha256.as_deref().expect("live revision has a checksum");
            assert_eq!(sha256_bytes(&object_bytes), expected_hash, "remote CAS bytes match revision checksum");
        }

        let notes_hash = sha256_bytes(&notes_bytes);
        let notes_object = object_files.iter().find(|file| {
            file.app_properties.get("shihabHash").and_then(Value::as_str)
                == Some(notes_hash.as_str())
        }).expect("standalone notes JSON was uploaded as a canonical object");
        let published_notes = remote.download_bytes(&notes_object.id).unwrap();
        assert_eq!(published_notes, notes_bytes);
        assert!(published_paths.contains("documents/book123/document.json"));
        assert!(published_paths.contains("documents/book123/original.pdf"));
        assert!(published_paths.contains("documents/book123/study.json"));
        assert!(published_paths.contains("knowledge-notes.json"));

        let books = remote.list_role_files(&remote.folder_id("Books"), "readable-copy").unwrap();
        let notes = remote.list_role_files(&remote.folder_id("Notes"), "readable-copy").unwrap();
        let study_notes = remote.list_role_files(&remote.folder_id("Study Notes"), "readable-copy").unwrap();
        assert_eq!(books.len(), 1);
        assert_eq!(notes.len(), 1);
        assert_eq!(study_notes.len(), 1);
        let readable_note = String::from_utf8(remote.download_bytes(&notes[0].id).unwrap()).unwrap();
        assert!(readable_note.contains("# Standalone note"));
        assert!(readable_note.contains("Keep this standalone note."));
        let study_markdown = String::from_utf8(remote.download_bytes(&study_notes[0].id).unwrap()).unwrap();
        assert!(study_markdown.contains("Pin 1"));
        assert!(study_markdown.contains("Keep this study explanation."));
        assert!(remote.download_bytes(&books[0].id).unwrap().starts_with(b"%PDF-1.7"));
    }

}
