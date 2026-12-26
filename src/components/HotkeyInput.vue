<script setup lang="ts">
import { computed, ref } from "vue";
import { useI18n } from "vue-i18n";
import { useReport } from "@/lib/useReport";
import {
  MODIFIER_CODES,
  checkHotkey,
  heldModifiers,
  hotkeyFromEvent,
  hotkeyLabel,
  modifierLabel,
} from "@/lib/hotkeys";

// Captures a shortcut: click, then press the keys. A lone modifier only
// previews, Backspace clears, Tab or a click elsewhere leaves without a
// change. Events never leave the box while recording.
const props = defineProps<{ value: string }>();
const emit = defineEmits<{ "update:value": [value: string] }>();

const { t } = useI18n();
const { fail } = useReport();

const recording = ref(false);
/** The keys pressed so far while recording. */
const pressed = ref("");
/** The pressed combo was refused; shown in red until the next key. */
const refused = ref(false);

const chips = computed(() =>
  (recording.value ? pressed.value : hotkeyLabel(props.value)).split("+").filter(Boolean),
);

function start(): void {
  pressed.value = "";
  refused.value = false;
  recording.value = true;
}

function stop(): void {
  recording.value = false;
  pressed.value = "";
  refused.value = false;
}

function onKeydown(e: KeyboardEvent): void {
  if (!recording.value) return;
  // A bare Tab leaves the box (focus moves on); anything else is ours.
  if (e.code === "Tab") {
    stop();
    return;
  }
  e.preventDefault();
  e.stopPropagation();
  if (MODIFIER_CODES.has(e.code)) {
    pressed.value = [...heldModifiers(e).map(modifierLabel), "…"].join("+");
    refused.value = false;
    return;
  }
  if (e.code === "Backspace" || e.code === "Delete") {
    emit("update:value", "");
    stop();
    return;
  }
  const captured = hotkeyFromEvent(e);
  const check = checkHotkey(captured);
  if (check === "ok") {
    emit("update:value", captured);
    stop();
    return;
  }
  // Keep recording so the next key can simply be the right one.
  pressed.value = captured;
  refused.value = true;
  fail(check === "reserved" ? "settings.hotkeyReserved" : "settings.hotkeyInvalid");
}
</script>

<template>
  <button
    type="button"
    class="hotkey-input"
    :class="{ recording, refused }"
    :title="t('settings.hotkeyCaptureHint')"
    @click="start"
    @blur="stop"
    @keydown="onKeydown"
  >
    <template v-for="(chip, index) in chips" :key="index">
      <span v-if="index" class="plus">+</span>
      <kbd class="key">{{ chip }}</kbd>
    </template>
    <span v-if="!chips.length" class="hotkey-placeholder">
      {{ recording ? t("settings.hotkeyCapture") : t("settings.hotkeyNone") }}
    </span>
  </button>
</template>

<style scoped>
.hotkey-input {
  display: inline-flex;
  align-items: center;
  min-width: 168px;
  height: 32px;
  padding: 0 8px;
  border: 1px solid var(--stroke-control);
  border-radius: var(--radius-sm);
  background: var(--bg-layer);
  color: var(--text-primary);
  font-family: inherit;
  font-size: 13px;
  text-align: left;
  cursor: pointer;
  transition: border-color 0.15s ease, background 0.15s ease;
}
.hotkey-input:hover {
  background: var(--bg-hover);
}
.hotkey-input.recording {
  border-color: var(--accent);
  box-shadow: 0 0 0 1px var(--accent);
}

.key {
  padding: 1px 7px;
  border: 1px solid var(--stroke-strong);
  border-bottom-width: 2px;
  border-radius: 3px;
  background: var(--bg-subtle);
  color: var(--text-primary);
  font-family: inherit;
  font-size: 12px;
  font-weight: 600;
  line-height: 16px;
}
.hotkey-input.refused .key {
  border-color: var(--danger);
  color: var(--danger);
}

.plus {
  padding: 0 5px;
  color: var(--text-tertiary);
  font-size: 12px;
}

.hotkey-placeholder {
  color: var(--text-tertiary);
}
</style>
