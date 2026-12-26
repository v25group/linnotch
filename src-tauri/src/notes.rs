//! Notes: plain-text files in Documents\linnotch\Notes that the island edits and Notepad opens,
//! plus text files you drop on the island (edited in place, for this session only). The UI can
//! only touch those two kinds of file.

use serde::Serialize;
use std::collections::HashSet;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::UNIX_EPOCH;

const MAX: u64 = 1 << 20;
/// Files you can drop on the island to read and edit as a note.
pub const TEXT: &[&str] = &["txt", "md", "markdown", "log", "json", "jsonc", "csv", "tsv", "ini", "cfg", "conf", "yaml", "yml", "toml", "xml", "env", "gitignore", "sql", "srt"];

/// Dropped files this session, which may be read and written like notes.
static OPENED: Mutex<Option<HashSet<PathBuf>>> = Mutex::new(None);

fn dir() -> Result<PathBuf, String> {
    let root = crate::platform::documents_dir().ok_or("can't find the Documents folder")?.join("linnotch");
    let dir = root.join("Notes");
    if !dir.is_dir() {
        std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        // The first version kept one note next to this folder; bring it in.
        let old = root.join("Quick note.txt");
        if old.metadata().is_ok_and(|m| m.len() > 0) {
            let _ = std::fs::rename(&old, dir.join("Quick note.txt"));
        }
    }
    Ok(dir)
}

fn in_notes(path: &Path) -> bool {
    let Ok(dir) = dir() else { return false };
    crate::platform::directly_in(path, &dir) && path.extension().is_some_and(|e| e.eq_ignore_ascii_case("txt"))
}

/// Only our notes and files dropped on the island this session.
fn allowed(path: &str) -> Result<PathBuf, String> {
    let path = PathBuf::from(path);
    if in_notes(&path) || OPENED.lock().unwrap().as_ref().is_some_and(|o| o.contains(&path)) {
        Ok(path)
    } else {
        Err("That file isn't one of your notes.".into())
    }
}

fn modified(path: &Path) -> u64 {
    path.metadata().and_then(|m| m.modified()).ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map_or(0, |d| d.as_millis() as u64)
}

const BOM: &[u8] = b"\xEF\xBB\xBF";

fn decode(bytes: &[u8]) -> Result<String, String> {
    let bytes = bytes.strip_prefix(BOM).unwrap_or(bytes);
    if bytes.contains(&0) {
        return Err("That looks like a binary file, not text.".into());
    }
    // Not decoded loosely: saving would then replace every é or ₹ of an older encoding with �.
    let text = std::str::from_utf8(bytes).map_err(|_| "That file isn't UTF-8 text. Save it as UTF-8 in Notepad to edit it here.")?;
    Ok(text.replace("\r\n", "\n"))
}

#[derive(Serialize)]
pub struct Note {
    path: String,
    name: String,
    text: String,
    /// When the file last changed (Unix ms), to notice edits made in Notepad.
    modified: u64,
    /// A dropped file, not one of the notes.
    external: bool,
}

fn read(path: &Path) -> Result<Note, String> {
    if path.metadata().map_err(|e| e.to_string())?.len() > MAX {
        return Err("That file is too big for a note (1 MB at most).".into());
    }
    Ok(Note {
        path: path.display().to_string(),
        name: path.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default(),
        text: decode(&std::fs::read(path).map_err(|e| e.to_string())?)?,
        modified: modified(path),
        external: !in_notes(path),
    })
}

#[derive(Serialize)]
pub struct NoteInfo {
    path: String,
    name: String,
    /// The first lines that aren't empty, for its card.
    lines: Vec<String>,
    /// Ticked and all items of its checklist.
    done: u32,
    total: u32,
    modified: u64,
}

/// Whether a line is a checklist item, and if so whether it's ticked: "[ ] milk", "- [x] eggs". The
/// same rule as src/features/notes/checklist.ts.
fn item(line: &str) -> Option<bool> {
    let line = line.trim_start();
    let line = line.strip_prefix("- ").or(line.strip_prefix("* ")).unwrap_or(line);
    let (mark, rest) = (line.get(..3)?, line.get(3..)?);
    (rest.is_empty() || rest.starts_with(' ')).then_some(())?;
    match mark {
        "[ ]" => Some(false),
        "[x]" | "[X]" => Some(true),
        _ => None,
    }
}

/// Every word of the search is somewhere in the note, whatever the case.
fn matches(text: &str, query: &str) -> bool {
    let text = text.to_lowercase();
    query.to_lowercase().split_whitespace().all(|w| text.contains(w))
}

/// Your notes, newest first; with a query, only the ones that have it.
#[tauri::command]
pub async fn notes_list(query: Option<String>) -> Result<Vec<NoteInfo>, String> {
    tauri::async_runtime::spawn_blocking(move || list(&dir()?, query.as_deref().unwrap_or(""))).await.map_err(|e| e.to_string())?
}

fn list(dir: &Path, query: &str) -> Result<Vec<NoteInfo>, String> {
    let mut list: Vec<NoteInfo> = std::fs::read_dir(dir)
        .map_err(|e| e.to_string())?
        .flatten()
        .map(|e| e.path())
        .filter(|p| p.extension().is_some_and(|e| e.eq_ignore_ascii_case("txt")))
        .filter_map(|p| {
            let mut head = vec![];
            std::fs::File::open(&p).ok()?.take(MAX).read_to_end(&mut head).ok()?;
            // Only shown, never saved, so here decoding loosely is fine.
            let head = String::from_utf8_lossy(head.strip_prefix(BOM).unwrap_or(&head)).replace(['\0', '\u{FFFD}'], "");
            if !matches(&head, query) {
                return None;
            }
            let lines = head.lines().map(str::trim).filter(|l| !l.is_empty()).take(3).map(|l| l.chars().take(80).collect()).collect();
            let items: Vec<bool> = head.lines().filter_map(item).collect();
            let done = items.iter().filter(|d| **d).count() as u32;
            Some(NoteInfo { path: p.display().to_string(), name: p.file_stem()?.to_string_lossy().into_owned(), lines, done, total: items.len() as u32, modified: modified(&p) })
        })
        .collect();
    list.sort_by(|a, b| b.modified.cmp(&a.modified));
    list.truncate(300);
    Ok(list)
}

#[tauri::command]
pub fn note_read(path: String) -> Result<Note, String> {
    read(&allowed(&path)?)
}

/// Saves keeping the file's own ways: a UTF-8 BOM and Windows line endings stay if it had them
/// (notes always use Windows line endings, so any Notepad shows the lines).
#[tauri::command]
pub fn note_write(path: String, text: String) -> Result<u64, String> {
    let path = allowed(&path)?;
    if text.len() as u64 > MAX {
        return Err("The note is too long (1 MB at most).".into());
    }
    let old = match std::fs::read(&path) {
        Ok(old) => old,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => vec![],
        Err(e) => return Err(e.to_string()),
    };
    let crlf = in_notes(&path) || old.windows(2).any(|w| w == b"\r\n");
    let text = text.replace("\r\n", "\n");
    let mut bytes = if old.starts_with(BOM) { BOM.to_vec() } else { vec![] };
    bytes.extend_from_slice(if crlf { text.replace('\n', "\r\n") } else { text }.as_bytes());
    crate::platform::write_atomic(&path, &bytes).map_err(|e| e.to_string())?;
    Ok(modified(&path))
}

/// Starts an empty note named after now ("Note 24 Oct 12.18"). Empty notes left over from
/// earlier New presses are cleared out first.
#[tauri::command]
pub fn note_new(stamp: String) -> Result<Note, String> {
    let dir = dir()?;
    for entry in std::fs::read_dir(&dir).map_err(|e| e.to_string())?.flatten() {
        let p = entry.path();
        if p.extension().is_some_and(|e| e.eq_ignore_ascii_case("txt")) && p.metadata().is_ok_and(|m| m.len() == 0) {
            let _ = std::fs::remove_file(&p);
        }
    }
    // The stamp comes from the UI (local date format); keep only what's safe in a file name.
    let stamp: String = stamp.chars().filter(|c| c.is_alphanumeric() || " .-,".contains(*c)).take(40).collect();
    for n in 1.. {
        let name = if n == 1 { format!("Note {stamp}.txt") } else { format!("Note {stamp} ({n}).txt") };
        let path = dir.join(name);
        match std::fs::OpenOptions::new().write(true).create_new(true).open(&path) {
            Ok(_) => return read(&path),
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
            // Read-only folder, full disk...: another name won't help, and trying them all never ends.
            Err(e) => return Err(format!("couldn't create a note: {e}")),
        }
    }
    unreachable!()
}

/// Opens a text file dropped on the island, to read and edit it as a note.
#[tauri::command]
pub fn note_import(path: String) -> Result<Note, String> {
    let path = PathBuf::from(path);
    let ext = path.extension().map(|e| e.to_string_lossy().to_lowercase()).unwrap_or_default();
    let name = path.file_name().map(|n| n.to_string_lossy().to_lowercase()).unwrap_or_default();
    if !path.is_file() || !(TEXT.contains(&ext.as_str()) || name == ".env" || name == ".gitignore") {
        return Err("Only text files open as notes.".into());
    }
    let note = read(&path)?;
    if note.external {
        OPENED.lock().unwrap().get_or_insert_default().insert(path);
    }
    Ok(note)
}

/// Deletes one of your notes (never a dropped file).
#[tauri::command]
pub fn note_delete(path: String) -> Result<(), String> {
    let path = PathBuf::from(path);
    if !in_notes(&path) {
        return Err("Only notes made here can be deleted here.".into());
    }
    std::fs::remove_file(path).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn note_open(path: String) -> Result<(), String> {
    let path = allowed(&path)?;
    std::process::Command::new("notepad.exe").arg(path).spawn().map(|_| ()).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn text_is_decoded_and_binary_refused() {
        assert_eq!(decode(b"\xEF\xBB\xBFone\r\ntwo").unwrap(), "one\ntwo");
        assert!(decode(b"PK\x03\x04\x00\x00").is_err());
        assert!(decode(b"caf\xE9").is_err(), "an ANSI file isn't opened, so saving can't garble it");
    }

    #[test]
    fn notes_are_listed_searched_and_counted() {
        let dir = std::env::temp_dir().join(format!("linnotch-notes-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("a.txt"), "\r\nShopping\r\n[ ] Milk\r\n- [x] Eggs\r\n[x](not one)\r\n").unwrap();
        std::fs::write(dir.join("b.txt"), "Wi-Fi at the café").unwrap();
        std::fs::write(dir.join("c.pdf"), "milk").unwrap();
        let found = |q: &str| list(&dir, q).unwrap();
        assert_eq!(found("").len(), 2);
        let milk = found("MILK shop");
        assert_eq!((milk.len(), milk[0].lines[0].as_str(), milk[0].done, milk[0].total), (1, "Shopping", 1, 2));
        assert_eq!((found("CAFÉ").len(), found("milk café").len()), (1, 0));
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn files_outside_the_notes_are_off_limits() {
        assert!(allowed(r"C:\Windows\win.ini").is_err());
        assert!(note_delete(r"C:\Windows\win.ini".into()).is_err());
    }
}
