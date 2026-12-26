use crate::drive::{DriveSyncBackend, RemoteDriveFile};
use crate::drive_sync::DriveSyncProgress;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::{
    collections::HashMap,
    fs::{self, File},
    io::Read,
    path::{Path, PathBuf},
};

const READABLE_ROLE: &str = "readable-copy";

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReadableMirrorScope {
    pub books: bool,
    pub notes: bool,
    pub study_notes: bool,
}

impl Default for ReadableMirrorScope {
    fn default() -> Self {
        Self { books: true, notes: true, study_notes: true }
    }
}

#[derive(Debug, Default, Clone)]
pub struct ReadableMirrorSummary {
    pub uploaded_files: usize,
    pub deleted_files: usize,
    pub paused: bool,
}

/// Ensures the user-browsable Drive structure exists independently of the
/// revision-history and local-library scan. This lets users find the intended
/// library layout even when a later sync stage has to stop safely.
pub fn ensure_readable_folders<S: DriveSyncBackend>(
    session: &S,
    library_folder_id: &str,
) -> Result<(String, String, String), String> {
    let books = session.ensure_child_folder(library_folder_id, "Books", "readable-books-folder")?;
    let notes = session.ensure_child_folder(library_folder_id, "Notes", "readable-notes-folder")?;
    let study_notes = session.ensure_child_folder(library_folder_id, "Study Notes", "readable-study-notes-folder")?;
    Ok((books, notes, study_notes))
}

#[derive(Debug)]
enum MirrorContent {
    Path(PathBuf),
    Bytes(Vec<u8>),
}

#[derive(Debug)]
struct MirrorItem {
    key: String,
    name: String,
    mime_type: String,
    hash: String,
    content: MirrorContent,
}

#[derive(Debug, Deserialize)]
struct MirrorDocument {
    id: String,
    name: String,
}

fn digest(bytes: &[u8]) -> String {
    Sha256::digest(bytes).iter().map(|byte| format!("{byte:02x}")).collect()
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

fn hash_file(path: &Path) -> Result<String, String> {
    let mut file = File::open(path).map_err(|error| format!("Could not read {} for the Drive copy: {error}", path.display()))?;
    let mut hasher = Sha256::new();
    let mut buffer = [0_u8; 128 * 1024];
    loop {
        let count = file.read(&mut buffer).map_err(|error| error.to_string())?;
        if count == 0 { break; }
        hasher.update(&buffer[..count]);
    }
    Ok(hasher.finalize().iter().map(|byte| format!("{byte:02x}")).collect())
}

fn safe_filename(value: &str, fallback: &str) -> String {
    let mut name: String = value.chars()
        .map(|character| {
            if character.is_control() || matches!(character, '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*') {
                '-'
            } else {
                character
            }
        })
        .collect();
    name = name.trim().trim_matches('.').to_string();
    if name.is_empty() { name = fallback.to_string(); }
    let mut chars: String = name.chars().take(150).collect();
    if chars.trim().is_empty() { chars = fallback.to_string(); }
    chars
}

fn decode_entities(value: &str) -> String {
    value.replace("&nbsp;", " ")
        .replace("&#160;", " ")
        .replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .replace("&apos;", "'")
}

fn append_line_break(output: &mut String) {
    while output.ends_with(' ') { output.pop(); }
    if !output.ends_with('\n') { output.push('\n'); }
}

fn html_to_markdown(html: &str) -> String {
    let mut output = String::new();
    let mut chars = html.chars().peekable();
    while let Some(character) = chars.next() {
        if character != '<' {
            output.push(character);
            continue;
        }
        let mut tag = String::new();
        let mut closed = false;
        while let Some(next) = chars.next() {
            if next == '>' { closed = true; break; }
            tag.push(next);
        }
        if !closed {
            output.push('<');
            output.push_str(&tag);
            break;
        }
        let trimmed = tag.trim().to_ascii_lowercase();
        let closing = trimmed.starts_with('/');
        let name = trimmed.trim_start_matches('/').split(|character: char| character.is_ascii_whitespace() || character == '/')
            .next().unwrap_or("");
        match (name, closing) {
            ("br", _) | ("p", true) | ("div", true) | ("section", true) | ("li", true)
            | ("ul", true) | ("ol", true) | ("blockquote", true) | ("h1", true) | ("h2", true)
            | ("h3", true) | ("h4", true) | ("h5", true) | ("h6", true) => append_line_break(&mut output),
            ("p", false) | ("div", false) | ("section", false) | ("ul", false) | ("ol", false)
            | ("blockquote", false) => append_line_break(&mut output),
            ("li", false) => { append_line_break(&mut output); output.push_str("- "); }
            ("h1", false) => { append_line_break(&mut output); output.push_str("# "); }
            ("h2", false) => { append_line_break(&mut output); output.push_str("## "); }
            ("h3", false) | ("h4", false) | ("h5", false) | ("h6", false) => { append_line_break(&mut output); output.push_str("### "); }
            ("strong", _) | ("b", _) => output.push_str("**"),
            ("em", _) | ("i", _) => output.push('*'),
            ("code", _) => output.push(char::from(96)),
            _ => {}
        }
    }
    let decoded = decode_entities(&output);
    let mut normalized = String::new();
    let mut blank_lines = 0usize;
    for line in decoded.lines() {
        let line = line.trim_end();
        if line.trim().is_empty() {
            blank_lines += 1;
            if blank_lines <= 1 { normalized.push('\n'); }
        } else {
            blank_lines = 0;
            normalized.push_str(line);
            normalized.push('\n');
        }
    }
    normalized.trim().to_string()
}

fn safe_document_id(value: &str) -> bool {
    !value.is_empty() && value.len() <= 80
        && value.chars().all(|character| character.is_ascii_alphanumeric() || character == '-')
}

fn build_study_markdown(book_name: &str, data: &Value) -> String {
    let mut output = format!("# Study notes — {}\n\n", book_name.trim_end_matches(".pdf"));
    let pins = data.get("pins").and_then(Value::as_array).cloned().unwrap_or_default();
    let marks = data.get("marks").and_then(Value::as_array).cloned().unwrap_or_default();
    let has_pins = !pins.is_empty();
    let has_marks = !marks.is_empty();

    if has_pins {
        output.push_str("## Numbered notes\n\n");
        for pin in pins {
            if pin.get("type").and_then(Value::as_str) != Some("pin") { continue; }
            let number = pin.get("number").and_then(Value::as_u64).unwrap_or(0);
            let page = pin.get("page").and_then(Value::as_u64).unwrap_or(1);
            let title = pin.get("noteTitle").and_then(Value::as_str).unwrap_or("Untitled note");
            output.push_str(&format!("### Pin {number} — {title} (page {page})\n\n"));
            let body = pin.get("noteContent").and_then(Value::as_str).map(html_to_markdown).unwrap_or_default();
            if !body.is_empty() { output.push_str(&body); output.push_str("\n\n"); }
        }
    }

    if has_marks {
        output.push_str("## PDF annotations\n\n");
        for mark in marks {
            let page = mark.get("page").and_then(Value::as_u64).unwrap_or(1);
            let kind = mark.get("type").and_then(Value::as_str).unwrap_or("annotation");
            let symbol = mark.get("symbol").and_then(Value::as_str).unwrap_or("");
            let stars = mark.get("stars").and_then(Value::as_u64).unwrap_or(0);
            let label = match symbol {
                "tick" => "Must revise",
                "square" => "Important",
                "arrow" => "Read passage",
                "optional-arrow" => "Optional passage",
                "memorise" => "Memorise",
                "star" => "Starred",
                _ => kind,
            };
            let detail = mark.get("textHtml").and_then(Value::as_str)
                .or_else(|| mark.get("text").and_then(Value::as_str))
                .or_else(|| mark.get("alt").and_then(Value::as_str))
                .map(html_to_markdown).unwrap_or_default();
            if stars > 0 { output.push_str(&format!("- Page {page}: {label} ({stars} stars)")); }
            else { output.push_str(&format!("- Page {page}: {label}")); }
            if !detail.is_empty() { output.push_str(" — "); output.push_str(&detail.replace('\n', " ")); }
            output.push('\n');
        }
        output.push('\n');
    }

    if !has_pins && !has_marks {
        output.push_str("No numbered notes or PDF annotations have been saved for this book yet.\n\n");
    }
    output.push_str("---\nReadable export generated by Shihab. Detailed annotation geometry, embedded images and editable study data remain in Shihab's revision-protected library backup.\n");
    output
}

fn build_note_markdown(note: &Value) -> Option<(String, String, String)> {
    let id = note.get("id")?.as_str()?.trim();
    if id.is_empty() { return None; }
    let title = note.get("title").and_then(Value::as_str).unwrap_or("Untitled note").trim();
    let title = if title.is_empty() { "Untitled note" } else { title };
    let body = note.get("content").and_then(Value::as_str).map(html_to_markdown).unwrap_or_default();
    let markdown = format!("# {title}\n\n{body}\n");
    let filename = safe_filename(&format!("{title}.md"), "Untitled note.md");
    Some((format!("note:{id}"), filename, markdown))
}

fn app_properties(key: &str, hash: &str) -> Value {
    serde_json::json!({
        "shihabApp": "shihab",
        "shihabRole": READABLE_ROLE,
        "shihabSchema": "1",
        "shihabKey": key,
        "shihabHash": hash
    })
}

fn index_remote_files(files: Vec<RemoteDriveFile>, folder_name: &str) -> Result<HashMap<String, RemoteDriveFile>, String> {
    let mut indexed = HashMap::new();
    for file in files {
        let Some(key) = file.app_properties.get("shihabKey").and_then(Value::as_str) else { continue; };
        if indexed.insert(key.to_string(), file).is_some() {
            return Err(format!("Google Drive contains duplicate Shihab readable copies in {folder_name}. No copies were deleted; resolve the duplicate in Drive first."));
        }
    }
    Ok(indexed)
}

struct MirrorGroup {
    folder_name: &'static str,
    folder_id: String,
    items: Vec<MirrorItem>,
    existing: HashMap<String, RemoteDriveFile>,
}

fn collect_books(root: &Path) -> Result<(Vec<MirrorItem>, Vec<MirrorItem>), String> {
    let mut books = Vec::new();
    let mut study_notes = Vec::new();
    let documents_root = root.join("documents");
    let documents_metadata = match fs::symlink_metadata(&documents_root) {
        Ok(metadata) => metadata,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            return Ok((books, study_notes));
        }
        Err(error) => return Err(format!("Could not inspect the Shihab documents folder: {error}")),
    };
    if is_link_or_reparse_point(&documents_metadata) || !documents_metadata.is_dir() {
        return Ok((books, study_notes));
    }
    for entry in fs::read_dir(&documents_root).map_err(|error| error.to_string())? {
        let entry = entry.map_err(|error| error.to_string())?;
        let metadata = fs::symlink_metadata(entry.path())
            .map_err(|error| format!("Could not inspect a Shihab document folder: {error}"))?;
        if is_link_or_reparse_point(&metadata) || !metadata.is_dir() { continue; }
        let id = entry.file_name().to_string_lossy().to_string();
        if !safe_document_id(&id)
            || id.starts_with(".shihab-deleted-")
            || crate::drive_sync::is_document_deletion_pending(root, &id)
        {
            continue;
        }
        let folder = entry.path();
        let metadata_path = folder.join("document.json");
        let original = folder.join("original.pdf");
        let reading = folder.join("reading.pdf");
        if !is_regular_file_without_following_symlinks(&metadata_path) {
            continue;
        }
        // Keep the readable mirror consistent with the canonical sync scanner:
        // a compatible reading copy is still a recoverable book when the
        // original PDF is not present in this library cache.
        let book_path = if is_regular_file_without_following_symlinks(&original) {
            original
        } else if is_regular_file_without_following_symlinks(&reading) {
            reading
        } else {
            continue;
        };
        let metadata: MirrorDocument = serde_json::from_slice(&fs::read(&metadata_path).map_err(|error| error.to_string())?)
            .map_err(|error| format!("Could not read document metadata for {id}: {error}"))?;
        if metadata.id != id { continue; }
        let name = safe_filename(&metadata.name, "Untitled.pdf");
        let hash = hash_file(&book_path)?;
        books.push(MirrorItem {
            key: format!("book:{id}"), name: name.clone(), mime_type: "application/pdf".into(),
            hash, content: MirrorContent::Path(book_path),
        });

        let study_path = folder.join("study.json");
        let study_data = if is_regular_file_without_following_symlinks(&study_path) {
            serde_json::from_slice::<Value>(&fs::read(&study_path).map_err(|error| error.to_string())?)
                .map_err(|error| format!("Could not read study notes for {}: {error}", metadata.name))?
        } else {
            serde_json::json!({"pins": [], "marks": []})
        };
        let markdown = build_study_markdown(&metadata.name, &study_data);
        let study_name = safe_filename(
            &format!("{} - Study Notes.md", metadata.name.trim_end_matches(".pdf")),
            "Study Notes.md",
        );
        let hash = digest(markdown.as_bytes());
        study_notes.push(MirrorItem {
            key: format!("study:{id}"), name: study_name, mime_type: "text/markdown".into(),
            hash, content: MirrorContent::Bytes(markdown.into_bytes()),
        });
    }
    Ok((books, study_notes))
}

fn collect_notes(root: &Path) -> Result<Vec<MirrorItem>, String> {
    let path = root.join("knowledge-notes.json");
    if !is_regular_file_without_following_symlinks(&path) { return Ok(Vec::new()); }
    let notes: Vec<Value> = serde_json::from_slice(&fs::read(path).map_err(|error| error.to_string())?)
        .map_err(|error| format!("Could not read standalone notes for the Drive export: {error}"))?;
    Ok(notes.iter().filter_map(build_note_markdown).map(|(key, name, markdown)| {
        let hash = digest(markdown.as_bytes());
        MirrorItem { key, name, mime_type: "text/markdown".into(), hash, content: MirrorContent::Bytes(markdown.into_bytes()) }
    }).collect())
}

fn sync_item<S: DriveSyncBackend, F>(
    session: &S,
    folder_id: &str,
    folder_name: &str,
    item: &MirrorItem,
    existing: Option<&RemoteDriveFile>,
    completed: usize,
    total: usize,
    uploaded: usize,
    report: &mut F,
) -> Result<bool, String>
where
    F: FnMut(DriveSyncProgress),
{
    if existing.is_some_and(|remote| {
        remote.name == item.name &&
        remote.app_properties.get("shihabHash").and_then(Value::as_str) == Some(item.hash.as_str())
    }) {
        report(DriveSyncProgress {
            phase: "publishing_readable_copies".into(),
            current_file: Some(format!("{folder_name}/{}", item.name)),
            completed_files: completed + 1, total_files: total,
            uploaded_files: uploaded, downloaded_files: 0, deleted_files: 0,
            current_file_bytes: 0, current_file_total_bytes: 0,
        });
        return Ok(false);
    }

    let remote_id = existing.map(|remote| remote.id.as_str());
    let properties = app_properties(&item.key, &item.hash);
    let progress_name = format!("{folder_name}/{}", item.name);
    let uploaded_id = match &item.content {
        MirrorContent::Path(path) => {
            let file = File::open(path).map_err(|error| format!("Could not open {} for the Drive export: {error}", path.display()))?;
            let length = file.metadata().map_err(|error| error.to_string())?.len();
            session.upload_reader_to_file(
                folder_id, remote_id, &item.name, &item.mime_type, properties,
                length, file,
                |bytes, total_bytes| report(DriveSyncProgress {
                    phase: "publishing_readable_copies".into(),
                    current_file: Some(progress_name.clone()),
                    completed_files: completed, total_files: total,
                    uploaded_files: uploaded, downloaded_files: 0, deleted_files: 0,
                    current_file_bytes: bytes, current_file_total_bytes: total_bytes,
                }),
            )?
        }
        MirrorContent::Bytes(bytes) => {
            session.upload_bytes_to_file(
                folder_id, remote_id, &item.name, &item.mime_type, properties, bytes.clone()
            )?
        }
    };
    let _ = uploaded_id;
    report(DriveSyncProgress {
        phase: "publishing_readable_copies".into(),
        current_file: Some(format!("{folder_name}/{}", item.name)),
        completed_files: completed + 1, total_files: total,
        uploaded_files: uploaded + 1, downloaded_files: 0, deleted_files: 0,
        current_file_bytes: 0, current_file_total_bytes: 0,
    });
    Ok(true)
}

/// Maintains user-browsable copies of source PDFs and Markdown study notes.
/// Shihab's immutable revision history remains the authoritative sync format.
pub fn sync_readable_library<S: DriveSyncBackend, F, P>(
    session: &S,
    root: &Path,
    library_folder_id: &str,
    scope: ReadableMirrorScope,
    prune_stale: bool,
    mut report: F,
    should_pause: P,
) -> Result<ReadableMirrorSummary, String>
where
    F: FnMut(DriveSyncProgress),
    P: Fn() -> bool,
{
    let (books_folder, notes_folder, study_folder) =
        ensure_readable_folders(session, library_folder_id)?;

    let (books, study_notes) = collect_books(root)?;
    let notes = collect_notes(root)?;
    let mut groups = vec![
        MirrorGroup {
            folder_name: "Books", folder_id: books_folder,
            items: if scope.books { books } else { Vec::new() }, existing: HashMap::new(),
        },
        MirrorGroup {
            folder_name: "Notes", folder_id: notes_folder,
            items: if scope.notes { notes } else { Vec::new() }, existing: HashMap::new(),
        },
        MirrorGroup {
            folder_name: "Study Notes", folder_id: study_folder,
            items: if scope.study_notes { study_notes } else { Vec::new() }, existing: HashMap::new(),
        },
    ];

    let mut total = 0usize;
    let mut stale_files = Vec::new();
    for group in &mut groups {
        group.existing = index_remote_files(session.list_role_files(&group.folder_id, READABLE_ROLE)?, group.folder_name)?;
        total += group.items.len() + group.existing.len();
    }
    let total_files = total;

    let mut summary = ReadableMirrorSummary::default();
    let mut completed = 0usize;
    for group in &mut groups {
        for item in &group.items {
            if should_pause() {
                summary.paused = true;
                return Ok(summary);
            }
            let remote = group.existing.remove(&item.key);
            if sync_item(
                session, &group.folder_id, group.folder_name, item, remote.as_ref(),
                completed, total, summary.uploaded_files, &mut report,
            )? {
                summary.uploaded_files += 1;
            }
            completed += 1;
        }
        for (_, remote) in group.existing.drain() {
            if prune_stale {
                stale_files.push((group.folder_name, remote));
            }
        }
    }

    for (folder_name, remote) in stale_files {
        if should_pause() {
            summary.paused = true;
            return Ok(summary);
        }
        session.trash_file(&remote.id)?;
        summary.deleted_files += 1;
        completed += 1;
        report(DriveSyncProgress {
            phase: "removing_readable_copies".into(),
            current_file: Some(format!("{folder_name}/{}", remote.name)),
            completed_files: completed, total_files,
            uploaded_files: summary.uploaded_files, downloaded_files: 0,
            deleted_files: summary.deleted_files, current_file_bytes: 0, current_file_total_bytes: 0,
        });
    }
    Ok(summary)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn readable_books_fall_back_to_reading_pdf_when_original_is_missing() {
        let directory = tempfile::tempdir().unwrap();
        let root = directory.path();
        let book = root.join("documents/legacy-book");
        fs::create_dir_all(&book).unwrap();
        fs::write(book.join("document.json"), serde_json::to_vec(&serde_json::json!({
            "id": "legacy-book",
            "name": "Legacy Book.pdf"
        })).unwrap()).unwrap();
        fs::write(book.join("reading.pdf"), b"%PDF-1.7 compatible reading copy").unwrap();

        let (books, study_notes) = collect_books(root).unwrap();
        assert_eq!(books.len(), 1);
        assert_eq!(books[0].name, "Legacy Book.pdf");
        match &books[0].content {
            MirrorContent::Path(path) => assert_eq!(path, &book.join("reading.pdf")),
            MirrorContent::Bytes(_) => panic!("Books should be uploaded from the safe PDF path."),
        }
        assert_eq!(study_notes.len(), 1);
    }

    #[cfg(unix)]
    #[test]
    fn readable_drive_copies_never_follow_symlinks_outside_the_library() {
        use std::os::unix::fs::symlink;

        let directory = tempfile::tempdir().unwrap();
        let root = directory.path();
        let outside = tempfile::tempdir().unwrap();

        let private_pdf = outside.path().join("private.pdf");
        fs::write(&private_pdf, b"%PDF-1.7 private").unwrap();
        let private_notes = outside.path().join("knowledge-notes.json");
        fs::write(&private_notes, br#"[{"id":"private","title":"Private","content":"secret"}]"#).unwrap();
        let private_study = outside.path().join("study.json");
        fs::write(&private_study, br#"{"pins":[{"type":"pin","number":1,"noteContent":"secret"}]}"#).unwrap();

        let linked_book = root.join("documents/private-book");
        fs::create_dir_all(&linked_book).unwrap();
        fs::write(linked_book.join("document.json"), serde_json::to_vec(&serde_json::json!({
            "id": "private-book", "name": "Private.pdf"
        })).unwrap()).unwrap();
        symlink(&private_pdf, linked_book.join("original.pdf")).unwrap();

        let ordinary_book = root.join("documents/ordinary-book");
        fs::create_dir_all(&ordinary_book).unwrap();
        fs::write(ordinary_book.join("document.json"), serde_json::to_vec(&serde_json::json!({
            "id": "ordinary-book", "name": "Ordinary.pdf"
        })).unwrap()).unwrap();
        fs::write(ordinary_book.join("original.pdf"), b"%PDF-1.7 ordinary").unwrap();
        symlink(&private_study, ordinary_book.join("study.json")).unwrap();

        symlink(&private_notes, root.join("knowledge-notes.json")).unwrap();

        let (books, study_notes) = collect_books(root).unwrap();
        assert_eq!(books.len(), 1);
        assert_eq!(books[0].key, "book:ordinary-book");
        assert_eq!(study_notes.len(), 1);
        match &study_notes[0].content {
            MirrorContent::Bytes(bytes) => {
                let rendered = String::from_utf8_lossy(bytes);
                assert!(!rendered.contains("secret"));
                assert!(rendered.contains("No numbered notes"));
            }
            MirrorContent::Path(_) => panic!("Study notes should be generated as Markdown bytes."),
        }
        assert!(collect_notes(root).unwrap().is_empty());

        let linked_root = tempfile::tempdir().unwrap();
        let linked_documents = linked_root.path().join("outside-documents");
        let linked_book = linked_documents.join("external-book");
        fs::create_dir_all(&linked_book).unwrap();
        fs::write(linked_book.join("document.json"), serde_json::to_vec(&serde_json::json!({
            "id": "external-book", "name": "External.pdf"
        })).unwrap()).unwrap();
        fs::write(linked_book.join("original.pdf"), b"%PDF-1.7 external").unwrap();
        symlink(&linked_documents, linked_root.path().join("documents")).unwrap();
        let (linked_books, linked_study_notes) = collect_books(linked_root.path()).unwrap();
        assert!(linked_books.is_empty());
        assert!(linked_study_notes.is_empty());
    }

    #[test]
    fn html_notes_are_exported_as_readable_markdown() {
        let converted = html_to_markdown("<h2>Definition</h2><p><strong>Tawheed</strong> is worship.</p><ul><li>First</li><li>Second</li></ul>");
        assert!(converted.contains("## Definition"));
        assert!(converted.contains("**Tawheed**"));
        assert!(converted.contains("- First"));
        assert!(converted.contains("- Second"));
    }

    #[test]
    fn drive_names_are_sanitized_without_losing_unicode() {
        assert_eq!(safe_filename("كتاب/التوحيد.pdf", "book.pdf"), "كتاب-التوحيد.pdf");
        assert_eq!(safe_filename("..", "book.pdf"), "book.pdf");
    }

    #[test]
    fn study_export_includes_numbered_pin_content_and_page_numbers() {
        let data = serde_json::json!({
            "pins": [{"type":"pin","number":2,"page":8,"noteTitle":"A point","noteContent":"<p>Explanation</p>"}],
            "marks": [{"type":"symbol","page":4,"symbol":"tick"}]
        });
        let markdown = build_study_markdown("Tawheed.pdf", &data);
        assert!(markdown.contains("Pin 2 — A point (page 8)"));
        assert!(markdown.contains("Explanation"));
        assert!(markdown.contains("Page 4: Must revise"));
    }
}
