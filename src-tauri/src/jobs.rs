//! Running FFmpeg tasks and streaming their output to the webview.
//!
//! Events (each carries the task `id` so the frontend can route it):
//!   `ffmpeg://log`  — one line of output (kind: info | warn | error | progress)
//!   `ffmpeg://done` — the process exited (`code`, plus `stopped` when the
//!                     user asked for the stop, so a non-zero code is no error)

use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::io::{Read, Write};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::{AppHandle, Emitter, State};

use crate::ffmpeg;
use crate::no_window;
use crate::recaudio::{self, RecAudioSpec};

pub const LOG_EVENT: &str = "ffmpeg://log";
pub const DONE_EVENT: &str = "ffmpeg://done";

/// How often the supervisor polls the child process.
const POLL_INTERVAL: Duration = Duration::from_millis(80);

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskSpec {
    pub id: String,
    /// Full ffmpeg argument vector (the frontend builds it).
    pub args: Vec<String>,
    /// Directory created (recursively) before ffmpeg starts.
    #[serde(default)]
    pub output_dir: Option<String>,
    /// Screen-recording audio capture (native loopback/mic mixed into the
    /// pipe the args open as an input); None = video-only task.
    #[serde(default)]
    pub audio: Option<RecAudioSpec>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Progress {
    /// Output timestamp reached, in seconds.
    pub out_time: f64,
    pub frame: Option<u64>,
    pub fps: Option<f64>,
    /// Output size so far, in kibibytes.
    pub size_kb: Option<f64>,
    pub bitrate_kbps: Option<f64>,
    pub speed: Option<f64>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LogEvent {
    pub id: String,
    pub line: String,
    /// info | warn | error | progress
    pub kind: &'static str,
    pub progress: Option<Progress>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DoneEvent {
    pub id: String,
    pub code: Option<i32>,
    pub stopped: bool,
    /// The process was hard-killed instead of ending through a graceful `q`,
    /// so what it left behind may be truncated.
    pub killed: bool,
}

struct JobHandle {
    child: Mutex<Child>,
    stdin: Mutex<Option<ChildStdin>>,
    /// Set by `stop_task` so the exit is reported as a stop, not a failure.
    stopped: AtomicBool,
    /// Set alongside `stopped` when the process was killed instead of being
    /// asked to quit (`force`, or a `q` that could not be delivered).
    killed: AtomicBool,
    /// Recording-audio capture threads; never read directly — the field
    /// exists so the capture ends when the job is dropped (its `Drop` stops
    /// the threads and closes the pipe the ffmpeg args opened as an input).
    #[allow(dead_code)]
    audio: Option<recaudio::AudioHandle>,
}

/// All ffmpeg processes started by this app, keyed by task id.
#[derive(Default)]
pub struct JobRegistry {
    jobs: Mutex<HashMap<String, Arc<JobHandle>>>,
}

impl JobRegistry {
    /// Hard-kill every running process (used when the window closes).
    pub fn kill_all(&self) {
        let handles: Vec<Arc<JobHandle>> = {
            let mut jobs = self.jobs.lock().unwrap();
            jobs.drain().map(|(_, h)| h).collect()
        };
        for handle in handles {
            if let Ok(mut child) = handle.child.lock() {
                let _ = child.kill();
                let _ = child.wait();
            }
        }
    }
}

#[tauri::command]
pub fn start_task(
    app: AppHandle,
    registry: State<'_, Arc<JobRegistry>>,
    task: TaskSpec,
) -> Result<(), String> {
    if task.args.is_empty() {
        return Err("No arguments given".into());
    }
    if let Some(dir) = task.output_dir.as_deref().filter(|d| !d.trim().is_empty()) {
        std::fs::create_dir_all(dir).map_err(|e| format!("{dir}: {e}"))?;
    }
    let exe = ffmpeg::resolve(&app, &ffmpeg::custom_dir(&app))?.ffmpeg;
    // The pipe server must exist before ffmpeg opens its inputs, and dies
    // with the job; if the spawn below fails, `audio` drops and stops it.
    let audio = match task.audio.as_ref() {
        Some(spec) => Some(recaudio::start(&app, &task.id, spec)?),
        None => None,
    };

    let mut cmd = Command::new(&exe);
    // stdin stays open so the user can stop gracefully with `q` (ffmpeg then
    // writes a proper trailer instead of leaving a truncated file).
    cmd.args(&task.args)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    no_window(&mut cmd);
    let mut child = cmd.spawn().map_err(|e| format!("{}: {e}", exe))?;

    let stdout = child.stdout.take();
    let stderr = child.stderr.take();
    let stdin = child.stdin.take();
    let handle = Arc::new(JobHandle {
        child: Mutex::new(child),
        stdin: Mutex::new(stdin),
        stopped: AtomicBool::new(false),
        killed: AtomicBool::new(false),
        audio,
    });
    registry.jobs.lock().unwrap().insert(task.id.clone(), handle.clone());

    let registry = Arc::clone(registry.inner());
    let id = task.id;
    // Each pump owns its own copy of the handle and the task id.
    if let Some(stream) = stderr {
        let (app, id) = (app.clone(), id.clone());
        std::thread::spawn(move || pump(app, id, stream));
    }
    if let Some(stream) = stdout {
        let (app, id) = (app.clone(), id.clone());
        std::thread::spawn(move || pump(app, id, stream));
    }
    std::thread::spawn(move || supervise(app, registry, id, handle));
    Ok(())
}

/// Stop a running task. Graceful (`q` on stdin) by default, hard kill with
/// `force`. Returns false when the task is not running.
///
/// After `q` the process is never killed automatically: draining an encoder
/// can take a long time (x265 flushes its whole lookahead queue and prints
/// nothing while doing so) and that is exactly the work that writes a valid
/// file trailer. A process that never reacts is what the force stop is for.
#[tauri::command]
pub fn stop_task(registry: State<'_, Arc<JobRegistry>>, id: String, force: bool) -> bool {
    let handle = match registry.jobs.lock().unwrap().get(&id).cloned() {
        Some(h) => h,
        None => return false,
    };
    handle.stopped.store(true, Ordering::SeqCst);
    if force {
        handle.killed.store(true, Ordering::SeqCst);
        if let Ok(mut child) = handle.child.lock() {
            let _ = child.kill();
        }
        return true;
    }
    let delivered = match handle.stdin.lock() {
        Ok(mut guard) => guard
            .as_mut()
            .is_some_and(|stdin| stdin.write_all(b"q\n").is_ok()),
        Err(_) => false,
    };
    if !delivered {
        // Nothing on the other end of the pipe: the process is already gone
        // or stuck before it could react; do not wait for it.
        handle.killed.store(true, Ordering::SeqCst);
        if let Ok(mut child) = handle.child.lock() {
            let _ = child.kill();
        }
    }
    true
}

/// Poll the child until it exits and report the exit code.
fn supervise(app: AppHandle, registry: Arc<JobRegistry>, id: String, handle: Arc<JobHandle>) {
    let code = loop {
        let exited = match handle.child.lock() {
            Ok(mut child) => child.try_wait().ok().flatten().map(|s| s.code()),
            Err(_) => break None,
        };
        if let Some(code) = exited {
            break code;
        }
        std::thread::sleep(POLL_INTERVAL);
    };
    registry.jobs.lock().unwrap().remove(&id);
    let _ = app.emit(
        DONE_EVENT,
        DoneEvent {
            id,
            code,
            stopped: handle.stopped.load(Ordering::SeqCst),
            killed: handle.killed.load(Ordering::SeqCst),
        },
    );
}

/// Forward a process stream line by line. ffmpeg ends its progress lines with
/// a bare `\r`, so both `\r` and `\n` count as line breaks.
fn pump<R: Read + Send + 'static>(app: AppHandle, id: String, mut reader: R) {
    let mut buf = [0u8; 4096];
    let mut line: Vec<u8> = Vec::new();
    loop {
        let n = match reader.read(&mut buf) {
            Ok(0) | Err(_) => break,
            Ok(n) => n,
        };
        for &b in &buf[..n] {
            if b == b'\n' || b == b'\r' {
                if !line.is_empty() {
                    emit_line(&app, &id, &line);
                    line.clear();
                }
            } else {
                line.push(b);
            }
        }
    }
    if !line.is_empty() {
        emit_line(&app, &id, &line);
    }
}

fn emit_line(app: &AppHandle, id: &str, raw: &[u8]) {
    let line = String::from_utf8_lossy(raw).trim().to_string();
    if line.is_empty() {
        return;
    }
    let (kind, progress) = classify(&line);
    let _ = app.emit(LOG_EVENT, LogEvent { id: id.into(), line, kind, progress });
}

/// Split ffmpeg's status line: `frame=  123 fps= 45 q=28.0 size=   512kB time=00:00:04.10 bitrate=1234.5kbits/s speed=1.5x`.
fn classify(line: &str) -> (&'static str, Option<Progress>) {
    if line.starts_with("frame=") || line.starts_with("size=") {
        // A stats line is always "progress" so it keeps refreshing in place;
        // `time=` is only missing from the very first report (`time=N/A`).
        let progress = grab(line, "time=").and_then(parse_time).map(|out_time| Progress {
            out_time,
            frame: grab(line, "frame=").and_then(|v| v.parse().ok()),
            fps: grab(line, "fps=").and_then(|v| v.parse().ok()),
            size_kb: grab(line, "size=")
                .and_then(|v| v.strip_suffix("kB"))
                .and_then(|v| v.parse().ok()),
            bitrate_kbps: grab(line, "bitrate=")
                .and_then(|v| v.strip_suffix("kbits/s"))
                .and_then(|v| v.parse().ok()),
            speed: grab(line, "speed=")
                .and_then(|v| v.strip_suffix('x'))
                .and_then(|v| v.parse().ok()),
        });
        return ("progress", progress);
    }
    let lower = line.to_ascii_lowercase();
    /// The user pressed stop: ffmpeg announces it with the word "exiting".
    const USER_STOP: [&str; 3] = ["[q] command received", "exiting normally", "received signal"];
    const ERRORS: [&str; 22] = [
        "error",
        "invalid",
        "failed",
        "unable",
        "unrecognized",
        "unknown",
        "no such",
        "not found",
        "not overwriting",
        "already exists",
        "could not",
        "cannot",
        "not currently supported",
        "mismatch",
        "exiting",
        "does not exist",
        "matches no streams",
        "at least one",
        "missing argument",
        "trailing option",
        "out of memory",
        "not supported",
    ];
    const WARNINGS: [&str; 5] = [
        "warning",
        "deprecated",
        "non-monoton",
        "guessed channel",
        "multiple fourcc",
    ];
    let kind = if USER_STOP.iter().any(|n| lower.contains(n)) {
        "info"
    } else if ERRORS.iter().any(|n| lower.contains(n)) {
        "error"
    } else if WARNINGS.iter().any(|n| lower.contains(n)) {
        "warn"
    } else {
        "info"
    };
    (kind, None)
}

/// Value following `key=`, up to the next whitespace (`time=00:00:04.10` -> `00:00:04.10`).
fn grab<'a>(line: &'a str, key: &str) -> Option<&'a str> {
    let start = line.find(key)? + key.len();
    let rest = line[start..].trim_start();
    let end = rest.find(char::is_whitespace).unwrap_or(rest.len());
    Some(&rest[..end])
}

/// `HH:MM:SS.ms` (or `MM:SS.ms`) -> seconds.
fn parse_time(value: &str) -> Option<f64> {
    let parts: Vec<&str> = value.split(':').collect();
    let seconds: f64 = match parts.as_slice() {
        [h, m, s] => h.parse::<f64>().ok()? * 3600.0 + m.parse::<f64>().ok()? * 60.0 + s.parse::<f64>().ok()?,
        [m, s] => m.parse::<f64>().ok()? * 60.0 + s.parse::<f64>().ok()?,
        [s] => s.parse().ok()?,
        _ => return None,
    };
    Some(seconds)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_video_progress_line() {
        let line = "frame=  240 fps= 48 q=28.0 size=    1024kB time=00:00:09.96 bitrate= 1212.5kbits/s speed=2.01x";
        let (kind, progress) = classify(line);
        assert_eq!(kind, "progress");
        let p = progress.unwrap();
        assert_eq!(p.out_time, 9.96);
        assert_eq!(p.frame, Some(240));
        assert_eq!(p.fps, Some(48.0));
        assert_eq!(p.size_kb, Some(1024.0));
        assert_eq!(p.bitrate_kbps, Some(1212.5));
        assert_eq!(p.speed, Some(2.01));
    }

    #[test]
    fn parses_audio_only_progress_line() {
        let line = "size=    1024kB time=00:01:02.03 bitrate= 1345.6kbits/s speed=51.2x";
        let (kind, progress) = classify(line);
        assert_eq!(kind, "progress");
        let p = progress.unwrap();
        assert_eq!(p.out_time, 62.03);
        assert_eq!(p.size_kb, Some(1024.0));
        assert_eq!(p.bitrate_kbps, Some(1345.6));
        assert_eq!(p.frame, None);
    }

    #[test]
    fn progress_without_time_still_refreshes_in_place() {
        let (kind, progress) = classify("frame=    0 fps=0.0 q=0.0 size=       0kB time=N/A bitrate=N/A speed=N/A");
        assert_eq!(kind, "progress");
        assert!(progress.is_none());
    }

    #[test]
    fn classifies_errors_and_warnings() {
        assert_eq!(classify("Output with label 'out' does not exist in any defined filtergraph, or was already used once.").0, "error");
        assert_eq!(classify("Error while opening encoder for output stream #0:0 - maybe incorrect parameters such as bit_rate, rate, width or height").0, "error");
        assert_eq!(classify("Conversion failed!").0, "error");
        assert_eq!(classify("Stream map '0:v' matches no streams.").0, "error");
        assert_eq!(classify("[swscaler @ 000001] deprecated pixel format used, make sure you did set range correctly").0, "warn");
        assert_eq!(classify("Press [q] to stop, [?] for help").0, "info");
        assert_eq!(classify("Input #0, matroska,webm, from 'D:\\video with spaces\\clip.mkv':").0, "info");
    }

    #[test]
    fn user_stop_is_not_an_error() {
        assert_eq!(classify("[q] command received. Exiting.").0, "info");
        assert_eq!(classify("File 'out.mp4' already exists. Exiting").0, "error");
    }

    #[test]
    fn parses_time_forms() {
        assert_eq!(parse_time("00:00:04.10"), Some(4.1));
        assert_eq!(parse_time("01:02:03"), Some(3723.0));
        assert_eq!(parse_time("02:03.50"), Some(123.5));
        assert_eq!(parse_time("N/A"), None);
    }
}
