# Web Component contract

A **component** in this extension is a directory on disk that defines exactly one
standards-native Custom Element, declares what data it needs, and renders inside
the inline terminal card. Writing a component means writing files — no build
step, no registration call, no bundler.

This document is the normative contract. `present_web_component` and the loader
reject every violation they can detect mechanically, including the exactly-one-custom-element
rule for directory components; contract rules that need semantic analysis (such as
"do not leak into globals") remain the author's responsibility.

---

## 1. Where components live

| Scope   | Directory                              | Purpose                                                                                                                                                                                                                                    |
| ------- | -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Global  | `~/.pi/web-components/<name>/`         | Reusable across every project (override the root with `PI_WEB_COMPONENTS_HOME`).                                                                                                                                                           |
| Project | `<project>/.pi/web-components/<name>/` | Committed with the repository and shared with the team. Found in the working directory and every ancestor, nearest first.                                                                                                                  |
| Ad hoc  | any directory or `.html` file          | `/tmp/experiments/chart/`, `./scratch.html`. Never discovered by name. Standalone `.html` files may be plain markup; directory components must define one element.                                                                         |
| Session | active Pi session branch               | Registered with `register_session_web_component` and resolved explicitly as `session:<name>`. Reconstructed from successful tool results on resume, fork or tree navigation without executing code. Source is saved in Pi session history. |

Resolution order for a bare name is **project ancestors (nearest first) → global**.
A nearer registry shadows a farther one with the same name. Single HTML files may
also sit directly in a registry root (`<root>/sparkline.html`) and resolve as a
component without `meta.json`.

Names **MUST** match `^[a-z][a-z0-9-]{0,63}$` and **MUST** equal the directory
name. Explicit references are accepted too: `project:name`, `global:name`,
`path:./dir`, and `session:name`. Session names additionally contain a hyphen and
must match the single custom element defined in their self-contained HTML. Session
registrations cannot be overwritten; use a new name. The registry holds at most
32 components and 2 MiB of component HTML per live session. Unlike filesystem
components, session components do not automatically bundle dependencies.

```text
rating-form/
├── component.html    # required: the custom element
└── meta.json         # optional, strongly recommended
```

A component may also **compose** others (their markup and scripts are bundled into
the same document); see §5.

## 2. `meta.json`

Everything except `description` is optional. Unknown keys are ignored.

| Field         | Type                | Default        | Meaning                                                                                                                         |
| ------------- | ------------------- | -------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `name`        | string              | directory name | Must match the directory name and the name pattern.                                                                             |
| `title`       | string, 1–120 chars | humanized name | Card header.                                                                                                                    |
| `description` | string, ≤300 chars  | `""`           | One sentence: what it shows and when to use it. The model selects components from this line.                                    |
| `tags`        | string[], ≤8        | `[]`           | Free-form grouping.                                                                                                             |
| `uses`        | string[], ≤16       | `[]`           | Extra dependencies the markup does not name — e.g. a tag built from data. Nested custom elements resolve automatically; see §5. |
| `autoUses`    | boolean             | `true`         | When `false`, only `uses` is bundled and undeclared custom elements are left alone.                                             |
| `defaultData` | JSON                | `null`         | Model used when the caller passes no `data`.                                                                                    |
| `dataSchema`  | JSON Schema object  | —              | Documented to the model; root `type`, `required` and top-level `properties[].type` are checked shallowly before rendering.      |
| `a11y`        | string, ≤500 chars  | —              | Human-readable text alternative for the rendered surface.                                                                       |
| `version`     | number              | —              | Authoring convenience; not used for resolution.                                                                                 |

`data` passed by the caller **replaces** `defaultData`; there is no merge. Data is
bounded to 64 KiB, finite numbers and 32 levels of nesting.

## 3. `component.html`

- **MUST** be one self-contained document or fragment. The HTML, the injected
  `window.pi` bridge (model plus `meta.json`) and a caller-supplied data model share a
  combined 256 KiB limit, so large data or schemas reduce the room left for HTML.
- **MUST** define exactly one custom element with a lowercase hyphenated name via
  `customElements.define`, and render **all** of its markup and styles into its own
  shadow root (`this.attachShadow({ mode: "open" })`). No light-DOM content, no
  `<style>`/`<link>` outside the shadow root, and no `:root`, `html`, `body` or
  bare `*` selectors: a component is closed, it does not style the page it is
  mounted in.
- **MUST NOT** leak into the global scope. Do not write to `document`, `window`
  or `globalThis` (`document.body`/`document.head` mutations, top-level
  `document.addEventListener`, new globals, prototype patches), do not dispatch
  events on `document`/`window` other than the `pi:` contract, and do not rely on
  another component's globals. The only permitted global interactions are reading
  `window.pi` and dispatching `pi:submit` from inside the element.
- These two rules are **requirements, not recommendations**, and they are
  deliberately not checked by the loader: a regex cannot prove scoping, and a
  component that hides its global writes would only evade it. `list_web_components`
  never sees them either. They are enforced by review and by the fact that a
  leaked component visibly breaks its siblings in the same composed card.
- **MUST NOT** load anything over the network. Inline all CSS/JS; use `data:` or
  `blob:` URLs for images, fonts and media.
- **MUST NOT** use `eval`, `new Function`, workers, dynamic `import()`, `<iframe>`,
  `<object>`, `<embed>`, `<base>`, or `<form action>`.
- **MUST NOT** use `fetch`, `XMLHttpRequest`, `WebSocket` or `EventSource`.
- **SHOULD** stay within **96 terminal columns × 22 rows** and lay out
  responsively down to ~40 columns. The card shrinks in smaller terminals.
- **SHOULD** use ≥16 px text, WCAG AA contrast, a visible focus ring, and
  keyboard-reachable controls. `Escape` returns keyboard focus to Pi's editor and
  is never delivered to the component, so do not bind it. The default page background is `#151821` with
  `#edf2ff` text and an 18 px system font stack.

The renderer prepends a strict CSP (`connect-src 'none'`, `frame-src 'none'`,
`form-action 'none'`, `base-uri 'none'`, inline scripts/styles and `data:`/`blob:`
assets only) plus the submit adapter **before** the component markup, so component
scripts run after the bridge in §4 and before any interaction.

The loader rejects obvious violations before a browser starts, returning an error
`code` of `REMOTE_RESOURCE`, `RESTRICTED_API`, `NESTED_FRAME`, `FORM_NAVIGATION`,
`INVALID_COMPONENT`, `INVALID_META`, `INVALID_DATA`, `TOO_LARGE`,
`UNKNOWN_COMPONENT` or `INVALID_ARGUMENTS`, plus a `component.html:<line>` message
for lint failures.

## 4. The bridge

Before any component script runs, the renderer defines a frozen global:

```ts
window.pi = {
  component: string,          // resolved component name ("inline" for ad-hoc HTML)
  source: "project" | "global" | "path" | "inline" | "session",
  title: string,              // card title
  model: unknown,             // the data model (after defaultData)
  meta: { ... } | null,       // the parsed meta.json, for ad-hoc HTML: null
};
```

For `present_web_component`, when the document finishes parsing, the renderer dispatches one `pi:data` event on
`document` with `detail === window.pi.model` (bubbles, so `window` listeners see
it too). Components may read `window.pi.model` synchronously in the constructor or
`connectedCallback`; there is no stream of later updates — presenting again creates
a **new instance** with new data.

To answer, dispatch a `CustomEvent` named `pi:submit`:

```js
this.dispatchEvent(
  new CustomEvent("pi:submit", {
    detail: { score: 5, comment: "nice" }, // any JSON value, ≤64 KiB
    bubbles: true, // required inside Shadow DOM
    composed: true, // required inside Shadow DOM
  }),
);
```

A `pi:submit` closes the card and reports its value to the agent as a follow-up
message; the tool call already returned `displayed` long before. Payload rules: JSON only
(no `undefined`, `BigInt` or cycles), finite numbers, ≤64 KiB UTF-8, ≤32 levels of
nesting. If the card was closed or the tool already returned, the submission is
delivered to the agent as a `web-component-response` follow-up instead.

For A2UI, a session component can instead be rendered as `SessionWidget` from `urn:pi:a2ui:session-components:v1`. It receives resolved data in its `.model` property (not `window.pi.model`). Emit `pi:update` with JSON detail to update a bound model locally, or `pi:submit` to update it and invoke the widget's declared A2UI action. Both events need `bubbles: true` and `composed: true`. A supplied `dataSchema` is checked shallowly for its root type, required fields and top-level property types; invalid submissions do not dispatch the action. Bind `model` to a writable `@path` and reference that path in the action context to send the submitted value. The wrapper stops these events from reaching the standalone submit bridge.

Also reserved: the `pi:` event prefix. Do not invent other `pi:*` events; future
versions may claim them.

## 5. Composition: several components in one card

Only one card is rendered at a time, so "several widgets" means one component that
composes the others. **Nesting is enough — nothing is declared:**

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

The loader scans this document for custom-element tags (markup and
`createElement("…")`), resolves each one by name in the registries — project
ancestors nearest first, then global — and bundles it, recursively. The live
example is [`.pi/web-components/review-panel`](../.pi/web-components/review-panel),
which has no `uses` at all. `meta.json` `uses` stays available for tags the scan
cannot see (built from data) or files that define no tag; it is a supplement, not
a requirement.

Guarantees the loader provides:

- **Order** — every dependency's markup and script is appended before the parent's,
  so all child elements are defined before the parent connects and nests them.
- **Deduplication** — a dependency shared by two parents is bundled once.
- **Cycle detection** — `CYCLIC_COMPONENT` names the loop.
- **Tag uniqueness** — two bundled files defining the same tag fail with
  `DUPLICATE_TAG` (a second `customElements.define` would throw in the browser).
- **Budgets and lint apply to the whole bundle** — 256 KiB and the sandbox
  restrictions of §3, reported as `composed bundle line N`.
- **Unresolved tags are reported, not fatal** — a tag that is referenced but
  neither defined nor installed appears in `list_web_components` as a warning, so
  typos surface without breaking a component that creates its children at run
  time.

Composition rules:

- **Dependencies are implicit.** Writing `<custom-panel><custom-input/></custom-panel>`
  is enough: every custom-element tag a document mentions — in markup or via
  `document.createElement("…")` — is looked up by name in the registries
  (project ancestors nearest first, then global) and bundled recursively. Tags the
  file itself defines are never treated as dependencies, and a component never
  loads itself.
- `meta.json` `uses` is only for what the static scan cannot see (a tag built from
  a variable, a file with no tag of its own) and is bundled as before. No
  declaration is needed for plain nesting.
- A referenced tag that is neither defined in the bundle nor installed is a
  **warning**, not an error: it usually means a typo, so `list_web_components`
  reports it as `~ <component>: component.html: <tag> is neither defined here nor
  installed`. A tag that is meant to stay undefined (created at runtime by a
  parent) is fine to ignore.
- Children read the same `window.pi.model`; the top-level component's `dataSchema`
  validates that shared model. Shape it so every child finds its own fields.
- A child's `pi:submit` crosses both shadow roots, so one card still produces
  exactly one result. A parent may also listen for `pi:submit` and transform it.
- Explicit `uses` entries may be names, registry-qualified (`global:rating-form`),
  or paths relative to the parent directory (`../shared/chip`). Explicit and
  implicit dependencies are deduplicated by file and bundled children-first.
- A dependency's own `meta.json` `title`/`description` are not shown; the card
  uses the top-level component's.
- Set `"autoUses": false` to opt out (deterministic bundles, or a component that
  intentionally references tags it does not own).

## 6. Lifecycle: render and forget

`present_web_component` **renders and returns**. There is no wait, no timeout and
no blocking result:

- The tool returns `{"status":"displayed"}` immediately and the agent finishes its
  turn normally. While the agent is still running, the newest presentation is
  queued (`Ready · renders when you take your turn`) and mounted when the run
  settles, so components appear in the user's turn.
- **Only one component is rendered at a time.** Presenting another replaces the
  visible card (which stays reopenable); reopening an older card replaces the
  newer one. Use §5 composition for several widgets. Interactive and purely
  presentational components are treated identically; a chart that never submits
  is simply ignored.
- The user chooses one of two paths:
  1. **Interact** — a `pi:submit` closes every rendered component and delivers the
     value to the agent as a follow-up that stands in for the component's result.
     The typed prompt is skipped.
  2. **Type a prompt** — the typed input closes every rendered component and is
     delivered as a normal user message.
- **Cards are closed when the user's turn ends**: a typed prompt, an interrupt, or
  a submission. Nothing survives into the next turn.
- Opening a card never takes the keyboard from the editor. Clicking a card's
  header focuses it; `Esc` returns the keyboard to the editor; `Ctrl+Q` closes the
  focused card. `Ctrl+Alt+W` focuses the newest card.
- A closed card collapses to its title and a reopen control. One recently closed
  browser is cached for two minutes, then destroyed; reopening later starts a new
  instance. A closed card can still report a submission once, as a follow-up.
- Keep per-move logic (game rules, sliders, filters) inside the component. Call
  `pi:submit` only on an explicit Finish/Share action, with the full state the next
  step needs.
- A submission is **data, not consent**: never treat a value as authorization for
  a destructive or external action.

## 7. Accessibility in a pixel surface

The terminal shows pixels; the browser accessibility tree does not reach the user.
Therefore:

- The card `title` and the submitted summary are the **only** announced text. Put
  the essential outcome in the payload and keep the title meaningful.
- Everything must be operable with `Tab` / `Shift+Tab` / `Enter` / `Space` /
  arrows. Mouse-only controls are unusable for many users and in keyboard focus
  mode.
- Do not encode information only in color, hover state, or animation.
- `meta.json a11y` is a one-sentence description of how the surface reads and
  operates; write it for a person who cannot see the image.

## 8. Minimal example

```text
~/.pi/web-components/rating-form/
├── component.html
└── meta.json
```

`meta.json`

```json
{
  "description": "Collect a 1–5 star rating with an optional comment.",
  "defaultData": { "score": 3 },
  "dataSchema": {
    "type": "object",
    "properties": { "score": { "type": "integer" }, "comment": { "type": "string" } },
    "required": ["score"]
  },
  "a11y": "Five star buttons, Tab to move, Enter to submit."
}
```

`component.html`

```html
<rating-form></rating-form>
<script type="module">
  class RatingForm extends HTMLElement {
    connectedCallback() {
      const model = window.pi?.model ?? { score: 3 };
      const root = this.attachShadow({ mode: "open" });
      root.innerHTML = `
        <style>
          :host { display:block; font:20px system-ui,sans-serif; color:#edf2ff; padding:16px }
          .stars { display:flex; gap:8px }
          button { font:inherit; padding:8px 14px; border-radius:10px; border:1px solid #555;
                   background:#20242f; color:inherit; cursor:pointer }
          button[aria-pressed="true"] { background:#3b6ef5; border-color:#7aa2ff }
          button:focus-visible { outline:3px solid #ffb020 }
        </style>
        <div class="stars" role="group" aria-label="Rating"></div>
        <button class="submit" type="button">Submit rating</button>
      `;
      let score = Number(model.score) || 0;
      const stars = root.querySelector(".stars");
      const paint = () => {
        stars.innerHTML = "";
        for (let value = 1; value <= 5; value++) {
          const button = document.createElement("button");
          button.type = "button";
          button.textContent = value + "★";
          button.setAttribute("aria-pressed", String(value === score));
          button.addEventListener("click", () => {
            score = value;
            paint();
          });
          stars.append(button);
        }
      };
      paint();
      root.querySelector(".submit").addEventListener("click", () => {
        this.dispatchEvent(
          new CustomEvent("pi:submit", {
            detail: { score },
            bubbles: true,
            composed: true,
          }),
        );
      });
    }
  }
  customElements.define("rating-form", RatingForm);
</script>
```

## 9. Checklist before you ship a component

1. `component.html` defines one hyphenated custom element, renders into its own
   open shadow root, and reads `window.pi.model`.
2. Nothing leaks: no global styles, no `document`/`window` writes, no top-level
   listeners, no new globals.
3. `meta.json` name equals the directory, and `description` tells the model when
   to use it.
4. No remote URLs, `fetch`, `eval`, workers, frames, `<base>` or `<form action>`.
5. Fits 96×22 cells; readable at a glance; no horizontal scrolling.
6. Fully keyboard-operable with a visible focus ring.
7. Submits one explicit JSON payload (the full state), or has no controls at all.
8. `a11y` describes the surface in one sentence.
9. Stacks other components by nesting their tags rather than expecting several
   cards; children's tags are unique and defined once. Use `meta.json` `uses` only
   for tags the static scan cannot see.
10. Verified once with `/web-component <name>` and discoverable via
    `list_web_components`.
