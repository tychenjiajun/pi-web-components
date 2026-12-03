import assert from "node:assert/strict";
import test from "node:test";
import { translateInput } from "../src/input.js";

const cases: Array<[string, string]> = [
  ["\x1b[A", "ArrowUp"],
  ["\x1b[B", "ArrowDown"],
  ["\x1b[C", "ArrowRight"],
  ["\x1b[D", "ArrowLeft"],
  ["\r", "Enter"],
  ["\t", "Tab"],
  ["\x1b[Z", "Shift+Tab"],
  ["\x7f", "Backspace"],
  ["\x1b", "Escape"],
  ["a", "a"],
  ["A", "A"],
  ["+", "+"],
  [" ", " "],
  ["\x01", "Control+a"],
];
for (const [terminal, key] of cases)
  test("terminal input → " + key, () => {
    assert.deepEqual(translateInput(terminal), { kind: "press", key });
  });
test("Ctrl+Q is reserved for closing, Escape is sent to the app", () =>
  assert.deepEqual(translateInput("\x11"), { kind: "cancel" }));
test("bracketed paste and Unicode text are forwarded without terminal escapes", () => {
  assert.deepEqual(translateInput("\x1b[200~hello\n中文\x1b[201~"), { kind: "text", text: "hello\n中文" });
  assert.deepEqual(translateInput("中文"), { kind: "text", text: "中文" });
  assert.deepEqual(translateInput("中"), { kind: "text", text: "中" });
});
test("unrecognized control input is discarded", () => {
  assert.deepEqual(translateInput("\x1b[9999~"), { kind: "ignore" });
  assert.deepEqual(translateInput(""), { kind: "ignore" });
});
