/**
 * Keyboard shortcuts for the start / stop actions, configured in the
 * settings dialog.
 *
 * A shortcut is a canonical accelerator string such as "Ctrl+Shift+Enter":
 * the held modifiers in a fixed order (Ctrl, Alt, Shift, Meta) followed by
 * one key. "" means "not set". Matching goes by `KeyboardEvent.code`, so a
 * binding follows the physical key rather than the keyboard layout, and the
 * modifiers must match exactly (Ctrl+Shift+Enter is not Ctrl+Enter).
 */

export interface ParsedHotkey {
  ctrl: boolean;
  alt: boolean;
  shift: boolean;
  meta: boolean;
  /** Key token, e.g. "Enter", "Q", "F5". */
  key: string;
}

type ModifierState = Pick<KeyboardEvent, "code" | "ctrlKey" | "altKey" | "shiftKey" | "metaKey">;

/**
 * Which action a shortcut triggers. `start` / `stop` are queue-only (they
 * act on the tasks in the task list); `recStart` / `recStop` drive the
 * screen recording on its own tab.
 */
export type HotkeyAction = "start" | "stop" | "recStart" | "recStop";

/** The app-wide defaults; mirrored by `AppConfig::default()` in config.rs. */
export const DEFAULT_HOTKEYS: Record<HotkeyAction, string> = {
  start: "Ctrl+Enter",
  stop: "Ctrl+Q",
  // "Ctrl+Shift+R" is reserved by the webview (hard reload), so the R/S
  // mnemonic rides on Alt instead.
  recStart: "Ctrl+Alt+R",
  recStop: "Ctrl+Alt+S",
};

/** `code` of the keys that only modify: a capture keeps waiting for the main key. */
export const MODIFIER_CODES: ReadonlySet<string> = new Set([
  "ControlLeft",
  "ControlRight",
  "ShiftLeft",
  "ShiftRight",
  "AltLeft",
  "AltRight",
  "MetaLeft",
  "MetaRight",
]);

/** `KeyboardEvent.code` of every key whose token is not simply its letter or digit. */
const KEY_NAMES: Record<string, string> = {
  Escape: "Esc",
  Enter: "Enter",
  Space: "Space",
  Tab: "Tab",
  Backspace: "Backspace",
  Delete: "Delete",
  Insert: "Insert",
  ArrowUp: "Up",
  ArrowDown: "Down",
  ArrowLeft: "Left",
  ArrowRight: "Right",
  Home: "Home",
  End: "End",
  PageUp: "PageUp",
  PageDown: "PageDown",
  Minus: "-",
  Equal: "=",
  Semicolon: ";",
  Comma: ",",
  Period: ".",
  Slash: "/",
  Backquote: "`",
  BracketLeft: "[",
  BracketRight: "]",
  Backslash: "\\",
  Quote: "'",
  NumpadEnter: "NumEnter",
  NumpadAdd: "NumAdd",
  NumpadSubtract: "NumSubtract",
  NumpadMultiply: "NumMultiply",
  NumpadDivide: "NumDivide",
  NumpadDecimal: "NumDecimal",
  PrintScreen: "PrtScn",
  Pause: "Pause",
};

/** Spellings accepted from a stored accelerator besides the tokens above. */
const KEY_ALIASES: Record<string, string> = {
  esc: "Esc",
  escape: "Esc",
  arrowup: "Up",
  arrowdown: "Down",
  arrowleft: "Left",
  arrowright: "Right",
  return: "Enter",
  spacebar: "Space",
};

const MODIFIER_ALIASES: Record<string, "ctrl" | "alt" | "shift" | "meta"> = {
  ctrl: "ctrl",
  control: "ctrl",
  alt: "alt",
  option: "alt",
  shift: "shift",
  meta: "meta",
  cmd: "meta",
  command: "meta",
  win: "meta",
  super: "meta",
};

/**
 * Combos the webview or its text fields own. Binding them would break
 * editing (copy, select all…) or the page itself (reload, zoom, devtools).
 */
const RESERVED = new Set([
  "Ctrl+A",
  "Ctrl+C",
  "Ctrl+V",
  "Ctrl+X",
  "Ctrl+Z",
  "Ctrl+Y",
  "Ctrl+F",
  "Ctrl+P",
  "Ctrl+R",
  "Ctrl+Shift+R",
  "Ctrl+F5",
  "Ctrl+Shift+I",
  "Ctrl+Shift+J",
  "Ctrl+Shift+C",
  "Ctrl+=",
  "Ctrl+Shift+=",
  "Ctrl+-",
  "Ctrl+0",
  "Ctrl+Space",
  "F5",
  "F11",
  "F12",
]);

/** The only keys that may act as a shortcut without Ctrl / Alt / Meta. */
const BARE_KEY = /^(?:Esc|F\d{1,2})$/;

function keyFromCode(code: string): string | null {
  if (KEY_NAMES[code]) return KEY_NAMES[code];
  const letter = /^Key([A-Z])$/.exec(code);
  if (letter) return letter[1];
  const digit = /^(Digit|Numpad)(\d)$/.exec(code);
  if (digit) return (digit[1] === "Numpad" ? "Num" : "") + digit[2];
  return /^F([1-9]|1\d|2[0-4])$/.test(code) ? code : null;
}

function keyFromToken(token: string): string | null {
  const lower = token.toLowerCase();
  if (KEY_ALIASES[lower]) return KEY_ALIASES[lower];
  for (const name of Object.values(KEY_NAMES)) {
    if (name.toLowerCase() === lower) return name;
  }
  if (/^[a-z]$/.test(lower)) return lower.toUpperCase();
  const fn = /^f([1-9]|1\d|2[0-4])$/.exec(lower);
  if (fn) return `F${Number(fn[1])}`;
  const numpad = /^(?:num|numpad)(\d)$/.exec(lower);
  if (numpad) return `Num${numpad[1]}`;
  return /^\d$/.test(lower) ? lower : null;
}

function modifierList(m: { ctrl: boolean; alt: boolean; shift: boolean; meta: boolean }): string[] {
  const parts: string[] = [];
  if (m.ctrl) parts.push("Ctrl");
  if (m.alt) parts.push("Alt");
  if (m.shift) parts.push("Shift");
  if (m.meta) parts.push("Meta");
  return parts;
}

/** The modifiers currently held, in canonical order. */
export function heldModifiers(e: ModifierState): string[] {
  return modifierList({ ctrl: e.ctrlKey, alt: e.altKey, shift: e.shiftKey, meta: e.metaKey });
}

/** The canonical string of a shortcut: "Ctrl+Shift+Enter". */
export function formatHotkey(parsed: ParsedHotkey): string {
  return [...modifierList(parsed), parsed.key].join("+");
}

/** Split an accelerator string into modifiers and key; null unless it names exactly one key. */
export function parseHotkey(value: string): ParsedHotkey | null {
  const parsed: ParsedHotkey = { ctrl: false, alt: false, shift: false, meta: false, key: "" };
  for (const part of value.split("+")) {
    const token = part.trim();
    const modifier = MODIFIER_ALIASES[token.toLowerCase()];
    if (modifier) {
      if (parsed[modifier]) return null;
      parsed[modifier] = true;
      continue;
    }
    if (parsed.key) return null;
    parsed.key = keyFromToken(token) ?? "";
    if (!parsed.key) return null;
  }
  return parsed.key ? parsed : null;
}

export type HotkeyCheck = "ok" | "reserved" | "invalid";

function checkParsed(parsed: ParsedHotkey): HotkeyCheck {
  // A bare key has to be Esc or a function key: anything else is typing or
  // keyboard navigation and would fire while the user edits a field.
  if (!(parsed.ctrl || parsed.alt || parsed.meta) && !BARE_KEY.test(parsed.key)) return "invalid";
  return RESERVED.has(formatHotkey(parsed)) ? "reserved" : "ok";
}

/** Whether a captured combo can be bound, and if not, why. */
export function checkHotkey(value: string): HotkeyCheck {
  const parsed = parseHotkey(value);
  return parsed ? checkParsed(parsed) : "invalid";
}

/** Canonical form of a stored accelerator; "" when it cannot be bound. */
export function normalizeHotkey(value: unknown): string {
  if (typeof value !== "string") return "";
  const parsed = parseHotkey(value.trim());
  return parsed && checkParsed(parsed) === "ok" ? formatHotkey(parsed) : "";
}

/** Meta reads as Cmd on macOS and Win elsewhere, as on the keycaps. */
export function modifierLabel(token: string): string {
  if (token !== "Meta") return token;
  return /Mac|iPhone|iPad/.test(navigator.userAgent) ? "Cmd" : "Win";
}

/** A canonical shortcut for menus and tooltips; tokens are joined by "+". */
export function hotkeyLabel(value: string): string {
  return value
    .split("+")
    .filter(Boolean)
    .map(modifierLabel)
    .join("+");
}

/** The shortcut this keydown means; "" while only a modifier is held or the key has no name. */
export function hotkeyFromEvent(e: ModifierState): string {
  const key = keyFromCode(e.code);
  if (!key) return "";
  return formatHotkey({ ctrl: e.ctrlKey, alt: e.altKey, shift: e.shiftKey, meta: e.metaKey, key });
}

/** True when the keydown is exactly this shortcut. */
export function matchesHotkey(e: ModifierState, value: string): boolean {
  return value !== "" && hotkeyFromEvent(e) === value;
}

/**
 * The same accelerator in the spelling the global-shortcut plugin parses
 * (the global-hotkey crate): modifiers + one key, case-insensitive, where
 * only "Meta" → "Super" and "PrtScn" → "PrintScreen" differ from ours.
 * "" when there is nothing to register: shortcuts without Ctrl / Alt /
 * Meta (Esc, F-keys) stay window-local on purpose — binding them
 * system-wide would hijack keys other applications own.
 */
export function toGlobalAccelerator(value: string): string {
  const parsed = parseHotkey(value);
  if (!parsed || !(parsed.ctrl || parsed.alt || parsed.meta)) return "";
  const modifiers = modifierList(parsed).map((m) => (m === "Meta" ? "Super" : m));
  const key = parsed.key === "PrtScn" ? "PrintScreen" : parsed.key;
  return [...modifiers, key].join("+");
}
