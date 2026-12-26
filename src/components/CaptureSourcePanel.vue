<script setup lang="ts">
/**
 * Screen-record capture panel (above the preset form): the video source
 * (display picker), plus system-sound / cursor / microphone toggles with
 * device, volume and a live input-level bar. All values live in the preset's
 * draft `values` (stores/preset.ts) so the command preview and the built
 * command stay identical.
 */
import { computed, onUnmounted, ref, watch } from "vue";
import { NSelect, NSlider, NSwitch } from "naive-ui";
import { useI18n } from "vue-i18n";
import { api, isTauri, type DisplayInfo } from "@/lib/tauri";
import type { SourceRect, Values } from "@/lib/presets";
import Icon from "./Icon.vue";

const props = defineProps<{ values: Values }>();

const { t } = useI18n();

// Draft keys this panel owns; normalizeValues only covers declared fields,
// so first render may not have seen them yet.
if (props.values.source === undefined) props.values.source = "";
if (props.values.sourceRect === undefined) props.values.sourceRect = null;
if (props.values.systemAudio === undefined) props.values.systemAudio = true;
if (props.values.micEnabled === undefined) props.values.micEnabled = false;
if (props.values.micDevice === undefined) props.values.micDevice = "";
if (props.values.micVolume === undefined) props.values.micVolume = 100;
if (props.values.drawMouse === undefined) props.values.drawMouse = true;

// ---- video source (displays) ----

const displays = ref<DisplayInfo[]>([]);
const displaysFailed = ref(false);

async function loadDisplays(): Promise<void> {
  if (!isTauri()) return;
  displaysFailed.value = false;
  try {
    displays.value = await api.listDisplays();
  } catch {
    displays.value = [];
    displaysFailed.value = true;
  }
}
void loadDisplays();

const source = computed(() => (typeof props.values.source === "string" ? props.values.source : ""));
const sourceOptions = computed(() => [
  { value: "", label: t("rec.sourceAll") },
  ...displays.value.map((d) => ({
    value: String(d.index),
    label: `${d.name} (${d.width}×${d.height}${d.primary ? " · " + t("rec.primary") : ""})`,
  })),
]);

/** Pick a display (rect recorded as typed, so the preview shows the crop). */
function onSource(value: string): void {
  props.values.source = value;
  const d = displays.value.find((x) => String(x.index) === value);
  const rect: SourceRect | null = d ? { x: d.x, y: d.y, width: d.width, height: d.height } : null;
  props.values.sourceRect = rect;
}

// ---- toggles ----

const systemAudio = computed({
  get: () => props.values.systemAudio === true,
  set: (v: boolean) => (props.values.systemAudio = v),
});
const cursor = computed({
  get: () => props.values.drawMouse === true,
  set: (v: boolean) => (props.values.drawMouse = v),
});
const micOn = computed({
  get: () => props.values.micEnabled === true,
  set: (v: boolean) => (props.values.micEnabled = v),
});

// ---- microphone ----

const mics = ref<string[]>([]);
const micsFailed = ref(false);

async function loadMics(): Promise<void> {
  if (!isTauri()) return;
  micsFailed.value = false;
  try {
    mics.value = await api.listMics();
  } catch {
    mics.value = [];
    micsFailed.value = true;
  }
}
void loadMics();

const micDevice = computed({
  get: () => (typeof props.values.micDevice === "string" ? props.values.micDevice : ""),
  set: (v: string) => (props.values.micDevice = v),
});
const micOptions = computed(() => [
  { value: "", label: t("rec.micDefault") },
  ...mics.value.map((name) => ({ value: name, label: name })),
]);

const micVolume = computed({
  get: () => (typeof props.values.micVolume === "number" ? props.values.micVolume : 100),
  set: (v: number) => (props.values.micVolume = Math.round(v)),
});
function formatVolume(value: number): string {
  return `${Math.round(value)}%`;
}

// Live meter: one backend capture stream (independent of recordings), polled.
const levelDb = ref(-90);
let levelTimer: number | null = null;
function setPolling(on: boolean): void {
  if (on && levelTimer === null) {
    levelTimer = window.setInterval(() => {
      void api
        .getMicLevel()
        .then((db10) => (levelDb.value = db10 / 10))
        .catch(() => undefined);
    }, 150);
  } else if (!on && levelTimer !== null) {
    window.clearInterval(levelTimer);
    levelTimer = null;
    levelDb.value = -90;
  }
}
watch(micOn, setPolling, { immediate: true });
// Start / stop the backend meter with the toggle and follow device changes.
watch([micOn, micDevice], ([on, device]) => {
  if (!isTauri()) return;
  if (on) void api.startMicMeter(device).catch(() => undefined);
  else void api.stopMicMeter().catch(() => undefined);
});
onUnmounted(() => {
  setPolling(false);
  if (isTauri()) void api.stopMicMeter().catch(() => undefined);
});

/** -60..0 dB maps onto the bar; quieter stays empty. */
const levelPct = computed(() => Math.min(100, Math.max(0, ((levelDb.value + 60) / 60) * 100)));
const levelText = computed(() => `${Math.round(levelDb.value)} dB`);
</script>

<template>
  <div class="form-grid capture-grid">
    <div class="field wide">
      <label class="field-label">{{ t("rec.source") }}</label>
      <div class="field-control">
        <div class="row-control">
          <NSelect
            :value="source"
            :options="sourceOptions"
            :loading="false"
            :placeholder="t('rec.sourceAll')"
            @update:value="onSource"
          />
          <button type="button" class="side-btn" :title="t('rec.refresh')" @click="loadDisplays">
            <Icon name="refresh" :size="16" />
          </button>
        </div>
        <div class="field-hint">{{ displaysFailed ? t("rec.refreshFailed") : t("rec.sourceHint") }}</div>
      </div>
    </div>

    <div class="field wide">
      <div class="toggle-row">
        <div class="toggle-item">
          <NSwitch :value="systemAudio" @update:value="systemAudio = $event" />
          <span class="toggle-text">{{ t("rec.systemAudio") }}</span>
        </div>
        <div class="toggle-item">
          <NSwitch :value="cursor" @update:value="cursor = $event" />
          <span class="toggle-text">{{ t("field.drawMouse") }}</span>
        </div>
        <div class="toggle-item">
          <NSwitch :value="micOn" @update:value="micOn = $event" />
          <span class="toggle-text">{{ t("rec.mic") }}</span>
        </div>
      </div>
    </div>

    <template v-if="micOn">
      <div class="field">
        <label class="field-label">{{ t("rec.micDevice") }}</label>
        <div class="field-control">
          <div class="row-control">
            <NSelect :value="micDevice" :options="micOptions" @update:value="micDevice = $event" />
            <button type="button" class="side-btn" :title="t('rec.refresh')" @click="loadMics">
              <Icon name="refresh" :size="16" />
            </button>
          </div>
          <div v-if="micsFailed || (mics.length === 0 && micDevice === '')" class="field-hint">
            {{ t("rec.micNone") }}
          </div>
        </div>
      </div>

      <div class="field">
        <label class="field-label">{{ t("rec.micVolume") }}</label>
        <div class="field-control">
          <div class="volume-row">
            <NSlider
              :value="micVolume"
              :min="0"
              :max="200"
              :step="5"
              :format-tooltip="formatVolume"
              @update:value="micVolume = $event"
            />
            <span class="volume-text">{{ micVolume }}%</span>
          </div>
        </div>
      </div>

      <div class="field">
        <label class="field-label">{{ t("rec.micLevel") }}</label>
        <div class="field-control">
          <div class="volume-row">
            <div class="level-track">
              <div class="level-fill" :style="{ width: levelPct + '%' }"></div>
            </div>
            <span class="level-text">{{ levelText }}</span>
          </div>
        </div>
      </div>
    </template>
  </div>
</template>

<style scoped>
.capture-grid {
  margin-bottom: 14px;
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
.field-hint {
  font-size: 11.5px;
  line-height: 1.45;
  color: var(--text-tertiary);
}

.row-control {
  display: flex;
  gap: 6px;
  align-items: center;
}
.row-control :deep(.n-select) {
  flex: 1;
  min-width: 0;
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

.toggle-row {
  display: flex;
  flex-wrap: wrap;
  gap: 10px 28px;
  padding: 5px 0 1px;
}
.toggle-item {
  display: inline-flex;
  align-items: center;
  gap: 8px;
}
.toggle-text {
  font-size: 13px;
  color: var(--text-primary);
}

.volume-row {
  display: flex;
  align-items: center;
  gap: 12px;
}
.volume-row :deep(.n-slider) {
  flex: 1;
}
.volume-text {
  flex-shrink: 0;
  min-width: 44px;
  text-align: right;
  font-size: 12.5px;
  font-variant-numeric: tabular-nums;
  color: var(--text-secondary);
}

.level-track {
  flex: 1;
  height: 10px;
  border-radius: 5px;
  background: var(--bg-subtle);
  border: 1px solid var(--stroke);
  overflow: hidden;
}
.level-fill {
  height: 100%;
  border-radius: 4px;
  background: linear-gradient(90deg, var(--success), var(--warning) 75%, var(--danger));
  transition: width 0.12s linear;
}
.level-text {
  flex-shrink: 0;
  min-width: 52px;
  text-align: right;
  font-size: 12.5px;
  font-variant-numeric: tabular-nums;
  color: var(--text-secondary);
}
</style>
