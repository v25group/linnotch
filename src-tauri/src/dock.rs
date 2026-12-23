//! The desktop dock: a second window at the bottom of the screen with your pinned and open apps,
//! in place of the Windows taskbar (taskbar.rs hides that one). Off by default; Settings → Dock.
//!
//! It has two parts: the apps in the middle, and in the right corner what the taskbar has there
//! (network, volume, battery, clock).
//! The page (src/dock/dock.tsx) draws it and keeps the pins. This side lists the open windows,
//! switches between them, and decides when the dock is out of the way: it slides off when the window
//! in front needs its place, and comes back when the cursor touches the bottom edge.

use std::collections::HashMap;
use std::path::Path;
use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, AtomicU32, AtomicU64, Ordering::Relaxed};
use std::thread;
use std::time::{Duration, Instant};

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, WebviewUrl, WebviewWindow, WebviewWindowBuilder};
use windows::Win32::Foundation::{CloseHandle, HWND, LPARAM, POINT, PROPERTYKEY, RECT, WPARAM};
use windows::Win32::Graphics::Dwm::{DWMWA_CLOAKED, DwmGetWindowAttribute};
use windows::Win32::Storage::Packaging::Appx::GetApplicationUserModelId;
use windows::Win32::System::Com::{COINIT_APARTMENTTHREADED, CoInitializeEx};
use windows::Win32::System::Threading::{OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION};
use windows::Win32::UI::Shell::PropertiesSystem::{IPropertyStore, SHGetPropertyStoreForWindow};
use windows::Win32::UI::WindowsAndMessaging::{
    EnumWindows, GW_OWNER, GetLastActivePopup, GetWindowTextW, IsHungAppWindow, GWL_EXSTYLE, GetClassNameW, GetCursorPos, GetWindow, GetWindowLongPtrW, GetWindowRect, GetWindowTextLengthW,
    GetWindowThreadProcessId, IsIconic, IsWindow, IsWindowVisible, PostMessageW, SW_MINIMIZE, SW_RESTORE, ShowWindowAsync, WM_CLOSE,
    WS_EX_APPWINDOW, WS_EX_TOOLWINDOW,
};
use windows::core::{BOOL, GUID, PWSTR};

const LABEL: &str = "dock";
/// The dock window's height in logical px: room for the icons, their labels and the menu.
const HEIGHT: f64 = 340.0;
/// Missed page check-ins (one a second) before the taskbar comes back: the page has died.
const MAX_MISSED: u32 = 20;

/// Turning on and off, one at a time.
static SWITCH: Mutex<()> = Mutex::new(());
/// The current run of the dock; 0 when it's off. The threads of an earlier run see it and end.
static RUN: AtomicU64 = AtomicU64::new(0);
/// The page is up, so the taskbar may go.
static READY: AtomicBool = AtomicBool::new(false);
static MISSED: AtomicU32 = AtomicU32::new(0);
/// The Windows taskbar is showing for a moment.
static PEEK: AtomicBool = AtomicBool::new(false);
/// The sizes of the two parts as the page draws them (logical px, on the bottom edge): the apps in
/// the middle, the tray in the right corner.
static HIT: Mutex<[(f64, f64); 2]> = Mutex::new([(0.0, 0.0); 2]);
/// The page's own menu or window previews while open: middle, width and height (logical px, from
/// the bottom edge). The dock stays for as long as it is.
static PANEL: Mutex<Option<(f64, f64, f64)>> = Mutex::new(None);
/// The part of Windows (Start, quick settings...) the dock opened last.
static FLYOUT: Mutex<String> = Mutex::new(String::new());
/// When Start or another part of the taskbar was last in front.
static SHELL_SEEN: Mutex<Option<Instant>> = Mutex::new(None);
static APPS: Mutex<Vec<Group>> = Mutex::new(Vec::new());
/// What's pinned to the Windows taskbar, in its order.
static PINS: Mutex<Vec<Pin>> = Mutex::new(Vec::new());
/// The page has just loaded and needs everything again.
static REFRESH: AtomicBool = AtomicBool::new(false);

/// One app and its open windows, the most recently used first.
#[derive(Clone)]
struct Group {
    key: String,
    windows: Vec<isize>,
}

/// An app in the dock. `key` is its exe's path, or its app id for Store apps ("Family_hash!App").
#[derive(Serialize, Clone)]
pub struct DockApp {
    key: String,
    name: String,
    icon: Option<String>,
    windows: usize,
    active: bool,
}

/// An app pinned to the Windows taskbar.
#[derive(Clone, Debug, PartialEq)]
struct Pin {
    key: String,
    /// Its shortcut, which is what opens it: it can carry arguments the exe alone doesn't have.
    link: Option<String>,
}

/// How the Windows taskbar is set up, for the dock to match.
#[derive(Serialize, Clone)]
struct Taskbar {
    pins: Vec<DockApp>,
    /// Whether the taskbar has its search and task view buttons.
    search: bool,
    tasks: bool,
}

fn is_aumid(key: &str) -> bool {
    key.contains('!') && !key.contains(['\\', '/', ':'])
}

pub(crate) fn class_of(hwnd: HWND) -> String {
    let mut class = [0u16; 64];
    let n = unsafe { GetClassNameW(hwnd, &mut class) } as usize;
    String::from_utf16_lossy(&class[..n])
}

fn pid_of(hwnd: HWND) -> u32 {
    let mut pid = 0;
    unsafe { GetWindowThreadProcessId(hwnd, Some(&mut pid)) };
    pid
}

/// The app id of a packaged app's process (Terminal, the new Notepad): its exe can't be started directly.
fn package_id(pid: u32) -> Option<String> {
    unsafe {
        let process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid).ok()?;
        let mut buf = [0u16; 256];
        let mut len = buf.len() as u32;
        let found = GetApplicationUserModelId(process, &mut len, Some(PWSTR(buf.as_mut_ptr())));
        let _ = CloseHandle(process);
        (found.0 == 0 && len > 1).then(|| String::from_utf16_lossy(&buf[..len as usize - 1]))
    }
}

const APP_ID: PROPERTYKEY = PROPERTYKEY { fmtid: GUID::from_u128(0x9f4c2855_9f79_4b39_a8d0_e1d42de1d5f3), pid: 5 };

fn app_id(store: windows::core::Result<IPropertyStore>) -> Option<String> {
    let id = unsafe { store.ok()?.GetValue(&APP_ID) }.ok()?.to_string();
    (!id.is_empty()).then_some(id)
}

/// The app id a window carries. Store apps' windows all belong to ApplicationFrameHost.exe; this tells them apart.
fn window_id(hwnd: HWND) -> Option<String> {
    app_id(unsafe { SHGetPropertyStoreForWindow(hwnd) })
}

/// The ids the taskbar may know an app under, the likeliest first.
fn taskbar_ids(key: &str) -> Vec<String> {
    use windows::Win32::UI::Shell::PropertiesSystem::{GPS_DEFAULT, SHGetPropertyStoreFromParsingName};
    if is_aumid(key) {
        return vec![key.into()];
    }
    let link = PINS.lock().unwrap().iter().find(|p| p.key.eq_ignore_ascii_case(key)).and_then(|p| p.link.clone());
    let windows = windows_of(key);
    let explorer = key.eq_ignore_ascii_case(&explorer_exe());
    let key = key.to_string();
    crate::openwith::sta(move || {
        let mut ids: Vec<String> = vec![];
        if explorer {
            ids.push("Microsoft.Windows.Explorer".into());
        }
        ids.extend(link.and_then(|l| app_id(unsafe { SHGetPropertyStoreFromParsingName(&windows::core::HSTRING::from(l), None, GPS_DEFAULT) })));
        ids.extend(windows.iter().filter_map(|h| window_id(HWND(*h as *mut _))));
        ids.push(key);
        ids
    })
}

/// Whether a window belongs on a taskbar, by the rules Windows itself uses.
fn on_taskbar(hwnd: HWND) -> bool {
    let style = unsafe { GetWindowLongPtrW(hwnd, GWL_EXSTYLE) } as u32;
    let owned = unsafe { GetWindow(hwnd, GW_OWNER) }.is_ok_and(|o| !o.is_invalid());
    let wanted = style & WS_EX_APPWINDOW.0 != 0 || (style & WS_EX_TOOLWINDOW.0 == 0 && !owned);
    if !wanted || !unsafe { IsWindowVisible(hwnd) }.as_bool() || unsafe { GetWindowTextLengthW(hwnd) } == 0 {
        return false;
    }
    // Cloaked: a suspended Store app, or a window on another virtual desktop.
    let mut cloaked = 0u32;
    let _ = unsafe { DwmGetWindowAttribute(hwnd, DWMWA_CLOAKED, &mut cloaked as *mut u32 as *mut _, 4) };
    cloaked == 0 && class_of(hwnd) != "Progman"
}

fn open_windows() -> Vec<HWND> {
    unsafe extern "system" fn each(hwnd: HWND, list: LPARAM) -> BOOL {
        if on_taskbar(hwnd) {
            unsafe { &mut *(list.0 as *mut Vec<HWND>) }.push(hwnd);
        }
        true.into()
    }
    let mut list: Vec<HWND> = Vec::new();
    let _ = unsafe { EnumWindows(Some(each), LPARAM(&mut list as *mut _ as isize)) };
    list
}

/// Which app a window belongs to. Remembered per window, since asking takes a few system calls.
fn key_of(hwnd: HWND, known: &mut HashMap<(isize, u32), Option<String>>) -> Option<String> {
    let pid = pid_of(hwnd);
    if pid == std::process::id() {
        return None;
    }
    known
        .entry((hwnd.0 as isize, pid))
        .or_insert_with(|| {
            let exe = crate::dev::exe_of(pid)?;
            if exe.file_name()?.eq_ignore_ascii_case("ApplicationFrameHost.exe") {
                return window_id(hwnd).filter(|id| is_aumid(id));
            }
            Some(package_id(pid).unwrap_or_else(|| exe.to_string_lossy().into_owned()))
        })
        .clone()
}

/// Windows (front to back) grouped by app. Apps keep the place they opened in, whatever is in front.
fn grouped(windows: Vec<(isize, String)>, before: &[Group]) -> Vec<Group> {
    let mut groups: Vec<Group> = before.iter().map(|g| Group { key: g.key.clone(), windows: vec![] }).collect();
    for (hwnd, key) in windows {
        match groups.iter_mut().find(|g| g.key.eq_ignore_ascii_case(&key)) {
            Some(g) => g.windows.push(hwnd),
            None => groups.push(Group { key, windows: vec![hwnd] }),
        }
    }
    groups.retain(|g| !g.windows.is_empty());
    groups
}

/// Name and icon of an app, kept for as long as linnotch runs.
fn look(key: &str) -> (String, Option<String>) {
    static LOOKS: Mutex<Option<HashMap<String, (String, Option<String>)>>> = Mutex::new(None);
    if let Some(found) = LOOKS.lock().unwrap().get_or_insert_default().get(key) {
        return found.clone();
    }
    let found = if is_aumid(key) {
        let (name, icon) = crate::openwith::app_look(key);
        // "Microsoft.WindowsTerminal_8wek...!App" -> "WindowsTerminal", when Windows has no name for it.
        (name.unwrap_or_else(|| key.split('_').next().and_then(|n| n.rsplit('.').next()).unwrap_or(key).to_string()), icon)
    } else {
        let explorer = Path::new(key).file_name().is_some_and(|n| n.eq_ignore_ascii_case("explorer.exe"));
        let link = Path::new(key).extension().is_some_and(|e| e.eq_ignore_ascii_case("lnk"));
        let name = if explorer { "File Explorer".into() } else if link { Path::new(key).file_stem().unwrap_or_default().to_string_lossy().into_owned() } else { crate::openwith::display_name(key, key) };
        (name, crate::openwith::path_image(key, false).or_else(|| crate::openwith::icon(key, 0)))
    };
    LOOKS.lock().unwrap().get_or_insert_default().insert(key.to_string(), found.clone());
    found
}

fn describe(key: &str, windows: usize, active: bool) -> DockApp {
    let (name, icon) = look(key);
    DockApp { key: key.to_string(), name, icon, windows, active }
}

/// Still open, and not minimised.
pub(crate) fn usable(hwnd: HWND) -> bool {
    unsafe { IsWindowVisible(hwnd).as_bool() && !IsIconic(hwnd).as_bool() }
}

/// The window in front, or the last one that was if that's the dock, the island or a part of the
/// taskbar. 0 if that one has been minimised since: then clicking its app must show it again.
fn in_front() -> isize {
    let front = crate::platform::foreground_window();
    let hwnd = HWND(front as *mut _);
    if pid_of(hwnd) != std::process::id() && !crate::winmenu::is_shell(&class_of(hwnd)) {
        return front;
    }
    let last = crate::platform::last_other_window();
    if usable(HWND(last as *mut _)) { last } else { 0 }
}

const TASKBAND: &str = r"Software\Microsoft\Windows\CurrentVersion\Explorer\Taskband";

/// The entries of the taskbar's pin list: each is a 0 byte, a length and a shell item id of that
/// length; 0xFF ends it. Undocumented, so anything that doesn't fit ends the list too.
fn pin_ids(mut list: &[u8]) -> Vec<Vec<u8>> {
    let mut ids = vec![];
    while let [0, a, b, c, d, rest @ ..] = list {
        let n = u32::from_le_bytes([*a, *b, *c, *d]) as usize;
        let Some(id) = rest.get(..n) else { break };
        if whole_id(id) {
            ids.push(id.to_vec());
        }
        list = &rest[n..];
    }
    ids
}

/// Whether a shell item id is complete: parts that each start with their size, then a size of 0.
/// Windows reads it without knowing where our bytes end, so this has to hold.
fn whole_id(mut id: &[u8]) -> bool {
    while let [a, b, ..] = id {
        match u16::from_le_bytes([*a, *b]) as usize {
            0 => return true,
            1 => return false,
            n => match id.get(n..) {
                Some(rest) => id = rest,
                None => return false,
            },
        }
    }
    false
}

/// The app behind a pinned shell item: a shortcut's target, or a Store app's id.
fn pin_of(id: &[u8]) -> Option<Pin> {
    use windows::Win32::System::Com::CoTaskMemFree;
    use windows::Win32::UI::Shell::{IShellItem, SHCreateItemFromIDList, SIGDN_DESKTOPABSOLUTEPARSING};
    let name = unsafe {
        let item: IShellItem = SHCreateItemFromIDList(id.as_ptr().cast()).ok()?;
        let name = item.GetDisplayName(SIGDN_DESKTOPABSOLUTEPARSING).ok()?;
        let text = name.to_string().ok();
        CoTaskMemFree(Some(name.0 as _));
        text?
    };
    let path = Path::new(&name);
    if path.is_absolute() {
        let is = |ext: &str| path.extension().is_some_and(|e| e.eq_ignore_ascii_case(ext));
        if !path.is_file() {
            return None; // the app is gone
        }
        if !is("lnk") {
            return is("exe").then_some(Pin { key: name, link: None });
        }
        let key = match crate::focus::shortcut_target(&name) {
            Some(exe) if Path::new(&exe).is_file() => exe,
            // It points to a shell folder rather than a program. The file has this name in every language.
            _ if path.file_name().is_some_and(|n| n.eq_ignore_ascii_case("File Explorer.lnk")) => return Some(Pin { key: explorer_exe(), link: None }),
            _ => name.clone(),
        };
        return Some(Pin { key, link: Some(name) });
    }
    // "Family_hash!App", with or without the apps folder in front.
    let id = name.rsplit('\\').next().unwrap_or(&name);
    is_aumid(id).then(|| Pin { key: id.to_string(), link: None })
}

fn explorer_exe() -> String {
    format!(r"{}\explorer.exe", std::env::var("SystemRoot").unwrap_or_else(|_| r"C:\Windows".into()))
}

fn user_setting(key: &str, name: &str) -> Option<u32> {
    winreg::RegKey::predef(winreg::enums::HKEY_CURRENT_USER).open_subkey(key).and_then(|k| k.get_value(name)).ok()
}

/// The raw settings behind `Taskbar`, cheap to compare: they rarely change.
fn taskbar_setup() -> (Vec<u8>, bool, bool) {
    let pins = winreg::RegKey::predef(winreg::enums::HKEY_CURRENT_USER).open_subkey(TASKBAND).and_then(|k| k.get_raw_value("Favorites"));
    // Both buttons are there until they're turned off.
    let search = user_setting(r"Software\Microsoft\Windows\CurrentVersion\Search", "SearchboxTaskbarMode") != Some(0);
    let tasks = user_setting(r"Software\Microsoft\Windows\CurrentVersion\Explorer\Advanced", "ShowTaskViewButton") != Some(0);
    (pins.map(|v| v.bytes.into_owned()).unwrap_or_default(), search, tasks)
}

fn pinned(list: &[u8]) -> Vec<Pin> {
    let mut pins: Vec<Pin> = vec![];
    for pin in pin_ids(list).iter().filter_map(|id| pin_of(id)) {
        if !pins.iter().any(|p| p.key.eq_ignore_ascii_case(&pin.key)) {
            pins.push(pin);
        }
    }
    if pins.is_empty() {
        pins.push(Pin { key: explorer_exe(), link: None });
    }
    pins
}

/// What the tray shows besides volume and battery, which the island already reports.
#[derive(Serialize, Clone, PartialEq, Default)]
struct Status {
    /// "wifi", "wired" or "none".
    network: &'static str,
    /// Wi-Fi signal, 0 to 4.
    bars: u8,
}

fn network() -> (&'static str, u8) {
    use windows::Networking::Connectivity::NetworkInformation;
    let Ok(profile) = NetworkInformation::GetInternetConnectionProfile() else { return ("none", 0) };
    if profile.IsWlanConnectionProfile().unwrap_or(false) {
        // 0 to 5; the taskbar's own icon has four steps.
        let bars = profile.GetSignalBars().and_then(|b| b.Value()).unwrap_or(4);
        return ("wifi", bars.min(4));
    }
    ("wired", 4)
}

fn status() -> Status {
    let (network, bars) = network();
    Status { network, bars }
}

/// Keeps the list of open apps current, and tells the page ("dock-apps") when it changes.
fn watch_apps(app: AppHandle, run: u64) {
    thread::spawn(move || {
        let _ = unsafe { CoInitializeEx(None, COINIT_APARTMENTTHREADED) }; // for window_id
        let mut known = HashMap::new();
        let mut last: Vec<(String, usize, bool)> = vec![];
        let mut tick = 0u32;
        let mut told = Status::default();
        let mut setup = None;
        while RUN.load(Relaxed) == run {
            if REFRESH.swap(false, Relaxed) {
                tick = 0;
            }
            if tick % 3 == 0 {
                let now = taskbar_setup();
                let changed = setup.as_ref() != Some(&now);
                if changed {
                    *PINS.lock().unwrap() = pinned(&now.0);
                }
                if changed || tick == 0 {
                    let pins = PINS.lock().unwrap().clone();
                    let bar = Taskbar { pins: pins.iter().map(|p| describe(&p.key, 0, false)).collect(), search: now.1, tasks: now.2 };
                    let _ = app.emit_to(LABEL, "dock-taskbar", bar);
                }
                setup = Some(now);
            }
            let windows: Vec<(isize, String)> = open_windows().into_iter().filter_map(|h| Some((h.0 as isize, key_of(h, &mut known)?))).collect();
            known.retain(|(h, _), _| unsafe { IsWindow(Some(HWND(*h as *mut _))) }.as_bool());
            let front = in_front();
            let groups = grouped(windows, &APPS.lock().unwrap());
            *APPS.lock().unwrap() = groups.clone();
            let now: Vec<_> = groups.iter().map(|g| (g.key.clone(), g.windows.len(), g.windows.contains(&front))).collect();
            // Also every few seconds, for a page that has just (re)loaded.
            if now != last || tick % 12 == 0 {
                let list: Vec<DockApp> = now.iter().map(|(key, n, active)| describe(key, *n, *active)).collect();
                let _ = app.emit_to(LABEL, "dock-apps", list);
                last = now;
            }
            if tick % 3 == 0 {
                let now = status();
                if now != told || tick % 12 == 0 {
                    let _ = app.emit_to(LABEL, "dock-status", &now);
                    told = now;
                }
            }
            tick = tick.wrapping_add(1);
            thread::sleep(Duration::from_millis(350));
        }
    });
}

/// The dock on the main monitor's bottom edge: position, size and scale.
fn placement(window: &WebviewWindow) -> Option<(PhysicalPosition<i32>, PhysicalSize<u32>, f64)> {
    let m = window.primary_monitor().ok()??;
    let height = (HEIGHT * m.scale_factor()).round() as u32;
    let top = m.position().y + m.size().height as i32 - height as i32;
    Some((PhysicalPosition::new(m.position().x, top), PhysicalSize::new(m.size().width, height), m.scale_factor()))
}

/// Where the apps and the tray are on screen, for their sizes in logical px.
fn areas(at: PhysicalPosition<i32>, size: PhysicalSize<u32>, scale: f64, [apps, tray]: [(f64, f64); 2]) -> [RECT; 2] {
    let px = |(w, h): (f64, f64)| ((w * scale) as i32, (h * scale) as i32);
    let (middle, right, bottom) = (at.x + size.width as i32 / 2, at.x + size.width as i32, at.y + size.height as i32);
    let ((aw, ah), (tw, th)) = (px(apps), px(tray));
    [
        RECT { left: middle - aw / 2, top: bottom - ah, right: middle + aw / 2, bottom },
        RECT { left: right - tw, top: bottom - th, right, bottom },
    ]
}

fn inside(p: POINT, r: RECT) -> bool {
    (r.left..=r.right).contains(&p.x) && (r.top..=r.bottom).contains(&p.y)
}

fn overlap(a: RECT, b: RECT) -> bool {
    a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom
}

/// Where the page's own menu is, down to the bottom edge so the mouse can get there from its tile.
fn panel_area(at: PhysicalPosition<i32>, size: PhysicalSize<u32>, scale: f64, panel: Option<(f64, f64, f64)>) -> Option<RECT> {
    let (x, w, h) = panel?;
    let (x, bottom) = (at.x + (x * scale) as i32, at.y + size.height as i32);
    let half = (w * scale / 2.0) as i32;
    Some(RECT { left: x - half, top: bottom - (h * scale) as i32, right: x + half, bottom })
}

/// Whether the window in front needs the dock's place.
fn covered(areas: [RECT; 2]) -> bool {
    let front = HWND(in_front() as *mut _);
    if front.0.is_null() || !unsafe { IsWindowVisible(front) }.as_bool() || unsafe { IsIconic(front) }.as_bool() {
        return false;
    }
    if matches!(class_of(front).as_str(), "Progman" | "WorkerW" | "Shell_TrayWnd" | "Shell_SecondaryTrayWnd") {
        return false;
    }
    let mut r = RECT::default();
    unsafe { GetWindowRect(front, &mut r) }.is_ok() && areas.iter().any(|a| overlap(r, *a))
}

/// Follows the cursor (a click-through window gets no mouse events, like the island), hides and
/// shows the dock, and keeps the taskbar hidden for as long as the page is alive.
fn watch(app: AppHandle, window: WebviewWindow, hwnd: isize, run: u64) {
    thread::spawn(move || {
        let Some((mut at, mut size, mut scale)) = placement(&window) else { return off(&app, Some("no main monitor")) };
        let (mut through, mut hidden, mut was_over) = (true, false, false);
        let (mut blocked, mut fullscreen, mut edge) = (false, false, 0);
        // Called back from the bottom edge: stays until the cursor has been away for a moment.
        let mut called: Option<Instant> = None;
        let mut peek: Option<(Instant, Instant)> = None;
        let mut foreground = 0isize;
        crate::platform::set_click_through(hwnd, true);
        for tick in 0u32.. {
            if RUN.load(Relaxed) != run {
                return;
            }
            let hit = *HIT.lock().unwrap();
            let drawn = areas(at, size, scale, hit);
            let mut cursor = POINT::default();
            let _ = unsafe { GetCursorPos(&mut cursor) };
            let down = crate::platform::left_button_held();
            let pressed = crate::platform::mouse_pressed();
            let panel = panel_area(at, size, scale, *PANEL.lock().unwrap());
            let on_dock = |p: POINT| drawn.iter().chain(&panel).any(|a| inside(p, *a));

            if tick % 6 == 0 {
                fullscreen = crate::platform::fullscreen_app_running();
                blocked = covered(drawn);
            }
            if tick % 9 == 0 && READY.load(Relaxed) && !PEEK.load(Relaxed) {
                crate::taskbar::keep_hidden();
            }
            if tick % 30 == 29 && MISSED.fetch_add(1, Relaxed) > MAX_MISSED {
                return off(&app, Some("The dock stopped responding, so the Windows taskbar is back."));
            }
            // The screen changed: move along. Twice, because Windows may shift the window itself.
            if tick % 30 == 0 && let Some(now) = placement(&window) {
                if now != (at, size, scale) || tick == 0 || tick == 30 {
                    (at, size, scale) = now;
                    let _ = window.set_size(size);
                    let _ = window.set_position(at);
                }
            }

            // The Windows taskbar, for its tray icons: until the cursor has left the bottom of the screen.
            if PEEK.load(Relaxed) {
                let (started, near) = peek.get_or_insert_with(|| (Instant::now(), Instant::now()));
                if down || cursor.y > at.y + size.height as i32 - (420.0 * scale) as i32 {
                    *near = Instant::now();
                }
                if started.elapsed() > Duration::from_secs(4) && near.elapsed() > Duration::from_millis(1500) {
                    PEEK.store(false, Relaxed);
                }
            } else {
                peek = None;
            }

            let over = !hidden && hit[0].0 > 0.0 && on_dock(cursor);
            // A short stay at the edge, so passing by doesn't bring it up.
            let at_edge = !down && drawn.iter().any(|a| cursor.y >= a.bottom - 2 && inside(cursor, *a));
            edge = if at_edge { edge + 1 } else { 0 };
            // An open menu (or Start) keeps the dock, wherever the mouse is.
            let start_open = class_of(HWND(foreground as *mut _)) == crate::winmenu::CORE;
            if over || edge > 4 || panel.is_some() || crate::winmenu::is_open() || (!hidden && start_open) {
                called = Some(Instant::now());
            }
            let stays = called.is_some_and(|t| t.elapsed() < Duration::from_millis(500));
            let now_hidden = PEEK.load(Relaxed) || fullscreen || (blocked && !stays);
            if now_hidden != hidden || tick % 30 == 0 {
                hidden = now_hidden;
                let _ = app.emit_to(LABEL, "dock-hidden", hidden);
            }
            let over = over && !hidden;
            if over != was_over {
                was_over = over;
                let _ = app.emit_to(LABEL, "dock-over", over);
            }
            // Set again every second: creating, sizing and moving the window makes tao rewrite its
            // styles, and a dock that lost this would block clicks on everything above it.
            if through == over || tick % 30 == 3 {
                through = !over;
                crate::platform::hide_from_alt_tab(hwnd);
                crate::platform::set_click_through(hwnd, through);
            }
            let now = crate::platform::foreground_window();
            let ours = pid_of(HWND(now as *mut _)) == std::process::id();
            if crate::winmenu::is_shell(&class_of(HWND(now as *mut _))) {
                *SHELL_SEEN.lock().unwrap() = Some(Instant::now());
            }
            // The page's own menu closes like any other: a click elsewhere, or another window in front.
            if panel.is_some() && ((pressed && !on_dock(cursor)) || (now != foreground && !ours)) {
                let _ = app.emit_to(LABEL, "dock-dismiss", ());
            }
            if !fullscreen && !down && now != hwnd && (now != foreground || tick % 30 == 0) {
                crate::platform::keep_on_top(hwnd);
            }
            foreground = now;
            thread::sleep(Duration::from_millis(33));
        }
    });
}

/// Turns the dock on (its window, then without the taskbar) or off.
#[tauri::command]
pub async fn dock_set(app: AppHandle, on: bool) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || if on { turn_on(app) } else { off(&app, None); Ok(()) }).await.map_err(|e| e.to_string())?
}

fn turn_on(app: AppHandle) -> Result<(), String> {
    let _one = SWITCH.lock().unwrap();
    if RUN.load(Relaxed) != 0 {
        return Ok(());
    }
    // The previous one may still be closing.
    for _ in 0..20 {
        if app.get_webview_window(LABEL).is_none() {
            break;
        }
        thread::sleep(Duration::from_millis(50));
    }
    static NEXT: AtomicU64 = AtomicU64::new(1);
    let run = NEXT.fetch_add(1, Relaxed);
    READY.store(false, Relaxed);
    PEEK.store(false, Relaxed);
    MISSED.store(0, Relaxed);
    *HIT.lock().unwrap() = [(0.0, 0.0); 2];
    *PANEL.lock().unwrap() = None;
    // Visible from the start and focusable, for the same reasons as the island (docs/ARCHITECTURE.md).
    // The same browser arguments too: windows sharing one profile must agree on them.
    let args = app.config().app.windows.first().and_then(|w| w.additional_browser_args.clone()).unwrap_or_default();
    let window = WebviewWindowBuilder::new(&app, LABEL, WebviewUrl::App("index.html".into()))
        .title("linnotch dock")
        .inner_size(800.0, HEIGHT)
        .transparent(true)
        .decorations(false)
        .shadow(false)
        .resizable(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .focused(false)
        .additional_browser_args(&args)
        .build()
        .map_err(|e| e.to_string())?;
    let hwnd = window.hwnd().map_err(|e| e.to_string())?.0 as isize;
    if let Some((at, size, _)) = placement(&window) {
        let _ = window.set_size(size);
        let _ = window.set_position(at);
    }
    crate::platform::hide_from_alt_tab(hwnd);
    RUN.store(run, Relaxed);
    watch_apps(app.clone(), run);
    watch(app, window, hwnd, run);
    Ok(())
}

/// Closes the dock and brings the taskbar back. `why` is for the user, when it wasn't them.
fn off(app: &AppHandle, why: Option<&str>) {
    let _one = SWITCH.lock().unwrap();
    RUN.store(0, Relaxed);
    READY.store(false, Relaxed);
    crate::taskbar::restore();
    if let Some(window) = app.get_webview_window(LABEL) {
        let _ = window.destroy();
    }
    let _ = app.emit("dock-off", why);
}

/// The page draws and is alive: called when it starts and every second after. The first time, the
/// taskbar goes; until then both show, so there's never neither.
#[tauri::command]
pub async fn dock_alive(app: AppHandle) {
    MISSED.store(0, Relaxed);
    let _ = tauri::async_runtime::spawn_blocking(move || {
        let failed = {
            let _one = SWITCH.lock().unwrap();
            if RUN.load(Relaxed) == 0 || READY.load(Relaxed) {
                return;
            }
            let hidden = crate::taskbar::hide();
            READY.store(hidden.is_ok(), Relaxed);
            hidden.err()
        };
        if let Some(e) = failed {
            off(&app, Some(&e));
        }
    })
    .await;
}

/// The size of the apps or the tray as drawn, so clicks beside them go to what's underneath.
#[tauri::command]
pub fn dock_size(tray: bool, width: f64, height: f64) {
    HIT.lock().unwrap()[tray as usize] = (width, height.min(HEIGHT));
}

/// The page's own menu or previews: middle, width and height, or nothing when closed.
#[tauri::command]
pub fn dock_panel(area: Option<(f64, f64, f64)>) {
    *PANEL.lock().unwrap() = area.map(|(x, w, h)| (x, w, h.min(HEIGHT)));
}

/// The page is listening: send it everything now.
#[tauri::command]
pub fn dock_refresh() {
    REFRESH.store(true, Relaxed);
}

fn windows_of(key: &str) -> Vec<isize> {
    APPS.lock().unwrap().iter().find(|g| g.key.eq_ignore_ascii_case(key)).map(|g| g.windows.clone()).unwrap_or_default()
}

/// Opens an app, or another window of it.
#[tauri::command]
pub async fn dock_open(key: String) -> Result<(), String> {
    if is_aumid(&key) {
        return crate::system::open_app(key);
    }
    let link = PINS.lock().unwrap().iter().find(|p| p.key.eq_ignore_ascii_case(&key)).and_then(|p| p.link.clone());
    if let Some(link) = link.filter(|l| Path::new(l).is_file()) {
        return crate::platform::explorer(link);
    }
    let path = Path::new(&key);
    if !path.is_absolute() || !path.is_file() || !path.extension().is_some_and(|e| e.eq_ignore_ascii_case("exe")) {
        return Err("That app was moved or removed.".into());
    }
    crate::platform::explorer(&key)
}

/// What a click on `windows` (last used first) does while `front` is in front.
#[derive(Debug, PartialEq)]
enum Click {
    Open,
    Show(isize),
    Minimise(isize),
}

fn click(windows: &[isize], front: isize) -> Click {
    match windows {
        [] => Click::Open,
        [only] if *only == front => Click::Minimise(*only),
        // Several, one of them in front: on to the one used longest ago, so clicking goes round them all.
        [.., last] if windows.contains(&front) => Click::Show(*last),
        [first, ..] => Click::Show(*first),
    }
}

/// A click on an app: opens it, brings it to the front, or minimises it if it's there already.
#[tauri::command]
pub async fn dock_click(key: String) -> Result<(), String> {
    let windows = windows_of(&key);
    match click(&windows, in_front()) {
        Click::Open => return dock_open(key).await,
        Click::Minimise(h) => {
            let _ = unsafe { ShowWindowAsync(HWND(h as *mut _), SW_MINIMIZE) };
            // The dock has the keyboard now; the next window should, as when minimising from a title bar.
            wait_for(|| unsafe { IsIconic(HWND(h as *mut _)) }.as_bool());
            if let Some(next) = open_windows().into_iter().find(|w| w.0 as isize != h && usable(*w) && pid_of(*w) != std::process::id()) {
                crate::platform::focus(next.0 as isize);
            }
        }
        Click::Show(h) => show(HWND(h as *mut _)),
    }
    Ok(())
}

/// Waits for another program to do as it was asked, but not for long.
fn wait_for(done: impl Fn() -> bool) {
    for _ in 0..40 {
        if done() {
            return;
        }
        thread::sleep(Duration::from_millis(10));
    }
}

fn show(hwnd: HWND) {
    unsafe {
        if IsIconic(hwnd).as_bool() {
            let _ = ShowWindowAsync(hwnd, SW_RESTORE);
            wait_for(|| !IsIconic(hwnd).as_bool());
        }
        // Its open dialog, if it has one: the window itself wouldn't take the keyboard.
        crate::platform::focus(GetLastActivePopup(hwnd).0 as isize);
    }
}

/// Shows one window of an app (from its previews).
#[tauri::command]
pub async fn dock_show(key: String, window: isize) {
    if windows_of(&key).contains(&window) {
        show(HWND(window as *mut _));
    }
}

/// Closes one window of an app, as its X would.
#[tauri::command]
pub fn dock_shut(key: String, window: isize) {
    if windows_of(&key).contains(&window) {
        let _ = unsafe { PostMessageW(Some(HWND(window as *mut _)), WM_CLOSE, WPARAM(0), LPARAM(0)) };
    }
}

/// An open window of an app, for its preview.
#[derive(Serialize)]
pub struct Preview {
    window: isize,
    title: String,
    /// What it looks like; for a minimised one, what it did when last seen here.
    image: Option<String>,
}

/// An app's windows with a small picture of each.
#[tauri::command]
pub async fn dock_windows(key: String) -> Vec<Preview> {
    static SEEN: Mutex<Option<HashMap<isize, String>>> = Mutex::new(None);
    let mut windows = windows_of(&key);
    windows.sort_unstable(); // the same order every time
    let look = |h: isize| {
        let hwnd = HWND(h as *mut _);
        let mut title = [0u16; 200];
        let n = unsafe { GetWindowTextW(hwnd, &mut title) } as usize;
        let fresh = picture(hwnd);
        let mut seen = SEEN.lock().unwrap();
        let seen = seen.get_or_insert_default();
        seen.retain(|h, _| unsafe { IsWindow(Some(HWND(*h as *mut _))) }.as_bool());
        if let Some(image) = fresh {
            seen.insert(h, image);
        }
        Preview { window: h, title: String::from_utf16_lossy(&title[..n]), image: seen.get(&h).cloned() }
    };
    tauri::async_runtime::spawn_blocking(move || windows.into_iter().take(12).map(look).collect()).await.unwrap_or_default()
}

/// A window drawn small, as a PNG data: URL.
fn picture(hwnd: HWND) -> Option<String> {
    use windows::Win32::Graphics::Gdi::{
        CreateCompatibleBitmap, CreateCompatibleDC, DeleteDC, DeleteObject, GetDC, HALFTONE, ReleaseDC, SRCCOPY, SelectObject, SetStretchBltMode, StretchBlt,
    };
    use windows::Win32::Storage::Xps::{PRINT_WINDOW_FLAGS, PrintWindow};
    const FULL_CONTENT: PRINT_WINDOW_FLAGS = PRINT_WINDOW_FLAGS(2); // also what the graphics card draws
    const WIDEST: (i32, i32) = (320, 200);
    // A stuck window would get us stuck too.
    if !usable(hwnd) || unsafe { IsHungAppWindow(hwnd) }.as_bool() {
        return None;
    }
    let mut r = RECT::default();
    unsafe { GetWindowRect(hwnd, &mut r) }.ok()?;
    let (w, h) = (r.right - r.left, r.bottom - r.top);
    if w <= 0 || h <= 0 {
        return None;
    }
    let shrink = (WIDEST.0 as f64 / w as f64).min(WIDEST.1 as f64 / h as f64).min(1.0);
    let (sw, sh) = (((w as f64 * shrink) as i32).max(1), ((h as f64 * shrink) as i32).max(1));
    unsafe {
        let screen = GetDC(None);
        let (full, small) = (CreateCompatibleDC(Some(screen)), CreateCompatibleDC(Some(screen)));
        let (big, little) = (CreateCompatibleBitmap(screen, w, h), CreateCompatibleBitmap(screen, sw, sh));
        let (old_full, old_small) = (SelectObject(full, big.into()), SelectObject(small, little.into()));
        let drawn = PrintWindow(hwnd, full, FULL_CONTENT).as_bool();
        SetStretchBltMode(small, HALFTONE);
        let drawn = drawn && StretchBlt(small, 0, 0, sw, sh, Some(full), 0, 0, w, h, SRCCOPY).as_bool();
        SelectObject(full, old_full);
        SelectObject(small, old_small);
        let png = if drawn { crate::openwith::bitmap_png(little, false) } else { None };
        let _ = (DeleteObject(big.into()), DeleteObject(little.into()), DeleteDC(full), DeleteDC(small));
        ReleaseDC(None, screen);
        png
    }
}

/// Opens one of Windows' own menus above the tile at `x` (logical px): an app's jump list, the menu
/// of Start, network, volume, battery or clock, or the hidden tray icons. Err if Windows hasn't got it.
#[tauri::command]
pub async fn dock_menu(app: AppHandle, target: String, key: Option<String>, x: f64) -> Result<(), String> {
    use crate::winmenu::Target;
    let window = app.get_webview_window(LABEL).ok_or("the dock is off")?;
    let (at, size, scale) = placement(&window).ok_or("no main monitor")?;
    let key = key.unwrap_or_default();
    // The arrow closes its panel too. The click has just taken the panel away by itself.
    if target == "hidden" && closes_flyout("hidden") {
        return Ok(());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let target = match target.as_str() {
            "app" => Target::App(taskbar_ids(&key)),
            "start" => Target::Start,
            "network" => Target::Network,
            "volume" => Target::Volume,
            "battery" => Target::Battery,
            "clock" => Target::Clock,
            "hidden" => Target::Hidden,
            _ => return Err("unknown menu".into()),
        };
        let tall = HIT.lock().unwrap()[1].1.max(48.0);
        let bottom = at.y + size.height as i32 - (tall * scale) as i32;
        crate::winmenu::open(target, at.x + (x * scale) as i32, bottom, at.x + size.width as i32)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Whether this click is on the button of what's open now, so it only has to close. By the time it
/// arrives, the click has closed it: Windows' panels go when something else gets the keyboard.
fn closes_flyout(action: &str) -> bool {
    let open = SHELL_SEEN.lock().unwrap().is_some_and(|t| t.elapsed() < Duration::from_millis(350));
    let mut last = FLYOUT.lock().unwrap();
    let closes = open && *last == action;
    *last = if closes { String::new() } else { action.to_string() };
    closes
}

/// Asks every window of an app to close, as its X would: it can still ask to save.
#[tauri::command]
pub fn dock_close(key: String) {
    for h in windows_of(&key) {
        let _ = unsafe { PostMessageW(Some(HWND(h as *mut _)), WM_CLOSE, WPARAM(0), LPARAM(0)) };
    }
}

/// The parts of Windows the dock's buttons open, through the shortcuts Windows has for them.
#[tauri::command]
pub fn dock_key(action: String) -> Result<(), String> {
    use windows::Win32::UI::Input::KeyboardAndMouse::{VIRTUAL_KEY, VK_CONTROL, VK_ESCAPE, VK_LWIN, VK_SHIFT, VK_TAB, VK_VOLUME_DOWN, VK_VOLUME_UP};
    let letter = |c: u8| VIRTUAL_KEY(c as u16);
    if matches!(action.as_str(), "start" | "search" | "settings" | "calendar") && closes_flyout(&action) {
        return Ok(());
    }
    match action.as_str() {
        "start" => crate::platform::press(&[VK_LWIN]),
        "search" => crate::platform::press(&[VK_LWIN, letter(b'S')]),
        "tasks" => crate::platform::press(&[VK_LWIN, VK_TAB]),
        "settings" => crate::platform::press(&[VK_LWIN, letter(b'A')]),
        "calendar" => crate::platform::press(&[VK_LWIN, letter(b'N')]),
        "task-manager" => crate::platform::press(&[VK_CONTROL, VK_SHIFT, VK_ESCAPE]),
        "taskbar-settings" => crate::platform::explorer("ms-settings:taskbar"),
        "louder" => crate::platform::press(&[VK_VOLUME_UP]),
        "quieter" => crate::platform::press(&[VK_VOLUME_DOWN]),
        _ => Err("unknown action".into()),
    }
}

/// Shows the Windows taskbar for a moment, with its tray icons (Win+B is what puts it on screen
/// when it hides itself).
#[tauri::command]
pub async fn dock_taskbar() -> Result<(), String> {
    use windows::Win32::UI::Input::KeyboardAndMouse::{VIRTUAL_KEY, VK_LWIN};
    PEEK.store(true, Relaxed);
    crate::taskbar::peek();
    thread::sleep(Duration::from_millis(150));
    crate::platform::press(&[VK_LWIN, VIRTUAL_KEY(b'B' as u16)])
}

const BIN: &str = "shell:RecycleBinFolder";

/// The Recycle Bin's icon, which shows whether it's empty.
#[tauri::command]
pub async fn dock_bin_icon() -> Option<String> {
    crate::openwith::path_image(BIN, false)
}

#[tauri::command]
pub fn dock_bin_open() -> Result<(), String> {
    crate::platform::explorer(BIN)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn apps_keep_their_place_whatever_is_in_front() {
        let w = |list: &[(isize, &str)]| list.iter().map(|(h, k)| (*h, k.to_string())).collect::<Vec<_>>();
        let first = grouped(w(&[(1, r"C:\a.exe"), (2, r"C:\b.exe")]), &[]);
        let then = grouped(w(&[(2, r"C:\B.exe"), (3, r"C:\c.exe"), (1, r"C:\a.exe"), (4, r"C:\b.exe")]), &first);
        let seen: Vec<_> = then.iter().map(|g| (g.key.as_str(), g.windows.clone())).collect();
        assert_eq!(seen, [(r"C:\a.exe", vec![1]), (r"C:\b.exe", vec![2, 4]), (r"C:\c.exe", vec![3])]);
        assert_eq!(grouped(w(&[(3, r"C:\c.exe")]), &then).len(), 1, "closed apps go");
    }

    #[test]
    fn a_click_opens_shows_or_minimises() {
        assert_eq!(click(&[], 9), Click::Open);
        assert_eq!(click(&[1], 9), Click::Show(1));
        assert_eq!(click(&[1], 1), Click::Minimise(1));
        assert_eq!(click(&[1, 2, 3], 1), Click::Show(3), "goes round an app's windows");
        assert_eq!(click(&[1, 2], 9), Click::Show(1), "the last used one first");
    }

    #[test]
    fn the_dock_sits_on_the_bottom_edge() {
        let panel = panel_area(PhysicalPosition::new(0, 655), PhysicalSize::new(1920, 425), 1.25, Some((100.0, 80.0, 200.0))).unwrap();
        assert_eq!((panel.left, panel.top, panel.right, panel.bottom), (75, 830, 175, 1080));
        let [r, tray] = areas(PhysicalPosition::new(0, 655), PhysicalSize::new(1920, 425), 1.25, [(400.0, 80.0), (200.0, 40.0)]);
        assert_eq!((tray.left, tray.top, tray.right, tray.bottom), (1670, 1030, 1920, 1080), "in the right corner");
        assert_eq!((r.left, r.top, r.right, r.bottom), (710, 980, 1210, 1080));
        assert!(inside(POINT { x: 960, y: 1079 }, r) && !inside(POINT { x: 960, y: 900 }, r));
        assert!(overlap(r, RECT { left: 0, top: 0, right: 1920, bottom: 1080 }));
        assert!(!overlap(r, RECT { left: 0, top: 0, right: 1920, bottom: 980 }), "a window that ends above it is fine");
    }

    #[test]
    fn knows_the_network() {
        assert!(["wifi", "wired", "none"].contains(&network().0));
    }

    #[test]
    fn only_real_apps_open() {
        let open = |k: &str| tauri::async_runtime::block_on(dock_open(k.into()));
        assert!(open(r"C:\Windows\win.ini").is_err());
        assert!(open("calc.exe").is_err());
        assert!(open("https://example.com/a!b").is_err());
        assert!(is_aumid("Microsoft.WindowsTerminal_8wekyb3d8bbwe!App") && !is_aumid(r"C:\a!b.exe"));
    }

    #[test]
    fn reads_the_taskbars_pins() {
        use windows::Win32::UI::Shell::{ILCreateFromPathW, ILFree, ILGetSize};
        let pins = crate::openwith::sta(|| {
            let entry = |name: &str| unsafe {
                let id = ILCreateFromPathW(&windows::core::HSTRING::from(name));
                let bytes = std::slice::from_raw_parts(id.cast::<u8>(), ILGetSize(Some(id)) as usize).to_vec();
                ILFree(Some(id));
                [&[0u8][..], &(bytes.len() as u32).to_le_bytes(), &bytes].concat()
            };
            let (notepad, explorer) = (entry(r"C:\Windows\notepad.exe"), entry(r"C:\Windows\explorer.exe"));
            let list = [notepad.clone(), explorer, notepad.clone(), vec![0xff]].concat();
            // Cut off anywhere, it reads what's whole and no further.
            for end in 0..list.len() {
                assert!(pin_ids(&list[..end]).len() <= 3);
            }
            (pinned(&list), pinned(b"\0\xff\xff\xff\xffjunk"))
        });
        let keys: Vec<_> = pins.0.iter().map(|p| p.key.to_lowercase()).collect();
        assert_eq!(keys, [r"c:\windows\notepad.exe", r"c:\windows\explorer.exe"], "in order, once each");
        assert!(pins.1.len() == 1 && pins.1[0].key.ends_with("explorer.exe"), "never an empty dock");
        assert!(!whole_id(&[]) && !whole_id(&[4, 0, 1, 1]) && !whole_id(&[1, 0]) && whole_id(&[4, 0, 1, 1, 0, 0]));
    }

    #[test]
    fn finds_file_explorer_and_the_recycle_bin() {
        let explorer = describe(&explorer_exe(), 0, false);
        assert!(explorer.name == "File Explorer" && explorer.icon.is_some());
        assert!(tauri::async_runtime::block_on(dock_bin_icon()).is_some());
        assert!(open_windows().iter().all(|h| !h.is_invalid()));
    }
}
