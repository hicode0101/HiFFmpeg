import { reactive } from "vue";
import type { LogKind } from "@/lib/tauri";

/** cmd = the command line run, success = a finished task, system = tool chatter. */
export type ConsoleKind = LogKind | "cmd" | "success" | "system";

export interface LogEntry {
  seq: number;
  /** Task the line belongs to; null for tool-level messages. */
  taskId: string | null;
  time: number;
  /** Pre-rendered HH:MM:SS of `time`. */
  stamp: string;
  kind: ConsoleKind;
  text: string;
}

/** Lines kept in memory; older ones are dropped. */
const MAX_ENTRIES = 5000;

export const consoleState = reactive({
  entries: [] as LogEntry[],
  autoScroll: true,
  showProgress: true,
  /** "all" or a task id. */
  filterTaskId: "all" as string,
});

let seq = 0;

function stampOf(time: number): string {
  const d = new Date(time);
  const pad = (n: number, w = 2) => String(n).padStart(w, "0");
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

/**
 * Append a console line. Progress lines behave like a terminal's `\r`:
 * a new one replaces the previous progress line of the same task instead of
 * growing the buffer, so a long encode stays cheap to render.
 */
export function pushLog(taskId: string | null, kind: ConsoleKind, text: string): void {
  const entries = consoleState.entries;
  if (kind === "progress") {
    if (!consoleState.showProgress) return;
    const last = entries[entries.length - 1];
    if (last && last.kind === "progress" && last.taskId === taskId) {
      last.text = text;
      last.time = Date.now();
      last.stamp = stampOf(last.time);
      return;
    }
  }
  const time = Date.now();
  entries.push({ seq: ++seq, taskId, time, stamp: stampOf(time), kind, text });
  if (entries.length > MAX_ENTRIES) entries.splice(0, entries.length - MAX_ENTRIES);
}

export function clearLog(): void {
  consoleState.entries.length = 0;
}

/** Plain-text rendering of the given lines (clipboard, log file). */
export function formatLogText(entries: LogEntry[], taskName: (id: string | null) => string): string {
  return entries
    .map((e) => {
      const tag = e.taskId ? ` [${taskName(e.taskId)}]` : "";
      return `[${e.stamp}]${tag} ${e.text}`;
    })
    .join("\n");
}
