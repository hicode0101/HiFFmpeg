/**
 * Time helpers. ffmpeg accepts `[-][HH:]MM:SS[.m...]` or plain seconds;
 * the UI standardizes on `HH:MM:SS` and that is what gets generated.
 */

/** Parse `HH:MM:SS.ms`, `MM:SS.ms` or plain seconds. Null when invalid. */
export function parseTime(value: string): number | null {
  const text = value.trim();
  if (!text) return null;
  if (/^\d+(\.\d+)?$/.test(text)) return Number.parseFloat(text);
  const parts = text.split(":");
  if (parts.length > 3) return null;
  let total = 0;
  for (const part of parts) {
    if (!/^\d{1,3}(\.\d+)?$/.test(part)) return null;
    total = total * 60 + Number.parseFloat(part);
  }
  return total;
}

function pad(n: number, width: number): string {
  return String(n).padStart(width, "0");
}

/**
 * Seconds -> `HH:MM:SS` for the generated commands. With `precise` the
 * fraction of a second is kept (`00:00:01.5`), dropped for display values.
 */
export function formatClock(seconds: number, precise = true): string {
  const totalMs = Math.max(0, Math.round(seconds * 1000));
  const ms = totalMs % 1000;
  const total = (totalMs - ms) / 1000;
  const base = `${pad(Math.floor(total / 3600), 2)}:${pad(Math.floor((total % 3600) / 60), 2)}:${pad(total % 60, 2)}`;
  if (!precise || ms === 0) return base;
  return `${base}.${String(ms).padStart(3, "0").replace(/0+$/, "")}`;
}

/** Seconds -> `H:MM:SS` or `M:SS` for compact display. */
export function formatDuration(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds)) return "--:--";
  const total = Math.max(0, Math.round(seconds));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return h > 0 ? `${h}:${pad(m, 2)}:${pad(s, 2)}` : `${m}:${pad(s, 2)}`;
}

/** Bytes -> human readable size. */
export function formatSize(bytes: number): string {
  if (!bytes) return "";
  const units = ["B", "KB", "MB", "GB", "TB"];
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const value = bytes / 1024 ** i;
  return `${value >= 100 || i === 0 ? Math.round(value) : value.toFixed(1)} ${units[i]}`;
}

/** bits per second -> human readable bitrate. */
export function formatBitrate(bps: number | null): string {
  if (!bps) return "";
  return bps >= 1_000_000 ? `${(bps / 1_000_000).toFixed(1)} Mbps` : `${Math.round(bps / 1000)} kbps`;
}

/** `30000/1001` -> 29.97 */
export function parseRate(rate: string | undefined): number | null {
  if (!rate) return null;
  const [num, den] = rate.split("/").map(Number);
  if (!Number.isFinite(num)) return null;
  return den && Number.isFinite(den) ? num / den : num;
}
