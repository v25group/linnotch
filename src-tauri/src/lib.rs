#[cfg(windows)]
mod clipboard;
mod controls;
mod convert;
#[cfg(windows)]
mod dev;
#[cfg(windows)]
mod downloads;
#[cfg(windows)]
mod fetch;
#[cfg(windows)]
mod ffmpeg;
#[cfg(windows)]
mod focus;
#[cfg(windows)]
mod grab;
mod library;
mod lyrics;
#[cfg(windows)]
mod notes;
#[cfg(windows)]
mod mixer;
#[cfg(windows)]
mod pins;
#[cfg(windows)]
mod openwith;
#[cfg(windows)]
mod pet;
mod radio;
#[cfg(windows)]
mod screenshots;
#[cfg(windows)]
mod taskbar;
#[cfg(windows)]
mod media;
mod platform;
#[cfg(windows)]
mod stats;
#[cfg(windows)]
mod system;
#[cfg(windows)]
mod update;

use serde::Serialize;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::{thread, time::{Duration, Instant}};
use tauri::{Emitter, Manager, PhysicalPosition, State, WebviewWindow};
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};

/// What the UI is showing: the pill's target size (logical px), whether it must stay open, and the
/// pop-up hanging under it.
#[derive(Clone, Copy)]
struct Pill {
    width: f64,
    height: f64,
    pinned: bool,
    drop: Option<DropBox>,
}

/// A pop-up's own area, centred like the pill, starting `top` px down.
#[derive(Clone, Copy, serde::Deserialize)]
struct DropBox {
    width: f64,
    top: f64,
    height: f64,
}

#[derive(Clone)]
struct PillState(Arc<Mutex<Pill>>);

#[tauri::command]
fn set_pill(state: State<PillState>, width: f64, height: f64, pinned: bool, drop: Option<DropBox>) {
    *state.0.lock().unwrap() = Pill { width, height, pinned, drop };
}

// Runs ffprobe, and is called while a file is being dragged, so keep it off the main thread.
#[tauri::command]
async fn inspect(path: String) -> Result<convert::FileInfo, String> {
    tauri::async_runtime::spawn_blocking(move || convert::inspect(PathBuf::from(path).as_path()))
        .await
        .map_err(|e| e.to_string())?
}

#[derive(Serialize)]
struct Converted {
    out: String,
    size: u64,
}

#[tauri::command]
async fn convert_file(window: WebviewWindow, path: String, preset: String) -> Result<Converted, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let mut last = -1.0;
        let out = convert::convert(PathBuf::from(path).as_path(), &preset, |p| {
            // ffmpeg reports several times a second; only send whole-percent changes.
            if p - last >= 0.01 {
                last = p;
                let _ = window.emit("progress", p);
            }
        })?;
        let size = out.metadata().map(|m| m.len()).unwrap_or(0);
        Ok(Converted { out: out.to_string_lossy().into_owned(), size })
    })
    .await
    .map_err(|e| e.to_string())?
}

/// The tray's "Start with Windows" check, so Settings can keep it in step.
struct StartupItem(tauri::menu::CheckMenuItem<tauri::Wry>);

#[tauri::command]
fn startup_get() -> bool {
    platform::starts_with_windows()
}

/// Settings → General's switch: the same setting as the tray menu's.
#[tauri::command]
fn startup_set(app: tauri::AppHandle, on: bool) -> bool {
    platform::set_start_with_windows(on);
    if let Some(item) = app.try_state::<StartupItem>() {
        let _ = item.0.set_checked(on);
    }
    platform::starts_with_windows()
}

/// The notch's right-click menu: the same as the tray's Quit.
#[tauri::command]
fn quit(app: tauri::AppHandle) {
    app.exit(0);
}

/// Open Explorer with the file (or folder) selected.
#[tauri::command]
fn reveal(path: String) -> Result<(), String> {
    if !PathBuf::from(&path).exists() {
        return Err(format!("not found: {path}"));
    }
    platform::reveal(&path)
}

/// Is `(x, y)` (logical px, relative to a window `window_w` wide) inside the pill?
fn in_pill((x, y): (f64, f64), pill: Pill, window_w: f64) -> bool {
    let within = |width: f64, top: f64, height: f64| (x - window_w / 2.0).abs() <= width / 2.0 && (top..=top + height).contains(&y);
    within(pill.width, 0.0, pill.height) || pill.drop.is_some_and(|d| within(d.width, d.top, d.height))
}

/// Top centre of the primary monitor for a window `window_w` logical px wide, and that monitor's scale.
fn placement(window: &WebviewWindow, window_w: f64) -> Option<(PhysicalPosition<i32>, f64)> {
    let m = window.primary_monitor().ok()??;
    let width = (window_w * m.scale_factor()).round() as i32;
    Some((PhysicalPosition::new(m.position().x + (m.size().width as i32 - width) / 2, m.position().y), m.scale_factor()))
}

/// The window gets no mouse events while click-through, so poll the cursor and tell the UI.
/// `origin` and `scale` are where we placed the window (followed when the screen changes); `outer_position()` isn't used because
/// it jumps by the hidden frame size whenever click-through toggles.
fn watch(window: WebviewWindow, hwnd: isize, mut origin: PhysicalPosition<i32>, mut scale: f64, window_w: f64, pill: PillState) {
    let mut moves = 0;
    let (mut hovered, mut hidden, mut click_through) = (false, false, false);
    let mut battery = None;
    let (mut was_over, mut was_shift, mut was_ctrl, mut foreground) = (false, false, false, 0);
    let (mut looked, mut was_down) = ((0i32, 0i32), false);
    let (mut last_cursor, mut keyed_at, mut typing, mut away) = (None, None::<Instant>, false, false);
    let mut tick = 0u64;
    loop {
        // The screen changed (resolution, scaling, another primary monitor): move back to its centre.
        // Twice, because Windows may shift the window itself while it switches to the new scaling.
        if tick % 30 == 0 {
            if let Some(now) = placement(&window, window_w).filter(|now| *now != (origin, scale)) {
                (origin, scale) = now;
                moves = 2;
            }
            if moves > 0 {
                moves -= 1;
                let _ = window.set_position(origin);
                platform::set_click_through(hwnd, click_through); // tao may drop it when moving
            }
        }
        let now_hidden = platform::fullscreen_app_running() || grab::ACTIVE.load(std::sync::atomic::Ordering::Relaxed);
        #[cfg(windows)]
        pet::HIDDEN.store(now_hidden, std::sync::atomic::Ordering::Relaxed);
        // Asked directly: the window's own `cursor_position()` wakes the main thread each time.
        let cursor = platform::cursor().map(|(x, y)| ((x - origin.x) as f64 / scale, (y - origin.y) as f64 / scale));
        let pill = *pill.0.lock().unwrap();
        let over = !now_hidden && cursor.is_some_and(|c| in_pill(c, pill, window_w));
        // A file dragged onto the island opens "Open with" and the Tray; with Shift held it shows the formats
        // instead, with Ctrl it pins it to the Bookshelf. Drag events don't carry modifier keys,
        // so they're reported on their own.
        let shift = platform::shift_held();
        if shift != was_shift {
            was_shift = shift;
            let _ = window.emit("shift", shift);
        }
        let ctrl = platform::ctrl_held();
        if ctrl != was_ctrl {
            was_ctrl = ctrl;
            let _ = window.emit("ctrl", ctrl);
        }
        // Kit's eyes follow the cursor and blink at clicks: where it is from the notch's centre
        // (only when it has moved, at most 15 times a second) and each press of the left button.
        if let Some((x, y)) = cursor.filter(|_| tick % 2 == 0 && !now_hidden) {
            let at = ((x - window_w / 2.0) as i32, (y - 17.0) as i32);
            if (at.0 - looked.0).abs() + (at.1 - looked.1).abs() > 2 {
                looked = at;
                let _ = window.emit("cursor", at);
            }
        }
        let down = platform::left_button_held();
        if down && !was_down {
            let _ = window.emit("click", ());
        }
        was_down = down;
        // Typing, without reading keys: fresh input while the mouse stays still and unpressed.
        // Away: no input at all for 5 minutes. Both for the eyes skin.
        let idle = platform::idle_ms();
        let still = cursor == last_cursor;
        last_cursor = cursor;
        if idle < 100 && still && !down {
            keyed_at = Some(Instant::now());
        }
        let now_typing = keyed_at.is_some_and(|t| t.elapsed() < Duration::from_millis(1500)) && idle < 1500;
        if now_typing != typing {
            typing = now_typing;
            let _ = window.emit("typing", typing);
        }
        let now_away = idle > 5 * 60_000;
        if now_away != away {
            away = now_away;
            let _ = window.emit("away", away);
        }
        // Pinned keeps the island open, but only the cursor being over it makes it catch the mouse:
        // the transparent rest of the window must never block clicks or scrolling underneath.
        let now_hovered = !now_hidden && (pill.pinned || over);

        if over != was_over {
            was_over = over;
            let _ = window.emit("over", over);
        }
        if now_hovered != hovered {
            hovered = now_hovered;
            let _ = window.emit("hover", hovered);
        }
        // Re-sent too, every second at first: an event fired before the UI started listening is lost.
        let resend = tick % if tick < 600 { 30 } else { 300 } == 0;
        if now_hidden != hidden || resend {
            hidden = now_hidden;
            let _ = window.emit("hidden", hidden);
        }
        if tick % 15 == 0 {
            let now = platform::battery();
            if now != battery || resend {
                battery = now;
                let _ = window.emit("battery", battery);
            }
        }
        if click_through == over {
            click_through = !over;
            platform::set_click_through(hwnd, click_through);
        }
        // Stay above other windows: re-assert on every focus change, and once a second for
        // windows that cover us without taking focus. Not over fullscreen games and videos.
        let now_foreground = platform::foreground_window();
        // Not while a mouse button is held (repositioning the window cancels a drag or text
        // selection in the webview) or while the island itself has focus (it's on top then).
        let busy = down || now_foreground == hwnd;
        if !now_hidden && !busy && (now_foreground != foreground || tick % 30 == 0) {
            platform::keep_on_top(hwnd);
        }
        foreground = now_foreground;
        platform::remember_foreground(now_foreground, hwnd);
        // ~30 times a second while someone is there. With no input for a while nothing here changes by
        // itself, so ~10 times. It goes on in whole threes, for the "every so many ticks" above.
        let step = if idle > 2000 && !down { 3 } else { 1 };
        tick = (tick / step + 1) * step;
        thread::sleep(Duration::from_millis(33 * step));
    }
}

/// Global shortcuts: Ctrl+Alt plus a key. The UI gets the action name as a "shortcut" event;
/// the list it shows people lives in src/features/settings/shortcuts.tsx.
const SHORTCUTS: &[(Code, &str)] = &[
    (Code::Space, "toggle"),
    (Code::KeyN, "next"),
    (Code::KeyB, "previous"),
    (Code::KeyI, "open"),
    (Code::KeyL, "library"),
    (Code::KeyF, "radio"), // F for FM: Ctrl+Alt+R is often taken (NVIDIA overlay...)
    (Code::KeyT, "timer"),
    (Code::KeyV, "clipboard"),
    (Code::KeyS, "shelf"),
    (Code::KeyD, "dev"),
    (Code::KeyK, "mic"), // not M: other programs often have it already
    (Code::KeyX, "text"), // X for extract: Ctrl+Alt+E types € on many keyboards, G is often taken (NVIDIA overlay...)
    (Code::KeyP, "colour"),
];

/// Where people report problems and ideas (the repo takes issues, not pull requests).
pub const ISSUES_URL: &str = "https://github.com/v25group/linnotch/issues";

/// How many pixels wide the tray draws its icons: 16 at 100%, 20 at 125%, 24 at 150%.
fn tray_size() -> u32 {
    #[cfg(windows)]
    {
        use windows::Win32::UI::WindowsAndMessaging::{GetSystemMetrics, SM_CXSMICON};
        unsafe { GetSystemMetrics(SM_CXSMICON) }.max(16) as u32
    }
    #[cfg(not(windows))]
    32
}

/// The logo drawn at exactly that size: Windows shrinks a bigger picture roughly, and the fox's face is lost.
fn tray_picture(size: u32) -> tauri::image::Image<'static> {
    match size {
        ..=16 => tauri::include_image!("icons/tray-16.png"),
        17..=20 => tauri::include_image!("icons/tray-20.png"),
        21..=24 => tauri::include_image!("icons/tray-24.png"),
        25..=28 => tauri::include_image!("icons/tray-28.png"),
        29..=32 => tauri::include_image!("icons/tray-32.png"),
        33..=40 => tauri::include_image!("icons/tray-40.png"),
        _ => tauri::include_image!("icons/tray-48.png"),
    }
}

/// The tray icon: quit (the notch's right-click menu has it too), plus start-with-Windows and a way to report issues.
fn tray(app: &tauri::App) -> tauri::Result<()> {
    use tauri::menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem};
    use tauri::tray::TrayIconBuilder;
    let version = MenuItem::with_id(app, "version", format!("linnotch {} · V25Group", env!("CARGO_PKG_VERSION")), false, None::<&str>)?;
    let startup = CheckMenuItem::with_id(app, "startup", "Start with Windows", true, platform::starts_with_windows(), None::<&str>)?;
    let issue = MenuItem::with_id(app, "issue", "Report an issue or idea…", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "Quit linnotch", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&version, &PredefinedMenuItem::separator(app)?, &startup, &issue, &PredefinedMenuItem::separator(app)?, &quit])?;
    let check = startup.clone();
    app.manage(StartupItem(startup.clone()));
    let tray = TrayIconBuilder::with_id("main").icon(tray_picture(tray_size())).tooltip("linnotch").menu(&menu).show_menu_on_left_click(true);
    tray.on_menu_event(move |app, event| match event.id().as_ref() {
        "startup" => {
            // The check mark flips by itself on click; make the setting follow it.
            let on = check.is_checked().unwrap_or(false);
            platform::set_start_with_windows(on);
        }
        "issue" => {
            let _ = platform::explorer(ISSUES_URL);
        }
        "quit" => app.exit(0),
        _ => {}
    })
    .build(app)?;
    Ok(())
}

fn shortcut(code: Code) -> Shortcut {
    Shortcut::new(Some(Modifiers::CONTROL | Modifiers::ALT), code)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // The uninstaller runs `linnotch.exe --cleanup` to undo what the Developer tab set up.
    #[cfg(windows)]
    if std::env::args().any(|a| a == "--cleanup") {
        taskbar::restore();
        dev::cleanup();
        platform::set_start_with_windows(false);
        return;
    }
    // The installer runs this after stopping linnotch: 1.0.0's desktop dock hid the taskbar.
    #[cfg(windows)]
    if std::env::args().any(|a| a == "--restore-taskbar") {
        taskbar::restore();
        return;
    }
    #[cfg(windows)]
    if !platform::first_instance() {
        return;
    }
    // Left hidden by 1.0.0's desktop dock.
    #[cfg(windows)]
    taskbar::restore();
    // Started from inside VS Code (its terminal, an extension) the island inherits
    // ELECTRON_RUN_AS_NODE=1 and VS Code's own variables; anything it launches would inherit them
    // too, and Electron apps (VS Code, Cursor...) then start as plain Node and exit at once.
    for (key, _) in std::env::vars_os() {
        let key_str = key.to_string_lossy();
        if key_str == "ELECTRON_RUN_AS_NODE" || key_str.starts_with("VSCODE_") {
            // SAFETY: runs first thing in run(), before Tauri or any of our threads start.
            unsafe { std::env::remove_var(&key) };
        }
    }
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_drag::init())
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, pressed, event| {
                    if event.state() != ShortcutState::Pressed {
                        return;
                    }
                    if let Some((_, action)) = SHORTCUTS.iter().find(|(code, _)| shortcut(*code) == *pressed) {
                        let _ = app.emit("shortcut", action);
                    }
                })
                .build(),
        )
        .setup(|app| {
            let window = app.get_webview_window("main").expect("main window is in tauri.conf.json");
            let m = window.primary_monitor()?.ok_or("no primary monitor")?;
            let scale = m.scale_factor();
            let width = window.outer_size()?.width as i32;
            let origin = PhysicalPosition::new(m.position().x + (m.size().width as i32 - width) / 2, m.position().y);
            // The window must be created visible (tauri.conf.json): if it's shown later, WebView2
            // re-registers its own drop target over wry's and every file drop is rejected.
            window.set_position(origin)?;
            let hwnd = window.hwnd()?.0 as isize;
            platform::hide_from_alt_tab(hwnd);

            // Until the UI reports its size, assume the collapsed pill from src/App.tsx.
            let pill = PillState(Arc::new(Mutex::new(Pill { width: 406.0, height: 34.0, pinned: false, drop: None })));
            app.manage(pill.clone());
            #[cfg(windows)]
            pet::setup(app);
            #[cfg(windows)]
            system::spawn(window.clone());
            #[cfg(windows)]
            media::spawn(window.clone());
            #[cfg(windows)]
            clipboard::spawn(window.clone());
            #[cfg(windows)]
            dev::spawn(window.clone());
            #[cfg(windows)]
            screenshots::spawn(app.handle().clone(), window.clone());
            #[cfg(windows)]
            downloads::spawn(app.handle().clone(), window.clone());
            #[cfg(windows)]
            focus::spawn(window.clone());
            // A shortcut another app already owns is skipped rather than stopping the island.
            for (code, action) in SHORTCUTS {
                if let Err(e) = app.global_shortcut().register(shortcut(*code)) {
                    eprintln!("shortcut for {action} not available: {e}");
                }
            }
            tray(app)?;
            thread::spawn(move || watch(window, hwnd, origin, scale, width as f64 / scale, pill));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![ffmpeg::ffmpeg_missing, ffmpeg::ffmpeg_install, set_pill, inspect, convert_file, reveal, media::media_control, media::media_seek, media::media_art, library::scan_library, library::track_art, library::read_tracks, system::open_app, system::dismiss_notification,
            clipboard::clipboard_list, clipboard::clipboard_copy, clipboard::clipboard_paste, clipboard::clipboard_remove, clipboard::clipboard_clear, clipboard::clipboard_pin, clipboard::clipboard_open,
            screenshots::screenshots, screenshots::screenshot_copy, screenshots::screenshot_open, screenshots::screenshot_text, screenshots::screenshot_save, screenshots::screenshot_copy_png, screenshots::screenshot_delete,
            downloads::open_download, openwith::apps_for, openwith::open_with, radio::radio_watch, radio::radio_stop,
            dev::focus_window, dev::ports, dev::stop_port, dev::open_url, dev::meters, dev::github, dev::dev_setup, dev::install_cli, dev::connect_claude, clipboard::clipboard_write,
            dev::answer_ask, dev::free_port, dev::containers, dev::stop_container, dev::shell_watch, notes::notes_list, notes::note_read, notes::note_write, notes::note_new, notes::note_import, notes::note_delete, notes::note_open, update::update_check, update::update_install,
            focus::focus_apps, focus::focus_app, focus::focus_set, focus::focus_clear, pins::pin_info, pins::pin_open, pins::tray_copy, controls::controls_now, mixer::mixer_now, mixer::mixer_set, mixer::mixer_mute, lyrics::lyrics, controls::volume_set, controls::volume_mute, controls::mic_mute, controls::brightness_set, controls::output_set, controls::awake_now, controls::awake_set, controls::power, startup_get, startup_set, quit, pet::pet_set, pet::pet_now, pet::pet_press, pet::pet_menu, pet::pet_mood, pet::pet_cheer, grab::grab_start, grab::grab_shot, grab::grab_ready, grab::grab_cancel, grab::grab_done, stats::system_now, stats::system_about])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_tray_gets_a_picture_of_its_own_size() {
        for size in [16, 20, 24, 28, 32, 40, 48] {
            let picture = tray_picture(size);
            assert_eq!((picture.width(), picture.height()), (size, size));
        }
        assert_eq!(tray_picture(22).width(), 24, "between two sizes, the bigger one");
        assert_eq!(tray_picture(64).width(), 48);
    }

    #[test]
    fn pill_hit_area_follows_the_reported_size() {
        let small = Pill { width: 200.0, height: 34.0, pinned: false, drop: None };
        let big = Pill { width: 480.0, height: 160.0, ..small };
        let window_w = 520.0;
        assert!(in_pill((260.0, 20.0), small, window_w));
        assert!(!in_pill((260.0, 40.0), small, window_w), "below the pill is click-through");
        let near_right_edge = (260.0 + 200.0, 100.0);
        assert!(!in_pill(near_right_edge, small, window_w));
        assert!(in_pill(near_right_edge, big, window_w));
    }

    #[test]
    fn a_pop_up_has_its_own_hit_area_under_the_notch() {
        let pill = Pill { width: 80.0, height: 34.0, pinned: false, drop: Some(DropBox { width: 372.0, top: 34.0, height: 68.0 }) };
        let window_w = 540.0;
        assert!(in_pill((270.0, 10.0), pill, window_w), "the notch");
        assert!(in_pill((270.0, 38.0), pill, window_w), "the gap");
        assert!(in_pill((100.0, 80.0), pill, window_w), "the pop-up");
        assert!(!in_pill((100.0, 10.0), pill, window_w), "beside the notch, above the pop-up");
        assert!(!in_pill((270.0, 110.0), pill, window_w));
    }
}
