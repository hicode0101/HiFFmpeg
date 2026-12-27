<script setup lang="ts">
import { computed } from "vue";
import { NButton, NProgress } from "naive-ui";
import { useI18n } from "vue-i18n";
import { hotkeyLabel } from "@/lib/hotkeys";
import { presetById } from "@/lib/presets";
import { consoleState } from "@/stores/console";
import { openTaskEditor } from "@/stores/newTask";
import { settings } from "@/stores/settings";
import {
  clearableCount,
  clearFinished,
  failedCount,
  finishedCount,
  hasFreeSlot,
  inputMeta,
  inputName,
  openOutput,
  pendingCount,
  removeTasks,
  requeueAll,
  retryTasks,
  revealOutput,
  runningCount,
  runTask,
  startAll,
  stopAll,
  stopTask,
  tasks,
  type Task,
} from "@/stores/tasks";
import { ui } from "@/stores/ui";
import Icon from "./Icon.vue";

// The queue page: every task that was added, in the order it will run.
// Each row can start its own task; the header holds the queue-wide buttons.
const { t } = useI18n();

// ---- "start all" / "stop all" (the shortcuts in AppShell do the same) ----

const startLabel = computed(() =>
  pendingCount.value > 0 ? t("params.startAllCount", { count: pendingCount.value }) : t("params.startAll"),
);

/** Tooltip text, naming the shortcut that triggers the same action. */
function withShortcut(hint: string, hotkey: string): string {
  return hotkey ? `${hint} (${hotkeyLabel(hotkey)})` : hint;
}

const startTitle = computed(() =>
  pendingCount.value === 0 ? t("params.noPending") : withShortcut(t("params.startHint"), settings.hotkeyStart),
);
// While stopping, the button force-kills but the shortcut only waits, so it is not advertised there.
const stopTitle = computed(() =>
  tasks.halting ? t("params.forceStopHint") : withShortcut(t("params.stopHint"), settings.hotkeyStop),
);

function onStart(): void {
  startAll();
}

function onStopAll(): void {
  void stopAll(tasks.halting);
}

const counts = computed(() => ({
  pending: pendingCount.value,
  running: runningCount.value,
  done: tasks.list.filter((x) => x.status === "done").length,
  failed: failedCount.value + tasks.list.filter((x) => x.status === "stopped").length,
}));

const STATUS_ICON: Record<Task["status"], string> = {
  pending: "clock",
  running: "play",
  done: "check",
  failed: "error",
  stopped: "stop",
};

function statusLabel(task: Task): string {
  return t(`tasks.status.${task.status}`);
}

function select(task: Task): void {
  tasks.selectedId = task.id;
  // Follow the selection in the console so a task's log is one click away.
  consoleState.filterTaskId = task.id;
}

/** Folder and media facts of a waiting task. */
function metaLine(task: Task): string {
  return [inputMeta(task), task.dir].filter(Boolean).join("  ·  ");
}

const percentage = (task: Task): number => Math.round(Math.max(0, task.progress) * 100);

/** Why "run" is greyed out when every slot is busy. */
const runTitle = computed(() => (hasFreeSlot.value ? t("tasks.runHint") : t("tasks.runBlocked")));

function onStop(task: Task): void {
  void stopTask(task.id, task.stopRequested);
}

function onRetry(task: Task): void {
  retryTasks([task.id]);
}
</script>

<template>
  <section class="queue">
    <header class="queue-header">
      <NButton size="small" quaternary @click="ui.tab = 'create'">
        <template #icon><Icon name="plus" :size="15" /></template>
        {{ t("tabs.create") }}
      </NButton>
      <NButton
        size="small"
        type="primary"
        :disabled="pendingCount === 0"
        :title="startTitle"
        @click="onStart"
      >
        <template #icon><Icon name="play" :size="14" /></template>
        {{ startLabel }}
      </NButton>
      <NButton
        v-if="runningCount > 0"
        size="small"
        type="error"
        :title="stopTitle"
        @click="onStopAll"
      >
        <template #icon><Icon name="stop" :size="14" /></template>
        {{ tasks.halting ? t("params.forceStop") : t("params.stopAll") }}
      </NButton>
      <span v-if="counts.pending" class="chip">{{ t("tasks.countPending", { count: counts.pending }) }}</span>
      <span v-if="counts.running" class="chip running">{{ t("tasks.countRunning", { count: counts.running }) }}</span>
      <span v-if="counts.done" class="chip done">{{ t("tasks.countDone", { count: counts.done }) }}</span>
      <span v-if="counts.failed" class="chip failed">{{ t("tasks.countFailed", { count: counts.failed }) }}</span>

      <div class="header-actions">
        <NButton v-if="failedCount" size="small" quaternary :title="t('menu.requeue')" @click="requeueAll()">
          <template #icon><Icon name="refresh" :size="15" /></template>
          {{ t("tasks.requeue") }}
        </NButton>
        <NButton v-if="finishedCount" size="small" quaternary @click="clearFinished()">
          <template #icon><Icon name="eraser" :size="15" /></template>
          {{ t("menu.clearFinished") }}
        </NButton>
        <NButton
          size="small"
          quaternary
          :disabled="!clearableCount"
          :title="t('tasks.clear')"
          @click="ui.clearConfirmOpen = true"
        >
          <template #icon><Icon name="trash" :size="15" /></template>
          {{ t("tasks.clear") }}
        </NButton>
      </div>
    </header>

    <div class="queue-body">
      <div v-if="!tasks.list.length" class="queue-empty">
        <span class="empty-icon"><Icon name="list" :size="30" /></span>
        <div class="empty-title">{{ t("tasks.emptyTitle") }}</div>
        <div class="empty-hint">{{ t("tasks.emptyHint") }}</div>
        <NButton size="small" type="primary" secondary @click="ui.tab = 'create'">
          <template #icon><Icon name="plus" :size="15" /></template>
          {{ t("tabs.create") }}
        </NButton>
      </div>

      <div
        v-for="task in tasks.list"
        :key="task.id"
        class="task-row"
        :class="[task.status, { selected: tasks.selectedId === task.id }]"
        @click="select(task)"
      >
        <span class="status-icon" :title="statusLabel(task)">
          <Icon :name="STATUS_ICON[task.status]" :size="16" />
        </span>

        <div class="task-main">
          <div class="task-line">
            <span class="task-name" :title="task.path">{{ inputName(task) }}</span>
            <span class="task-type" :title="t(presetById(task.presetId).descKey)">
              <Icon :name="presetById(task.presetId).icon" :size="13" />
              {{ t(presetById(task.presetId).nameKey) }}
            </span>
          </div>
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
            <span v-if="task.stopRequested" class="progress-text">{{ t("status.stopping") }}</span>
            <span v-else-if="task.progressText" class="progress-text">{{ task.progressText }}</span>
            <span v-else class="progress-text">{{ t("tasks.working") }}</span>
          </div>
          <div v-if="task.error" class="task-error" :title="task.error">{{ task.error }}</div>
          <div v-else-if="task.status === 'done' && task.output" class="task-output" :title="task.output">
            {{ task.output }}
          </div>
          <div v-else class="task-meta" :title="task.path">{{ metaLine(task) }}</div>
        </div>

        <span class="status-badge" :class="task.status" :title="statusLabel(task)">
          {{ statusLabel(task) }}
        </span>

        <div class="task-actions" @click.stop>
          <template v-if="task.status === 'pending'">
            <NButton
              size="small"
              type="primary"
              ghost
              :disabled="!hasFreeSlot"
              :title="runTitle"
              @click="runTask(task.id)"
            >
              <template #icon><Icon name="play" :size="14" /></template>
              {{ t("tasks.run") }}
            </NButton>
            <button type="button" class="row-btn" :title="t('tasks.edit')" @click="openTaskEditor(task.id)">
              <Icon name="edit" :size="16" />
            </button>
            <button type="button" class="row-btn" :title="t('tasks.remove')" @click="removeTasks([task.id])">
              <Icon name="trash" :size="16" />
            </button>
          </template>

          <!-- Red in both states: "stop" and the "force stop" it turns into while stopping -->
          <NButton
            v-else-if="task.status === 'running'"
            size="small"
            type="error"
            :title="task.stopRequested ? t('params.forceStopHint') : t('params.stopHint')"
            @click="onStop(task)"
          >
            <template #icon><Icon name="stop" :size="14" /></template>
            {{ task.stopRequested ? t("params.forceStop") : t("params.stop") }}
          </NButton>

          <template v-else>
            <template v-if="task.status === 'done'">
              <button type="button" class="row-btn" :title="t('tasks.openOutput')" @click="openOutput(task)">
                <Icon name="folder" :size="16" />
              </button>
              <button
                v-if="!task.outputIsMulti"
                type="button"
                class="row-btn"
                :title="t('tasks.revealOutput')"
                @click="revealOutput(task)"
              >
                <Icon name="external" :size="16" />
              </button>
            </template>
            <button v-if="task.status !== 'done'" type="button" class="row-btn" :title="t('tasks.retry')" @click="onRetry(task)">
              <Icon name="refresh" :size="16" />
            </button>
            <button type="button" class="row-btn" :title="t('tasks.edit')" @click="openTaskEditor(task.id)">
              <Icon name="edit" :size="16" />
            </button>
            <button type="button" class="row-btn" :title="t('tasks.remove')" @click="removeTasks([task.id])">
              <Icon name="trash" :size="16" />
            </button>
          </template>
        </div>
      </div>
    </div>
  </section>
</template>

<style scoped>
.queue {
  height: 100%;
  min-height: 0;
  display: flex;
  flex-direction: column;
  background: var(--bg-card);
}

.queue-header {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  gap: 6px;
  height: 42px;
  padding: 0 8px 0 10px;
  border-bottom: 1px solid var(--stroke);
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

.queue-body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 4px 8px 10px;
}

.queue-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  padding: 48px 20px;
  color: var(--text-secondary);
  text-align: center;
}
.empty-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 56px;
  height: 56px;
  margin-bottom: 6px;
  border-radius: 12px;
  background: var(--bg-subtle);
  color: var(--text-tertiary);
}
.empty-title {
  font-size: 14px;
  font-weight: 600;
  color: var(--text-primary);
}
.empty-hint {
  margin-bottom: 8px;
  font-size: 12.5px;
}

.task-row {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px 8px 8px 10px;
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
.task-row.stopped .status-icon {
  color: var(--warning);
}
@keyframes pulse {
  50% {
    opacity: 0.35;
  }
}

/* Colored state text at the row's right edge: waiting / running / done / failed / stopped */
.status-badge {
  flex-shrink: 0;
  padding: 1px 8px;
  border-radius: 9px;
  font-size: 11px;
  white-space: nowrap;
  color: var(--text-secondary);
  background: var(--bg-subtle);
}
.status-badge.running {
  color: var(--accent);
  background: var(--accent-subtle-bg);
}
.status-badge.done {
  color: var(--success);
  background: rgba(15, 123, 15, 0.1);
}
.status-badge.failed {
  color: var(--danger);
  background: rgba(196, 43, 28, 0.1);
}
.status-badge.stopped {
  color: var(--warning);
  background: rgba(157, 93, 0, 0.1);
}

.task-main {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.task-line {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.task-name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 13px;
}

/* Which kind of task this is (the queue holds every type) */
.task-type {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
  max-width: 46%;
  padding: 1px 7px;
  border-radius: 9px;
  font-size: 11px;
  color: var(--text-secondary);
  background: var(--bg-subtle);
  white-space: nowrap;
}

.task-meta {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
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
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 11.5px;
  color: var(--text-tertiary);
  user-select: text;
}

.task-error {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 11.5px;
  color: var(--danger);
  user-select: text;
}

.task-actions {
  display: flex;
  align-items: center;
  gap: 2px;
  flex-shrink: 0;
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
