//! Native audio capture for screen recordings.
//!
//! The screen-record tab can capture system sound (WASAPI loopback of the
//! default render device) and/or one microphone (cpal input device). Both
//! sources are mixed in Rust and streamed through a named pipe as a WAV
//! stream of interleaved 48 kHz stereo f32 samples (a fixed header followed
//! by raw samples); the recording's ffmpeg process opens that pipe as its
//! audio input (`-f wav -i \\.\pipe\...`). The WAV container matters: ffmpeg
//! derives the audio timestamps from the byte count, and since the writer
//! paces its chunks in real time those timestamps are inherently real-time —
//! they line up with the gdigrab video's wallclock stamps without ever
//! drifting. The writer side is started by [`start`] when a task carries an
//! audio spec and stopped when the job's [`AudioHandle`] is dropped (process
//! exit, force kill, window close).
//!
//! Separately, [`start_mic_meter`] runs a standalone capture stream on the
//! chosen microphone to power the recorder tab's live level bar (RMS dBFS,
//! polled by the UI); it shares the device happily in WASAPI shared mode.

use serde::Deserialize;
use std::sync::atomic::{AtomicBool, AtomicI32, Ordering};
use std::sync::{Arc, Mutex};
use std::thread::JoinHandle;
use std::time::{Duration, Instant};
use tauri::Emitter;

use crate::jobs::{LogEvent, LOG_EVENT};

/// `HANDLE` is not `Send`; the pipe is created on the command thread and used
/// on the writer thread, so it gets a Send wrapper.
#[cfg(windows)]
struct PipeHandle(windows::Win32::Foundation::HANDLE);
#[cfg(windows)]
unsafe impl Send for PipeHandle {}

const DST_RATE: f64 = 48_000.0;
/// Frames per written chunk: 20 ms at 48 kHz.
const CHUNK_FRAMES: usize = 960;
/// Queued samples per source (~3 s of 48 kHz mono). ffmpeg's pipe reads are
/// throttled by its video-paced main loop, so the writer must be allowed to
/// run far ahead — once this overflows, oldest samples drop and the audio
/// track develops gaps (dropped samples are never recovered, the timestamps
/// stay correct but the content is gone).
const QUEUE_CAP: usize = 288_000;
/// Floor of the level meter, in dB × 10.
const LEVEL_FLOOR: i32 = -900;

/// Canonical WAV header announcing the pipe's stream format (48 kHz stereo
/// f32); chunk sizes are "unknown" so ffmpeg streams it to EOF. The pipe is
/// served as WAV rather than bare f32le: the WAV demuxer derives packet
/// timestamps from the byte count, and byte count through this writer is
/// real time (chunks are paced at 20 ms) — exactly the real-time timeline
/// the wallclock-stamped gdigrab video pairs with.
const WAV_HEADER: [u8; 46] = [
    0x52, 0x49, 0x46, 0x46, // "RIFF"
    0xF5, 0xFF, 0xFF, 0xFF, // riff size = unknown (0xFFFFFFF5)
    0x57, 0x41, 0x56, 0x45, // "WAVE"
    0x66, 0x6D, 0x74, 0x20, // "fmt "
    0x12, 0x00, 0x00, 0x00, // fmt chunk size 18 (float needs cbSize)
    0x03, 0x00, // WAVE_FORMAT_IEEE_FLOAT
    0x02, 0x00, // 2 channels
    0x80, 0xBB, 0x00, 0x00, // 48000 Hz
    0x00, 0xDC, 0x05, 0x00, // 48000 * 2 ch * 4 B = 384000 bytes/s
    0x08, 0x00, // block align: 2 ch * 4 B
    0x20, 0x00, // 32 bits per sample
    0x00, 0x00, // cbSize = 0
    0x64, 0x61, 0x74, 0x61, // "data"
    0xF5, 0xFF, 0xFF, 0xFF, // data size = unknown
];

/// What and how to capture for one recording (serde camelCase from the
/// frontend: `systemAudio`, `micEnabled`, `micDevice`, `micVolume`).
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecAudioSpec {
    /// Capture the system sound via WASAPI loopback (default render device).
    pub system_audio: bool,
    /// Capture a microphone into the recording.
    pub mic_enabled: bool,
    /// Microphone device name to open ("" = system default input).
    pub mic_device: String,
    /// Microphone volume in percent (0..=200), applied while mixing.
    pub mic_volume: u32,
}

/// The pipe name for a recording task; must stay in sync with the frontend
/// (recording.ts replaces the command-preview placeholder with this).
pub fn pipe_name(id: &str) -> String {
    format!(r"\\.\pipe\hiffmpeg-audio-{id}")
}

/// Owns the capture threads of one recording; dropping it stops them.
pub struct AudioHandle {
    stop: Arc<AtomicBool>,
    threads: Vec<JoinHandle<()>>,
}

impl Drop for AudioHandle {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::Relaxed);
        for t in self.threads.drain(..) {
            let _ = t.join();
        }
    }
}

/// Start capturing for a recording task and serve `pipe_name(id)` to ffmpeg.
/// The ffmpeg process itself is spawned by the caller right after; when it
/// exits for any reason the returned handle is dropped and capture ends.
pub fn start(app: &tauri::AppHandle, id: &str, spec: &RecAudioSpec) -> Result<AudioHandle, String> {
    let stop = Arc::new(AtomicBool::new(false));
    let connected = Arc::new(AtomicBool::new(false));
    // Sample queues are typed here: on non-Windows the pipe / system loops
    // are compiled out and would no longer pin the element type.
    let system = Arc::new(Mutex::new(Vec::<f32>::new()));
    let mic = Arc::new(Mutex::new(Vec::<f32>::new()));
    // The mix gain is consumed by the pipe writer (Windows-only today).
    #[cfg(windows)]
    let gain = spec.mic_volume.clamp(0, 200) as f32 / 100.0;

    #[cfg(windows)]
    let pipe = open_pipe(&pipe_name(id))?;

    let mut threads = Vec::new();
    #[cfg(windows)]
    let (stop_w, connected_w, system_w, mic_w) =
        (stop.clone(), connected.clone(), system.clone(), mic.clone());
    threads.push(
        std::thread::Builder::new()
            .name("hiffmpeg-recpipe".into())
            .spawn(move || {
                #[cfg(windows)]
                pipe_writer(&pipe, &stop_w, &connected_w, &system_w, &mic_w, gain);
            })
            .map_err(|e| e.to_string())?,
    );
    if spec.system_audio {
        let app2 = app.clone();
        let id2 = id.to_string();
        let stop2 = stop.clone();
        let connected2 = connected.clone();
        let system2 = system.clone();
        threads.push(
            std::thread::Builder::new()
                .name("hiffmpeg-recsys".into())
                .spawn(move || {
                    #[cfg(windows)]
                    system_loop(&app2, &id2, &stop2, &connected2, &system2);
                    #[cfg(not(windows))]
                    let _ = (&app2, &id2, &stop2, &connected2, &system2);
                })
                .map_err(|e| e.to_string())?,
        );
    }
    if spec.mic_enabled {
        let app2 = app.clone();
        let id2 = id.to_string();
        let stop2 = stop.clone();
        let connected2 = connected.clone();
        let mic2 = mic.clone();
        let device = spec.mic_device.clone();
        threads.push(
            std::thread::Builder::new()
                .name("hiffmpeg-recmic".into())
                .spawn(move || mic_loop(&app2, &id2, &stop2, &connected2, &mic2, &device))
                .map_err(|e| e.to_string())?,
        );
    }
    Ok(AudioHandle { stop, threads })
}

// ---------------------------------------------------------------- pipe side

/// Create the pipe server: one byte-mode outbound instance that ffmpeg opens
/// for reading. Blocks on `ConnectNamedPipe` until the client shows up.
#[cfg(windows)]
fn open_pipe(name: &str) -> Result<PipeHandle, String> {
    use windows::core::PCWSTR;
    use windows::Win32::Storage::FileSystem::PIPE_ACCESS_OUTBOUND;
    use windows::Win32::System::Pipes::{CreateNamedPipeW, PIPE_TYPE_BYTE, PIPE_WAIT};
    let wide: Vec<u16> = name.encode_utf16().chain(std::iter::once(0)).collect();
    // Deep buffers: ffmpeg reads the pipe from its video-paced main loop, so
    // short-term it consumes slower than realtime; a small buffer would make
    // the writer block, the source queues overflow and audio drop samples
    // (with wallclock stamps a gap rather than a drift, but still audible).
    const PIPE_BUF: u32 = 512 * 1024; // ~5.5 s of 48 kHz stereo f32
    let handle = unsafe {
        CreateNamedPipeW(
            PCWSTR::from_raw(wide.as_ptr()),
            PIPE_ACCESS_OUTBOUND,
            PIPE_TYPE_BYTE | PIPE_WAIT,
            1,
            PIPE_BUF,
            PIPE_BUF,
            0,
            None,
        )
    };
    if handle.is_invalid() {
        return Err(format!("{name}: {}", windows::core::Error::from_thread()));
    }
    Ok(PipeHandle(handle))
}

/// Pace the pipe at 20 ms ticks: mix the pending system (interleaved stereo)
/// and microphone (mono, gain applied) samples into one stereo chunk. Sources
/// that are off or dead contribute silence, so the stream never stalls.
#[cfg(windows)]
fn pipe_writer(
    pipe: &PipeHandle,
    stop: &AtomicBool,
    connected: &AtomicBool,
    system: &Mutex<Vec<f32>>,
    mic: &Mutex<Vec<f32>>,
    mic_gain: f32,
) {
    use windows::Win32::Foundation::CloseHandle;
    use windows::Win32::Storage::FileSystem::{FlushFileBuffers, WriteFile};
    use windows::Win32::System::Pipes::{ConnectNamedPipe, DisconnectNamedPipe};

    unsafe {
        // ffmpeg may already be waiting on the other end (it opens the inputs
        // right after spawn); ERROR_PIPE_CONNECTED means it won that race.
        if let Err(e) = ConnectNamedPipe(pipe.0, None) {
            if e.code() != windows::core::HRESULT::from_win32(windows::Win32::Foundation::ERROR_PIPE_CONNECTED.0 as u32) {
                let _ = CloseHandle(pipe.0);
                return;
            }
        }
    }
    // Capture threads wait for this before pushing: audio starts at the same
    // moment ffmpeg reads it, so wallclock timestamps line up with gdigrab's.
    // The header goes first — it is what makes ffmpeg treat the pipe as WAV.
    connected.store(true, Ordering::Relaxed);
    let mut written = 0u32;
    let header_ok =
        unsafe { WriteFile(pipe.0, Some(&WAV_HEADER), Some(&mut written), None).is_ok() };
    if !header_ok {
        // The reader is gone before the first sample.
        unsafe {
            let _ = CloseHandle(pipe.0);
        }
        return;
    }

    let mut next = Instant::now();
    let mut buf = vec![0u8; CHUNK_FRAMES * 2 * 4];
    loop {
        if stop.load(Ordering::Relaxed) {
            unsafe {
                let _ = FlushFileBuffers(pipe.0);
                let _ = DisconnectNamedPipe(pipe.0);
                let _ = CloseHandle(pipe.0);
            }
            return;
        }
        let sys = drain(system, CHUNK_FRAMES * 2);
        let mic_samples = drain(mic, CHUNK_FRAMES);
        let mut at = 0usize;
        for i in 0..CHUNK_FRAMES {
            let m = mic_samples.get(i).copied().unwrap_or(0.0) * mic_gain;
            let l = sys.get(i * 2).copied().unwrap_or(0.0) + m;
            let r = sys.get(i * 2 + 1).copied().unwrap_or(0.0) + m;
            for v in [l.clamp(-1.0, 1.0), r.clamp(-1.0, 1.0)] {
                buf[at..at + 4].copy_from_slice(&v.to_le_bytes());
                at += 4;
            }
        }
        let mut written = 0u32;
        let ok = unsafe { WriteFile(pipe.0, Some(&buf), Some(&mut written), None).is_ok() };
        if !ok {
            // The reader is gone (ffmpeg exited or was killed).
            return;
        }
        next += Duration::from_millis(20);
        let now = Instant::now();
        if next > now {
            std::thread::sleep(next - now);
        } else {
            next = now; // fell behind: resync instead of bursting
        }
    }
}

fn push(queue: &Mutex<Vec<f32>>, samples: &[f32]) {
    let mut q = queue.lock().unwrap();
    q.extend_from_slice(samples);
    let excess = q.len().saturating_sub(QUEUE_CAP);
    if excess > 0 {
        q.drain(..excess);
    }
}

fn drain(queue: &Mutex<Vec<f32>>, cap: usize) -> Vec<f32> {
    let mut q = queue.lock().unwrap();
    let n = q.len().min(cap);
    q.drain(..n).collect()
}

// ----------------------------------------------------------- source threads

/// System sound (Windows): WASAPI loopback of the default render device,
/// keeping the first two channels of the mix format, resampled to 48 kHz.
/// Device failures are retried every 2 s until the recording ends.
#[cfg(windows)]
fn system_loop(
    app: &tauri::AppHandle,
    id: &str,
    stop: &AtomicBool,
    connected: &AtomicBool,
    queue: &Mutex<Vec<f32>>,
) {
    while !connected.load(Ordering::Relaxed) {
        if stop.load(Ordering::Relaxed) {
            return;
        }
        std::thread::sleep(Duration::from_millis(5));
    }
    loop {
        if stop.load(Ordering::Relaxed) {
            return;
        }
        match unsafe { wasapi_loopback(stop, queue) } {
            Ok(()) => return, // stopped
            Err(e) => {
                log_line(app, id, &format!("[audio] system sound capture failed (retrying in 2 s): {e}"), "error");
                for _ in 0..20 {
                    if stop.load(Ordering::Relaxed) {
                        return;
                    }
                    std::thread::sleep(Duration::from_millis(100));
                }
            }
        }
    }
}

#[cfg(windows)]
mod wasapi {
    use windows::Win32::Media::Audio::{eConsole, eRender, EDataFlow, ERole, WAVEFORMATEX, WAVEFORMATEXTENSIBLE};

    pub const RENDER: EDataFlow = eRender;
    pub const CONSOLE: ERole = eConsole;

    /// Parse a mix format: (channels, sample rate, bits per sample, is-f32).
    /// Fields are read via `addr_of!` because WAVEFORMATEX is a packed struct.
    pub unsafe fn parse_format(fmt: *mut WAVEFORMATEX) -> (usize, u32, u16, bool) {
        const EXTENSIBLE_TAG: u16 = 0xFFFE;
        const IEEE_FLOAT_TAG: u16 = 0x0003;
        const IEEE_FLOAT_GUID: windows::core::GUID =
            windows::core::GUID::from_values(0x0000_0003, 0x0000, 0x0010, [
                0x80, 0x00, 0x00, 0xaa, 0x00, 0x38, 0x9b, 0x71,
            ]);
        let tag = std::ptr::addr_of!((*fmt).wFormatTag).read();
        let bits = std::ptr::addr_of!((*fmt).wBitsPerSample).read();
        let channels = std::ptr::addr_of!((*fmt).nChannels).read();
        let rate = std::ptr::addr_of!((*fmt).nSamplesPerSec).read();
        let cb_size = std::ptr::addr_of!((*fmt).cbSize).read();
        let float = if tag == EXTENSIBLE_TAG && cb_size as usize >= 22 {
            let sub = std::ptr::addr_of!((*(fmt as *const WAVEFORMATEXTENSIBLE)).SubFormat).read();
            sub == IEEE_FLOAT_GUID && bits == 32
        } else {
            tag == IEEE_FLOAT_TAG && bits == 32
        };
        (channels as usize, rate, bits, float)
    }

    pub unsafe fn free_format(fmt: *mut WAVEFORMATEX) {
        windows::Win32::System::Com::CoTaskMemFree(Some(fmt.cast()));
    }
}

#[cfg(windows)]
unsafe fn wasapi_loopback(stop: &AtomicBool, queue: &Mutex<Vec<f32>>) -> Result<(), String> {
    use std::slice;
    use windows::Win32::Media::Audio::{
        AUDCLNT_BUFFERFLAGS_SILENT, AUDCLNT_SHAREMODE_SHARED, AUDCLNT_STREAMFLAGS_LOOPBACK,
        IAudioCaptureClient, IAudioClient, IMMDeviceEnumerator, MMDeviceEnumerator,
    };
    use windows::Win32::System::Com::{CoCreateInstance, CoInitializeEx, CLSCTX_ALL, COINIT_MULTITHREADED};

    let hr = CoInitializeEx(None, COINIT_MULTITHREADED);
    // S_FALSE (already initialized) and RPC_E_CHANGED_MODE are both fine to
    // continue from: WASAPI accepts either apartment in practice.
    if hr.is_err()
        && hr != windows::core::HRESULT(1)
        && hr != windows::core::HRESULT(0x8001_0106u32 as i32)
    {
        return Err(format!("CoInitializeEx: {hr:?}"));
    }

    let enumerator: IMMDeviceEnumerator = CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)
        .map_err(|e| e.to_string())?;
    let device = enumerator
        .GetDefaultAudioEndpoint(wasapi::RENDER, wasapi::CONSOLE)
        .map_err(|e| e.to_string())?;
    let client: IAudioClient = device
        .Activate(CLSCTX_ALL, None)
        .map_err(|e| e.to_string())?;

    let mix_format: *mut windows::Win32::Media::Audio::WAVEFORMATEX = client
        .GetMixFormat()
        .map_err(|e| e.to_string())?;
    let (channels, rate, bits, float_samples) = wasapi::parse_format(mix_format);

    if let Err(e) = client.Initialize(
        AUDCLNT_SHAREMODE_SHARED,
        AUDCLNT_STREAMFLAGS_LOOPBACK,
        0,
        0,
        mix_format,
        None,
    ) {
        wasapi::free_format(mix_format);
        return Err(format!("Initialize: {e}"));
    }
    let capture_client: IAudioCaptureClient = client.GetService().map_err(|e| e.to_string())?;
    client.Start().map_err(|e| e.to_string())?;

    let mut left = Resampler::new();
    let mut right = Resampler::new();
    loop {
        if stop.load(Ordering::Relaxed) {
            let _ = client.Stop();
            wasapi::free_format(mix_format);
            return Ok(());
        }
        let Ok(mut frames) = capture_client.GetNextPacketSize() else {
            wasapi::free_format(mix_format);
            return Err("capture session ended".into());
        };
        if frames == 0 {
            std::thread::sleep(Duration::from_millis(8));
            continue;
        }
        let mut data: *mut u8 = std::ptr::null_mut();
        let mut flags: u32 = 0;
        if capture_client
            .GetBuffer(&mut data, &mut frames, &mut flags, None, None)
            .is_err()
        {
            wasapi::free_format(mix_format);
            return Err("GetBuffer failed".into());
        }
        if flags & (AUDCLNT_BUFFERFLAGS_SILENT.0 as u32) == 0 && !data.is_null() {
            // Keep the front stereo pair (a 5.1 mix format folds to L/R).
            let frames = frames as usize;
            let mut l: Vec<f32> = Vec::with_capacity(frames);
            let mut r: Vec<f32> = Vec::with_capacity(frames);
            if float_samples {
                let f32s: &[f32] = slice::from_raw_parts(data.cast(), frames * channels);
                for f in 0..frames {
                    let base = f * channels;
                    l.push(f32s[base]);
                    r.push(f32s[base + channels.min(2) - 1]);
                }
            } else if bits == 16 {
                let i16s: &[i16] = slice::from_raw_parts(data.cast(), frames * channels);
                for f in 0..frames {
                    let base = f * channels;
                    l.push(i16s[base] as f32 / 32768.0);
                    r.push(i16s[base + channels.min(2) - 1] as f32 / 32768.0);
                }
            }
            if !l.is_empty() {
                let mut out_l = Vec::with_capacity(l.len());
                let mut out_r = Vec::with_capacity(r.len());
                left.push(&l, rate, &mut out_l);
                right.push(&r, rate, &mut out_r);
                let mut inter: Vec<f32> = Vec::with_capacity(out_l.len() * 2);
                for i in 0..out_l.len() {
                    inter.push(out_l[i]);
                    inter.push(out_r[i]);
                }
                push(queue, &inter);
            }
        }
        let _ = capture_client.ReleaseBuffer(frames);
    }
}

/// Microphone (all platforms): open the requested cpal input device ("" =
/// system default) and feed the mix queue; dead devices are reopened every
/// 2 s until the recording ends.
fn mic_loop(
    app: &tauri::AppHandle,
    id: &str,
    stop: &AtomicBool,
    connected: &AtomicBool,
    queue: &Mutex<Vec<f32>>,
    device_name: &str,
) {
    while !connected.load(Ordering::Relaxed) {
        if stop.load(Ordering::Relaxed) {
            return;
        }
        std::thread::sleep(Duration::from_millis(5));
    }
    loop {
        if stop.load(Ordering::Relaxed) {
            return;
        }
        match mic_session(stop, queue, device_name) {
            Ok(()) => return, // stopped
            Err(e) => {
                log_line(app, id, &format!("[audio] microphone capture failed (retrying in 2 s): {e}"), "error");
                for _ in 0..20 {
                    if stop.load(Ordering::Relaxed) {
                        return;
                    }
                    std::thread::sleep(Duration::from_millis(100));
                }
            }
        }
    }
}

fn mic_session(stop: &AtomicBool, queue: &Mutex<Vec<f32>>, device_name: &str) -> Result<(), String> {
    use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
    use std::sync::mpsc;

    let host = cpal::default_host();
    // Pick the requested device by name; fall back to the default input.
    let mut picked = None;
    if !device_name.is_empty() {
        if let Ok(devices) = host.input_devices() {
            for d in devices {
                if d.name().ok().as_deref() == Some(device_name) {
                    picked = Some(d);
                    break;
                }
            }
        }
    }
    let device = match picked {
        Some(d) => d,
        None => host.default_input_device().ok_or("no microphone found")?,
    };
    let Ok(config) = device.default_input_config() else {
        return Err("microphone config unavailable".into());
    };
    let channels = config.channels() as usize;
    let rate = config.sample_rate().0;
    let sample_format = config.sample_format();
    let stream_config: cpal::StreamConfig = config.into();

    let (tx, rx) = mpsc::channel::<Vec<f32>>();
    let stream_result = match sample_format {
        cpal::SampleFormat::F32 => device.build_input_stream(
            &stream_config,
            move |data: &[f32], _| {
                let _ = tx.send(downmix(data, channels, |s| s));
            },
            |_| {},
            None,
        ),
        cpal::SampleFormat::I16 => device.build_input_stream(
            &stream_config,
            move |data: &[i16], _| {
                let _ = tx.send(downmix(data, channels, |s| s as f32 / 32768.0));
            },
            |_| {},
            None,
        ),
        cpal::SampleFormat::U16 => device.build_input_stream(
            &stream_config,
            move |data: &[u16], _| {
                let _ = tx.send(downmix(data, channels, |s| (s as f32 - 32768.0) / 32768.0));
            },
            |_| {},
            None,
        ),
        _ => Err(cpal::BuildStreamError::StreamConfigNotSupported),
    };
    let stream = stream_result.map_err(|_| "unsupported sample format".to_string())?;
    stream.play().map_err(|e| format!("device start failed: {e}"))?;

    let mut resampler = Resampler::new();
    // Capture streams deliver packets continuously (even in silence), so a
    // long gap means the device died (unplugged / disabled) — retry.
    let mut last_packet = Instant::now();
    while !stop.load(Ordering::Relaxed) {
        match rx.recv_timeout(Duration::from_millis(50)) {
            Ok(samples) => {
                last_packet = Instant::now();
                let mut out = Vec::with_capacity(samples.len());
                resampler.push(&samples, rate, &mut out);
                push(queue, &out);
            }
            Err(mpsc::RecvTimeoutError::Timeout) => {
                if last_packet.elapsed() > Duration::from_secs(2) {
                    drop(stream);
                    return Err("no microphone data (device may be gone)".into());
                }
            }
            Err(mpsc::RecvTimeoutError::Disconnected) => {
                return Err("microphone stream ended".into());
            }
        }
    }
    drop(stream);
    Ok(())
}

/// Average all channels down to mono (expecting interleaved frames).
fn downmix<T: Copy, F: Fn(T) -> f32>(data: &[T], channels: usize, to_f32: F) -> Vec<f32> {
    let channels = channels.max(1);
    let frames = data.len() / channels;
    let mut out = Vec::with_capacity(frames);
    for f in 0..frames {
        let base = f * channels;
        let sum: f32 = data[base..base + channels].iter().map(|&s| to_f32(s)).sum();
        out.push(sum / channels as f32);
    }
    out
}

/// Linear-interpolation resampler to the internal 48 kHz mono rate.
struct Resampler {
    src_rate: f64,
    buf: Vec<f64>,
    pos: f64,
}

impl Resampler {
    fn new() -> Self {
        Self { src_rate: DST_RATE, buf: Vec::new(), pos: 0.0 }
    }

    fn push(&mut self, samples: &[f32], rate: u32, out: &mut Vec<f32>) {
        if samples.is_empty() {
            return;
        }
        if rate as f64 != self.src_rate {
            self.src_rate = rate as f64;
            self.pos = 0.0;
        }
        self.buf.extend(samples.iter().map(|&s| s as f64));
        let ratio = self.src_rate / DST_RATE;
        let mut pos = self.pos;
        while (pos as usize) + 1 < self.buf.len() {
            let i = pos as usize;
            let frac = pos - i as f64;
            let s = self.buf[i] + (self.buf[i + 1] - self.buf[i]) * frac;
            out.push(s.clamp(-1.0, 1.0) as f32);
            pos += ratio;
        }
        let consumed = pos as usize;
        self.buf.drain(..consumed);
        self.pos = pos - consumed as f64;
    }
}

fn log_line(app: &tauri::AppHandle, id: &str, line: &str, kind: &'static str) {
    let _ = app.emit(
        LOG_EVENT,
        LogEvent { id: id.into(), line: line.into(), kind, progress: None },
    );
}

// ------------------------------------------------------------ mic level bar

/// Standalone microphone meter for the recorder tab: one capture stream whose
/// callbacks write the live RMS level (dBFS × 10, `LEVEL_FLOOR..=0`) into an
/// atomic the UI polls. Running it while a recording captures the same
/// microphone is fine (WASAPI shared mode allows several clients).
#[derive(Default)]
pub struct MicMeterState {
    inner: Mutex<Option<MeterHandle>>,
    level: Arc<AtomicI32>,
}

struct MeterHandle {
    device: String,
    stop: Arc<AtomicBool>,
    thread: Option<JoinHandle<()>>,
}

impl Drop for MeterHandle {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::Relaxed);
        if let Some(t) = self.thread.take() {
            let _ = t.join();
        }
    }
}

/// Microphone (input) device names, de-duplicated in host order — the same
/// names [`mic_session`] and [`start_mic_meter`] match devices by.
pub fn list_mics() -> Result<Vec<String>, String> {
    use cpal::traits::{DeviceTrait, HostTrait};
    let host = cpal::default_host();
    let mut names = Vec::new();
    let devices = host.input_devices().map_err(|e| e.to_string())?;
    for d in devices {
        if let Ok(name) = d.name() {
            if !names.contains(&name) {
                names.push(name);
            }
        }
    }
    Ok(names)
}

/// Start (or restart on a device change) the live level stream.
pub fn start_mic_meter(state: &MicMeterState, device: String) -> Result<(), String> {
    use cpal::traits::{DeviceTrait, HostTrait};

    {
        let guard = state.inner.lock().unwrap();
        if let Some(cur) = guard.as_ref() {
            if cur.device == device {
                return Ok(());
            }
        }
    }
    let host = cpal::default_host();
    let mut picked = None;
    if !device.is_empty() {
        if let Ok(devices) = host.input_devices() {
            for d in devices {
                if d.name().ok().as_deref() == Some(device.as_str()) {
                    picked = Some(d);
                    break;
                }
            }
        }
    }
    let device_handle = match picked {
        Some(d) => d,
        None => host.default_input_device().ok_or("no microphone found")?,
    };
    let Ok(config) = device_handle.default_input_config() else {
        return Err("microphone config unavailable".into());
    };
    let channels = config.channels() as usize;
    let sample_format = config.sample_format();
    let stream_config: cpal::StreamConfig = config.into();

    // cpal streams are not Send: build and keep the stream on its own thread
    // (WASAPI pins its COM pointers to the creating thread anyway) and report
    // readiness back through a channel.
    let (tx, rx) = std::sync::mpsc::channel::<Result<(), String>>();
    let stop = Arc::new(AtomicBool::new(false));
    let stop_thread = stop.clone();
    let level = state.level.clone();
    let thread = std::thread::Builder::new()
        .name("hiffmpeg-micmeter".into())
        .spawn(move || {
            use cpal::traits::StreamTrait;
            let stream_result = match sample_format {
                cpal::SampleFormat::F32 => device_handle.build_input_stream(
                    &stream_config,
                    move |data: &[f32], _| level_cb(data, channels, |s| s, &level),
                    |_| {},
                    None,
                ),
                cpal::SampleFormat::I16 => device_handle.build_input_stream(
                    &stream_config,
                    move |data: &[i16], _| level_cb(data, channels, |s| s as f32 / 32768.0, &level),
                    |_| {},
                    None,
                ),
                cpal::SampleFormat::U16 => device_handle.build_input_stream(
                    &stream_config,
                    move |data: &[u16], _| {
                        level_cb(data, channels, |s: u16| (s as f32 - 32768.0) / 32768.0, &level)
                    },
                    |_| {},
                    None,
                ),
                _ => Err(cpal::BuildStreamError::StreamConfigNotSupported),
            };
            let Ok(stream) = stream_result else {
                let _ = tx.send(Err("unsupported sample format".into()));
                return;
            };
            if stream.play().is_err() {
                let _ = tx.send(Err("device start failed".into()));
                return;
            }
            let _ = tx.send(Ok(()));
            // Hold the stream open until the meter is stopped; the audio
            // thread keeps feeding the level atomic in the meantime.
            while !stop_thread.load(Ordering::Relaxed) {
                std::thread::park_timeout(Duration::from_millis(250));
            }
        })
        .map_err(|e| e.to_string())?;

    let outcome = rx.recv().unwrap_or_else(|_| Err("meter thread ended".into()));
    if outcome.is_ok() {
        *state.inner.lock().unwrap() = Some(MeterHandle {
            device,
            stop,
            thread: Some(thread),
        });
    }
    outcome
}

pub fn stop_mic_meter(state: &MicMeterState) {
    *state.inner.lock().unwrap() = None;
    state.level.store(LEVEL_FLOOR, Ordering::Relaxed);
}

pub fn get_mic_level(state: &MicMeterState) -> i32 {
    state.level.load(Ordering::Relaxed)
}

/// RMS of one callback buffer, stored as dBFS × 10 (log10(0) clamps to the
/// -90 dB floor).
fn level_cb<T: Copy, F: Fn(T) -> f32>(data: &[T], channels: usize, to_f32: F, level: &AtomicI32) {
    let mono = downmix(data, channels, to_f32);
    let mut sum2 = 0.0f32;
    for s in &mono {
        sum2 += *s * *s;
    }
    let rms = (sum2 / mono.len().max(1) as f32).sqrt();
    let db = (20.0 * rms.log10()).clamp(LEVEL_FLOOR as f32 / 10.0, 0.0);
    level.store((db * 10.0).round() as i32, Ordering::Relaxed);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pipe_name_matches_frontend_format() {
        assert_eq!(pipe_name("rec_screen_abc"), r"\\.\pipe\hiffmpeg-audio-rec_screen_abc");
    }

    #[test]
    fn resampler_converts_rates_and_keeps_position() {
        let mut r = Resampler::new();
        let mut out = Vec::new();
        // 100 samples at half the target rate upsample to ~double the count
        // (interpolation stops one frame short of the buffer end).
        let input: Vec<f32> = (0..100).map(|i| i as f32).collect();
        r.push(&input, 24_000, &mut out);
        assert_eq!(out.len(), 198);
        assert_eq!(out[0], 0.0);
        assert!((out[1] - 0.5).abs() < 1e-6); // midway between 0 and 1
        // Downsampling: 96 kHz input halves the count.
        let mut r3 = Resampler::new();
        let mut out3 = Vec::new();
        r3.push(&input, 96_000, &mut out3);
        assert_eq!(out3.len(), 50);
        // Same-rate input passes through almost untouched.
        let mut r2 = Resampler::new();
        let mut out2 = Vec::new();
        r2.push(&input, 48_000, &mut out2);
        assert_eq!(out2.len(), 99); // interpolation needs a next sample
        assert_eq!(out2[0], 0.0);
    }

    #[test]
    fn queue_drops_oldest_beyond_cap() {
        let q = Mutex::new(Vec::new());
        let chunk = vec![0.0f32; QUEUE_CAP / 2];
        push(&q, &chunk);
        push(&q, &chunk);
        push(&q, &chunk); // 1.5x cap -> the first half must be gone
        let q = q.lock().unwrap();
        assert_eq!(q.len(), QUEUE_CAP);
    }
}
