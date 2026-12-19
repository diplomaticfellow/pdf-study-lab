use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{
    fs,
    path::{Path, PathBuf},
    time::{SystemTime, UNIX_EPOCH},
    io::Write,
};
use tauri::{AppHandle, Manager};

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

fn config_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.join("library-root.json"))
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
    read_root(app)?.ok_or_else(|| "No Study Lab library folder has been selected yet.".to_string())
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

fn write_bytes_safely(path: &Path, bytes: &[u8]) -> Result<(), String> {
    let parent = path.parent().ok_or_else(|| "Invalid storage path.".to_string())?;
    fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    let mut temp = tempfile::NamedTempFile::new_in(parent).map_err(|e| e.to_string())?;
    temp.write_all(bytes).map_err(|e| e.to_string())?;
    temp.flush().map_err(|e| e.to_string())?;
    temp.persist(path).map_err(|e| e.error.to_string())?;
    Ok(())
}
fn write_json_safely<T: Serialize>(path: &Path, value: &T) -> Result<(), String> {
    let parent = path.parent().ok_or_else(|| "Invalid storage path.".to_string())?;
    fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    let mut temp = tempfile::NamedTempFile::new_in(parent).map_err(|e| e.to_string())?;
    serde_json::to_writer_pretty(&mut temp, value).map_err(|e| e.to_string())?;
    temp.persist(path).map_err(|e| e.error.to_string())?;
    Ok(())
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
        if safe_id(&id).is_err() { continue; }
        let metadata = entry.path().join("document.json");
        if !metadata.is_file() { continue; }
        let raw = fs::read_to_string(metadata).map_err(|e| e.to_string())?;
        let document: LibraryDocument = match serde_json::from_str(&raw) { Ok(document) => document, Err(_) => continue };
        if document.id == id && entry.path().join("reading.pdf").is_file() { documents.push(document); }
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

    // Merge indexed entries with per-document metadata so a crash between
    // writing a book folder and updating library-index.json cannot orphan it.
    let discovered = scan_document_metadata(root)?;
    let mut merged = Vec::new();
    for document in indexed.into_iter().chain(discovered.into_iter()) {
        if safe_id(&document.id).is_err() { continue; }
        let folder = root.join("documents").join(&document.id);
        if !folder.join("reading.pdf").is_file() { continue; }
        if !merged.iter().any(|existing: &LibraryDocument| existing.id == document.id) {
            merged.push(document);
        }
    }
    merged.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()).then(a.id.cmp(&b.id)));
    if !path.exists() || indexed_snapshot_differs(&path, &merged) {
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
fn set_library_root(app: AppHandle, path: String) -> Result<String, String> {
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
    if !index_path(&root).exists() {
        write_json_safely(&index_path(&root), &Vec::<LibraryDocument>::new())?;
    }
    Ok(root.to_string_lossy().to_string())
}

#[tauri::command]
async fn list_library_documents(app: AppHandle) -> Result<Vec<LibraryDocument>, String> {
    tauri::async_runtime::spawn_blocking(move || read_index(&library_root(&app)?))
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
async fn save_library_document(
    app: AppHandle,
    name: String,
    original_bytes: Vec<u8>,
    reading_bytes: Vec<u8>,
) -> Result<LibraryDocument, String> {
    if !name.to_lowercase().ends_with(".pdf") {
        return Err("Only PDF documents can be added to the Study Lab library.".to_string());
    }
    if !has_pdf_header(&original_bytes) {
        return Err("The selected source file does not appear to be a valid PDF.".to_string());
    }
    if !has_pdf_header(&reading_bytes) {
        return Err("The generated reading copy is invalid; the original has not been added.".to_string());
    }

    tauri::async_runtime::spawn_blocking(move || {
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
async fn read_library_pdf(app: AppHandle, id: String, kind: String) -> Result<Vec<u8>, String> {
    let id = safe_id(&id)?.to_string();
    let filename = match kind.as_str() {
        "original" => "original.pdf",
        "reading" => "reading.pdf",
        _ => return Err("Invalid PDF version requested.".to_string()),
    };
    tauri::async_runtime::spawn_blocking(move || {
        fs::read(library_root(&app)?.join("documents").join(id).join(filename))
            .map_err(|e| format!("Could not read the stored PDF: {e}"))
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
        let folder = library_root(&app)?.join("documents").join(id);
        if !folder.is_dir() {
            return Err("This document is not present in the selected Study Lab library.".to_string());
        }
        let data = DocumentStudyData { pins, marks, next_pin_number };
        write_json_safely(&folder.join("study.json"), &data)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![
            get_library_root,
            set_library_root,
            list_library_documents,
            save_library_document,
            read_library_pdf,
            load_document_study_data,
            save_document_study_data
        ])
        .run(tauri::generate_context!())
        .expect("error while running Study Lab");
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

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
