//! The volume of each app (src/features/controls/mixer.tsx), as in Windows' own volume mixer. Windows
//! keeps what's set here, also after a restart. Only looked at while the list is open.

use serde::Serialize;
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Mutex;
use windows::Win32::Foundation::{CloseHandle, S_OK};
use windows::Win32::Media::Audio::{AudioSessionStateActive, AudioSessionStateExpired, DEVICE_STATE_ACTIVE, IAudioSessionControl2, IAudioSessionManager2, ISimpleAudioVolume, eRender};
use windows::Win32::System::Com::CLSCTX_ALL;
use windows::Win32::System::Diagnostics::ToolHelp::{CreateToolhelp32Snapshot, PROCESSENTRY32W, Process32FirstW, Process32NextW, TH32CS_SNAPPROCESS};
use windows::core::Interface;

use crate::controls::{Res, com, devices};

const SYSTEM: &str = "system";

#[derive(Serialize)]
pub struct App {
    /// Its program file, or "system" for Windows' own sounds.
    id: String,
    name: String,
    icon: Option<String>,
    percent: u8,
    muted: bool,
    /// Making sound right now (or has a stream open).
    playing: bool,
}

/// One stream of an app. A browser has several, one for each tab that plays.
struct Stream {
    id: String,
    level: ISimpleAudioVolume,
    playing: bool,
}

/// Each process' parent.
fn parents() -> HashMap<u32, u32> {
    let mut map = HashMap::new();
    unsafe {
        let Ok(all) = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) else { return map };
        let mut entry = PROCESSENTRY32W { dwSize: size_of::<PROCESSENTRY32W>() as u32, ..Default::default() };
        let mut more = Process32FirstW(all, &mut entry).is_ok();
        while more {
            map.insert(entry.th32ProcessID, entry.th32ParentProcessID);
            more = Process32NextW(all, &mut entry).is_ok();
        }
        let _ = CloseHandle(all);
    }
    map
}

/// Apps built on WebView2 (WhatsApp, Teams, linnotch) play their sound from msedgewebview2.exe: the
/// app is the one that started it.
fn owner(mut pid: u32, exe_of: impl Fn(u32) -> Option<PathBuf>, parents: impl FnOnce() -> HashMap<u32, u32>) -> Option<PathBuf> {
    let webview = |p: &PathBuf| p.file_name().is_some_and(|n| n.eq_ignore_ascii_case("msedgewebview2.exe"));
    let own = exe_of(pid)?;
    if !webview(&own) {
        return Some(own);
    }
    let parents = parents();
    for _ in 0..8 {
        let Some(up) = parents.get(&pid).copied().filter(|p| *p != 0) else { break };
        pid = up;
        match exe_of(pid) {
            Some(exe) if !webview(&exe) => return Some(exe),
            Some(_) => {}
            None => break,
        }
    }
    Some(own)
}

/// On every output that's connected: an app can have one of its own.
fn streams() -> Res<Vec<Stream>> {
    let mut found = vec![];
    unsafe {
        let outputs = devices()?.EnumAudioEndpoints(eRender, DEVICE_STATE_ACTIVE)?;
        for i in 0..outputs.GetCount()? {
            let Ok(sessions) = outputs.Item(i).and_then(|d| d.Activate::<IAudioSessionManager2>(CLSCTX_ALL, None)).and_then(|m| m.GetSessionEnumerator()) else { continue };
            for n in 0..sessions.GetCount().unwrap_or(0) {
                let stream = || -> Option<Stream> {
                    let session: IAudioSessionControl2 = sessions.GetSession(n).ok()?.cast().ok()?;
                    let state = session.GetState().ok()?;
                    if state == AudioSessionStateExpired {
                        return None;
                    }
                    let id = if session.IsSystemSoundsSession() == S_OK { SYSTEM.to_string() } else {
                        owner(session.GetProcessId().ok()?, crate::dev::exe_of, parents)?.to_string_lossy().into_owned()
                    };
                    Some(Stream { id, level: session.cast().ok()?, playing: state == AudioSessionStateActive })
                };
                found.extend(stream());
            }
        }
    }
    Ok(found)
}

/// Programs without a name of their own go by their file's: "WhatsApp.Root" -> "WhatsApp".
fn tidy(name: &str, exe: &str) -> String {
    if std::path::Path::new(exe).file_stem().is_none_or(|s| s != name) {
        return name.to_string();
    }
    name.split('.').next().filter(|n| !n.is_empty()).unwrap_or(name).replace('_', " ")
}

/// Name and icon of each program, looked up once.
static KNOWN: Mutex<Option<HashMap<String, (String, Option<String>)>>> = Mutex::new(None);

fn look(id: &str) -> (String, Option<String>) {
    if id == SYSTEM {
        return ("System sounds".into(), None);
    }
    if let Some(known) = KNOWN.lock().unwrap().as_ref().and_then(|k| k.get(id).cloned()) {
        return known;
    }
    let found = (tidy(&crate::openwith::display_name(id, id), id), crate::openwith::icon(id, 0).or_else(|| crate::openwith::path_image(id, false)));
    KNOWN.lock().unwrap().get_or_insert_default().insert(id.to_string(), found.clone());
    found
}

/// Playing first, then by name, Windows' own sounds last.
#[tauri::command]
pub async fn mixer_now() -> Result<Vec<App>, String> {
    com(|| {
        let mut apps: Vec<App> = vec![];
        for s in streams().map_err(|e| format!("Couldn't read the apps' volume: {}", e.message()))? {
            let (percent, muted) = unsafe { (s.level.GetMasterVolume().unwrap_or(1.0), s.level.GetMute().is_ok_and(|m| m.as_bool())) };
            let percent = (percent * 100.0).round() as u8;
            if let Some(app) = apps.iter_mut().find(|a| a.id == s.id) {
                // The stream that plays is the one that counts.
                if s.playing && !app.playing {
                    app.percent = percent;
                }
                app.muted &= muted;
                app.playing |= s.playing;
            } else {
                let (name, icon) = look(&s.id);
                apps.push(App { id: s.id, name, icon, percent, muted, playing: s.playing });
            }
        }
        apps.sort_by_key(|a| (a.id == SYSTEM, !a.playing, a.name.to_lowercase()));
        Ok(apps)
    })
    .await
}

fn change(id: String, f: impl Fn(&ISimpleAudioVolume) -> Res<()>) -> Result<(), String> {
    let mut any = false;
    for s in streams().map_err(|e| e.message())?.iter().filter(|s| s.id == id) {
        f(&s.level).map_err(|e| format!("Couldn't change that app's volume: {}", e.message()))?;
        any = true;
    }
    any.then_some(()).ok_or_else(|| "That app isn't playing any more.".into())
}

/// Moving it also unmutes, like the main volume.
#[tauri::command]
pub async fn mixer_set(id: String, percent: u8) -> Result<(), String> {
    com(move || change(id, |l| unsafe {
        l.SetMasterVolume(percent.min(100) as f32 / 100.0, std::ptr::null())?;
        if percent > 0 { l.SetMute(false, std::ptr::null()) } else { Ok(()) }
    })).await
}

#[tauri::command]
pub async fn mixer_mute(id: String, on: bool) -> Result<(), String> {
    com(move || change(id, |l| unsafe { l.SetMute(on, std::ptr::null()) })).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_webview_counts_as_the_app_that_started_it() {
        let exe = |pid| Some(PathBuf::from(match pid { 1 => r"C:\WhatsApp.exe", 2 | 3 => r"C:\Edge\msedgewebview2.exe", 4 => r"C:\Spotify.exe", _ => return None }));
        let up = || HashMap::from([(3, 2), (2, 1), (5, 9)]);
        assert_eq!(owner(3, exe, up), Some(r"C:\WhatsApp.exe".into()));
        assert_eq!(owner(4, exe, || panic!("not needed")), Some(r"C:\Spotify.exe".into()));
        assert_eq!(owner(3, exe, || HashMap::from([(3, 3)])), Some(r"C:\Edge\msedgewebview2.exe".into()), "nobody known above it");
        assert_eq!(owner(7, exe, up), None);
    }

    #[test]
    fn file_names_are_tidied_and_real_names_kept() {
        assert_eq!(tidy("WhatsApp.Root", r"C:\WhatsApp.Root.exe"), "WhatsApp");
        assert_eq!(tidy("UltraViewer_Desktop", r"C:\UltraViewer_Desktop.exe"), "UltraViewer Desktop");
        assert_eq!(tidy("Some App 2.0", r"C:\some.exe"), "Some App 2.0");
    }

    /// What this PC has, nothing changed: cargo test -- --ignored --nocapture this_pc
    #[test]
    #[ignore]
    fn this_pc() {
        for a in tauri::async_runtime::block_on(mixer_now()).unwrap() {
            println!("{} | {} | {}% muted {} playing {} | icon {}", a.name, a.id, a.percent, a.muted, a.playing, a.icon.map_or(0, |i| i.len()));
        }
    }

    /// Opens a silent stream of its own, so no other app's volume is touched.
    #[test]
    fn sets_the_volume_of_one_app_only() {
        use windows::Win32::Media::Audio::{AUDCLNT_SHAREMODE_SHARED, IAudioClient, eConsole};
        use windows::Win32::System::Com::{COINIT_MULTITHREADED, CoInitializeEx};
        let _ = unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) };
        let open = || unsafe {
            let client: IAudioClient = devices()?.GetDefaultAudioEndpoint(eRender, eConsole)?.Activate(CLSCTX_ALL, None)?;
            client.Initialize(AUDCLNT_SHAREMODE_SHARED, 0, 1_000_000, 0, client.GetMixFormat()?, None)?;
            Res::Ok(client)
        };
        let Ok(_stream) = open() else { return eprintln!("skipped: no sound output") };
        let id = std::env::current_exe().unwrap().to_string_lossy().into_owned();
        let now = || tauri::async_runtime::block_on(mixer_now()).unwrap();
        let mine = |apps: &[App]| apps.iter().find(|a| a.id.eq_ignore_ascii_case(&id)).map(|a| (a.percent, a.muted)).expect("its own stream is listed");
        let others = |apps: &[App]| { let mut o: Vec<_> = apps.iter().filter(|a| !a.id.eq_ignore_ascii_case(&id)).map(|a| (a.id.clone(), a.percent, a.muted)).collect(); o.sort(); o };
        let before = now();
        let my = before.iter().find(|a| a.id.eq_ignore_ascii_case(&id)).unwrap().id.clone();
        tauri::async_runtime::block_on(mixer_set(my.clone(), 37)).unwrap();
        tauri::async_runtime::block_on(mixer_mute(my.clone(), true)).unwrap();
        assert_eq!(mine(&now()), (37, true));
        tauri::async_runtime::block_on(mixer_set(my.clone(), 100)).unwrap();
        let after = now();
        assert_eq!(mine(&after), (100, false), "moving it unmutes");
        assert_eq!(others(&before), others(&after));
        assert!(tauri::async_runtime::block_on(mixer_set("C:\\no.exe".into(), 10)).is_err());
    }
}
