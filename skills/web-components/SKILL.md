---
name: web-components
description: Author, edit, or debug reusable pi-web-components UI (Custom Elements rendered inline in Pi's terminal card). Use when asked to build a reusable terminal UI component, a chart/form/picker/panel as a Web Component, to add a component to .pi/web-components or ~/.pi/web-components, when present_web_component fails with a contract or data-schema error, or when a user wants existing web components listed or reused.
---

# Writing reusable Web Components

A component is a **directory of files**, not code passed to a tool. The renderer
loads it, injects a data model, and renders it in an inline terminal card that the
user can click, keyboard-operate, close and reopen.

Read `../../docs/COMPONENT-CONTRACT.md` (relative to this skill directory) before
writing anything non-trivial; it is the normative contract. This file is the
working loop and the checklist.

## Where to write

| Scope | Path | When |
| --- | --- | --- |
| Project | `<project root>/.pi/web-components/<name>/` | Default. Committed and shared with the team. |
| Global | `~/.pi/web-components/<name>/` | Reused across repositories (or `$PI_WEB_COMPONENTS_HOME`). |
| Scratch | any directory or `.html` file | One-off experiments; not discoverable by name. |

`<name>` is lowercase letters, digits and hyphens, and **must equal the directory
name**. Ask before writing outside the project.

## Files

```text
<name>/
├── component.html   # required: one custom element, self-contained
└── meta.json        # title/description/defaultData/dataSchema/a11y (+ optional uses/autoUses)
```

Start from `assets/component-template/`. Copy it to
`.pi/web-components/<name>/`, rename the tag in `component.html`, the
`customElements.define` call, and (if present) `meta.json` `name` so all three
match the directory. `meta.json` `description` is what the model reads to choose
a component — write one concrete sentence ("Compare up to six metrics as a bar
chart"), not a slogan.

## Required shape

Every component is closed: one custom element, one open shadow root, nothing
written to the page or to globals. The loader does not check this — it is a
requirement on the author.

```html
<my-widget></my-widget>
<script type="module">
  class MyWidget extends HTMLElement {
    connectedCallback() {
      const model = window.pi?.model ?? {};      // the only global you may read
      const root = this.attachShadow({ mode: "open" });
      root.innerHTML = `<style>:host{display:block}</style>…`;
      // …interaction logic stays inside the component…
    }
  }
  customElements.define("my-widget", MyWidget);
</script>
```

No global styles (`html`, `body`, `:root`, bare `*`), no `document.body`/
`document.head` writes, no top-level `document.addEventListener`, no new globals.
Styles go inside the shadow root; listeners go on elements inside it.

Answer the agent with one explicit event (use `bubbles` **and** `composed` from
inside Shadow DOM):

```js
this.dispatchEvent(new CustomEvent("pi:submit", {
  detail: { /* the full state the next step needs */ },
  bubbles: true,
  composed: true,
}));
```

## Compose, don't stack cards

Only one card renders at a time. When a task needs several widgets, build one
component that nests the others — never call `present_web_component` repeatedly.

Just write the tags: dependencies resolve by name, no declaration needed.

```html
<review-panel></review-panel>
<script type="module">
  class ReviewPanel extends HTMLElement {
    connectedCallback() {
      this.attachShadow({ mode: "open" }).innerHTML =
        `<bar-chart></bar-chart><rating-form></rating-form>`;
    }
  }
  customElements.define("review-panel", ReviewPanel);
</script>
```

- The loader finds every custom-element tag in your document (markup and
  `createElement("…")`), resolves it in the registries (project nearest first,
  then global) and bundles it. Tags you define yourself are not dependencies, and
  a component never loads itself.
- `meta.json` `uses` is only for tags the scan cannot see (built from a variable)
  or files with no tag; entries may be names, `global:`/`project:`/`path:`
  references, or paths relative to the parent directory. `"autoUses": false`
  turns the scan off.
- The loader appends dependencies before the parent, deduplicates them, rejects
  cycles (`CYCLIC_COMPONENT`) and two files defining the same tag
  (`DUPLICATE_TAG`). A referenced tag that is neither defined nor installed is
  reported as a warning in `list_web_components`, so a typo is visible there.
- Children share `window.pi.model`, so shape the top-level `dataSchema` to hold
  every child's fields. A child's `pi:submit` bubbles through both shadow roots:
  one card, one result.

## Rules that get components rejected

- No network: no `src`/`href`/`url()` to `http(s)`, no `fetch`, `XHR`, `WebSocket`,
  `EventSource`, remote fonts or `@import`.
- No `eval`, `new Function`, workers, dynamic `import()`, `<iframe>`, `<object>`,
  `<embed>`, `<base>`, `<form action>`.
- Inline everything; use `data:`/`blob:` URLs for images.
- ≤256 KiB HTML, ≤64 KiB data model, 96×22 terminal cells, ≥16 px text.

Errors come back with a `code` (`REMOTE_RESOURCE`, `RESTRICTED_API`,
`NESTED_FRAME`, `FORM_NAVIGATION`, `INVALID_META`, `INVALID_DATA`, `TOO_LARGE`,
`UNKNOWN_COMPONENT`, `INVALID_COMPONENT`) and a `component.html:<line>` prefix —
fix the reported line, do not rewrite the component.

## Lifecycle: render and forget

- `present_web_component` returns `{"status":"displayed"}` immediately and never
  waits. Do not poll or re-present to check for an answer.
- Only one component is rendered at a time, and it appears when the user's turn
  starts. Presenting another replaces the previous card; nest components inside
  one card for several widgets instead.
- The user interacts (the value arrives later as a `web-component-response`
  follow-up, which starts a turn) **or** types a prompt. Either way every card is
  closed and a new turn begins.
- A submission ends the user's turn. If the next step still needs the component,
  present it again; nothing survives the turn boundary.
- Keep state in the component and submit once, on an explicit action, with the
  complete state the next step needs.

## Verify

1. `list_web_components` — the new component appears with its description and data
   fields (malformed directories are listed with their error).
2. `/web-component <name>` — opens it locally without a model turn.
3. Check keyboard-only use: `Tab`/`Shift+Tab`, `Enter`/`Space`, arrows; visible
   focus ring; readable contrast on the dark `#151821` background.
4. Ask: if the image were invisible, would the title and submitted payload still
   explain what happened? If not, put it in the payload and in `meta.json a11y`.

## Anti-patterns

- Re-implementing a component inline with `html` when a fitting one already exists
  in the registry — `list_web_components` first.
- Global CSS selectors that assume a light theme or a fixed pixel width.
- Mouse-only controls, `hover`-only affordances, color-only meaning.
- Multiple custom elements in one file, or a component that needs a second file it
  cannot inline.
- Using `window.parent`, popups, `localStorage` as a database, or assuming the
  component survives cache eviction (it does not).
- Submitting on every keystroke or every game move.
- Relying on `Escape` inside the component: it returns focus to the editor.
