/**
 * Argument helpers for the generated ffmpeg command lines.
 * Arguments are always passed as an argv array (no shell), so the quoting
 * here only matters for the human-readable preview and for filter strings.
 */

/** Quote one argument the way a Windows shell shows it (for display only). */
export function quoteArg(arg: string): string {
  if (arg === "") return '""';
  if (/[\s"]/.test(arg)) return `"${arg.replace(/"/g, '\\"')}"`;
  return arg;
}

/** Render an argv array as a command line for the preview / clipboard. */
export function formatCommandLine(exe: string, args: string[]): string {
  return [exe, ...args].map(quoteArg).join(" ");
}

/**
 * The argv actually handed to ffmpeg: the preset's options behind the global
 * `-hide_banner`. The banner (version, build, configuration, library list)
 * is noise in the console and its version is already in the status bar.
 */
export function withGlobalArgs(args: string[]): string[] {
  return ["-hide_banner", ...args];
}

/** Split a free-text argument box into tokens; double quotes group words. */
export function tokenize(input: string): string[] {
  const out: string[] = [];
  let current = "";
  let quoted = false;
  for (const ch of input) {
    if (ch === '"') {
      quoted = !quoted;
      continue;
    }
    if (!quoted && /\s/.test(ch)) {
      if (current) out.push(current);
      current = "";
      continue;
    }
    current += ch;
  }
  if (current) out.push(current);
  return out;
}

/**
 * Escape text for a filter option value such as drawtext `text=`.
 *
 * ffmpeg parses a filtergraph in two passes (see "Notes on filtergraph
 * escaping" in ffmpeg-filters): the graph reader first unescapes `\` and
 * unquotes `'` while splitting on `,;[]`, then each option value is split
 * on `:` and unescaped again. A value must therefore be escaped twice.
 */
export function escapeFilterText(text: string): string {
  // Option level: protect the separators and the escaping characters.
  const once = text.replace(/([\\': ])/g, "\\$1");
  // Graph level: protect the filter separators and the escaping characters.
  return once.replace(/([\\',;[\]])/g, "\\$1");
}

/** Same for a Windows path used inside a filter (e.g. drawtext fontfile). */
export function escapeFilterPath(path: string): string {
  return escapeFilterText(path.replace(/\\/g, "/"));
}
