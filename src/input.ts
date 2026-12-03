import { isKeyRelease, matchesKey, Key, parseKey } from "@earendil-works/pi-tui";

export type BrowserInput = { kind: "press"; key: string } | { kind: "text"; text: string };
export type TranslatedInput = BrowserInput | { kind: "cancel" } | { kind: "ignore" };

const keys: Record<string, string> = {
  escape: "Escape",
  esc: "Escape",
  enter: "Enter",
  return: "Enter",
  tab: "Tab",
  backspace: "Backspace",
  delete: "Delete",
  insert: "Insert",
  space: "Space",
  up: "ArrowUp",
  down: "ArrowDown",
  left: "ArrowLeft",
  right: "ArrowRight",
  home: "Home",
  end: "End",
  pageUp: "PageUp",
  pageDown: "PageDown",
  pageup: "PageUp",
  pagedown: "PageDown",
};
const modifiers: Record<string, string> = { ctrl: "Control", alt: "Alt", shift: "Shift", super: "Meta", meta: "Meta" };

export function translateInput(data: string): TranslatedInput {
  if (isKeyRelease(data)) return { kind: "ignore" };
  if (matchesKey(data, Key.ctrl("q"))) return { kind: "cancel" };
  if (data.startsWith("\x1b[200~") && data.endsWith("\x1b[201~")) {
    return { kind: "text", text: data.slice(6, -6) };
  }
  // Printable characters should produce browser keydown/keypress/keyup events.
  // A literal '+' must not be interpreted as a modifier separator.
  if (data.length === 1 && data >= " " && data <= "~") return { kind: "press", key: data };
  const parsed = parseKey(data);
  if (parsed) {
    const parts = parsed.split("+");
    const key = parts.pop()!;
    const browserKey = keys[key] ?? (/^f\d{1,2}$/i.test(key) ? key.toUpperCase() : key);
    // oxlint-disable-next-line eslint/no-control-regex -- terminal input is deliberately classified byte by byte
    if (!parts.length && /[^\x00-\x7f]/.test(browserKey)) return { kind: "text", text: browserKey };
    if (!browserKey || parts.some((part) => !modifiers[part])) return { kind: "ignore" };
    return { kind: "press", key: [...parts.map((part) => modifiers[part]), browserKey].join("+") };
  }
  // Unicode/IME and ordinary pasted text use Chromium's text input path. Never
  // pass unknown terminal escape/control sequences into the document.
  // oxlint-disable-next-line eslint/no-control-regex -- rejects terminal escape sequences before they reach the document
  if (data && !/[\x00-\x1f\x7f-\x9f]/.test(data)) return { kind: "text", text: data };
  return { kind: "ignore" };
}
