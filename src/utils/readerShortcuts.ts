export type ReaderToolId =
  | "select" | "highlight" | "underline" | "bracket" | "tick" | "square"
  | "arrow" | "optional-arrow" | "star" | "memorise" | "text" | "area";

export type ReaderShortcutMap = Record<ReaderToolId, string>;

export const READER_TOOL_IDS: readonly ReaderToolId[] = [
  "select", "highlight", "underline", "bracket", "tick", "square",
  "arrow", "optional-arrow", "star", "memorise", "text", "area"
];

export const DEFAULT_READER_SHORTCUTS: ReaderShortcutMap = {
  select: "V",
  highlight: "H",
  underline: "U",
  bracket: "B",
  tick: "Shift+1",
  square: "Shift+2",
  arrow: "Shift+3",
  "optional-arrow": "Shift+4",
  star: "Shift+5",
  memorise: "Shift+6",
  text: "T",
  area: "A"
};

const STORAGE_KEY = "shihab:reader-shortcuts:v1";
const RESERVED_SHORTCUTS = new Set([
  "Alt+F4", "Alt+Tab", "Ctrl+F", "Ctrl+L", "Ctrl+N", "Ctrl+O", "Ctrl+P",
  "Ctrl+K", "Ctrl+R", "Ctrl+S", "Ctrl+T", "Ctrl+W", "Ctrl+Z", "Ctrl+Y", "Ctrl+Shift+Z", "Ctrl+Shift+Esc", "Ctrl+Shift+C", "F5",
  "Ctrl+Shift+I", "Ctrl+Shift+J", "Ctrl+Shift+N",
  "Ctrl+Plus", "Ctrl+Minus", "Ctrl+0", "Ctrl+Shift+0"
]);

export function normalizeShortcutEvent(event: Pick<KeyboardEvent,
  "key" | "code" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey"
>): string | null {
  const key = event.key;
  if (!key || ["Control", "Shift", "Alt", "Meta", "Dead", "Unidentified"].includes(key)) return null;
  const parts: string[] = [];
  if (event.ctrlKey || event.metaKey) parts.push("Ctrl");
  if (event.altKey) parts.push("Alt");
  if (event.shiftKey) parts.push("Shift");

  let base = key;
  if (/^Digit[0-9]$/.test(event.code)) base = event.code.slice(5);
  else if (/^Numpad[0-9]$/.test(event.code)) base = event.code.slice(6);
  else if (key.length === 1) base = key.toLocaleUpperCase();
  else if (key === " ") base = "Space";
  else base = key;

  if (["Escape", "Backspace", "Delete", "Tab", "Enter", "Space"].includes(base)) return null;
  if (base.length === 1 && !/[A-Z0-9]/.test(base)) return null;
  parts.push(base);
  return parts.join("+");
}

export function validateReaderShortcut(
  shortcut: string,
  bindings: ReaderShortcutMap,
  replacing: ReaderToolId
): string | null {
  if (!shortcut) return "Choose a key combination.";
  if (RESERVED_SHORTCUTS.has(shortcut)) return "That shortcut is reserved by Windows or the application.";
  const duplicate = READER_TOOL_IDS.find(id => id !== replacing && bindings[id] === shortcut);
  if (duplicate) return "That shortcut is already assigned to another PDF tool.";
  return null;
}

export function findReaderToolForShortcut(
  shortcut: string | null,
  bindings: ReaderShortcutMap
): ReaderToolId | null {
  if (!shortcut) return null;
  return READER_TOOL_IDS.find(id => bindings[id] === shortcut) ?? null;
}

export function loadReaderShortcuts(): ReaderShortcutMap {
  try {
    const raw = globalThis.localStorage?.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_READER_SHORTCUTS };
    const saved = JSON.parse(raw) as Partial<ReaderShortcutMap>;
    const result = { ...DEFAULT_READER_SHORTCUTS };
    for (const id of READER_TOOL_IDS) {
      const candidate = saved[id];
      if (typeof candidate === "string" && candidate.length <= 32) result[id] = candidate;
    }
    // Repair invalid or duplicate imported preferences instead of loading an
    // unusable key map.
    const accepted = { ...DEFAULT_READER_SHORTCUTS };
    for (const id of READER_TOOL_IDS) {
      const candidate = result[id];
      if (!validateReaderShortcut(candidate, accepted, id)) accepted[id] = candidate;
    }
    return accepted;
  } catch {
    return { ...DEFAULT_READER_SHORTCUTS };
  }
}

export function saveReaderShortcuts(bindings: ReaderShortcutMap): void {
  try {
    globalThis.localStorage?.setItem(STORAGE_KEY, JSON.stringify(bindings));
  } catch {
    // Preferences are optional; a storage failure must not break PDF reading.
  }
}
