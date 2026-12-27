/**
 * Immediate recording sessions (screen / network stream).
 *
 * The two standalone presets never join the task queue: their tab starts
 * ffmpeg right away through the same IPC the queue uses, one session per
 * recorder (both kinds may record at once). A graceful stop (`q`) is how a
 * recording finishes — the file is finalized, not aborted; only a force
 * kill truncates it. Logs flow through the shared console store, keyed by
 * `rec_*` process ids so done events route here, never into the queue.
 */
import { reactive, toRaw } from "vue";
import { i18n } from "@/lib/i18n";
import { formatCommandLine, withGlobalArgs } from "@/lib/ffargs";
import { splitPath, urlToName } from "@/lib/paths";
import {
  PresetError,
  presetById,
  REC_AUDIO_PIPE,
  type BuildResult,
  type Preset,
  type Values,
} from "@/lib/presets";
import { api, isTauri, onFfmpegDone, type DoneEvent } from "@/lib/tauri";
import { pushLog } from "./console";
import { ffmpegReady } from "./ffmpeg";
import { currentValues, presetState } from "./preset";
import type { TaskInput } from "./tasks";

const t = (key: string, params?: Record<string, unknown>): string =>
  i18n.global.t(key, params ?? {});

export type RecKind = "screen_record" | "stream_record";

export interface RecSession {
  id: string;
  kind: RecKind;
  /** running = ffmpeg is capturing; stopping = `q` sent, ffmpeg is flushing the file. */
  status: "running" | "stopping";
  output: string;
  /** The output is a `%03d` segment pattern (split recording). */
  outputIsMulti: boolean;
  startedAt: number;
}

/** How a finished recording should be reported (toast in AppShell). */
export interface RecResult {
  kind: RecKind;
  tone: "success" | "warning" | "error";
  /** Translated summary line. */
  text: string;
  /** Output file or segment pattern; "" when nothing was produced. */
  output: string;
  /** The output is a `%03d` segment pattern (split recording). */
  outputIsMulti: boolean;
  endedAt: number;
}

export const recording = reactive({
  screen: null as RecSession | null,
  stream: null as RecSession | null,
  /** Latest finished run per kind, shown on the recorder tabs. */
  lastResult: {} as Partial<Record<RecKind, RecResult>>,
});

function sessionOf(kind: RecKind): RecSession | null {
  return kind === "screen_record" ? recording.screen : recording.stream;
}

function setSession(kind: RecKind, session: RecSession | null): void {
  if (kind === "screen_record") recording.screen = session;
  else recording.stream = session;
}

/** Recording process ids carry a `rec_` prefix, so done events route safely. */
export function ownsRecordingId(id: string): boolean {
  return id.startsWith("rec_screen_") || id.startsWith("rec_stream_");
}

/** Console tag / status text for a recording process id ("" = not one). */
export function recordingLabel(id: string): string {
  if (id.startsWith("rec_screen_")) return t("preset.screenRecord.name");
  if (id.startsWith("rec_stream_")) return t("preset.streamRecord.name");
  return "";
}

// ---------- done notifications (toasts live in AppShell) ----------

const doneListeners = new Set<(result: RecResult) => void>();

/** Subscribe to finished recordings; returns an unlisten function. */
export function onRecordingDone(listener: (result: RecResult) => void): () => void {
  doneListeners.add(listener);
  return () => doneListeners.delete(listener);
}

function report(result: RecResult): void {
  recording.lastResult[result.kind] = result;
  for (const listener of doneListeners) listener(result);
}

// ---------- taskbar icon ----------

// The Windows taskbar shows the recording state at a glance: green while
// either recorder runs, red when the last session failed, app icon otherwise.
let taskbarFailure = false;

function syncTaskbarIcon(): void {
  if (!isTauri()) return;
  const busy = !!(recording.screen || recording.stream);
  const state = busy ? "recording" : taskbarFailure ? "error" : "default";
  api.setTaskbarIcon(state).catch(() => undefined);
}

// ---------- start / stop ----------

let seq = 0;

/** Text for an error thrown while building a command. */
function errorText(e: unknown): string {
  return e instanceof PresetError ? t(e.key, e.params ?? {}) : String(e);
}

/** The "input" of a form-only preset: the stream URL, or the output file of a recording. */
export function recInput(preset: Preset, values: Values): TaskInput {
  if (preset.input === "url") {
    const url = String(values.url ?? "").trim();
    return { path: url, name: urlToName(url), dir: "", ext: "", isDir: false, size: 0, media: null, probing: false };
  }
  const output = String(values.output ?? "").trim();
  const { dir, name, ext } = splitPath(output);
  return { path: output, name: name || "output", dir, ext, isDir: false, size: 0, media: null, probing: false };
}

async function pathExists(path: string): Promise<boolean> {
  try {
    return (await api.classifyPaths([path])).length > 0;
  } catch {
    return false;
  }
}

/**
 * Start recording right away: build the command from the preset's draft
 * values, spawn ffmpeg and remember the session. Returns an error text on
 * failure, null on success (also null when that recorder already runs —
 * the UI hides the start button in that case).
 */
export async function startRecording(kind: RecKind): Promise<string | null> {
  if (sessionOf(kind)) return null;
  if (!isTauri()) {
    pushLog(null, "system", t("log.browserOnly"));
    return t("log.browserOnly");
  }
  if (!ffmpegReady.value) {
    pushLog(null, "error", t("log.ffmpegMissing"));
    return t("log.ffmpegMissing");
  }
  const preset = presetById(kind);
  // Same snapshot semantics as the queue: the values as typed right now.
  const values = structuredClone(toRaw(currentValues(kind)));
  const input = recInput(preset, values);
  let outDir = presetState.outputDir.trim() || null;
  if (!outDir && !input.dir && preset.input === "url") {
    // Streams have no source folder: fall back to the user's Videos folder.
    outDir = await api.defaultOutputDir().catch(() => null);
  }
  let plan: BuildResult;
  try {
    plan = preset.build({ values, task: input, outDir, overwrite: presetState.overwrite });
  } catch (e) {
    const text = errorText(e);
    pushLog(null, "error", text);
    return text;
  }
  // `-n` makes ffmpeg exit on the first existing file; check up front so the
  // reason is explicit and no process is spawned (queue rule; a freshly
  // chosen target and segment patterns are always allowed to write).
  const exists =
    !presetState.overwrite && !plan.multi && preset.input !== "none" && (await pathExists(plan.output));
  if (exists) {
    const text = t("log.outputExists", { file: plan.output });
    pushLog(null, "error", text);
    return text;
  }
  const id = `rec_${kind === "screen_record" ? "screen" : "stream"}_${Date.now().toString(36)}${(seq++).toString(36)}`;
  // The audio placeholder becomes the per-session pipe the Rust side serves;
  // its capture threads live and die with this task (jobs.rs holds the handle).
  const args = withGlobalArgs(
    plan.args.map((a) => (a === REC_AUDIO_PIPE ? `\\\\.\\pipe\\hiffmpeg-audio-${id}` : a)),
  );
  const audio =
    values.systemAudio === true || values.micEnabled === true
      ? {
          systemAudio: values.systemAudio === true,
          micEnabled: values.micEnabled === true,
          micDevice: typeof values.micDevice === "string" ? values.micDevice : "",
          micVolume: typeof values.micVolume === "number" ? Math.round(values.micVolume) : 100,
        }
      : undefined;
  pushLog(id, "cmd", formatCommandLine("ffmpeg", args));
  setSession(kind, {
    id,
    kind,
    status: "running",
    output: plan.output,
    outputIsMulti: !!plan.multi,
    startedAt: Date.now(),
  });
  try {
    await api.startTask({ id, args, outputDir: plan.outputDir, audio });
  } catch (e) {
    setSession(kind, null);
    taskbarFailure = true;
    syncTaskbarIcon();
    const text = String(e);
    pushLog(id, "error", text);
    return text;
  }
  taskbarFailure = false;
  syncTaskbarIcon();
  return null;
}

/** Stop the running recording: gracefully (`q`) unless `force` kills the process. */
export async function stopRecording(kind: RecKind, force = false): Promise<void> {
  const session = sessionOf(kind);
  if (!session) return;
  // A second `q` would make ffmpeg give up instead of finalizing the file.
  if (!force && session.status === "stopping") return;
  session.status = "stopping";
  pushLog(session.id, "system", t(force ? "log.forceStopping" : "log.stopping"));
  await api.stopTask(session.id, force).catch(() => undefined);
}

// ---------- events ----------

function onDone(event: DoneEvent): void {
  const kind: RecKind | null = event.id.startsWith("rec_screen_")
    ? "screen_record"
    : event.id.startsWith("rec_stream_")
      ? "stream_record"
      : null;
  if (!kind) return;
  const session = sessionOf(kind);
  if (!session || session.id !== event.id) return;
  const endedAt = Date.now();
  // A recording ends three ways: a graceful stop (`q`) or a natural end
  // (`-t` duration reached, stream closed) both finalize the file; only a
  // force kill truncates it.
  const done = () => {
    pushLog(session.id, "success", t("log.taskDone", { file: session.output }));
    report({
      kind,
      tone: "success",
      text: t("log.taskDone", { file: session.output }),
      output: session.output,
      outputIsMulti: session.outputIsMulti,
      endedAt,
    });
  };
  if (!event.stopped && event.code === 0) {
    done();
  } else if (event.stopped && !event.killed) {
    done();
  } else if (event.stopped) {
    pushLog(session.id, "system", t("log.taskStopped", { file: session.output }));
    report({
      kind,
      tone: "warning",
      text: t("log.taskStopped", { file: session.output }),
      output: session.output,
      outputIsMulti: session.outputIsMulti,
      endedAt,
    });
  } else {
    const text = t("log.exitCode", { code: event.code ?? "?" });
    pushLog(session.id, "error", text);
    report({ kind, tone: "error", text, output: "", outputIsMulti: false, endedAt });
  }
  // Force-stopped recordings (the `killed` branch) count as a stop, not an
  // error; only a crashed or non-zero exit paints the taskbar red.
  taskbarFailure = !event.stopped && event.code !== 0;
  setSession(kind, null);
  syncTaskbarIcon();
}

/** Subscribe to the ffmpeg done events of recording sessions; browser-safe. */
export async function bindRecordingEvents(): Promise<() => void> {
  const unDone = await onFfmpegDone(onDone);
  return () => unDone?.();
}
