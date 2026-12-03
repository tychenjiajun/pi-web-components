import {
  allocateImageId,
  deleteKittyImage,
  getCapabilities,
  getCellDimensions,
  truncateToWidth,
  type Component,
  type TUI,
  type TuiMouseEvent,
  type TuiMouseEventResult,
} from "@earendil-works/pi-tui";
import { PixelBrowser, browserViewport, pixelExecutable, type Viewport } from "./pixel/runtime.js";
import { a2uiRendererBundle } from "./a2ui/bundle.js";
import { placeholderRows, type PixelFrame } from "./pixel/graphics.js";
import { translateInput } from "./input.js";
import { errorMessage, type ComponentEvent, type Presentation } from "./protocol.js";

export interface ViewOptions {
  maxColumns?: number;
  maxRows?: number;
  heightRatio?: number;
}

export const PIXEL_SETUP_HINT = "Pixel Electron is not installed. Run 'pnpm setup:pixel' in pi-web-components.";
export const PIXEL_GRAPHICS_HINT =
  "Pixel requires a terminal with Kitty graphics and Unicode placeholders (Kitty, Ghostty, WezTerm or similar).";

/**
 * The inline browser surface. There is exactly one backend: Pixel's patched
 * Electron guest renders Chromium offscreen and streams Kitty placeholder frames;
 * Pi never polls screenshots and there is no Chromium fallback.
 */
export class ComponentView implements Component {
  private readonly browser: PixelBrowser;
  private pixelFrame?: PixelFrame;
  private resizeScheduled = false;
  private imageId = allocateImageId();
  private _focused = true;
  get focused(): boolean {
    return this._focused;
  }
  set focused(value: boolean) {
    // Pi owns keyboard routing. Keep the offscreen browsing context focused:
    // native blur/unhide can discard a shadow-root control's active element.
    // A collapsed card accepts no input and produces no terminal updates.
    this._focused = value;
  }
  get closed(): boolean {
    return this.disposed;
  }
  private finished = false;
  private disposed = false;
  private paused = false;
  private started = false;
  private ready = false;
  private frameVersion = 0;
  private width = 80;
  private rows = 20;
  private cachedKey = "";
  private cachedLines: string[] = [];
  private imageColumns = 0;
  private imageRows = 0;
  private viewport: Viewport = { width: 800, height: 480 };
  private inputQueue: Promise<void> = Promise.resolve();
  private pendingInputs = 0;
  private readonly readyPromise: Promise<void>;
  private resolveReady!: () => void;
  private rejectReady!: (error: Error) => void;

  constructor(
    private readonly tui: TUI,
    private readonly presentation: Presentation,
    private readonly done: (event: ComponentEvent) => void,
    private readonly options: ViewOptions = {},
  ) {
    this.readyPromise = new Promise<void>((resolve, reject) => {
      this.resolveReady = resolve;
      this.rejectReady = reject;
    });
    void this.readyPromise.catch(() => {});
    if (getCapabilities().images !== "kitty") throw new Error(PIXEL_GRAPHICS_HINT);
    if (!pixelExecutable()) throw new Error(PIXEL_SETUP_HINT);
    this.browser = new PixelBrowser({
      imageId: this.imageId,
      layout: () => ({ cols: this.width, rows: this.rows, cell: getCellDimensions() }),
      onResult: (event) => this.finish(event),
      onFrame: (frame) => {
        if (this.disposed) return;
        this.pixelFrame = frame;
        this.frameVersion++;
        if (!this.paused) this.tui.requestRender();
      },
    });
    // Pi installs the component after the factory resolves; start the guest on
    // the next loop so `done()` is never called from the factory itself.
    setImmediate(() => {
      void this.start();
    });
  }

  private async start(): Promise<void> {
    if (this.disposed || (this.paused && this.presentation.renderer !== "a2ui-v1") || this.started) return;
    this.started = true;
    try {
      const bootstrap = this.presentation.renderer === "a2ui-v1" ? await a2uiRendererBundle() : undefined;
      if (this.disposed) return;
      await this.browser.open(this.presentation.html, this.viewport, bootstrap);
      if (this.disposed) return;
      this.ready = true;
      this.resolveReady();
      this.cachedKey = "";
      this.tui.requestRender();
    } catch (error) {
      this.rejectReady(new Error(errorMessage(error)));
      this.fail(error);
    }
  }

  suspend(): void {
    if (this.disposed) return;
    this.paused = true;
    // Let keys already queued reach the guest before it stops accepting input;
    // otherwise Enter followed immediately by Ctrl+Q loses the Enter.
    void this.inputQueue
      .then(() => {
        if (!this.disposed) this.browser.focus(false);
      })
      .catch(() => {});
  }

  resume(): void {
    if (this.disposed || (!this.paused && this.started)) return;
    this.paused = false;
    this.cachedKey = "";
    this.browser.focus(true);
    if (!this.started) {
      void this.start();
      return;
    }
    this.tui.requestRender();
  }

  private fail(error: unknown): void {
    if (!this.disposed) this.finish({ status: "error", message: errorMessage(error) });
  }

  private finish(event: ComponentEvent): void {
    if (this.finished || this.disposed) return;
    if (event.status === "message") {
      this.done(event);
      return;
    }
    this.finished = true;
    this.done(event);
    this.dispose();
  }

  cancel(): void {
    this.finish({ status: "closed" });
  }

  async sendA2ui(messages: unknown, widgets?: unknown): Promise<void> {
    if (this.disposed) throw new Error("A2UI surface has been closed.");
    await this.readyPromise;
    if (this.disposed) throw new Error("A2UI surface has been closed.");
    await this.browser.sendA2ui(messages, widgets);
  }

  async queryA2ui(): Promise<unknown> {
    if (!this.ready || this.disposed) return undefined;
    return this.browser.queryA2ui();
  }

  private enqueue(operation: () => Promise<void>): void {
    if (!this.ready || this.disposed || this.paused || this.pendingInputs >= 128) return;
    this.pendingInputs++;
    this.inputQueue = this.inputQueue
      .then(async () => {
        if (!this.disposed) await operation();
      })
      .catch((error) => this.fail(error))
      .finally(() => {
        this.pendingInputs--;
      });
  }

  handleInput(data: string): void {
    const input = translateInput(data);
    if (input.kind === "cancel") {
      this.cancel();
      return;
    }
    if (input.kind === "ignore") return;
    this.enqueue(() => this.browser.input(input));
  }

  handleMouse(event: TuiMouseEvent): TuiMouseEventResult | undefined {
    const x = event.x;
    const y = event.y - 1; // Header is not part of the browser surface.
    if (!this.imageColumns || !this.imageRows) return;
    const inside = x >= 0 && y >= 0 && x < this.imageColumns && y < this.imageRows;
    if (!inside && event.type !== "release" && event.type !== "drag") return;
    const width = this.pixelFrame?.width ?? this.viewport.width;
    const height = this.pixelFrame?.height ?? this.viewport.height;
    const px = Math.max(0, Math.min(width - 1, ((x + 0.5) * width) / (this.pixelFrame?.cols ?? this.imageColumns)));
    const py = Math.max(0, Math.min(height - 1, ((y + 0.5) * height) / (this.pixelFrame?.rows ?? this.imageRows)));
    this.enqueue(() => this.browser.pointer(event, px, py));
    return { handled: true, focus: event.type === "press", capture: event.type === "press", render: false };
  }

  render(width: number): string[] {
    const previousWidth = this.width;
    const previousRows = this.rows;
    this.width = Math.max(1, Math.min(width, this.options.maxColumns ?? Infinity));
    this.rows = Math.max(
      1,
      Math.min(
        this.options.maxRows ?? Infinity,
        Math.floor(this.tui.terminal.rows * (this.options.heightRatio ?? 0.85)) - 2,
      ),
    );
    this.viewport = browserViewport(this.width, this.rows, getCellDimensions());
    if ((previousWidth !== this.width || previousRows !== this.rows) && !this.resizeScheduled) {
      this.resizeScheduled = true;
      setImmediate(() => {
        this.resizeScheduled = false;
        if (!this.disposed) this.enqueue(() => this.browser.resize(this.viewport));
      });
    }
    const key = [width, this.rows, this.frameVersion, this.ready].join(":");
    if (key === this.cachedKey) return this.cachedLines;
    this.cachedKey = key;
    const lines = [truncateToWidth(" " + this.presentation.title + " · Pixel Web Component", this.width)];
    if (this.pixelFrame && this.ready) {
      const surface = placeholderRows(this.pixelFrame, this.width, this.rows);
      lines.push(...surface);
      this.imageColumns = Math.min(this.width, this.pixelFrame.cols);
      this.imageRows = surface.length;
    } else {
      lines.push(truncateToWidth(" Starting isolated Pixel Electron…", this.width));
      this.imageColumns = this.imageRows = 0;
    }
    lines.push(truncateToWidth(" Tab / Shift+Tab · Enter · arrows · Ctrl+Q close", this.width));
    this.cachedLines = lines;
    return lines;
  }

  invalidate(): void {
    this.cachedKey = "";
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (!this.ready) this.rejectReady(new Error("Pixel surface was closed before it became ready."));
    if (getCapabilities().images === "kitty") this.tui.terminal.write(deleteKittyImage(this.imageId));
    this.pixelFrame = undefined;
    this.cachedLines = [];
    void this.browser.close();
  }

  async disposeAsync(): Promise<void> {
    this.dispose();
    await this.browser.close();
  }
}
