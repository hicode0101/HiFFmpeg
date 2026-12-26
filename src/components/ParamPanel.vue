<script setup lang="ts">
import { computed, ref } from "vue";
import { NButton, NInput, NSwitch } from "naive-ui";
import { useI18n } from "vue-i18n";
import { formatCommandLine, withGlobalArgs } from "@/lib/ffargs";
import { mediaKind } from "@/lib/media";
import { PresetError, type Preset, type Values } from "@/lib/presets";
import { splitPath, urlToName } from "@/lib/paths";
import { useReport } from "@/lib/useReport";
import { isTauri, pickFolder } from "@/lib/tauri";
import { ffmpeg, ffmpegChecked, ffmpegReady, shortFfmpegVersion } from "@/stores/ffmpeg";
import { ui } from "@/stores/ui";
import { currentValues, presetState } from "@/stores/preset";
import { currentPreset, pendingCount, startAll, stopAll, tasks, type Task } from "@/stores/tasks";
import FieldRenderer from "./FieldRenderer.vue";
import Icon from "./Icon.vue";

const { t } = useI18n();
const { batch, ok, fail } = useReport();
const starting = ref(false);
// The command preview is one line until clicked.
const commandExpanded = ref(false);

const preset = currentPreset;
const values = computed<Values>(() => currentValues(preset.value.id));

/** A field is rendered when it is not folded away and its condition holds. */
function shown(field: Preset["fields"][number]): boolean {
  return (
    (!field.advanced || presetState.showAdvanced) &&
    (!field.showIf || field.showIf(values.value))
  );
}

const fields = computed(() => preset.value.fields.filter(shown));
const hasAdvanced = computed(() =>
  preset.value.fields.some((field) => field.advanced && (!field.showIf || field.showIf(values.value))),
);
const isFilePreset = computed(() => preset.value.input === "files" || preset.value.input === "folder");

function fits(task: Task, target: Preset): boolean {
  if (target.accepts === "folder") return task.isDir;
  if (task.isDir) return false;
  const kind = mediaKind(task.ext);
  return target.accepts === "media" ? !!kind : kind === target.accepts;
}

/** The task the command preview is built for. */
const previewTask = computed<Parameters<Preset["build"]>[0]["task"] | null>(() => {
  const target = preset.value;
  if (isFilePreset.value) {
    return (
      tasks.list.find((x) => x.id === tasks.selectedId && fits(x, target)) ??
      tasks.list.find((x) => fits(x, target)) ??
      null
    );
  }
  // Form presets have no task until "start": preview against the form itself.
  if (target.input === "url") {
    const url = String(values.value.url ?? "").trim();
    return { path: url, name: urlToName(url), dir: "", ext: "", isDir: false, media: null };
  }
  const output = String(values.value.output ?? "").trim();
  const { dir, name, ext } = splitPath(output);
  return { path: output, name: name || "output", dir, ext, isDir: false, media: null };
});

const preview = computed<{ text: string; error: boolean }>(() => {
  const task = previewTask.value;
  if (!task) return { text: "", error: false };
  try {
    const plan = preset.value.build({
      values: values.value,
      task,
      outDir: presetState.outputDir.trim() || null,
      overwrite: presetState.overwrite,
    });
    return { text: formatCommandLine("ffmpeg", withGlobalArgs(plan.args)), error: false };
  } catch (e) {
    return { text: e instanceof PresetError ? t(e.key, e.params ?? {}) : String(e), error: true };
  }
});

const startLabel = computed(() => {
  if (!isFilePreset.value) return t(preset.value.startKey ?? "params.start");
  return pendingCount.value > 0 ? t("params.startCount", { count: pendingCount.value }) : t("params.start");
});

const startDisabled = computed(
  () => tasks.running || starting.value || (isFilePreset.value && pendingCount.value === 0),
);

async function onStart(): Promise<void> {
  starting.value = true;
  try {
    const summary = await startAll();
    if (isTauri()) batch(summary);
  } finally {
    starting.value = false;
  }
}

async function onStop(force: boolean): Promise<void> {
  await stopAll(force);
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
    fail("messages.copyFailed");
  }
}

const versionShort = computed(() => shortFfmpegVersion(ffmpeg.status?.version ?? ""));
</script>

<template>
  <section class="param-panel">
    <header class="param-header">
      <div class="param-title">
        <span class="title-icon"><Icon :name="preset.icon" :size="18" /></span>
        <span>{{ t(preset.nameKey) }}</span>
      </div>
      <p class="param-desc" :title="t(preset.descKey)">{{ t(preset.descKey) }}</p>
    </header>

    <div class="param-body">
      <div class="form-grid">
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

      <div v-if="preset.input !== 'none'" class="output-section">
        <div class="section-title">{{ t("params.outputTitle") }}</div>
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
    </div>

    <footer class="param-footer">
      <div
        class="command-box"
        :class="{ error: preview.error, expanded: commandExpanded }"
        :title="preview.text"
        @click="commandExpanded = !commandExpanded"
      >
        <button type="button" class="copy-btn" :disabled="!preview.text || preview.error" :title="t('params.copyCommand')" @click="copyCommand">
          <Icon name="copy" :size="15" />
        </button>
        <template v-if="preview.text">{{ preview.text }}</template>
        <span v-else class="command-empty">{{ isFilePreset ? t("params.noPreview") : t("params.previewHint") }}</span>
      </div>

      <div class="actions">
        <span v-if="isTauri() && ffmpegChecked && !ffmpegReady" class="ffmpeg-note danger" @click="ui.settingsOpen = true">
          <Icon name="warning" :size="15" />
          {{ t("status.ffmpegMissing") }} — {{ t("params.openSettings") }}
        </span>
        <span v-else-if="isTauri()" class="ffmpeg-note" :title="ffmpeg.status?.banner ?? ''">
          {{ ffmpegReady ? `FFmpeg ${versionShort}` : t("status.ffmpegChecking") }}
        </span>
        <NButton
          v-if="tasks.running"
          :type="tasks.stopping ? 'error' : 'default'"
          :secondary="tasks.stopping"
          :title="t(tasks.stopping ? 'params.forceStopHint' : 'params.stopHint')"
          @click="onStop(tasks.stopping)"
        >
          <template #icon><Icon name="stop" :size="14" /></template>
          {{ tasks.stopping ? t("params.forceStop") : t("params.stop") }}
        </NButton>
        <NButton type="primary" :disabled="startDisabled" :loading="starting && !tasks.running" @click="onStart">
          <template #icon><Icon name="play" :size="14" /></template>
          {{ startLabel }}
        </NButton>
      </div>
    </footer>
  </section>
</template>

<style scoped>
.param-panel {
  flex: 1 1 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  background: var(--bg-card);
}

.param-header {
  flex-shrink: 0;
  padding: 10px 18px 2px;
}

.param-title {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 16px;
  font-weight: 650;
}
.title-icon {
  display: inline-flex;
  color: var(--accent);
}

.param-desc {
  margin: 3px 0 0;
  font-size: 12.5px;
  line-height: 1.4;
  color: var(--text-secondary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.param-body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 10px 18px 10px;
}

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

.output-section {
  margin-top: 14px;
  padding-top: 12px;
  border-top: 1px solid var(--stroke);
}
.section-title {
  margin-bottom: 10px;
  font-size: 11.5px;
  font-weight: 600;
  color: var(--text-tertiary);
  text-transform: uppercase;
  letter-spacing: 0.04em;
}

.field {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  min-width: 0;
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

.param-footer {
  flex-shrink: 0;
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 10px 18px 12px;
  border-top: 1px solid var(--stroke);
}

.command-box {
  position: relative;
  min-height: 38px;
  max-height: 40px;
  overflow: hidden;
  padding: 9px 36px 9px 10px;
  cursor: pointer;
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
.command-box.expanded {
  max-height: 150px;
  overflow: auto;
}
.command-box.error {
  color: var(--danger);
}
.command-empty {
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

.actions {
  display: flex;
  align-items: center;
  gap: 10px;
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
