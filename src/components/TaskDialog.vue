<script setup lang="ts">
import { computed, ref } from "vue";
import { NButton, NInput, NSwitch } from "naive-ui";
import { useI18n } from "vue-i18n";
import { formatCommandLine, withGlobalArgs } from "@/lib/ffargs";
import { PresetError, type Preset, type Values } from "@/lib/presets";
import { useReport } from "@/lib/useReport";
import { isTauri, pickFolder } from "@/lib/tauri";
import { ffmpeg, ffmpegChecked, ffmpegReady, shortFfmpegVersion } from "@/stores/ffmpeg";
import { currentValues, presetState } from "@/stores/preset";
import { inputMeta, inputName, tasks } from "@/stores/tasks";
import {
  addDialogPaths,
  closeTaskDialog,
  confirmTaskDialog,
  dialogEditing,
  dialogPreset,
  dialogTakesFiles,
  formInput,
  pickInputFiles,
  pickInputFolder,
  removeDialogInput,
  taskDialog,
} from "@/stores/newTask";
import { ui } from "@/stores/ui";
import DialogCard from "./DialogCard.vue";
import FieldRenderer from "./FieldRenderer.vue";
import Icon from "./Icon.vue";

// Settings of one task type: its input files, the parameter form, the
// output settings and the command they produce. "Add to queue" creates one
// task per input from the values shown here; in edit mode it saves the task.
const { t } = useI18n();
const { added, error, ignored, ok } = useReport();

const preset = dialogPreset;
const takesFiles = dialogTakesFiles;
const editing = dialogEditing;

const open = computed({
  get: () => taskDialog.presetId !== null,
  set: (value: boolean) => {
    if (!value) closeTaskDialog();
  },
});

const values = computed<Values>(() => (preset.value ? currentValues(preset.value.id) : {}));

/** A field is rendered when it is not folded away and its condition holds. */
function shown(field: Preset["fields"][number]): boolean {
  return (
    (!field.advanced || presetState.showAdvanced) &&
    (!field.showIf || field.showIf(values.value))
  );
}

const fields = computed(() => preset.value?.fields.filter(shown) ?? []);
const hasAdvanced = computed(() =>
  preset.value?.fields.some((field) => field.advanced && (!field.showIf || field.showIf(values.value))),
);

// The input the command preview is built for: the one clicked in the list, else the first.
const previewPath = ref("");
const previewInput = computed(() => {
  if (!preset.value) return null;
  if (takesFiles.value) {
    return (
      taskDialog.inputs.find((input) => input.path === previewPath.value) ?? taskDialog.inputs[0] ?? null
    );
  }
  // Form presets have no input: preview against the form itself.
  return formInput(preset.value, values.value);
});

const preview = computed<{ text: string; error: boolean }>(() => {
  const target = preset.value;
  const input = previewInput.value;
  if (!target || !input) return { text: "", error: false };
  try {
    const plan = target.build({
      values: values.value,
      task: input,
      outDir: presetState.outputDir.trim() || null,
      overwrite: presetState.overwrite,
    });
    return { text: formatCommandLine("ffmpeg", withGlobalArgs(plan.args)), error: false };
  } catch (e) {
    return { text: e instanceof PresetError ? t(e.key, e.params ?? {}) : String(e), error: true };
  }
});

// Confirm waits for every staged file's ffprobe: the task's value snapshot
// (and previews like the image watermark scale) builds on the media facts.
const canConfirm = computed(
  () => !takesFiles.value || (taskDialog.inputs.length > 0 && taskDialog.inputs.every((i) => !i.probing)),
);

const confirmLabel = computed(() => {
  if (editing.value) return t("taskDialog.save");
  return takesFiles.value && taskDialog.inputs.length > 1
    ? t("taskDialog.addCount", { count: taskDialog.inputs.length })
    : t("taskDialog.add");
});

async function onAddFiles(): Promise<void> {
  ignored(await addDialogPaths(await pickInputFiles()));
}

async function onAddFolder(): Promise<void> {
  ignored(await addDialogPaths(await pickInputFolder()));
}

/** The empty drop zone opens the picker that fits the preset. */
function onAddPrimary(): void {
  if (preset.value?.input === "folder") void onAddFolder();
  else void onAddFiles();
}

function onConfirm(): void {
  const result = confirmTaskDialog();
  if (!result.ok) {
    if (result.reason) {
      error(result.file ? t("messages.addFailed", { file: result.file, reason: result.reason }) : result.reason);
    }
    return;
  }
  if (result.edited) ok("messages.taskUpdated");
  else added(result.count);
}

async function browseOutputDir(): Promise<void> {
  const folder = await pickFolder();
  if (folder) presetState.outputDir = folder;
}

async function copyCommand(): Promise<void> {
  if (!preview.value.text) return;
  try {
    await navigator.clipboard.writeText(preview.value.text);
    ok("messages.copied");
  } catch {
    error(t("messages.copyFailed"));
  }
}

const versionShort = computed(() => shortFfmpegVersion(ffmpeg.status?.version ?? ""));
</script>

<template>
  <DialogCard
    v-model:open="open"
    :title="preset ? t(preset.nameKey) : ''"
    :aria-label="preset ? t(preset.nameKey) : ''"
    :close-label="t('taskDialog.cancel')"
    :width="780"
    :min-width="600"
    :initial-height="540"
  >
    <template v-if="preset">
      <p class="dialog-desc">{{ t(preset.descKey) }}</p>

      <!-- Input files: one task per file -->
      <section v-if="takesFiles" class="dialog-section">
        <div class="section-head">
          <span class="section-title">{{ t(preset.input === "folder" ? "taskDialog.inputFolder" : "taskDialog.inputs") }}</span>
          <span v-if="taskDialog.inputs.length > 1" class="section-note">{{ t("taskDialog.onePerFile") }}</span>
          <div v-if="!editing" class="section-actions">
            <NButton size="small" quaternary @click="onAddPrimary">
              <template #icon>
                <Icon :name="preset.input === 'folder' ? 'folder' : 'plus'" :size="15" />
              </template>
              {{ t(preset.input === "folder" ? "taskDialog.addFolder" : "taskDialog.addFiles") }}
            </NButton>
            <NButton v-if="preset.input !== 'folder'" size="small" quaternary @click="onAddFolder">
              <template #icon><Icon name="folder" :size="15" /></template>
              {{ t("taskDialog.addFolder") }}
            </NButton>
          </div>
        </div>

        <div class="input-list" :class="{ empty: !taskDialog.inputs.length, over: tasks.dragging }">
          <button v-if="!taskDialog.inputs.length" type="button" class="input-drop" @click="onAddPrimary">
            <Icon name="download" :size="22" />
            <span class="drop-title">{{ t(preset.input === "folder" ? "taskDialog.dropFolderHint" : "taskDialog.dropTitle") }}</span>
            <span v-if="preset.input !== 'folder'" class="drop-hint">{{ t("taskDialog.dropHint") }}</span>
          </button>
          <template v-else>
            <div
              v-for="input in taskDialog.inputs"
              :key="input.path"
              class="input-row"
              :class="{ selected: input.path === previewInput?.path }"
              :title="input.path"
              @click="previewPath = input.path"
            >
              <Icon :name="input.isDir ? 'folder' : 'file'" :size="16" />
              <span class="input-name">{{ inputName(input) }}</span>
              <span class="input-meta">{{ input.probing ? t("tasks.probing") : inputMeta(input) }}</span>
              <button
                v-if="!editing"
                type="button"
                class="row-btn"
                :title="t('tasks.remove')"
                @click.stop="removeDialogInput(input)"
              >
                <Icon name="dismiss" :size="14" />
              </button>
            </div>
          </template>
        </div>
        <div v-if="taskDialog.pattern" class="section-note detected">
          <Icon name="check" :size="14" />
          {{ t("log.patternDetected", { pattern: taskDialog.pattern }) }}
        </div>
      </section>

      <!-- Parameters -->
      <section class="dialog-section">
        <div class="section-head">
          <span class="section-title">{{ t("taskDialog.params") }}</span>
        </div>
        <div :key="preset.id" class="form-grid">
          <FieldRenderer v-for="field in fields" :key="field.key" :field="field" :values="values" />
        </div>
        <button
          v-if="hasAdvanced"
          type="button"
          class="advanced-toggle"
          :class="{ open: presetState.showAdvanced }"
          @click="presetState.showAdvanced = !presetState.showAdvanced"
        >
          <Icon name="chevronRight" :size="13" />
          {{ t("params.advanced") }}
        </button>
      </section>

      <!-- Output -->
      <section v-if="preset.input !== 'none'" class="dialog-section">
        <div class="section-head">
          <span class="section-title">{{ t("params.outputTitle") }}</span>
        </div>
        <div class="form-grid">
          <div class="field wide">
            <label class="field-label">{{ t("params.outputDir") }}</label>
            <div class="field-control">
              <div class="dir-control">
                <NInput
                  :value="presetState.outputDir"
                  :placeholder="t('params.outputDirPlaceholder')"
                  clearable
                  @update:value="presetState.outputDir = $event ?? ''"
                />
                <button type="button" class="side-btn" :title="t('params.browse')" @click="browseOutputDir">
                  <Icon name="folder" :size="16" />
                </button>
              </div>
              <div class="field-hint">{{ t("params.outputDirHint") }}</div>
            </div>
          </div>
          <div class="field">
            <label class="field-label">{{ t("params.overwrite") }}</label>
            <div class="field-control inline">
              <NSwitch :value="presetState.overwrite" @update:value="presetState.overwrite = $event" />
              <span class="field-hint">{{ t("params.overwriteHint") }}</span>
            </div>
          </div>
        </div>
      </section>
    </template>

    <template #footer>
      <div class="footer-stack">
        <span class="command-caption">{{ t("taskDialog.commandTitle") }}</span>
        <!-- The caption stays outside the box: selecting the command never selects it -->
        <div class="command-box" :class="{ error: preview.error }" :title="preview.text">
          <button
            type="button"
            class="copy-btn"
            :disabled="!preview.text || preview.error"
            :title="t('params.copyCommand')"
            @click="copyCommand"
          >
            <Icon name="copy" :size="15" />
          </button>
          <template v-if="preview.text">{{ preview.text }}</template>
          <span v-else class="command-empty">
            {{ takesFiles ? t("taskDialog.noPreview") : t("taskDialog.noPreviewForm") }}
          </span>
        </div>

        <div class="footer-row">
          <span
            v-if="isTauri() && ffmpegChecked && !ffmpegReady"
            class="ffmpeg-note danger"
            @click="ui.settingsOpen = true"
          >
            <Icon name="warning" :size="15" />
            {{ t("status.ffmpegMissing") }} — {{ t("params.openSettings") }}
          </span>
          <span v-else-if="isTauri()" class="ffmpeg-note" :title="ffmpeg.status?.banner ?? ''">
            {{ ffmpegReady ? `FFmpeg ${versionShort}` : t("status.ffmpegChecking") }}
          </span>
          <NButton @click="closeTaskDialog()">{{ t("taskDialog.cancel") }}</NButton>
          <NButton type="primary" :disabled="!canConfirm" @click="onConfirm">
            <template #icon><Icon :name="editing ? 'check' : 'plus'" :size="14" /></template>
            {{ confirmLabel }}
          </NButton>
        </div>
      </div>
    </template>
  </DialogCard>
</template>

<style scoped>
.dialog-desc {
  margin: 0 0 14px;
  font-size: 12.5px;
  line-height: 1.5;
  color: var(--text-secondary);
}

.dialog-section + .dialog-section {
  margin-top: 16px;
}

.section-head {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-bottom: 8px;
}

.section-title {
  font-size: 11.5px;
  font-weight: 600;
  color: var(--text-tertiary);
  text-transform: uppercase;
  letter-spacing: 0.04em;
}

.section-note {
  font-size: 12px;
  color: var(--text-tertiary);
}

.section-actions {
  display: flex;
  gap: 2px;
  margin-left: auto;
}

/* Input list: a drop zone while empty, compact rows otherwise */
.input-list {
  max-height: 176px;
  overflow-y: auto;
  border: 1px solid var(--stroke);
  border-radius: var(--radius-md);
}
.input-list.empty {
  max-height: none;
  overflow: hidden;
  border: 1px dashed var(--stroke-control);
}
.input-list.over {
  border-color: var(--accent);
}

.input-drop {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 3px;
  width: 100%;
  min-height: 92px;
  padding: 12px;
  border: none;
  background: transparent;
  color: var(--text-secondary);
  font-family: inherit;
  cursor: pointer;
  transition: background 0.15s ease, color 0.15s ease;
}
.input-drop:hover {
  background: var(--bg-hover);
  color: var(--accent);
}

.drop-title {
  font-size: 13px;
  font-weight: 600;
  color: var(--text-primary);
}
.drop-hint {
  font-size: 12px;
}

.input-row {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 6px 6px 10px;
  color: var(--text-secondary);
  cursor: default;
}
.input-row + .input-row {
  border-top: 1px solid var(--stroke);
}
.input-row:hover {
  background: var(--bg-hover);
}
.input-row.selected {
  background: var(--accent-subtle-bg);
}

.input-name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 13px;
  color: var(--text-primary);
}

.input-meta {
  flex-shrink: 0;
  margin-left: auto;
  font-size: 11.5px;
  font-variant-numeric: tabular-nums;
  color: var(--text-tertiary);
}

.row-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  width: 24px;
  height: 24px;
  border: none;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-secondary);
  cursor: pointer;
}
.row-btn:hover {
  background: var(--bg-active);
  color: var(--text-primary);
}

.detected {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  margin-top: 6px;
  color: var(--success);
}

/* Parameter form (same grid as the fields expect) */
.form-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(296px, 1fr));
  gap: 12px 20px;
}

.advanced-toggle {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  margin-top: 12px;
  padding: 4px 8px 4px 4px;
  border: none;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--accent);
  font-family: inherit;
  font-size: 12.5px;
  cursor: pointer;
}
.advanced-toggle:hover {
  background: var(--accent-subtle-bg);
}
.advanced-toggle.open :deep(svg) {
  transform: rotate(90deg);
}

.field {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  min-width: 0;
}
.field.wide {
  grid-column: 1 / -1;
}
.field-label {
  flex: 0 0 128px;
  padding-top: 6px;
  font-size: 13px;
  color: var(--text-secondary);
  text-align: right;
}
.field-control {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.field-control.inline {
  flex-direction: row;
  align-items: center;
  gap: 10px;
  padding-top: 4px;
}
.field-hint {
  font-size: 11.5px;
  line-height: 1.45;
  color: var(--text-tertiary);
}

.dir-control {
  display: flex;
  gap: 6px;
  align-items: center;
}
.dir-control :deep(.n-input) {
  flex: 1;
}
.side-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  flex-shrink: 0;
  border: 1px solid var(--stroke-control);
  border-radius: var(--radius-sm);
  background: var(--bg-layer);
  color: var(--text-secondary);
  cursor: pointer;
}
.side-btn:hover {
  background: var(--bg-hover);
  color: var(--text-primary);
}

/* Footer: the command over the buttons */
.footer-stack {
  display: flex;
  flex-direction: column;
  gap: 6px;
  width: 100%;
}

.command-caption {
  font-size: 11.5px;
  font-weight: 600;
  color: var(--text-tertiary);
  text-transform: uppercase;
  letter-spacing: 0.04em;
}

.command-box {
  position: relative;
  max-height: 76px;
  overflow: auto;
  padding: 8px 36px 8px 10px;
  border: 1px solid var(--stroke);
  border-radius: var(--radius-sm);
  background: var(--bg-subtle);
  font-family: Consolas, "Cascadia Mono", "Courier New", monospace;
  font-size: 12px;
  line-height: 1.5;
  white-space: pre-wrap;
  word-break: break-all;
  user-select: text;
  color: var(--text-primary);
}
.command-box.error {
  color: var(--danger);
}
.command-empty {
  font-family: var(--font);
  color: var(--text-tertiary);
}
.copy-btn {
  position: absolute;
  top: 4px;
  right: 4px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  border: none;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-secondary);
  cursor: pointer;
}
.copy-btn:hover:not(:disabled) {
  background: var(--bg-hover);
  color: var(--text-primary);
}
.copy-btn:disabled {
  cursor: default;
  opacity: 0.5;
}

.footer-row {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 10px;
  margin-top: 6px;
}

.ffmpeg-note {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  margin-right: auto;
  font-size: 12px;
  color: var(--text-tertiary);
  font-variant-numeric: tabular-nums;
}
.ffmpeg-note.danger {
  color: var(--danger);
  cursor: pointer;
}
</style>
