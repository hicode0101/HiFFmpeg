<script setup lang="ts">
import { computed, h, onMounted, onUnmounted, ref } from "vue";
import { NDropdown, type DropdownOption } from "naive-ui";
import { useI18n } from "vue-i18n";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { useReport } from "@/lib/useReport";
import { openExternal, isTauri } from "@/lib/tauri";
import { APP_FFMPEG_DOCS, APP_FFMPEG_DOWNLOAD } from "@/lib/appInfo";
import { resolvedTheme } from "@/lib/theme";
import { updateTheme } from "@/stores/settings";
import { ui } from "@/stores/ui";
import {
  clearAll,
  clearFinished,
  currentPreset,
  failedCount,
  pendingCount,
  pickAndAddFiles,
  pickAndAddFolder,
  requeueAll,
  startAll,
  stopAll,
  tasks,
} from "@/stores/tasks";
import Icon from "./Icon.vue";

const { t } = useI18n();
const { added, batch } = useReport();
const openMenu = ref<string | null>(null);
const win = isTauri() ? getCurrentWindow() : null;

const isDark = computed(() => resolvedTheme.value === "dark");

function toggleTheme(): void {
  void updateTheme(isDark.value ? "light" : "dark");
}

/** Menu entry with a Fluent icon in front of its label. */
function item(key: string, labelKey: string, icon: string, disabled = false): DropdownOption {
  return {
    key,
    label: t(labelKey),
    disabled,
    icon: () => h(Icon, { name: icon, size: 16 }),
  };
}

const isFormPreset = computed(
  () => currentPreset.value.input === "none" || currentPreset.value.input === "url",
);

const fileOptions = computed<DropdownOption[]>(() => [
  item("addFiles", "menu.addFiles", "plus", tasks.running || isFormPreset.value),
  item("addFolder", "menu.addFolder", "folder", tasks.running || isFormPreset.value),
  { type: "divider", key: "file-divider-1" },
  item("settings", "menu.settings", "settings"),
  { type: "divider", key: "file-divider-2" },
  item("exit", "menu.exit", "dismiss"),
]);

const taskOptions = computed<DropdownOption[]>(() => [
  item("startAll", "menu.startAll", "play", tasks.running || pendingCount.value === 0),
  item("stop", "menu.stop", "stop", !tasks.running),
  { type: "divider", key: "task-divider-1" },
  item("requeue", "menu.requeue", "refresh", tasks.running || failedCount.value === 0),
  item("clearFinished", "menu.clearFinished", "eraser", tasks.running),
  { type: "divider", key: "task-divider-2" },
  item("clearAll", "menu.clearAll", "trash", tasks.running || !tasks.list.length),
]);

const helpOptions = computed<DropdownOption[]>(() => [
  item("ffmpegDocs", "menu.ffmpegDocs", "book"),
  item("ffmpegDownload", "menu.ffmpegDownload", "external"),
  { type: "divider", key: "help-divider" },
  item("about", "menu.about", "info"),
]);

type MenuAction =
  | "addFiles"
  | "addFolder"
  | "settings"
  | "exit"
  | "startAll"
  | "stop"
  | "requeue"
  | "clearFinished"
  | "clearAll"
  | "ffmpegDocs"
  | "ffmpegDownload"
  | "about";

function toggle(name: string): void {
  openMenu.value = openMenu.value === name ? null : name;
}

/** Classic menu-bar behavior: while a menu is open, hovering another title switches. */
function hoverSwitch(name: string): void {
  if (openMenu.value !== null && openMenu.value !== name) {
    openMenu.value = name;
  }
}

async function onSelect(key: unknown): Promise<void> {
  openMenu.value = null;
  switch (key as MenuAction) {
    case "addFiles":
      added(await pickAndAddFiles());
      break;
    case "addFolder":
      added(await pickAndAddFolder());
      break;
    case "settings":
      ui.settingsOpen = true;
      break;
    case "exit":
      void win?.close();
      break;
    case "startAll":
      batch(await startAll());
      break;
    case "stop":
      await stopAll(false);
      break;
    case "requeue":
      requeueAll();
      break;
    case "clearFinished":
      clearFinished();
      break;
    case "clearAll":
      clearAll();
      break;
    case "ffmpegDocs":
      void openExternal(APP_FFMPEG_DOCS);
      break;
    case "ffmpegDownload":
      void openExternal(APP_FFMPEG_DOWNLOAD);
      break;
    case "about":
      ui.aboutOpen = true;
      break;
  }
}

function onClickOutside(): void {
  openMenu.value = null;
}

function onKeydown(e: KeyboardEvent): void {
  if (e.key === "Escape") openMenu.value = null;
}

onMounted(() => document.addEventListener("keydown", onKeydown));
onUnmounted(() => document.removeEventListener("keydown", onKeydown));
</script>

<template>
  <nav class="menu-bar">
    <NDropdown
      trigger="manual"
      placement="bottom-start"
      size="large"
      :show="openMenu === 'file'"
      :options="fileOptions"
      @select="onSelect"
      @clickoutside="onClickOutside"
    >
      <button
        type="button"
        class="menu-item"
        :class="{ open: openMenu === 'file' }"
        @click="toggle('file')"
        @mouseenter="hoverSwitch('file')"
      >
        {{ t("menu.file") }}
      </button>
    </NDropdown>

    <NDropdown
      trigger="manual"
      placement="bottom-start"
      size="large"
      :show="openMenu === 'tasks'"
      :options="taskOptions"
      @select="onSelect"
      @clickoutside="onClickOutside"
    >
      <button
        type="button"
        class="menu-item"
        :class="{ open: openMenu === 'tasks' }"
        @click="toggle('tasks')"
        @mouseenter="hoverSwitch('tasks')"
      >
        {{ t("menu.tasks") }}
      </button>
    </NDropdown>

    <NDropdown
      trigger="manual"
      placement="bottom-start"
      size="large"
      :show="openMenu === 'help'"
      :options="helpOptions"
      @select="onSelect"
      @clickoutside="onClickOutside"
    >
      <button
        type="button"
        class="menu-item"
        :class="{ open: openMenu === 'help' }"
        @click="toggle('help')"
        @mouseenter="hoverSwitch('help')"
      >
        {{ t("menu.help") }}
      </button>
    </NDropdown>

    <div class="menu-actions">
      <button type="button" class="action-btn" :title="t('menu.toggleTheme')" @click="toggleTheme">
        <Icon :name="isDark ? 'sun' : 'moon'" :size="17" />
      </button>
      <button type="button" class="action-btn" :title="t('menu.settings')" @click="ui.settingsOpen = true">
        <Icon name="settings" :size="16" />
      </button>
    </div>
  </nav>
</template>

<style scoped>
.menu-bar {
  display: flex;
  align-items: center;
  gap: 2px;
  height: 36px;
  padding: 0 8px;
  border-bottom: 1px solid var(--stroke);
}

.menu-item {
  border: none;
  background: transparent;
  font-family: inherit;
  font-size: 13.5px;
  color: var(--text-primary);
  padding: 5px 10px;
  border-radius: var(--radius-sm);
  cursor: pointer;
  transition: background 0.15s ease;
}
.menu-item:hover,
.menu-item.open {
  background: var(--bg-hover);
}
.menu-item.open {
  background: var(--bg-active);
}

.menu-actions {
  display: flex;
  align-items: center;
  gap: 2px;
  margin-left: auto;
  height: 100%;
}

.action-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 34px;
  height: 28px;
  border: none;
  background: transparent;
  color: var(--text-primary);
  cursor: pointer;
  border-radius: var(--radius-sm);
  transition: background 0.15s ease;
}
.action-btn:hover {
  background: var(--bg-hover);
}
.action-btn:active {
  background: var(--bg-active);
}
</style>
