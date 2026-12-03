import type { ExtensionContext, Theme } from "@earendil-works/pi-coding-agent";
import {
  truncateToWidth,
  visibleWidth,
  type Component,
  type TUI,
  type TuiMouseEvent,
  type TuiMouseEventResult,
} from "@earendil-works/pi-tui";
import { ComponentView } from "./view.js";
import {
  errorMessage,
  terminalText,
  validatePresentation,
  type ComponentEvent,
  type InteractionResult,
  type JsonValue,
  type Presentation,
} from "./protocol.js";

export type CardOrigin = "tool" | "manual";
export interface CardData extends Presentation {
  cardId: string;
  origin: CardOrigin;
}
export interface InlineView extends Component {
  readonly closed: boolean;
  focused: boolean;
  suspend(): void;
  resume(): void;
  disposeAsync(): Promise<void>;
  handleInput?(data: string): void;
  handleMouse?(event: TuiMouseEvent): TuiMouseEventResult | undefined;
  sendA2ui?(messages: unknown, widgets?: unknown): Promise<void>;
  queryA2ui?(): Promise<unknown>;
}
export interface CardManagerOptions {
  /** Called once, when the user submits a value from a mounted component. */
  onSubmission(card: InlineCard, value: JsonValue): void;
  /** Non-terminal A2UI protocol messages from the guest. */
  onMessage?(card: InlineCard, value: JsonValue): void;
  createView?(tui: TUI, presentation: Presentation, done: (event: ComponentEvent) => void): InlineView;
  cacheMs?: number;
  maxCachedViews?: number;
  /** Upper bound on retained card objects; the oldest closed cards are released. */
  maxCards?: number;
}
type FocusTUI = TUI & { getFocusedComponent?(): Component | null };
const MAX_COLUMNS = 96;

/** One stable component in a tool/message row, never an overlay or editor replacement. */
export class InlineCard implements Component {
  presentation?: Presentation;
  completeArgs = false;
  result?: InteractionResult;
  open = false;
  /** presented during an agent turn: mounted when the user takes their turn */
  queued = false;
  /** displaced by a newer presentation before it ever rendered */
  skipped = false;
  opened = false;
  view?: InlineView;
  generation = 0;
  previousFocus?: Component | null;
  cacheTimer?: ReturnType<typeof setTimeout>;
  lastUsed = 0;
  rendererInvalidate?: () => void;
  theme?: Theme;
  width = MAX_COLUMNS;
  height = 2;
  /** Title from the tool arguments, shown before the component is resolved. */
  titleHint?: string;
  private actionStart = 0;
  private _focused = false;
  readonly capturesViewportInput = true;

  constructor(
    readonly id: string,
    readonly origin: CardOrigin,
    private readonly manager: CardManager,
  ) {}

  get focused(): boolean {
    return this._focused;
  }
  set focused(value: boolean) {
    this._focused = value;
    if (this.view) this.view.focused = value;
  }
  get title(): string {
    return this.presentation?.title ?? this.titleHint ?? "Web Component";
  }
  get cached(): boolean {
    return !!this.view && !this.view.closed;
  }

  configure(input: Partial<Presentation>, complete = true): void {
    this.completeArgs = complete;
    if (typeof input.title === "string" && input.title.trim()) this.titleHint = input.title.trim();
    // A resolved presentation survives later renderCall passes that only carry
    // the original tool arguments (component references have no inline HTML).
    try {
      this.presentation = validatePresentation(input as Presentation);
    } catch {
      if (complete && !this.presentation) this.presentation = undefined;
    }
  }
  hydrate(result: InteractionResult): void {
    // Historical tool results must not overwrite a newer state of the card.
    if (!this.result) this.result = result;
  }
  changed(): void {
    this.rendererInvalidate?.();
    this.manager.requestRender();
  }

  render(available: number): string[] {
    this.width = Math.max(1, Math.min(MAX_COLUMNS, available));
    const rawAction = !this.completeArgs
      ? "[...]"
      : !this.presentation
        ? "[…]"
        : !this.manager.mouseAvailable
          ? this.open
            ? "[Ctrl+Q]"
            : "[Ctrl+Alt+W]"
          : this.open
            ? "[Close]"
            : this.cached
              ? "[Reopen]"
              : "[Open]";
    const action = truncateToWidth(rawAction, this.width);
    this.actionStart = Math.max(0, this.width - visibleWidth(action));
    const label = truncateToWidth((this.open ? "▾ " : "▸ ") + this.title, Math.max(0, this.actionStart - 1));
    const padding = " ".repeat(Math.max(0, this.actionStart - visibleWidth(label)));
    const color = this.focused ? "accent" : "toolTitle";
    const header = this.theme
      ? this.theme.fg(color, this.theme.bold(label)) + padding + this.theme.fg("accent", action)
      : label + padding + action;
    let lines: string[];
    if (this.open && this.view) {
      // The view's original header is replaced, not duplicated. Its image still
      // starts at y=1, so browser hit-testing uses the same local coordinates.
      lines = [header, ...this.view.render(this.width).slice(1)];
    } else {
      const result = this.result;
      const summary = !this.completeArgs
        ? "  Generating component…"
        : result?.status === "error"
          ? "  " + terminalText(result.message)
          : !this.presentation
            ? "  Resolving component…"
            : this.queued
              ? "  Ready · renders when you take your turn"
              : this.skipped
                ? "  Replaced by a newer component · click to open"
                : this.cached
                  ? "  Closed · " +
                    (this.manager.mouseAvailable ? "click to reopen" : "Ctrl+Alt+W to reopen") +
                    (this.presentation?.renderer === "a2ui-v1" ? " · surface retained" : " · state kept briefly")
                  : "  " +
                    (this.manager.mouseAvailable ? "Click to open" : "Ctrl+Alt+W to open") +
                    (this.opened ? " again (new instance)" : "");
      lines = [
        header,
        this.theme
          ? this.theme.fg(result?.status === "error" ? "error" : "muted", truncateToWidth(summary, this.width))
          : truncateToWidth(summary, this.width),
      ];
    }
    this.height = lines.length;
    return lines;
  }

  handleInput(data: string): void {
    if (data === "\x11") {
      this.manager.collapse(this);
      return;
    }
    // Escape hands the keyboard back to the editor, so typing a prompt is always
    // one key away while a component is focused.
    if (data === "\x1b") {
      this.manager.blur(this);
      return;
    }
    if (!this.open) {
      if (data === "\r" || data === " " || data === "\n") this.manager.mount(this);
      return;
    }
    this.view?.handleInput?.(data);
  }
  handleMouse(event: TuiMouseEvent): TuiMouseEventResult | undefined {
    if (event.x < 0 || event.x >= this.width || event.y < 0 || event.y >= this.height) return;
    if (!this.open || event.y === 0) {
      if (event.type === "press" && this.completeArgs) {
        if (this.open && event.x >= this.actionStart) this.manager.collapse(this);
        else if (!this.open) {
          this.manager.mount(this);
          if (this.open) this.manager.focus(this);
        } else this.manager.focus(this);
      }
      // Pi also synthesizes click after press/release: never toggle twice.
      return { handled: true, render: false };
    }
    return this.view?.handleMouse?.(event);
  }
  invalidate(): void {
    this.view?.invalidate();
  }
}

export class CardManager {
  private readonly cards = new Map<string, InlineCard>();
  private context?: ExtensionContext;
  private tui?: FocusTUI;
  private theme?: Theme;
  private active?: InlineCard;
  private queued?: InlineCard;
  private sequence = 0;
  private readonly closing = new Set<Promise<void>>();
  private lastCard?: InlineCard;
  private readonly maxCards: number;

  constructor(private readonly options: CardManagerOptions) {
    this.maxCards = Math.max(1, Math.floor(options.maxCards ?? 32));
  }

  /** Cards currently retained for a session (open, cached, or reopenable). */
  get retainedCards(): number {
    return this.cards.size;
  }

  bind(ctx: ExtensionContext): void {
    this.context = ctx;
    if (ctx.mode !== "tui" || this.tui) return;
    // Public TUI access and reload cleanup, with ZERO rendered lines. Pi 1.7
    // keeps the same above-editor spacer with/without this empty widget. All
    // visible content remains in the tool/message row, never in this widget.
    // resetExtensionUI() disposes widgets on /reload even without shutdown.
    const key = "pi-web-components:host";
    ctx.ui.setWidget(key, (tui, theme) => {
      this.tui = tui;
      this.theme = theme;
      return {
        render: () => [],
        invalidate() {},
        dispose: () => {
          void this.dispose();
          this.tui = undefined;
        },
      };
    });
    if (!this.tui) throw new Error("Pi did not initialize the inline component host.");
  }

  card(id: string, input?: Partial<Presentation>, origin: CardOrigin = "tool"): InlineCard {
    let card = this.cards.get(id);
    if (!card) {
      card = new InlineCard(id, origin, this);
      this.cards.set(id, card);
      this.trimCards(card);
    }
    if (input) card.configure(input);
    if (!card.theme) card.theme = this.theme;
    return card;
  }
  get mouseAvailable(): boolean {
    return this.tui?.mode === "fullscreen";
  }
  /** True when a presentation is waiting for the agent to settle. */
  get pending(): boolean {
    return !!this.queued;
  }
  requestRender(): void {
    this.tui?.requestRender();
  }
  notify(message: string, type: "info" | "warning" | "error" = "info"): void {
    this.context?.ui.notify(message, type);
  }
  private focused(): Component | null | undefined {
    return this.tui?.getFocusedComponent?.();
  }
  focus(card: InlineCard): void {
    if (!this.tui || !card.open) return;
    const previous = this.focused();
    if (previous !== card && !(previous instanceof InlineCard)) card.previousFocus = previous;
    this.tui.setFocus(card);
    this.requestRender();
  }
  /** Return the keyboard to the editor without changing the card's state. */
  blur(card: InlineCard): void {
    this.restoreFocus(card);
    this.requestRender();
  }
  private restoreFocus(card: InlineCard): void {
    if (this.tui && this.focused() === card) this.tui.setFocus(card.previousFocus ?? null);
  }
  private status(): void {
    const label = this.active
      ? "Web Component · rendered"
      : this.queued
        ? "Web Component · ready for your turn"
        : undefined;
    this.context?.ui.setStatus(
      "web-component",
      label
        ? label +
            " · " +
            (this.mouseAvailable ? "click to focus · Esc returns to the editor" : "Ctrl+Alt+W focuses · Esc returns")
        : undefined,
    );
  }

  /**
   * Mount a component and return at once. Nothing waits for the user: the card
   * stays rendered through the user's turn, and a submission arrives later as a
   * message from `onSubmission`.
   */
  present(
    ctx: ExtensionContext,
    id: string,
    input: Presentation,
    origin: CardOrigin = "tool",
    options: { defer?: boolean } = {},
  ): Promise<InteractionResult> {
    if (ctx.mode !== "tui")
      return Promise.resolve({
        status: "error",
        message:
          (input.renderer === "a2ui-v1" ? "present_a2ui" : "present_web_component") +
          " requires Pi's interactive terminal mode.",
      });
    let card: InlineCard;
    try {
      const presentation = validatePresentation(input);
      this.bind(ctx);
      card = this.card(id, presentation, origin);
    } catch (error) {
      return Promise.resolve({ status: "error", message: errorMessage(error) });
    }
    card.result = { status: "displayed" };
    if (options.defer) {
      // Components belong to the user's turn: keep the newest one and mount it
      // when the agent settles instead of during the agent's own turn.
      this.enqueue(card);
      return Promise.resolve({ status: "displayed" });
    }
    try {
      this.open(card);
    } catch (error) {
      const message = errorMessage(error);
      card.result = { status: "error", message };
      return Promise.resolve({ status: "error", message });
    }
    return Promise.resolve({ status: "displayed" });
  }

  private enqueue(card: InlineCard): void {
    const previous = this.queued;
    if (previous && previous !== card) {
      previous.queued = false;
      previous.skipped = true;
      previous.changed();
    }
    this.queued = card;
    card.queued = true;
    card.skipped = false;
    this.status();
    card.changed();
  }

  /** Mount the newest deferred presentation once it is the user's turn. */
  flush(): void {
    const card = this.queued;
    this.queued = undefined;
    if (!card) return;
    card.queued = false;
    this.mount(card);
    card.changed();
  }

  open(card: InlineCard): void {
    if (!card.presentation || !card.completeArgs || !this.tui) return;
    if (card.open && card.view && !card.view.closed) return;
    // One component at a time: mounting another replaces (and caches) this one.
    if (this.active && this.active !== card) this.collapse(this.active);
    if (this.queued === card) {
      this.queued = undefined;
      card.queued = false;
    }
    card.skipped = false;
    this.clearTimer(card);
    if (card.view?.closed) card.view = undefined;
    if (card.view) card.view.resume();
    else {
      const generation = ++card.generation;
      const done = (event: ComponentEvent) => {
        queueMicrotask(() => this.finished(card, generation, event));
      };
      card.view = this.options.createView
        ? this.options.createView(this.tui, card.presentation, done)
        : new ComponentView(this.tui, card.presentation, done, {
            maxColumns: MAX_COLUMNS,
            maxRows: 22,
            heightRatio: 0.6,
          });
    }
    card.open = true;
    card.opened = true;
    this.active = card;
    card.lastUsed = ++this.sequence;
    this.lastCard = card;
    // A released card (see trimCards) can still be reopened from its row; adopt
    // it again so closeAll() and trimCache() see the running view.
    this.cards.set(card.id, card);
    this.trimCache();
    this.trimCards(card);
    this.status();
    card.changed();
  }

  /** Manual close (Ctrl+Q or the header control): keep a short-lived live cache. */
  collapse(card: InlineCard): void {
    if (!card.open) return;
    card.open = false;
    if (this.active === card) this.active = undefined;
    card.view?.suspend();
    this.restoreFocus(card);
    card.lastUsed = ++this.sequence;
    if (card.cached && card.presentation?.renderer !== "a2ui-v1") {
      card.cacheTimer = setTimeout(() => {
        this.dropView(card);
        card.changed();
      }, this.options.cacheMs ?? 120_000);
      card.cacheTimer.unref();
    }
    this.trimCache();
    this.status();
    card.changed();
  }

  /**
   * Close every rendered component. Called when the user's turn ends (typed
   * prompt, interrupt) and right before a submission is delivered, so the next
   * turn always starts from a clean screen.
   */
  closeAll(preserveA2ui = false): void {
    if (this.queued && !(preserveA2ui && this.queued.presentation?.renderer === "a2ui-v1")) {
      this.queued.queued = false;
      this.queued = undefined;
    }
    if (!(preserveA2ui && this.active?.presentation?.renderer === "a2ui-v1")) this.active = undefined;
    for (const card of this.cards.values()) {
      if (preserveA2ui && card.presentation?.renderer === "a2ui-v1") continue;
      const wasOpen = card.open;
      card.open = false;
      if (wasOpen) this.restoreFocus(card);
      this.dropView(card);
      if (wasOpen) card.changed();
    }
    this.status();
  }

  /** Open from user input: surface failures on the card instead of throwing. */
  mount(card: InlineCard): void {
    try {
      this.open(card);
    } catch (error) {
      const message = errorMessage(error);
      card.result = { status: "error", message };
      this.context?.ui.notify(message, "error");
      card.changed();
    }
  }

  /** Ctrl+Alt+W: focus the newest rendered component, or reopen the newest card. */
  focusLast(ctx: ExtensionContext): void {
    this.bind(ctx);
    const newest = (list: InlineCard[]) => list.sort((a, b) => b.lastUsed - a.lastUsed)[0];
    const openCard = newest([...this.cards.values()].filter((card) => card.open));
    if (openCard) {
      this.focus(openCard);
      return;
    }
    if (this.queued) {
      this.mount(this.queued);
      const queued = this.cards.get(this.queued.id);
      if (queued?.open) this.focus(queued);
      return;
    }
    const card =
      this.lastCard ??
      newest([...this.cards.values()].filter((candidate) => candidate.presentation && candidate.completeArgs));
    if (!card) return;
    this.mount(card);
    if (card.open) this.focus(card);
  }

  async sendA2ui(cardId: string, messages: unknown, widgets?: unknown): Promise<void> {
    const card = this.cards.get(cardId);
    if (!card || card.presentation?.renderer !== "a2ui-v1" || !card.view?.sendA2ui)
      throw new Error("A2UI surface is not running; it may have been closed or not yet mounted.");
    await card.view.sendA2ui(messages, widgets);
  }

  async queryA2ui(cardId: string): Promise<unknown> {
    const card = this.cards.get(cardId);
    if (!card || card.presentation?.renderer !== "a2ui-v1" || !card.view?.queryA2ui) return undefined;
    return card.view.queryA2ui();
  }

  deleteA2ui(cardId: string): void {
    const card = this.cards.get(cardId);
    if (!card || card.presentation?.renderer !== "a2ui-v1") return;
    if (this.queued === card) this.queued = undefined;
    if (this.active === card) this.active = undefined;
    this.restoreFocus(card);
    card.open = false;
    card.queued = false;
    this.dropView(card);
    card.presentation = undefined;
    card.result = { status: "error", message: "A2UI surface deleted." };
    this.cards.delete(cardId);
    this.status();
    card.changed();
  }

  private finished(card: InlineCard, generation: number, event: ComponentEvent): void {
    if (card.generation !== generation) return;
    if (event.status === "submitted" && card.presentation?.renderer === "a2ui-v1") return;
    if (event.status === "message") {
      const payload =
        event.value && typeof event.value === "object" && !Array.isArray(event.value) ? event.value.message : undefined;
      // A collapsed surface may keep running, but it cannot speak for the user.
      // Allow only renderer function responses, which answer a host-initiated
      // RPC; actions, agent function calls and error envelopes would start a turn.
      if (!card.open) {
        const response =
          payload && typeof payload === "object" && !Array.isArray(payload) && "rendererFunctionResponse" in payload;
        if (!response) return;
      }
      try {
        this.options.onMessage?.(card, event.value);
      } catch (error) {
        this.context?.ui.notify(errorMessage(error), "error");
      }
      return;
    }
    const wasOpen = card.open;
    this.dropView(card);
    if (!wasOpen) return; // a hidden runtime cannot speak for the user
    card.open = false;
    this.restoreFocus(card);
    if (event.status === "error") card.result = { status: "error", message: event.message };
    this.status();
    card.changed();
    if (event.status !== "submitted") return;
    const value = event.value;
    // The user acted: every rendered component belongs to the turn that just ended.
    this.closeAll(true);
    try {
      this.options.onSubmission(card, value);
    } catch (error) {
      this.context?.ui.notify(errorMessage(error), "error");
    }
  }
  private clearTimer(card: InlineCard): void {
    if (card.cacheTimer) clearTimeout(card.cacheTimer);
    card.cacheTimer = undefined;
  }
  private dropView(card: InlineCard): void {
    this.clearTimer(card);
    const view = card.view;
    card.view = undefined;
    card.generation++;
    if (!view) return;
    const closing = view.disposeAsync().catch(() => {});
    this.closing.add(closing);
    void closing.finally(() => this.closing.delete(closing));
  }
  private trimCache(): void {
    const hidden = [...this.cards.values()]
      .filter((card) => !card.open && card.cached && card.presentation?.renderer !== "a2ui-v1")
      .sort((a, b) => b.lastUsed - a.lastUsed);
    for (const card of hidden.slice(this.options.maxCachedViews ?? 1)) {
      this.dropView(card);
      card.changed();
    }
  }
  /**
   * Release the least recently used cards that cannot currently be showing, so
   * a long session does not retain every presentation's HTML forever. A released
   * card object may still be referenced by its rendered row; reopening it simply
   * re-adopts it in open().
   */
  private trimCards(keep?: InlineCard): void {
    if (this.cards.size <= this.maxCards) return;
    const candidates = [...this.cards.values()]
      .filter(
        (card) =>
          card !== keep &&
          card !== this.active &&
          card !== this.queued &&
          card !== this.lastCard &&
          !card.open &&
          !card.queued &&
          !card.cached &&
          card.presentation?.renderer !== "a2ui-v1",
      )
      .sort((a, b) => a.lastUsed - b.lastUsed);
    for (const card of candidates) {
      if (this.cards.size <= this.maxCards) return;
      this.clearTimer(card);
      this.cards.delete(card.id);
    }
  }
  async dispose(): Promise<void> {
    if (this.queued) {
      this.queued.queued = false;
      this.queued = undefined;
    }
    this.active = undefined;
    for (const card of this.cards.values()) {
      card.open = false;
      this.restoreFocus(card);
      this.dropView(card);
      card.changed();
    }
    this.lastCard = undefined;
    this.status();
    // Snapshot the set: entries delete themselves from it as they settle.
    // oxlint-disable-next-line unicorn/no-useless-spread
    await Promise.allSettled([...this.closing]);
    // The manager is done with this transcript: history rows recreate their cards
    // on demand, so nothing here should outlive the session or a reload.
    this.cards.clear();
  }
}
