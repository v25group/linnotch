//! Quick controls (src/features/controls/controls.tsx): sets the volume, brightness, microphone mute
//! and sound output, and keeps the PC awake. system.rs watches volume and brightness for changes.

use std::sync::Mutex;
use std::sync::mpsc::{RecvTimeoutError, Sender, channel};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use windows::Win32::Foundation::PROPERTYKEY;
use windows::Win32::Media::Audio::Endpoints::IAudioEndpointVolume;
use windows::Win32::Media::Audio::{
    DEVICE_STATE_ACTIVE, EDataFlow, ERole, IMMDevice, IMMDeviceEnumerator, MMDeviceEnumerator, eCapture, eCommunications, eConsole, eMultimedia, eRender,
};
use windows::Win32::System::Com::{CLSCTX_ALL, COINIT_MULTITHREADED, CoCreateInstance, CoInitializeEx, CoTaskMemFree, STGM_READ};
use windows::Win32::System::Power::{ES_CONTINUOUS, ES_DISPLAY_REQUIRED, ES_SYSTEM_REQUIRED, SetThreadExecutionState};
use windows::core::{GUID, HSTRING, PCWSTR};

use crate::system::{Volume, read_volume};

#[derive(Serialize)]
pub struct Output {
    id: String,
    name: String,
    on: bool,
}

#[derive(Serialize)]
pub struct Controls {
    volume: Option<Volume>,
    /// The built-in screen's; None where there isn't one.
    brightness: Option<u8>,
    /// Whether the microphone is muted; None without one.
    mic_muted: Option<bool>,
    outputs: Vec<Output>,
}

pub(crate) type Res<T> = windows::core::Result<T>;

/// Runs `f` off the main thread, with COM ready.
pub(crate) async fn com<T: Send + 'static>(f: impl FnOnce() -> Result<T, String> + Send + 'static) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _ = unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) };
        f()
    })
    .await
    .map_err(|e| e.to_string())?
}

pub(crate) fn devices() -> Res<IMMDeviceEnumerator> {
    unsafe { CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL) }
}

fn id_of(device: &IMMDevice) -> Res<String> {
    unsafe {
        let id = device.GetId()?;
        let text = id.to_string().unwrap_or_default();
        CoTaskMemFree(Some(id.0 as _));
        Ok(text)
    }
}

/// "Speakers (Realtek(R) Audio)".
fn name_of(device: &IMMDevice) -> Res<String> {
    const FRIENDLY_NAME: PROPERTYKEY = PROPERTYKEY { fmtid: GUID::from_u128(0xa45c254e_df1c_4efd_8020_67d146a850e0), pid: 14 };
    unsafe { Ok(device.OpenPropertyStore(STGM_READ)?.GetValue(&FRIENDLY_NAME)?.to_string()) }
}

fn level_of(all: &IMMDeviceEnumerator, flow: EDataFlow, role: ERole) -> Res<IAudioEndpointVolume> {
    unsafe { all.GetDefaultAudioEndpoint(flow, role)?.Activate(CLSCTX_ALL, None) }
}

/// The microphones apps get: the usual one, and the one for calls, which can be another.
fn mics() -> Vec<IAudioEndpointVolume> {
    let Ok(all) = devices() else { return vec![] };
    [eConsole, eCommunications].into_iter().filter_map(|role| level_of(&all, eCapture, role).ok()).collect()
}

/// Muted only if none of them can be heard.
fn mic_muted() -> Option<bool> {
    let mics = mics();
    (!mics.is_empty()).then(|| mics.iter().all(|m| unsafe { m.GetMute() }.is_ok_and(|b| b.as_bool())))
}

fn outputs() -> Res<Vec<Output>> {
    let all = devices()?;
    unsafe {
        let current = all.GetDefaultAudioEndpoint(eRender, eConsole).and_then(|d| id_of(&d)).unwrap_or_default();
        let found = all.EnumAudioEndpoints(eRender, DEVICE_STATE_ACTIVE)?;
        Ok((0..found.GetCount()?)
            .filter_map(|i| {
                let device = found.Item(i).ok()?;
                let id = id_of(&device).ok()?;
                Some(Output { on: id == current, name: name_of(&device).ok()?, id })
            })
            .collect())
    }
}

#[tauri::command]
pub async fn controls_now() -> Result<Controls, String> {
    com(|| {
        let volume = devices().and_then(|all| level_of(&all, eRender, eConsole)).ok().as_ref().and_then(read_volume);
        Ok(Controls { volume, brightness: crate::system::brightness(), mic_muted: mic_muted(), outputs: outputs().unwrap_or_default() })
    })
    .await
}

/// Moving the volume also unmutes, as in Windows' own slider.
#[tauri::command]
pub async fn volume_set(percent: u8) -> Result<(), String> {
    com(move || {
        let set = || unsafe {
            let level = level_of(&devices()?, eRender, eConsole)?;
            level.SetMasterVolumeLevelScalar(percent.min(100) as f32 / 100.0, std::ptr::null())?;
            if percent > 0 { level.SetMute(false, std::ptr::null()) } else { Ok(()) }
        };
        set().map_err(|e: windows::core::Error| format!("Couldn't change the volume: {}", e.message()))
    })
    .await
}

#[tauri::command]
pub async fn volume_mute(on: bool) -> Result<(), String> {
    com(move || {
        let set = || unsafe { level_of(&devices()?, eRender, eConsole)?.SetMute(on, std::ptr::null()) };
        set().map_err(|e| format!("Couldn't mute the sound: {}", e.message()))
    })
    .await
}

/// Mutes or unmutes the microphone for every app; without `on`, the other way round from now.
/// Returns whether it's muted, as read back from Windows.
#[tauri::command]
pub async fn mic_mute(on: Option<bool>) -> Result<bool, String> {
    com(move || {
        let on = on.unwrap_or(!mic_muted().ok_or("There's no microphone.")?);
        for mic in mics() {
            unsafe { mic.SetMute(on, std::ptr::null()) }.map_err(|e| format!("Couldn't change the microphone: {}", e.message()))?;
        }
        mic_muted().ok_or_else(|| "There's no microphone.".into())
    })
    .await
}

#[derive(Deserialize)]
#[serde(rename = "WmiMonitorBrightnessMethods")]
struct Screen {
    #[serde(rename = "__Path")]
    path: String,
}

#[derive(Serialize)]
#[serde(rename_all = "PascalCase")]
struct SetBrightness {
    timeout: u32,
    brightness: u8,
}

#[tauri::command]
pub async fn brightness_set(percent: u8) -> Result<(), String> {
    com(move || {
        let set = || -> wmi::WMIResult<()> {
            let wmi = wmi::WMIConnection::with_namespace_path("ROOT\\WMI")?;
            for screen in wmi.query::<Screen>()? {
                wmi.exec_instance_method::<Screen, ()>(&screen.path, "WmiSetBrightness", SetBrightness { timeout: 0, brightness: percent.min(100) })?;
            }
            Ok(())
        };
        set().map_err(|e| format!("Couldn't change the brightness: {e}"))
    })
    .await
}

/// Windows has no documented way to choose the output; this is what its own sound settings use, and
/// every app that switches devices. Only the last method is called, the others hold its place.
#[allow(non_snake_case, dead_code)]
mod policy {
    use windows::Win32::Media::Audio::ERole;
    use windows::core::{HRESULT, IUnknown, PCWSTR, interface};

    #[interface("f8679f50-850a-41cf-9c72-430f290290c8")]
    pub unsafe trait IPolicyConfig: IUnknown {
        unsafe fn GetMixFormat(&self) -> HRESULT;
        unsafe fn GetDeviceFormat(&self) -> HRESULT;
        unsafe fn ResetDeviceFormat(&self) -> HRESULT;
        unsafe fn SetDeviceFormat(&self) -> HRESULT;
        unsafe fn GetProcessingPeriod(&self) -> HRESULT;
        unsafe fn SetProcessingPeriod(&self) -> HRESULT;
        unsafe fn GetShareMode(&self) -> HRESULT;
        unsafe fn SetShareMode(&self) -> HRESULT;
        unsafe fn GetPropertyValue(&self) -> HRESULT;
        unsafe fn SetPropertyValue(&self) -> HRESULT;
        pub unsafe fn SetDefaultEndpoint(&self, id: PCWSTR, role: ERole) -> HRESULT;
    }
}
const POLICY_CONFIG: GUID = GUID::from_u128(0x870af99c_171d_4f9e_af0d_e63df40c2bc9);

#[tauri::command]
pub async fn output_set(id: String) -> Result<(), String> {
    com(move || {
        if !outputs().is_ok_and(|all| all.iter().any(|o| o.id == id)) {
            return Err("That device isn't connected any more.".into());
        }
        let set = || unsafe {
            let policy: policy::IPolicyConfig = CoCreateInstance(&POLICY_CONFIG, None, CLSCTX_ALL)?;
            let id = HSTRING::from(&id);
            [eConsole, eMultimedia, eCommunications].into_iter().try_for_each(|role| policy.SetDefaultEndpoint(PCWSTR(id.as_ptr()), role).ok())
        };
        set().map_err(|e: windows::core::Error| format!("Couldn't switch the sound: {}", e.message()))
    })
    .await
}

/// Keeping awake: until when (Unix ms; 0 is until it's turned off), and what ends it early.
struct Awake {
    until: i64,
    _stop: Sender<()>,
}
static AWAKE: Mutex<Option<Awake>> = Mutex::new(None);

fn now_ms() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_millis() as i64)
}

fn awake() -> Option<i64> {
    AWAKE.lock().unwrap().as_ref().map(|a| a.until).filter(|&until| until == 0 || until > now_ms())
}

/// Until when the PC is kept awake: 0 is until it's turned off, None is not at all.
#[tauri::command]
pub fn awake_now() -> Option<i64> {
    awake()
}

/// Keeps the PC and its screen on for some minutes, 0 for until it's turned off; None stops. Windows
/// ties the request to the thread that made it, so one waits here, and it ends with linnotch.
#[tauri::command]
pub fn awake_set(minutes: Option<u32>) -> Option<i64> {
    let mut current = AWAKE.lock().unwrap();
    // Dropping the sender wakes the last thread, which lets the PC sleep again.
    *current = None;
    let minutes = minutes?;
    let until = if minutes == 0 { 0 } else { now_ms() + minutes as i64 * 60_000 };
    let (stop, stopped) = channel::<()>();
    *current = Some(Awake { until, _stop: stop });
    std::thread::spawn(move || {
        unsafe { SetThreadExecutionState(ES_CONTINUOUS | ES_SYSTEM_REQUIRED | ES_DISPLAY_REQUIRED) };
        // Short waits, so the clock decides even if the PC was put to sleep meanwhile.
        while until == 0 || now_ms() < until {
            let left = if until == 0 { 60_000 } else { (until - now_ms()).clamp(1, 60_000) };
            if stopped.recv_timeout(Duration::from_millis(left as u64)) != Err(RecvTimeoutError::Timeout) {
                break;
            }
        }
        unsafe { SetThreadExecutionState(ES_CONTINUOUS) };
    });
    Some(until)
}

/// The arguments for Windows' shutdown.exe. No waiting time: with one, Windows closes apps by force.
/// Like this an app with unsaved work can still stop it, as from the Start menu.
fn power_args(action: &str) -> Option<&'static [&'static str]> {
    match action {
        "shutdown" => Some(&["/s", "/hybrid", "/t", "0"]),
        "restart" => Some(&["/r", "/t", "0"]),
        _ => None,
    }
}

/// Shuts the PC down or restarts it. The UI asks first.
#[tauri::command]
pub async fn power(action: String) -> Result<(), String> {
    com(move || {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        let args = power_args(&action).ok_or("unknown action")?;
        let exe = std::path::Path::new(&std::env::var_os("SystemRoot").unwrap_or_else(|| r"C:\Windows".into())).join(r"System32\shutdown.exe");
        let done = std::process::Command::new(exe).args(args).creation_flags(CREATE_NO_WINDOW).status().map_err(|e| e.to_string())?;
        if done.success() { Ok(()) } else { Err(format!("Windows wouldn't {}.", if action == "restart" { "restart" } else { "shut down" })) }
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn turning_off_never_forces_apps_to_close() {
        for action in ["shutdown", "restart"] {
            let args = power_args(action).unwrap();
            assert!(args.ends_with(&["/t", "0"]) && !args.contains(&"/f"));
        }
        assert!(power_args("/m").is_none());
    }

    #[test]
    fn staying_awake_ends_when_told() {
        assert_eq!(awake_now(), None);
        assert_eq!(awake_set(Some(0)), Some(0));
        assert_eq!(awake_now(), Some(0));
        let until = awake_set(Some(30)).unwrap();
        assert!((until - now_ms() - 30 * 60_000).abs() < 2_000);
        assert_eq!((awake_set(None), awake_now()), (None, None));
    }
}
