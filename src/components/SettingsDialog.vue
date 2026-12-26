<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { NButton, NInput, NInputNumber, NSelect } from "naive-ui";
import { useI18n } from "vue-i18n";
import { api, isTauri, openExternal, pickFolder } from "@/lib/tauri";
import { APP_FFMPEG_DOWNLOAD } from "@/lib/appInfo";
import { useReport } from "@/lib/useReport";
import { DEFAULT_HOTKEYS, type HotkeyAction } from "@/lib/hotkeys";
import { ffmpeg, ffmpegReady, refreshFfmpeg } from "@/stores/ffmpeg";
import { ui } from "@/stores/ui";
import {
  MAX_CONCURRENT,
  settings,
  updateFfmpegDir,
  updateHotkey,
  updateLanguage,
  updateMaxConcurrent,
  updateTheme,
} from "@/stores/settings";
import type { LangOption } from "@/lib/i18n";
import type { ThemeOption } from "@/lib/theme";
import DialogCard from "./DialogCard.vue";
import HotkeyInput from "./HotkeyInput.vue";
import Icon from "./Icon.vue";

const { t } = useI18n();
const { ok, fail } = useReport();

const themeOptions = computed(() => [
  { label: t("settings.light"), value: "light" },
  { label: t("settings.dark"), value: "dark" },
]);

const languageOptions = computed(() => [
  { label: t("settings.followSystem"), value: "system" },
  { label: "简体中文", value: "zh-CN" },
  { label: "English", value: "en-US" },
]);

function onThemeChange(value: string | number): void {
  void updateTheme(String(value) as ThemeOption);
}

function onLanguageChange(value: string | number): void {
  void updateLanguage(String(value) as LangOption);
}

// ---- Start / stop / recording shortcuts ----

function onHotkeyChange(action: HotkeyAction, value: string): void {
  void updateHotkey(action, value);
}

// ---- Parallel tasks ----

function onConcurrencyChange(value: number | null): void {
  void updateMaxConcurrent(value ?? 1);
}

// ---- FFmpeg location ----

const detected = computed(() => {
  const status = ffmpeg.status;
  if (!isTauri()) return t("settings.ffmpegBrowser");
  if (!status || ffmpegReady.value) {
    const where =
      status?.source === "custom"
        ? t("status.sourceCustom")
        : status?.source === "bundled"
          ? "FFmpegBin"
          : "PATH";
    return status?.version ? t("settings.ffmpegDetected", { version: status.version, where }) : "";
  }
  return t("settings.ffmpegNotFound");
});

const ffmpegPath = computed(() => ffmpeg.status?.ffmpeg ?? "");

// Edited locally; persisted and re-detected on blur / Enter, not per keystroke.
const dirInput = ref(settings.ffmpegDir);
watch(
  () => settings.ffmpegDir,
  (value) => {
    dirInput.value = value;
  },
);

async function commitDir(): Promise<void> {
  await updateFfmpegDir(dirInput.value);
}

async function browseFfmpegDir(): Promise<void> {
  const folder = await pickFolder();
  if (folder) await updateFfmpegDir(folder);
}

async function useAutoDetect(): Promise<void> {
  await updateFfmpegDir("");
}

async function redetect(): Promise<void> {
  await refreshFfmpeg();
  if (ffmpegReady.value) ok("settings.redetected");
  else fail("settings.redetectFailed");
}

async function openFfmpegDir(): Promise<void> {
  const dir = ffmpeg.status?.dir;
  if (!dir) return;
  try {
    await api.openPath(dir, false);
  } catch {
    fail("messages.openFailed");
  }
}
</script>

<template>
  <!-- Capabilities (header drag / edge resize) are on by default; pass
       :draggable="false" / :resizable="false" to disable either. -->
  <DialogCard
    v-model:open="ui.settingsOpen"
    :title="t('settings.title')"
    :aria-label="t('settings.title')"
    :close-label="t('settings.close')"
    :min-width="480"
    :min-height="300"
  >
    <!-- Theme -->
    <div class="setting-row">
      <span class="row-icon"><Icon name="moon" :size="20" /></span>
      <div class="row-text">
        <div class="row-label">{{ t("settings.theme") }}</div>
        <div class="row-hint">{{ t("settings.themeHint") }}</div>
      </div>
      <NSelect
        class="row-select"
        :value="settings.theme"
        :options="themeOptions"
        :consistent-menu-width="false"
        @update:value="onThemeChange"
      />
    </div>

    <!-- Language -->
    <div class="setting-row">
      <span class="row-icon"><Icon name="globe" :size="20" /></span>
      <div class="row-text">
        <div class="row-label">{{ t("settings.language") }}</div>
        <div class="row-hint">{{ t("settings.languageHint") }}</div>
      </div>
      <NSelect
        class="row-select"
        :value="settings.language"
        :options="languageOptions"
        :consistent-menu-width="false"
        @update:value="onLanguageChange"
      />
    </div>

    <!-- Start / stop shortcuts (queue only) -->
    <div class="setting-row">
      <span class="row-icon"><Icon name="play" :size="20" /></span>
      <div class="row-text">
        <div class="row-label">{{ t("settings.hotkeyStart") }}</div>
        <div class="row-hint">{{ t("settings.hotkeyStartHint") }}</div>
      </div>
      <NButton
        v-if="settings.hotkeyStart !== DEFAULT_HOTKEYS.start"
        size="small"
        quaternary
        @click="onHotkeyChange('start', DEFAULT_HOTKEYS.start)"
      >
        {{ t("settings.hotkeyReset") }}
      </NButton>
      <HotkeyInput :value="settings.hotkeyStart" @update:value="(v) => onHotkeyChange('start', v)" />
    </div>

    <div class="setting-row">
      <span class="row-icon danger"><Icon name="stop" :size="20" /></span>
      <div class="row-text">
        <div class="row-label">{{ t("settings.hotkeyStop") }}</div>
        <div class="row-hint">{{ t("settings.hotkeyStopHint") }}</div>
      </div>
      <NButton
        v-if="settings.hotkeyStop !== DEFAULT_HOTKEYS.stop"
        size="small"
        quaternary
        @click="onHotkeyChange('stop', DEFAULT_HOTKEYS.stop)"
      >
        {{ t("settings.hotkeyReset") }}
      </NButton>
      <HotkeyInput :value="settings.hotkeyStop" @update:value="(v) => onHotkeyChange('stop', v)" />
    </div>

    <!-- Screen-recording shortcuts (its own pair, independent of the queue) -->
    <div class="setting-row">
      <span class="row-icon"><Icon name="monitor" :size="20" /></span>
      <div class="row-text">
        <div class="row-label">{{ t("settings.hotkeyRecStart") }}</div>
        <div class="row-hint">{{ t("settings.hotkeyRecStartHint") }}</div>
      </div>
      <NButton
        v-if="settings.hotkeyRecStart !== DEFAULT_HOTKEYS.recStart"
        size="small"
        quaternary
        @click="onHotkeyChange('recStart', DEFAULT_HOTKEYS.recStart)"
      >
        {{ t("settings.hotkeyReset") }}
      </NButton>
      <HotkeyInput :value="settings.hotkeyRecStart" @update:value="(v) => onHotkeyChange('recStart', v)" />
    </div>

    <div class="setting-row">
      <span class="row-icon danger"><Icon name="monitor" :size="20" /></span>
      <div class="row-text">
        <div class="row-label">{{ t("settings.hotkeyRecStop") }}</div>
        <div class="row-hint">{{ t("settings.hotkeyRecStopHint") }}</div>
      </div>
      <NButton
        v-if="settings.hotkeyRecStop !== DEFAULT_HOTKEYS.recStop"
        size="small"
        quaternary
        @click="onHotkeyChange('recStop', DEFAULT_HOTKEYS.recStop)"
      >
        {{ t("settings.hotkeyReset") }}
      </NButton>
      <HotkeyInput :value="settings.hotkeyRecStop" @update:value="(v) => onHotkeyChange('recStop', v)" />
    </div>
    <p class="hotkey-note">{{ t("settings.hotkeyNote") }}</p>

    <!-- Parallel tasks: how many queue entries run at the same time -->
    <div class="setting-row">
      <span class="row-icon"><Icon name="stack" :size="20" /></span>
      <div class="row-text">
        <div class="row-label">{{ t("settings.concurrency") }}</div>
        <div class="row-hint">{{ t("settings.concurrencyHint") }}</div>
      </div>
      <NInputNumber
        class="row-number"
        :value="settings.maxConcurrent"
        :min="1"
        :max="MAX_CONCURRENT"
        size="small"
        @update:value="onConcurrencyChange"
      />
    </div>

    <!-- FFmpeg location -->
    <div class="setting-row column">
      <div class="row-top">
        <span class="row-icon"><Icon name="terminal" :size="20" /></span>
        <div class="row-text">
          <div class="row-label">{{ t("settings.ffmpegDir") }}</div>
          <div class="row-hint">{{ t("settings.ffmpegDirHint") }}</div>
        </div>
        <NButton size="small" :loading="ffmpeg.loading" @click="redetect">
          <template #icon><Icon name="refresh" :size="15" /></template>
          {{ t("settings.redetect") }}
        </NButton>
      </div>

      <div class="ffmpeg-dir">
        <NInput
          :value="dirInput"
          :placeholder="t('settings.ffmpegAuto')"
          clearable
          @update:value="dirInput = $event ?? ''"
          @blur="commitDir"
          @keyup.enter="commitDir"
        />
        <NButton size="small" @click="browseFfmpegDir">
          <template #icon><Icon name="folder" :size="15" /></template>
          {{ t("settings.browse") }}
        </NButton>
        <NButton v-if="settings.ffmpegDir" size="small" quaternary @click="useAutoDetect">
          {{ t("settings.useAuto") }}
        </NButton>
      </div>

      <div class="ffmpeg-status" :class="{ ok: ffmpegReady, bad: isTauri() && !ffmpegReady && ffmpeg.loaded }">
        <span class="dot"></span>
        <span class="status-text">{{ detected || t("settings.ffmpegChecking") }}</span>
      </div>
      <div v-if="ffmpegPath" class="ffmpeg-path" :title="ffmpegPath">{{ ffmpegPath }}</div>

      <div class="ffmpeg-actions">
        <NButton size="small" quaternary :disabled="!ffmpeg.status?.dir" @click="openFfmpegDir">
          <template #icon><Icon name="folder" :size="15" /></template>
          {{ t("settings.openFolder") }}
        </NButton>
        <a href="#" class="about-link" @click.prevent="openExternal(APP_FFMPEG_DOWNLOAD)">
          {{ t("settings.ffmpegDownload") }}
        </a>
      </div>
    </div>

    <template #footer>
      <NButton type="primary" @click="ui.settingsOpen = false">
        {{ t("settings.close") }}
      </NButton>
    </template>
  </DialogCard>
</template>

<style scoped>
.setting-row {
  display: flex;
  align-items: center;
  gap: 14px;
  padding: 14px 2px;
}
.setting-row + .setting-row,
.hotkey-note + .setting-row {
  border-top: 1px solid var(--stroke);
}
.setting-row.column {
  flex-direction: column;
  align-items: stretch;
  gap: 10px;
}

.row-top {
  display: flex;
  align-items: flex-start;
  gap: 14px;
}

.row-icon {
  display: inline-flex;
  color: var(--text-secondary);
}
/* The stop shortcut belongs to the red stop button */
.row-icon.danger {
  color: var(--danger);
}

.row-text {
  flex: 1;
  min-width: 0;
}

.row-label {
  font-size: 14px;
}
.row-top .row-text {
  padding-top: 4px;
}

.row-hint {
  margin-top: 2px;
  font-size: 12px;
  line-height: 1.5;
  color: var(--text-secondary);
}

.row-select {
  width: 190px;
}

.row-number {
  width: 110px;
}

.hotkey-note {
  margin: 0;
  padding: 8px 2px 12px 34px;
  font-size: 12px;
  line-height: 1.5;
  color: var(--text-tertiary);
}

.ffmpeg-dir {
  display: flex;
  gap: 6px;
  align-items: center;
}
.ffmpeg-dir :deep(.n-input) {
  flex: 1;
}

.ffmpeg-status {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 12.5px;
  color: var(--text-secondary);
}
.dot {
  flex-shrink: 0;
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--text-tertiary);
}
.ffmpeg-status.ok .dot {
  background: var(--success);
}
.ffmpeg-status.bad .dot {
  background: var(--danger);
}
.ffmpeg-status.bad .status-text {
  color: var(--danger);
}

.ffmpeg-path {
  font-size: 11.5px;
  color: var(--text-tertiary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  direction: rtl;
  text-align: left;
  user-select: text;
}

.ffmpeg-actions {
  display: flex;
  align-items: center;
  gap: 12px;
}

.about-link {
  font-size: 12.5px;
  color: var(--accent);
  text-decoration: none;
}
.about-link:hover {
  text-decoration: underline;
}
</style>
