/**
 * Task queue and scheduler.
 *
 * The frontend owns the queue. Every task carries the preset and the field
 * values it was created with; when its turn comes, the argv is built from
 * that snapshot, Rust is asked to spawn ffmpeg (`start_task`) and the task's
 * `ffmpeg://done` event finishes it. Up to `settings.maxConcurrent` tasks run
 * at once; while the queue is started, pending tasks go in list order
 * whenever a slot is free. Logs arrive as `ffmpeg://log` events and go
 * straight into the console store.
 */
import { computed, reactive, toRaw, watch } from "vue";
import { i18n } from "@/lib/i18n";
import { formatCommandLine, withGlobalArgs } from "@/lib/ffargs";
import {
  IMAGE_EXTS,
  mediaKind,
  toMediaInfo,
  type MediaInfo,
  type ProbeReport,
} from "@/lib/media";
import { splitPath } from "@/lib/paths";
import {
  PresetError,
  detectImagePattern,
  presetById,
  type Preset,
  type Values,
} from "@/lib/presets";
import {
  api,
  isTauri,
  onFfmpegDone,
  onFfmpegLog,
  type DoneEvent,
  type LogEvent,
  type PathEntry,
} from "@/lib/tauri";
import { formatClock, formatDuration, formatSize } from "@/lib/time";
import { pushLog } from "./console";
import { ffmpegReady } from "./ffmpeg";
import { ownsRecordingId, recordingLabel } from "./recording";
import { settings } from "./settings";

export type TaskStatus = "pending" | "running" | "done" | "failed" | "stopped";

/** A file, folder, URL or output path a task works on. */
export interface TaskInput {
  /** Base name without extension (folders: the folder name). */
  name: string;
  /** Input path, stream URL or recording target. */
  path: string;
  dir: string;
  ext: string;
  isDir: boolean;
  size: number;
  media: MediaInfo | null;
  /** ffprobe is still reading the file. */
  probing: boolean;
}

export interface Task extends TaskInput {
  id: string;
  presetId: string;
  /** Field values of the preset, frozen when the task was added. */
  values: Values;
  /** Output folder frozen with the values; "" = next to the source. */
  outDir: string;
  overwrite: boolean;
  status: TaskStatus;
  /** A graceful stop was sent and ffmpeg is still finalizing the file. */
  stopRequested: boolean;
  /** 0..1, or -1 when the duration is unknown. */
  progress: number;
  progressText: string;
  output: string;
  outputIsMulti: boolean;
  exitCode: number | null;
  error: string;
  args: string[] | null;
  startedAt: number;
  endedAt: number;
}

/** What the task dialog hands over when a task is added or edited. */
export interface TaskSettings {
  presetId: string;
  values: Values;
  /** Output folder; "" = next to the source. */
  outDir: string;
  overwrite: boolean;
}

export interface RunSummary {
  done: number;
  failed: number;
  stopped: number;
}

export interface AddResult {
  added: number;
  ignored: number;
}

export interface ProbeResult {
  media: MediaInfo | null;
  /** Image sequence pattern detected in a folder ("" when there is none). */
  pattern: string;
  startNumber: number;
}

const t = (key: string, params?: Record<string, unknown>): string =>
  i18n.global.t(key, params ?? {});

export const tasks = reactive({
  list: [] as Task[],
  /** The queue is started: pending tasks run in list order while a slot is free. */
  queueRunning: false,
  /** "Stop" was pressed; the button offers the force stop until the last task is gone. */
  halting: false,
  selectedId: null as string | null,
  /** A file is being dragged over the window. */
  dragging: false,
  /** Preset tile under the cursor while files are dragged over the window. */
  dropPresetId: null as string | null,
});

export const runningTasks = computed(() => tasks.list.filter((x) => x.status === "running"));
/** Tasks in flight; each holds one of the concurrency slots. */
export const runningCount = computed(() => runningTasks.value.length);
/** At least one task is in flight. */
export const isRunning = computed(() => runningTasks.value.length > 0);
/** Every running task was already asked to stop and is finalizing its file. */
export const isStopping = computed(
  () => runningTasks.value.length > 0 && runningTasks.value.every((x) => x.stopRequested),
);
/** A slot is free, so a single task can be started right away. */
export const hasFreeSlot = computed(() => runningCount.value < settings.maxConcurrent);
export const pendingCount = computed(() => tasks.list.filter((x) => x.status === "pending").length);
export const finishedCount = computed(
  () => tasks.list.filter((x) => x.status === "done" || x.status === "failed" || x.status === "stopped").length,
);
export const failedCount = computed(() => tasks.list.filter((x) => x.status === "failed").length);
/** What "clear the list" would actually remove (running tasks always stay). */
export const clearableCount = computed(() => tasks.list.filter((x) => x.status !== "running").length);

// ---------- names ----------

export function inputName(input: TaskInput): string {
  return input.isDir || !input.ext ? input.name : `${input.name}.${input.ext}`;
}

/** One line of facts for a task row: duration, resolution, size. */
export function inputMeta(input: TaskInput): string {
  if (input.isDir) return t("tasks.folder");
  const parts: string[] = [];
  if (input.media?.duration) parts.push(formatDuration(input.media.duration));
  if (input.media?.video) parts.push(`${input.media.video.width}×${input.media.video.height}`);
  if (input.size) parts.push(formatSize(input.size));
  return parts.join("  ·  ");
}

export function taskName(id: string | null): string {
  if (!id) return "";
  const task = tasks.list.find((x) => x.id === id);
  if (task) return inputName(task);
  // Recording sessions run outside the queue; name them, don't print raw ids.
  return recordingLabel(id) || id;
}

// ---------- inputs ----------

/** The task-side view of a dropped or picked path. */
export function toTaskInput(entry: PathEntry): TaskInput {
  const { dir, name, ext } = splitPath(entry.path);
  return { name, path: entry.path, dir, ext, isDir: entry.isDir, size: entry.size, media: null, probing: false };
}

const cloneMedia = (media: MediaInfo | null): MediaInfo | null =>
  media ? structuredClone(toRaw(media)) : null;

/** A plain copy, so a task shares nothing with the dialog it came from. */
export function copyInput(input: TaskInput): TaskInput {
  return {
    name: input.name,
    path: input.path,
    dir: input.dir,
    ext: input.ext,
    isDir: input.isDir,
    size: input.size,
    media: cloneMedia(input.media),
    probing: input.probing,
  };
}

/** Whether a path can be the input of a preset (folders only for folder presets). */
export function fitsPreset(entry: PathEntry, preset: Preset): boolean {
  if (preset.accepts === "folder") return entry.isDir;
  if (entry.isDir) return false;
  const kind = mediaKind(splitPath(entry.path).ext);
  return preset.accepts === "media" ? !!kind : kind === preset.accepts;
}

/** Throw the matching `PresetError` when `input` does not fit the preset. */
export function checkAccepts(input: TaskInput, preset: Preset): void {
  if (preset.accepts === "folder") {
    if (!input.isDir) throw new PresetError("error.needFolder");
    return;
  }
  if (input.isDir) throw new PresetError("error.folderNotSupported");
  const kind = mediaKind(input.ext);
  if (preset.accepts === "video" && kind !== "video") throw new PresetError("error.needVideo");
  if (preset.accepts === "audio" && kind !== "audio") throw new PresetError("error.needAudio");
}

/** Text for an error thrown while building a command. */
export function errorText(e: unknown): string {
  return e instanceof PresetError ? t(e.key, e.params ?? {}) : String(e);
}

// ---------- probing ----------

const PROBE_CONCURRENCY = 4;
let probing = 0;
const probeQueue: Array<() => Promise<void>> = [];

function schedule(job: () => Promise<void>): void {
  if (probing >= PROBE_CONCURRENCY) {
    probeQueue.push(job);
    return;
  }
  probing++;
  void job().finally(() => {
    probing--;
    const next = probeQueue.shift();
    if (next) schedule(next);
  });
}

const NO_MEDIA: ProbeResult = { media: null, pattern: "", startNumber: 1 };

/** Probes in flight by path, so a task copied from the dialog while ffprobe ran shares the result. */
const probes = new Map<string, Promise<ProbeResult>>();

function readMedia(input: TaskInput, preset: Preset): Promise<ProbeResult> {
  const inFlight = probes.get(input.path);
  if (inFlight) return inFlight;
  const job = (async (): Promise<ProbeResult> => {
    try {
      if (input.isDir) {
        // The sequence pattern of an image folder is detected from its file names.
        if (preset.id === "images_to_video") {
          const files = await api.listDir(input.path, IMAGE_EXTS);
          const detected = detectImagePattern(files.map((f) => f.name));
          if (detected) {
            return { media: null, pattern: detected.pattern, startNumber: detected.startNumber };
          }
        }
        return NO_MEDIA;
      }
      if (mediaKind(input.ext) !== "video" && mediaKind(input.ext) !== "audio") return NO_MEDIA;
      const report = (await api.probeMedia(input.path)) as ProbeReport | null;
      return { media: toMediaInfo(report), pattern: "", startNumber: 1 };
    } catch {
      return NO_MEDIA;
    } finally {
      probes.delete(input.path);
    }
  })();
  probes.set(input.path, job);
  return job;
}

/**
 * Read the media facts of an input whose `probing` flag is set; the flag
 * clears when done. `onResult` also receives an image sequence pattern.
 */
export function probeInput(
  input: TaskInput,
  preset: Preset,
  onResult?: (result: ProbeResult) => void,
): void {
  if (!isTauri()) {
    input.probing = false;
    return;
  }
  schedule(async () => {
    try {
      const result = await readMedia(input, preset);
      input.media = result.media;
      onResult?.(result);
    } finally {
      input.probing = false;
    }
  });
}

// ---------- queue edits ----------

let seq = 0;
const newId = (): string => `t${Date.now().toString(36)}${(++seq).toString(36)}`;

function resetResult(task: Task): void {
  task.stopRequested = false;
  task.progress = -1;
  task.progressText = "";
  task.output = "";
  task.outputIsMulti = false;
  task.exitCode = null;
  task.error = "";
  task.args = null;
  task.startedAt = 0;
  task.endedAt = 0;
}

/** Queue one input with the settings of a task dialog (each file is its own task). */
export function enqueue(input: TaskInput, spec: TaskSettings): Task {
  tasks.list.push({
    id: newId(),
    presetId: spec.presetId,
    values: structuredClone(toRaw(spec.values)),
    outDir: spec.outDir,
    overwrite: spec.overwrite,
    ...copyInput(input),
    status: "pending",
    stopRequested: false,
    progress: -1,
    progressText: "",
    output: "",
    outputIsMulti: false,
    exitCode: null,
    error: "",
    args: null,
    startedAt: 0,
    endedAt: 0,
  });
  // Mutations must go through the reactive proxy the array hands out; the
  // raw object created above would never trigger a re-render.
  const task = tasks.list[tasks.list.length - 1];
  if (!tasks.selectedId) tasks.selectedId = task.id;
  // ffprobe may still be running for a file that was confirmed right away.
  if (task.probing) probeInput(task, presetById(task.presetId));
  return task;
}

/**
 * Replace what a task does (the task dialog in its edit mode). `input` is
 * only given for form presets, whose "input" (URL, output file) lives in
 * the values. The task goes back to the queue; null while it is running.
 */
export function updateTask(id: string, spec: TaskSettings, input?: TaskInput): Task | null {
  const task = tasks.list.find((x) => x.id === id);
  if (!task || task.status === "running") return null;
  task.presetId = spec.presetId;
  task.values = structuredClone(toRaw(spec.values));
  task.outDir = spec.outDir;
  task.overwrite = spec.overwrite;
  if (input) Object.assign(task, copyInput(input));
  resetResult(task);
  task.status = "pending";
  return task;
}

export function removeTasks(ids: string[]): void {
  tasks.list = tasks.list.filter((x) => !ids.includes(x.id) || x.status === "running");
  if (tasks.selectedId && !tasks.list.some((x) => x.id === tasks.selectedId)) {
    tasks.selectedId = tasks.list[0]?.id ?? null;
  }
}

/** Remove finished tasks (done, failed and stopped). */
export function clearFinished(): void {
  removeTasks(
    tasks.list.filter((x) => x.status !== "pending" && x.status !== "running").map((x) => x.id),
  );
}

export function clearAll(): void {
  removeTasks(tasks.list.filter((x) => x.status !== "running").map((x) => x.id));
}

/** Put failed or stopped tasks (all of them, or only the given ones) back in the queue. */
export function requeueAll(ids?: string[]): void {
  for (const task of tasks.list) {
    if (ids && !ids.includes(task.id)) continue;
    if (task.status !== "failed" && task.status !== "stopped") continue;
    resetResult(task);
    task.status = "pending";
  }
}

/** Retry specific tasks (see `requeueAll`). */
export function retryTasks(ids: string[]): void {
  requeueAll(ids);
}

// ---------- scheduler ----------

let tally: RunSummary = { done: 0, failed: 0, stopped: 0 };
const idleListeners = new Set<(summary: RunSummary) => void>();

/** Be told when the last running task ended (the "finished" toast). */
export function onQueueIdle(listener: (summary: RunSummary) => void): () => void {
  idleListeners.add(listener);
  return () => {
    idleListeners.delete(listener);
  };
}

/**
 * Close the run once nothing is in flight. Called after every task that
 * ended; a task started in its place keeps the run going.
 */
function settle(): void {
  if (runningCount.value > 0) return;
  tasks.queueRunning = false;
  tasks.halting = false;
  if (!tally.done && !tally.failed && !tally.stopped) return;
  pushLog(
    null,
    "system",
    t("log.queueEnd", { done: tally.done, failed: tally.failed, stopped: tally.stopped }),
  );
  const summary = { ...tally };
  tally = { done: 0, failed: 0, stopped: 0 };
  idleListeners.forEach((listener) => listener(summary));
}

/** Start pending tasks, in list order, while the queue runs and a slot is free. */
function pump(): void {
  if (!tasks.queueRunning) return;
  while (hasFreeSlot.value) {
    const next = tasks.list.find((x) => x.status === "pending");
    if (!next) break;
    void launch(next).then(() => onSettled(next));
  }
}

function onSettled(task: Task): void {
  if (task.status === "done") tally.done++;
  else if (task.status === "stopped") tally.stopped++;
  else tally.failed++;
  pump();
  settle();
}

function fail(task: Task, message: string): void {
  task.status = "failed";
  task.error = message;
  pushLog(task.id, "error", message);
}

async function pathExists(path: string): Promise<boolean> {
  try {
    return (await api.classifyPaths([path])).length > 0;
  } catch {
    return false;
  }
}

/** Resolves once the task's `ffmpeg://done` event arrived. */
const doneWaiters = new Map<string, () => void>();

/** Run one task to the end: build its command, check it, spawn ffmpeg and wait for it. */
async function launch(task: Task): Promise<void> {
  const preset = presetById(task.presetId);
  resetResult(task);
  // "running" from here on, so the task holds its slot while the command is checked.
  task.status = "running";
  try {
    checkAccepts(task, preset);
    let outDir = task.outDir || null;
    if (!outDir && !task.dir && preset.input === "url") {
      // Streams have no source folder: fall back to the user's Videos folder.
      outDir = await api.defaultOutputDir().catch(() => null);
    }
    const plan = preset.build({ values: task.values, task, outDir, overwrite: task.overwrite });
    const args = withGlobalArgs(plan.args);
    task.output = plan.output;
    task.outputIsMulti = !!plan.multi;
    task.args = args;
    pushLog(task.id, "cmd", formatCommandLine("ffmpeg", args));

    // `-n` makes ffmpeg exit on the first existing file; check up front so
    // the reason is explicit and no process is spawned.
    const exists =
      !task.overwrite && !plan.multi && preset.input !== "none" && (await pathExists(plan.output));
    if (exists) {
      fail(task, t("log.outputExists", { file: plan.output }));
    } else if (task.stopRequested) {
      // Stopped during the checks above: ffmpeg never starts.
      task.status = "stopped";
      task.endedAt = Date.now();
      pushLog(task.id, "system", t("log.taskStopped", { file: plan.output }));
    } else {
      task.startedAt = Date.now();
      await new Promise<void>((resolve) => {
        doneWaiters.set(task.id, resolve);
        api.startTask({ id: task.id, args, outputDir: plan.outputDir }).catch((e: unknown) => {
          doneWaiters.delete(task.id);
          fail(task, String(e));
          resolve();
        });
      });
    }
  } catch (e) {
    fail(task, errorText(e));
  }
}

function ensureRunnable(): boolean {
  if (!isTauri()) {
    pushLog(null, "system", t("log.browserOnly"));
    return false;
  }
  if (!ffmpegReady.value) {
    pushLog(null, "error", t("log.ffmpegMissing"));
    return false;
  }
  return true;
}

/**
 * Start the queue: every pending task runs, in list order, while slots are
 * free. Tasks added while it runs join in; "Stop" ends it. Returns whether
 * there was anything to start.
 */
export function startAll(): boolean {
  if (pendingCount.value === 0 || !ensureRunnable()) return false;
  tasks.halting = false;
  if (!tasks.queueRunning) {
    tasks.queueRunning = true;
    pushLog(null, "system", t("log.queueStart", { count: pendingCount.value }));
  }
  pump();
  return true;
}

/** Run one pending task right away, leaving the rest of the queue alone. */
export function runTask(id: string): boolean {
  const task = tasks.list.find((x) => x.id === id);
  if (!task || task.status !== "pending" || !hasFreeSlot.value || !ensureRunnable()) return false;
  void launch(task).then(() => onSettled(task));
  return true;
}

async function stopOne(task: Task, force: boolean): Promise<void> {
  if (!isTauri()) return;
  // A second `q` would make ffmpeg give up instead of finalizing the file.
  if (!force && task.stopRequested) return;
  task.stopRequested = true;
  pushLog(task.id, "system", t(force ? "log.forceStopping" : "log.stopping"));
  await api.stopTask(task.id, force).catch(() => undefined);
}

/**
 * Stop one running task: gracefully (`q` on stdin, ffmpeg finalizes the
 * file) or hard-killed with `force`.
 */
export async function stopTask(id: string, force = false): Promise<void> {
  const task = tasks.list.find((x) => x.id === id);
  if (!task || task.status !== "running") return;
  await stopOne(task, force);
}

/** Stop the queue and every running task (see `stopTask`); pending tasks stay queued. */
export async function stopAll(force = false): Promise<void> {
  tasks.queueRunning = false;
  if (runningCount.value === 0) return;
  tasks.halting = true;
  await Promise.all(runningTasks.value.map((task) => stopOne(task, force)));
}

// A higher limit takes effect at once; a lower one only keeps new tasks from starting.
watch(
  () => settings.maxConcurrent,
  () => pump(),
);

// ---------- output actions ----------

/** Open the output file, or the folder for multi-file outputs. */
export function openOutput(task: Task): Promise<void> {
  const target = task.outputIsMulti || /%0?\d*d/.test(task.output) ? splitPath(task.output).dir : task.output;
  return api.openPath(target, false);
}

export function revealOutput(task: Task): Promise<void> {
  return api.openPath(task.output, !task.outputIsMulti);
}

// ---------- events ----------

function onLog(event: LogEvent): void {
  const task = tasks.list.find((x) => x.id === event.id);
  pushLog(event.id, event.kind, event.line);
  const p = event.progress;
  if (task && p) {
    const duration = task.media?.duration ?? 0;
    task.progress = duration > 0 ? Math.min(1, p.outTime / duration) : -1;
    task.progressText = [
      formatClock(p.outTime, false),
      duration > 0 ? `/ ${formatClock(duration, false)}` : "",
      p.speed ? `(${p.speed.toFixed(2)}x)` : "",
    ]
      .filter(Boolean)
      .join(" ");
  }
}

function onDone(event: DoneEvent): void {
  // Recording sessions (`rec_*` ids) are handled by the recording store.
  if (ownsRecordingId(event.id)) return;
  const task = tasks.list.find((x) => x.id === event.id);
  if (task) {
    task.endedAt = Date.now();
    task.exitCode = event.code;
    if (event.stopped) {
      task.status = "stopped";
      pushLog(task.id, "system", t("log.taskStopped", { file: task.output }));
    } else if (event.code === 0) {
      task.status = "done";
      task.progress = 1;
      pushLog(task.id, "success", t("log.taskDone", { file: task.output }));
    } else {
      task.status = "failed";
      task.error = t("log.exitCode", { code: event.code ?? "?" });
      pushLog(task.id, "error", task.error);
    }
  }
  doneWaiters.get(event.id)?.();
  doneWaiters.delete(event.id);
}

/** Subscribe to the ffmpeg events; returns an unlisten function. */
export async function bindTaskEvents(): Promise<() => void> {
  const unLog = await onFfmpegLog(onLog);
  const unDone = await onFfmpegDone(onDone);
  return () => {
    unLog?.();
    unDone?.();
  };
}
