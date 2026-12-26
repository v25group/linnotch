//! FFmpeg for converting files. If the PC has none, the island offers to download it once, into
//! %LOCALAPPDATA%\linnotch\ffmpeg (the uninstaller removes it). It's one fixed build, and only that
//! exact file is accepted, whatever the server sends.

use std::path::{Path, PathBuf};
use std::sync::Mutex;

use tauri::{Emitter, WebviewWindow};

use crate::convert::command;
use crate::fetch::{Pinned, download, home};

// Gyan's "full shared" build: the smallest one that has every format in convert.rs, JPEG XL included.
// To update: a new version, with the size and SHA-256 GitHub shows for the file.
const FFMPEG: Pinned = Pinned {
    url: "https://github.com/GyanD/codexffmpeg/releases/download/9.1/ffmpeg-9.1-full_build-shared.zip",
    size: 104_990_867,
    sha256: "d010a19b78d5eae62dca8d4c7f195acd56dae8ed6fb85f72821edd9437da2898",
};

/// One download at a time.
static BUSY: Mutex<()> = Mutex::new(());

/// Our own copy of "ffmpeg" or "ffprobe", if it was downloaded.
pub fn own(program: &str) -> Option<PathBuf> {
    home().map(|h| h.join("ffmpeg").join(format!("{program}.exe"))).filter(|p| p.is_file())
}

/// Whether there's no FFmpeg to convert with: not ours, not winget's, not on PATH.
pub fn missing() -> bool {
    command("ffmpeg").arg("-version").output().is_err_and(|e| e.kind() == std::io::ErrorKind::NotFound)
}

/// Puts the programs from the archive in `dir`, which appears only once they're all there and run.
fn unpack(zip: &Path, work: &Path, dir: &Path) -> Result<(), String> {
    let fresh = work.join("ffmpeg");
    std::fs::create_dir_all(&fresh).map_err(|e| e.to_string())?;
    // Windows' own tar reads zips. By full path, so nothing else called tar is run.
    let tar = Path::new(&std::env::var_os("SystemRoot").unwrap_or_else(|| r"C:\Windows".into())).join(r"System32\tar.exe");
    // "ffmpeg-9.1-full_build-shared/bin/ffmpeg.exe" -> "ffmpeg.exe"
    let out = command(&tar.to_string_lossy())
        .arg("-xf").arg(zip).arg("-C").arg(&fresh)
        .args(["--strip-components", "2", "--exclude", "*/ffplay.exe", "*/bin/*"])
        .output()
        .map_err(|e| format!("Couldn't unpack FFmpeg: {e}"))?;
    if !out.status.success() {
        return Err(format!("Couldn't unpack FFmpeg: {}", String::from_utf8_lossy(&out.stderr).lines().last().unwrap_or("tar failed")));
    }
    for program in ["ffmpeg.exe", "ffprobe.exe"] {
        let runs = command(&fresh.join(program).to_string_lossy()).arg("-version").output().is_ok_and(|o| o.status.success());
        if !runs {
            return Err("FFmpeg was downloaded but doesn't start. An antivirus may have blocked it.".into());
        }
    }
    let _ = std::fs::remove_dir_all(dir);
    std::fs::rename(&fresh, dir).map_err(|e| format!("Couldn't put FFmpeg in place: {e}"))
}

fn install(mut on_progress: impl FnMut(f64)) -> Result<(), String> {
    let _one = BUSY.lock().unwrap_or_else(|e| e.into_inner());
    if !missing() {
        return Ok(());
    }
    let home = home().ok_or("Windows didn't say where to keep FFmpeg")?;
    let work = home.join("ffmpeg-download");
    let _ = std::fs::remove_dir_all(&work); // left by one that was cut off
    std::fs::create_dir_all(&work).map_err(|e| e.to_string())?;
    let done = (|| {
        let zip = work.join("ffmpeg.zip");
        download(&FFMPEG, &zip, "FFmpeg", |got| on_progress((got as f64 / FFMPEG.size as f64).min(1.0)))?;
        unpack(&zip, &work, &home.join("ffmpeg"))
    })();
    let _ = std::fs::remove_dir_all(&work);
    done
}

#[tauri::command]
pub async fn ffmpeg_missing() -> bool {
    tauri::async_runtime::spawn_blocking(missing).await.unwrap_or(false)
}

/// Downloads FFmpeg, reporting like a conversion does ("progress", 0 to 1).
#[tauri::command]
pub async fn ffmpeg_install(window: WebviewWindow) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let mut last = -1.0;
        install(|p| {
            if p - last >= 0.01 {
                last = p;
                let _ = window.emit("progress", p);
            }
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::fetch::check;

    /// The real archive, when LINNOTCH_FFMPEG_ZIP points at a downloaded copy.
    #[test]
    fn unpacks_the_pinned_build() {
        let Some(zip) = std::env::var_os("LINNOTCH_FFMPEG_ZIP") else { return };
        let work = std::env::temp_dir().join(format!("linnotch-ffmpeg-test-{}", std::process::id()));
        let dir = work.join("done");
        check(Path::new(&zip), &FFMPEG).unwrap();
        unpack(Path::new(&zip), &work, &dir).unwrap();
        let found = dir.join("ffmpeg.exe").is_file() && dir.join("ffprobe.exe").is_file() && !dir.join("ffplay.exe").exists();
        let _ = std::fs::remove_dir_all(&work);
        assert!(found);
    }
}
