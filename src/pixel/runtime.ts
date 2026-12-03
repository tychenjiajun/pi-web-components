import { existsSync } from "node:fs";
import { chmod, mkdtemp, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { createServer, type Server, type Socket } from "node:net";
import { spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { StringDecoder } from "node:string_decoder";
import { fileURLToPath } from "node:url";
import type { TuiMouseEvent } from "@earendil-works/pi-tui";
import type { BrowserInput } from "../input.js";
import { buildAppDocument } from "../document.js";
import { errorMessage, parseSubmission, type ComponentEvent } from "../protocol.js";
import { GraphicsDecoder, MAX_GRID, type PixelFrame } from "./graphics.js";

const require = createRequire(import.meta.url);
export function pixelExecutable(): string | undefined {
  if (process.env.PI_WEB_COMPONENTS_PIXEL_ELECTRON)
    return existsSync(process.env.PI_WEB_COMPONENTS_PIXEL_ELECTRON)
      ? process.env.PI_WEB_COMPONENTS_PIXEL_ELECTRON
      : undefined;
  try {
    const root = join(dirname(require.resolve("@zenbu-labs/pixel")), "..");
    const path =
      process.platform === "darwin"
        ? join(root, "electron/dist/Electron.app/Contents/MacOS/pixel")
        : join(root, "electron/dist/pixel");
    return existsSync(path) && existsSync(join(root, "electron/dist/.zenbu-electron-sha256")) ? path : undefined;
  } catch {
    return undefined;
  }
}
export interface Viewport {
  width: number;
  height: number;
}
/** Pixel renders at the terminal's cell aspect; bounded to keep frames cheap. */
export function browserViewport(columns: number, rows: number, cell: { widthPx: number; heightPx: number }): Viewport {
  return {
    width: Math.min(1600, Math.max(320, Math.floor(columns * cell.widthPx))),
    height: Math.min(1000, Math.max(180, Math.floor(rows * cell.heightPx))),
  };
}
export interface PixelLayout {
  cols: number;
  rows: number;
  cell: { widthPx: number; heightPx: number };
}
export interface PixelOptions {
  imageId: number;
  layout: () => PixelLayout;
  onFrame: (frame: PixelFrame) => void;
  onResult: (event: ComponentEvent) => void;
}

export class PixelBrowser {
  private server?: Server;
  private socket?: Socket;
  private child?: ChildProcess;
  private dir?: string;
  private closed = false;
  private closing?: Promise<void>;
  private finished = false;
  private a2uiEnabled = false;
  private viewport: Viewport = { width: 800, height: 480 };
  private diagnostics = "";
  private channel = randomUUID();
  private pendingReject?: (error: Error) => void;
  private startup?: Promise<void>;
  private inputId = 0;
  private pendingInputs = new Map<
    number,
    { resolve: (value?: unknown) => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout> }
  >();
  constructor(private readonly options: PixelOptions) {}

  private complete(event: ComponentEvent): void {
    if (!this.closed && !this.finished) {
      this.finished = true;
      this.options.onResult(event);
    }
  }
  private size(type: string): Record<string, unknown> {
    const layout = this.options.layout();
    const cols = Math.max(1, Math.min(layout.cols, MAX_GRID, Math.floor(1600 / layout.cell.widthPx)));
    const rows = Math.max(1, Math.min(layout.rows, MAX_GRID, Math.floor(1000 / layout.cell.heightPx)));
    return {
      type,
      cols,
      rows,
      width: Math.round(cols * layout.cell.widthPx),
      height: Math.round(rows * layout.cell.heightPx),
      cell: [layout.cell.widthPx, layout.cell.heightPx],
    };
  }
  private send(message: Record<string, unknown>): void {
    if (this.socket && !this.socket.destroyed && !this.closed) this.socket.write(JSON.stringify(message) + "\n");
  }
  async open(html: string, viewport: Viewport, trustedBootstrap?: string): Promise<void> {
    if (this.startup || this.closed) throw new Error("Pixel session is already started or closed.");
    this.a2uiEnabled = !!trustedBootstrap;
    this.startup = this.start(html, viewport, trustedBootstrap);
    return this.startup;
  }
  private async start(html: string, viewport: Viewport, trustedBootstrap?: string): Promise<void> {
    const executable = pixelExecutable();
    if (!executable) throw new Error("Pixel Electron runtime not found. Run 'pnpm setup:pixel' in pi-web-components.");
    this.viewport = { ...viewport };
    this.dir = await mkdtemp(join(tmpdir(), "pwc-"));
    if (this.closed) return;
    const socketPath = join(this.dir, "control.sock");
    let joined = false,
      ready = false,
      painted = false;
    let resolve!: () => void;
    const started = new Promise<void>((r, reject) => {
      resolve = r;
      this.pendingReject = reject;
    });
    void started.catch(() => {});
    const maybeReady = () => {
      if (joined && ready && painted) {
        this.pendingReject = undefined;
        resolve();
      }
    };
    const decoder = new GraphicsDecoder(this.options.imageId, (frame) => {
      if (this.closed) return;
      painted = true;
      this.options.onFrame(frame);
      maybeReady();
    });
    this.server = createServer((socket) => {
      if (this.socket || this.closed) {
        socket.destroy();
        return;
      }
      this.socket = socket;
      let buffer = "";
      socket.on("error", () => {});
      socket.on("data", (data) => {
        buffer += data.toString();
        if (buffer.length > 128 * 1024) {
          socket.destroy();
          return;
        }
        let newline: number;
        while ((newline = buffer.indexOf("\n")) >= 0) {
          const line = buffer.slice(0, newline);
          buffer = buffer.slice(newline + 1);
          try {
            const message = JSON.parse(line);
            if (message.type === "join") {
              joined = true;
              this.send({
                ...this.size("init"),
                imageId: this.options.imageId,
                transport: "inline",
                focused: true,
                colors: { foreground: [237, 242, 255, 255], background: [21, 24, 33, 255] },
              });
              maybeReady();
            }
          } catch (error) {
            this.fail(error);
          }
        }
      });
    });
    await new Promise<void>((resolve, reject) => {
      this.server!.once("error", reject);
      this.server!.listen(socketPath, resolve);
    });
    // The startup listener above is one-shot. Keep a persistent handler so a
    // later accept error is reported (and does not become an unhandled 'error').
    this.server.on("error", (error) => {
      if (!this.closed) this.fail(error);
    });
    await chmod(socketPath, 0o600);
    if (this.closed) return;
    // Minimal environment: no provider credentials, NODE_OPTIONS, Electron Node
    // mode, normal Chrome profile, or host terminal configuration is inherited.
    const env: NodeJS.ProcessEnv = {};
    for (const key of [
      "PATH",
      "TMPDIR",
      "LANG",
      "LC_ALL",
      "DISPLAY",
      "WAYLAND_DISPLAY",
      "XDG_RUNTIME_DIR",
      "DBUS_SESSION_BUS_ADDRESS",
    ]) {
      if (process.env[key]) env[key] = process.env[key];
    }
    // The terminal, not the cursor's macOS display, owns surface density.
    // Normalize against Pi's 18px cell baseline so Retina does not halve the
    // CSS viewport when the host reports logical-size cells.
    const scale = Math.max(0.5, Math.min(4, this.options.layout().cell.heightPx / 18));
    Object.assign(env, {
      HOME: this.dir,
      TERM: "xterm-kitty",
      PIXEL_EMBED: socketPath,
      PIXEL_TTY: "/dev/fd/3",
      PIXEL_RENDERER: "kitty",
      PIXEL_DISPLAY_SCALE: String(scale),
    });
    this.child = spawn(executable, [fileURLToPath(new URL("./guest.cjs", import.meta.url)), this.dir], {
      env,
      cwd: this.dir,
      stdio: ["pipe", "pipe", "pipe", "pipe", "pipe"],
      detached: true,
    });
    this.child.once("error", (error) => this.fail(error));
    this.child.once("exit", (code, signal) => {
      if (!this.closed) this.fail(new Error("Pixel guest exited (" + (signal ?? code) + "). " + this.diagnostics));
    });
    this.child.stderr!.on("data", (data) => {
      this.diagnostics = (this.diagnostics + data.toString()).slice(-4000);
    });
    const graphics = this.child.stdio[3];
    if (!graphics || !("on" in graphics)) throw new Error("Pixel graphics pipe is unavailable.");
    graphics.on("data", (data: Buffer) => {
      try {
        decoder.feed(data);
      } catch (error) {
        this.fail(error);
      }
    });
    this.child.stdout!.on("data", (data) => {
      this.diagnostics = (this.diagnostics + data.toString()).slice(-4000);
    });
    const control = this.child.stdio[4];
    if (!control || !("on" in control)) throw new Error("Pixel reply pipe is unavailable.");
    let output = "";
    const utf8 = new StringDecoder("utf8");
    control.on("data", (data: Buffer) => {
      output += utf8.write(data);
      if (output.length > 256 * 1024) {
        this.fail(new Error("Pixel guest output exceeded its limit."));
        return;
      }
      let newline: number;
      while ((newline = output.indexOf("\n")) >= 0) {
        const line = output.slice(0, newline);
        output = output.slice(newline + 1);
        try {
          const message = JSON.parse(line);
          if (message.channel !== this.channel) continue;
          if (message.type === "ready") {
            ready = true;
            maybeReady();
          } else if (message.type === "input-ack" || (this.a2uiEnabled && message.type === "a2ui-ack")) {
            const input = this.pendingInputs.get(message.id);
            if (input) {
              clearTimeout(input.timer);
              this.pendingInputs.delete(message.id);
              if (message.error) input.reject(new Error(errorMessage(message.error)));
              else input.resolve(message.data);
            }
          } else if (this.a2uiEnabled && message.type === "a2ui")
            this.options.onResult({ status: "message", value: parseSubmission(message.payload) });
          else if (!this.a2uiEnabled && message.type === "submit")
            this.complete({ status: "submitted", value: parseSubmission(message.payload) });
          else if (message.type === "error") this.fail(new Error(errorMessage(message.message)));
        } catch (error) {
          if (line.startsWith('{"channel":')) this.fail(error);
        }
      }
    });
    this.child.stdin!.on("error", () => {});
    this.child.stdin!.write(
      JSON.stringify({ channel: this.channel, document: buildAppDocument(html, this.channel, trustedBootstrap) }) +
        "\n",
    );
    const timer = setTimeout(() => this.fail(new Error("Pixel startup timed out. " + this.diagnostics)), 20_000);
    timer.unref();
    try {
      await started;
    } finally {
      clearTimeout(timer);
    }
  }
  private fail(error: unknown): void {
    if (this.closed) return;
    this.pendingReject?.(new Error(errorMessage(error)));
    this.pendingReject = undefined;
    this.complete({ status: "error", message: errorMessage(error) });
  }
  async resize(viewport: Viewport): Promise<void> {
    if (this.closed) return;
    this.viewport = { ...viewport };
    this.send(this.size("size"));
  }
  private requestInput(
    input: unknown,
    type: "input" | "a2ui" | "a2ui-query" = "input",
    widgets?: unknown,
  ): Promise<unknown> {
    if (this.closed || !this.child?.stdin?.writable)
      return type !== "input" ? Promise.reject(new Error("Pixel session is not running.")) : Promise.resolve();
    if (this.pendingInputs.size >= 128) return Promise.reject(new Error("Pixel input queue is full."));
    const id = ++this.inputId;
    return new Promise<unknown>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pendingInputs.delete(id);
        reject(new Error("Pixel input timed out."));
      }, 5000);
      timer.unref();
      this.pendingInputs.set(id, { resolve, reject, timer });
      this.child!.stdin!.write(
        JSON.stringify(
          type !== "input"
            ? { type, channel: this.channel, id, messages: input, widgets }
            : { type, channel: this.channel, id, input },
        ) + "\n",
      );
    });
  }
  async sendA2ui(messages: unknown, widgets?: unknown): Promise<void> {
    if (!this.a2uiEnabled) throw new Error("Not an A2UI surface.");
    await this.requestInput(messages, "a2ui", widgets);
  }
  async queryA2ui(): Promise<unknown> {
    if (!this.a2uiEnabled) throw new Error("Not an A2UI surface.");
    return this.requestInput(undefined, "a2ui-query");
  }
  async input(input: BrowserInput): Promise<void> {
    await this.requestInput(input);
  }
  async pointer(event: TuiMouseEvent, x: number, y: number): Promise<void> {
    await this.requestInput({ kind: "pointer", event, x, y });
  }
  focus(focused: boolean): void {
    this.send({ type: "focus", focused });
  }

  close(): Promise<void> {
    if (this.closing) return this.closing;
    this.closed = true;
    for (const input of this.pendingInputs.values()) {
      clearTimeout(input.timer);
      input.reject(new Error("Pixel session closed."));
    }
    this.pendingInputs.clear();
    this.pendingReject?.(new Error("Pixel session closed."));
    this.pendingReject = undefined;
    this.closing = (async () => {
      this.socket?.destroy();
      if (this.server) await new Promise<void>((resolve) => this.server!.close(() => resolve()));
      const child = this.child;
      if (child?.pid) {
        if (child.exitCode === null && child.signalCode === null) {
          const exited = new Promise<void>((resolve) => child.once("exit", () => resolve()));
          try {
            process.kill(-child.pid, "SIGTERM");
          } catch {}
          const kill = setTimeout(() => {
            try {
              process.kill(-child.pid!, "SIGKILL");
            } catch {}
          }, 2000);
          kill.unref();
          await exited;
          clearTimeout(kill);
        }
        try {
          process.kill(-child.pid, "SIGKILL");
        } catch {}
      }
      // Startup may have created the private directory after close() began.
      await this.startup?.catch(() => {});
      if (this.dir) await rm(this.dir, { recursive: true, force: true });
    })();
    return this.closing;
  }
}
