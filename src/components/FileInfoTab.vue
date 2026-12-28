<script setup lang="ts">
/**
 * "File info" tab: drop or pick one media file and show its ffprobe details
 * as MediaInfo-style sections (General, Video / Audio / Image streams,
 * container metadata). Dropping another file replaces the current one.
 */
import { computed, reactive } from "vue";
import { NButton } from "naive-ui";
import { useI18n } from "vue-i18n";
import { buildInfoSections } from "@/lib/fileinfo";
import { ALL_MEDIA_EXTS } from "@/lib/media";
import { splitPath } from "@/lib/paths";
import { api, pickFiles } from "@/lib/tauri";
import { clearFileInfo, fileInfo, inspectFile } from "@/stores/fileInfo";
import { tasks } from "@/stores/tasks";
import Icon from "./Icon.vue";

const { t } = useI18n();

const fileName = computed(() => (fileInfo.path ? splitPath(fileInfo.path).name : ""));

const sections = computed(() =>
  fileInfo.report
    ? buildInfoSections(fileInfo.report, fileInfo.path, (key, params) => t(key, params ?? {}))
    : [],
);

/** Section ids the user folded away; expanded by default. */
const folded = reactive(new Set<string>());

function toggleSection(id: string): void {
  if (folded.has(id)) folded.delete(id);
  else folded.add(id);
}

/** Pick a single media file (other file types remain selectable via "all files"). */
async function pickOne(): Promise<void> {
  const files = await pickFiles(
    [
      { name: t("dialog.mediaFiles"), extensions: [...ALL_MEDIA_EXTS] },
      { name: t("dialog.allFiles"), extensions: ["*"] },
    ],
    false,
  );
  if (files[0]) void inspectFile(files[0]);
}

function reveal(): void {
  if (fileInfo.path) void api.openPath(fileInfo.path, true);
}
</script>

<template>
  <div class="fileinfo-tab">
    <div class="fi-head">
      <span class="fi-title">{{ t("fileInfo.inputTitle") }}</span>
      <NButton size="small" quaternary @click="pickOne">
        <template #icon><Icon name="plus" :size="15" /></template>
        {{ fileInfo.path ? t("fileInfo.changeFile") : t("fileInfo.addFile") }}
      </NButton>
    </div>

    <div class="fi-body">
      <!-- Empty state: the whole dashed area opens the file picker -->
      <button
        v-if="!fileInfo.path"
        type="button"
        class="fi-drop"
        :class="{ over: tasks.dragging }"
        @click="pickOne"
      >
        <Icon name="download" :size="22" />
        <span class="drop-title">{{ t("fileInfo.dropTitle") }}</span>
        <span class="drop-hint">{{ t("fileInfo.dropHint") }}</span>
      </button>

      <template v-else>
        <div class="fi-filebar" :title="fileInfo.path">
          <span class="fi-fileicon"><Icon name="file" :size="17" /></span>
          <div class="fi-filetext">
            <span class="fi-filename">{{ fileName }}</span>
            <span class="fi-filepath">{{ fileInfo.path }}</span>
          </div>
          <button type="button" class="fi-link" :title="t('tasks.revealOutput')" @click="reveal">
            {{ t("tasks.revealOutput") }}
          </button>
          <button type="button" class="fi-icon-btn" :title="t('fileInfo.remove')" @click="clearFileInfo">
            <Icon name="dismiss" :size="14" />
          </button>
        </div>

        <div v-if="fileInfo.loading" class="fi-state">
          <Icon name="clock" :size="18" />
          <span>{{ t("tasks.probing") }}</span>
        </div>

        <div v-else-if="fileInfo.error" class="fi-state error">
          <Icon name="warning" :size="18" />
          <span>{{ fileInfo.error }}</span>
        </div>

        <div v-else class="fi-info">
          <section v-for="section in sections" :key="section.id" class="fi-section">
            <button type="button" class="fi-section-head" @click="toggleSection(section.id)">
              <Icon :name="folded.has(section.id) ? 'chevronRight' : 'chevronDown'" :size="13" />
              <span>{{ section.title }}</span>
            </button>
            <div v-if="!folded.has(section.id)" class="fi-rows">
              <div v-for="(row, i) in section.rows" :key="i" class="fi-row">
                <span class="fi-label">{{ row.label }}</span>
                <span class="fi-colon">:</span>
                <span class="fi-value">{{ row.value }}</span>
              </div>
            </div>
          </section>
        </div>
      </template>
    </div>
  </div>
</template>

<style scoped>
.fileinfo-tab {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  padding: 6px 18px 12px;
}

.fi-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-shrink: 0;
  margin-bottom: 8px;
}
.fi-title {
  font-size: 12.5px;
  font-weight: 600;
  color: var(--text-tertiary);
  text-transform: uppercase;
  letter-spacing: 0.04em;
}

.fi-body {
  flex: 1 1 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: 10px;
  overflow-y: auto;
}

/* Empty state: mirrors the task dialog's input drop zone */
.fi-drop {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 3px;
  width: 100%;
  min-height: 112px;
  padding: 12px;
  border: 1px dashed var(--stroke-control);
  border-radius: var(--radius-md);
  background: transparent;
  color: var(--text-tertiary);
  font-family: inherit;
  cursor: pointer;
  transition: background 0.15s ease, border-color 0.15s ease, color 0.15s ease;
}
.fi-drop:hover {
  background: var(--bg-hover);
  color: var(--accent);
}
.fi-drop.over {
  border-color: var(--accent);
  background: var(--accent-subtle-bg);
}
.fi-drop .drop-title {
  margin-top: 2px;
  font-size: 13px;
  font-weight: 600;
  color: var(--text-primary);
}
.fi-drop .drop-hint {
  font-size: 12px;
}

/* Selected file bar */
.fi-filebar {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-shrink: 0;
  padding: 8px 8px 8px 10px;
  border: 1px solid var(--stroke);
  border-radius: var(--radius-md);
  background: var(--bg-card);
}
.fi-fileicon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 30px;
  flex-shrink: 0;
  border-radius: var(--radius-sm);
  background: var(--accent-subtle-bg);
  color: var(--accent);
}
.fi-filetext {
  display: flex;
  flex-direction: column;
  min-width: 0;
  flex: 1 1 0;
}
.fi-filename {
  font-size: 13px;
  font-weight: 600;
  color: var(--text-primary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.fi-filepath {
  font-size: 11.5px;
  color: var(--text-tertiary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.fi-link {
  flex-shrink: 0;
  padding: 4px 6px;
  border: none;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--accent);
  font-family: inherit;
  font-size: 12px;
  cursor: pointer;
  white-space: nowrap;
}
.fi-link:hover {
  background: var(--accent-subtle-bg);
}
.fi-icon-btn {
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
.fi-icon-btn:hover {
  background: var(--bg-hover);
  color: var(--text-primary);
}

.fi-state {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 18px 12px;
  border: 1px solid var(--stroke);
  border-radius: var(--radius-md);
  background: var(--bg-card);
  color: var(--text-secondary);
  font-size: 12.5px;
}
.fi-state.error {
  border-color: rgba(209, 52, 56, 0.35);
  background: rgba(209, 52, 56, 0.08);
  color: #d13438;
  align-items: flex-start;
  word-break: break-word;
}

/* MediaInfo-like detail tree */
.fi-info {
  display: flex;
  flex-direction: column;
  padding: 2px 2px 8px;
}
.fi-section + .fi-section {
  margin-top: 4px;
}
.fi-section-head {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 4px 6px 4px 2px;
  border: none;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-primary);
  font-family: inherit;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
}
.fi-section-head:hover {
  background: var(--bg-hover);
}
.fi-section-head :deep(svg) {
  color: var(--text-tertiary);
}

.fi-rows {
  margin-left: 8px;
  padding: 2px 0 4px 14px;
  border-left: 1px dotted var(--stroke-strong);
}
.fi-row {
  position: relative;
  display: grid;
  grid-template-columns: minmax(118px, 190px) 8px minmax(0, 1fr);
  column-gap: 2px;
  padding: 2px 0;
  font-size: 12.5px;
  line-height: 1.55;
}
.fi-row::before {
  content: "";
  position: absolute;
  left: -14px;
  top: 50%;
  width: 10px;
  border-top: 1px dotted var(--stroke-strong);
}
.fi-label {
  color: var(--text-secondary);
}
.fi-colon {
  color: var(--text-tertiary);
}
.fi-value {
  color: var(--text-primary);
  word-break: break-word;
  overflow-wrap: anywhere;
  user-select: text;
}
</style>
