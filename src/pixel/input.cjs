"use strict";
const NAMED = {
  Enter: ["Enter", 13, "\r"],
  Tab: ["Tab", 9],
  Escape: ["Escape", 27],
  Backspace: ["Backspace", 8],
  Delete: ["Delete", 46],
  Insert: ["Insert", 45],
  Home: ["Home", 36],
  End: ["End", 35],
  PageUp: ["PageUp", 33],
  PageDown: ["PageDown", 34],
  ArrowLeft: ["ArrowLeft", 37],
  ArrowUp: ["ArrowUp", 38],
  ArrowRight: ["ArrowRight", 39],
  ArrowDown: ["ArrowDown", 40],
  Space: ["Space", 32, " "],
  " ": ["Space", 32, " "],
};
const PUNCT = {};
for (const [plain, shifted, code, vk] of [
  ["=", "+", "Equal", 187],
  ["-", "_", "Minus", 189],
  [".", ">", "Period", 190],
  [",", "<", "Comma", 188],
  ["/", "?", "Slash", 191],
  [";", ":", "Semicolon", 186],
  ["\u0027", '"', "Quote", 222],
  ["[", "{", "BracketLeft", 219],
  ["]", "}", "BracketRight", 221],
  ["\\", "|", "Backslash", 220],
  ["\u0060", "~", "Backquote", 192],
]) {
  PUNCT[plain] = { code, vk, shift: false };
  PUNCT[shifted] = { code, vk, shift: true };
}
// oxlint-disable-next-line typescript/no-misused-spread -- literal ASCII punctuation: one code unit per character
for (const [index, shifted] of [..."!@#$%^&*()"].entries()) {
  const digit = String((index + 1) % 10);
  PUNCT[shifted] = { code: "Digit" + digit, vk: digit.charCodeAt(0), shift: true };
}
function keyDescription(value) {
  const parts = value === "+" ? ["+"] : value.split("+");
  const name = parts.pop();
  let modifiers =
    (parts.includes("Alt") ? 1 : 0) |
    (parts.includes("Control") ? 2 : 0) |
    (parts.includes("Meta") ? 4 : 0) |
    (parts.includes("Shift") ? 8 : 0);
  const printable = [...name].length === 1;
  if (printable && (name !== name.toLowerCase() || PUNCT[name]?.shift)) modifiers |= 8;
  const named = NAMED[name];
  const key = name === "Space" ? " " : name;
  const code =
    named?.[0] ??
    (/^[a-z]$/i.test(name)
      ? "Key" + name.toUpperCase()
      : /^[0-9]$/.test(name)
        ? "Digit" + name
        : (PUNCT[name]?.code ?? name));
  const vk =
    named?.[1] ??
    PUNCT[name]?.vk ??
    (/^[a-z0-9]$/i.test(name)
      ? name.toUpperCase().charCodeAt(0)
      : /^F([1-9]|1[0-9]|2[0-4])$/.test(name)
        ? 111 + Number(name.slice(1))
        : undefined);
  const text = !(modifiers & 7) ? (named?.[2] ?? (printable ? name : undefined)) : undefined;
  return {
    key,
    code,
    modifiers,
    ...(vk ? { windowsVirtualKeyCode: vk } : {}),
    ...(text ? { text, unmodifiedText: text } : {}),
  };
}
function makeInput(view, root) {
  const pressed = new Set();
  return async function dispatch(input) {
    if (input.kind === "text") {
      await view.cdp("Input.insertText", { text: input.text });
      return;
    }
    if (input.kind === "press") {
      const description = keyDescription(input.key);
      // One awaited CDP transaction per down/up avoids upstream PageInput's
      // asynchronous Enter-char/focus race when several keys arrive together.
      await view.cdp("Input.dispatchKeyEvent", { type: description.text ? "keyDown" : "rawKeyDown", ...description });
      await view.cdp("Input.dispatchKeyEvent", {
        type: "keyUp",
        ...description,
        text: undefined,
        unmodifiedText: undefined,
      });
      return;
    }
    if (input.kind !== "pointer" || input.event.type === "click") return;
    const { event } = input;
    const css = await view.webContents.executeJavaScript("({width:innerWidth,height:innerHeight})");
    const x = (input.x * css.width) / root.info.width;
    const y = (input.y * css.height) / root.info.height;
    const button = event.button === "none" ? "none" : event.button;
    const modifiers = (event.alt ? 1 : 0) | (event.ctrl ? 2 : 0) | (event.shift ? 8 : 0);
    if (event.type === "press") pressed.add(button);
    if (event.type === "release") pressed.delete(button);
    const buttons = (pressed.has("left") ? 1 : 0) | (pressed.has("right") ? 2 : 0) | (pressed.has("middle") ? 4 : 0);
    const type =
      event.type === "press"
        ? "mousePressed"
        : event.type === "release"
          ? "mouseReleased"
          : event.type === "wheel"
            ? "mouseWheel"
            : "mouseMoved";
    await view.cdp("Input.dispatchMouseEvent", {
      type,
      x,
      y,
      button,
      buttons,
      modifiers,
      ...(type === "mousePressed" || type === "mouseReleased" ? { clickCount: 1 } : {}),
      ...(type === "mouseWheel" ? { deltaX: 0, deltaY: (event.wheelDelta ?? 1) * 40 } : {}),
    });
  };
}
module.exports = { makeInput, keyDescription };
