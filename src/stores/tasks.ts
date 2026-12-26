/**
 * Task list and the sequential queue runner.
 *
 * The frontend owns the queue: it builds the argv for one task at a time,
 * asks Rust to spawn ffmpeg (`start_task`) and waits for that task's
 * `ffmpeg://done` event before moving on. Logs arrive as `ffmpeg://log`
 * events and go straight into the console store.
 */
import { computed, reactive } from "vue";
import { i18n } from "@/lib/i18n";
import { formatCommandLine, withGlobalArgs } from "@/lib/ffargs";
import {
  ALL_MEDIA_EXTS,
  IMAGE_EXTS,
  mediaKind,
  toMediaInfo,
  type MediaInfo,
  type ProbeReport,
} from "@/lib/media";
import { baseName, samePath, splitPath, urlToName } from "@/lib/paths";
import {
  PresetError,
  detectImagePattern,
  presetById,
  type BuildResult,
  type Preset,
  type Values,
} from "@/lib/presets";
import {
  api,
  isTauri,
  onFfmpegDone,
  onFfmpegLog,
  pickFiles,
  pickFolder,
  type DoneEvent,
  type FileFilter,
  type LogEvent,
  type PathEntry,
} from "@/lib/tauri";
import { formatClock } from "@/lib/time";
import { pushLog } from "./console";
import { ffmpegReady } from "./ffmpeg";
import { currentValues, presetState } from "./preset";

export type TaskStatus = "pending" | "running" | "done" | "failed" | "stopped";

export interface Task {
  id: string;
  /** Base name without extension (folders: the folder name). */
  name: string;
  /** Input path, stream URL or recording target. */
  path: string;
  dir: string;
  ext: string;
  isDir: boolean;
  size: number;
  media: MediaInfo | null;
  probing: boolean;
  presetId: string;
  status: TaskStatus;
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

export interface RunSummary {
  done: number;
  failed: number;
  stopped: number;
}

const t = (key: string, params?: Record<string, unknown>): string =>
  i18n.global.t(key, params ?? {});

export const tasks = reactive({
  list: [] as Task[],
  /** The queue runner is active. */
  running: false,
  /** Stop after the current task. */
  stopRequested: false,
  /** A graceful stop was sent to the current task and we are waiting. */
  stopping: false,
  selectedId: null as string | null,
  /** A file is being dragged over the window. */
  dragging: false,
  activeId: null as string | null,
});

export const currentPreset = computed<Preset>(() => presetById(presetState.currentId));

let seq = 0;
const doneWaiters = new Map<string, () => void>();

function newTask(entry: { path: string; name: string; dir: string; ext: string; isDir: boolean; size: number }, presetId: string): Task {
  return {
    id: `t${Date.now().toString(36)}${(++seq).toString(36)}`,
    name: entry.name,
    path: entry.path,
    dir: entry.dir,
    ext: entry.ext,
    isDir: entry.isDir,
    size: entry.size,
    media: null,
    probing: false,
    presetId,
    status: "pending",
    progress: -1,
    progressText: "",
    output: "",
    outputIsMulti: false,
    exitCode: null,
    error: "",
    args: null,
    startedAt: 0,
    endedAt: 0,
  };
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

async function probeTask(task: Task, preset: Preset): Promise<void> {
  try {
    if (task.isDir) {
      // Fill in the sequence pattern of an image folder automatically.
      if (preset.id === "images_to_video") {
        const files = await api.listDir(task.path, IMAGE_EXTS);
        const detected = detectImagePattern(files.map((f) => f.name));
        if (detected) {
          const values = currentValues("images_to_video");
          values.pattern = detected.pattern;
          values.startNumber = detected.startNumber;
          pushLog(task.id, "system", t("log.patternDetected", { pattern: detected.pattern }));
        }
      }
      return;
    }
    if (mediaKind(task.ext) !== "video" && mediaKind(task.ext) !== "audio") return;
    const report = (await api.probeMedia(task.path)) as ProbeReport | null;
    task.media = toMediaInfo(report);
  } catch {
    task.media = null;
  } finally {
    task.probing = false;
  }
}

// ---------- adding ----------

function addTask(entry: PathEntry, preset: Preset): Task | null {
  if (tasks.list.some((t) => samePath(t.path, entry.path))) return null;
  const { dir, name, ext } = splitPath(entry.path);
  tasks.list.push(newTask({ path: entry.path, name, dir, ext, isDir: entry.isDir, size: entry.size }, preset.id));
  // Mutations must go through the reactive proxy the array hands out; the
  // raw object created above would never trigger a re-render.
  const task = tasks.list[tasks.list.length - 1];
  if (!tasks.selectedId) tasks.selectedId = task.id;
  if (isTauri()) {
    task.probing = true;
    schedule(() => probeTask(task, preset));
  }
  return task;
}

export interface AddResult {
  added: number;
  ignored: number;
}

/**
 * Add dropped or picked paths. Folders become tasks for folder presets and
 * are otherwise expanded one level into media files.
 */
export async function addPaths(paths: string[]): Promise<AddResult> {
  const unique = paths.filter((p) => p && !tasks.list.some((t) => samePath(t.path, p)));
  if (!unique.length) return { added: 0, ignored: 0 };
  let entries: PathEntry[];
  if (isTauri()) {
    try {
      entries = await api.classifyPaths(unique);
    } catch {
      return { added: 0, ignored: unique.length };
    }
  } else {
    // Plain browser: only names are known, enough to exercise the UI.
    entries = unique.map((path) => ({ path, name: baseName(path), isDir: false, size: 0 }));
  }
  const preset = currentPreset.value;
  let added = 0;
  let ignored = 0;
  for (const entry of entries) {
    if (entry.isDir) {
      if (preset.input === "folder") {
        if (addTask(entry, preset)) added++;
        continue;
      }
      const files = isTauri() ? await api.listDir(entry.path, [...ALL_MEDIA_EXTS]).catch(() => []) : [];
      if (!files.length) ignored++;
      for (const file of files) if (addTask(file, preset)) added++;
      continue;
    }
    if (!mediaKind(splitPath(entry.path).ext)) {
      ignored++;
      continue;
    }
    if (addTask(entry, preset)) added++;
  }
  return { added, ignored };
}

export function mediaFilters(): FileFilter[] {
  return [
    { name: t("dialog.mediaFiles"), extensions: [...ALL_MEDIA_EXTS] },
    { name: t("dialog.allFiles"), extensions: ["*"] },
  ];
}

export async function pickAndAddFiles(): Promise<AddResult> {
  const paths = await pickFiles(mediaFilters(), true);
  return paths.length ? addPaths(paths) : { added: 0, ignored: 0 };
}

export async function pickAndAddFolder(): Promise<AddResult> {
  const folder = await pickFolder();
  return folder ? addPaths([folder]) : { added: 0, ignored: 0 };
}

export function removeTasks(ids: string[]): void {
  tasks.list = tasks.list.filter((t) => !ids.includes(t.id) || t.status === "running");
  if (tasks.selectedId && !tasks.list.some((t) => t.id === tasks.selectedId)) {
    tasks.selectedId = tasks.list[0]?.id ?? null;
  }
}

/** Remove finished tasks (done, failed and stopped). */
export function clearFinished(): void {
  removeTasks(tasks.list.filter((t) => t.status !== "pending" && t.status !== "running").map((t) => t.id));
}

export function clearAll(): void {
  removeTasks(tasks.list.filter((t) => t.status !== "running").map((t) => t.id));
}

/** Put failed or stopped tasks (all of them, or only the given ones) back in the queue. */
export function requeueAll(ids?: string[]): void {
  for (const task of tasks.list) {
    if (ids && !ids.includes(task.id)) continue;
    if (task.status !== "failed" && task.status !== "stopped") continue;
    task.status = "pending";
    task.error = "";
    task.exitCode = null;
    task.progress = -1;
    task.progressText = "";
  }
}

/** Retry specific tasks (see `requeueAll`). */
export function retryTasks(ids: string[]): void {
  requeueAll(ids);
}

export function taskName(id: string | null): string {
  if (!id) return "";
  const task = tasks.list.find((x) => x.id === id);
  if (!task) return id;
  return task.isDir || !task.ext ? task.name : `${task.name}.${task.ext}`;
}

// ---------- running ----------

function fail(task: Task, message: string): void {
  task.status = "failed";
  task.error = message;
  pushLog(task.id, "error", message);
}

function checkAccepts(task: Task, preset: Preset): void {
  if (preset.accepts === "folder") {
    if (!task.isDir) throw new PresetError("error.needFolder");
    return;
  }
  if (task.isDir) throw new PresetError("error.folderNotSupported");
  const kind = mediaKind(task.ext);
  if (preset.accepts === "video" && kind !== "video") throw new PresetError("error.needVideo");
  if (preset.accepts === "audio" && kind !== "audio") throw new PresetError("error.needAudio");
}

/** A task that comes from the form instead of a file (recordings, streams). */
function createFormTask(preset: Preset, values: Values): Task | null {
  // Build once with a throwaway task so required-field errors surface now.
  const scratch = newTask({ path: "", name: "", dir: "", ext: "", isDir: false, size: 0 }, preset.id);
  try {
    preset.build({ values, task: scratch, outDir: presetState.outputDir.trim() || null, overwrite: presetState.overwrite });
  } catch (e) {
    const message = e instanceof PresetError ? t(e.key, e.params) : String(e);
    pushLog(null, "error", message);
    return null;
  }
  if (preset.input === "url") {
    const url = String(values.url ?? "").trim();
    return newTask({ path: url, name: urlToName(url), dir: "", ext: "", isDir: false, size: 0 }, preset.id);
  }
  const output = String(values.output ?? "").trim();
  const { dir, name, ext } = splitPath(output);
  return newTask({ path: output, name, dir, ext, isDir: false, size: 0 }, preset.id);
}

async function pathExists(path: string): Promise<boolean> {
  try {
    return (await api.classifyPaths([path])).length > 0;
  } catch {
    return false;
  }
}

async function runTask(task: Task, preset: Preset, values: Values, summary: RunSummary): Promise<void> {
  task.progress = -1;
  task.progressText = "";
  task.error = "";
  task.exitCode = null;
  task.args = null;
  task.outputIsMulti = false;

  let plan: BuildResult;
  try {
    checkAccepts(task, preset);
    let outDir = presetState.outputDir.trim() || null;
    if (!outDir && !task.dir && preset.input === "url") {
      // Streams have no source folder: fall back to the user's Videos folder.
      outDir = await api.defaultOutputDir().catch(() => null);
      if (outDir) presetState.outputDir = outDir;
    }
    plan = preset.build({ values, task, outDir, overwrite: presetState.overwrite });
  } catch (e) {
    fail(task, e instanceof PresetError ? t(e.key, e.params) : String(e));
    summary.failed++;
    return;
  }

  const args = withGlobalArgs(plan.args);
  task.output = plan.output;
  task.outputIsMulti = !!plan.multi;
  task.args = args;
  pushLog(task.id, "cmd", formatCommandLine("ffmpeg", args));

  // `-n` makes ffmpeg exit on the first existing file; check up front so the
  // reason is explicit and no process is spawned.
  if (!presetState.overwrite && !plan.multi && preset.input !== "none") {
    if (await pathExists(plan.output)) {
      fail(task, t("log.outputExists", { file: plan.output }));
      summary.failed++;
      return;
    }
  }

  task.status = "running";
  task.startedAt = Date.now();
  tasks.activeId = task.id;
  await new Promise<void>((resolve) => {
    doneWaiters.set(task.id, resolve);
    api.startTask({ id: task.id, args, outputDir: plan.outputDir }).catch((e: unknown) => {
      doneWaiters.delete(task.id);
      fail(task, String(e));
      resolve();
    });
  });
  const status = task.status as TaskStatus;
  if (status === "done") summary.done++;
  else if (status === "stopped") summary.stopped++;
  else summary.failed++;
}

/** Run every pending task of the current preset, one after another. */
export async function startAll(): Promise<RunSummary> {
  const summary: RunSummary = { done: 0, failed: 0, stopped: 0 };
  if (tasks.running) return summary;
  if (!isTauri()) {
    pushLog(null, "system", t("log.browserOnly"));
    return summary;
  }
  if (!ffmpegReady.value) {
    pushLog(null, "error", t("log.ffmpegMissing"));
    return summary;
  }

  const preset = currentPreset.value;
  const values = currentValues(preset.id);
  const jobs: Task[] = [];
  if (preset.input === "none" || preset.input === "url") {
    const task = createFormTask(preset, values);
    if (!task) return summary;
    tasks.list.push(task);
    // Same as in addTask: work on the reactive proxy, not the raw object.
    const queued = tasks.list[tasks.list.length - 1];
    tasks.selectedId = queued.id;
    jobs.push(queued);
  } else {
    jobs.push(...tasks.list.filter((x) => x.status === "pending"));
  }
  if (!jobs.length) return summary;

  tasks.running = true;
  tasks.stopRequested = false;
  tasks.stopping = false;
  pushLog(null, "system", t("log.queueStart", { count: jobs.length, preset: t(preset.nameKey) }));
  for (const task of jobs) {
    if (tasks.stopRequested) break;
    await runTask(task, preset, values, summary);
  }
  tasks.running = false;
  tasks.activeId = null;
  tasks.stopping = false;
  pushLog(
    null,
    "system",
    t("log.queueEnd", { done: summary.done, failed: summary.failed, stopped: summary.stopped }),
  );
  return summary;
}

/**
 * Stop the queue: the current task is asked to quit gracefully (`q` on
 * stdin, ffmpeg finalizes the file) or hard-killed with `force`.
 */
export async function stopAll(force = false): Promise<void> {
  if (!tasks.running) return;
  tasks.stopRequested = true;
  const id = tasks.activeId;
  if (!id || !isTauri()) return;
  pushLog(id, "system", t(force ? "log.forceStopping" : "log.stopping"));
  tasks.stopping = !force;
  await api.stopTask(id, force).catch(() => undefined);
}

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

export const pendingCount = computed(() => tasks.list.filter((t) => t.status === "pending").length);
export const finishedCount = computed(
  () => tasks.list.filter((t) => t.status === "done" || t.status === "failed" || t.status === "stopped").length,
);
export const failedCount = computed(() => tasks.list.filter((t) => t.status === "failed").length);
