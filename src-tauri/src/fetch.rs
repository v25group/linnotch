//! Big files linnotch downloads once, when you ask for something that needs them (ffmpeg.rs).
//! Each is one fixed file: only the exact bytes named here are accepted, whatever the server sends.

use std::io::{Read, Write};
use std::path::{Path, PathBuf};

use sha2::{Digest, Sha256};

pub struct Pinned {
    pub url: &'static str,
    pub size: u64,
    pub sha256: &'static str,
}

/// %LOCALAPPDATA%\linnotch, where they're kept.
pub fn home() -> Option<PathBuf> {
    std::env::var_os("LOCALAPPDATA").map(|d| Path::new(&d).join("linnotch"))
}

pub fn check(file: &Path, pinned: &Pinned) -> Result<(), String> {
    let mut hash = Sha256::new();
    let (mut file, mut chunk) = (std::fs::File::open(file).map_err(|e| e.to_string())?, [0u8; 64 * 1024]);
    loop {
        match file.read(&mut chunk).map_err(|e| e.to_string())? {
            0 => break,
            n => hash.update(&chunk[..n]),
        }
    }
    let got: String = hash.finalize().iter().map(|b| format!("{b:02x}")).collect();
    if got == pinned.sha256 { Ok(()) } else { Err("The download isn't the file it should be, so it wasn't used.".into()) }
}

/// Downloads `pinned` to `to` and checks it. `what` is its name in messages; `on_bytes` hears how
/// much has come so far.
pub fn download(pinned: &Pinned, to: &Path, what: &str, mut on_bytes: impl FnMut(u64)) -> Result<(), String> {
    let offline = |e: &dyn std::fmt::Display| format!("Couldn't download {what}: {e}");
    let mut body = crate::update::download_agent().get(pinned.url).call().map_err(|e| offline(&e))?.into_body().into_reader().take(pinned.size + 1);
    let mut file = std::fs::File::create(to).map_err(|e| e.to_string())?;
    let (mut got, mut chunk) = (0u64, [0u8; 64 * 1024]);
    loop {
        let n = body.read(&mut chunk).map_err(|e| offline(&e))?;
        if n == 0 {
            break;
        }
        file.write_all(&chunk[..n]).map_err(|e| format!("Couldn't save {what}: {e}"))?;
        got += n as u64;
        on_bytes(got);
    }
    drop(file);
    check(to, pinned)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn refuses_anything_but_the_pinned_file() {
        let file = std::env::temp_dir().join(format!("linnotch-fetch-{}", std::process::id()));
        std::fs::write(&file, "abc").unwrap();
        let abc = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";
        let (right, wrong) = (check(&file, &Pinned { url: "", size: 3, sha256: abc }), check(&file, &Pinned { url: "", size: 3, sha256: &abc[1..] }));
        let _ = std::fs::remove_file(&file);
        assert!(right.is_ok() && wrong.is_err());
    }
}
