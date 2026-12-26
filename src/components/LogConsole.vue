<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue";
import { NButton, NSelect, NSwitch } from "naive-ui";
import { useI18n } from "vue-i18n";
import { api, isTauri, pickSaveFile } from "@/lib/tauri";
import { useReport } from "@/lib/useReport";
import { clearLog, consoleState, formatLogText } from "@/stores/console";
import { taskName, tasks } from "@/stores/tasks";
import Icon from "./Icon.vue";

// Real-time ffmpeg output. Progress lines are coalesced by the console
// store (one line per task that updates in place), so this list stays short.
const { t } = useI18n();
const { ok, fail } = useReport();
const body = ref<HTMLElement | null>(null);
// False once the user scrolled up, so auto-scroll does not fight them.
let atBottom = true;

const filterOptions = computed(() => [
  { value: "all", label: t("console.allTasks") },
  ...tasks.list.map((task) => ({ value: task.id, label: taskName(task.id) })),
]);

const entries = computed(() =>
  consoleState.filterTaskId === "all"
    ? consoleState.entries
    : consoleState.entries.filter((e) => e.taskId === consoleState.filterTaskId),
);

function onScroll(): void {
  const el = body.value;
  if (!el) return;
  atBottom = el.scrollTop + el.clientHeight >= el.scrollHeight - 24;
}

function scrollToBottom(): void {
  const el = body.value;
  if (!el) return;
  el.scrollTop = el.scrollHeight;
  atBottom = true;
}

watch(
  () => {
    const last = entries.value[entries.value.length - 1];
    return last ? `${last.seq}:${last.time}` : "0";
  },
  () => {
    if (!consoleState.autoScroll || !atBottom) return;
    void nextTick(scrollToBottom);
  },
);

// A newly selected task filter jumps to its end.
watch(
  () => consoleState.filterTaskId,
  () => {
    void nextTick(() => {
      atBottom = true;
      scrollToBottom();
    });
  },
);

async function copy(): Promise<void> {
  if (!entries.value.length) return;
  try {
    await navigator.clipboard.writeText(formatLogText(entries.value, taskName));
    ok("messages.copied");
  } catch {
    fail("messages.copyFailed");
  }
}

async function save(): Promise<void> {
  if (!isTauri() || !entries.value.length) return;
  try {
    const path = await pickSaveFile("hiffmpeg-log.txt", [{ name: "Text", extensions: ["txt"] }]);
    if (!path) return;
    await api.writeTextFile(path, formatLogText(entries.value, taskName));
    ok("console.saved", { file: path });
  } catch {
    fail("messages.saveFailed");
  }
}
</script>

<template>
  <section class="console">
    <header class="console-header">
      <span class="console-title"><Icon name="terminal" :size="15" />{{ t("console.title") }}</span>
      <NSelect
        class="task-filter"
        :value="consoleState.filterTaskId"
        :options="filterOptions"
        :consistent-menu-width="false"
        size="small"
        @update:value="consoleState.filterTaskId = $event"
      />

      <div class="console-tools">
        <label class="tool-switch">
          <NSwitch size="small" :value="consoleState.autoScroll" @update:value="consoleState.autoScroll = $event" />
          <span>{{ t("console.autoScroll") }}</span>
        </label>
        <label class="tool-switch">
          <NSwitch size="small" :value="consoleState.showProgress" @update:value="consoleState.showProgress = $event" />
          <span>{{ t("console.showProgress") }}</span>
        </label>
        <NButton quaternary circle size="small" :title="t('console.clear')" @click="clearLog()">
          <template #icon><Icon name="eraser" :size="16" /></template>
        </NButton>
        <NButton quaternary circle size="small" :title="t('console.copy')" :disabled="!entries.length" @click="copy">
          <template #icon><Icon name="copy" :size="16" /></template>
        </NButton>
        <NButton quaternary circle size="small" :title="t('console.save')" :disabled="!entries.length || !isTauri()" @click="save">
          <template #icon><Icon name="save" :size="16" /></template>
        </NButton>
      </div>
    </header>

    <div ref="body" class="console-body" @scroll="onScroll">
      <div v-if="!entries.length" class="console-empty">{{ t("console.empty") }}</div>
      <div v-for="entry in entries" :key="entry.seq" class="log-line" :class="entry.kind">
        <span class="log-time">{{ entry.stamp }}</span>
        <span v-if="entry.taskId" class="log-task" :title="taskName(entry.taskId)">{{ taskName(entry.taskId) }}</span>
        <span class="log-text">{{ entry.text }}</span>
      </div>
    </div>
  </section>
</template>

<style scoped>
.console {
  height: 100%;
  min-height: 0;
  display: flex;
  flex-direction: column;
  background: var(--bg-card);
}

.console-header {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  gap: 12px;
  height: 36px;
  padding: 0 10px 0 14px;
  border-bottom: 1px solid var(--stroke);
}

.console-title {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 13px;
  font-weight: 600;
}

.task-filter {
  width: 220px;
}

.console-tools {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-left: auto;
}

.tool-switch {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: var(--text-secondary);
}

.console-body {
  flex: 1;
  min-height: 0;
  overflow: auto;
  padding: 6px 0 8px;
  font-family: Consolas, "Cascadia Mono", "Courier New", monospace;
  font-size: 12px;
  line-height: 1.55;
  user-select: text;
}

.console-empty {
  padding: 14px;
  color: var(--text-tertiary);
  font-family: var(--font);
  font-size: 12.5px;
}

.log-line {
  display: flex;
  gap: 8px;
  padding: 0 14px;
  white-space: pre-wrap;
  word-break: break-all;
}
.log-line:hover {
  background: var(--bg-hover);
}

.log-time {
  flex-shrink: 0;
  color: var(--text-tertiary);
  font-variant-numeric: tabular-nums;
}

.log-task {
  flex-shrink: 0;
  max-width: 160px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--accent);
}

.log-text {
  min-width: 0;
}

.log-line.progress .log-text {
  color: var(--text-secondary);
}
.log-line.cmd .log-text {
  color: var(--accent);
  font-weight: 600;
}
.log-line.error .log-text {
  color: var(--danger);
}
.log-line.warn .log-text {
  color: var(--warning);
}
.log-line.success .log-text {
  color: var(--success);
}
.log-line.system .log-text {
  color: var(--text-tertiary);
  font-style: italic;
}
</style>
