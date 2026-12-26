/**
 * Creating tasks: the "choose a task type" dialog for dropped or picked
 * files, and the task settings dialog that turns a preset, its draft field
 * values and some input into queue entries (one task per file).
 */
import { computed, reactive, toRaw } from "vue";
import { i18n } from "@/lib/i18n";
import { ALL_MEDIA_EXTS } from "@/lib/media";
import { baseName, samePath, splitPath, urlToName } from "@/lib/paths";
import { normalizeValues, presetById, type Preset, type Values } from "@/lib/presets";
import { api, isTauri, pickFiles, pickFolder, type FileFilter, type PathEntry } from "@/lib/tauri";
import { pushLog } from "./console";
import { currentValues, presetState } from "./preset";
import {
  checkAccepts,
  copyInput,
  enqueue,
  errorText,
  fitsPreset,
  inputName,
  probeInput,
  tasks,
  toTaskInput,
  updateTask,
  type AddResult,
  type ProbeResult,
  type Task,
  type TaskInput,
  type TaskSettings,
} from "./tasks";
import { ui } from "./ui";

const t = (key: string, params?: Record<string, unknown>): string =>
  i18n.global.t(key, params ?? {});

export const taskDialog = reactive({
  /** Preset being configured; null = the dialog is closed. */
  presetId: null as string | null,
  /** Queue entry being edited; null when the dialog creates new tasks. */
  editId: null as string | null,
  /** Files / folders waiting to become tasks (one each). */
  inputs: [] as TaskInput[],
  /** Image sequence pattern detected for the staged folder. */
  pattern: "",
});

export const dialogPreset = computed<Preset | null>(() =>
  taskDialog.presetId ? presetById(taskDialog.presetId) : null,
);

/** File-based presets take inputs; recordings and streams are set up from the form alone. */
export const dialogTakesFiles = computed(() => {
  const preset = dialogPreset.value;
  return !!preset && (preset.input === "files" || preset.input === "folder");
});

export const dialogEditing = computed<Task | null>(() =>
  taskDialog.editId ? (tasks.list.find((x) => x.id === taskDialog.editId) ?? null) : null,
);

/** A plain deep copy that also unwraps Vue's reactive proxies. */
const clone = <T>(value: T): T => structuredClone(toRaw(value));

// ---------- picking files ----------

export function mediaFilters(): FileFilter[] {
  return [
    { name: t("dialog.mediaFiles"), extensions: [...ALL_MEDIA_EXTS] },
    { name: t("dialog.allFiles"), extensions: ["*"] },
  ];
}

export function pickInputFiles(): Promise<string[]> {
  return pickFiles(mediaFilters(), true);
}

export async function pickInputFolder(): Promise<string[]> {
  const folder = await pickFolder();
  return folder ? [folder] : [];
}

// ---------- "choose a task type" ----------

/** Ask for the task type of files that were dropped or picked without one. */
export function openTypeChooser(paths: string[]): void {
  ui.typeChooserPaths = [...ui.typeChooserPaths, ...paths.filter(Boolean)];
  ui.typeChooserOpen = true;
}

/** The type was chosen: its settings dialog opens with the files staged. */
export function chooseType(presetId: string): Promise<AddResult> | null {
  const paths = ui.typeChooserPaths;
  ui.typeChooserPaths = [];
  ui.typeChooserOpen = false;
  return openTaskDialog(presetId, paths);
}

// ---------- the settings dialog ----------

/** The dialog's values before it was opened; "cancel" puts them back. */
let draftBackup: { values: Values; outputDir: string; overwrite: boolean } | null = null;

/**
 * Open the settings dialog of a preset. `paths` are staged as inputs, and
 * `editId` reopens a queued task instead of creating new ones.
 */
export function openTaskDialog(
  presetId: string,
  paths: string[] = [],
  editId: string | null = null,
): Promise<AddResult> | null {
  const preset = presetById(presetId);
  const editing = editId ? (tasks.list.find((x) => x.id === editId) ?? null) : null;
  const draft = currentValues(preset.id);
  draftBackup = { values: clone(draft), outputDir: presetState.outputDir, overwrite: presetState.overwrite };
  taskDialog.inputs = [];
  taskDialog.pattern = "";
  if (editing) {
    // The task's own settings are the starting point and, once saved, the new draft.
    Object.assign(draft, normalizeValues(preset, clone(editing.values)));
    presetState.outputDir = editing.outDir;
    presetState.overwrite = editing.overwrite;
    taskDialog.inputs.push(copyInput(editing));
  }
  taskDialog.editId = editing?.id ?? null;
  taskDialog.presetId = preset.id;
  return paths.length ? addDialogPaths(paths) : null;
}

/** Reopen a queued task in the dialog to change its settings. */
export function openTaskEditor(id: string): void {
  const task = tasks.list.find((x) => x.id === id);
  if (task) openTaskDialog(task.presetId, [], task.id);
}

/** Close the dialog and drop whatever was typed in it. */
export function closeTaskDialog(): void {
  if (taskDialog.presetId !== null && draftBackup) {
    const draft = currentValues(taskDialog.presetId);
    for (const key of Object.keys(draft)) {
      if (!(key in draftBackup.values)) delete draft[key];
    }
    Object.assign(draft, clone(draftBackup.values));
    presetState.outputDir = draftBackup.outputDir;
    presetState.overwrite = draftBackup.overwrite;
  }
  forgetDialog();
}

/** Close after a successful confirm: the typed values stay as the preset's draft. */
function forgetDialog(): void {
  draftBackup = null;
  taskDialog.presetId = null;
  taskDialog.editId = null;
  taskDialog.inputs = [];
  taskDialog.pattern = "";
}

/**
 * Stage dropped or picked paths as inputs. Folders become the input of
 * folder presets and are otherwise expanded one level into media files.
 */
export async function addDialogPaths(paths: string[]): Promise<AddResult> {
  const preset = dialogPreset.value;
  if (!preset || !dialogTakesFiles.value) return { added: 0, ignored: paths.length };
  const unique = paths.filter((p) => p && !taskDialog.inputs.some((i) => samePath(i.path, p)));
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
  const staged: TaskInput[] = [];
  let ignored = 0;
  const stage = (entry: PathEntry): void => {
    const known =
      staged.some((i) => samePath(i.path, entry.path)) ||
      taskDialog.inputs.some((i) => samePath(i.path, entry.path));
    if (known || !fitsPreset(entry, preset)) {
      ignored++;
      return;
    }
    const input = toTaskInput(entry);
    input.probing = true;
    staged.push(input);
  };
  for (const entry of entries) {
    if (entry.isDir && preset.input !== "folder") {
      const files = isTauri() ? await api.listDir(entry.path, [...ALL_MEDIA_EXTS]).catch(() => []) : [];
      if (!files.length) ignored++;
      for (const file of files) stage(file);
    } else {
      stage(entry);
    }
  }
  if (!staged.length) return { added: 0, ignored };
  // A folder preset takes one folder at a time: its pattern is read from that folder.
  if (preset.input === "folder") taskDialog.inputs = [];
  taskDialog.inputs.push(...staged);
  // Probe through the reactive proxies the list hands out (not the raw
  // objects above), so the rows update when ffprobe is done.
  for (const input of taskDialog.inputs.slice(-staged.length)) probeInput(input, preset, applyPattern);
  return { added: staged.length, ignored };
}

export function removeDialogInput(input: TaskInput): void {
  taskDialog.inputs = taskDialog.inputs.filter((x) => x !== input);
}

/** The sequence pattern detected for the staged folder becomes the draft value. */
function applyPattern(result: ProbeResult): void {
  if (!result.pattern || !dialogPreset.value) return;
  const values = currentValues(dialogPreset.value.id);
  values.pattern = result.pattern;
  values.startNumber = result.startNumber;
  taskDialog.pattern = result.pattern;
  pushLog(null, "system", t("log.patternDetected", { pattern: result.pattern }));
}

/** The "input" of a form-only preset: the stream URL, or the output file of a recording. */
export function formInput(preset: Preset, values: Values): TaskInput {
  if (preset.input === "url") {
    const url = String(values.url ?? "").trim();
    return { path: url, name: urlToName(url), dir: "", ext: "", isDir: false, size: 0, media: null, probing: false };
  }
  const output = String(values.output ?? "").trim();
  const { dir, name, ext } = splitPath(output);
  return { path: output, name: name || "output", dir, ext, isDir: false, size: 0, media: null, probing: false };
}

export type ConfirmResult =
  | { ok: true; count: number; edited: boolean }
  | { ok: false; reason: string; file?: string };

/** Add the staged inputs to the queue (or save the edited task) with the dialog's settings. */
export function confirmTaskDialog(): ConfirmResult {
  const preset = dialogPreset.value;
  if (!preset) return { ok: false, reason: "" };
  const editing = dialogEditing.value;
  const spec: TaskSettings = {
    presetId: preset.id,
    values: clone(currentValues(preset.id)),
    outDir: presetState.outputDir.trim(),
    overwrite: presetState.overwrite,
  };
  const outDir = spec.outDir || null;

  if (dialogTakesFiles.value) {
    if (!taskDialog.inputs.length) return { ok: false, reason: t("messages.needInputs") };
    // Errors surface here, while they can still be fixed, instead of failing the task later on.
    for (const input of taskDialog.inputs) {
      try {
        checkAccepts(input, preset);
        preset.build({ values: spec.values, task: input, outDir, overwrite: spec.overwrite });
      } catch (e) {
        return { ok: false, reason: errorText(e), file: inputName(input) };
      }
    }
    if (editing) return save(editing, spec);
    let count = 0;
    for (const input of taskDialog.inputs) {
      enqueue(input, spec);
      count++;
    }
    forgetDialog();
    return { ok: true, count, edited: false };
  }

  const input = formInput(preset, spec.values);
  try {
    preset.build({ values: spec.values, task: input, outDir, overwrite: spec.overwrite });
  } catch (e) {
    return { ok: false, reason: errorText(e) };
  }
  if (editing) return save(editing, spec, input);
  enqueue(input, spec);
  forgetDialog();
  return { ok: true, count: 1, edited: false };
}

function save(editing: Task, spec: TaskSettings, input?: TaskInput): ConfirmResult {
  if (!updateTask(editing.id, spec, input)) return { ok: false, reason: t("messages.taskBusy") };
  forgetDialog();
  return { ok: true, count: 1, edited: true };
}

// ---------- dropped files ----------

/** The preset tile under a point of the page (CSS pixels), if there is one. */
export function presetAt(point: { x: number; y: number }): string | null {
  const el = document.elementFromPoint(point.x, point.y);
  return el?.closest<HTMLElement>("[data-drop-preset]")?.dataset.dropPreset ?? null;
}

/**
 * Files dropped on the window. A drop on a preset tile opens that preset's
 * dialog; while the dialog is open the files join its inputs; anywhere else
 * the task type is chosen first.
 */
export function handleDrop(paths: string[], position: { x: number; y: number } | null = null): Promise<AddResult> | null {
  if (!paths.length) return null;
  if (taskDialog.presetId) {
    return dialogTakesFiles.value ? addDialogPaths(paths) : null;
  }
  const tile = position ? presetAt(position) : null;
  if (tile) return openTaskDialog(tile, paths);
  openTypeChooser(paths);
  return null;
}
