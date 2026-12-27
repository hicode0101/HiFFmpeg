import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  register as pluginRegister,
  unregisterAll as pluginUnregisterAll,
} from "@tauri-apps/plugin-global-shortcut";
import { toGlobalAccelerator, type HotkeyAction } from "@/lib/hotkeys";

export interface AppConfig {
  language: string;
  theme: string;
  /** Folder holding ffmpeg/ffprobe; "" = auto detect (FFmpegBin, then PATH). */
  ffmpegDir: string;
  /** Canonical accelerator of the start / stop shortcut (lib/hotkeys.ts); "" = none. */
  hotkeyStart: string;
  hotkeyStop: string;
  /** Queue start / stop drive the task list; the record pair drives the screen recording. */
  hotkeyRecordStart: string;
  hotkeyRecordStop: string;
  /** Tasks that may run at the same time, stored as text ("1"…"16") like every other field. */
  maxConcurrent: string;
}

/** Which ffmpeg/ffprobe will run and which version they report. */
export interface FfmpegStatus {
  ffmpeg: string | null;
  ffprobe: string | null;
  dir: string | null;
  /** custom | bundled | path */
  source: string;
  version: string | null;
  banner: string | null;
  customDir: string;
  error: string | null;
}

export interface PathEntry {
  path: string;
  name: string;
  isDir: boolean;
  /** File size in bytes (0 for folders). */
  size: number;
}

/** One monitor as listed by the recorder tab's source picker. */
export interface DisplayInfo {
  /** Zero-based index; the UI numbers monitors "Display N" as index + 1. */
  index: number;
  /** Label base, e.g. "Display 1". */
  name: string;
  width: number;
  height: number;
  /** The monitor carrying the desktop origin (0,0) / taskbar. */
  primary: boolean;
  /** Virtual-desktop origin, for gdigrab's `-offset_x` / `-offset_y`. */
  x: number;
  y: number;
}

/** Native audio capture requested alongside a screen recording. */
export interface RecAudioSpec {
  systemAudio: boolean;
  micEnabled: boolean;
  /** Microphone device name; "" = system default input. */
  micDevice: string;
  /** Microphone volume in percent (0..=200), applied while mixing. */
  micVolume: number;
}

export interface TaskSpec {
  id: string;
  args: string[];
  /** Directory created (recursively) before ffmpeg starts. */
  outputDir?: string;
  /** Recording audio capture (Rust mixes loopback/mic into the pipe the args open). */
  audio?: RecAudioSpec;
}

export interface Progress {
  outTime: number;
  frame: number | null;
  fps: number | null;
  sizeKb: number | null;
  bitrateKbps: number | null;
  speed: number | null;
}

export type LogKind = "info" | "warn" | "error" | "progress";

export interface LogEvent {
  id: string;
  line: string;
  kind: LogKind;
  progress: Progress | null;
}

export interface DoneEvent {
  id: string;
  code: number | null;
  stopped: boolean;
  /** Hard-killed instead of ending through a graceful `q` (output may be truncated). */
  killed: boolean;
}

export interface DragDropPayload {
  type: "enter" | "over" | "drop" | "leave";
  paths?: string[];
  position?: { x: number; y: number };
}

export interface FileFilter {
  name: string;
  extensions: string[];
}

/** True when running inside the Tauri webview (vs. a plain browser). */
export function isTauri(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

/** Open an external URL with the system browser (window.open in plain browsers). */
export async function openExternal(url: string): Promise<void> {
  if (isTauri()) {
    const { openUrl } = await import("@tauri-apps/plugin-opener");
    await openUrl(url);
  } else {
    window.open(url, "_blank", "noopener");
  }
}

export const api = {
  getConfig: () => invoke<AppConfig>("get_config"),
  saveConfig: (config: AppConfig) => invoke<void>("save_config", { config }),
  appVersion: () => invoke<string>("app_version"),
  ffmpegStatus: () => invoke<FfmpegStatus>("ffmpeg_status"),
  probeMedia: (path: string) =>
    invoke<Record<string, unknown> | null>("probe_media", { path }),
  listDisplays: () => invoke<DisplayInfo[]>("list_displays"),
  listMics: () => invoke<string[]>("list_mics"),
  startMicMeter: (device: string) => invoke<void>("start_mic_meter", { device }),
  stopMicMeter: () => invoke<void>("stop_mic_meter"),
  getMicLevel: () => invoke<number>("get_mic_level"),
  classifyPaths: (paths: string[]) =>
    invoke<PathEntry[]>("classify_paths", { paths }),
  listDir: (path: string, exts: string[]) =>
    invoke<PathEntry[]>("list_dir", { path, exts }),
  openPath: (path: string, reveal = false) =>
    invoke<void>("open_path", { path, reveal }),
  writeTextFile: (path: string, content: string) =>
    invoke<void>("write_text_file", { path, content }),
  defaultOutputDir: () => invoke<string>("default_output_dir"),
  startTask: (task: TaskSpec) => invoke<void>("start_task", { task }),
  stopTask: (id: string, force = false) =>
    invoke<boolean>("stop_task", { id, force }),
  /** Swap the Windows taskbar icon while a recording runs or has failed. */
  setTaskbarIcon: (state: "default" | "recording" | "error") =>
    invoke<void>("set_taskbar_icon", { state }),
};

/** One system-wide hotkey: the configured shortcut and what it stands for. */
export interface GlobalHotkeyBinding {
  /** Canonical accelerator ("Ctrl+Alt+R"); converted here for the plugin. */
  hotkey: string;
  /** The shortcut slots sharing this key; the receiver picks by state. */
  actions: HotkeyAction[];
}

/**
 * Swap the system-wide hotkeys (they fire while the window is minimized or
 * another app is focused): the current set is dropped and `bindings` is
 * registered. Returns the bindings that could not be registered — usually
 * because another program owns the combo. `onPress` runs on every press
 * with the actions of the pressed key.
 */
export async function replaceGlobalHotkeys(
  bindings: GlobalHotkeyBinding[],
  onPress: (actions: HotkeyAction[]) => void,
): Promise<GlobalHotkeyBinding[]> {
  await pluginUnregisterAll().catch(() => undefined);
  const failed: GlobalHotkeyBinding[] = [];
  for (const binding of bindings) {
    const accelerator = toGlobalAccelerator(binding.hotkey);
    if (!accelerator) continue;
    try {
      await pluginRegister(accelerator, (event) => {
        if (event.state === "Pressed") onPress(binding.actions);
      });
    } catch {
      failed.push(binding);
    }
  }
  return failed;
}

/** Subscribe to one line of ffmpeg output. Resolves null outside Tauri. */
export async function onFfmpegLog(
  handler: (event: LogEvent) => void,
): Promise<UnlistenFn | null> {
  if (!isTauri()) return null;
  return listen<LogEvent>("ffmpeg://log", (ev) => handler(ev.payload));
}

/** Subscribe to a finished task. Resolves null outside Tauri. */
export async function onFfmpegDone(
  handler: (event: DoneEvent) => void,
): Promise<UnlistenFn | null> {
  if (!isTauri()) return null;
  return listen<DoneEvent>("ffmpeg://done", (ev) => handler(ev.payload));
}

export interface Point {
  x: number;
  y: number;
}

/** Tauri reports physical pixels; the DOM works in CSS pixels. */
function toCssPoint(position: { x: number; y: number } | undefined): Point | null {
  if (!position) return null;
  const scale = window.devicePixelRatio || 1;
  return { x: position.x / scale, y: position.y / scale };
}

/**
 * Subscribe to OS drag & drop (Tauri intercepts HTML5 drops on its window).
 * `over` reports the cursor so a drop target under it can be highlighted;
 * positions are CSS pixels relative to the page.
 */
export async function onDragDrop(handlers: {
  enter: () => void;
  over?: (position: Point) => void;
  leave: () => void;
  drop: (paths: string[], position: Point | null) => void;
}): Promise<UnlistenFn | null> {
  if (!isTauri()) return null;
  return getCurrentWindow().onDragDropEvent((event) => {
    const payload = event.payload as DragDropPayload;
    if (payload.type === "enter") handlers.enter();
    else if (payload.type === "over") handlers.over?.(toCssPoint(payload.position)!);
    else if (payload.type === "drop") {
      handlers.leave();
      handlers.drop(payload.paths ?? [], toCssPoint(payload.position));
    } else handlers.leave();
  });
}

function acceptString(filters?: FileFilter[]): string {
  return (filters ?? []).flatMap((f) => f.extensions.map((e) => `.${e}`)).join(",");
}

/**
 * Plain-browser fallback: a hidden `<input type="file">` so the UI stays
 * testable without Tauri. Only file names come back (no real paths).
 */
function browserPick(accept: string, multiple: boolean): Promise<string[]> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.multiple = multiple;
    if (accept) input.accept = accept;
    input.style.display = "none";
    document.body.appendChild(input);
    const done = (files: string[]) => {
      input.remove();
      resolve(files);
    };
    input.onchange = () => done(Array.from(input.files ?? []).map((f) => f.name));
    input.oncancel = () => done([]);
    input.click();
  });
}

/** Pick one or more files with the native dialog. */
export async function pickFiles(
  filters?: FileFilter[],
  multiple = true,
): Promise<string[]> {
  if (!isTauri()) return browserPick(acceptString(filters), multiple);
  const { open } = await import("@tauri-apps/plugin-dialog");
  const result = await open({ multiple, filters, directory: false });
  if (!result) return [];
  const list = Array.isArray(result) ? result : [result];
  return list.filter((p): p is string => typeof p === "string");
}

/** Pick a folder with the native dialog. */
export async function pickFolder(): Promise<string | null> {
  if (!isTauri()) return null;
  const { open } = await import("@tauri-apps/plugin-dialog");
  const result = await open({ multiple: false, directory: true });
  return typeof result === "string" ? result : null;
}

/** Choose an output file with the native save dialog. */
export async function pickSaveFile(
  defaultName: string,
  filters?: FileFilter[],
): Promise<string | null> {
  if (!isTauri()) return null;
  const { save } = await import("@tauri-apps/plugin-dialog");
  const result = await save({ defaultPath: defaultName, filters });
  return typeof result === "string" ? result : null;
}
