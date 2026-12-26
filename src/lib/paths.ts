/**
 * Path helpers for Windows-style paths that also tolerate forward slashes.
 * Paths are never canonicalized (ffmpeg takes them as the OS hands them over).
 */

/** Split a path into folder, base name and lower-case extension (no dot). */
export function splitPath(p: string): { dir: string; name: string; ext: string } {
  // Strip trailing separators but keep a bare drive root ("D:\") intact.
  const trimmed = p.replace(/[\\/]+$/, "");
  const idx = Math.max(trimmed.lastIndexOf("\\"), trimmed.lastIndexOf("/"));
  const file = idx >= 0 ? trimmed.slice(idx + 1) : trimmed;
  const dir = idx > 0 ? trimmed.slice(0, idx) : idx === 0 ? trimmed.slice(0, 1) : "";
  const dot = file.lastIndexOf(".");
  // A leading dot (".gitignore") is part of the name, not an extension.
  const name = dot > 0 ? file.slice(0, dot) : file;
  const ext = dot > 0 ? file.slice(dot + 1).toLowerCase() : "";
  return { dir, name, ext };
}

/** Last segment of a path, including its extension. */
export function baseName(p: string): string {
  const { name, ext } = splitPath(p);
  return ext ? `${name}.${ext}` : name;
}

/** Join with the separator style the folder already uses. */
export function joinPath(dir: string, name: string): string {
  if (!dir) return name;
  if (/[\\/]$/.test(dir)) return dir + name;
  const sep = dir.includes("/") && !dir.includes("\\") ? "/" : "\\";
  return dir + sep + name;
}

/** Compare two paths ignoring case and separator style. */
export function samePath(a: string, b: string): boolean {
  return a.replace(/\\/g, "/").toLowerCase() === b.replace(/\\/g, "/").toLowerCase();
}

/** Strip characters Windows forbids in file names. */
export function safeFileName(name: string): string {
  const cleaned = name.replace(/[\\/:*?"<>|]+/g, "_").replace(/\s+/g, " ").trim();
  return cleaned || "output";
}

/** Derive a file name from a stream URL (last path segment, no query). */
export function urlToName(url: string): string {
  const match = /^[a-z][a-z0-9+.-]*:\/\/[^/]+\/([^?#]+)/i.exec(url.trim());
  const last = match ? match[1].replace(/\/+$/, "").split("/").pop() ?? "" : "";
  const { name } = splitPath(last);
  return safeFileName(name || "stream");
}
