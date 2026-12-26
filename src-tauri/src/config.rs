use serde::{Deserialize, Serialize};
use std::fs;
use std::path::PathBuf;
use tauri::Manager;

/// Application settings persisted to `{app_data_dir}/config.json`.
/// Field values mirror what the frontend stores, so both sides agree.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct AppConfig {
    /// system | zh-CN | en-US
    pub language: String,
    /// light | dark
    pub theme: String,
    /// Folder holding ffmpeg/ffprobe; empty = auto detect (FFmpegBin, then PATH).
    pub ffmpeg_dir: String,
    /// Keyboard shortcut for "start" as a canonical accelerator (e.g. "Ctrl+Enter"); empty = none.
    /// Queue-only: starts the tasks waiting in the task list.
    pub hotkey_start: String,
    /// Keyboard shortcut for "stop"; same format as `hotkey_start`. Queue-only as well.
    pub hotkey_stop: String,
    /// Keyboard shortcut to start a screen recording; same format as `hotkey_start`.
    pub hotkey_record_start: String,
    /// Keyboard shortcut to stop the running screen recording; same format as `hotkey_start`.
    pub hotkey_record_stop: String,
    /// How many tasks may run at the same time, "1".."16" (validated by the frontend).
    pub max_concurrent: String,
}

impl Default for AppConfig {
    fn default() -> Self {
        Self {
            language: "system".into(),
            theme: "light".into(),
            ffmpeg_dir: String::new(),
            // Same values as `DEFAULT_HOTKEYS` in src/lib/hotkeys.ts.
            hotkey_start: "Ctrl+Enter".into(),
            hotkey_stop: "Ctrl+Q".into(),
            hotkey_record_start: "Ctrl+Alt+R".into(),
            hotkey_record_stop: "Ctrl+Alt+S".into(),
            // Same default as `settings.maxConcurrent` in src/stores/settings.ts.
            max_concurrent: "1".into(),
        }
    }
}

pub struct AppState {
    pub config: std::sync::Mutex<AppConfig>,
}

impl AppConfig {
    fn config_path(app: &tauri::AppHandle) -> Result<PathBuf, String> {
        let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
        fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        Ok(dir.join("config.json"))
    }

    pub fn load(app: &tauri::AppHandle) -> Result<Self, String> {
        let path = Self::config_path(app)?;
        if path.exists() {
            let raw = fs::read_to_string(&path).map_err(|e| e.to_string())?;
            serde_json::from_str(&raw).map_err(|e| e.to_string())
        } else {
            Ok(Self::default())
        }
    }

    pub fn save(&self, app: &tauri::AppHandle) -> Result<(), String> {
        let path = Self::config_path(app)?;
        let json = serde_json::to_string_pretty(self).map_err(|e| e.to_string())?;
        fs::write(&path, json).map_err(|e| e.to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn config_written_before_the_shortcuts_exist_still_loads() {
        let cfg: AppConfig = serde_json::from_str(
            r#"{"language":"en-US","theme":"dark","ffmpegDir":"D:\\tools"}"#,
        )
        .unwrap();
        assert_eq!(cfg.language, "en-US");
        assert_eq!(cfg.theme, "dark");
        assert_eq!(cfg.ffmpeg_dir, "D:\\tools");
        assert_eq!(cfg.hotkey_start, "Ctrl+Enter");
        assert_eq!(cfg.hotkey_stop, "Ctrl+Q");
        assert_eq!(cfg.hotkey_record_start, "Ctrl+Alt+R");
        assert_eq!(cfg.hotkey_record_stop, "Ctrl+Alt+S");
        assert_eq!(cfg.max_concurrent, "1");
    }

    #[test]
    fn config_round_trips_in_camel_case() {
        let cfg = AppConfig::default();
        let raw = serde_json::to_string(&cfg).unwrap();
        assert!(raw.contains(r#""hotkeyStart":"Ctrl+Enter""#));
        assert!(raw.contains(r#""hotkeyStop":"Ctrl+Q""#));
        assert!(raw.contains(r#""hotkeyRecordStart":"Ctrl+Alt+R""#));
        assert!(raw.contains(r#""hotkeyRecordStop":"Ctrl+Alt+S""#));
        assert!(raw.contains(r#""maxConcurrent":"1""#));
        let back: AppConfig = serde_json::from_str(&raw).unwrap();
        assert_eq!(back.hotkey_stop, cfg.hotkey_stop);
    }
}
