//! Locating the FFmpeg binaries and reading their version.
//!
//! Resolution order (first hit wins):
//!   1. the directory configured in Settings (`ffmpeg_dir`)
//!   2. `FFmpegBin/` next to the running executable (portable layout)
//!   3. `FFmpegBin/` inside the bundle resource directory (installed layout)
//!   4. `FFmpegBin/` in the working directory and its parent (dev layout)
//!   5. `ffmpeg` resolved through PATH (fallback)
//!
//! Every `FFmpegBin` folder is searched a few levels deep, so a build can be
//! dropped in still unzipped (`FFmpegBin/ffmpeg-8.1-win64-gpl/bin/ffmpeg.exe`).
//! `ffprobe` must live next to the `ffmpeg` that was picked so the two always
//! share the same DLL set.

use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use tauri::{AppHandle, Manager};

use crate::config::AppState;

/// Folder name the tool looks for the FFmpeg binaries in.
pub const BIN_DIR: &str = "FFmpegBin";
/// How many nested folder levels to descend inside a `FFmpegBin` folder.
const NESTED_DEPTH: usize = 3;

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FfmpegStatus {
    /// Absolute path of the ffmpeg executable that will be invoked.
    pub ffmpeg: Option<String>,
    /// Absolute path of ffprobe (same folder as ffmpeg).
    pub ffprobe: Option<String>,
    /// Folder holding the resolved binaries.
    pub dir: Option<String>,
    /// custom | app | resources | workdir | path
    pub source: String,
    /// Short version, e.g. `8.1.1-full_build-www.gyan.dev`.
    pub version: Option<String>,
    /// Full first line of `ffmpeg -version`.
    pub banner: Option<String>,
    /// The directory configured in Settings (empty = auto detect).
    pub custom_dir: String,
    /// Set when the resolved binary could not be executed.
    pub error: Option<String>,
}

/// The executables a command should run, without any version probing.
#[derive(Debug, Clone)]
pub struct Resolved {
    pub ffmpeg: String,
    pub ffprobe: Option<String>,
}

fn tool_file_name(tool: &str) -> String {
    if cfg!(windows) {
        format!("{tool}.exe")
    } else {
        tool.to_string()
    }
}

/// Path as plain text. Tauri resource paths come back with the verbatim
/// `\\?\` prefix, which is valid but ugly in the UI.
fn plain(path: &Path) -> String {
    let text = path.to_string_lossy();
    match text.strip_prefix("\\\\?\\") {
        Some(rest) => rest.to_string(),
        None => text.into_owned(),
    }
}

/// Find `tool` inside `dir`: top level first, then nested folders (breadth
/// first by sorted name so the result is deterministic).
fn find_tool(dir: &Path, tool: &str) -> Option<PathBuf> {
    let direct = dir.join(tool_file_name(tool));
    if direct.is_file() {
        return Some(direct);
    }
    let mut level: Vec<PathBuf> = vec![dir.to_path_buf()];
    for _ in 0..NESTED_DEPTH {
        let mut next: Vec<PathBuf> = Vec::new();
        for parent in &level {
            if let Ok(entries) = std::fs::read_dir(parent) {
                let mut subdirs: Vec<PathBuf> = entries
                    .flatten()
                    .map(|e| e.path())
                    .filter(|p| p.is_dir())
                    .collect();
                subdirs.sort();
                for sub in subdirs {
                    let candidate = sub.join(tool_file_name(tool));
                    if candidate.is_file() {
                        return Some(candidate);
                    }
                    next.push(sub);
                }
            }
        }
        level = next;
        if level.is_empty() {
            break;
        }
    }
    None
}

/// Candidate `FFmpegBin` folders in priority order.
fn candidate_dirs(custom_dir: &str) -> Vec<(&'static str, PathBuf)> {
    let mut dirs: Vec<(&'static str, PathBuf)> = Vec::new();
    let custom = custom_dir.trim();
    if !custom.is_empty() {
        dirs.push(("custom", PathBuf::from(custom)));
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            dirs.push(("app", dir.join(BIN_DIR)));
        }
    }
    // `tauri dev` runs the binary with src-tauri/ (or the project root) as cwd.
    if let Ok(cwd) = std::env::current_dir() {
        dirs.push(("workdir", cwd.join(BIN_DIR)));
        if let Some(parent) = cwd.parent() {
            dirs.push(("workdir", parent.join(BIN_DIR)));
        }
    }
    #[cfg(debug_assertions)]
    if let Some(manifest) = option_env!("CARGO_MANIFEST_DIR") {
        dirs.push((
            "workdir",
            PathBuf::from(manifest).join("..").join(BIN_DIR),
        ));
    }
    dirs
}

/// Resolve the executables without running them (cheap enough for every call).
pub fn resolve(app: &AppHandle, custom_dir: &str) -> Result<Resolved, String> {
    let mut dirs = candidate_dirs(custom_dir);
    if let Ok(resources) = app.path().resource_dir() {
        // `../FFmpegBin/**` in tauri.conf.json lands under `_up_/` inside the
        // bundle resources; it sits between the portable and the dev layout.
        let idx = dirs
            .iter()
            .position(|(source, _)| *source == "workdir")
            .unwrap_or(dirs.len());
        dirs.insert(idx, ("resources", resources.join("_up_").join(BIN_DIR)));
    }

    for (_, dir) in &dirs {
        if let Some(ffmpeg) = find_tool(dir, "ffmpeg") {
            let folder = ffmpeg.parent();
            let ffprobe = folder
                .map(|f| f.join(tool_file_name("ffprobe")))
                .filter(|p| p.is_file())
                .map(|p| plain(&p));
            return Ok(Resolved {
                ffmpeg: plain(&ffmpeg),
                ffprobe,
            });
        }
    }
    // Nothing in any FFmpegBin folder: fall back to whatever PATH resolves.
    Ok(Resolved {
        ffmpeg: "ffmpeg".into(),
        ffprobe: Some("ffprobe".into()),
    })
}

fn read_banner(exe: &str) -> Result<String, String> {
    let output = super::no_window(&mut Command::new(exe))
        .arg("-version")
        .stdin(Stdio::null())
        .output()
        .map_err(|e| format!("{exe}: {e}"))?;
    let stdout = String::from_utf8_lossy(&output.stdout);
    let first = stdout.lines().next().unwrap_or("").trim().to_string();
    if first.is_empty() {
        return Err(format!("{exe}: no version output"));
    }
    Ok(first)
}

/// `ffmpeg version 8.1.1-full_build-www.gyan.dev Copyright ...` -> `8.1.1-full_build-www.gyan.dev`
fn parse_version(banner: &str) -> Option<String> {
    let rest = banner.strip_prefix("ffmpeg version ")?;
    let end = rest.find(" Copyright").unwrap_or(rest.len());
    Some(rest[..end].trim().to_string())
}

/// The FFmpeg directory chosen in Settings ("" = auto detect).
pub fn custom_dir(app: &AppHandle) -> String {
    app.state::<AppState>()
        .config
        .lock()
        .map(|c| c.ffmpeg_dir.clone())
        .unwrap_or_default()
}

/// Full status for the UI: resolved paths plus the version banner.
pub fn status(app: &AppHandle) -> FfmpegStatus {
    let mut status = FfmpegStatus {
        custom_dir: custom_dir(app),
        ..Default::default()
    };

    let resolved = match resolve(app, &status.custom_dir) {
        Ok(r) => r,
        Err(e) => {
            status.error = Some(e);
            return status;
        }
    };
    let dir = Path::new(&resolved.ffmpeg)
        .parent()
        .map(|p| plain(p));
    let named = Path::new(&resolved.ffmpeg)
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default();
    // A bare `ffmpeg` means PATH resolved it (or nothing did).
    let from_path = named.is_empty() || named.eq_ignore_ascii_case("ffmpeg");
    status.source = if from_path {
        "path"
    } else if !status.custom_dir.trim().is_empty()
        && dir.as_deref().is_some_and(|d| d.starts_with(status.custom_dir.trim()))
    {
        "custom"
    } else {
        "bundled"
    }
    .into();
    status.dir = dir;
    status.ffprobe = resolved.ffprobe;
    status.ffmpeg = Some(resolved.ffmpeg.clone());
    match read_banner(&resolved.ffmpeg) {
        Ok(banner) => {
            status.version = parse_version(&banner);
            status.banner = Some(banner);
        }
        Err(e) => status.error = Some(e),
    }
    status
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_gyan_banner() {
        let banner = "ffmpeg version 8.1.1-essentials_build-www.gyan.dev Copyright (c) 2000-2026 the FFmpeg developers";
        assert_eq!(
            parse_version(banner).as_deref(),
            Some("8.1.1-essentials_build-www.gyan.dev")
        );
    }

    #[test]
    fn parses_btbn_banner() {
        let banner = "ffmpeg version n8.1.1-2026-12-25-gabcdef1234-20261225 Copyright (c) 2000-2026 the FFmpeg developers";
        assert_eq!(
            parse_version(banner).as_deref(),
            Some("n8.1.1-2026-12-25-gabcdef1234-20261225")
        );
    }

    #[test]
    fn version_without_copyright() {
        assert_eq!(
            parse_version("ffmpeg version 6.1.1").as_deref(),
            Some("6.1.1")
        );
    }

    #[test]
    fn rejects_non_banner() {
        assert_eq!(parse_version("hello"), None);
    }
}
