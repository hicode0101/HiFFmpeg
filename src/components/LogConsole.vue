<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue";
import { NButton, NSelect, NSwitch } from "naive-ui";
import { useI18n } from "vue-i18n";
import { api, isTauri, pickSaveFile } from "@/lib/tauri";
import { useReport } from "@/lib/useReport";
import { clearLog, consoleState, formatLogText } from "@/stores/console";
import { taskName, tasks } from "@/stores/tasks";
import { ui } from "@/stores/ui";
import Icon from "./Icon.vue";

// Real-time ffmpeg output. Progress lines are coalesced by the console
// store (one line per task that updates in place), so this list stays short.
const { t } = useI18n();
const { ok, fail } = useReport();
const body = ref<HTMLElement | null>(null);
// False once the user scrolled up, so auto-scroll does not fight them.
let atBottom = true;

// The recorders are not queue tasks, so they get two fixed filter entries
// matched by the `rec_` process-id prefixes.
const REC_FILTERS: Array<{ value: string; prefix: string }> = [
  { value: "rec:screen", prefix: "rec_screen_" },
  { value: "rec:stream", prefix: "rec_stream_" },
];

const filterOptions = computed(() => [
  { value: "all", label: t("console.allTasks") },
  ...REC_FILTERS.map((f) => ({
    value: f.value,
    label: f.value === "rec:screen" ? t("preset.screenRecord.name") : t("preset.streamRecord.name"),
  })),
  ...tasks.list.map((task) => ({ value: task.id, label: taskName(task.id) })),
]);

function matchesFilter(taskId: string | null): boolean {
  const filter = consoleState.filterTaskId;
  if (filter === "all") return true;
  if (taskId === filter) return true;
  const rec = REC_FILTERS.find((f) => f.value === filter);
  return !!rec && (!!taskId && taskId.startsWith(rec.prefix));
}

const entries = computed(() => consoleState.entries.filter((e) => matchesFilter(e.taskId)));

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

// Folded down to its header, the console still shows the latest line.
const lastEntry = computed(() => entries.value[entries.value.length - 1] ?? null);

// The body leaves the layout while folded (and its scroll position with
// it), so it is put back on unfolding: to the end when it was following.
let savedScrollTop = 0;
watch(
  () => ui.consoleCollapsed,
  (collapsed) => {
    if (collapsed) {
      savedScrollTop = body.value?.scrollTop ?? 0;
      return;
    }
    void nextTick(() => {
      if (!body.value) return;
      if (consoleState.autoScroll && atBottom) scrollToBottom();
      else body.value.scrollTop = savedScrollTop;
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
  <section class="console" :class="{ collapsed: ui.consoleCollapsed }">
    <header class="console-header">
      <button
        type="button"
        class="collapse-btn"
        :title="t(ui.consoleCollapsed ? 'console.expand' : 'console.collapse')"
        @click="ui.consoleCollapsed = !ui.consoleCollapsed"
      >
        <Icon :name="ui.consoleCollapsed ? 'chevronUp' : 'chevronDown'" :size="14" />
      </button>
      <span class="console-title"><Icon name="terminal" :size="15" />{{ t("console.title") }}</span>
      <!-- Latest line, so folded output (and errors) stay in sight -->
      <span v-if="ui.consoleCollapsed" class="console-peek" :class="lastEntry?.kind" :title="lastEntry?.text">
        {{ lastEntry?.text ?? t("console.empty") }}
      </span>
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
  padding: 0 10px 0 4px;
  border-bottom: 1px solid var(--stroke);
}

.collapse-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  flex-shrink: 0;
  border: none;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-secondary);
  cursor: pointer;
}
.collapse-btn:hover {
  background: var(--bg-hover);
  color: var(--text-primary);
}

.console-title {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 13px;
  font-weight: 600;
}

.console-peek {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-family: Consolas, "Cascadia Mono", "Courier New", monospace;
  font-size: 12px;
  color: var(--text-secondary);
}
.console-peek.cmd {
  color: var(--accent);
  font-weight: 600;
}
.console-peek.error {
  color: var(--danger);
}
.console-peek.warn {
  color: var(--warning);
}
.console-peek.success {
  color: var(--success);
}
.console-peek.system {
  color: var(--text-tertiary);
}

/* Folded: only the header stays, and it is now the bottom edge of the workspace */
.console.collapsed .console-header {
  border-bottom: none;
}
.console.collapsed .console-body {
  display: none;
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
