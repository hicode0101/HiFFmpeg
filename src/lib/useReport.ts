import { useMessage } from "naive-ui";
import { useI18n } from "vue-i18n";
import type { AddResult, RunSummary } from "@/stores/tasks";

/**
 * Toast wording for the task flows, shared by the menu bar and the panels.
 * Semantics follow the scaffold rule: success = green, notice = blue,
 * failure = red, warning = yellow.
 */
export function useReport() {
  const { t } = useI18n();
  const message = useMessage();

  /** Files were dropped or picked. */
  function added(result: AddResult): void {
    if (result.added) message.success(t("messages.added", { count: result.added }));
    if (result.ignored) message.warning(t("messages.ignored", { count: result.ignored }));
  }

  /** A queue run finished. */
  function batch(summary: RunSummary): void {
    if (!summary.done && !summary.failed && !summary.stopped) return;
    if (summary.failed && !summary.done && !summary.stopped) {
      message.error(t("messages.batchFailed", { count: summary.failed }));
    } else {
      message.success(t("messages.batchDone", { done: summary.done, failed: summary.failed }));
    }
  }

  /** An immediate action succeeded / failed. */
  function ok(key: string, params?: Record<string, unknown>): void {
    message.success(t(key, params ?? {}));
  }

  function fail(key: string, params?: Record<string, unknown>): void {
    message.error(t(key, params ?? {}));
  }

  /** A warning the user should notice (e.g. browser mode). */
  function warn(key: string, params?: Record<string, unknown>): void {
    message.warning(t(key, params ?? {}));
  }

  return { added, batch, ok, fail, warn };
}
