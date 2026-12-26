<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import { NButton } from "naive-ui";
import { useI18n } from "vue-i18n";
import { ui } from "@/stores/ui";
import { api, isTauri, openExternal } from "@/lib/tauri";
import {
  APP_AUTHOR,
  APP_FFMPEG_SITE,
  APP_HOMEPAGE,
} from "@/lib/appInfo";
import { ffmpeg } from "@/stores/ffmpeg";
import DialogCard from "./DialogCard.vue";

const { t } = useI18n();
const version = ref("");

onMounted(async () => {
  try {
    version.value = await api.appVersion();
  } catch {
    // Running outside Tauri (e.g. plain browser) — leave the version empty.
  }
});

/** FFmpeg build in use (the About row shows the full version string). */
const ffmpegVersion = computed(() => {
  if (!isTauri()) return "";
  return ffmpeg.status?.version ?? "";
});

function openHomepage(): void {
  void openExternal(APP_HOMEPAGE);
}

function openFfmpegSite(): void {
  void openExternal(APP_FFMPEG_SITE);
}
</script>

<template>
  <DialogCard
    v-model:open="ui.aboutOpen"
    :title="t('about.title')"
    :aria-label="t('about.title')"
    :close-label="t('settings.close')"
    :draggable="false"
    :resizable="false"
  >
    <div class="about-body">
      <svg class="about-logo" viewBox="0 0 24 24" width="76" height="76" aria-hidden="true">
        <rect x="1.5" y="1.5" width="21" height="21" rx="5" fill="var(--accent)" />
        <path d="M6.2 7v10l8.2-5z" fill="var(--accent-text)" />
        <rect x="16.6" y="9.6" width="1.9" height="4.8" rx="0.95" fill="var(--accent-text)" />
      </svg>

      <div class="about-name">{{ t("app.name") }}</div>
      <div class="about-version">{{ version ? `v${version}` : "-" }}</div>
      <p class="about-desc">{{ t("about.desc") }}</p>

      <div class="about-meta">
        <div class="about-row">
          <span class="about-label">{{ t("about.ffmpeg") }}</span>
          <a href="#" class="about-link" @click.prevent="openFfmpegSite">{{ ffmpegVersion || APP_FFMPEG_SITE }}</a>
        </div>
        <div class="about-row">
          <span class="about-label">{{ t("about.homepage") }}</span>
          <a href="#" class="about-link" @click.prevent="openHomepage">{{ APP_HOMEPAGE }}</a>
        </div>
        <div class="about-row">
          <span class="about-label">{{ t("about.author") }}</span>
          <span>{{ APP_AUTHOR }}</span>
        </div>
      </div>
    </div>

    <template #footer>
      <NButton type="primary" @click="ui.aboutOpen = false">
        {{ t("settings.close") }}
      </NButton>
    </template>
  </DialogCard>
</template>

<style scoped>
.about-body {
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: 14px 0 28px;
  text-align: center;
}

.about-logo {
  border-radius: 16px;
  margin-bottom: 16px;
}

.about-name {
  font-size: 22px;
  font-weight: 700;
  line-height: 1.3;
}

.about-version {
  margin-top: 6px;
  font-size: 14px;
  font-weight: 600;
  letter-spacing: 2px;
  color: var(--accent);
  font-variant-numeric: tabular-nums;
}

.about-desc {
  margin: 10px 0 14px;
  font-size: 13.5px;
  color: var(--text-secondary);
  line-height: 1.6;
}

/* Label/value rows stay left-aligned inside the centered column */
.about-meta {
  width: fit-content;
  max-width: 100%;
  text-align: left;
  font-size: 13.5px;
}

.about-row {
  display: flex;
  gap: 4px;
  margin-top: 6px;
}

.about-label {
  flex-shrink: 0;
  color: var(--text-secondary);
}

.about-link {
  color: var(--accent);
  text-decoration: none;
  word-break: break-all;
}
.about-link:hover {
  text-decoration: underline;
}
</style>
