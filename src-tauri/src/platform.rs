//! Win32 calls Tauri doesn't cover. A Linux version goes next to this later.
//!
//! tao rewrites every window style whenever one of its own flags changes (visibility,
//! always-on-top, its ignore-cursor-events...), so styles set here are applied after the
//! window is shown, and click-through is done here instead of through Tauri.

use windows::Win32::Foundation::HWND;
use windows::Win32::UI::Shell::{QUNS_PRESENTATION_MODE, QUNS_RUNNING_D3D_FULL_SCREEN, SHQueryUserNotificationState};
use windows::Win32::UI::WindowsAndMessaging::{
    GWL_EXSTYLE, GetWindowLongPtrW, SetWindowLongPtrW, WS_EX_APPWINDOW, WS_EX_LAYERED, WS_EX_TOOLWINDOW,
    WS_EX_TRANSPARENT,
};

fn update_ex_style(hwnd: isize, add: u32, remove: u32) {
    let h = HWND(hwnd as *mut _);
    unsafe {
        let style = GetWindowLongPtrW(h, GWL_EXSTYLE) as u32;
        let wanted = (style | add) & !remove;
        if wanted != style {
            SetWindowLongPtrW(h, GWL_EXSTYLE, wanted as isize);
        }
    }
}

/// Keep the island out of Alt-Tab (Tauri's skip_taskbar only covers the taskbar).
/// tao sets WS_EX_APPWINDOW, which would override WS_EX_TOOLWINDOW.
pub fn hide_from_alt_tab(hwnd: isize) {
    update_ex_style(hwnd, WS_EX_TOOLWINDOW.0, WS_EX_APPWINDOW.0);
}

/// Let mouse clicks fall through to the windows below.
pub fn set_click_through(hwnd: isize, on: bool) {
    let flags = (WS_EX_TRANSPARENT | WS_EX_LAYERED).0;
    let (add, remove) = if on { (flags, 0) } else { (0, flags) };
    update_ex_style(hwnd, add, remove);
}

/// Put the island back at the top of the always-on-top band. Windows lets other windows end up
/// above it (newer topmost windows, apps that were just launched), so the watcher re-asserts it.
pub fn keep_on_top(hwnd: isize) {
    use windows::Win32::UI::WindowsAndMessaging::{HWND_TOPMOST, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOOWNERZORDER, SWP_NOSIZE, SetWindowPos};
    let flags = SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_NOOWNERZORDER;
    let _ = unsafe { SetWindowPos(HWND(hwnd as *mut _), Some(HWND_TOPMOST), 0, 0, 0, 0, flags) };
}

/// The primary monitor without the taskbar, in physical px (left, top, right, bottom), and its scale.
pub fn work_area() -> Option<([i32; 4], f64)> {
    use windows::Win32::Graphics::Gdi::{GetMonitorInfoW, MONITORINFO};
    use windows::Win32::UI::HiDpi::{GetDpiForMonitor, MDT_EFFECTIVE_DPI};
    let mut info = MONITORINFO { cbSize: size_of::<MONITORINFO>() as u32, ..Default::default() };
    let (mut dpi, mut dpi_y) = (96, 96);
    unsafe {
        if !GetMonitorInfoW(primary_monitor(), &mut info).as_bool() {
            return None;
        }
        let _ = GetDpiForMonitor(primary_monitor(), MDT_EFFECTIVE_DPI, &mut dpi, &mut dpi_y);
    }
    let r = info.rcWork;
    Some(([r.left, r.top, r.right, r.bottom], dpi as f64 / 96.0))
}

/// Where the mouse is, in physical px.
pub fn cursor() -> Option<(i32, i32)> {
    let mut p = windows::Win32::Foundation::POINT::default();
    unsafe { windows::Win32::UI::WindowsAndMessaging::GetCursorPos(&mut p) }.ok().map(|_| (p.x, p.y))
}

/// The monitor the mouse is on (left, top, right, bottom) and where the mouse is, in physical px.
pub fn screen_under_mouse() -> Option<([i32; 4], (i32, i32))> {
    use windows::Win32::Foundation::POINT;
    use windows::Win32::Graphics::Gdi::{GetMonitorInfoW, MONITOR_DEFAULTTONEAREST, MONITORINFO, MonitorFromPoint};
    let (x, y) = cursor()?;
    let mut info = MONITORINFO { cbSize: size_of::<MONITORINFO>() as u32, ..Default::default() };
    let r = unsafe { GetMonitorInfoW(MonitorFromPoint(POINT { x, y }, MONITOR_DEFAULTTONEAREST), &mut info).as_bool().then_some(info.rcMonitor) }?;
    Some(([r.left, r.top, r.right, r.bottom], (x, y)))
}

/// A picture of part of the screen: width, height and its pixels as RGBA.
pub fn photograph([left, top, right, bottom]: [i32; 4]) -> Option<(usize, usize, Vec<u8>)> {
    use windows::Win32::Graphics::Gdi::{BI_RGB, BITMAPINFO, BITMAPINFOHEADER, BitBlt, CreateCompatibleBitmap, CreateCompatibleDC, DIB_RGB_COLORS, DeleteDC, DeleteObject, GetDC, GetDIBits, ReleaseDC, SRCCOPY, SelectObject};
    let (w, h) = (right - left, bottom - top);
    if w <= 0 || h <= 0 {
        return None;
    }
    let mut px = vec![0u8; w as usize * h as usize * 4];
    let ok = unsafe {
        let screen = GetDC(None);
        let memory = CreateCompatibleDC(Some(screen));
        let bitmap = CreateCompatibleBitmap(screen, w, h);
        let before = SelectObject(memory, bitmap.into());
        let copied = BitBlt(memory, 0, 0, w, h, Some(screen), left, top, SRCCOPY).is_ok();
        SelectObject(memory, before); // GetDIBits wants it out of the DC
        let mut info = BITMAPINFO {
            // A negative height: the first row is the top one.
            bmiHeader: BITMAPINFOHEADER { biSize: size_of::<BITMAPINFOHEADER>() as u32, biWidth: w, biHeight: -h, biPlanes: 1, biBitCount: 32, biCompression: BI_RGB.0, ..Default::default() },
            ..Default::default()
        };
        let rows = GetDIBits(memory, bitmap, 0, h as u32, Some(px.as_mut_ptr().cast()), &mut info, DIB_RGB_COLORS);
        let _ = DeleteObject(bitmap.into());
        let _ = DeleteDC(memory);
        ReleaseDC(None, screen);
        copied && rows == h
    };
    for p in px.chunks_exact_mut(4) {
        p.swap(0, 2);
        p[3] = 255;
    }
    ok.then_some((w as usize, h as usize, px))
}

/// Whether Escape is held right now, whichever window has focus.
pub fn escape_held() -> bool {
    use windows::Win32::UI::Input::KeyboardAndMouse::{GetAsyncKeyState, VK_ESCAPE};
    (unsafe { GetAsyncKeyState(VK_ESCAPE.0 as i32) }) < 0
}

/// Moves a window without touching its size, its place among the others or the focus.
pub fn move_window(hwnd: isize, x: i32, y: i32) {
    use windows::Win32::UI::WindowsAndMessaging::{SWP_ASYNCWINDOWPOS, SWP_NOACTIVATE, SWP_NOOWNERZORDER, SWP_NOSIZE, SWP_NOZORDER, SetWindowPos};
    let flags = SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_NOOWNERZORDER | SWP_ASYNCWINDOWPOS;
    let _ = unsafe { SetWindowPos(HWND(hwnd as *mut _), None, x, y, 0, 0, flags) };
}

/// Shows or hides a window without giving it the focus.
pub fn show_window(hwnd: isize, on: bool) {
    use windows::Win32::UI::WindowsAndMessaging::{SW_HIDE, SW_SHOWNOACTIVATE, ShowWindowAsync};
    let _ = unsafe { ShowWindowAsync(HWND(hwnd as *mut _), if on { SW_SHOWNOACTIVATE } else { SW_HIDE }) };
}

/// Gives the focus back to the window the user was working in.
pub fn give_focus_back() {
    let last = LAST_OTHER_WINDOW.load(std::sync::atomic::Ordering::Relaxed);
    if last != 0 {
        let _ = unsafe { windows::Win32::UI::WindowsAndMessaging::SetForegroundWindow(HWND(last as *mut _)) };
    }
}

/// The window the user is working in.
pub fn foreground_window() -> isize {
    unsafe { windows::Win32::UI::WindowsAndMessaging::GetForegroundWindow() }.0 as isize
}

/// True while a fullscreen game, video or presentation is in front of the island's (primary) monitor.
/// Windows' own QUNS_BUSY isn't used: it says "busy" for the bare desktop and a focused taskbar,
/// and stays that way for a while after windows come back, which hid the island for no reason.
pub fn fullscreen_app_running() -> bool {
    foreground_covers_primary_monitor() || exclusive_app_running()
}

/// What only Windows knows: a game with the screen to itself, or presentation mode. Asked at most three
/// times a second, since Explorer has to answer it.
fn exclusive_app_running() -> bool {
    static LAST: std::sync::Mutex<Option<(std::time::Instant, bool)>> = std::sync::Mutex::new(None);
    let mut last = LAST.lock().unwrap();
    match *last {
        Some((at, is)) if at.elapsed().as_millis() < 300 => is,
        _ => {
            let is = matches!(unsafe { SHQueryUserNotificationState() }, Ok(QUNS_RUNNING_D3D_FULL_SCREEN | QUNS_PRESENTATION_MODE));
            *last = Some((std::time::Instant::now(), is));
            is
        }
    }
}

/// A borderless window (F11 browser, video player, borderless game) filling the primary monitor.
fn foreground_covers_primary_monitor() -> bool {
    use std::sync::atomic::{AtomicIsize, Ordering::Relaxed};
    use windows::Win32::UI::WindowsAndMessaging::{GA_ROOTOWNER, GetAncestor};
    /// The last window that was fullscreen.
    static LAST: AtomicIsize = AtomicIsize::new(0);
    let front = HWND(foreground_window() as *mut _);
    // A dialog or bubble of a fullscreen app can have the focus instead of the app's big window.
    for h in [front, unsafe { GetAncestor(front, GA_ROOTOWNER) }] {
        if fills_primary_monitor(h) {
            LAST.store(h.0 as isize, Relaxed);
            return true;
        }
    }
    // It still is while something else has the focus, unless that took its place where the notch sits.
    // Nothing has it for a moment while it moves from one window to another.
    let last = HWND(LAST.load(Relaxed) as *mut _);
    if !last.0.is_null() && (front.0.is_null() || !takes_over(front, last)) && fills_primary_monitor(last) {
        return true;
    }
    LAST.store(0, Relaxed);
    false
}

/// Whether `front`, which has the focus, covers the middle of the top edge in place of `last`. Another
/// monitor's windows don't, and neither do small pop-ups of the fullscreen app itself.
fn takes_over(front: HWND, last: HWND) -> bool {
    use windows::Win32::Foundation::RECT;
    use windows::Win32::Graphics::Gdi::{GetMonitorInfoW, MONITORINFO};
    use windows::Win32::UI::WindowsAndMessaging::{GetWindowRect, GetWindowThreadProcessId, IsZoomed};
    let mut info = MONITORINFO { cbSize: size_of::<MONITORINFO>() as u32, ..Default::default() };
    let (mut rect, mut ours, mut theirs) = (RECT::default(), 0, 0);
    unsafe {
        if !GetMonitorInfoW(primary_monitor(), &mut info).as_bool() || GetWindowRect(front, &mut rect).is_err() {
            return true;
        }
        GetWindowThreadProcessId(front, Some(&mut ours));
        GetWindowThreadProcessId(last, Some(&mut theirs));
        let middle = (info.rcMonitor.left + info.rcMonitor.right) / 2;
        let there = rect.left <= middle && rect.right > middle && rect.top <= info.rcMonitor.top + 34 && rect.bottom > info.rcMonitor.top;
        there && (ours != theirs || IsZoomed(front).as_bool())
    }
}

fn primary_monitor() -> windows::Win32::Graphics::Gdi::HMONITOR {
    use windows::Win32::Graphics::Gdi::{MONITOR_DEFAULTTOPRIMARY, MonitorFromPoint};
    unsafe { MonitorFromPoint(windows::Win32::Foundation::POINT { x: 0, y: 0 }, MONITOR_DEFAULTTOPRIMARY) }
}

fn on_primary_monitor(h: HWND) -> bool {
    use windows::Win32::Graphics::Gdi::{MONITOR_DEFAULTTOPRIMARY, MonitorFromWindow};
    unsafe { MonitorFromWindow(h, MONITOR_DEFAULTTOPRIMARY) == primary_monitor() }
}

fn fills_primary_monitor(h: HWND) -> bool {
    use windows::Win32::Foundation::RECT;
    use windows::Win32::Graphics::Gdi::{GetMonitorInfoW, MONITORINFO};
    use windows::Win32::UI::WindowsAndMessaging::{GWL_STYLE, GetClassNameW, GetWindowLongPtrW, GetWindowRect, IsIconic, IsWindowVisible, IsZoomed};
    unsafe {
        if h.0.is_null() || !IsWindowVisible(h).as_bool() || IsIconic(h).as_bool() || !on_primary_monitor(h) {
            return false;
        }
        if just_maximized(IsZoomed(h).as_bool(), GetWindowLongPtrW(h, GWL_STYLE) as u32) {
            return false;
        }
        let mut class = [0u16; 32];
        let n = GetClassNameW(h, &mut class) as usize;
        // The desktop and the taskbar are as big as the screen but are never "fullscreen apps".
        if matches!(String::from_utf16_lossy(&class[..n]).as_str(), "Progman" | "WorkerW" | "Shell_TrayWnd" | "Shell_SecondaryTrayWnd") {
            return false;
        }
        let mut info = MONITORINFO { cbSize: size_of::<MONITORINFO>() as u32, ..Default::default() };
        let mut rect = RECT::default();
        GetMonitorInfoW(primary_monitor(), &mut info).as_bool() && GetWindowRect(h, &mut rect).is_ok() && covers(rect, info.rcMonitor)
    }
}

/// An ordinary maximized window, which can also cover the monitor (auto-hide taskbar). A browser that
/// was maximized before its video went fullscreen still says it's maximized, but its frame is gone.
fn just_maximized(zoomed: bool, style: u32) -> bool {
    use windows::Win32::UI::WindowsAndMessaging::{WS_CAPTION, WS_THICKFRAME};
    zoomed && (style & WS_CAPTION.0 == WS_CAPTION.0 || style & WS_THICKFRAME.0 != 0)
}

/// Within 2 px: browsers make their fullscreen window a pixel shorter while it isn't the active one.
fn covers(w: windows::Win32::Foundation::RECT, m: windows::Win32::Foundation::RECT) -> bool {
    w.left <= m.left + 2 && w.top <= m.top + 2 && w.right >= m.right - 2 && w.bottom >= m.bottom - 2
}

#[derive(Clone, Copy, PartialEq, serde::Serialize)]
pub struct Battery {
    pub percent: u8,
    pub plugged: bool,
}

/// Battery level and whether the charger is plugged in; None on a PC without a battery.
pub fn battery() -> Option<Battery> {
    use windows::Win32::System::Power::{GetSystemPowerStatus, SYSTEM_POWER_STATUS};
    let mut s = SYSTEM_POWER_STATUS::default();
    unsafe { GetSystemPowerStatus(&mut s) }.ok()?;
    // 128 = no system battery, 255 = unknown status.
    if s.BatteryFlag & 128 != 0 || s.BatteryLifePercent > 100 {
        return None;
    }
    Some(Battery { percent: s.BatteryLifePercent, plugged: s.ACLineStatus == 1 })
}

/// Whether the left mouse button is held right now.
pub fn left_button_held() -> bool {
    use windows::Win32::UI::Input::KeyboardAndMouse::{GetAsyncKeyState, VK_LBUTTON};
    (unsafe { GetAsyncKeyState(VK_LBUTTON.0 as i32) }) < 0
}

/// Whether Shift is held right now, whichever window has focus.
pub fn shift_held() -> bool {
    use windows::Win32::UI::Input::KeyboardAndMouse::{GetAsyncKeyState, VK_SHIFT};
    (unsafe { GetAsyncKeyState(VK_SHIFT.0 as i32) }) < 0
}

/// Milliseconds since the last keyboard or mouse input anywhere. Only when, never which key.
pub fn idle_ms() -> u32 {
    use windows::Win32::System::SystemInformation::GetTickCount;
    use windows::Win32::UI::Input::KeyboardAndMouse::{GetLastInputInfo, LASTINPUTINFO};
    let mut info = LASTINPUTINFO { cbSize: size_of::<LASTINPUTINFO>() as u32, dwTime: 0 };
    if !unsafe { GetLastInputInfo(&mut info) }.as_bool() {
        return 0;
    }
    unsafe { GetTickCount() }.wrapping_sub(info.dwTime)
}

/// Whether Ctrl is held right now, whichever window has focus.
pub fn ctrl_held() -> bool {
    use windows::Win32::UI::Input::KeyboardAndMouse::{GetAsyncKeyState, VK_CONTROL};
    (unsafe { GetAsyncKeyState(VK_CONTROL.0 as i32) }) < 0
}

/// Changes every time anything is copied, so the clipboard can be checked cheaply.
pub fn clipboard_sequence() -> u32 {
    unsafe { windows::Win32::System::DataExchange::GetClipboardSequenceNumber() }
}

/// Password managers and other apps mark secrets so clipboard history leaves them out (the same
/// markers Windows' own Win+V history respects).
pub fn clipboard_is_private() -> bool {
    use windows::Win32::Foundation::HGLOBAL;
    use windows::Win32::System::DataExchange::{CloseClipboard, GetClipboardData, IsClipboardFormatAvailable, OpenClipboard, RegisterClipboardFormatW};
    use windows::Win32::System::Memory::{GlobalLock, GlobalUnlock};
    use windows::core::HSTRING;
    unsafe {
        let format = |name: &str| RegisterClipboardFormatW(&HSTRING::from(name));
        let has = |f: u32| IsClipboardFormatAvailable(f).is_ok();
        if has(format("ExcludeClipboardContentFromMonitorProcessing")) || has(format("Clipboard Viewer Ignore")) {
            return true;
        }
        let allowed = format("CanIncludeInClipboardHistory");
        if !has(allowed) {
            return false;
        }
        // The marker holds a DWORD: 0 means "keep this out of history".
        if OpenClipboard(None).is_err() {
            return true; // can't check, so play safe
        }
        let mut private = false;
        if let Ok(handle) = GetClipboardData(allowed) {
            let memory = HGLOBAL(handle.0);
            let value = GlobalLock(memory) as *const u32;
            if !value.is_null() {
                private = *value == 0;
                let _ = GlobalUnlock(memory);
            }
        }
        let _ = CloseClipboard();
        private
    }
}

/// The last window the user worked in that isn't the island: where "paste" should go.
static LAST_OTHER_WINDOW: std::sync::atomic::AtomicIsize = std::sync::atomic::AtomicIsize::new(0);

/// Start, the taskbar and its menus: nothing to paste into.
fn is_shell(hwnd: isize) -> bool {
    use windows::Win32::UI::WindowsAndMessaging::GetClassNameW;
    let mut class = [0u16; 64];
    let n = unsafe { GetClassNameW(HWND(hwnd as *mut _), &mut class) } as usize;
    matches!(String::from_utf16_lossy(&class[..n]).as_str(), "Shell_TrayWnd" | "Shell_SecondaryTrayWnd" | "Windows.UI.Core.CoreWindow"
        | "Xaml_WindowedPopupClass" | "TopLevelWindowForOverflowXamlIsland" | "XamlExplorerHostIslandWindow")
}

pub fn remember_foreground(foreground: isize, island: isize) {
    if foreground != 0 && foreground != island && !same_app(foreground, island) && !is_shell(foreground) {
        LAST_OTHER_WINDOW.store(foreground, std::sync::atomic::Ordering::Relaxed);
    }
}

/// Whether two windows belong to the same process (an app's dialog counts as the app).
fn same_app(a: isize, b: isize) -> bool {
    let pid = |h: isize| {
        let mut pid = 0;
        unsafe { windows::Win32::UI::WindowsAndMessaging::GetWindowThreadProcessId(HWND(h as *mut _), Some(&mut pid)) };
        pid
    };
    a == b || (pid(a) != 0 && pid(a) == pid(b))
}

/// Gives focus back to the window the user was in and presses Ctrl+V there.
pub fn paste_into_last_window() -> Result<(), String> {
    use windows::Win32::UI::Input::KeyboardAndMouse::{INPUT, INPUT_0, INPUT_KEYBOARD, KEYBD_EVENT_FLAGS, KEYBDINPUT, KEYEVENTF_KEYUP, SendInput, VIRTUAL_KEY, VK_CONTROL, VK_V};
    use windows::Win32::UI::WindowsAndMessaging::SetForegroundWindow;
    let target = LAST_OTHER_WINDOW.load(std::sync::atomic::Ordering::Relaxed);
    if target == 0 {
        return Err("no window to paste into".into());
    }
    if !unsafe { SetForegroundWindow(HWND(target as *mut _)) }.as_bool() {
        return Err("couldn't switch back to that window".into());
    }
    // Give the window a moment to take focus before the keys arrive.
    std::thread::sleep(std::time::Duration::from_millis(120));
    // Something else may have come to the front meanwhile; never type the clipboard into that.
    if !same_app(foreground_window(), target) {
        return Err("another window came to the front".into());
    }
    let key = |vk: VIRTUAL_KEY, up: bool| INPUT {
        r#type: INPUT_KEYBOARD,
        Anonymous: INPUT_0 { ki: KEYBDINPUT { wVk: vk, dwFlags: if up { KEYEVENTF_KEYUP } else { KEYBD_EVENT_FLAGS(0) }, ..Default::default() } },
    };
    let keys = [key(VK_CONTROL, false), key(VK_V, false), key(VK_V, true), key(VK_CONTROL, true)];
    let sent = unsafe { SendInput(&keys, size_of::<INPUT>() as i32) };
    if sent as usize == keys.len() { Ok(()) } else { Err("couldn't press Ctrl+V".into()) }
}

/// The user's Documents folder, wherever it really is (OneDrive often moves it).
pub fn documents_dir() -> Option<std::path::PathBuf> {
    use windows::Win32::System::Com::CoTaskMemFree;
    use windows::Win32::UI::Shell::{FOLDERID_Documents, KF_FLAG_DEFAULT, SHGetKnownFolderPath};
    unsafe {
        let path = SHGetKnownFolderPath(&FOLDERID_Documents, KF_FLAG_DEFAULT, None).ok()?;
        let dir = path.to_string().ok();
        CoTaskMemFree(Some(path.0 as *const _));
        dir.map(std::path::PathBuf::from)
    }
}

/// False if another linnotch is already running (two islands would sit on top of each other).
/// The mutex lives as long as this process; the installer checks for it by name too.
pub fn first_instance() -> bool {
    use windows::Win32::Foundation::{ERROR_ALREADY_EXISTS, GetLastError};
    use windows::Win32::System::Threading::CreateMutexW;
    let created = unsafe { CreateMutexW(None, true, windows::core::w!(r"Local\linnotch.island")) };
    created.is_ok() && unsafe { GetLastError() } != ERROR_ALREADY_EXISTS
}

/// `arg` in quotes for Explorer, which splits its command line at commas ("a,b.txt") when it isn't
/// quoted. None if it holds a quote itself: no file name can, and it would end the quoting early.
fn quoted(arg: &std::ffi::OsStr) -> Option<std::ffi::OsString> {
    if arg.to_string_lossy().contains('"') {
        return None;
    }
    let mut out = std::ffi::OsString::from("\"");
    out.push(arg);
    out.push("\"");
    Some(out)
}

fn run_explorer(prefix: &str, arg: &std::ffi::OsStr) -> Result<(), String> {
    use std::os::windows::process::CommandExt;
    let mut line = std::ffi::OsString::from(prefix);
    line.push(quoted(arg).ok_or("That name can't be opened.")?);
    std::process::Command::new("explorer.exe").raw_arg(line).spawn().map(|_| ()).map_err(|e| e.to_string())
}

/// Hands `arg` (a file, URL or `shell:` path) to Explorer, which opens it the way a double-click would.
pub fn explorer(arg: impl AsRef<std::ffi::OsStr>) -> Result<(), String> {
    run_explorer("", arg.as_ref())
}

/// Opens Explorer with the file or folder selected.
pub fn reveal(path: impl AsRef<std::ffi::OsStr>) -> Result<(), String> {
    run_explorer("/select,", path.as_ref())
}

/// Moves a file to the Recycle Bin. Where there's none (some network drives) Windows asks before
/// deleting it for good.
pub fn recycle(path: &std::path::Path) -> Result<(), String> {
    use std::os::windows::ffi::OsStrExt;
    use windows::Win32::UI::Shell::{FO_DELETE, FOF_ALLOWUNDO, FOF_NOCONFIRMATION, FOF_NOERRORUI, FOF_SILENT, FOF_WANTNUKEWARNING, SHFILEOPSTRUCTW, SHFileOperationW};
    // A list of paths, so it ends in two zeros.
    let from: Vec<u16> = path.as_os_str().encode_wide().chain([0, 0]).collect();
    let mut op = SHFILEOPSTRUCTW {
        wFunc: FO_DELETE,
        pFrom: windows::core::PCWSTR(from.as_ptr()),
        fFlags: (FOF_ALLOWUNDO | FOF_NOCONFIRMATION | FOF_NOERRORUI | FOF_SILENT | FOF_WANTNUKEWARNING).0 as u16,
        ..Default::default()
    };
    let failed = unsafe { SHFileOperationW(&mut op) } != 0;
    if failed || op.fAnyOperationsAborted.as_bool() { Err("Couldn't move it to the Recycle Bin.".into()) } else { Ok(()) }
}

/// The text of one of the user's own files, None if there's no such file. Anything else that goes
/// wrong (locked, no access, not UTF-8) is an error: treating it as empty and then saving would
/// wipe the file.
pub fn read_text(path: &std::path::Path) -> Result<Option<String>, String> {
    match std::fs::read_to_string(path) {
        Ok(text) => Ok(Some(text)),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(format!("couldn't read {}, so it was left alone: {e}", path.display())),
    }
}

/// Replaces a file in one step (a temporary file next to it, then a rename), so a crash or a full
/// disk halfway never leaves it cut short. A symlinked file stays a symlink.
pub fn write_atomic(path: &std::path::Path, bytes: &[u8]) -> std::io::Result<()> {
    use std::io::Write;
    static COUNT: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);
    let target = path.canonicalize().unwrap_or_else(|_| path.to_path_buf());
    let n = COUNT.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    let mut name = target.file_name().unwrap_or_default().to_os_string();
    name.push(format!(".{}-{n}.linnotch-tmp", std::process::id()));
    let tmp = target.with_file_name(name);
    let written = std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&tmp)
        .and_then(|mut f| f.write_all(bytes).and_then(|_| f.sync_all()))
        .and_then(|_| std::fs::rename(&tmp, &target));
    if written.is_err() {
        let _ = std::fs::remove_file(&tmp);
    }
    written
}

/// Whether `path` sits directly in `dir` (both resolved, so `..` and junctions can't escape).
/// False when either can't be resolved, never "both unknown, so equal".
pub fn directly_in(path: &std::path::Path, dir: &std::path::Path) -> bool {
    match (path.parent().and_then(|p| p.canonicalize().ok()), dir.canonicalize().ok()) {
        (Some(parent), Some(dir)) => parent == dir,
        _ => false,
    }
}

const RUN_KEY: &str = r"Software\Microsoft\Windows\CurrentVersion\Run";

/// Whether linnotch starts when you sign in (the same value the installer sets).
pub fn starts_with_windows() -> bool {
    winreg::RegKey::predef(winreg::enums::HKEY_CURRENT_USER)
        .open_subkey(RUN_KEY)
        .is_ok_and(|k| k.get_value::<String, _>("linnotch").is_ok())
}

pub fn set_start_with_windows(on: bool) {
    let Ok((key, _)) = winreg::RegKey::predef(winreg::enums::HKEY_CURRENT_USER).create_subkey(RUN_KEY) else { return };
    if on {
        if let Ok(exe) = std::env::current_exe() {
            let _ = key.set_value("linnotch", &format!("\"{}\"", exe.display()));
        }
    } else {
        let _ = key.delete_value("linnotch");
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use windows::Win32::Foundation::RECT;

    #[test]
    fn explorer_arguments_are_always_quoted() {
        use std::ffi::OsStr;
        assert_eq!(quoted(OsStr::new(r"C:\a,b.txt")).unwrap(), r#""C:\a,b.txt""#);
        assert!(quoted(OsStr::new(r#"C:\a" /root,"C:\b"#)).is_none());
    }

    #[test]
    fn files_are_replaced_whole_and_unreadable_ones_are_errors() {
        let dir = std::env::temp_dir().join(format!("linnotch-atomic-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let file = dir.join("profile.ps1");
        assert_eq!(read_text(&file), Ok(None), "missing is fine: there's nothing to lose");
        write_atomic(&file, b"one").unwrap();
        write_atomic(&file, b"two").unwrap();
        assert_eq!(read_text(&file), Ok(Some("two".into())));
        assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 1, "no temporary files left");
        std::fs::write(&file, b"\xFF\xFEh\0i\0").unwrap(); // UTF-16, as old Notepad and PowerShell save
        assert!(read_text(&file).is_err(), "never mistaken for an empty file");
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn a_fullscreen_video_in_a_maximized_browser_isnt_just_maximized() {
        const CAPTION: u32 = 0x00C0_0000;
        const THICKFRAME: u32 = 0x0004_0000;
        assert!(just_maximized(true, CAPTION | THICKFRAME), "maximized browser");
        assert!(just_maximized(true, THICKFRAME), "maximized, with a title bar of its own");
        assert!(!just_maximized(true, 0), "its video fullscreen");
        assert!(!just_maximized(false, 0), "borderless game");
    }

    #[test]
    fn only_a_window_filling_the_monitor_counts_as_fullscreen() {
        let r = |left, top, right, bottom| RECT { left, top, right, bottom };
        let monitor = r(0, 0, 1920, 1080);
        assert!(covers(r(0, 0, 1920, 1080), monitor), "borderless fullscreen");
        assert!(covers(r(0, 0, 1920, 1079), monitor), "a browser's, behind another window");
        assert!(covers(r(-1, -1, 1921, 1081), monitor), "a pixel past the edges");
        assert!(!covers(r(-8, -8, 1928, 1040), monitor), "maximized above the taskbar");
        assert!(!covers(r(100, 100, 900, 700), monitor), "a normal window");
        assert!(!covers(r(1920, 0, 3840, 1080), monitor), "fullscreen on another monitor");
    }
}
