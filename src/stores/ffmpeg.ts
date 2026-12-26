import { computed, reactive } from "vue";
import { api, isTauri, type FfmpegStatus } from "@/lib/tauri";

/** Which ffmpeg build the tool found, refreshed on start and on demand. */
export const ffmpeg = reactive({
  status: null as FfmpegStatus | null,
  loading: false,
  loaded: false,
});

/**
 * Short form of an ffmpeg version string for the compact chips:
 * `n8.1.4-49-gaa9f7a5289-20261225` -> `n8.1.4`, while build flavors are
 * kept (`8.1.1-essentials_build-www.gyan.dev` -> `8.1.1-essentials_build`).
 */
export function shortFfmpegVersion(version: string): string {
  const parts = version.split("-");
  return parts.length > 1 && !/^\d+$/.test(parts[1]) ? `${parts[0]}-${parts[1]}` : parts[0];
}

/** True when a runnable ffmpeg (with a readable version) was found. */
export const ffmpegReady = computed(
  () => !!ffmpeg.status && !ffmpeg.status.error && !!ffmpeg.status.version,
);

/** False only until the first detection finished (so "not found" is never shown prematurely). */
export const ffmpegChecked = computed(() => ffmpeg.loaded);

export async function refreshFfmpeg(): Promise<FfmpegStatus | null> {
  ffmpeg.loading = true;
  try {
    ffmpeg.status = isTauri() ? await api.ffmpegStatus() : null;
  } catch {
    ffmpeg.status = null;
  } finally {
    ffmpeg.loading = false;
    ffmpeg.loaded = true;
  }
  return ffmpeg.status;
}
