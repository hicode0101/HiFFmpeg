<script setup lang="ts">
/**
 * A standalone recorder tab (screen / network stream): the preset's form,
 * a live command preview and one start / stop button. Nothing is queued —
 * `stores/recording.ts` spawns ffmpeg right away, one session per recorder.
 */
import { computed, onUnmounted, ref, watch } from "vue";
import { NButton, NInput, NSwitch } from "naive-ui";
import { useI18n } from "vue-i18n";
import { formatCommandLine, withGlobalArgs } from "@/lib/ffargs";
import { hotkeyLabel } from "@/lib/hotkeys";
import { splitPath } from "@/lib/paths";
import { formatDuration } from "@/lib/time";
import { PresetError, presetById, type PresetField } from "@/lib/presets";
import { api, pickFolder } from "@/lib/tauri";
import { useReport } from "@/lib/useReport";
import { currentValues, presetState } from "@/stores/preset";
import { recInput, recording, startRecording, stopRecording, type RecKind } from "@/stores/recording";
import { settings } from "@/stores/settings";
import CaptureSourcePanel from "./CaptureSourcePanel.vue";
import FieldRenderer from "./FieldRenderer.vue";
import Icon from "./Icon.vue";

const props = defineProps<{ presetId: RecKind }>();

const { t } = useI18n();
const { error: failText } = useReport();

const preset = computed(() => presetById(props.presetId));
const values = computed(() => currentValues(props.presetId));
const session = computed(() => (props.presetId === "screen_record" ? recording.screen : recording.stream));
const running = computed(() => !!session.value);
const stopping = computed(() => session.value?.status === "stopping");
const result = computed(() => recording.lastResult[props.presetId] ?? null);

// ---- button tooltips list the tab's bound shortcut ----

// Only the screen recorder owns the recording shortcuts; the stream tab has none.
const hasHotkeys = computed(() => props.presetId === "screen_record");

/** Tooltip of the start button: the bound shortcut, or nothing while unset. */
const startTitle = computed(() => {
  const hotkey = hasHotkeys.value ? hotkeyLabel(settings.hotkeyRecStart) : "";
  return hotkey ? t("rec.hotkeyTip", { hotkey }) : "";
});

/** Tooltip of the stop button: the graceful-stop hint plus its shortcut;
 * while stopping the button force-kills, which no shortcut does. */
const stopTitle = computed(() => {
  if (stopping.value) return t("params.forceStopHint");
  const hotkey = hasHotkeys.value ? hotkeyLabel(settings.hotkeyRecStop) : "";
  return hotkey ? `${t("rec.stopHint")}\n${t("rec.hotkeyTip", { hotkey })}` : t("rec.stopHint");
});

/** Not hidden behind the advanced fold and matching its showIf condition. */
function shown(field: PresetField): boolean {
  if (field.advanced && !presetState.showAdvanced) return false;
  return !field.showIf || field.showIf(values.value);
}
const fields = computed(() => preset.value.fields.filter(shown));
const hasAdvanced = computed(() => preset.value.fields.some((f) => f.advanced));

/** Live command preview; build errors surface as red text, like the task dialog. */
const preview = computed<{ text: string; error: boolean }>(() => {
  try {
    const plan = preset.value.build({
      values: values.value,
      task: recInput(preset.value, values.value),
      outDir: presetState.outputDir.trim() || null,
      overwrite: presetState.overwrite,
    });
    return { text: formatCommandLine("ffmpeg", withGlobalArgs(plan.args)), error: false };
  } catch (e) {
    return { text: e instanceof PresetError ? t(e.key, e.params ?? {}) : String(e), error: true };
  }
});

async function copyCommand(): Promise<void> {
  if (!preview.value.text || preview.value.error) return;
  try {
    await navigator.clipboard.writeText(preview.value.text);
  } catch {
    // Clipboard may be denied; the text stays selectable in the box.
  }
}

async function browseOutputDir(): Promise<void> {
  const folder = await pickFolder();
  if (folder) presetState.outputDir = folder;
}

/** Start while idle; while running the same button stops, then force-kills. */
async function onMain(): Promise<void> {
  if (!session.value) {
    const text = await startRecording(props.presetId);
    if (text) failText(text);
    return;
  }
  void stopRecording(props.presetId, stopping.value);
}

// ---- elapsed time while recording ----

const now = ref(Date.now());
let timer: number | null = null;
watch(
  running,
  (on) => {
    if (on && timer === null) timer = window.setInterval(() => (now.value = Date.now()), 1000);
    if (!on && timer !== null) {
      window.clearInterval(timer);
      timer = null;
    }
  },
  { immediate: true },
);
onUnmounted(() => {
  if (timer !== null) window.clearInterval(timer);
});

const elapsed = computed(() => {
  const s = session.value;
  if (!s) return "";
  return formatDuration(Math.max(0, Math.floor((now.value - s.startedAt) / 1000)));
});

// ---- last result: open the produced file(s) ----

function openResult(): void {
  const r = result.value;
  if (!r?.output) return;
  const target = r.outputIsMulti || /%0?\d*d/.test(r.output) ? splitPath(r.output).dir : r.output;
  void api.openPath(target, false);
}
function revealResult(): void {
  const r = result.value;
  if (!r?.output) return;
  void api.openPath(r.output, !r.outputIsMulti);
}
</script>

<template>
  <div class="recorder-tab">
    <div class="rec-head">
      <span class="rec-icon"><Icon :name="preset.icon" :size="22" /></span>
      <div class="rec-titles">
        <div class="rec-name">{{ t(preset.nameKey) }}</div>
        <div class="rec-desc">{{ t(preset.descKey) }}</div>
      </div>
      <div v-if="session" class="rec-live" :class="{ stopping }">
        <span class="rec-dot"></span>
        <span class="rec-live-label">{{ t("rec.live") }}</span>
        <span class="rec-live-time">{{ elapsed }}</span>
      </div>
    </div>

    <div class="rec-body" :class="{ locked: running }">
      <section class="rec-section">
        <!-- Screen recording: source picker + system sound / microphone (values live in the same draft) -->
        <CaptureSourcePanel v-if="preset.id === 'screen_record'" :values="values" />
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

      <!-- Output folder only matters when the preset has no target of its own -->
      <section v-if="preset.input !== 'none'" class="rec-section">
        <div class="section-title">{{ t("params.outputTitle") }}</div>
        <div class="form-grid">
          <div class="field wide">
            <label class="field-label">{{ t("params.outputDir") }}</label>
            <div class="field-control">
              <div class="dir-control">
                <NInput
                  v-model:value="presetState.outputDir"
                  :placeholder="t('params.outputDirPlaceholder')"
                  clearable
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
              <NSwitch v-model:value="presetState.overwrite" />
              <span class="field-hint">{{ t("params.overwriteHint") }}</span>
            </div>
          </div>
        </div>
      </section>
    </div>

    <div class="rec-actions">
      <NButton v-if="!running" type="primary" :title="startTitle" @click="onMain">
        <template #icon><Icon name="play" :size="15" /></template>
        {{ t("rec.startBtn") }}
      </NButton>
      <NButton
        v-else
        type="error"
        :title="stopTitle"
        @click="onMain"
      >
        <template #icon><Icon name="stop" :size="15" /></template>
        {{ stopping ? t("params.forceStop") : t("rec.stopBtn") }}
      </NButton>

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
        <span v-else class="command-empty">{{ t("taskDialog.noPreviewForm") }}</span>
      </div>
    </div>

    <div v-if="result && !running" class="rec-result" :class="result.tone">
      <Icon :name="result.tone === 'error' ? 'dismiss' : 'check'" :size="15" />
      <span class="result-text" :title="result.output">{{ result.text }}</span>
      <template v-if="result.output">
        <button type="button" class="link-btn" :title="t('tasks.openOutput')" @click="openResult">
          {{ t("tasks.openOutput") }}
        </button>
        <button type="button" class="link-btn" :title="t('tasks.revealOutput')" @click="revealResult">
          {{ t("tasks.revealOutput") }}
        </button>
      </template>
    </div>
  </div>
</template>

<style scoped>
.recorder-tab {
  display: flex;
  flex-direction: column;
  gap: 14px;
  height: 100%;
  padding: 14px 4px 6px;
  overflow: auto;
}

.rec-head {
  display: flex;
  align-items: center;
  gap: 12px;
}
.rec-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 44px;
  height: 44px;
  flex-shrink: 0;
  border-radius: var(--radius-sm);
  background: var(--accent-subtle-bg);
  color: var(--accent);
}
.rec-titles {
  min-width: 0;
}
.rec-name {
  font-size: 16px;
  font-weight: 600;
}
.rec-desc {
  margin-top: 2px;
  font-size: 12.5px;
  line-height: 1.5;
  color: var(--text-secondary);
}
.rec-live {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  margin-left: auto;
  padding: 4px 12px;
  border: 1px solid var(--stroke);
  border-radius: 14px;
  background: var(--bg-subtle);
  font-size: 12.5px;
  color: var(--text-secondary);
  white-space: nowrap;
}
.rec-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--accent);
  animation: rec-pulse 1.2s ease-in-out infinite;
}
.rec-live.stopping .rec-dot {
  background: var(--warning);
  animation: none;
}
.rec-live-label {
  color: var(--text-secondary);
}
.rec-live-time {
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  color: var(--text-primary);
}
@keyframes rec-pulse {
  50% {
    opacity: 0.35;
  }
}

.rec-body {
  display: flex;
  flex-direction: column;
  gap: 16px;
}
.rec-body.locked {
  pointer-events: none;
  opacity: 0.55;
}
.rec-section {
  padding-bottom: 4px;
}
.section-title {
  margin-bottom: 10px;
  font-size: 12.5px;
  font-weight: 600;
  color: var(--text-tertiary);
  text-transform: uppercase;
  letter-spacing: 0.04em;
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

/* Field layout mirrors the task dialog's grid */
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

/* The command preview sits next to the start button */
.rec-actions {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  margin-top: 2px;
}
.rec-actions > .n-button {
  flex-shrink: 0;
}
.command-box {
  position: relative;
  flex: 1;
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

.rec-result {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 12px;
  border: 1px solid var(--stroke);
  border-radius: var(--radius-sm);
  background: var(--bg-subtle);
  font-size: 12.5px;
}
.rec-result.success {
  color: var(--success);
}
.rec-result.warning {
  color: var(--warning);
}
.rec-result.error {
  color: var(--danger);
}
.result-text {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--text-secondary);
  user-select: text;
}
.link-btn {
  flex-shrink: 0;
  border: none;
  background: transparent;
  color: var(--accent);
  font-family: inherit;
  font-size: 12.5px;
  cursor: pointer;
}
.link-btn:hover {
  text-decoration: underline;
}
</style>
