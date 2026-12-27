//! The screen tools: copy the text in any part of the screen, or the colour of a pixel. The screen the
//! mouse is on is photographed and shown frozen in a window over it (src/features/screenshots/grab.tsx);
//! what's picked there goes to the clipboard and the notch says so. The picture stays in memory, only
//! until then, and is never saved or sent anywhere.
use crate::{clipboard, platform, screenshots};
use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, Ordering::SeqCst};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

/// From the shortcut until the choice: the notch and Kit are out of the picture.
pub static ACTIVE: AtomicBool = AtomicBool::new(false);
static READY: AtomicBool = AtomicBool::new(false);
static SHOT: Mutex<Option<Shot>> = Mutex::new(None);
const LABEL: &str = "grab";

pub struct Shot {
    colour: bool,
    pub width: usize,
    pub height: usize,
    pub rgba: Vec<u8>,
    cursor: (i32, i32),
}

impl Shot {
    /// The part of the picture inside a box, which may reach outside it. None when nothing is left.
    fn part(&self, x: i32, y: i32, w: i32, h: i32) -> Option<(usize, usize, Vec<u8>)> {
        let clamp = |v: i64, max: usize| v.clamp(0, max as i64) as usize;
        let (left, right) = (clamp(x as i64, self.width), clamp(x as i64 + w as i64, self.width));
        let (top, bottom) = (clamp(y as i64, self.height), clamp(y as i64 + h as i64, self.height));
        if left >= right || top >= bottom {
            return None;
        }
        let rows = (top..bottom).flat_map(|row| &self.rgba[(row * self.width + left) * 4..(row * self.width + right) * 4]);
        Some((right - left, bottom - top, rows.copied().collect()))
    }
}

/// What the notch says afterwards.
#[derive(Clone, serde::Serialize)]
struct Grabbed { what: &'static str, text: String, error: Option<String> }

/// "#1a2b3c", or "rgb(26, 43, 60)".
fn colour_text(px: &[u8], rgb: bool) -> String {
    if rgb { format!("rgb({}, {}, {})", px[0], px[1], px[2]) } else { format!("#{:02x}{:02x}{:02x}", px[0], px[1], px[2]) }
}

/// Shows the frozen screen to pick on. `kind`: "text" or "colour".
#[tauri::command]
pub async fn grab_start(app: AppHandle, kind: String) -> Result<(), String> {
    if ACTIVE.swap(true, SeqCst) {
        return Ok(());
    }
    READY.store(false, SeqCst);
    let started = tauri::async_runtime::spawn_blocking({
        let app = app.clone();
        move || {
            // The notch and Kit leave first.
            std::thread::sleep(Duration::from_millis(280));
            let (area, cursor) = platform::screen_under_mouse().ok_or("no screen")?;
            let (width, height, rgba) = platform::photograph(area).ok_or("Windows didn't let linnotch see the screen.")?;
            *lock() = Some(Shot { colour: kind == "colour", width, height, rgba, cursor: (cursor.0 - area[0], cursor.1 - area[1]) });
            open(&app, area).map_err(|e| e.to_string())
        }
    })
    .await
    .map_err(|e| e.to_string())
    .and_then(|r| r);
    match started {
        Ok(window) => { std::thread::spawn(move || guard(window)); Ok(()) }
        Err(e) => { end(&app); Err(e) }
    }
}

fn lock() -> std::sync::MutexGuard<'static, Option<Shot>> { SHOT.lock().unwrap_or_else(|e| e.into_inner()) }

fn open(app: &AppHandle, area: [i32; 4]) -> tauri::Result<WebviewWindow> {
    let args = app.config().app.windows.first().and_then(|w| w.additional_browser_args.clone()).unwrap_or_default();
    let window = WebviewWindowBuilder::new(app, LABEL, WebviewUrl::default())
        .title("linnotch").inner_size(200.0, 200.0).position(-4000.0, -4000.0)
        .transparent(true).decorations(false).shadow(false).resizable(false).always_on_top(true).skip_taskbar(true).focused(true)
        .additional_browser_args(&args)
        .build()?;
    platform::hide_from_alt_tab(window.hwnd()?.0 as isize);
    // Moved first: on a screen with another scaling Windows changes the size on the way.
    window.set_position(PhysicalPosition::new(area[0], area[1]))?;
    window.set_size(PhysicalSize::new((area[2] - area[0]) as u32, (area[3] - area[1]) as u32))?;
    Ok(window)
}

/// A window over the whole screen must never get stuck there: Escape works even if its page doesn't, and
/// it goes when another window comes to the front, when the page never shows up, and after two minutes.
fn guard(window: WebviewWindow) {
    let app = window.app_handle().clone();
    let hwnd = window.hwnd().map_or(0, |h| h.0 as isize);
    let opened = Instant::now();
    let mut front = false;
    while ACTIVE.load(SeqCst) && app.get_webview_window(LABEL).is_some() {
        let ours = platform::foreground_window() == hwnd;
        front |= ours;
        let late = opened.elapsed() > Duration::from_secs(if READY.load(SeqCst) { 120 } else { 6 });
        if platform::escape_held() || (front && !ours) || late {
            break;
        }
        std::thread::sleep(Duration::from_millis(20));
    }
    // Unless something was picked: grab_done ends it then.
    if lock().take().is_some() {
        end(&app);
    }
}

fn end(app: &AppHandle) {
    lock().take();
    if let Some(window) = app.get_webview_window(LABEL) {
        let ours = window.hwnd().is_ok_and(|h| h.0 as isize == platform::foreground_window());
        if ours {
            platform::give_focus_back();
        }
        let _ = window.destroy();
    }
    ACTIVE.store(false, SeqCst);
}

/// The frozen screen: five numbers (1 for a colour, width, height, the mouse's x and y), then its pixels.
#[tauri::command]
pub async fn grab_shot() -> Result<tauri::ipc::Response, String> {
    let shot = lock();
    let s = shot.as_ref().ok_or("nothing to pick from")?;
    let mut out = Vec::with_capacity(20 + s.rgba.len());
    for n in [s.colour as i32, s.width as i32, s.height as i32, s.cursor.0, s.cursor.1] {
        out.extend(n.to_le_bytes());
    }
    out.extend(&s.rgba);
    Ok(tauri::ipc::Response::new(out))
}

/// The picture is on the screen.
#[tauri::command]
pub fn grab_ready(window: WebviewWindow) {
    READY.store(true, SeqCst);
    if let Ok(hwnd) = window.hwnd() {
        platform::keep_on_top(hwnd.0 as isize);
    }
    let _ = window.set_focus();
}

#[tauri::command]
pub async fn grab_cancel(app: AppHandle) {
    end(&app);
}

/// Copies what was picked: the text in this part of the picture, or the colour of its first pixel.
#[tauri::command]
pub async fn grab_done(app: AppHandle, x: i32, y: i32, w: i32, h: i32, rgb: bool) {
    let Some(shot) = lock().take() else { return };
    end(&app);
    let what = if shot.colour { "colour" } else { "text" };
    let copied = tauri::async_runtime::spawn_blocking(move || {
        let (w, h, px) = shot.part(x, y, w, h).ok_or("nothing was picked")?;
        let text = if shot.colour { colour_text(&px, rgb) } else { screenshots::text_in(&clipboard::encode_png(w, h, &px).ok_or("that part can't be read")?)? };
        if !text.trim().is_empty() {
            clipboard::set_text(text.clone(), false)?;
        }
        Ok::<_, String>(text)
    })
    .await
    .map_err(|e| e.to_string())
    .and_then(|r| r);
    let (text, error) = match copied { Ok(text) => (text, None), Err(e) => (String::new(), Some(e)) };
    let _ = app.emit_to("main", "grabbed", Grabbed { what, text, error });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cuts_the_part_that_was_picked() {
        // 4 × 3, every pixel's red is its number.
        let shot = Shot { colour: false, width: 4, height: 3, rgba: (0..12).flat_map(|i| [i, 0, 0, 255]).collect(), cursor: (0, 0) };
        let reds = |x, y, w, h| shot.part(x, y, w, h).map(|(w, h, px)| (w, h, px.chunks(4).map(|p| p[0]).collect::<Vec<_>>()));
        assert_eq!(reds(1, 1, 2, 2), Some((2, 2, vec![5, 6, 9, 10])));
        assert_eq!(reds(-5, -5, 6, 6), Some((1, 1, vec![0])), "past the edges");
        assert_eq!(reds(3, 2, 900, 900), Some((1, 1, vec![11])));
        assert_eq!(reds(4, 0, 5, 5), None);
        assert_eq!(reds(1, 1, 0, 2), None);
        assert_eq!(reds(i32::MAX, 0, i32::MAX, 1), None);
    }

    #[test]
    fn writes_colours_both_ways() {
        assert_eq!(colour_text(&[26, 43, 5, 255], false), "#1a2b05");
        assert_eq!(colour_text(&[26, 43, 5, 255], true), "rgb(26, 43, 5)");
    }
}
