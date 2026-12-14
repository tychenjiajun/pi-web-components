# pi-web-components

English · [简体中文](README.zh-CN.md)

Run a self-contained, standards-native Web Component **inside Pi's terminal**. Rendering is fire-and-forget: the agent draws, keeps talking, and the user either interacts with the component or simply types their next prompt.

The backend is [Pixel](https://github.com/zenbu-labs/terminal-browser/tree/main/pixel), the runtime behind terminal-browser's [embedded example](https://github.com/zenbu-labs/terminal-browser/tree/main/examples/embedded). Real Chromium/Electron renders the component offscreen and Pi displays its frames using Kitty Unicode image placeholders. **There is exactly one backend: no screenshot polling, no Playwright/Chromium fallback.** Unsupported terminals get an explicit error instead of a degraded renderer.

## Try it

Requires Node.js 22+ and Pi 1.7+. Pixel supports macOS/Linux on x64/arm64 and needs a terminal supporting **Kitty graphics plus Unicode placeholders** (for example Kitty, or a compatible Ghostty/WezTerm release). Not every implementation of Kitty image uploads supports placeholders; anything else is rejected with a clear error.

```sh
cd pi-web-components
pnpm install
pnpm setup:pixel
pi --tui-mode fullscreen -e ./index.ts
```

Once loaded, ask the agent to draw a component — a chart, form, picker or game. It calls the `present_web_component` tool directly; no slash command or HTML file is required. The tool returns immediately, so the agent finishes its turn normally while the card stays live for you. The UI is rendered **in the tool's conversation row, below the preceding response/thinking**, never as an overlay over text.

Components can also live on disk as reusable, named definitions in `.pi/web-components/` (project, committed and shareable) or `~/.pi/web-components/` (global). The agent discovers them with `list_web_components` and renders one with `present_web_component({component:"rating-form", data:{score:5}})`. Three working examples ship in [.pi/web-components](.pi/web-components) — including `review-panel`, which stacks two components in one card. The rules live in [docs/COMPONENT-CONTRACT.md](docs/COMPONENT-CONTRACT.md), and the authoring workflow is packaged as the `web-components` skill.

The agent can also use A2UI v1.0 to compose and update surfaces, and register new Web Components during the session. See [A2UI surfaces](#a2ui-surfaces) and [the architecture](docs/A2UI-ARCHITECTURE.md). Session registrations are reconstructed from successful tool results on the active Pi session branch without executing their code. Pi stores the component source in session history; do not put secrets in it.

`setup:pixel` explicitly downloads Pixel's large, patched Electron runtime. The pnpm configuration in this checkout suppresses that dependency postinstall; other package managers/install contexts may run upstream Pixel's downloader automatically. Version 0.4.20 of Pixel is pinned and currently requires its patched Electron 45.5.0; an ordinary Electron binary is not interchangeable.

The setup script uses upstream's SHA-256 verification. If release downloads are blocked or slow, download the matching official ZIP, `electron.d.ts`, and `SHASUMS256.txt` from the [official release](https://github.com/zenbu-labs/terminal-browser/releases/tag/electron-v45.5.0), then run:

```sh
pnpm setup:pixel --from-dir /path/to/official-assets
```

This verifies archive/types hashes and the extracted version against that manifest before installation. Only use manifests/assets obtained from the official release or another source you explicitly trust.

Manual rendering inside Pi:

```text
/web-component rating-form          # any registered name
/web-component examples/2048.html   # or a path to a directory or .html file
/web-components                     # list project + global components
```

Or install the local package with `pi install /absolute/path/to/pi-web-components` and reload/restart Pi. Installing the package (rather than `-e ./index.ts`) also registers the `web-components` authoring skill from `skills/`; otherwise point a skill directory at that folder.

## Controls and display

- **Rendering never takes the keyboard:** a new card stays passive, so a typed prompt goes to the editor. Click a card's header, or press Ctrl+Alt+W, to give it keyboard focus.
- **Tab / Shift+Tab, Enter, arrows, text and paste** go to the browser while the card has focus.
- **Mouse:** when Pi supplies normalized mouse events, cell coordinates are mapped to browser pointer events, including click/drag, wheel and modifiers. Pixel's image may be clipped during resize; coordinates retain the original image scale until the replacement frame arrives.
- **Escape** returns keyboard focus to the editor; the component does not receive it. **Ctrl+Q** (or `[Close]` in the header) closes the focused card.
- **Reopen:** click the collapsed card/header, or press Ctrl+Alt+W to focus the newest rendered card / reopen the most recent one.
- **Turn boundary:** typing a prompt, interrupting, or submitting a legacy Web Component closes legacy cards. A2UI surfaces remain active across turns until deleted or the session changes.
- **Mouse compatibility:** Pi 1.7 dispatches component mouse events in **fullscreen** mode. In `--tui-mode regular`, use Ctrl+Alt+W; clicking cannot focus or reopen cards because that host mode has no component hit-testing. The extension does not secretly enable global mouse capture in regular mode.
- **Counter:** Enter increments the initially focused button; Tab + Enter submits.
- **2048:** arrows move, R restarts, Tab + Enter activates Finish & share.

Pixel requires Kitty Unicode placeholders; it does not turn arbitrary webpages into native terminal text. Its browser text remains part of the rendered image, at full image resolution — there is no low-resolution half-block fallback. Pi 1.7 needs `--tui-mode fullscreen` for component mouse dispatch.

### Inline card lifecycle

The following lifecycle describes `present_web_component`. A2UI surfaces have a different, persistent lifecycle described below.

The card remains in the conversation after closing or submission. It is capped at 96 columns and 22 image rows (smaller in short terminals), leaving conversation text and the editor in their normal layout. Clicking an open card gives it keyboard focus; typing in the editor does not forward that input to the browser.

Nothing waits for the user. The tool returns `{"status":"displayed"}` at once and the card belongs to the user's turn: while the agent is still running the newest presentation is queued (`Ready · renders when you take your turn`) and it is mounted when the run settles. **Only one component is rendered at a time** — presenting another replaces the visible card, and reopening an older one replaces the newer. Interacting with a component sends its value back as a `web-component-response` follow-up that starts an agent turn; typing a prompt instead closes the card and runs normally. **Cards are closed when the user's turn ends** — a typed prompt, an interrupt, a submission — so each turn starts from a clean screen. To show several widgets together, compose them into one component (just nest the tags; see §Composition below) instead of presenting several cards.

The user keeps the keyboard unless they choose a card: opening a card never steals focus from the editor, clicking a card's header focuses it, `Esc` returns the keyboard to the editor and `Ctrl+Q` closes the focused card. A closed card collapses to its title, result and a clickable reopen control; **one recently collapsed browser is cached for up to two minutes**, preserving its live DOM/game state. Its terminal updates stop, but its JS/timers may keep running; this is not a frozen browser checkpoint. Cache expiry, a submission, an error or session changes release the runtime; the saved card still reopens from its original HTML as a new instance. The header distinguishes `[Reopen]` (cached) from `[Open]` (new instance).

A submission can only be reported once. If the user submits after the card was closed — or from a cache-reopened card — a separate `web-component-response` follow-up message carries its `cardId`, title and JSON value to the agent. It triggers an agent turn when idle, or queues after the current turn. Hidden cached runtimes cannot emit unsolicited responses. Manual `/web-component` cards behave identically and do not call the model until the user acts.

Session history restores closed cards from the tool arguments (manual demos use durable TUI-only entries). Component-based cards also persist the resolved presentation in their tool details, so a restored session reopens them without re-reading the component directory. History rendering never starts browsers. JavaScript heap state is not serialized across process/session restarts.

## A2UI surfaces

The extension uses the A2UI v1.0 TypeScript SDK and renders its Basic Catalog as Web Components in Pixel. The agent can:

1. Call `list_a2ui_catalogs({includeSchemas:true})` to discover the Basic and Pi session catalogs.
2. Call `present_a2ui({title, messages})` with a `createSurface` message and optional initial updates. Each call creates one surface; up to four can remain active, with one card visible at a time.
3. Call `update_a2ui({surfaceId, messages})` with ordered `updateComponents`, `updateDataModel`, `deleteSurface`, `callRendererFunction`, or `agentFunctionResponse` messages. For a `callRendererFunction` without a surface, use `call_a2ui_renderer({message})`. Actions and function requests arrive as `a2ui-response` follow-ups. Actions do not close the surface. Users can list surfaces with `/a2ui-surfaces` and permanently dismiss one with `/a2ui-close <surfaceId>`.
4. Register a new custom element with `register_session_web_component`, then use the `SessionWidget` component from `urn:pi:a2ui:session-components:v1`. It can be introduced by a later update as well as at creation.

For example, after registering a `rating-widget` element, an A2UI component can bind it to local state and submit that state:

```json
{
  "id": "rating",
  "component": "SessionWidget",
  "@catalogId": "urn:pi:a2ui:session-components:v1",
  "name": "rating-widget",
  "model": { "@path": "/rating" },
  "action": { "event": { "name": "rated", "context": { "value": { "@path": "/rating" } } } }
}
```

A complete example is [`examples/a2ui-rating-widget.html`](examples/a2ui-rating-widget.html) with [`examples/a2ui-rating-surface.json`](examples/a2ui-rating-surface.json): register the HTML as `rating-widget`, then pass the JSON messages to `present_a2ui`.

A `SessionWidget` receives resolved state through its element's `.model` property, **not** `window.pi.model`. It emits `pi:update` with JSON detail to update a writable `model` binding locally, or `pi:submit` to update that binding and invoke the declared A2UI action. Both events must bubble and be composed. If the registration supplies `dataSchema`, its root type, required fields and top-level property types are checked shallowly; an invalid submission displays an error and does not dispatch the action. For a submission to populate `action.event.context`, bind `model` to a path and reference that path in the action. Registrations use self-contained HTML with exactly one `customElements.define` matching the registered name; the renderer loads its scripts into the isolated surface. Existing standalone components can still use `window.pi` and `present_web_component`.

Surface snapshots and session registrations are rebuilt from the active Pi session branch without starting a browser. Agent-supplied updates are replayed from their persisted tool arguments; local user edits are included in restored snapshots only when `sendDataModel:true` causes them to be sent in A2UI metadata. With that flag enabled, current model state is also included when a new Pi agent turn begins. Reopening starts a fresh browser, not a serialized JavaScript heap. A manually closed A2UI card remains cached until it is deleted or the session changes, so its scripts may continue running. Surface and message sizes are bounded; only the Basic and Pi session catalogs are installed. The Pixel sandbox blocks network access and external windows, so network-dependent Basic Catalog functions and media cannot work as on an unrestricted browser. The SDK is used for protocol processing, but this project has not yet passed an independent full v1.0 conformance suite.

Generated components and the A2UI renderer share the same sandboxed surface: generated code can read that surface's data and forge events. A reported action is untrusted data, **not proof of human authorization**; require a trusted Pi confirmation for consequential operations.

## Tools

The extension registers seven `exposure: "model-only"` tools: `present_web_component`, `list_web_components`, `register_session_web_component`, `present_a2ui`, `update_a2ui`, `list_a2ui_catalogs`, and `call_a2ui_renderer`. Call the presentation tools directly, not through codemode/nested execution: their tool rows hold the interactive cards.

### present_web_component

```ts
type Args =
  | {
      component: string; // registered name, or a path to a directory/.html file
      data?: unknown; // JSON data model, ≤64 KiB (defaults to meta.json defaultData)
    }
  | {
      html: string; // ad-hoc self-contained document/fragment, max 256 KiB
      title: string; // 1–120 characters
      data?: unknown; // also injected as window.pi.model
    };
```

Exactly one of `component` and `html` is accepted. Supply the **implementation**, not only a custom tag. Standard custom-element names are lowercase and hyphenated, such as `ask-user-selection`, not JSX-style `AskUserSelection`.

Every call is fire-and-forget: it renders the component and returns `{"status":"displayed"}` immediately. There is no wait, no timeout and no blocking result. Interactive and purely presentational components are treated identically — a chart that never submits is just a chart the user ignores.

```html
<hello-user></hello-user>
<script type="module">
  class HelloUser extends HTMLElement {
    constructor() {
      super();
      const root = this.attachShadow({ mode: "open" });
      root.innerHTML = `
        <style>
          :host { display: block; padding: 32px; font: 24px system-ui; }
          button { font: inherit; padding: 16px; }
          button:focus-visible { outline: 3px solid orange; }
        </style>
        <button>Choose this option</button>
      `;
      root.querySelector("button").addEventListener("click", (event) => {
        event.currentTarget.dispatchEvent(
          new CustomEvent("pi:submit", {
            detail: { choice: "hello" },
            bubbles: true,
            composed: true,
          }),
        );
      });
    }
  }
  customElements.define("hello-user", HelloUser);
</script>
```

`pi:submit` is an ordinary DOM CustomEvent. An event originating inside Shadow DOM needs `bubbles: true` and `composed: true` to reach the completion bridge. A submission closes the card and is delivered to the agent as a `web-component-response` follow-up, as described above.

The detail is JSON-serialized in the browser and validated in Pi: at most 64 KiB UTF-8, finite JSON numbers, and 32 levels of nesting. Cycles, BigInt and undefined cannot be submitted. Normal JSON.stringify conversion rules apply to the original value.

### Reusable components

A reusable component is a directory of files. `component.html` holds one self-contained custom element; `meta.json` declares the purpose, defaults and data contract. No build step and no registration call.

```text
.pi/web-components/rating-form/
├── component.html   # required
└── meta.json        # title, description, defaultData, dataSchema, a11y
```

| Scope   | Location                                                    | Notes                                                                         |
| ------- | ----------------------------------------------------------- | ----------------------------------------------------------------------------- |
| Project | `<project>/.pi/web-components/<name>/`                      | Committed; a nearer ancestor shadows a farther one.                           |
| Global  | `~/.pi/web-components/<name>/` or `$PI_WEB_COMPONENTS_HOME` | Available in every project.                                                   |
| Ad hoc  | any directory or `.html` file                               | Never discovered by name; `project:`/`global:`/`path:` prefixes disambiguate. |

Names are lowercase, digits and hyphens, and must equal the directory name. `present_web_component({component:"rating-form", data:{...}})` resolves project → global; `data` replaces `defaultData` and is checked shallowly against `dataSchema.required` and `dataSchema.properties[].type` before rendering.

A component can compose others just by nesting them: the loader scans the document for custom-element tags (markup and `document.createElement("…")`), resolves each one by name in the registries (project ancestors nearest first, then global) and bundles it recursively, deduplicated and cycle-checked, ahead of the parent. No declaration is needed — `.pi/web-components/review-panel` has no `uses` at all:

```html
<review-panel></review-panel>
<script type="module">
  class ReviewPanel extends HTMLElement {
    connectedCallback() {
      this.attachShadow({ mode: "open" }).innerHTML = `<bar-chart></bar-chart><rating-form></rating-form>`;
    }
  }
  customElements.define("review-panel", ReviewPanel);
</script>
```

Children read the same `window.pi.model`, and a child's `pi:submit` crosses both shadow roots, so one card still yields exactly one result. Dependencies may be names (`bar-chart`), registry-qualified (`global:rating-form`) or paths relative to the parent (`../shared/chip`). Bundling errors are repairable: `UNKNOWN_COMPONENT`, `CYCLIC_COMPONENT`, `DUPLICATE_TAG` (two components defining the same tag) and `TOO_LARGE` when the bundle exceeds 256 KiB.

Inside the browser the renderer injects a frozen bridge **before** any component script:

```ts
window.pi = { component, source, title, model, meta };
```

`model` is the data model. Components read it in `connectedCallback`, or listen for the single `pi:data` event dispatched on `document` at `DOMContentLoaded`. Presenting again creates a new instance with the new model. The full contract — meta fields, layout budget, sandbox restrictions, accessibility duties and the submit payload rules — is [docs/COMPONENT-CONTRACT.md](docs/COMPONENT-CONTRACT.md). The loader lints high-confidence violations (remote assets, network APIs, `eval`, workers, frames, `<base>`, `<form action>`) and rejects them with an error `code` and a `component.html:<line>` prefix before a browser starts.

### list_web_components

Takes no arguments. Returns every component in the project registries and the global registry with its name, purpose, data fields, bundled dependencies and source, so the agent selects a component instead of hand-writing one. Malformed component directories are reported with their loader error, and a referenced tag that is neither defined nor installed is reported as a warning.

### Results

```json
{"status":"displayed"}
{"status":"error","code":"UNKNOWN_COMPONENT","message":"..."}

// later, when the user interacts:
{"cardId":"call_12","title":"Rating","value":{"score":5}}   // web-component-response follow-up
```

For games, keep state and per-move logic inside the component. Share a final snapshot on an explicit Finish/Share action. Individual moves do not invoke the model; display frames are not sent to the model. If the next step needs another component, present it again — the previous card is gone.

## Pixel integration design

```text
Pi tool -> private Electron guest -> opaque-origin sandbox iframe
                    |
           Chromium offscreen rendering
                    |
              Pixel native engine
                    |
        private graphics FD, NOT /dev/tty
                    |
       bounded Kitty-upload decoder/firewall
                    |
    Pi tool/message row: upload + Unicode placeholders
                    |
                 terminal
```

`renderCall` owns a stable inline card component with `renderShell: "self"`; `renderResult` does not duplicate it. The manager obtains Pi's TUI via a zero-height lifecycle widget and uses native focus/mouse dispatch. The widget renders no content and preserves Pi 1.7's existing editor spacing; its dispose hook cleans up browser processes on `/reload`, when a shutdown event is not guaranteed. It never calls `ctx.ui.custom()`, `showOverlay()` or replaces the editor.

The Unix-socket embedding handshake uses `PIXEL_EMBED`, `init`, `placed`, layout and focus messages. Pixel writes inline, compressed RGBA image uploads to a private FD (`PIXEL_TTY=/dev/fd/3`). Only complete virtual Kitty uploads for the interaction's allocated image ID are admitted to Pi. Screen switches, cursor moves, arbitrary OSC/text, unrelated IDs, and file/shared-memory terminal reads are never forwarded.

**Pi remains the terminal owner.** The guest does not read Pi's stdin, change the real terminal's raw/mouse/alternate-screen modes, or directly write to its TTY. Uploads live in the Pi component's rendered lines, so a full redraw can replay image data after Pi clears placements. Unicode placeholder coordinates include the high image-ID byte: Pi's 31-bit image IDs are not truncated to RGB's 24 bits.

Keyboard/paste/pointer requests use a private, acknowledged input channel and serial CDP dispatch in the trusted guest. Results/readiness/ACKs have a separate reply FD rather than sharing stdout with browser/native logs; streaming UTF-8 decoding preserves large Unicode results across pipe boundaries. This avoids upstream's overlapping asynchronous Enter/character dispatch when several keys arrive together. Paste uses `Input.insertText`, **not an implicit write to the system clipboard**. Layout continues through the Pixel host protocol. Pi owns keyboard routing; a cached offscreen page retains its internal browser focus so resuming does not discard a control focused inside Shadow DOM. This is an adapter, not an unchanged copy of the standalone example.

Node's private stdio sockets are normally nonblocking, and Pixel marks the output FD nonblocking during native initialization. The guest restores blocking mode on that private FD after initialization so terminal backpressure does not terminate the engine with EAGAIN. This is a version-pinned interoperability detail, covered by the real-Pi PTY tests.

Pixel CSS scaling is derived from Pi's terminal cell height (an 18px baseline), not the desktop monitor under the mouse cursor. This keeps logical-size terminal reports from accidentally halving the CSS viewport on Retina displays and also avoids assuming the browser host and terminal have the same screen density.

Pixel frames are event-driven and only the latest complete frame is retained. **The current embedded transport sends full compressed RGBA frames**, not end-to-end zero-copy surfaces or a complete damage-patch stream. Browser-to-Pixel offscreen surfaces benefit from upstream's native infrastructure, but this adapter still copies/encodes terminal image data and replays it when Pi redraws. No particular frame rate or latency is guaranteed.

## Standards, isolation and limits

Custom Elements, lifecycle, observed attributes, Shadow DOM, slots, stylesheets, layout and DOM events are implemented by real Chromium. No component DSL, React rewrite or emulated DOM is required. The Pixel runtime's own implementation uses React; generated components do not need to. Supported browser features depend on the selected engine version, sandbox and CSP. We do not claim full Web Platform Tests conformance.

A component is **closed by contract**: exactly one custom element rendered into its own open shadow root, no global styles (`html`/`body`/`:root`/bare `*`), no `document`/`window` writes and no new globals — the only permitted global interaction is reading `window.pi` and dispatching `pi:submit`. This is a must, not a recommendation, and it is intentionally not lint-enforced: a regex cannot prove scoping. It is what makes composing several components into one card safe.

Generated JS does **not** run in Pi or Electron's privileged main process. It runs in an opaque-origin iframe with scripts and form events enabled. The trusted host preload exposes no Node/Pixel bridge to it. Native Node integration is disabled in renderer/subframes, context isolation and sandboxing are enabled, permissions are denied, and the Electron profile/HOME are private to the interaction. Provider credentials, NODE_OPTIONS and normal browser profiles are not inherited by the guest.

CSP allows self-contained inline/data/blob code and assets while blocking remote resources, eval, workers, nested frames, base URLs and form navigation. Browser-context/session request interception adds a second layer. Reusable components are additionally linted before launch and rejected with a code, a line number and a repairable message: remote `src`/`href`/`url()`, `fetch`/`XHR`/`WebSocket`/`EventSource`, `eval`/`new Function`/workers/dynamic `import()`, `<iframe|object|embed|base>`, `<form action>`. Popups/downloads are denied, audio is muted, and file chooser dialogs are intercepted. Results are sender/channel checked and validated again in Pi. Terminal text is sanitized. Submission, errors, abort, session cleanup and cache eviction tear down the process group, sockets and private directory, including startup cancellation. Ordinary collapse retains only the bounded short-lived cache described above.

**This is not a hardened hostile-code execution service.** Chromium vulnerabilities, OS resource exhaustion, background browser traffic and networking outside ordinary resource interception are not ruled out. There are no OS CPU/memory quotas or OS-level network firewall. Use additional process/container isolation for actively adversarial code. Shadow DOM is encapsulation, not a security boundary.

A component can submit programmatically: its result is **untrusted component data, not proof that a human authorized a consequential action**.

Current limitations:

- TUI only. RPC, print and JSON modes return an explicit unsupported-mode error.
- One rendered component at a time (compose several widgets by nesting them in one component) and one short-lived cached browser per closed card. Cards are closed when the user's turn ends; JS heap state is not checkpointed across closing or session restarts.
- Kitty Unicode placeholders required for Pixel; a generic Kitty-upload capability is not proof of placeholder support.
- Terminal-cell mouse precision; no precise IME candidate-window positioning.
- Per-keystroke forwarding, not a faithful physical key-hold/release stream.
- No terminal accessibility-tree/text projection and no guaranteed video-game frame rate.
- Native Pixel backend is pinned and tested here on macOS x64. Other supported upstream platforms need their own integration verification.

## Development and verification

```sh
pnpm fmt              # oxfmt: write formatting fixes
pnpm fmt:check        # oxfmt: verify formatting only
pnpm lint             # oxlint, type-aware via oxlint-tsgolint
pnpm lint:fix         # oxlint with autofixes
pnpm typecheck
pnpm test             # all unit and real-Pixel tests
pnpm test:unit        # no browser required (includes the component registry/contract tests)
pnpm test:pixel       # Pixel frame/placeholder units + real patched-Electron tests
pnpm test:pixel-tui   # Pixel in the real Pi CLI, including counter/resize/reopen
```

CI runs `pnpm fmt:check`, `pnpm lint`, `pnpm typecheck` and the browser-free unit suite on every push and pull request. Real Pixel tests are explicitly skipped if its runtime is not installed. Run `pnpm setup:pixel` to enable them locally. The PTY test requires Python 3 and a POSIX PTY, and makes no LLM/API calls.

The Pixel PTY test opens a counter below synthetic response/thinking text, increments it, resizes Pi, collapses it, **clicks its actual terminal coordinates to reopen**, and verifies its count is retained. A headless xterm replay asserts the image is below the text, never exceeds 22 rows, and leaves no image cells over text after collapse. It then tests selection and 2048 and checks that the guest never switches Pi's alternate screen. A separate integration test uses Pi's real ToolExecutionComponent to verify tool-row placement and click forwarding. These are terminal-layout/protocol/state tests, not a physical-terminal screenshot claim.

See [counter](examples/counter.html), [selection](examples/selection.html), and [2048](examples/2048.html) for standalone ad-hoc components, [.pi/web-components](.pi/web-components) for three contract-conformant reusable components (`rating-form`, `bar-chart`, and the composed `review-panel`), [docs/COMPONENT-CONTRACT.md](docs/COMPONENT-CONTRACT.md) for the normative contract, [skills/web-components](skills/web-components) for the authoring skill, and [NOTICE](NOTICE) for upstream attribution.
