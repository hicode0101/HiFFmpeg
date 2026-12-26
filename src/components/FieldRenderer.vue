<script setup lang="ts">
import { computed } from "vue";
import { NInput, NInputNumber, NSelect, NSwitch } from "naive-ui";
import { useI18n } from "vue-i18n";
import { pickFiles, pickSaveFile, type FileFilter } from "@/lib/tauri";
import type { PresetField, Values } from "@/lib/presets";
import { parseTime } from "@/lib/time";
import AudioDeviceSelect from "./AudioDeviceSelect.vue";
import Icon from "./Icon.vue";

// One form control driven by a PresetField definition. The value lives in
// the preset's draft `values` (stores/preset.ts), which the task dialog
// copies into each task it queues.
const props = defineProps<{ field: PresetField; values: Values }>();

const { t } = useI18n();

const model = computed({
  get: () => props.values[props.field.key],
  set: (value: unknown) => {
    props.values[props.field.key] = value;
  },
});

const options = computed(() =>
  (props.field.options ?? []).map((option) => ({
    value: option.value,
    label: option.labelKey ? t(option.labelKey) : option.value,
  })),
);

/** A non-empty time that ffmpeg would reject. */
const timeInvalid = computed(
  () => props.field.kind === "time" && String(model.value ?? "").trim() !== "" && parseTime(String(model.value)) === null,
);

const WIDE_KINDS = new Set(["textarea", "file", "devices"]);

async function browse(): Promise<void> {
  const filters: FileFilter[] | undefined = props.field.accept?.length
    ? [{ name: t("dialog.files"), extensions: props.field.accept }]
    : undefined;
  if (props.field.save) {
    const path = await pickSaveFile(String(model.value || "") || `output.${props.field.accept?.[0] ?? "mp4"}`, filters);
    if (path) model.value = path;
    return;
  }
  const picked = await pickFiles(filters, false);
  if (picked[0]) model.value = picked[0];
}

function onNumber(value: number | null): void {
  model.value = value === null ? props.field.default : value;
}
</script>

<template>
  <div class="field" :class="{ wide: field.wide || WIDE_KINDS.has(field.kind) }">
    <label class="field-label">{{ t(field.labelKey) }}</label>
    <div class="field-control">
      <NSelect
        v-if="field.kind === 'select'"
        :value="model as string | number | null"
        :options="options"
        :multiple="field.multiple"
        :consistent-menu-width="false"
        @update:value="model = $event"
      />

      <NInput
        v-else-if="field.kind === 'text' || field.kind === 'time'"
        :value="String(model ?? '')"
        :placeholder="field.placeholder"
        :status="timeInvalid ? 'error' : undefined"
        clearable
        @update:value="model = $event"
      />

      <NInputNumber
        v-else-if="field.kind === 'number'"
        :value="typeof model === 'number' ? model : null"
        :min="field.min"
        :max="field.max"
        :step="field.step"
        :placeholder="field.placeholder"
        clearable
        @update:value="onNumber"
      />

      <NSwitch v-else-if="field.kind === 'switch'" :value="model === true" @update:value="model = $event" />

      <NInput
        v-else-if="field.kind === 'textarea'"
        type="textarea"
        :value="String(model ?? '')"
        :placeholder="field.placeholder"
        :autosize="{ minRows: 2, maxRows: 4 }"
        @update:value="model = $event"
      />

      <div v-else-if="field.kind === 'file'" class="file-control">
        <NInput :value="String(model ?? '')" :placeholder="field.placeholder" clearable @update:value="model = $event" />
        <button type="button" class="browse-btn" :title="t('params.browse')" @click="browse">
          <Icon name="folder" :size="16" />
        </button>
      </div>

      <AudioDeviceSelect v-else-if="field.kind === 'devices'" :values="values" :field-key="field.key" />

      <div v-if="field.hintKey" class="field-hint">{{ t(field.hintKey) }}</div>
    </div>
  </div>
</template>

<style scoped>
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
.field-control :deep(.n-select),
.field-control :deep(.n-input-number) {
  width: 100%;
  max-width: 320px;
}
.field.wide .field-control :deep(.n-input) {
  max-width: none;
}

.field-hint {
  font-size: 11.5px;
  line-height: 1.45;
  color: var(--text-tertiary);
}

.file-control {
  display: flex;
  gap: 6px;
  align-items: center;
}
.file-control :deep(.n-input) {
  flex: 1;
}

.browse-btn {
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
.browse-btn:hover {
  background: var(--bg-hover);
  color: var(--text-primary);
}
</style>
