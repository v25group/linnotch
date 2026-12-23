//! Windows' own taskbar menus for the desktop dock: the jump list of an app, the menus of Start,
//! network, volume, battery and clock, and the panel with other apps' tray icons.
//!
//! The taskbar is hidden while the dock is on, but Explorer keeps it running. Its buttons can be
//! pressed through UI Automation (what screen readers use), and the menus then open by themselves,
//! without the bar. Menus appear above the button they belong to, so the hidden bar is first moved
//! to where that button is over the dock's tile, and put back when the menu closes.
//!
//! None of this is a documented contract. When a button isn't found, `open` says so and the dock
//! falls back to a small menu of its own.

use std::sync::Mutex;
use std::sync::atomic::{AtomicIsize, AtomicU32, Ordering::Relaxed};
use std::thread;
use std::time::{Duration, Instant};

use windows::Win32::Foundation::{HWND, LPARAM, RECT};
use windows::Win32::Graphics::Dwm::{DWMWA_CLOAKED, DwmGetWindowAttribute};
use windows::Win32::System::Com::{CLSCTX_INPROC_SERVER, COINIT_MULTITHREADED, CoCreateInstance, CoInitializeEx};
use windows::Win32::System::Variant::VARIANT;
use windows::Win32::UI::Accessibility::{
    CUIAutomation, IUIAutomation, IUIAutomationElement, IUIAutomationElement3, IUIAutomationInvokePattern, TreeScope_Descendants, UIA_ControlTypePropertyId, UIA_InvokePatternId,
    UIA_MenuItemControlTypeId,
};
use windows::Win32::UI::WindowsAndMessaging::{
    EnumWindows, FindWindowExW, GetSystemMetrics, GetWindowRect, SM_CYSCREEN, IsWindowVisible, SWP_NOACTIVATE, SWP_NOSENDCHANGING, SWP_NOSIZE, SWP_NOZORDER, SetWindowPos,
};
use windows::core::{BOOL, BSTR, Interface, w};

/// The menu that's open now; 0 if none. The dock stays for as long as it is.
static OPEN: AtomicIsize = AtomicIsize::new(0);
/// One menu at a time: they share the bar.
static ONE: Mutex<()> = Mutex::new(());

/// Menus asked for while another is still open.
static WAITING: AtomicU32 = AtomicU32::new(0);

const POPUP: &str = "Xaml_WindowedPopupClass";
const TRAY_PANEL: &str = "TopLevelWindowForOverflowXamlIsland";
pub const CORE: &str = "Windows.UI.Core.CoreWindow";

#[derive(Clone, Debug, PartialEq)]
pub enum Target {
    /// An app, by the ids the taskbar may know it under, the likeliest first.
    App(Vec<String>),
    Start,
    Network,
    Volume,
    Battery,
    Clock,
    /// The panel with the hidden tray icons.
    Hidden,
}

/// A button on the taskbar, as UI Automation describes it.
#[derive(Clone, Debug, Default, PartialEq)]
struct Button {
    class: String,
    id: String,
    name: String,
}

pub fn is_open() -> bool {
    OPEN.load(Relaxed) != 0
}

/// Windows that belong to the taskbar and Start rather than to an app.
pub fn is_shell(class: &str) -> bool {
    matches!(class, POPUP | TRAY_PANEL | CORE | "Shell_TrayWnd" | "Shell_SecondaryTrayWnd" | "XamlExplorerHostIslandWindow")
}

fn text(s: windows::core::Result<BSTR>) -> String {
    String::from_utf16_lossy(&s.unwrap_or_default()).trim().to_string()
}

/// The taskbar's buttons, left to right. Only on a thread with COM.
fn buttons() -> windows::core::Result<Vec<(Button, IUIAutomationElement)>> {
    let bar = crate::taskbar::window().ok_or_else(windows::core::Error::empty)?;
    unsafe {
        let automation: IUIAutomation = CoCreateInstance(&CUIAutomation, None, CLSCTX_INPROC_SERVER)?;
        // Asked through the bar itself it finds nothing while hidden; through this child it does.
        let inner = FindWindowExW(Some(bar), None, w!("Windows.UI.Composition.DesktopWindowContentBridge"), None)?;
        let all = automation.ElementFromHandle(inner)?.FindAll(TreeScope_Descendants, &automation.CreateTrueCondition()?)?;
        let mut list = vec![];
        for i in 0..all.Length()? {
            let e = all.GetElement(i)?;
            let id = text(e.CurrentAutomationId());
            if !id.is_empty() {
                list.push((Button { class: text(e.CurrentClassName()), id, name: text(e.CurrentName()) }, e));
            }
        }
        Ok(list)
    }
}

/// Which button is meant. Names are in the user's language, so they don't help.
fn find(buttons: &[Button], target: &Target) -> Option<usize> {
    let system = |class: &str| buttons.iter().enumerate().filter(move |(_, b)| b.id == "SystemTrayIcon" && b.class == class).map(|(i, _)| i).collect::<Vec<_>>();
    match target {
        Target::App(ids) => ids.iter().find_map(|id| buttons.iter().position(|b| b.id.strip_prefix("Appid: ").is_some_and(|b| same_app(b, id)))),
        Target::Start => buttons.iter().position(|b| b.id == "StartButton"),
        Target::Network => system("SystemTray.AccentButton").first().copied(),
        Target::Volume => system("SystemTray.OmniButtonCenter").first().copied(),
        Target::Battery => system("SystemTray.AccentButton")[..].get(1..)?.last().copied(),
        Target::Clock => system("SystemTray.OmniButton").last().copied(),
        // The keyboard language is the same kind of button; its text has several lines.
        Target::Hidden => system("SystemTray.NormalButton").into_iter().find(|i| !buttons[*i].name.contains('\n')),
    }
}

/// Whether the taskbar's id for an app is `id`, or stands for the program at the path `id`: apps
/// without an id of their own get their path, its start replaced by a folder id ("{6D80...}\App\app.exe").
fn same_app(button: &str, id: &str) -> bool {
    let (button, id) = (button.to_lowercase(), id.to_lowercase());
    button == id || button.strip_prefix('{').and_then(|b| b.split_once('}')).is_some_and(|(_, rest)| rest.starts_with('\\') && id.contains(':') && id.ends_with(rest))
}

fn com() {
    let _ = unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) };
}

fn rect(hwnd: HWND) -> RECT {
    let mut r = RECT::default();
    let _ = unsafe { GetWindowRect(hwnd, &mut r) };
    r
}

fn showing(hwnd: HWND) -> bool {
    let mut cloaked = 0u32;
    let _ = unsafe { DwmGetWindowAttribute(hwnd, DWMWA_CLOAKED, &mut cloaked as *mut u32 as *mut _, 4) };
    cloaked == 0 && unsafe { IsWindowVisible(hwnd) }.as_bool()
}

fn front() -> HWND {
    HWND(crate::platform::foreground_window() as *mut _)
}

/// Explorer's menus and the tray panel, as far as they're open.
fn popups() -> Vec<HWND> {
    unsafe extern "system" fn each(hwnd: HWND, list: LPARAM) -> BOOL {
        if matches!(crate::dock::class_of(hwnd).as_str(), POPUP | TRAY_PANEL) && showing(hwnd) {
            unsafe { &mut *(list.0 as *mut Vec<HWND>) }.push(hwnd);
        }
        true.into()
    }
    let mut list: Vec<HWND> = vec![];
    let _ = unsafe { EnumWindows(Some(each), LPARAM(&mut list as *mut _ as isize)) };
    list
}

/// Opens a menu with its middle at `x` and its lower end at `bottom` (screen px, on the main monitor
/// that ends at `right`). Returns once it's open. Err: Windows has no such button.
pub fn open(target: Target, x: i32, bottom: i32, right: i32) -> Result<(), String> {
    let (tell, told) = std::sync::mpsc::channel();
    WAITING.fetch_add(1, Relaxed);
    // A thread of its own: it stays until the menu closes.
    thread::spawn(move || {
        com();
        let _one = ONE.lock().unwrap();
        WAITING.fetch_sub(1, Relaxed);
        // The next menu needs the bar: then there's nothing to wait for.
        let alone = || WAITING.load(Relaxed) == 0;
        let result = press(&target, x, bottom, right);
        let opened = result.as_ref().ok().copied();
        OPEN.store(opened.map_or(0, |h| h.0 as isize), Relaxed);
        let _ = tell.send(result.map(|_| ()));
        if let Some(hwnd) = opened {
            // A jump list's window stays when it closes, but it's no longer in front. It also takes a
            // moment to appear, so once isn't enough to call it closed.
            let core = crate::dock::class_of(hwnd) == CORE;
            let mut gone = 0;
            while gone < 8 && alone() {
                gone = if showing(hwnd) && (!core || front() == hwnd) { 0 } else { gone + 1 };
                thread::sleep(Duration::from_millis(30));
            }
            OPEN.store(0, Relaxed);
        }
        crate::taskbar::align_home();
        // The hidden taskbar can be left with the keyboard: give it back to the app.
        let last = HWND(crate::platform::last_other_window() as *mut _);
        for _ in 0..12 {
            if !alone() {
                break;
            }
            if crate::dock::class_of(front()) == "Shell_TrayWnd" && crate::dock::usable(last) {
                crate::platform::focus(last.0 as isize);
            }
            thread::sleep(Duration::from_millis(25));
        }
    });
    told.recv_timeout(Duration::from_secs(4)).unwrap_or_else(|_| Err("Windows didn't answer".into()))
}

/// Puts the hidden bar where `button` is above `x`, and makes sure it's staying there.
fn line_up(button: &IUIAutomationElement, x: i32, bottom: i32) {
    let Some(bar) = crate::taskbar::window() else { return };
    // A bar that hides itself slides in when it gets the keyboard and out when it loses it. Opening
    // a menu would set that off and take the menu along, so it happens first.
    crate::platform::focus(bar.0 as isize);
    let up = unsafe { GetSystemMetrics(SM_CYSCREEN) } - (rect(bar).bottom - rect(bar).top);
    let settled = |top: i32| {
        let mut still = 0;
        for _ in 0..50 {
            still = if rect(bar).top == top { still + 1 } else { 0 };
            if still == 4 {
                return true;
            }
            thread::sleep(Duration::from_millis(10));
        }
        false
    };
    // Already lined up for the menu before this one, it doesn't slide.
    if rect(bar).top > up {
        settled(up);
    }
    for _ in 0..3 {
        let Ok(r) = (unsafe { button.CurrentBoundingRectangle() }) else { return };
        crate::taskbar::align(rect(bar).left + x - (r.left + r.right) / 2, bottom);
        if settled(bottom) {
            return;
        }
    }
}

/// Whether this popup is a menu. Tooltips are the same kind of window.
fn is_menu(hwnd: HWND) -> bool {
    let has_items = || unsafe {
        let automation: IUIAutomation = CoCreateInstance(&CUIAutomation, None, CLSCTX_INPROC_SERVER)?;
        let item = automation.CreatePropertyCondition(UIA_ControlTypePropertyId, &VARIANT::from(UIA_MenuItemControlTypeId.0))?;
        automation.ElementFromHandle(hwnd)?.FindFirst(TreeScope_Descendants, &item)
    };
    crate::dock::class_of(hwnd) == TRAY_PANEL || has_items().is_ok()
}

/// Presses the button; the window that opened.
fn press(target: &Target, x: i32, bottom: i32, right: i32) -> Result<HWND, String> {
    let all = buttons().map_err(|e| e.message())?;
    let list: Vec<Button> = all.iter().map(|(b, _)| b.clone()).collect();
    let button = &all[find(&list, target).ok_or("not on the taskbar")?].1;
    line_up(button, x, bottom);
    let was = front();
    unsafe {
        if *target == Target::Hidden {
            button.GetCurrentPatternAs::<IUIAutomationInvokePattern>(UIA_InvokePatternId).and_then(|b| b.Invoke())
        } else {
            button.cast::<IUIAutomationElement3>().and_then(|b| b.ShowContextMenu())
        }
    }
    .map_err(|e| e.message())?;
    let start = Instant::now();
    while start.elapsed() < Duration::from_millis(900) {
        let now = front();
        if let Some(new) = popups().into_iter().find(|h| is_menu(*h)) {
            return Ok(new);
        }
        if now != was && crate::dock::class_of(now) == CORE {
            // A jump list goes to the screen's edge whatever the bar's place. This kind can be moved.
            let r = rect(now);
            let (w, h) = (r.right - r.left, r.bottom - r.top);
            let left = (x - w / 2).min(right - w).max(0);
            let _ = unsafe { SetWindowPos(now, None, left, bottom + 8 - h, 0, 0, SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_NOSENDCHANGING) };
            return Ok(now);
        }
        thread::sleep(Duration::from_millis(5));
    }
    Err("Windows didn't open it".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_the_taskbars_buttons_in_any_language() {
        let b = |class: &str, id: &str, name: &str| Button { class: class.into(), id: id.into(), name: name.into() };
        let bar = [
            b("ToggleButton", "StartButton", "Start"),
            b("Taskbar.TaskListButtonAutomationPeer", "Appid: Chrome", "Google Chrome pinned"),
            b("Taskbar.TaskListButtonAutomationPeer", r"Appid: {6D809377-6AF0-444B-8957-A3773F02200E}\Tool\tool.exe", "Tool"),
            b("SystemTray.NormalButton", "SystemTrayIcon", "Ausgeblendete Symbole einblenden"),
            b("SystemTray.NormalButton", "NotifyItemIcon", "OneDrive"),
            b("SystemTray.NormalButton", "SystemTrayIcon", "Deutsch\nDeutsch (Deutschland)"),
            b("SystemTray.AccentButton", "SystemTrayIcon", "Netzwerk"),
            b("SystemTray.OmniButtonCenter", "SystemTrayIcon", "Lautstärke"),
            b("SystemTray.AccentButton", "SystemTrayIcon", "Akku"),
            b("SystemTray.OmniButton", "SystemTrayIcon", "Uhr"),
        ];
        let at = |t: Target| find(&bar, &t);
        assert_eq!(at(Target::Start), Some(0));
        assert_eq!(at(Target::App(vec!["Nope".into(), "chrome".into()])), Some(1));
        assert_eq!(at(Target::App(vec![r"C:\Program Files\Tool\tool.exe".into()])), Some(2));
        assert_eq!(at(Target::App(vec![r"C:\Program Files\OtherTool\tool.exe".into()])), None);
        assert_eq!([at(Target::Hidden), at(Target::Network), at(Target::Volume), at(Target::Battery), at(Target::Clock)], [3, 6, 7, 8, 9].map(Some));
        assert_eq!(find(&bar[..7], &Target::Battery), None, "a PC without one");
        assert_eq!(find(&bar[4..], &Target::Hidden), None, "the language isn't the arrow");
    }
}
