import type { ExtensionContext, Theme } from "@earendil-works/pi-coding-agent";
import type { Component, TUI, TuiMouseEvent } from "@earendil-works/pi-tui";
import type { InlineView } from "../src/cards.js";
import type { ComponentEvent } from "../src/protocol.js";

export class FakeView implements InlineView {
  closed = false;
  focused = false;
  paused = false;
  count = 0;
  restarts = 0;
  messages: unknown[] = [];
  queryValue: unknown;
  constructor(readonly done: (event: ComponentEvent) => void) {}
  render(width: number): string[] {
    return ["view header", "BROWSER SURFACE".slice(0, width), "browser footer"];
  }
  invalidate() {}
  suspend() {
    this.paused = true;
  }
  resume() {
    this.paused = false;
    this.restarts++;
  }
  async disposeAsync() {
    this.closed = true;
  }
  handleInput(data: string) {
    if (data === "\r") this.count++;
  }
  handleMouse(_event: TuiMouseEvent) {
    return { handled: true, focus: true };
  }
  async sendA2ui(messages: unknown) {
    this.messages.push(messages);
  }
  async queryA2ui() {
    return this.queryValue;
  }
  message(value: unknown) {
    this.done({ status: "message", value: value as never });
  }
  submit(value: unknown) {
    this.done({ status: "submitted", value: value as never });
  }
  close() {
    this.done({ status: "closed" });
  }
}
export function fixture() {
  const editor: Component = { render: () => ["EDITOR"], invalidate() {} };
  let focus: Component | null = editor;
  const views: FakeView[] = [];
  const widgets = new Map<string, unknown>();
  const notifications: { message: string; type?: string }[] = [];
  let customCalls = 0;
  const theme = { fg: (_key: string, text: string) => text, bold: (text: string) => text } as unknown as Theme;
  const tui = {
    mode: "fullscreen",
    terminal: { rows: 60, columns: 160, write: () => {} },
    requestRender: () => {},
    setFocus: (next: Component | null) => {
      if (focus && "focused" in focus) (focus as { focused: boolean }).focused = false;
      focus = next;
      if (next && "focused" in next) (next as { focused: boolean }).focused = true;
    },
    getFocusedComponent: () => focus,
  } as unknown as TUI;
  const ctx = {
    mode: "tui",
    cwd: process.cwd(),
    isIdle: () => true,
    ui: {
      setWidget: (key: string, content: unknown) => {
        if (typeof content === "function") widgets.set(key, content(tui, theme));
        else if (content === undefined) widgets.delete(key);
      },
      custom: () => {
        customCalls++;
        throw new Error("Inline cards must never use custom/overlay UI");
      },
      setStatus: () => {},
      notify: (message: string, type?: "info" | "warning" | "error") => {
        notifications.push({ message, type });
      },
    },
  } as unknown as ExtensionContext;
  const createView = (_tui: TUI, _presentation: unknown, done: (event: ComponentEvent) => void) => {
    const view = new FakeView(done);
    views.push(view);
    return view;
  };
  const mouse = (x: number, y: number, type = "press") =>
    ({
      type,
      button: "left",
      x,
      y,
      screenX: x,
      screenY: y,
      width: 96,
      height: 3,
      shift: false,
      alt: false,
      ctrl: false,
    }) as TuiMouseEvent;
  return {
    ctx,
    tui,
    theme,
    editor,
    views,
    widgets,
    notifications,
    createView,
    mouse,
    get focus() {
      return focus;
    },
    get customCalls() {
      return customCalls;
    },
  };
}
