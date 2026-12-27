use serde::Serialize;
use std::path::Path;
use std::process::{Command, Stdio};
use tauri::{AppHandle, State};

use crate::config::{AppConfig, AppState};
use crate::ffmpeg::{self, FfmpegStatus};
use crate::no_window;

#[tauri::command]
pub fn get_config(state: State<AppState>) -> AppConfig {
    state.config.lock().unwrap().clone()
}

#[tauri::command]
pub fn save_config(
    app: AppHandle,
    state: State<AppState>,
    config: AppConfig,
) -> Result<(), String> {
    *state.config.lock().unwrap() = config.clone();
    config.save(&app)
}

/// App version from tauri.conf.json, shown in the status bar and About row.
#[tauri::command]
pub fn app_version(app: AppHandle) -> String {
    app.package_info().version.to_string()
}

/// Which ffmpeg/ffprobe will run and which version they report.
#[tauri::command(async)]
pub fn ffmpeg_status(app: AppHandle) -> FfmpegStatus {
    ffmpeg::status(&app)
}

/// Media metadata for a local file, as the raw ffprobe JSON document.
#[tauri::command(async)]
pub fn probe_media(app: AppHandle, path: String) -> Result<serde_json::Value, String> {
    let ffprobe = ffmpeg::resolve(&app, &ffmpeg::custom_dir(&app))?
        .ffprobe
        .ok_or("ffprobe not found")?;
    let output = no_window(&mut Command::new(ffprobe))
        .args([
            "-v",
            "error",
            "-print_format",
            "json",
            "-show_format",
            "-show_streams",
        ])
        .arg(&path)
        .stdin(Stdio::null())
        .output()
        .map_err(|e| e.to_string())?;
    serde_json::from_slice(&output.stdout).map_err(|_| {
        let reason = String::from_utf8_lossy(&output.stderr).trim().to_string();
        if reason.is_empty() {
            "not a media file".into()
        } else {
            reason
        }
    })
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DisplayInfo {
    /// Zero-based index; the UI numbers monitors "Display N" as index + 1.
    pub index: usize,
    /// Label base, e.g. "Display 1".
    pub name: String,
    pub width: u32,
    pub height: u32,
    /// The monitor carrying the desktop origin (0,0) / taskbar.
    pub primary: bool,
    /// Virtual-desktop origin, for gdigrab's `-offset_x` / `-offset_y`.
    pub x: i32,
    pub y: i32,
}

/// Monitors for the recorder tab's source picker: primary first, then
/// top-to-bottom / left-to-right, so "Display N" keeps a stable meaning.
#[tauri::command(async)]
#[allow(unused_variables)]
pub fn list_displays() -> Result<Vec<DisplayInfo>, String> {
    #[cfg(windows)]
    unsafe extern "system" fn collect(
        hmon: windows::Win32::Graphics::Gdi::HMONITOR,
        _hdc: windows::Win32::Graphics::Gdi::HDC,
        _rect: *mut windows::Win32::Foundation::RECT,
        lparam: windows::Win32::Foundation::LPARAM,
    ) -> windows::core::BOOL {
        let out = &mut *(lparam.0 as *mut Vec<DisplayInfo>);
        // MONITORINFOF_PRIMARY sits in WindowsAndMessaging, not Gdi.
        use windows::Win32::Graphics::Gdi::{GetMonitorInfoW, MONITORINFOEXW};
        use windows::Win32::UI::WindowsAndMessaging::MONITORINFOF_PRIMARY;
        let mut info = MONITORINFOEXW::default();
        info.monitorInfo.cbSize = std::mem::size_of::<MONITORINFOEXW>() as u32;
        if GetMonitorInfoW(hmon, &mut info.monitorInfo).as_bool() {
            let rc = info.monitorInfo.rcMonitor;
            out.push(DisplayInfo {
                index: 0,
                name: String::new(),
                width: (rc.right - rc.left).max(0) as u32,
                height: (rc.bottom - rc.top).max(0) as u32,
                primary: info.monitorInfo.dwFlags & MONITORINFOF_PRIMARY != 0,
                x: rc.left,
                y: rc.top,
            });
        }
        windows::core::BOOL(1)
    }

    #[cfg(windows)]
    {
        use windows::Win32::Foundation::LPARAM;
        use windows::Win32::Graphics::Gdi::EnumDisplayMonitors;
        let mut monitors: Vec<DisplayInfo> = Vec::new();
        // Safe: the callback only appends to the vector we own below.
        if !unsafe {
            EnumDisplayMonitors(
                None,
                None,
                Some(collect),
                LPARAM(&mut monitors as *mut _ as isize),
            )
        }
        .as_bool()
        {
            return Err("EnumDisplayMonitors failed".into());
        }
        monitors.sort_by_key(|d| (!d.primary, d.y, d.x));
        for (i, d) in monitors.iter_mut().enumerate() {
            d.index = i;
            d.name = format!("Display {}", i + 1);
        }
        Ok(monitors)
    }
    #[cfg(not(windows))]
    {
        Err("display enumeration is only supported on Windows".into())
    }
}

/// Microphone (input) device names for the recorder tab, de-duplicated in
/// host order — the same names the audio capture matches devices by.
#[tauri::command(async)]
pub fn list_mics() -> Result<Vec<String>, String> {
    crate::recaudio::list_mics()
}

/// Live microphone input level (RMS dBFS × 10, -900..=0) for the recorder
/// tab's level bar; started/stopped by the UI, polled ~7×/s.
#[tauri::command(async)]
pub fn start_mic_meter(
    state: State<'_, crate::recaudio::MicMeterState>,
    device: String,
) -> Result<(), String> {
    crate::recaudio::start_mic_meter(&state, device)
}

#[tauri::command(async)]
pub fn stop_mic_meter(state: State<'_, crate::recaudio::MicMeterState>) {
    crate::recaudio::stop_mic_meter(&state);
}

#[tauri::command(async)]
pub fn get_mic_level(state: State<'_, crate::recaudio::MicMeterState>) -> i32 {
    crate::recaudio::get_mic_level(&state)
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PathEntry {
    pub path: String,
    pub name: String,
    pub is_dir: bool,
    /// File size in bytes (0 for folders).
    pub size: u64,
}

fn path_entry(path: &Path) -> Option<PathEntry> {
    let meta = std::fs::metadata(path).ok()?;
    let is_dir = meta.is_dir();
    Some(PathEntry {
        path: path.to_string_lossy().into_owned(),
        name: path.file_name()?.to_string_lossy().into_owned(),
        is_dir,
        size: if is_dir { 0 } else { meta.len() },
    })
}

/// Names, kinds and sizes of dropped paths.
#[tauri::command(async)]
pub fn classify_paths(paths: Vec<String>) -> Vec<PathEntry> {
    paths.iter().filter_map(|p| path_entry(Path::new(p))).collect()
}

/// Files directly inside a folder (optionally filtered by extension), sorted by name.
#[tauri::command(async)]
pub fn list_dir(path: String, exts: Option<Vec<String>>) -> Result<Vec<PathEntry>, String> {
    let entries = std::fs::read_dir(&path).map_err(|e| format!("{path}: {e}"))?;
    let wanted: Vec<String> = exts
        .unwrap_or_default()
        .iter()
        .map(|e| e.trim_start_matches('.').to_ascii_lowercase())
        .collect();
    let mut files: Vec<PathEntry> = entries
        .flatten()
        .filter_map(|e| path_entry(&e.path()))
        .filter(|p| {
            !p.is_dir
                && (wanted.is_empty()
                    || Path::new(&p.path)
                        .extension()
                        .is_some_and(|ext| wanted.contains(&ext.to_string_lossy().to_ascii_lowercase())))
        })
        .collect();
    files.sort_by(|a, b| a.name.cmp(&b.name));
    Ok(files)
}

/// Open a file or folder with the system default, or reveal a file in its folder.
#[tauri::command(async)]
#[allow(unused_variables)]
pub fn open_path(path: String, reveal: bool) -> Result<(), String> {
    let target = Path::new(&path);
    if !target.exists() {
        return Err(format!("not found: {path}"));
    }
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        let mut cmd = Command::new("explorer");
        if reveal && target.is_file() {
            // explorer wants the quotes inside the argument: /select,"C:\dir\file.mp4"
            cmd.raw_arg(format!("/select,\"{}\"", target.display()));
        } else {
            cmd.arg(target);
        }
        cmd.spawn().map_err(|e| e.to_string())?;
    }
    #[cfg(target_os = "macos")]
    {
        let mut cmd = Command::new("open");
        if reveal && target.is_file() {
            cmd.arg("-R");
        }
        cmd.arg(target).spawn().map_err(|e| e.to_string())?;
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        Command::new("xdg-open")
            .arg(target)
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command(async)]
pub fn write_text_file(path: String, content: String) -> Result<(), String> {
    std::fs::write(&path, content).map_err(|e| format!("{path}: {e}"))
}

/// A sensible folder for outputs when the source has none (streams, recordings).
#[tauri::command(async)]
pub fn default_output_dir(app: AppHandle) -> Result<String, String> {
    use tauri::Manager;
    let dir = app
        .path()
        .video_dir()
        .or_else(|_| app.path().app_data_dir().map(|d| d.join("output")))
        .map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.to_string_lossy().into_owned())
}

/// The icon set through WM_SETICON, so a state change frees the previous one.
/// Stored as the raw handle value; "default" clears the slots back to the
/// exe's own icon, so the handle becomes irrelevant.
#[cfg(windows)]
static TASKBAR_ICON: std::sync::Mutex<Option<isize>> = std::sync::Mutex::new(None);

/// Taskbar icon variants (64px PNGs from scripts/gen-icon.mjs) applied
/// through WM_SETICON; "default" puts the blue app icon back.
#[cfg(windows)]
const TASKBAR_ICONS: &[(&str, &[u8])] = &[
    ("default", include_bytes!("../../icons/icon-default.png")),
    ("recording", include_bytes!("../../icons/icon-recording.png")),
    ("error", include_bytes!("../../icons/icon-error.png")),
];

/// Swap the window's big and small icons — the big one is what the Windows
/// taskbar displays — so a running recording is visible at a glance.
/// "default" restores the blue app icon (clearing the slots would only show
/// a generic icon: Tauri never registers a class icon). Tauri's own
/// `set_icon` fills only the small slot, hence the raw messages.
#[tauri::command]
pub fn set_taskbar_icon(app: AppHandle, state: String) -> Result<(), String> {
    #[cfg(windows)]
    {
        use windows::Win32::Foundation::{LPARAM, WPARAM};
        use windows::Win32::UI::WindowsAndMessaging::{
            CreateIconFromResourceEx, DestroyIcon, SendMessageW, HICON, ICON_BIG, ICON_SMALL,
            LR_DEFAULTCOLOR, LR_DEFAULTSIZE, WM_SETICON,
        };
        use tauri::Manager;

        let bytes = TASKBAR_ICONS
            .iter()
            .find(|(name, _)| *name == state)
            .map(|(_, bytes)| *bytes)
            .ok_or_else(|| format!("unknown taskbar icon state: {state}"))?;
        let hwnd = app
            .get_webview_window("main")
            .ok_or("main window not found")?
            .hwnd()
            .map_err(|e| e.to_string())?;
        // LR_DEFAULTSIZE sizes the HICON for the taskbar from the 64px image.
        let icon = unsafe {
            CreateIconFromResourceEx(bytes, true, 0x0003_0000, 0, 0, LR_DEFAULTCOLOR | LR_DEFAULTSIZE)
        }
        .map_err(|e| e.to_string())?;

        // Both slots: the taskbar reads the big one, small surfaces (alt-tab)
        // the small one.
        let lparam = LPARAM(icon.0 as isize);
        unsafe {
            SendMessageW(hwnd, WM_SETICON, Some(WPARAM(ICON_BIG as usize)), Some(lparam));
            SendMessageW(hwnd, WM_SETICON, Some(WPARAM(ICON_SMALL as usize)), Some(lparam));
        }

        // WM_SETICON is synchronous: the window no longer references the
        // previous icon, so it can be released now.
        if let Ok(mut current) = TASKBAR_ICON.lock() {
            if let Some(old) = current.take() {
                unsafe { let _ = DestroyIcon(HICON(old as *mut _)); }
            }
            *current = Some(icon.0 as isize);
        }
        Ok(())
    }
    #[cfg(not(windows))]
    {
        let _ = (app, state);
        Err("taskbar icon is only supported on Windows".into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn display_sort_puts_primary_first_then_reading_order() {
        let mut displays = vec![
            DisplayInfo { index: 0, name: String::new(), width: 1920, height: 1080, primary: false, x: -1920, y: 0 },
            DisplayInfo { index: 0, name: String::new(), width: 2560, height: 1440, primary: true, x: 0, y: 0 },
            DisplayInfo { index: 0, name: String::new(), width: 1920, height: 1080, primary: false, x: 2560, y: 1440 },
        ];
        displays.sort_by_key(|d| (!d.primary, d.y, d.x));
        for (i, d) in displays.iter_mut().enumerate() {
            d.index = i;
            d.name = format!("Display {}", i + 1);
        }
        assert_eq!(displays[0].name, "Display 1");
        assert!(displays[0].primary);
        assert_eq!(displays[1].x, -1920);
        assert_eq!(displays[2].x, 2560);
    }
}
