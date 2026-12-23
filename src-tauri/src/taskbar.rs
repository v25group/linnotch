//! Hides the Windows taskbar while the desktop dock (dock.rs) is on, and makes sure it always comes
//! back: when the dock is turned off, when linnotch quits, and when it crashes or is killed.
//!
//! Hiding takes two things: Windows' own "auto-hide" setting, so windows get the whole screen, and
//! hiding the bar itself. Auto-hide is a real setting that outlives us, so what it was is written
//! to a file before it's touched. A small second process (`--taskbar-guard <pid>`) waits for
//! linnotch to end, however that happens, and puts things back from that file.

use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};

use windows::Win32::Foundation::{HWND, LPARAM};
use windows::Win32::UI::Shell::{ABM_GETSTATE, ABM_SETSTATE, ABS_AUTOHIDE, APPBARDATA, SHAppBarMessage};
use windows::Win32::UI::WindowsAndMessaging::{FindWindowW, IsWindowVisible, SW_HIDE, SW_SHOWNA, ShowWindowAsync};
use windows::core::w;

#[derive(serde::Serialize, serde::Deserialize, Default)]
struct Saved {
    /// The linnotch that hid it. The guard only puts back what its own linnotch hid.
    owner: u32,
    /// Whether the taskbar was already hiding itself before.
    autohide: bool,
}

fn file() -> PathBuf {
    PathBuf::from(std::env::var_os("APPDATA").unwrap_or_default()).join("linnotch").join("taskbar.json")
}

/// What was saved; None if the taskbar is as the user left it. A damaged file still counts as
/// "hidden by us", with the usual setting (not hiding itself).
fn saved() -> Option<Saved> {
    std::fs::read(file()).ok().map(|bytes| serde_json::from_slice(&bytes).unwrap_or_default())
}

/// The main monitor's taskbar. Bars on other monitors only auto-hide: there's no dock there.
pub fn window() -> Option<HWND> {
    unsafe { FindWindowW(w!("Shell_TrayWnd"), None) }.ok()
}

fn state(message: u32, value: u32) -> u32 {
    let mut data = APPBARDATA { cbSize: size_of::<APPBARDATA>() as u32, hWnd: window().unwrap_or_default(), lParam: LPARAM(value as isize), ..Default::default() };
    unsafe { SHAppBarMessage(message, &mut data) as u32 }
}

// The Async kind: Explorer owns the window, and a stuck Explorer mustn't get us stuck too.
fn show(on: bool) {
    if let Some(bar) = window() {
        let _ = unsafe { ShowWindowAsync(bar, if on { SW_SHOWNA } else { SW_HIDE }) };
    }
}

/// Hides the taskbar, once its way back is secured. Err if that isn't possible; then nothing changed.
pub fn hide() -> Result<(), String> {
    window().ok_or("can't find the Windows taskbar")?;
    // Hidden by an earlier linnotch that never put it back: what it saved is the user's setting.
    let autohide = saved().map_or_else(|| state(ABM_GETSTATE, 0) & ABS_AUTOHIDE != 0, |s| s.autohide);
    let file = file();
    if let Some(dir) = file.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let bytes = serde_json::to_vec(&Saved { owner: std::process::id(), autohide }).map_err(|e| e.to_string())?;
    crate::platform::write_atomic(&file, &bytes).map_err(|e| format!("couldn't save the taskbar's setting: {e}"))?;
    if let Err(e) = start_guard() {
        let _ = std::fs::remove_file(&file);
        return Err(format!("couldn't start the taskbar's guard: {e}"));
    }
    state(ABM_SETSTATE, ABS_AUTOHIDE);
    show(false);
    Ok(())
}

/// Explorer shows the taskbar again by itself now and then (Start opens, Explorer restarts).
pub fn keep_hidden() {
    if window().is_some_and(|bar| unsafe { IsWindowVisible(bar) }.as_bool()) {
        show(false);
    }
}

/// Shows it for a moment without changing any setting (the dock's "taskbar" button).
pub fn peek() {
    show(true);
}

fn put(left: i32, top: i32) {
    use windows::Win32::UI::WindowsAndMessaging::{SWP_NOACTIVATE, SWP_NOSENDCHANGING, SWP_NOSIZE, SWP_NOZORDER, SetWindowPos};
    if let Some(bar) = window() {
        let _ = unsafe { SetWindowPos(bar, None, left, top, 0, 0, SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_NOSENDCHANGING) };
    }
}

/// Moves the hidden taskbar, so that a menu opened from it (winmenu.rs) appears in the right place.
pub fn align(left: i32, top: i32) {
    put(left, top);
}

/// Back along the bottom of the main monitor.
pub fn align_home() {
    use windows::Win32::Foundation::RECT;
    use windows::Win32::UI::WindowsAndMessaging::{GetSystemMetrics, GetWindowRect, SM_CYSCREEN};
    let Some(bar) = window() else { return };
    let mut r = RECT::default();
    // The main monitor starts at 0,0.
    if unsafe { GetWindowRect(bar, &mut r) }.is_ok() && r.left != 0 {
        put(0, unsafe { GetSystemMetrics(SM_CYSCREEN) } - (r.bottom - r.top));
    }
}

/// Puts the taskbar back the way the user had it. Does nothing if we didn't hide it.
pub fn restore() {
    let Some(saved) = saved() else { return };
    align_home(); // linnotch may have ended with a menu open
    show(true);
    state(ABM_SETSTATE, if saved.autohide { ABS_AUTOHIDE } else { 0 });
    let _ = std::fs::remove_file(file());
}

/// One guard per run of linnotch: it waits for the whole process, so turning the dock off and on
/// again doesn't need another.
fn start_guard() -> std::io::Result<()> {
    static STARTED: AtomicBool = AtomicBool::new(false);
    if STARTED.load(Ordering::Relaxed) {
        return Ok(());
    }
    let status = guard(&[&std::process::id().to_string()])?.wait()?;
    if !status.success() {
        return Err(std::io::Error::other("it stopped right away"));
    }
    STARTED.store(true, Ordering::Relaxed);
    Ok(())
}

fn guard(args: &[&str]) -> std::io::Result<std::process::Child> {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000; // a debug build is a console program
    std::process::Command::new(std::env::current_exe()?).arg("--taskbar-guard").args(args).creation_flags(CREATE_NO_WINDOW).spawn()
}

/// Runs `--taskbar-guard <pid>` if that's how this process was started; true if so. The first one
/// only starts the real guard and ends, so the guard isn't linnotch's child: tools that kill a
/// program "and its children" (`taskkill /t`, `tauri dev`) would take it along.
pub fn run_guard() -> bool {
    use windows::Win32::Foundation::{CloseHandle, WAIT_OBJECT_0};
    use windows::Win32::System::Threading::{INFINITE, OpenProcess, PROCESS_SYNCHRONIZE, WaitForSingleObject};
    let args: Vec<String> = std::env::args_os().map(|a| a.to_string_lossy().into_owned()).collect();
    let Some(at) = args.iter().position(|a| a == "--taskbar-guard") else { return false };
    let Some(pid) = args.get(at + 1).and_then(|p| p.parse::<u32>().ok()) else { std::process::exit(2) };
    if args.get(at + 2).is_none_or(|a| a != "wait") {
        let started = guard(&[&pid.to_string(), "wait"]);
        std::process::exit(if started.is_ok() { 0 } else { 1 });
    }
    unsafe {
        // Can't be opened: it's gone already.
        if let Ok(process) = OpenProcess(PROCESS_SYNCHRONIZE, false, pid) {
            let ended = WaitForSingleObject(process, INFINITE) == WAIT_OBJECT_0;
            let _ = CloseHandle(process);
            if !ended {
                return true;
            }
        }
    }
    // A linnotch started since then may be using the taskbar's place; its own guard looks after it.
    if saved().is_some_and(|s| s.owner == pid || s.owner == 0) {
        restore();
    }
    true
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_damaged_file_still_brings_the_taskbar_back() {
        let s: Saved = serde_json::from_slice(b"{\"own").unwrap_or_default();
        assert!(!s.autohide && s.owner == 0, "owner 0: any guard may put it back");
        let s: Saved = serde_json::from_slice(br#"{"owner":7,"autohide":true}"#).unwrap();
        assert!(s.autohide && s.owner == 7);
    }
}
