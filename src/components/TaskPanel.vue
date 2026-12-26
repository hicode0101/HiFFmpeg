<script setup lang="ts">
import { computed, ref } from "vue";
import { NButton, NProgress } from "naive-ui";
import { useI18n } from "vue-i18n";
import { useReport } from "@/lib/useReport";
import { presetById } from "@/lib/presets";
import { formatDuration, formatSize } from "@/lib/time";
import { consoleState } from "@/stores/console";
import {
  clearAll,
  currentPreset,
  openOutput,
  pickAndAddFiles,
  pickAndAddFolder,
  removeTasks,
  requeueAll,
  retryTasks,
  revealOutput,
  tasks,
  type Task,
} from "@/stores/tasks";
import Icon from "./Icon.vue";

const { t } = useI18n();
const { added: report } = useReport();
const collapsed = ref(false);

/** Presets that take no input files (recordings, streams). */
const isFormPreset = computed(
  () => currentPreset.value.input === "none" || currentPreset.value.input === "url",
);

const visibleTasks = computed<Task[]>(() => {
  const preset = currentPreset.value;
  return tasks.list.filter((task) => {
    const form = isFormPreset.value;
    const taskIsForm = presetById(task.presetId).input !== "files" && presetById(task.presetId).input !== "folder";
    return taskIsForm === form && (!form || task.presetId === preset.id);
  });
});

const counts = computed(() => {
  const by = (status: Task["status"]) => visibleTasks.value.filter((x) => x.status === status).length;
  return {
    pending: by("pending"),
    running: by("running"),
    done: by("done"),
    failed: by("failed") + by("stopped"),
  };
});

const STATUS_ICON: Record<Task["status"], string> = {
  pending: "clock",
  running: "play",
  done: "check",
  failed: "error",
  stopped: "stop",
};

async function onAddFiles(): Promise<void> {
  report(await pickAndAddFiles());
}

async function onAddFolder(): Promise<void> {
  report(await pickAndAddFolder());
}

function select(task: Task): void {
  tasks.selectedId = task.id;
  // Follow the selection in the console so a task's log is one click away.
  consoleState.filterTaskId = task.id;
}

function displayName(task: Task): string {
  if (task.isDir) return task.name;
  return task.ext ? `${task.name}.${task.ext}` : task.name;
}

function metaLine(task: Task): string {
  if (task.isDir) return t("tasks.folder");
  const parts: string[] = [];
  if (task.media?.duration) parts.push(formatDuration(task.media.duration));
  if (task.media?.video) parts.push(`${task.media.video.width}×${task.media.video.height}`);
  if (task.size) parts.push(formatSize(task.size));
  return parts.join("  ·  ");
}

function statusLabel(task: Task): string {
  return t(`tasks.status.${task.status}`);
}

const percentage = (task: Task): number => Math.round(Math.max(0, task.progress) * 100);
</script>

<template>
  <section class="task-panel" :class="{ collapsed }">
    <header class="panel-header">
      <button type="button" class="collapse-btn" :title="collapsed ? t('tasks.expand') : t('tasks.collapse')" @click="collapsed = !collapsed">
        <Icon :name="collapsed ? 'chevronRight' : 'chevronDown'" :size="14" />
      </button>
      <span class="panel-title">{{ t("tasks.title") }}</span>
      <span v-if="counts.pending" class="chip">{{ t("tasks.countPending", { count: counts.pending }) }}</span>
      <span v-if="counts.running" class="chip running">{{ t("tasks.countRunning", { count: counts.running }) }}</span>
      <span v-if="counts.done" class="chip done">{{ t("tasks.countDone", { count: counts.done }) }}</span>
      <span v-if="counts.failed" class="chip failed">{{ t("tasks.countFailed", { count: counts.failed }) }}</span>

      <div class="header-actions">
        <NButton v-if="!isFormPreset" size="small" quaternary :disabled="tasks.running" @click="onAddFiles">
          <template #icon><Icon name="plus" :size="15" /></template>
          {{ t("tasks.addFiles") }}
        </NButton>
        <NButton v-if="!isFormPreset && currentPreset.input !== 'folder'" size="small" quaternary :disabled="tasks.running" @click="onAddFolder">
          <template #icon><Icon name="folder" :size="15" /></template>
          {{ t("tasks.addFolder") }}
        </NButton>
        <NButton
          v-if="counts.failed"
          size="small"
          quaternary
          :disabled="tasks.running"
          @click="requeueAll()"
        >
          <template #icon><Icon name="refresh" :size="15" /></template>
          {{ t("tasks.requeue") }}
        </NButton>
        <NButton
          size="small"
          quaternary
          :disabled="tasks.running || !visibleTasks.length"
          @title="t('tasks.clear')"
          @click="clearAll()"
        >
          <template #icon><Icon name="eraser" :size="15" /></template>
        </NButton>
      </div>
    </header>

    <div v-if="!collapsed" class="panel-body">
      <div v-if="!visibleTasks.length && !isFormPreset" class="drop-zone" @click="onAddFiles">
        <Icon name="download" :size="24" />
        <div class="drop-title">{{ t("tasks.emptyTitle") }}</div>
        <div class="drop-hint">
          {{ currentPreset.input === "folder" ? t("tasks.emptyFolderHint") : t("tasks.emptyHint") }}
        </div>
      </div>
      <div v-else-if="!visibleTasks.length" class="drop-zone plain">{{ t("tasks.emptyForm") }}</div>

      <div
        v-for="task in visibleTasks"
        :key="task.id"
        class="task-row"
        :class="[task.status, { selected: tasks.selectedId === task.id }]"
        @click="select(task)"
      >
        <span class="status-icon" :title="statusLabel(task)">
          <Icon :name="STATUS_ICON[task.status]" :size="16" />
        </span>

        <div class="task-main">
          <div class="task-name" :title="task.path">{{ displayName(task) }}</div>
          <div v-if="task.probing" class="task-meta">{{ t("tasks.probing") }}</div>
          <div v-else-if="metaLine(task)" class="task-meta">{{ metaLine(task) }}</div>
          <div v-if="task.status === 'running'" class="task-progress">
            <NProgress
              v-if="task.progress >= 0"
              type="line"
              :percentage="percentage(task)"
              :show-indicator="false"
              :height="4"
              border-radius="2px"
            />
            <!-- While ffmpeg finalizes the file the row says so instead of "working" -->
            <span v-if="tasks.stopping && tasks.activeId === task.id" class="progress-text">{{ t("status.stopping") }}</span>
            <span v-else-if="task.progressText" class="progress-text">{{ task.progressText }}</span>
            <span v-else class="progress-text">{{ t("tasks.working") }}</span>
          </div>
          <div v-if="task.error" class="task-error" :title="task.error">{{ task.error }}</div>
          <div v-else-if="task.output" class="task-output" :title="task.output">{{ task.output }}</div>
        </div>

        <div class="task-actions" @click.stop>
          <template v-if="task.status === 'done'">
            <button type="button" class="row-btn" :title="t('tasks.openOutput')" @click="openOutput(task)">
              <Icon name="folder" :size="16" />
            </button>
            <button v-if="!task.outputIsMulti" type="button" class="row-btn" :title="t('tasks.revealOutput')" @click="revealOutput(task)">
              <Icon name="external" :size="16" />
            </button>
          </template>
          <button
            v-if="task.status === 'failed' || task.status === 'stopped'"
            type="button"
            class="row-btn"
            :title="t('tasks.retry')"
            @click="retryTasks([task.id])"
          >
            <Icon name="refresh" :size="16" />
          </button>
          <button
            v-if="task.status !== 'running'"
            type="button"
            class="row-btn"
            :title="t('tasks.remove')"
            @click="removeTasks([task.id])"
          >
            <Icon name="trash" :size="16" />
          </button>
        </div>
      </div>
    </div>
  </section>
</template>

<style scoped>
.task-panel {
  flex: 0 1 auto;
  min-height: 38px;
  max-height: 38%;
  display: flex;
  flex-direction: column;
  border-bottom: 1px solid var(--stroke);
  background: var(--bg-card);
}
.task-panel.collapsed {
  flex: 0 0 auto;
  max-height: none;
}

.panel-header {
  display: flex;
  align-items: center;
  gap: 6px;
  height: 38px;
  padding: 0 8px 0 4px;
  flex-shrink: 0;
}

.collapse-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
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

.panel-title {
  font-size: 13px;
  font-weight: 600;
}

.chip {
  padding: 1px 8px;
  border-radius: 10px;
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  color: var(--text-secondary);
  background: var(--bg-active);
}
.chip.running {
  color: var(--accent);
  background: var(--accent-subtle-bg);
}
.chip.done {
  color: var(--success);
  background: rgba(15, 123, 15, 0.1);
}
.chip.failed {
  color: var(--danger);
  background: rgba(196, 43, 28, 0.1);
}

.header-actions {
  display: flex;
  align-items: center;
  gap: 2px;
  margin-left: auto;
}

.panel-body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 0 6px 6px;
}

.drop-zone {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 2px;
  min-height: 64px;
  padding: 10px;
  margin: 0 6px 4px;
  border: 1px dashed var(--stroke-control);
  border-radius: var(--radius-md);
  color: var(--text-secondary);
  cursor: pointer;
  transition: background 0.15s ease, border-color 0.15s ease;
}
.drop-zone:hover {
  background: var(--bg-hover);
  border-color: var(--accent);
  color: var(--accent);
}
.drop-zone.plain {
  cursor: default;
  text-align: center;
  padding: 12px 20px;
  font-size: 13px;
  border-style: solid;
  border-color: var(--stroke);
}
.drop-zone.plain:hover {
  background: transparent;
  border-color: var(--stroke);
  color: var(--text-secondary);
}

.drop-title {
  font-size: 13.5px;
  font-weight: 600;
  color: var(--text-primary);
}
.drop-hint {
  font-size: 12px;
}

.task-row {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding: 8px 6px 8px 8px;
  border-radius: var(--radius-sm);
  cursor: default;
  transition: background 0.12s ease;
}
.task-row:hover {
  background: var(--bg-hover);
}
.task-row.selected {
  background: var(--accent-subtle-bg);
}
.task-row + .task-row {
  margin-top: 2px;
}

.status-icon {
  display: inline-flex;
  margin-top: 1px;
  color: var(--text-tertiary);
}
.task-row.running .status-icon {
  color: var(--accent);
  animation: pulse 1.2s ease-in-out infinite;
}
.task-row.done .status-icon {
  color: var(--success);
}
.task-row.failed .status-icon {
  color: var(--danger);
}
@keyframes pulse {
  50% {
    opacity: 0.35;
  }
}

.task-main {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.task-name {
  font-size: 13px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.task-meta {
  font-size: 11.5px;
  color: var(--text-tertiary);
}

.task-progress {
  display: flex;
  align-items: center;
  gap: 8px;
}
.task-progress :deep(.n-progress) {
  flex: 1;
}
.progress-text {
  font-size: 11.5px;
  color: var(--text-secondary);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.task-output {
  font-size: 11.5px;
  color: var(--text-tertiary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  user-select: text;
}

.task-error {
  font-size: 11.5px;
  color: var(--danger);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  user-select: text;
}

.task-actions {
  display: flex;
  gap: 2px;
  opacity: 0;
  transition: opacity 0.12s ease;
}
.task-row:hover .task-actions,
.task-row.selected .task-actions {
  opacity: 1;
}

.row-btn {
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
.row-btn:hover {
  background: var(--bg-active);
  color: var(--text-primary);
}
</style>
