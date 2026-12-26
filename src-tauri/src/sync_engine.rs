use serde::{Deserialize, Serialize};
use std::collections::{BTreeSet, HashMap, HashSet};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct RemoteRevisionEvent {
    pub relative_path: String,
    pub revision_id: String,
    pub parent_revision_id: Option<String>,
    #[serde(default)]
    pub merge_parent_revision_ids: Vec<String>,
    pub sha256: Option<String>,
    pub object_id: Option<String>,
    pub deleted: bool,
    pub device_id: String,
    pub created_at: u64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum LocalFileSnapshot {
    Missing,
    Present { sha256: String },
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct LocalSyncBaseline {
    pub revision_id: String,
    pub sha256: Option<String>,
    pub deleted: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum SyncConflictReason {
    MultipleRemoteHeads,
    SimultaneousEdits,
    IndependentInitialCopies,
    RemoteHistoryMissing,
    DivergedFromBaseline,
    InvalidRemoteHistory,
    IncompleteRemoteContent,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum SyncDecision {
    NoChange { revision_id: Option<String> },
    UploadLocal { parent_revision_id: Option<String>, sha256: String },
    UploadDelete { parent_revision_id: String },
    DownloadRemote { revision_id: String, object_id: String, sha256: String },
    DeleteLocal { revision_id: String },
    AdoptRemote { revision_id: String, sha256: Option<String>, deleted: bool },
    Conflict {
        reason: SyncConflictReason,
        local_sha256: Option<String>,
        remote_revision_ids: Vec<String>,
    },
}

pub fn validate_relative_path(path: &str) -> Result<(), String> {
    if path.is_empty() || path.len() > 1024 || path.starts_with('/') || path.starts_with('\\') {
        return Err("The sync path must be a non-empty relative library path.".into());
    }
    if path.contains(':') || path.contains('\\') || path.contains('\0') {
        return Err("The sync path contains an unsupported character or separator.".into());
    }
    let filename = path.rsplit('/').next().unwrap_or_default();
    if filename == ".shihab-sync-state.json"
        || filename == ".shihab-pending-deletions.json"
        || filename.starts_with(".tmp")
        || filename.ends_with(".uploading")
    {
        return Err("The sync path targets a temporary or internal Shihab file.".into());
    }
    for segment in path.split('/') {
        let windows_stem = segment.split('.').next().unwrap_or_default();
        let reserved_windows_name = ["CON", "PRN", "AUX", "NUL"]
            .iter().any(|reserved| windows_stem.eq_ignore_ascii_case(reserved))
            || (1..=9).any(|number| windows_stem.eq_ignore_ascii_case(&format!("COM{number}"))
                || windows_stem.eq_ignore_ascii_case(&format!("LPT{number}")));
        if segment.is_empty() || segment == "." || segment == ".."
            || segment.ends_with('.') || segment.ends_with(' ')
            || segment.chars().any(|character| character.is_control() || "<>\"|?*".contains(character))
            || reserved_windows_name
        {
            return Err("The sync path contains a folder or file name that is unsafe on Windows.".into());
        }
    }
    Ok(())
}

pub fn revision_heads(events: &[RemoteRevisionEvent]) -> Vec<RemoteRevisionEvent> {
    let mut parents: HashSet<&str> = HashSet::new();
    for event in events {
        if let Some(parent) = event.parent_revision_id.as_deref() {
            parents.insert(parent);
        }
        for parent in &event.merge_parent_revision_ids {
            parents.insert(parent.as_str());
        }
    }
    let mut heads: Vec<_> = events.iter()
        .filter(|event| !parents.contains(event.revision_id.as_str()))
        .cloned()
        .collect();
    heads.sort_by(|a, b| a.revision_id.cmp(&b.revision_id));
    heads
}

fn local_hash(local: &LocalFileSnapshot) -> Option<String> {
    match local {
        LocalFileSnapshot::Missing => None,
        LocalFileSnapshot::Present { sha256 } => Some(sha256.clone()),
    }
}

fn matches_baseline(local: &LocalFileSnapshot, baseline: &LocalSyncBaseline) -> bool {
    if baseline.deleted {
        matches!(local, LocalFileSnapshot::Missing)
    } else {
        matches!((local, baseline.sha256.as_deref()),
            (LocalFileSnapshot::Present { sha256 }, Some(previous)) if sha256 == previous)
    }
}

fn matches_remote(local: &LocalFileSnapshot, remote: &RemoteRevisionEvent) -> bool {
    if remote.deleted {
        matches!(local, LocalFileSnapshot::Missing)
    } else {
        matches!((local, remote.sha256.as_deref()),
            (LocalFileSnapshot::Present { sha256 }, Some(remote_hash)) if sha256 == remote_hash)
    }
}

fn has_complete_content(event: &RemoteRevisionEvent) -> bool {
    event.deleted || (event.sha256.is_some() && event.object_id.is_some())
}

fn descends_from(head: &str, baseline: &str, events: &[RemoteRevisionEvent]) -> bool {
    let parents: HashMap<&str, Vec<&str>> = events.iter().map(|event| {
        let mut values = Vec::new();
        if let Some(parent) = event.parent_revision_id.as_deref() {
            values.push(parent);
        }
        values.extend(event.merge_parent_revision_ids.iter().map(String::as_str));
        (event.revision_id.as_str(), values)
    }).collect();
    let mut pending = vec![head];
    let mut visited = HashSet::new();
    while let Some(current) = pending.pop() {
        if current == baseline { return true; }
        if !visited.insert(current.to_string()) { continue; }
        if let Some(ancestors) = parents.get(current) {
            pending.extend(ancestors.iter().copied());
        }
    }
    false
}

fn conflict(
    reason: SyncConflictReason,
    local: &LocalFileSnapshot,
    heads: &[RemoteRevisionEvent],
) -> SyncDecision {
    SyncDecision::Conflict {
        reason,
        local_sha256: local_hash(local),
        remote_revision_ids: heads.iter().map(|event| event.revision_id.clone()).collect(),
    }
}

/// Plans one path's sync operation. The caller must execute the returned
/// action atomically. This planner never overwrites data or resolves a branch
/// conflict implicitly; immutable remote revisions remain available for repair.
pub fn plan_file_sync(
    relative_path: &str,
    local: &LocalFileSnapshot,
    baseline: Option<&LocalSyncBaseline>,
    remote_events: &[RemoteRevisionEvent],
) -> Result<SyncDecision, String> {
    validate_relative_path(relative_path)?;
    let events: Vec<_> = remote_events.iter()
        .filter(|event| event.relative_path == relative_path)
        .cloned()
        .collect();

    let mut ids = HashSet::new();
    for event in &events {
        if event.revision_id.is_empty() || !ids.insert(event.revision_id.clone()) {
            return Ok(conflict(SyncConflictReason::InvalidRemoteHistory, local, &[]));
        }
        if !has_complete_content(event) {
            return Ok(conflict(SyncConflictReason::IncompleteRemoteContent, local, &[]));
        }
    }

    if events.is_empty() {
        return Ok(match baseline {
            Some(_) => conflict(SyncConflictReason::RemoteHistoryMissing, local, &[]),
            None => match local {
                LocalFileSnapshot::Missing => SyncDecision::NoChange { revision_id: None },
                LocalFileSnapshot::Present { sha256 } => SyncDecision::UploadLocal {
                    parent_revision_id: None,
                    sha256: sha256.clone(),
                },
            },
        });
    }

    let heads = revision_heads(&events);
    if heads.is_empty() {
        return Ok(conflict(SyncConflictReason::InvalidRemoteHistory, local, &[]));
    }
    if heads.len() > 1 {
        return Ok(conflict(SyncConflictReason::MultipleRemoteHeads, local, &heads));
    }
    let head = &heads[0];

    let Some(base) = baseline else {
        if matches_remote(local, head) {
            return Ok(SyncDecision::AdoptRemote {
                revision_id: head.revision_id.clone(),
                sha256: head.sha256.clone(),
                deleted: head.deleted,
            });
        }
        if matches!(local, LocalFileSnapshot::Missing) && !head.deleted {
            return Ok(SyncDecision::DownloadRemote {
                revision_id: head.revision_id.clone(),
                object_id: head.object_id.clone().expect("validated remote object"),
                sha256: head.sha256.clone().expect("validated remote checksum"),
            });
        }
        if matches!(local, LocalFileSnapshot::Missing) && head.deleted {
            return Ok(SyncDecision::AdoptRemote {
                revision_id: head.revision_id.clone(),
                sha256: None,
                deleted: true,
            });
        }
        return Ok(conflict(SyncConflictReason::IndependentInitialCopies, local, &heads));
    };

    if head.revision_id == base.revision_id {
        if matches_baseline(local, base) {
            return Ok(SyncDecision::NoChange {
                revision_id: Some(head.revision_id.clone()),
            });
        }
        return Ok(match local {
            LocalFileSnapshot::Present { sha256 } => SyncDecision::UploadLocal {
                parent_revision_id: Some(head.revision_id.clone()),
                sha256: sha256.clone(),
            },
            LocalFileSnapshot::Missing if !base.deleted => SyncDecision::UploadDelete {
                parent_revision_id: head.revision_id.clone(),
            },
            LocalFileSnapshot::Missing => SyncDecision::NoChange {
                revision_id: Some(head.revision_id.clone()),
            },
        });
    }

    if !descends_from(&head.revision_id, &base.revision_id, &events) {
        return Ok(conflict(SyncConflictReason::DivergedFromBaseline, local, &heads));
    }

    if !matches_baseline(local, base) {
        if matches_remote(local, head) {
            return Ok(SyncDecision::AdoptRemote {
                revision_id: head.revision_id.clone(),
                sha256: head.sha256.clone(),
                deleted: head.deleted,
            });
        }
        return Ok(conflict(SyncConflictReason::SimultaneousEdits, local, &heads));
    }

    if head.deleted {
        Ok(SyncDecision::DeleteLocal { revision_id: head.revision_id.clone() })
    } else {
        Ok(SyncDecision::DownloadRemote {
            revision_id: head.revision_id.clone(),
            object_id: head.object_id.clone().expect("validated remote object"),
            sha256: head.sha256.clone().expect("validated remote checksum"),
        })
    }
}


fn note_collection_map(bytes: &[u8]) -> Result<(HashMap<String, serde_json::Value>, Vec<String>), String> {
    let notes: Vec<serde_json::Value> = serde_json::from_slice(bytes)
        .map_err(|error| format!("Could not parse the standalone notes collection: {error}"))?;
    let mut indexed = HashMap::new();
    let mut order = Vec::with_capacity(notes.len());
    for note in notes {
        // Own the ID before moving the JSON value into the map; keeping a
        // borrowed &str here prevents Rust from accepting the move.
        let id = note.get("id").and_then(serde_json::Value::as_str)
            .map(str::to_owned)
            .filter(|id| !id.trim().is_empty())
            .ok_or_else(|| "A standalone note has no valid ID; automatic merge was stopped.".to_string())?;
        if indexed.insert(id.clone(), note).is_some() {
            return Err("The standalone notes collection contains duplicate IDs; automatic merge was stopped.".into());
        }
        order.push(id);
    }
    Ok((indexed, order))
}

/// Three-way merge for Shihab's whole-file notes document. Notes are independent
/// records keyed by ID: edits to different notes combine; concurrent changes
/// to the same note (including delete-vs-edit) remain an explicit conflict.
/// Remote ordering is retained, and local-only additions are appended.
pub fn merge_note_collections(
    base_bytes: &[u8],
    local_bytes: &[u8],
    remote_bytes: &[u8],
) -> Result<Option<Vec<serde_json::Value>>, String> {
    let (base, base_order) = note_collection_map(base_bytes)?;
    let (local, local_order) = note_collection_map(local_bytes)?;
    let (remote, remote_order) = note_collection_map(remote_bytes)?;
    let ids: BTreeSet<String> = base.keys().chain(local.keys()).chain(remote.keys()).cloned().collect();
    let mut merged = HashMap::new();

    for id in ids {
        let base_note = base.get(&id);
        let local_note = local.get(&id);
        let remote_note = remote.get(&id);
        let selected = if local_note == remote_note {
            local_note
        } else if local_note == base_note {
            remote_note
        } else if remote_note == base_note {
            local_note
        } else {
            return Ok(None);
        };
        if let Some(note) = selected {
            merged.insert(id, note.clone());
        }
    }

    let mut output = Vec::with_capacity(merged.len());
    let mut emitted = HashSet::new();
    for id in remote_order.iter().chain(local_order.iter()).chain(base_order.iter()) {
        if emitted.insert(id.as_str()) {
            if let Some(note) = merged.get(id) {
                output.push(note.clone());
            }
        }
    }
    Ok(Some(output))
}

pub fn note_collections_equal(left_bytes: &[u8], right_bytes: &[u8]) -> Result<bool, String> {
    let (left, _) = note_collection_map(left_bytes)?;
    let (right, _) = note_collection_map(right_bytes)?;
    Ok(left == right)
}

#[cfg(test)]
mod tests {
    #[test]
    fn note_collection_merge_combines_edits_to_different_notes() {
        let base = br#"[{"id":"a","title":"A","content":"old"},{"id":"b","title":"B","content":"old"}]"#;
        let local = br#"[{"id":"a","title":"A local","content":"local"},{"id":"b","title":"B","content":"old"}]"#;
        let remote = br#"[{"id":"a","title":"A","content":"old"},{"id":"b","title":"B remote","content":"remote"}]"#;

        let merged = merge_note_collections(base, local, remote)
            .expect("valid collections")
            .expect("different notes merge without conflict");

        let ids: Vec<_> = merged.iter().map(|note| note["id"].as_str().unwrap()).collect();
        assert_eq!(ids, vec!["a", "b"]);
        assert_eq!(merged[0]["content"], "local");
        assert_eq!(merged[1]["content"], "remote");
    }

    #[test]
    fn note_collection_merge_keeps_same_note_edits_as_a_conflict() {
        let base = br#"[{"id":"a","title":"A","content":"old"}]"#;
        let local = br#"[{"id":"a","title":"A","content":"local"}]"#;
        let remote = br#"[{"id":"a","title":"A","content":"remote"}]"#;
        assert!(merge_note_collections(base, local, remote)
            .expect("valid collections")
            .is_none());
    }

    #[test]
    fn note_collection_merge_handles_independent_note_additions_and_deletions() {
        let base = br#"[{"id":"keep","title":"Keep","content":"same"},{"id":"delete","title":"Delete","content":"same"}]"#;
        let local = br#"[{"id":"keep","title":"Keep","content":"same"},{"id":"local-new","title":"Local","content":"one"}]"#;
        let remote = br#"[{"id":"keep","title":"Keep","content":"same"},{"id":"delete","title":"Delete","content":"same"},{"id":"remote-new","title":"Remote","content":"two"}]"#;
        let merged = merge_note_collections(base, local, remote).expect("valid collections").unwrap();
        assert_eq!(merged.len(), 3);
        assert!(merged.iter().any(|note| note["id"] == "local-new"));
        assert!(merged.iter().any(|note| note["id"] == "remote-new"));
        assert!(!merged.iter().any(|note| note["id"] == "delete"));
    }

    #[test]
    fn note_collection_merge_rejects_duplicate_or_missing_ids() {
        let base = br#"[{"id":"a"}]"#;
        let duplicate = br#"[{"id":"a"},{"id":"a"}]"#;
        let missing_id = br#"[{"title":"no ID"}]"#;
        assert!(merge_note_collections(base, duplicate, base).is_err());
        assert!(merge_note_collections(base, missing_id, base).is_err());
    }


    #[test]
    fn merge_revision_becomes_the_only_head() {
        let events = vec![
            event("r2", Some("r1"), Some("a"), false),
            event("r3", Some("r1"), Some("b"), false),
            RemoteRevisionEvent {
                relative_path: "documents/doc-1/study.json".to_string(),
                revision_id: "merge".to_string(),
                parent_revision_id: Some("r2".to_string()),
                merge_parent_revision_ids: vec!["r3".to_string()],
                sha256: Some("merged".to_string()),
                object_id: Some("object-merge".to_string()),
                deleted: false,
                device_id: "device".to_string(),
                created_at: 2,
            },
        ];
        let heads = revision_heads(&events);
        assert_eq!(heads.len(), 1);
        assert_eq!(heads[0].revision_id, "merge");
        assert!(descends_from("merge", "r1", &events));
    }


    use super::*;

    fn event(rev: &str, parent: Option<&str>, hash: Option<&str>, deleted: bool) -> RemoteRevisionEvent {
        RemoteRevisionEvent {
            relative_path: "documents/doc-1/study.json".into(),
            revision_id: rev.into(),
            parent_revision_id: parent.map(str::to_string),
            merge_parent_revision_ids: Vec::new(),
            sha256: hash.map(str::to_string),
            object_id: if deleted { None } else { Some(format!("object-{rev}")) },
            deleted,
            device_id: "device-1".into(),
            created_at: 1,
        }
    }

    fn baseline(rev: &str, hash: &str) -> LocalSyncBaseline {
        LocalSyncBaseline { revision_id: rev.into(), sha256: Some(hash.into()), deleted: false }
    }

    #[test]
    fn new_local_file_is_uploaded_as_a_root_revision() {
        assert_eq!(plan_file_sync(
            "documents/doc-1/original.pdf",
            &LocalFileSnapshot::Present { sha256: "local".into() }, None, &[]
        ).unwrap(), SyncDecision::UploadLocal {
            parent_revision_id: None, sha256: "local".into()
        });
    }

    #[test]
    fn remote_file_on_a_new_device_is_downloaded() {
        let events = vec![event("r1", None, Some("remote"), false)];
        assert_eq!(plan_file_sync(
            "documents/doc-1/study.json", &LocalFileSnapshot::Missing, None, &events
        ).unwrap(), SyncDecision::DownloadRemote {
            revision_id: "r1".into(), object_id: "object-r1".into(), sha256: "remote".into()
        });
    }

    #[test]
    fn unchanged_copy_is_not_rewritten() {
        let events = vec![event("r1", None, Some("same"), false)];
        assert_eq!(plan_file_sync(
            "documents/doc-1/study.json",
            &LocalFileSnapshot::Present { sha256: "same".into() },
            Some(&baseline("r1", "same")), &events
        ).unwrap(), SyncDecision::NoChange { revision_id: Some("r1".into()) });
    }

    #[test]
    fn a_local_only_edit_uploads_on_the_known_head() {
        let events = vec![event("r1", None, Some("old"), false)];
        assert_eq!(plan_file_sync(
            "documents/doc-1/study.json",
            &LocalFileSnapshot::Present { sha256: "new".into() },
            Some(&baseline("r1", "old")), &events
        ).unwrap(), SyncDecision::UploadLocal {
            parent_revision_id: Some("r1".into()), sha256: "new".into()
        });
    }

    #[test]
    fn a_remote_only_edit_downloads_when_local_is_unchanged() {
        let events = vec![event("r1", None, Some("old"), false), event("r2", Some("r1"), Some("new"), false)];
        assert_eq!(plan_file_sync(
            "documents/doc-1/study.json",
            &LocalFileSnapshot::Present { sha256: "old".into() },
            Some(&baseline("r1", "old")), &events
        ).unwrap(), SyncDecision::DownloadRemote {
            revision_id: "r2".into(), object_id: "object-r2".into(), sha256: "new".into()
        });
    }

    #[test]
    fn identical_concurrent_edits_converge() {
        let events = vec![event("r1", None, Some("old"), false), event("r2", Some("r1"), Some("new"), false)];
        assert_eq!(plan_file_sync(
            "documents/doc-1/study.json",
            &LocalFileSnapshot::Present { sha256: "new".into() },
            Some(&baseline("r1", "old")), &events
        ).unwrap(), SyncDecision::AdoptRemote {
            revision_id: "r2".into(), sha256: Some("new".into()), deleted: false
        });
    }

    #[test]
    fn different_concurrent_edits_are_preserved_as_a_conflict() {
        let events = vec![event("r1", None, Some("old"), false), event("r2", Some("r1"), Some("remote-edit"), false)];
        assert!(matches!(plan_file_sync(
            "documents/doc-1/study.json",
            &LocalFileSnapshot::Present { sha256: "local-edit".into() },
            Some(&baseline("r1", "old")), &events
        ).unwrap(), SyncDecision::Conflict { reason: SyncConflictReason::SimultaneousEdits, .. }));
    }

    #[test]
    fn concurrent_branches_are_never_silently_merged() {
        let events = vec![event("r2", Some("r1"), Some("a"), false), event("r3", Some("r1"), Some("b"), false)];
        assert!(matches!(plan_file_sync(
            "documents/doc-1/study.json",
            &LocalFileSnapshot::Present { sha256: "old".into() },
            Some(&baseline("r1", "old")), &events
        ).unwrap(), SyncDecision::Conflict { reason: SyncConflictReason::MultipleRemoteHeads, .. }));
    }

    #[test]
    fn local_deletion_becomes_a_tombstone() {
        let events = vec![event("r1", None, Some("old"), false)];
        assert_eq!(plan_file_sync(
            "documents/doc-1/study.json", &LocalFileSnapshot::Missing,
            Some(&baseline("r1", "old")), &events
        ).unwrap(), SyncDecision::UploadDelete { parent_revision_id: "r1".into() });
    }

    #[test]
    fn remote_deletion_is_applied_when_local_is_unchanged() {
        let events = vec![event("r1", None, Some("old"), false), event("r2", Some("r1"), None, true)];
        assert_eq!(plan_file_sync(
            "documents/doc-1/study.json",
            &LocalFileSnapshot::Present { sha256: "old".into() },
            Some(&baseline("r1", "old")), &events
        ).unwrap(), SyncDecision::DeleteLocal { revision_id: "r2".into() });
    }

    #[test]
    fn remote_history_missing_is_a_conflict_not_an_upload() {
        assert!(matches!(plan_file_sync(
            "documents/doc-1/study.json",
            &LocalFileSnapshot::Present { sha256: "edited".into() },
            Some(&baseline("r1", "old")), &[]
        ).unwrap(), SyncDecision::Conflict { reason: SyncConflictReason::RemoteHistoryMissing, .. }));
    }

    #[test]
    fn library_paths_reject_absolute_and_traversal_paths() {
        assert!(validate_relative_path("documents/doc-1/study.json").is_ok());
        assert!(validate_relative_path("../outside").is_err());
        assert!(validate_relative_path("/absolute/path").is_err());
        assert!(validate_relative_path("documents//study.json").is_err());
        assert!(validate_relative_path("documents/./study.json").is_err());
    }

    #[test]
    fn library_paths_reject_shihab_internal_and_partial_upload_files() {
        assert!(validate_relative_path(".shihab-sync-state.json").is_err());
        assert!(validate_relative_path("documents/.tmpabc").is_err());
        assert!(validate_relative_path("documents/book/original.uploading").is_err());
        assert!(validate_relative_path("documents/book/original.pdf").is_ok());
    }

    #[test]
    fn library_paths_reject_names_that_are_unsafe_on_windows() {
        assert!(validate_relative_path("documents/CON.txt").is_err());
        assert!(validate_relative_path("documents/LPT1.data").is_err());
        assert!(validate_relative_path("documents/trailing./study.json").is_err());
        assert!(validate_relative_path("documents/trailing /study.json").is_err());
        assert!(validate_relative_path("documents/bad?.pdf").is_err());
        assert!(validate_relative_path("documents\\\\escape.pdf").is_err());
    }
}
