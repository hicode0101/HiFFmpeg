<script setup lang="ts">
import { onMounted, onUnmounted, ref } from "vue";
import { NSplit } from "naive-ui";
import { useI18n } from "vue-i18n";
import { isTauri, onDragDrop } from "@/lib/tauri";
import { useReport } from "@/lib/useReport";
import { addPaths, bindTaskEvents, tasks } from "@/stores/tasks";
import TitleBar from "@/components/TitleBar.vue";
import MenuBar from "@/components/MenuBar.vue";
import PresetList from "@/components/PresetList.vue";
import TaskPanel from "@/components/TaskPanel.vue";
import ParamPanel from "@/components/ParamPanel.vue";
import LogConsole from "@/components/LogConsole.vue";
import StatusBar from "@/components/StatusBar.vue";
import SettingsDialog from "@/components/SettingsDialog.vue";
import AboutDialog from "@/components/AboutDialog.vue";
import Icon from "@/components/Icon.vue";

// The whole window: title / menu / workspace + console / status bar, plus
// the drag & drop overlay. Lives inside the app's NMessageProvider.
const { t } = useI18n();
const { added } = useReport();

/** Share of the window height above the console (workspace). */
const split = ref(0.7);

const cleanup: Array<() => void> = [];

async function onDrop(paths: string[]): Promise<void> {
  added(await addPaths(paths));
}

// ---- plain-browser drag & drop fallback (Tauri delivers drops as events) ----
function onHtmlDragOver(e: DragEvent): void {
  e.preventDefault();
  tasks.dragging = true;
}

function onHtmlDragLeave(e: DragEvent): void {
  if (!e.relatedTarget) tasks.dragging = false;
}

function onHtmlDrop(e: DragEvent): void {
  e.preventDefault();
  tasks.dragging = false;
  const files = Array.from(e.dataTransfer?.files ?? []).map((f) => f.name);
  if (files.length) void onDrop(files);
}

onMounted(async () => {
  try {
    cleanup.push(await bindTaskEvents());
  } catch {
    // Outside Tauri the event API is unavailable; the UI still renders.
  }
  if (isTauri()) {
    try {
      const unlisten = await onDragDrop({
        enter: () => {
          tasks.dragging = true;
        },
        leave: () => {
          tasks.dragging = false;
        },
        drop: (paths) => {
          void onDrop(paths);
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
    <main class="app-main">
      <NSplit
        class="main-split"
        direction="vertical"
        :size="split"
        :min="0.22"
        :max="0.85"
        :resize-trigger-size="6"
        @update:size="split = Number($event)"
      >
        <template #1>
          <div class="workspace">
            <PresetList />
            <section class="work-main">
              <TaskPanel />
              <ParamPanel />
            </section>
          </div>
        </template>
        <template #2>
          <LogConsole />
        </template>
      </NSplit>
    </main>
    <StatusBar />
    <SettingsDialog />
    <AboutDialog />

    <!-- Shown while a file is dragged over the window -->
    <div v-if="tasks.dragging" class="drop-overlay">
      <div class="drop-card">
        <Icon name="download" :size="40" />
        <span>{{ t("app.dropHint") }}</span>
      </div>
    </div>
  </div>
</template>

<style scoped>
.main-split {
  height: 100%;
}

.workspace {
  height: 100%;
  min-height: 0;
  display: flex;
}

.work-main {
  flex: 1;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
}

.drop-overlay {
  position: fixed;
  inset: 0;
  z-index: 2000;
  display: flex;
  align-items: center;
  justify-content: center;
  pointer-events: none;
  background: rgba(243, 243, 243, 0.72);
}
[data-theme="dark"] .drop-overlay {
  background: rgba(32, 32, 32, 0.72);
}

.drop-card {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
  padding: 32px 48px;
  border: 2px dashed var(--accent);
  border-radius: var(--radius-md);
  background: var(--bg-layer);
  color: var(--accent);
  font-size: 16px;
  font-weight: 600;
  box-shadow: var(--shadow-flyout);
}
</style>
