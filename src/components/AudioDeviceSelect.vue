<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import { NSelect } from "naive-ui";
import { useI18n } from "vue-i18n";
import { api, isTauri } from "@/lib/tauri";
import type { Values } from "@/lib/presets";
import Icon from "./Icon.vue";

// Multi-select of DirectShow audio devices (fed by `ffmpeg -list_devices`).
const props = defineProps<{ values: Values; fieldKey: string }>();
const { t } = useI18n();

const devices = ref<string[]>([]);
const loading = ref(false);
const failed = ref(false);

const model = computed<string[]>({
  get: () => (Array.isArray(props.values[props.fieldKey]) ? (props.values[props.fieldKey] as string[]) : []),
  set: (value) => {
    props.values[props.fieldKey] = value;
  },
});

const options = computed(() => devices.value.map((name) => ({ value: name, label: name })));

async function load(): Promise<void> {
  if (!isTauri()) return;
  loading.value = true;
  failed.value = false;
  try {
    devices.value = (await api.listAudioDevices()).audio;
  } catch {
    devices.value = [];
    failed.value = true;
  } finally {
    loading.value = false;
  }
}

onMounted(load);
</script>

<template>
  <div class="device-control">
    <NSelect
      v-model:value="model"
      :options="options"
      multiple
      filterable
      clearable
      :loading="loading"
      :placeholder="t('field.audioDevicesPlaceholder')"
    />
    <button type="button" class="refresh-btn" :title="t('field.audioDevicesRefresh')" @click="load">
      <Icon name="refresh" :size="16" />
    </button>
  </div>
  <div v-if="!loading && !devices.length" class="device-hint">
    {{ failed ? t("field.audioDevicesFailed") : t("field.audioDevicesNone") }}
  </div>
</template>

<style scoped>
.device-control {
  display: flex;
  gap: 6px;
  align-items: center;
  max-width: 480px;
}
.device-control :deep(.n-select) {
  flex: 1;
}

.refresh-btn {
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
.refresh-btn:hover {
  background: var(--bg-hover);
  color: var(--text-primary);
}

.device-hint {
  margin-top: 4px;
  font-size: 11.5px;
  color: var(--text-tertiary);
}
</style>
