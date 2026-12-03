# A2UI and just-in-time Web Components

The extension targets [A2UI v1.0](https://a2ui.org/specification/v1.0-a2ui.md). The official `@a2ui/web_core` and `@a2ui/lit` SDKs process the protocol and render Web Components. The Basic Catalog and the Pi session catalog are supported. An independent full v1.0 conformance suite has not yet been run; do not claim verified conformance.

## Layers

1. **Pi session and transport:** `present_a2ui` creates one surface and accepts initial `updateComponents` and `updateDataModel` messages. `update_a2ui` sends subsequent ordered messages for that surface, including deletion and function RPC; `call_a2ui_renderer` handles renderer RPC without a surface. `list_a2ui_catalogs` supplies the renderer capabilities and catalog schemas. Pi turn context advertises capabilities; custom follow-ups carry outbound A2UI messages and optional `a2uiRendererDataModel` metadata.
2. **A2UI processor:** the official SDK validates messages, manages each surface's state, resolves bindings and dispatches actions and function messages. A host-side SDK processor compacts agent-visible state into restorable snapshots without executing generated UI.
3. **Web Component renderer:** the SDK's Basic Catalog and a Pi `SessionWidget` wrapper run in Pixel's opaque-origin Chromium frame. The trusted SDK bundle is built locally from installed dependencies and is injected separately from the size-limited agent payload.
4. **Pi TUI host:** one card is visible at a time; up to four A2UI surfaces may exist. The user controls focus and dismissal. A2UI actions do not terminate a surface, and the surface persists across agent turns.
5. **Runtime component registry:** `register_session_web_component` validates and records an agent-generated self-contained HTML definition under an immutable session name. This is a Pi-specific mechanism, not an A2UI protocol message. The `SessionWidget` catalog entry selects an implementation by name and binds its `.model` property to A2UI data.

## Runtime components

The agent registers a single custom element, then uses `SessionWidget` with `@catalogId: "urn:pi:a2ui:session-components:v1"`, a static `name`, an optional dynamic `model` and an optional A2UI `action`. The element receives resolved data as `.model`; it emits composed, bubbling `pi:update` or `pi:submit` events with JSON detail. The wrapper writes the detail to a writable model binding. `pi:submit` also invokes the declared action. A component registered later can be installed into an already mounted surface through a Pi-specific side channel when an update first references it.

The registry is scoped to the active Pi session branch and reconstructed from successful registration tool results on resume, fork and tree navigation. Source code is persisted in session history; it is validated but not executed during restoration. Names cannot be replaced in the same branch. A client that lacks the Pi session implementation cannot render these widgets merely from their catalog schema.

## Lifecycle and state

`present_a2ui` creates a card; `update_a2ui` serializes concurrent updates per surface. The Pixel guest acknowledges accepted updates and returns renderer function results, agent function requests, actions and errors through the reply pipe. A user action starts a Pi follow-up without destroying the surface. A closed A2UI card remains cached and may be reopened; its scripts may continue to run. `deleteSurface` disposes it. Users can explicitly list surfaces with `/a2ui-surfaces` and dispose one with `/a2ui-close <surfaceId>`. Resources are capped at four surfaces, 32 session components, 2 MiB of registered component HTML, 256 KiB per surface/update bundle and 64 KiB per message/model.

Session history restores agent-supplied surface updates without starting a browser by replaying the persisted `update_a2ui` tool arguments; intermediate updates do not duplicate full snapshots in history. `sendDataModel:true` surfaces also snapshot their local model at each turn boundary and in action metadata so local edits can be restored; other surfaces replay only agent-supplied updates. Without that opt-in, unreported local edits are not restored. A restored card starts a new browser and does not restore the JavaScript heap. Pending RPC calls are not restored.

The existing `present_web_component` API remains supported separately, including its one-shot turn-scoped lifecycle and `window.pi`/`pi:submit` bridge. A2UI `SessionWidget` uses `.model` instead of `window.pi.model`.

## Security and limits

Generated code is untrusted. It shares its isolated surface with the A2UI renderer and can read surface data, modify the DOM and forge events; neither an A2UI action nor `pi:submit` proves human authorization. Renderer-to-agent messages are rate limited per surface (a small burst, then a slow refill), and a collapsed surface cannot emit actions or agent function calls, so generated code cannot start an unbounded number of turns. Consequential operations require trusted Pi confirmation. The sandbox blocks network access, external windows, workers and nested frames; consequently network-dependent Basic Catalog media and `openUrl` do not behave as they would in an unrestricted browser. Schemas and linting are not a proof of code safety, and the sandbox is not an OS resource quota or a hardened hostile-code service.

The v1.0 protocol is transport-agnostic; the Pi tool/message transport is specific to this extension. Only the Basic Catalog and Pi session catalog are installed. Arbitrary third-party executable catalogs, independently verified cross-client conformance, and OS-level isolation are outside the current implementation.
