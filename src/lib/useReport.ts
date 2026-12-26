import { useMessage } from "naive-ui";
import { useI18n } from "vue-i18n";
import type { AddResult, RunSummary } from "@/stores/tasks";

/**
 * Toast wording for the task flows, shared by the menu bar, the tab bar and
 * the dialogs. Semantics follow the scaffold rule: success = green, notice =
 * blue, failure = red, warning = yellow.
 */
export function useReport() {
  const { t } = useI18n();
  const message = useMessage();

  /** Tasks were queued. */
  function added(count: number): void {
    if (count) message.success(t("messages.added", { count }));
  }

  /** Some dropped, picked or staged paths do not fit the task type. */
  function ignored(result: AddResult): void {
    if (result.ignored) message.warning(t("messages.ignored", { count: result.ignored }));
  }

  /** A run of the queue finished. */
  function batch(summary: RunSummary): void {
    if (!summary.done && !summary.failed && !summary.stopped) return;
    const params = { done: summary.done, failed: summary.failed, stopped: summary.stopped };
    if (summary.failed && !summary.done && !summary.stopped) {
      message.error(t("messages.batchFailed", { count: summary.failed }));
    } else if (summary.stopped) {
      // A run the user stopped says so: "0 succeeded, 0 failed" would read as a fault.
      message.success(t("messages.batchDoneStopped", params));
    } else {
      message.success(t("messages.batchDone", params));
    }
  }

  /** An immediate action succeeded / failed. */
  function ok(key: string, params?: Record<string, unknown>): void {
    message.success(t(key, params ?? {}));
  }

  function fail(key: string, params?: Record<string, unknown>): void {
    message.error(t(key, params ?? {}));
  }

  /** A success whose message is already worded (e.g. a finished recording). */
  function successText(text: string): void {
    message.success(text);
  }

  /** A failure whose message is already worded (e.g. a parameter error). */
  function error(text: string): void {
    message.error(text);
  }

  /** A warning whose message is already worded. */
  function warnText(text: string): void {
    message.warning(text);
  }

  /** A warning the user should notice (e.g. browser mode). */
  function warn(key: string, params?: Record<string, unknown>): void {
    message.warning(t(key, params ?? {}));
  }

  return { added, ignored, batch, ok, fail, successText, error, warnText, warn };
}
