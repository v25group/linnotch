//! The screenshot shelf: watches Pictures\Screenshots (where Win+PrtScn and the Snipping Tool
//! save) and sends each new one as a "screenshot" event and the recent ones as "screenshots". Also
//! reads the text in one (Windows' own OCR, on this PC), saves edited copies and deletes.

use base64::Engine;
use serde::Serialize;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, UNIX_EPOCH};
use tauri::ipc::{InvokeBody, Request};
use tauri::{AppHandle, Emitter, Manager, WebviewWindow};
use windows::Graphics::Imaging::{BitmapAlphaMode, BitmapDecoder, BitmapInterpolationMode, BitmapPixelFormat, BitmapTransform, ColorManagementMode, ExifOrientationMode};
use windows::Media::Ocr::OcrEngine;
use windows::Storage::Streams::{DataWriter, InMemoryRandomAccessStream};

const SHELF: usize = 24;
/// Copies the editor saved: they join the list without popping up as new screenshots.
static EDITED: Mutex<Vec<String>> = Mutex::new(Vec::new());

#[derive(Clone, Serialize, PartialEq)]
pub struct Shot {
    path: String,
    /// Unix ms the file was written.
    at: i64,
}

fn folder(app: &AppHandle) -> Option<PathBuf> {
    app.path().picture_dir().ok().map(|p| p.join("Screenshots"))
}

fn list(dir: &Path) -> Vec<Shot> {
    let mut shots: Vec<Shot> = std::fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .filter(|e| e.path().extension().and_then(|x| x.to_str()).is_some_and(|x| ["png", "jpg", "jpeg"].contains(&x.to_ascii_lowercase().as_str())))
        .filter_map(|e| {
            let at = e.metadata().ok()?.modified().ok()?.duration_since(UNIX_EPOCH).ok()?.as_millis() as i64;
            Some(Shot { path: e.path().to_string_lossy().into_owned(), at })
        })
        .collect();
    shots.sort_by(|a, b| b.at.cmp(&a.at));
    shots.truncate(SHELF);
    shots
}

pub fn spawn(app: AppHandle, window: WebviewWindow) {
    let Some(dir) = folder(&app) else { return };
    let _ = std::fs::create_dir_all(&dir);
    let _ = app.asset_protocol_scope().allow_directory(&dir, false);
    std::thread::spawn(move || {
        let mut known = list(&dir);
        let mut newest = known.first().map_or(0, |s| s.at);
        // shortcut: polls the folder every second, use ReadDirectoryChangesW if that ever shows up in CPU use
        loop {
            std::thread::sleep(Duration::from_secs(1));
            let mut now = list(&dir);
            if now == known {
                continue;
            }
            if now.first().is_some_and(|s| s.at > newest) {
                // The Snipping Tool writes the file in steps; give it a moment to finish.
                std::thread::sleep(Duration::from_millis(400));
                now = list(&dir);
            }
            let _ = window.emit("screenshots", &now);
            if let Some(latest) = now.first().filter(|s| s.at > newest) {
                newest = latest.at;
                if !EDITED.lock().unwrap().contains(&latest.path) {
                    let _ = window.emit("screenshot", latest);
                }
            }
            known = now;
        }
    });
}

/// Only files in the Screenshots folder can be touched through these commands.
fn checked(app: &AppHandle, path: &str) -> Result<PathBuf, String> {
    let dir = folder(app).ok_or("no Pictures folder")?;
    let path = PathBuf::from(path);
    if !crate::platform::directly_in(&path, &dir) || !path.is_file() {
        return Err("not a screenshot".into());
    }
    Ok(path)
}

#[tauri::command]
pub fn screenshots(app: AppHandle) -> Vec<Shot> {
    folder(&app).map(|d| list(&d)).unwrap_or_default()
}

#[tauri::command]
pub async fn screenshot_copy(app: AppHandle, path: String) -> Result<(), String> {
    let path = checked(&app, &path)?;
    tauri::async_runtime::spawn_blocking(move || {
        // Only PNGs are decoded here; a JPEG is copied as a file, which apps paste as the picture.
        if !path.extension().is_some_and(|e| e.eq_ignore_ascii_case("png")) {
            return arboard::Clipboard::new().and_then(|mut cb| cb.set().file_list(&[&path])).map_err(|e| e.to_string());
        }
        let bytes = std::fs::read(&path).map_err(|e| e.to_string())?;
        let (w, h, rgba) = crate::clipboard::decode_png(&bytes)?;
        crate::clipboard::set_image(w, h, rgba)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Opens the screenshot in the default image viewer.
#[tauri::command]
pub fn screenshot_open(app: AppHandle, path: String) -> Result<(), String> {
    let path = checked(&app, &path)?;
    crate::platform::explorer(path)
}

/// Reads the text in a picture, line by line, with the languages Windows has.
pub fn text_in(bytes: &[u8]) -> Result<String, String> {
    let failed = |e: windows::core::Error| format!("Couldn't read the text: {}", e.message());
    // No engine: none of the user's languages comes with text recognition.
    let engine = OcrEngine::TryCreateFromUserProfileLanguages().map_err(|_| "Windows can't read text in your language yet. Add English in Windows Settings → Language.")?;
    let read = || -> windows::core::Result<String> {
        let stream = InMemoryRandomAccessStream::new()?;
        let writer = DataWriter::CreateDataWriter(&stream.GetOutputStreamAt(0)?)?;
        writer.WriteBytes(bytes)?;
        writer.StoreAsync()?.join()?;
        let decoder = BitmapDecoder::CreateAsync(&stream)?.join()?;
        let (w, h) = (decoder.PixelWidth()?, decoder.PixelHeight()?);
        let (sw, sh) = ocr_size(w, h, OcrEngine::MaxImageDimension()?);
        let scale = BitmapTransform::new()?;
        scale.SetScaledWidth(sw)?;
        scale.SetScaledHeight(sh)?;
        scale.SetInterpolationMode(BitmapInterpolationMode::Fant)?;
        let bitmap = decoder
            .GetSoftwareBitmapTransformedAsync(BitmapPixelFormat::Bgra8, BitmapAlphaMode::Premultiplied, &scale, ExifOrientationMode::RespectExifOrientation, ColorManagementMode::DoNotColorManage)?
            .join()?;
        let lines = engine.RecognizeAsync(&bitmap)?.join()?.Lines()?;
        let lines: Vec<String> = lines.into_iter().filter_map(|l| l.Text().ok()).map(|t| t.to_string_lossy()).collect();
        Ok(lines.join("\n"))
    };
    read().map_err(failed)
}

/// The text on a screen is small for the recogniser: smaller pictures are read at twice their size,
/// ones past its limit are made to fit.
fn ocr_size(w: u32, h: u32, max: u32) -> (u32, u32) {
    let longest = w.max(h).max(1);
    let scale = if longest > max { max as f64 / longest as f64 } else if longest <= 2000 && longest * 2 <= max { 2.0 } else { 1.0 };
    (((w as f64 * scale) as u32).max(1), ((h as f64 * scale) as u32).max(1))
}

#[tauri::command]
pub async fn screenshot_text(app: AppHandle, path: String) -> Result<String, String> {
    let path = checked(&app, &path)?;
    tauri::async_runtime::spawn_blocking(move || text_in(&std::fs::read(&path).map_err(|e| e.to_string())?)).await.map_err(|e| e.to_string())?
}

/// The PNG the editor sends as the request's body, checked by decoding it.
fn png_of(request: &Request<'_>) -> Result<Vec<u8>, String> {
    match request.body() {
        InvokeBody::Raw(bytes) => Ok(bytes.clone()),
        InvokeBody::Json(_) => Err("no picture".into()),
    }
}

/// The screenshot an edited copy was made from: Base64 of its path, as headers are plain ASCII.
fn made_from(app: &AppHandle, request: &Request<'_>) -> Result<PathBuf, String> {
    let header = request.headers().get("x-from").ok_or("no file name")?;
    let bytes = base64::engine::general_purpose::STANDARD.decode(header.as_bytes()).map_err(|e| e.to_string())?;
    checked(app, &String::from_utf8(bytes).map_err(|e| e.to_string())?)
}

/// Saves next to the original as "name (edited).png", "name (edited 2).png"..., never over a file.
fn save_copy(from: &Path, png: &[u8]) -> Result<PathBuf, String> {
    let stem = from.file_stem().and_then(|s| s.to_str()).ok_or("that name can't be used")?;
    let stem = stem.rfind(" (edited").filter(|_| stem.ends_with(')')).map_or(stem, |i| &stem[..i]);
    for n in 1..1000 {
        let name = if n == 1 { format!("{stem} (edited).png") } else { format!("{stem} (edited {n}).png") };
        let path = from.with_file_name(name);
        match std::fs::OpenOptions::new().write(true).create_new(true).open(&path) {
            Ok(mut file) => {
                EDITED.lock().unwrap().push(path.to_string_lossy().into_owned());
                return file.write_all(png).map(|_| path.clone()).map_err(|e| {
                    let _ = std::fs::remove_file(&path);
                    format!("Couldn't save it: {e}")
                });
            }
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(e) => return Err(format!("Couldn't save it: {e}")),
        }
    }
    Err("There are too many edited copies already.".into())
}

#[tauri::command]
pub async fn screenshot_save(app: AppHandle, request: Request<'_>) -> Result<Shot, String> {
    let (from, png) = (made_from(&app, &request)?, png_of(&request)?);
    tauri::async_runtime::spawn_blocking(move || {
        crate::clipboard::decode_png(&png)?;
        let path = save_copy(&from, &png)?;
        let at = path.metadata().and_then(|m| m.modified()).ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map_or(0, |d| d.as_millis() as i64);
        Ok(Shot { path: path.to_string_lossy().into_owned(), at })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn screenshot_copy_png(request: Request<'_>) -> Result<(), String> {
    let png = png_of(&request)?;
    tauri::async_runtime::spawn_blocking(move || {
        let (w, h, rgba) = crate::clipboard::decode_png(&png)?;
        crate::clipboard::set_image(w, h, rgba)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Moves a screenshot to the Recycle Bin.
#[tauri::command]
pub async fn screenshot_delete(app: AppHandle, path: String) -> Result<(), String> {
    let path = checked(&app, &path)?;
    tauri::async_runtime::spawn_blocking(move || crate::platform::recycle(&path)).await.map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn edited_copies_never_replace_a_file() {
        let dir = std::env::temp_dir().join(format!("linnotch-edited-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let from = dir.join("Screenshot (3).png");
        std::fs::write(&from, b"original").unwrap();
        let name = |p: PathBuf| p.file_name().unwrap().to_string_lossy().into_owned();
        let first = save_copy(&from, b"1").unwrap();
        assert_eq!(name(first.clone()), "Screenshot (3) (edited).png");
        assert_eq!(name(save_copy(&first, b"2").unwrap()), "Screenshot (3) (edited 2).png", "editing a copy again doesn't pile up names");
        assert_eq!((std::fs::read(&from).unwrap(), std::fs::read(&first).unwrap()), (b"original".to_vec(), b"1".to_vec()));
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn pictures_are_sized_for_reading() {
        assert_eq!(ocr_size(800, 300, 10_000), (1600, 600));
        assert_eq!(ocr_size(2560, 1440, 10_000), (2560, 1440));
        assert_eq!(ocr_size(20_000, 100, 10_000), (10_000, 50));
    }

    #[test]
    fn lists_newest_images_first() {
        let dir = std::env::temp_dir().join(format!("linnotch-shots-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        for (i, name) in ["old.png", "notes.txt", "new.PNG"].iter().enumerate() {
            std::fs::write(dir.join(name), b"x").unwrap();
            if i < 2 {
                std::thread::sleep(Duration::from_millis(30));
            }
        }
        let names: Vec<_> = list(&dir).iter().map(|s| Path::new(&s.path).file_name().unwrap().to_string_lossy().into_owned()).collect();
        assert_eq!(names, ["new.PNG", "old.png"]);
        std::fs::remove_dir_all(dir).unwrap();
    }
}
