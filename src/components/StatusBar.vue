<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import { useI18n } from "vue-i18n";
import { api, isTauri } from "@/lib/tauri";
import { ffmpeg, ffmpegChecked, ffmpegReady, shortFfmpegVersion } from "@/stores/ffmpeg";
import { recording } from "@/stores/recording";
import { ui } from "@/stores/ui";
import { isRunning, isStopping, runningCount, runningTasks, taskName } from "@/stores/tasks";
import Icon from "./Icon.vue";

const { t } = useI18n();
const version = ref("");

onMounted(async () => {
  try {
    version.value = await api.appVersion();
  } catch {
    // Running outside Tauri (e.g. plain browser) — hide the version item.
  }
});

/** The recording on air ("" = none); screen wins if both run. */
const recName = computed(() =>
  recording.screen ? t("preset.screenRecord.name") : recording.stream ? t("preset.streamRecord.name") : "",
);

/** off = n/a or still detecting, success = ready, accent = running, warning = stopping, danger = no ffmpeg. */
const tone = computed(() => {
  if (!isTauri() || !ffmpegChecked.value) return "off";
  if (!ffmpegReady.value) return "danger";
  if (isRunning.value || recName.value) return isStopping.value && isRunning.value ? "warning" : "accent";
  return "success";
});

const statusText = computed(() => {
  if (!isTauri()) return t("status.browserMode");
  if (!ffmpegChecked.value) return t("status.ffmpegChecking");
  if (!ffmpegReady.value) return t("status.ffmpegMissing");
  if (isRunning.value) {
    if (isStopping.value) return t("status.stopping");
    // Several tasks may run at once: name the one, or count them.
    return runningCount.value > 1
      ? t("status.runningMany", { count: runningCount.value })
      : t("status.running", { task: taskName(runningTasks.value[0]?.id ?? null) });
  }
  if (recName.value) return t("status.recording", { task: recName.value });
  return t("status.ready");
});

const versionShort = computed(() => shortFfmpegVersion(ffmpeg.status?.version ?? ""));

const sourceLabel = computed(() => {
  switch (ffmpeg.status?.source) {
    case "custom":
      return t("status.sourceCustom");
    case "bundled":
      return "FFmpegBin";
    default:
      return "PATH";
  }
});

const chipTitle = computed(() =>
  [
    ffmpeg.status?.banner ?? "",
    ffmpeg.status?.dir ?? "",
    ffmpeg.status?.error ?? "",
  ]
    .filter(Boolean)
    .join("\n"),
);
</script>

<template>
  <footer class="status-bar">
    <div class="side">
      <span class="dot" :class="tone"></span>
      <span class="item status-text">{{ statusText }}</span>
    </div>
    <div class="side">
      <button
        v-if="isTauri()"
        type="button"
        class="ffmpeg-chip"
        :class="{ danger: !ffmpegReady, busy: ffmpeg.loading }"
        :title="chipTitle"
        @click="ui.settingsOpen = true"
      >
        <Icon name="terminal" :size="13" />
        <span>{{ ffmpegReady ? `FFmpeg ${versionShort}` : t("status.ffmpegMissing") }}</span>
        <span v-if="ffmpegReady" class="chip-source">{{ sourceLabel }}</span>
      </button>
      <span v-if="version" class="divider"></span>
      <span v-if="version" class="item">v{{ version }}</span>
    </div>
  </footer>
</template>

<style scoped>
.status-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  height: 30px;
  padding: 0 14px;
  border-top: 1px solid var(--stroke);
  font-size: 11.5px;
  color: var(--text-secondary);
  background: var(--bg-card);
}

.side {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}

.item {
  white-space: nowrap;
}

.status-text {
  overflow: hidden;
  text-overflow: ellipsis;
}

.divider {
  width: 1px;
  height: 12px;
  background: var(--stroke-strong);
}

.dot {
  flex-shrink: 0;
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--text-tertiary);
}
.dot.success {
  background: var(--success);
}
.dot.accent {
  background: var(--accent);
  animation: dot-pulse 1.2s ease-in-out infinite;
}
.dot.warning {
  background: var(--warning);
}
.dot.danger {
  background: var(--danger);
}
@keyframes dot-pulse {
  50% {
    opacity: 0.35;
  }
}

/* Which ffmpeg build is in use; click opens the settings to change it. */
.ffmpeg-chip {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  max-width: 320px;
  height: 20px;
  padding: 0 8px;
  border: 1px solid var(--stroke);
  border-radius: 10px;
  background: var(--bg-subtle);
  color: var(--text-secondary);
  font-family: inherit;
  font-size: 11px;
  cursor: pointer;
  transition: background 0.15s ease;
}
.ffmpeg-chip:hover {
  background: var(--bg-hover);
  color: var(--text-primary);
}
.ffmpeg-chip.danger {
  color: var(--danger);
  border-color: rgba(196, 43, 28, 0.4);
}
.ffmpeg-chip.busy {
  opacity: 0.6;
}

.chip-source {
  padding-left: 6px;
  border-left: 1px solid var(--stroke-strong);
  color: var(--text-tertiary);
}
</style>
