<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from "vue";
import { NButton, NSplit, NTab, NTabs } from "naive-ui";
import { useI18n } from "vue-i18n";
import { isTauri, onDragDrop, type Point } from "@/lib/tauri";
import { hotkeyLabel, matchesHotkey } from "@/lib/hotkeys";
import { presetById } from "@/lib/presets";
import { useReport } from "@/lib/useReport";
import { settings } from "@/stores/settings";
import {
  bindTaskEvents,
  clearAll,
  clearableCount,
  isRunning,
  isStopping,
  onQueueIdle,
  pendingCount,
  runningCount,
  startAll,
  stopAll,
  tasks,
  type AddResult,
} from "@/stores/tasks";
import { handleDrop, openTaskDialog, presetAt, taskDialog } from "@/stores/newTask";
import {
  bindRecordingEvents,
  onRecordingDone,
  recording,
  startRecording,
  stopRecording,
} from "@/stores/recording";
import { ui } from "@/stores/ui";
import TitleBar from "@/components/TitleBar.vue";
import MenuBar from "@/components/MenuBar.vue";
import TaskTypeGrid from "@/components/TaskTypeGrid.vue";
import TaskQueue from "@/components/TaskQueue.vue";
import RecorderTab from "@/components/RecorderTab.vue";
import LogConsole from "@/components/LogConsole.vue";
import StatusBar from "@/components/StatusBar.vue";
import TypeChooserDialog from "@/components/TypeChooserDialog.vue";
import TaskDialog from "@/components/TaskDialog.vue";
import SettingsDialog from "@/components/SettingsDialog.vue";
import AboutDialog from "@/components/AboutDialog.vue";
import ConfirmDialog from "@/components/ConfirmDialog.vue";
import Icon from "@/components/Icon.vue";

// The whole window: title / menu / main tabs (task types, queue, recorders)
// over the console / status bar, plus the drag & drop overlay. Lives inside
// the app's NMessageProvider.
const { t } = useI18n();
const { batch, ignored, warn, successText, warnText, error: failText } = useReport();

/** Share of the window height above the console (workspace). */
const split = ref(0.7);
const SPLIT_MIN = 0.22;
const SPLIT_MAX = 0.85;
/** Height of the splitter between the workspace and the console. */
const SPLIT_TRIGGER = 6;
/** Folded down, the console is its 36px header plus the splitter. */
const CONSOLE_STRIP = 42;
const mainEl = ref<HTMLElement | null>(null);

/**
 * Splitter drags. While the console is folded its size is a CSS length and
 * NSplit reports pixels: dragging the splitter up unfolds the console, while
 * a click or a drag downwards leaves it folded.
 */
function onSplitResize(value: number | string): void {
  if (ui.consoleCollapsed) {
    const px = parseFloat(String(value));
    const height = mainEl.value?.clientHeight ?? 0;
    if (!(px < height - CONSOLE_STRIP - 2)) return;
    ui.consoleCollapsed = false;
    split.value = Math.min(SPLIT_MAX, Math.max(SPLIT_MIN, px / (height - SPLIT_TRIGGER)));
    return;
  }
  split.value = Number(value);
}

// ---- the two pages and the start / stop buttons in the tab bar ----

function onTabChange(value: string | number): void {
  ui.tab = value as typeof ui.tab;
}

/** Tasks not finished yet, shown next to the queue tab. */
const openCount = computed(() => pendingCount.value + runningCount.value);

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
  // Running tasks are best followed on the queue page.
  if (startAll()) ui.tab = "queue";
}

function onStop(): void {
  void stopAll(tasks.halting);
}

// ---- "clear the task list": both entry points (queue header, menu) confirm first ----

const clearConfirmText = computed(() => t("tasks.clearConfirmText", { count: clearableCount.value }));

function onClearConfirm(): void {
  clearAll();
}

function onTypeSelect(presetId: string): void {
  void openTaskDialog(presetId);
}

// ---- shortcuts for the start / stop buttons (configured in the settings dialog) ----

/**
 * Whether a menu or select list is on screen. Naive keeps a closing popup
 * mounted until its leave transition ends (and hides it with `display:
 * none` first), so leaving or hidden nodes do not count as open.
 */
function hasOpenPopup(): boolean {
  return Array.from(document.querySelectorAll<HTMLElement>(".n-dropdown-menu, .n-base-select-menu")).some(
    (el) => !el.className.includes("-leave-active") && getComputedStyle(el).display !== "none",
  );
}

/**
 * With one key bound to both actions the shortcut toggles between them
 * (stop wins while tasks run); with two keys each does its own job.
 *
 * Two passes over the same keydown. A bare key (Esc, F-keys) belongs to an
 * open popup first, so closing a menu or a select list never stops a task.
 * Naive re-renders between event listeners: by the time the key bubbles to
 * `window`, the popup it just closed already looks closed. The capture
 * listener therefore records what was on screen when the key went down.
 */
let popupAtKeydown = false;

function onShortcutCapture(e: KeyboardEvent): void {
  popupAtKeydown = !e.ctrlKey && !e.altKey && !e.metaKey && hasOpenPopup();
}

function onShortcut(e: KeyboardEvent): void {
  // Held keys repeat, and a repeated stop must not read as a second click.
  if (e.repeat || e.defaultPrevented || e.isComposing) return;
  // An open dialog owns the keyboard (the shortcut capture lives in one).
  if (ui.settingsOpen || ui.aboutOpen || ui.typeChooserOpen || ui.clearConfirmOpen || taskDialog.presetId !== null)
    return;
  if (popupAtKeydown) return;
  const stopHit = matchesHotkey(e, settings.hotkeyStop);
  const startHit = matchesHotkey(e, settings.hotkeyStart);
  if (stopHit && (!startHit || isRunning.value)) {
    e.preventDefault();
    // `stopAll` leaves tasks that are already finalizing alone, so a
    // repeated shortcut never sends a second `q` and never escalates to
    // the force stop.
    const waiting = isStopping.value;
    void stopAll(false);
    if (waiting) warn("messages.stoppingPending");
    return;
  }
  if (startHit && pendingCount.value > 0) {
    e.preventDefault();
    onStart();
    return;
  }
  // Recording pair: drives the screen recording only (its own key set).
  const recStopHit = matchesHotkey(e, settings.hotkeyRecStop);
  const recStartHit = matchesHotkey(e, settings.hotkeyRecStart);
  if (recStopHit && (!recStartHit || recording.screen)) {
    e.preventDefault();
    void stopRecording("screen_record", false);
    return;
  }
  if (recStartHit && !recording.screen) {
    e.preventDefault();
    void startRecording("screen_record");
  }
}

// ---- files dragged over the window ----

/**
 * The tile under the cursor. Tiles are only on the "new task" page and are
 * never a target while a dialog covers them.
 */
function targetAt(position: Point | null): string | null {
  if (!position || ui.tab !== "create" || taskDialog.presetId !== null) return null;
  if (ui.typeChooserOpen || ui.settingsOpen || ui.aboutOpen || ui.clearConfirmOpen) return null;
  return presetAt(position);
}

function report(result: Promise<AddResult> | null): void {
  if (result) void result.then(ignored);
}

const dropHint = computed(() =>
  tasks.dropPresetId
    ? t("app.dropOnType", { type: t(presetById(tasks.dropPresetId).nameKey) })
    : t("app.dropHint"),
);

// ---- plain-browser drag & drop fallback (Tauri delivers drops as events) ----
function onHtmlDragOver(e: DragEvent): void {
  e.preventDefault();
  tasks.dragging = true;
  tasks.dropPresetId = targetAt({ x: e.clientX, y: e.clientY });
}

function onHtmlDragLeave(e: DragEvent): void {
  if (!e.relatedTarget) {
    tasks.dragging = false;
    tasks.dropPresetId = null;
  }
}

function onHtmlDrop(e: DragEvent): void {
  e.preventDefault();
  tasks.dragging = false;
  tasks.dropPresetId = null;
  const files = Array.from(e.dataTransfer?.files ?? []).map((f) => f.name);
  report(handleDrop(files, { x: e.clientX, y: e.clientY }));
}

let offIdle: (() => void) | null = null;
const cleanup: Array<() => void> = [];

onMounted(async () => {
  window.addEventListener("keydown", onShortcutCapture, true);
  window.addEventListener("keydown", onShortcut);
  // The "finished" toast, once the last task of a run ended.
  offIdle = onQueueIdle(batch);
  // Toasts for recordings that ended outside the queue (green = finalized,
  // yellow = stopped early, red = failed). The console already has the log.
  cleanup.push(
    onRecordingDone((r) => {
      if (r.tone === "success") successText(r.text);
      else if (r.tone === "warning") warnText(r.text);
      else failText(r.text);
    }),
  );
  try {
    cleanup.push(await bindTaskEvents());
    cleanup.push(await bindRecordingEvents());
  } catch {
    // Outside Tauri the event API is unavailable; the UI still renders.
  }
  if (isTauri()) {
    try {
      const unlisten = await onDragDrop({
        enter: () => {
          tasks.dragging = true;
        },
        over: (position) => {
          tasks.dropPresetId = targetAt(position);
        },
        leave: () => {
          tasks.dragging = false;
          tasks.dropPresetId = null;
        },
        drop: (paths, position) => {
          tasks.dragging = false;
          tasks.dropPresetId = null;
          report(handleDrop(paths, position));
        },
      });
      if (unlisten) cleanup.push(unlisten);
    } catch {
      // Drag & drop stays unavailable; the add buttons still work.
    }
  } else {
    window.addEventListener("dragover", onHtmlDragOver);
    window.addEventListener("dragleave", onHtmlDragLeave);
    window.addEventListener("drop", onHtmlDrop);
  }
});

onUnmounted(() => {
  window.removeEventListener("keydown", onShortcutCapture, true);
  window.removeEventListener("keydown", onShortcut);
  offIdle?.();
  cleanup.forEach((fn) => fn());
  window.removeEventListener("dragover", onHtmlDragOver);
  window.removeEventListener("dragleave", onHtmlDragLeave);
  window.removeEventListener("drop", onHtmlDrop);
});
</script>

<template>
  <div class="app-shell">
    <TitleBar />
    <MenuBar />
    <main ref="mainEl" class="app-main">
      <!-- The two main pages; "start all" and the red "stop all" stay in reach on both -->
      <NTabs
        class="main-tabs"
        type="line"
        size="medium"
        :value="ui.tab"
        :tabs-padding="12"
        @update:value="onTabChange"
      >
        <NTab name="create">{{ t("tabs.create") }}</NTab>
        <NTab name="queue">
          <span class="queue-tab">
            {{ t("tabs.queue") }}
            <span v-if="openCount" class="tab-count">{{ openCount }}</span>
          </span>
        </NTab>
        <NTab name="recScreen">{{ t("preset.screenRecord.name") }}</NTab>
        <NTab name="recStream">{{ t("preset.streamRecord.name") }}</NTab>
        <template #suffix>
          <NButton v-if="isRunning" type="error" :title="stopTitle" @click="onStop">
            <template #icon><Icon name="stop" :size="14" /></template>
            {{ tasks.halting ? t("params.forceStop") : t("params.stopAll") }}
          </NButton>
          <NButton type="primary" :disabled="pendingCount === 0" :title="startTitle" @click="onStart">
            <template #icon><Icon name="play" :size="14" /></template>
            {{ startLabel }}
          </NButton>
        </template>
      </NTabs>

      <!-- Folded, the workspace takes everything but the console header: NSplit also takes a CSS length as its size -->
      <NSplit
        class="main-split"
        direction="vertical"
        :size="ui.consoleCollapsed ? `calc(100% - ${CONSOLE_STRIP}px)` : split"
        :min="SPLIT_MIN"
        :max="ui.consoleCollapsed ? 1 : SPLIT_MAX"
        :resize-trigger-size="SPLIT_TRIGGER"
        @update:size="onSplitResize"
      >
        <template #1>
          <div class="workspace">
            <div v-show="ui.tab === 'create'" class="page scroll">
              <TaskTypeGrid grouped :drop-target="tasks.dropPresetId" @select="onTypeSelect" />
            </div>
            <TaskQueue v-show="ui.tab === 'queue'" class="page" />
            <RecorderTab v-show="ui.tab === 'recScreen'" preset-id="screen_record" />
            <RecorderTab v-show="ui.tab === 'recStream'" preset-id="stream_record" />
          </div>
        </template>
        <template #2>
          <LogConsole />
        </template>
      </NSplit>
    </main>
    <StatusBar />
    <TypeChooserDialog />
    <TaskDialog />
    <SettingsDialog />
    <AboutDialog />
    <ConfirmDialog
      :open="ui.clearConfirmOpen"
      :title="t('tasks.clearConfirmTitle')"
      :text="clearConfirmText"
      danger
      :confirm-text="t('tasks.clearConfirmOk')"
      @update:open="ui.clearConfirmOpen = $event"
      @confirm="onClearConfirm"
    />

    <!-- Shown while files are dragged over the window; the tile under the cursor lights up -->
    <div v-if="tasks.dragging" class="drop-overlay">
      <div class="drop-frame"></div>
      <div class="drop-pill">
        <Icon name="download" :size="16" />
        <span>{{ dropHint }}</span>
      </div>
    </div>
  </div>
</template>

<style scoped>
.main-tabs {
  flex-shrink: 0;
  padding: 0 4px;
}
.main-tabs :deep(.n-tabs-nav__suffix) {
  gap: 8px;
  padding-right: 8px;
}

.queue-tab {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
.tab-count {
  min-width: 18px;
  padding: 0 5px;
  border-radius: 9px;
  font-size: 11px;
  line-height: 18px;
  text-align: center;
  font-variant-numeric: tabular-nums;
  color: var(--accent);
  background: var(--accent-subtle-bg);
}

.main-split {
  flex: 1 1 0;
  min-height: 0;
}

.workspace {
  height: 100%;
  min-height: 0;
  position: relative;
}

.page {
  height: 100%;
  min-height: 0;
}
.page.scroll {
  overflow-y: auto;
}

.drop-overlay {
  position: fixed;
  inset: 0;
  z-index: 5000;
  pointer-events: none;
}
.drop-frame {
  position: absolute;
  inset: 6px;
  border: 2px dashed var(--accent);
  border-radius: 10px;
}
.drop-pill {
  position: absolute;
  top: 88px;
  left: 50%;
  transform: translateX(-50%);
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 8px 16px;
  border-radius: 20px;
  background: var(--accent);
  color: var(--accent-text);
  font-size: 13px;
  font-weight: 600;
  white-space: nowrap;
  box-shadow: var(--shadow-flyout);
}
</style>
