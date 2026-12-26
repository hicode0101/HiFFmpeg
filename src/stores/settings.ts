import { reactive } from "vue";
import { api } from "@/lib/tauri";
import {
  applyTheme,
  normalizeThemeOption,
  type ThemeOption,
} from "@/lib/theme";
import { normalizeLangOption, setLanguage, type LangOption } from "@/lib/i18n";
import {
  DEFAULT_HOTKEYS,
  normalizeHotkey,
  type HotkeyAction,
} from "@/lib/hotkeys";
import { refreshFfmpeg } from "@/stores/ffmpeg";

/** Upper limit for how many FFmpeg tasks may run at the same time. */
export const MAX_CONCURRENT = 16;

/** App settings; persisted to `{app_data_dir}/config.json` via Rust. */
export const settings = reactive({
  loaded: false,
  language: "system" as LangOption,
  theme: "light" as ThemeOption,
  /** Folder holding ffmpeg/ffprobe; "" = auto detect (FFmpegBin, then PATH). */
  ffmpegDir: "",
  /** Shortcuts for the queue start / stop buttons (lib/hotkeys.ts); "" = none. */
  hotkeyStart: DEFAULT_HOTKEYS.start,
  hotkeyStop: DEFAULT_HOTKEYS.stop,
  /** Shortcuts to start / stop the screen recording; "" = none. */
  hotkeyRecStart: DEFAULT_HOTKEYS.recStart,
  hotkeyRecStop: DEFAULT_HOTKEYS.recStop,
  /** How many tasks run at the same time; 1 = one after another in list order. */
  maxConcurrent: 1,
});

/** Normalize a persisted FFmpeg directory (anything but a string = auto). */
export function normalizeFfmpegDir(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/**
 * Normalize a persisted concurrency setting: a whole number from 1 to
 * `MAX_CONCURRENT`, anything else (also a hand-edited text) is 1.
 */
export function normalizeConcurrency(value: unknown): number {
  const text = typeof value === "number" ? String(value) : typeof value === "string" ? value.trim() : "";
  if (!/^\d+$/.test(text)) return 1;
  return Math.min(MAX_CONCURRENT, Math.max(1, Number(text)));
}

export async function loadSettings(): Promise<void> {
  try {
    const cfg = await api.getConfig();
    settings.language = normalizeLangOption(cfg.language);
    settings.theme = normalizeThemeOption(cfg.theme);
    settings.ffmpegDir = normalizeFfmpegDir(cfg.ffmpegDir);
    // "" is a shortcut the user cleared; a combo that cannot be bound
    // (hand-edited config) is dropped the same way.
    settings.hotkeyStart = normalizeHotkey(cfg.hotkeyStart);
    settings.hotkeyStop = normalizeHotkey(cfg.hotkeyStop);
    settings.hotkeyRecStart = normalizeHotkey(cfg.hotkeyRecordStart);
    settings.hotkeyRecStop = normalizeHotkey(cfg.hotkeyRecordStop);
    settings.maxConcurrent = normalizeConcurrency(cfg.maxConcurrent);
  } catch {
    // Running outside Tauri (e.g. plain browser) — keep defaults.
  }
  settings.loaded = true;
}

async function persistSettings(): Promise<void> {
  try {
    await api.saveConfig({
      language: settings.language,
      theme: settings.theme,
      ffmpegDir: settings.ffmpegDir,
      hotkeyStart: settings.hotkeyStart,
      hotkeyStop: settings.hotkeyStop,
      hotkeyRecordStart: settings.hotkeyRecStart,
      hotkeyRecordStop: settings.hotkeyRecStop,
      maxConcurrent: String(settings.maxConcurrent),
    });
  } catch {
    // Ignore persistence failures outside Tauri.
  }
}

export async function updateTheme(pref: ThemeOption): Promise<void> {
  if (settings.theme === pref) return;
  settings.theme = pref;
  applyTheme(pref);
  await persistSettings();
}

export async function updateLanguage(pref: LangOption): Promise<void> {
  if (settings.language === pref) return;
  settings.language = pref;
  await setLanguage(pref);
  await persistSettings();
}

/** Point the tool at another FFmpeg folder ("" = auto detect) and re-detect. */
export async function updateFfmpegDir(dir: string): Promise<void> {
  if (settings.ffmpegDir === normalizeFfmpegDir(dir)) return;
  settings.ffmpegDir = normalizeFfmpegDir(dir);
  await persistSettings();
  await refreshFfmpeg();
}

/** Bind a shortcut; "" clears it. */
export async function updateHotkey(action: HotkeyAction, value: string): Promise<void> {
  const field =
    action === "start"
      ? "hotkeyStart"
      : action === "stop"
        ? "hotkeyStop"
        : action === "recStart"
          ? "hotkeyRecStart"
          : "hotkeyRecStop";
  const next = normalizeHotkey(value);
  if (settings[field] === next) return;
  settings[field] = next;
  await persistSettings();
}

/** Change how many tasks may run at once. Running tasks are never stopped for it. */
export async function updateMaxConcurrent(value: number): Promise<void> {
  const next = normalizeConcurrency(value);
  if (settings.maxConcurrent === next) return;
  settings.maxConcurrent = next;
  await persistSettings();
}
