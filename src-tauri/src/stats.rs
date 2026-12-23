//! The System tab: how busy the PC is right now (`system_now`, asked every 1.5 s while the tab is
//! open) and what it is (`system_about`, asked once). Nothing is measured while the tab is closed.

use serde::Serialize;
use std::collections::HashMap;
use std::ffi::c_void;
use std::sync::Mutex;
use std::time::Instant;
use windows::Win32::Foundation::{CloseHandle, FILETIME};
use windows::Win32::NetworkManagement::IpHelper::{FreeMibTable, GetIfTable2, MIB_IF_TABLE2};
use windows::Win32::NetworkManagement::Ndis::IfOperStatusUp;
use windows::Win32::Storage::FileSystem::{GetDiskFreeSpaceExW, GetDriveTypeW, GetLogicalDrives, QueryDosDeviceW};
use windows::Win32::System::Diagnostics::ToolHelp::{CreateToolhelp32Snapshot, PROCESSENTRY32W, Process32FirstW, Process32NextW, TH32CS_SNAPPROCESS};
use windows::Win32::System::Performance::{
    PDH_FMT_COUNTERVALUE_ITEM_W, PDH_FMT_DOUBLE, PDH_HCOUNTER, PDH_HQUERY, PdhAddEnglishCounterW, PdhCloseQuery, PdhCollectQueryData,
    PdhGetFormattedCounterArrayW, PdhOpenQueryW,
};
use windows::Win32::System::Power::{GetSystemPowerStatus, SYSTEM_POWER_STATUS};
use windows::Win32::System::ProcessStatus::{K32GetProcessMemoryInfo, PROCESS_MEMORY_COUNTERS, PROCESS_MEMORY_COUNTERS_EX2};
use windows::Win32::System::SystemInformation::{GetTickCount64, GlobalMemoryStatusEx, MEMORYSTATUSEX};
use windows::Win32::System::Threading::{GetProcessTimes, GetSystemTimes, OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION};
use windows::core::{HSTRING, PCWSTR, w};
use winreg::RegKey;
use winreg::enums::HKEY_LOCAL_MACHINE;

fn ticks(t: FILETIME) -> u64 {
    ((t.dwHighDateTime as u64) << 32) | t.dwLowDateTime as u64
}

/// A meter's previous reading: (idle, total) processor time.
pub type CpuMark = Mutex<Option<(u64, u64)>>;

/// Percent of all cores in use since `last` was read, and the processor time that went by.
pub fn cpu_since(last: &CpuMark) -> (f64, u64) {
    let (mut idle, mut kernel, mut user) = (FILETIME::default(), FILETIME::default(), FILETIME::default());
    if unsafe { GetSystemTimes(Some(&mut idle), Some(&mut kernel), Some(&mut user)) }.is_err() {
        return (0.0, 0);
    }
    // Kernel time includes idle time.
    let (idle, total) = (ticks(idle), ticks(kernel) + ticks(user));
    match last.lock().unwrap().replace((idle, total)) {
        Some((idle0, total0)) if total > total0 => {
            let passed = total - total0;
            ((100.0 * (1.0 - idle.saturating_sub(idle0) as f64 / passed as f64)).clamp(0.0, 100.0), passed)
        }
        _ => (0.0, 0),
    }
}

/// (used, total) memory in bytes.
pub fn memory() -> (u64, u64) {
    let mut mem = MEMORYSTATUSEX { dwLength: size_of::<MEMORYSTATUSEX>() as u32, ..Default::default() };
    match unsafe { GlobalMemoryStatusEx(&mut mem) } {
        Ok(()) => (mem.ullTotalPhys - mem.ullAvailPhys, mem.ullTotalPhys),
        Err(_) => (0, 0),
    }
}

/// An app using the most of something: percent of the processor, or bytes of memory.
#[derive(Serialize, Clone, Debug)]
struct Top {
    name: String,
    value: f64,
}

#[derive(Serialize)]
struct Drive {
    name: String,
    used: u64,
    total: u64,
}

#[derive(Serialize)]
struct Power {
    percent: u8,
    plugged: bool,
    /// Seconds left on battery, when Windows has an estimate.
    left: Option<u32>,
}

#[derive(Serialize)]
pub struct Now {
    cpu: f64,
    ram_used: u64,
    ram_total: u64,
    /// None on a PC whose graphics driver doesn't report it.
    gpu: Option<f64>,
    drives: Vec<Drive>,
    battery: Option<Power>,
    /// Bytes per second over real network adapters.
    down: f64,
    up: f64,
    /// Seconds since Windows started.
    uptime: u64,
    top_cpu: Vec<Top>,
    top_ram: Vec<Top>,
}

/// The three biggest, leaving out what rounds to nothing.
fn biggest(by_app: HashMap<String, f64>, least: f64) -> Vec<Top> {
    let mut list: Vec<Top> = by_app.into_iter().filter(|(_, v)| *v >= least).map(|(name, value)| Top { name, value }).collect();
    list.sort_by(|a, b| b.value.total_cmp(&a.value).then_with(|| a.name.cmp(&b.name)));
    list.truncate(3);
    list
}

/// Processor time of each process at the last look. The start time tells a reused id apart.
static LAST_APPS: Mutex<Option<HashMap<(u32, u64), u64>>> = Mutex::new(None);

/// The apps using the most processor and memory, all processes of an app together. Processes Windows
/// won't let us look at (its own protected ones) are left out.
fn top_apps(passed: u64) -> (Vec<Top>, Vec<Top>) {
    let (mut cpu, mut ram, mut seen) = (HashMap::new(), HashMap::new(), HashMap::new());
    let mut last = LAST_APPS.lock().unwrap();
    unsafe {
        let Ok(snapshot) = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) else { return (vec![], vec![]) };
        let mut entry = PROCESSENTRY32W { dwSize: size_of::<PROCESSENTRY32W>() as u32, ..Default::default() };
        let mut more = Process32FirstW(snapshot, &mut entry).is_ok();
        while more {
            let id = entry.th32ProcessID;
            let end = entry.szExeFile.iter().position(|c| *c == 0).unwrap_or(entry.szExeFile.len());
            let file = String::from_utf16_lossy(&entry.szExeFile[..end]);
            if id != 0 && let Ok(process) = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, id) {
                let name = file.strip_suffix(".exe").or(file.strip_suffix(".EXE")).unwrap_or(&file).to_string();
                let (mut start, mut stop, mut kernel, mut user) = Default::default();
                if GetProcessTimes(process, &mut start, &mut stop, &mut kernel, &mut user).is_ok() {
                    let (key, time) = ((id, ticks(start)), ticks(kernel) + ticks(user));
                    if let Some(before) = last.as_ref().and_then(|l| l.get(&key)) && passed > 0 {
                        *cpu.entry(name.clone()).or_insert(0.0) += 100.0 * time.saturating_sub(*before) as f64 / passed as f64;
                    }
                    seen.insert(key, time);
                }
                *ram.entry(name).or_insert(0.0) += process_memory(process) as f64;
                let _ = CloseHandle(process);
            }
            more = Process32NextW(snapshot, &mut entry).is_ok();
        }
        let _ = CloseHandle(snapshot);
    }
    *last = Some(seen);
    (biggest(cpu, 0.5), biggest(ram, 1024.0 * 1024.0))
}

/// The memory only this process uses, like Task Manager shows; on older Windows, all it has loaded.
fn process_memory(process: windows::Win32::Foundation::HANDLE) -> usize {
    unsafe {
        let mut m = PROCESS_MEMORY_COUNTERS_EX2::default();
        let size = size_of::<PROCESS_MEMORY_COUNTERS_EX2>() as u32;
        if K32GetProcessMemoryInfo(process, (&raw mut m).cast(), size).as_bool() {
            return m.PrivateWorkingSetSize;
        }
        let mut m = PROCESS_MEMORY_COUNTERS::default();
        let ok = K32GetProcessMemoryInfo(process, &mut m, size_of::<PROCESS_MEMORY_COUNTERS>() as u32).as_bool();
        if ok { m.WorkingSetSize } else { 0 }
    }
}

/// The performance counter Task Manager reads for the graphics card. Opened once and kept, because
/// a percentage needs two readings.
struct Gpu {
    query: PDH_HQUERY,
    counter: PDH_HCOUNTER,
}
// SAFETY: only used under the GPU lock.
unsafe impl Send for Gpu {}
static GPU: Mutex<Option<Gpu>> = Mutex::new(None);

fn open_gpu() -> Option<Gpu> {
    unsafe {
        let mut query = PDH_HQUERY::default();
        if PdhOpenQueryW(PCWSTR::null(), 0, &mut query) != 0 {
            return None;
        }
        let mut counter = PDH_HCOUNTER::default();
        if PdhAddEnglishCounterW(query, w!(r"\GPU Engine(*)\Utilization Percentage"), 0, &mut counter) != 0 {
            PdhCloseQuery(query);
            return None;
        }
        PdhCollectQueryData(query);
        Some(Gpu { query, counter })
    }
}

/// Every engine (3D, video, copy...) summed over all processes; the busiest one counts. The names
/// look like `pid_1234_luid_0x0_0x1_phys_0_eng_0_engtype_3D`.
fn busiest_engine<'a>(readings: impl Iterator<Item = (&'a str, f64)>) -> f64 {
    let mut engines = HashMap::<&str, f64>::new();
    for (name, value) in readings {
        *engines.entry(name.split_once("_luid_").map_or(name, |(_, engine)| engine)).or_default() += value;
    }
    engines.into_values().fold(0.0, f64::max).min(100.0)
}

fn gpu() -> Option<f64> {
    let mut gpu = GPU.lock().unwrap();
    if gpu.is_none() {
        *gpu = open_gpu();
    }
    let g = gpu.as_ref()?;
    unsafe {
        if PdhCollectQueryData(g.query) != 0 {
            return None;
        }
        let (mut bytes, mut count) = (0, 0);
        PdhGetFormattedCounterArrayW(g.counter, PDH_FMT_DOUBLE, &mut bytes, &mut count, None);
        if bytes == 0 {
            return None;
        }
        // Aligned for the items at the start; the names they point to follow in the same buffer.
        let mut buffer = vec![0u64; (bytes as usize).div_ceil(8)];
        let items = buffer.as_mut_ptr().cast::<PDH_FMT_COUNTERVALUE_ITEM_W>();
        if PdhGetFormattedCounterArrayW(g.counter, PDH_FMT_DOUBLE, &mut bytes, &mut count, Some(items)) != 0 {
            return None;
        }
        let readings: Vec<(String, f64)> = std::slice::from_raw_parts(items, count as usize)
            .iter()
            .filter(|i| i.FmtValue.CStatus <= 1) // valid, or valid and new
            .filter_map(|i| Some((i.szName.to_string().ok()?, i.FmtValue.Anonymous.doubleValue)))
            .collect();
        Some(busiest_engine(readings.iter().map(|(n, v)| (n.as_str(), *v))))
    }
}

/// Whether a letter is a real disk. Google Drive and the like call theirs fixed too, with C:'s size,
/// and one made with `subst` is a folder.
fn real_disk(letter: &str) -> bool {
    let mut target = [0u16; 512];
    let n = unsafe { QueryDosDeviceW(&HSTRING::from(letter), Some(&mut target)) } as usize;
    String::from_utf16_lossy(&target[..n]).starts_with(r"\Device\HarddiskVolume")
}

/// The PC's own drives, the system's first.
fn drives() -> Vec<Drive> {
    let system = std::env::var("SystemDrive").unwrap_or_else(|_| "C:".into());
    let letters = unsafe { GetLogicalDrives() };
    let mut list: Vec<Drive> = Vec::new();
    let mut names: Vec<String> = (0..26u8).filter(|i| letters & (1 << i) != 0).map(|i| format!("{}:", (b'A' + i) as char)).collect();
    names.sort_by_key(|n| *n != system);
    for name in names {
        let root = HSTRING::from(format!("{name}\\"));
        const FIXED: u32 = 3;
        if unsafe { GetDriveTypeW(&root) } != FIXED || !real_disk(&name) {
            continue;
        }
        let (mut total, mut free) = (0u64, 0u64);
        if unsafe { GetDiskFreeSpaceExW(&root, None, Some(&mut total), Some(&mut free)) }.is_err() || total == 0 {
            continue;
        }
        list.push(Drive { name, used: total - free, total });
    }
    list
}

static LAST_NET: Mutex<Option<(Instant, u64, u64)>> = Mutex::new(None);

/// Bytes received and sent by the real adapters (not VPN or virtual ones on top, which would count twice).
fn traffic() -> Option<(u64, u64)> {
    unsafe {
        let mut table: *mut MIB_IF_TABLE2 = std::ptr::null_mut();
        if GetIfTable2(&mut table).is_err() || table.is_null() {
            return None;
        }
        let rows = std::slice::from_raw_parts((&raw const (*table).Table).cast::<windows::Win32::NetworkManagement::IpHelper::MIB_IF_ROW2>(), (*table).NumEntries as usize);
        const HARDWARE: u8 = 1;
        const FILTER: u8 = 2;
        let sum = rows
            .iter()
            .filter(|r| r.OperStatus == IfOperStatusUp && r.InterfaceAndOperStatusFlags._bitfield & (HARDWARE | FILTER) == HARDWARE)
            .fold((0, 0), |(down, up), r| (down + r.InOctets, up + r.OutOctets));
        FreeMibTable(table as *const c_void);
        Some(sum)
    }
}

fn network() -> (f64, f64) {
    let Some((down, up)) = traffic() else { return (0.0, 0.0) };
    let now = Instant::now();
    match LAST_NET.lock().unwrap().replace((now, down, up)) {
        // A long gap (the tab was closed) would show an average of all that time.
        Some((at, down0, up0)) if (200..10_000).contains(&now.duration_since(at).as_millis()) => {
            let s = now.duration_since(at).as_secs_f64();
            (down.saturating_sub(down0) as f64 / s, up.saturating_sub(up0) as f64 / s)
        }
        _ => (0.0, 0.0),
    }
}

fn power() -> Option<Power> {
    let b = crate::platform::battery()?;
    let mut s = SYSTEM_POWER_STATUS::default();
    let left = unsafe { GetSystemPowerStatus(&mut s) }.is_ok().then_some(s.BatteryLifeTime).filter(|t| *t != u32::MAX && !b.plugged);
    Some(Power { percent: b.percent, plugged: b.plugged, left })
}

static LAST_CPU: CpuMark = Mutex::new(None);

#[tauri::command]
pub async fn system_now() -> Result<Now, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let (cpu, passed) = cpu_since(&LAST_CPU);
        let (top_cpu, top_ram) = top_apps(passed);
        let (ram_used, ram_total) = memory();
        let (down, up) = network();
        Now {
            cpu, ram_used, ram_total, gpu: gpu(), drives: drives(), battery: power(), down, up,
            uptime: unsafe { GetTickCount64() } / 1000,
            top_cpu, top_ram,
        }
    })
    .await
    .map_err(|e| e.to_string())
}

#[derive(Serialize)]
pub struct About {
    name: String,
    windows: String,
    cpu: String,
    threads: usize,
    gpus: Vec<String>,
}

/// "Windows 11 25H2", without the edition (there's little room). The registry still calls Windows 11 "Windows 10".
fn windows_name(product: &str, version: &str, build: u32) -> String {
    let name = if build >= 22000 { "Windows 11".into() } else { product.split(' ').take(2).collect::<Vec<_>>().join(" ") };
    format!("{name} {version}").trim().to_string()
}

#[tauri::command]
pub async fn system_about() -> Result<About, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let hklm = RegKey::predef(HKEY_LOCAL_MACHINE);
        let text = |path: &str, value: &str| hklm.open_subkey(path).and_then(|k| k.get_value::<String, _>(value)).unwrap_or_default().trim().to_string();
        const VERSION: &str = r"SOFTWARE\Microsoft\Windows NT\CurrentVersion";
        const DISPLAYS: &str = r"SYSTEM\CurrentControlSet\Control\Class\{4d36e968-e325-11ce-bfc1-08002be10318}";
        let mut gpus: Vec<String> = Vec::new();
        for i in 0..8 {
            let name = text(&format!(r"{DISPLAYS}\{i:04}"), "DriverDesc");
            if !name.is_empty() && !name.starts_with("Microsoft") && !gpus.contains(&name) {
                gpus.push(name);
            }
        }
        About {
            name: std::env::var("COMPUTERNAME").unwrap_or_default(),
            windows: windows_name(&text(VERSION, "ProductName"), &text(VERSION, "DisplayVersion"), text(VERSION, "CurrentBuild").parse().unwrap_or(0)),
            cpu: text(r"HARDWARE\DESCRIPTION\System\CentralProcessor\0", "ProcessorNameString"),
            threads: std::thread::available_parallelism().map_or(0, |n| n.get()),
            gpus,
        }
    })
    .await
    .map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_busiest_engine_counts_every_process_on_it() {
        let r = [
            ("pid_1_luid_0x0_0x1_phys_0_eng_0_engtype_3D", 20.0),
            ("pid_2_luid_0x0_0x1_phys_0_eng_0_engtype_3D", 15.0),
            ("pid_2_luid_0x0_0x1_phys_0_eng_1_engtype_Copy", 30.0),
        ];
        assert_eq!(busiest_engine(r.into_iter()), 35.0);
        assert_eq!(busiest_engine([].into_iter()), 0.0);
    }

    #[test]
    fn windows_11_is_called_that() {
        assert_eq!(windows_name("Windows 10 Home", "25H2", 26200), "Windows 11 25H2");
        assert_eq!(windows_name("Windows 10 Pro", "22H2", 19045), "Windows 10 22H2");
    }

    #[test]
    fn this_pc_can_be_measured() {
        let mark = Mutex::new(None);
        cpu_since(&mark);
        top_apps(0);
        std::thread::sleep(std::time::Duration::from_millis(300));
        let (cpu, passed) = cpu_since(&mark);
        assert!((0.0..=100.0).contains(&cpu) && passed > 0);
        let (used, total) = memory();
        assert!(used > 0 && used < total);
        let (_, ram) = top_apps(passed);
        assert_eq!(ram.len(), 3);
        assert!(ram.iter().all(|a| (a.value as u64) < total), "{ram:?}");
        let d = drives();
        assert!(!d.is_empty() && d.iter().all(|d| d.used <= d.total));
    }
}
