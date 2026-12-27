//! Kit out on the screen: a small window of its own, just big enough for Kit, that moves along the top of
//! the taskbar. What Kit does is decided in brain.rs; here it's told where the mouse and the screen are,
//! and the window follows. Only Kit catches the mouse, the rest of the window lets it through. There's
//! no window while Kit is in the notch.
mod brain;

use crate::platform;
use brain::{Act, Brain, Mode, World};
use std::sync::atomic::{AtomicBool, Ordering::Relaxed};
use std::sync::{Mutex, MutexGuard};
use std::thread;
use std::time::{Duration, Instant};
use tauri::menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem};
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

/// A fullscreen app is in front; the notch's own loop (lib.rs) finds out.
pub static HIDDEN: AtomicBool = AtomicBool::new(false);

const LABEL: &str = "kit";
/// The window, in logical px: Kit stands in the middle of its bottom edge, with room for hats and hearts.
const SIZE: (f64, f64) = (170.0, 132.0);

#[derive(Default)]
struct Shared {
    brain: Option<Brain>,
    /// The page is up and listening.
    ready: bool,
    menu: bool,
    sleepy: bool,
    busy: bool,
    song: Option<String>,
}
pub struct Pet(Mutex<Shared>);

impl Pet {
    fn lock(&self) -> MutexGuard<'_, Shared> { self.0.lock().unwrap_or_else(|e| e.into_inner()) }
}

/// What the page draws.
#[derive(Clone, Copy, PartialEq, serde::Serialize)]
pub struct Pose { act: Act, left: bool, beat: u32 }

/// What the island remembers: "roam", "stay" (with where, 0 to 1 along the screen), "home" or "off".
#[derive(Clone, serde::Serialize)]
struct Place { mode: &'static str, at: f64 }

fn word(mode: Mode) -> &'static str {
    match mode { Mode::Roam => "roam", Mode::Stay => "stay", Mode::Home => "home" }
}

pub fn setup(app: &tauri::App) {
    app.manage(Pet(Mutex::default()));
    app.on_menu_event(|app, event| {
        let mode = match event.id().as_ref() { "kit-roam" => "roam", "kit-stay" => "stay", "kit-home" => "home", "kit-off" => "off", _ => return };
        let pet = app.state::<Pet>();
        let mut pet = pet.lock();
        let Some(brain) = &mut pet.brain else { return };
        brain.set_mode(match mode { "roam" => Mode::Roam, "stay" => Mode::Stay, _ => Mode::Home });
        let at = platform::work_area().map_or(0.5, |a| place(brain.x, a));
        drop(pet);
        let _ = app.emit_to("main", "kit-place", Place { mode, at });
    });
}

/// The screen in logical px.
fn screen(([l, t, r, b], scale): ([i32; 4], f64)) -> (f64, f64) { ((r - l) as f64 / scale, (b - t) as f64 / scale) }
fn place(x: f64, area: ([i32; 4], f64)) -> f64 { (x / screen(area).0).clamp(0.0, 1.0) }

/// Lets Kit out, changes what Kit does there, or calls Kit back. `at`: where Kit stood when linnotch was
/// last closed; without it Kit drops out of the notch.
// Async: making a window from a normal command would lock up on Windows.
#[tauri::command]
pub async fn pet_set(app: AppHandle, mode: String, at: Option<f64>) -> Result<(), String> {
    let mode = match mode.as_str() { "roam" => Mode::Roam, "stay" => Mode::Stay, _ => Mode::Home };
    let area = platform::work_area().ok_or("no screen")?;
    {
        let pet = app.state::<Pet>();
        let mut pet = pet.lock();
        if let Some(brain) = &mut pet.brain {
            brain.set_mode(mode);
            return Ok(());
        }
        if mode == Mode::Home {
            return Ok(());
        }
        let (width, height) = screen(area);
        let seed = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(1, |d| d.as_nanos() as u64);
        let (x, y) = at.map_or((width / 2.0, height - SIZE.1), |at| (at.clamp(0.0, 1.0) * width, 0.0));
        pet.brain = Some(Brain::new(mode, x, y, seed));
        pet.ready = false;
    }
    let made = open(&app);
    match made {
        Ok(window) => { thread::spawn(move || live(app, window)); Ok(()) }
        Err(e) => { app.state::<Pet>().lock().brain = None; Err(e.to_string()) }
    }
}

fn open(app: &AppHandle) -> tauri::Result<WebviewWindow> {
    // The same browser arguments as the island's: windows that share a data folder must agree on them.
    let args = app.config().app.windows.first().and_then(|w| w.additional_browser_args.clone()).unwrap_or_default();
    WebviewWindowBuilder::new(app, LABEL, WebviewUrl::default())
        .title("Kit").inner_size(SIZE.0, SIZE.1).position(-4000.0, -4000.0)
        .transparent(true).decorations(false).shadow(false).resizable(false).always_on_top(true).skip_taskbar(true).focused(false)
        .additional_browser_args(&args)
        .build()
}

/// The part of the window that is Kit, from Kit's middle and feet: half as wide, and as high.
fn body(act: Act) -> (f64, f64) {
    match act { Act::Sleep => (44.0, 42.0), Act::Held => (34.0, 76.0), _ => (40.0, 66.0) }
}

fn live(app: AppHandle, window: WebviewWindow) {
    let Ok(hwnd) = window.hwnd().map(|h| h.0 as isize) else {
        app.state::<Pet>().lock().brain = None;
        return;
    };
    platform::hide_from_alt_tab(hwnd);
    platform::set_click_through(hwnd, true);
    let closed = std::sync::Arc::new(AtomicBool::new(false));
    let flag = closed.clone();
    window.on_window_event(move |e| if matches!(e, tauri::WindowEvent::Destroyed) { flag.store(true, Relaxed) });

    let mut area = platform::work_area().unwrap_or(([0, 0, 1920, 1040], 1.0));
    let (mut through, mut hidden, mut was_at, mut shown) = (true, false, (i32::MIN, i32::MIN), None);
    let (mut last, mut checked) = (Instant::now(), Instant::now());
    let (mut on_battery, mut dropped) = (platform::battery().is_some_and(|b| !b.plugged), false);
    let opened = Instant::now();
    while !closed.load(Relaxed) {
        let dt = last.elapsed().as_secs_f64().min(0.05);
        last = Instant::now();
        let second = checked.elapsed() > Duration::from_secs(1);
        if second {
            checked = Instant::now();
            area = platform::work_area().unwrap_or(area);
            on_battery = platform::battery().is_some_and(|b| !b.plugged);
        }
        let now_hidden = HIDDEN.load(Relaxed);
        if now_hidden != hidden {
            hidden = now_hidden;
            platform::show_window(hwnd, !hidden);
        }
        let down = platform::left_button_held();
        let ([left, top, _, bottom], scale) = area;
        let (width, height) = screen(area);
        let at = platform::cursor().unwrap_or((left, top));
        let cursor = ((at.0 - left) as f64 / scale, (bottom - at.1) as f64 / scale);

        let state = app.state::<Pet>();
        let mut pet = state.lock();
        // Kit waits for its page, but not forever, and not for a fullscreen app to end if it's to go home.
        let wait = !pet.ready && opened.elapsed() < Duration::from_secs(6);
        let (menu, sleepy, busy) = (pet.menu, pet.sleepy, pet.busy);
        let Some(brain) = &mut pet.brain else { break };
        if hidden && brain.mode() == Mode::Home { break; }
        if wait || hidden {
            drop(pet);
            thread::sleep(Duration::from_millis(if hidden { 250 } else { 30 }));
            continue;
        }
        let (half, high) = body(brain.act);
        let over = (cursor.0 - brain.x).abs() <= half && (0.0..=high).contains(&(cursor.1 - brain.y));
        brain.step(dt, &World { width, height, cursor, over, down, menu, on_battery, away: platform::idle_ms() > 5 * 60_000, sleepy, busy });
        if brain.gone { break; }
        let pose = Pose { act: brain.act, left: brain.left, beat: brain.beat };
        let spot = (left + ((brain.x - SIZE.0 / 2.0) * scale).round() as i32, bottom - ((brain.y + SIZE.1) * scale).round() as i32);
        let held = brain.act == Act::Held;
        let put = dropped && !held && brain.mode() == Mode::Stay && brain.act != Act::Fall;
        let (moving, x) = (brain.moving(), brain.x);
        drop(pet);

        if spot != was_at {
            was_at = spot;
            platform::move_window(hwnd, spot.0, spot.1);
        }
        if shown != Some(pose) {
            shown = Some(pose);
            let _ = app.emit_to(LABEL, "kit", pose);
        }
        // Put down somewhere else: that's where Kit stays from now on.
        dropped = held || (dropped && !put);
        if put {
            let _ = app.emit_to("main", "kit-place", Place { mode: "stay", at: place(x, area) });
        }
        let catches = over || held || menu;
        if through == catches || second {
            through = !catches;
            platform::set_click_through(hwnd, through);
        }
        if second && !down && !menu {
            platform::keep_on_top(hwnd);
        }
        // Clicking Kit mustn't take the keyboard away from what you were typing in.
        if !down && !menu && platform::foreground_window() == hwnd {
            platform::give_focus_back();
        }
        thread::sleep(Duration::from_millis(if moving { if on_battery { 33 } else { 15 } } else { 33 }));
    }
    let state = app.state::<Pet>();
    let mode = state.lock().brain.take().map(|b| b.mode());
    let _ = window.destroy();
    // Closed in some other way (Alt+F4): Kit is in the notch again.
    if mode.is_some_and(|m| m != Mode::Home) {
        let _ = app.emit_to("main", "kit-place", Place { mode: word(Mode::Home), at: 0.5 });
    }
}

/// The page is listening; this is what Kit does right now.
#[tauri::command]
pub fn pet_now(app: AppHandle, pet: tauri::State<Pet>) -> Option<Pose> {
    let mut pet = pet.lock();
    pet.ready = true;
    let _ = app.emit_to(LABEL, "kit-song", pet.song.clone());
    pet.brain.as_ref().map(|b| Pose { act: b.act, left: b.left, beat: b.beat })
}

/// The left button went down on Kit.
#[tauri::command]
pub fn pet_press(pet: tauri::State<Pet>) {
    let (Some((area, scale)), Some(at)) = (platform::work_area(), platform::cursor()) else { return };
    if let Some(brain) = &mut pet.lock().brain {
        brain.press(((at.0 - area[0]) as f64 / scale, (area[3] - at.1) as f64 / scale));
    }
}

/// Kit's right-click menu.
#[tauri::command]
pub async fn pet_menu(app: AppHandle, window: WebviewWindow) -> Result<(), String> {
    let pet = app.state::<Pet>();
    let mode = {
        let mut pet = pet.lock();
        let Some(mode) = pet.brain.as_ref().map(Brain::mode) else { return Ok(()) };
        if std::mem::replace(&mut pet.menu, true) { return Ok(()); }
        mode
    };
    let shown = (|| {
        let roam = CheckMenuItem::with_id(&app, "kit-roam", "Roam", true, mode == Mode::Roam, None::<&str>)?;
        let stay = CheckMenuItem::with_id(&app, "kit-stay", "Stay here", true, mode == Mode::Stay, None::<&str>)?;
        let home = MenuItem::with_id(&app, "kit-home", "Go back to the notch", true, None::<&str>)?;
        let off = MenuItem::with_id(&app, "kit-off", "Turn off", true, None::<&str>)?;
        let menu = Menu::with_items(&app, &[&roam, &stay, &PredefinedMenuItem::separator(&app)?, &home, &off])?;
        window.popup_menu(&menu)
    })();
    pet.lock().menu = false;
    shown.map_err(|e: tauri::Error| e.to_string())
}

/// What's going on, as the notch shows it: asleep at night, busy with a task, a song
/// (its colour, for the headphones).
#[tauri::command]
pub fn pet_mood(app: AppHandle, pet: tauri::State<Pet>, sleepy: bool, busy: bool, song: Option<String>) {
    let mut pet = pet.lock();
    (pet.sleepy, pet.busy, pet.song) = (sleepy, busy, song.clone());
    drop(pet);
    let _ = app.emit_to(LABEL, "kit-song", song);
}

/// Something was finished.
#[tauri::command]
pub fn pet_cheer(pet: tauri::State<Pet>) {
    if let Some(brain) = &mut pet.lock().brain {
        brain.cheer();
    }
}
