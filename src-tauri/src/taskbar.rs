//! Brings the Windows taskbar back after linnotch 1.0.0. That version had a desktop dock that hid
//! the taskbar and wrote down how it was before. Someone who updates while the dock is on still has
//! it hidden, so the installer (`--restore-taskbar`), every start and the uninstaller come here.

use std::path::PathBuf;

use windows::Win32::Foundation::{HWND, LPARAM, RECT};
use windows::Win32::UI::Shell::{ABM_SETSTATE, ABS_AUTOHIDE, APPBARDATA, SHAppBarMessage};
use windows::Win32::UI::WindowsAndMessaging::{
    FindWindowW, GetSystemMetrics, GetWindowRect, SM_CYSCREEN, SW_SHOWNA, SWP_NOACTIVATE, SWP_NOSENDCHANGING, SWP_NOSIZE, SWP_NOZORDER, SetWindowPos, ShowWindowAsync,
};
use windows::core::w;

#[derive(serde::Deserialize, Default)]
struct Saved {
    /// Whether the taskbar was already hiding itself before.
    autohide: bool,
}

/// Puts the taskbar back the way the user had it. Does nothing if it wasn't hidden by the dock.
pub fn restore() {
    let file = PathBuf::from(std::env::var_os("APPDATA").unwrap_or_default()).join("linnotch").join("taskbar.json");
    let Ok(bytes) = std::fs::read(&file) else { return };
    // Explorer isn't up yet (just signed in): the next start tries again.
    let Ok(bar) = (unsafe { FindWindowW(w!("Shell_TrayWnd"), None) }) else { return };
    show(bar, saved(&bytes).autohide);
    let _ = std::fs::remove_file(file);
}

/// A damaged file still counts as hidden, with the usual setting (not hiding itself).
fn saved(bytes: &[u8]) -> Saved {
    serde_json::from_slice(bytes).unwrap_or_default()
}

fn show(bar: HWND, autohide: bool) {
    let mut r = RECT::default();
    unsafe {
        // The dock moved it to open its menus. The main monitor starts at 0,0.
        if GetWindowRect(bar, &mut r).is_ok() && r.left != 0 {
            let _ = SetWindowPos(bar, None, 0, GetSystemMetrics(SM_CYSCREEN) - (r.bottom - r.top), 0, 0, SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_NOSENDCHANGING);
        }
        let _ = ShowWindowAsync(bar, SW_SHOWNA);
        let state = if autohide { ABS_AUTOHIDE } else { 0 };
        let mut data = APPBARDATA { cbSize: size_of::<APPBARDATA>() as u32, hWnd: bar, lParam: LPARAM(state as isize), ..Default::default() };
        SHAppBarMessage(ABM_SETSTATE, &mut data);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_what_1_0_0_saved() {
        assert!(saved(br#"{"owner":7,"autohide":true}"#).autohide);
        assert!(!saved(br#"{"owner":7,"autohide":false}"#).autohide);
        assert!(!saved(b"{\"own").autohide, "a damaged file still brings the taskbar back");
    }
}
