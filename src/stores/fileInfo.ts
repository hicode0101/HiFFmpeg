/**
 * The "File info" tab: one selected media file and its ffprobe report.
 * Picking or dropping another file replaces the current one; a probe that
 * is overtaken by a newer selection is discarded via a request counter.
 */
import { reactive } from "vue";
import { i18n } from "@/lib/i18n";
import type { RawProbe } from "@/lib/fileinfo";
import { api, isTauri } from "@/lib/tauri";

export const fileInfo = reactive({
  path: "",
  loading: false,
  /** Localized error text; empty when the report loaded. */
  error: "",
  report: null as RawProbe | null,
});

let request = 0;

const t = (key: string, params?: Record<string, unknown>): string =>
  i18n.global.t(key, params ?? {});

/** ffprobe the given file and show its report in the tab. */
export async function inspectFile(path: string): Promise<void> {
  const token = ++request;
  fileInfo.path = path;
  fileInfo.report = null;
  fileInfo.error = "";
  if (!isTauri()) {
    fileInfo.loading = false;
    fileInfo.error = t("fileInfo.browserOnly");
    return;
  }
  fileInfo.loading = true;
  try {
    const report = await api.probeMedia(path);
    if (token !== request) return;
    if (!report || typeof report !== "object") throw new Error("empty ffprobe report");
    fileInfo.report = report as RawProbe;
  } catch (e) {
    if (token !== request) return;
    const reason = typeof e === "string" ? e : e instanceof Error ? e.message : String(e);
    fileInfo.error = t("fileInfo.loadFailed", { reason });
  } finally {
    if (token === request) fileInfo.loading = false;
  }
}

/** Clear the selected file (back to the empty drop zone). */
export function clearFileInfo(): void {
  request++;
  fileInfo.path = "";
  fileInfo.loading = false;
  fileInfo.error = "";
  fileInfo.report = null;
}
