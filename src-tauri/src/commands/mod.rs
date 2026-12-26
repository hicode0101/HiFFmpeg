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

#[derive(Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceList {
    pub audio: Vec<String>,
    pub video: Vec<String>,
}

/// DirectShow device friendly names, as printed by
/// `ffmpeg -list_devices true -f dshow -i dummy` (they arrive on stderr).
#[tauri::command(async)]
pub fn list_audio_devices(app: AppHandle) -> Result<DeviceList, String> {
    let exe = ffmpeg::resolve(&app, &ffmpeg::custom_dir(&app))?.ffmpeg;
    let output = no_window(&mut Command::new(exe))
        .args(["-list_devices", "true", "-f", "dshow", "-i", "dummy"])
        .stdin(Stdio::null())
        .output()
        .map_err(|e| e.to_string())?;
    let text = String::from_utf8_lossy(&output.stderr);

    let mut list = DeviceList::default();
    // Devices without a `(audio)` / `(video)` suffix inherit the section they are listed under.
    let mut section = "video";
    for raw in text.lines() {
        // `[dshow @ 000001] DirectShow audio devices` -> `DirectShow audio devices`
        let Some((_, rest)) = raw.trim_start().strip_prefix("[dshow").and_then(|r| r.split_once(']')) else {
            continue;
        };
        let body = rest.trim();
        if body.starts_with("DirectShow audio devices") {
            section = "audio";
        } else if body.starts_with("DirectShow video devices") {
            section = "video";
        } else if let Some((name, tail)) = quote(body) {
            // `"Microphone (Realtek)" (audio)`; the "Alternative name" lines are skipped.
            if tail.contains("(audio)") || (section == "audio" && !tail.contains("(video)")) {
                list.audio.push(name.to_string());
            } else {
                list.video.push(name.to_string());
            }
        }
    }
    Ok(list)
}

/// Split `"friendly name" trailing text` into its parts.
fn quote(body: &str) -> Option<(&str, &str)> {
    let rest = body.strip_prefix('"')?;
    let (name, tail) = rest.split_once('"')?;
    Some((name, tail))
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn splits_quoted_device_name() {
        assert_eq!(
            quote("\"Microphone Array (Realtek Audio)\" (audio)"),
            Some(("Microphone Array (Realtek Audio)", " (audio)"))
        );
        assert_eq!(quote("Alternative name \"@device_cm_1\""), None);
        assert_eq!(quote("DirectShow audio devices"), None);
    }
}
