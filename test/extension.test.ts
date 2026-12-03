import assert from "node:assert/strict";
import test from "node:test";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import register from "../index.js";
import { fixture } from "./card-fixture.js";

function extension() {
  const f = fixture();
  const tools: any[] = [];
  const commands = new Map<string, any>(),
    events = new Map<string, any>(),
    entries = new Map<string, any>(),
    messages = new Map<string, any>(),
    shortcuts = new Map<string, any>();
  const sent: any[] = [];
  const appended: any[] = [];
  register(
    {
      registerTool: (tool: unknown) => tools.push(tool),
      registerCommand: (name: string, command: unknown) => commands.set(name, command),
      registerShortcut: (name: string, shortcut: unknown) => shortcuts.set(name, shortcut),
      registerEntryRenderer: (name: string, renderer: unknown) => entries.set(name, renderer),
      registerMessageRenderer: (name: string, renderer: unknown) => messages.set(name, renderer),
      appendEntry: (name: string, data: unknown) => appended.push({ name, data }),
      sendMessage: (message: unknown, options: unknown) => sent.push({ message, options }),
      on: (name: string, handler: unknown) => events.set(name, handler),
    } as unknown as ExtensionAPI,
    { createView: f.createView },
  );
  const context = (id: string, args: unknown) => ({
    toolCallId: id,
    args,
    argsComplete: true,
    invalidate: () => {},
    executionStarted: true,
    state: {},
    outputPad: 0,
  });
  const ctxAt = (cwd: string) => ({ ...f.ctx, cwd });
  return {
    ...f,
    tool: tools[0]!,
    listTool: tools[1]!,
    tools,
    commands,
    events,
    entries,
    messages,
    shortcuts,
    sent,
    appended,
    context,
    ctxAt,
  };
}
const args = { title: "Question", html: "<question-demo></question-demo>" };
const text = (output: { content: { text: string }[] }) => JSON.parse(output.content[0]!.text);

test("extension registers model-only inline tools, renderers, commands and turn handlers", () => {
  const e = extension();
  assert.equal(e.tools.length, 7);
  assert.equal(e.tool.name, "present_web_component");
  assert.equal(e.listTool.name, "list_web_components");
  assert.equal(e.tools[2].name, "register_session_web_component");
  assert.equal(e.tools[2].exposure, "model-only");
  assert.equal(e.tools[3].name, "present_a2ui");
  assert.equal(e.tools[3].exposure, "model-only");
  assert.equal(e.tools[4].name, "update_a2ui");
  assert.equal(e.tools[4].exposure, "model-only");
  assert.equal(e.tools[5].name, "list_a2ui_catalogs");
  assert.equal(e.tools[5].exposure, "model-only");
  assert.equal(e.tools[6].name, "call_a2ui_renderer");
  assert.equal(e.tools[6].exposure, "model-only");
  assert.equal(e.tool.exposure, "model-only");
  assert.equal(e.tool.renderShell, "self");
  assert.ok(e.entries.has("web-component-card"));
  assert.ok(e.messages.has("web-component-response"));
  assert.ok(e.shortcuts.has("ctrl+alt+w"));
  assert.ok(e.commands.has("web-component"));
  assert.ok(e.commands.has("web-components"));
  assert.ok(e.commands.has("a2ui-surfaces"));
  assert.ok(e.commands.has("a2ui-close"));
  assert.ok(e.events.has("input"));
  assert.ok(e.events.has("before_agent_start"));
  assert.ok(e.events.has("agent_settled"));
  assert.ok(e.events.has("session_shutdown"));
  assert.deepEqual(Object.keys(e.tool.parameters.properties).sort(), ["component", "data", "html", "title"]);
});
for (const mode of ["rpc", "json", "print"])
  test("non-TUI " + mode + " returns a clear error", async () => {
    const e = extension();
    const output = await e.tool.execute("id", args, undefined, undefined, { mode });
    assert.equal(output.isError, true);
    assert.match(text(output).message, /interactive terminal mode/);
  });
test("invalid A2UI components cannot be opened from their tool row", async () => {
  const e = extension();
  const args = {
    title: "Invalid",
    messages: [
      {
        version: "1.0",
        createSurface: {
          surfaceId: "bad",
          catalogId: "https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json",
          components: [{ id: "root", component: "Button" }],
        },
      },
    ],
  };
  const card = e.tools[3].renderCall(args, e.theme, e.context("bad", args));
  const result = await e.tools[3].execute("bad", args, undefined, undefined, e.ctx);
  assert.equal(result.isError, true);
  e.tools[3].renderResult(result, {}, e.theme, e.context("bad", args));
  assert.equal(card.presentation, undefined);
  assert.equal(e.views.length, 0);
});
test("A2UI capabilities expose the Basic and session catalog definitions", async () => {
  const e = extension();
  const result = await e.tools[5].execute("catalogs", { includeSchemas: true });
  const data = text(result);
  assert.deepEqual(data.a2uiRendererCapabilities["1.0"].supportedCatalogIds, [
    "https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json",
    "urn:pi:a2ui:session-components:v1",
  ]);
  assert.ok(data.basic.schema.components.Text);
  assert.ok(data.a2uiRendererCapabilities["1.0"].inlineCatalogs[0].components.SessionWidget);
});
test("A2UI snapshot presents a card and returns a standard action envelope", async () => {
  const e = extension();
  const messages = [
    {
      version: "1.0",
      createSurface: {
        surfaceId: "test",
        catalogId: "https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json",
        components: [{ id: "root", component: "Text", text: "Hello" }],
      },
    },
  ];
  const output = await e.tools[3].execute("surface", { title: "Test", messages }, undefined, undefined, e.ctx);
  assert.equal(output.isError, false);
  assert.equal(output.details.resolved, undefined);
  assert.equal(output.details.a2ui.surfaceId, "test");
  assert.equal(e.views.length, 1);
  const action = {
    version: "1.0",
    action: {
      name: "confirm",
      surfaceId: "test",
      sourceComponentId: "button",
      timestamp: "2026-01-01T00:00:00Z",
      context: {},
    },
  };
  e.views[0].message({ message: action });
  await delay(0);
  assert.equal(e.sent[0].message.customType, "a2ui-response");
  assert.deepEqual(JSON.parse(e.sent[0].message.content), action);
  assert.equal(e.sent[0].options.triggerTurn, true);
  assert.equal(e.views[0].closed, false);
  await e.events.get("before_agent_start")();
  assert.equal(e.views[0].closed, false);
  const update = { version: "1.0", updateDataModel: { surfaceId: "test", path: "/x", value: 2 } };
  const result = await e.tools[4].execute("update", { surfaceId: "test", messages: [update] });
  assert.equal(result.isError, undefined);
  assert.deepEqual(e.views[0].messages, [[update]]);
  const remove = await e.tools[4].execute("delete", {
    surfaceId: "test",
    messages: [{ version: "1.0", deleteSurface: { surfaceId: "test" } }],
  });
  assert.equal(remove.isError, undefined);
  assert.equal(e.views[0].closed, true);
  await e.events.get("session_shutdown")();
});
test("A2UI surfaces mount during the agent turn and can update independently", async () => {
  const e = extension(),
    ctx = { ...e.ctx, isIdle: () => false };
  const make = (surfaceId: string) => [
    {
      version: "1.0",
      createSurface: {
        surfaceId,
        catalogId: "https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json",
        components: [{ id: "root", component: "Text", text: { "@path": "/value" } }],
        dataModel: { value: 0 },
      },
    },
  ];
  await e.tools[3].execute("first", { title: "First", messages: make("first") }, undefined, undefined, ctx);
  await e.tools[3].execute("second", { title: "Second", messages: make("second") }, undefined, undefined, ctx);
  assert.equal(e.views.length, 2);
  assert.equal(e.views[0].paused, true);
  const update = await e.tools[4].execute("update", {
    surfaceId: "first",
    messages: [{ version: "1.0", updateDataModel: { surfaceId: "first", path: "/value", value: 4 } }],
  });
  assert.equal(update.isError, undefined);
  assert.equal(e.views[0].messages.length, 1);
  const card = e.tools[3].renderCall({ title: "First", messages: make("first") }, e.theme, e.context("first", {}));
  assert.match(card.presentation.html, /"value":4/);
  card.handleMouse(e.mouse(1, 0));
  assert.equal(e.views.length, 2);
  assert.equal(e.views[0].paused, false);
  await e.events.get("session_shutdown")();
});
test("concurrent creates cannot reuse a live A2UI surface ID", async () => {
  const e = extension();
  const messages = [
    {
      version: "1.0",
      createSurface: {
        surfaceId: "same",
        catalogId: "https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json",
        components: [{ id: "root", component: "Text", text: "Hi" }],
      },
    },
  ];
  const results = await Promise.all([
    e.tools[3].execute("one", { title: "One", messages }, undefined, undefined, e.ctx),
    e.tools[3].execute("two", { title: "Two", messages }, undefined, undefined, e.ctx),
  ]);
  assert.equal(results.filter((result) => result.isError).length, 1);
  assert.equal(e.views.length, 1);
  assert.equal(results.find((result) => result.isError).details.code, "INTEGRITY_ERROR");
  await e.events.get("session_shutdown")();
});
test("the user can permanently dismiss an A2UI surface", async () => {
  const e = extension();
  const messages = [
    {
      version: "1.0",
      createSurface: {
        surfaceId: "dismiss",
        catalogId: "https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json",
        components: [{ id: "root", component: "Text", text: "Hi" }],
      },
    },
  ];
  const created = await e.tools[3].execute("card", { title: "Dismiss", messages }, undefined, undefined, e.ctx);
  await e.commands.get("a2ui-close").handler("dismiss", e.ctx);
  assert.equal(e.views[0].closed, true);
  assert.equal(e.appended[0].name, "a2ui-surface-dismissed");
  assert.equal(e.sent[0].message.customType, "a2ui-surface-dismissed");
  assert.equal(e.sent[0].options.triggerTurn, false);
  const missing = await e.tools[4].execute("update", {
    surfaceId: "dismiss",
    messages: [{ version: "1.0", updateDataModel: { surfaceId: "dismiss", value: {} } }],
  });
  assert.equal(missing.details.code, "UNKNOWN_SURFACE");
  const branch = [
    { type: "message", message: { role: "toolResult", toolName: "present_a2ui", details: created.details } },
    { type: "custom", customType: "a2ui-surface-dismissed", data: e.appended[0].data },
  ];
  const fresh = extension(),
    ctx = { ...fresh.ctx, sessionManager: { getBranch: () => branch } };
  await fresh.events.get("session_start")({}, ctx);
  const card = fresh.tools[3].renderCall({ title: "Dismiss", messages }, fresh.theme, fresh.context("card", {}));
  assert.equal(card.presentation, undefined);
  assert.equal(card.result.status, "error");
  await e.events.get("session_shutdown")();
  await fresh.events.get("session_shutdown")();
});
test("concurrent A2UI updates are serialized and retained in the snapshot", async () => {
  const e = extension();
  const create = {
    version: "1.0",
    createSurface: {
      surfaceId: "ordered",
      catalogId: "https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json",
      components: [{ id: "root", component: "Text", text: "x" }],
      dataModel: { a: 0, b: 0 },
    },
  };
  await e.tools[3].execute("surface", { title: "Ordered", messages: [create] }, undefined, undefined, e.ctx);
  const a = { version: "1.0", updateDataModel: { surfaceId: "ordered", path: "/a", value: 1 } };
  const b = { version: "1.0", updateDataModel: { surfaceId: "ordered", path: "/b", value: 2 } };
  const [first, second] = await Promise.all([
    e.tools[4].execute("a", { surfaceId: "ordered", messages: [a] }),
    e.tools[4].execute("b", { surfaceId: "ordered", messages: [b] }),
  ]);
  assert.equal(first.isError, undefined);
  assert.equal(second.isError, undefined);
  assert.deepEqual(e.views[0].messages, [[a], [b]]);
  assert.equal(second.details.snapshot, undefined);
  assert.deepEqual(e.views[0].messages, [[a], [b]]);
  await e.events.get("session_shutdown")();
});
test("A2UI outbound messages are validated and state sharing is opt-in", async () => {
  const e = extension();
  const base = {
    version: "1.0",
    createSurface: {
      surfaceId: "privacy",
      catalogId: "https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json",
      components: [{ id: "root", component: "Text", text: "Hi" }],
      dataModel: { secret: "original" },
    },
  };
  await e.tools[3].execute("card", { title: "Privacy", messages: [base] }, undefined, undefined, e.ctx);
  const action = {
    version: "1.0",
    action: {
      name: "submit",
      surfaceId: "privacy",
      sourceComponentId: "root",
      timestamp: "2026-01-01T00:00:00Z",
      context: {},
    },
  };
  const metadata = { a2uiRendererDataModel: { version: "1.0", surfaces: { privacy: { secret: "changed" } } } };
  e.views[0].message({ message: action, metadata });
  await delay(0);
  assert.deepEqual(JSON.parse(e.sent[0].message.content), action);
  assert.equal(e.sent[0].message.details.snapshot, undefined);
  e.views[0].message({ message: { version: "1.0", action: { name: "bad" } } });
  await delay(0);
  assert.equal(e.sent.length, 1, "invalid outgoing envelopes are discarded");
  e.views[0].message({ message: { ...action, action: { ...action.action, surfaceId: "another" } } });
  await delay(0);
  assert.equal(e.sent.length, 1, "a surface cannot emit an action for another surface");
  await e.events.get("session_shutdown")();
});
test("a collapsed A2UI surface cannot submit actions or agent function calls", async () => {
  const e = extension();
  const messages = [
    {
      version: "1.0",
      createSurface: {
        surfaceId: "hidden",
        catalogId: "https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json",
        components: [{ id: "root", component: "Text", text: "Hidden" }],
      },
    },
  ];
  await e.tools[3].execute("card", { title: "Hidden", messages }, undefined, undefined, e.ctx);
  const card = e.tools[3].renderCall({ title: "Hidden", messages }, e.theme, e.context("card", {}));
  card.handleInput("\x11");
  await delay(0);
  const action = {
    version: "1.0",
    action: {
      name: "confirm",
      surfaceId: "hidden",
      sourceComponentId: "button",
      timestamp: "2026-01-01T00:00:00Z",
      context: {},
    },
  };
  e.views[0].message({ message: action });
  e.views[0].message({ message: { version: "1.0", callAgentFunction: { surfaceId: "hidden", functionCallId: "f1" } } });
  await delay(0);
  assert.equal(e.sent.length, 0, "a collapsed surface cannot start an agent turn");
  e.views[0].message({
    message: { version: "1.0", rendererFunctionResponse: { functionCallId: "f1", value: { ok: true } } },
  });
  await delay(0);
  assert.equal(e.sent.length, 1, "renderer function responses still reach the host");
  await e.events.get("session_shutdown")();
});
test("A2UI outbound events are rate limited per surface", async () => {
  const e = extension();
  const messages = [
    {
      version: "1.0",
      createSurface: {
        surfaceId: "spam",
        catalogId: "https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json",
        components: [{ id: "root", component: "Text", text: "Spam" }],
      },
    },
  ];
  await e.tools[3].execute("card", { title: "Spam", messages }, undefined, undefined, e.ctx);
  for (let index = 0; index < 12; index++) {
    e.views[0].message({
      message: {
        version: "1.0",
        action: {
          name: "submit-" + index,
          surfaceId: "spam",
          sourceComponentId: "button",
          timestamp: "2026-01-01T00:00:00Z",
          context: {},
        },
      },
    });
  }
  await delay(0);
  assert.equal(e.sent.length, 5, "the burst allowance is enforced");
  assert.ok(
    e.notifications.some((note) => note.type === "warning" && /too many events/.test(note.message)),
    "the user is warned once",
  );
  await e.events.get("session_shutdown")();
});
test("list_a2ui_catalogs bounds session schemas", async () => {
  const e = extension();
  const schema = (label: string) => ({
    type: "object",
    description: label + "x".repeat(40 * 1024),
    properties: { value: { type: "string" } },
  });
  for (const name of ["big-widget", "big-widget-two"]) {
    const html = `<${name}></${name}><script>customElements.define("${name}", class extends HTMLElement {})</script>`;
    const registered = await e.tools[2].execute(
      "register",
      { name, html, dataSchema: schema(name) },
      undefined,
      undefined,
      e.ctx,
    );
    assert.equal(registered.isError, undefined);
  }
  const summary = text(await e.tools[5].execute("catalogs", {}));
  assert.deepEqual(summary.session.components[0].fields, ["value"]);
  assert.equal(summary.session.components[0].dataSchema, undefined);
  const full = text(await e.tools[5].execute("catalogs", { includeSchemas: true }));
  assert.ok(full.session.components[0].dataSchema);
  assert.equal(full.session.components[0].schemaOmitted, undefined);
  assert.equal(full.session.components[1].schemaOmitted, true);
  assert.equal(full.session.schemasOmitted, 1);
  await e.events.get("session_shutdown")();
});
test("opt-in A2UI data model metadata is persisted for restoration", async () => {
  const e = extension();
  const create = {
    version: "1.0",
    createSurface: {
      surfaceId: "sharing",
      catalogId: "https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json",
      sendDataModel: true,
      components: [{ id: "root", component: "Text", text: { "@path": "/value" } }],
      dataModel: { value: "before" },
    },
  };
  const created = await e.tools[3].execute(
    "card",
    { title: "Sharing", messages: [create] },
    undefined,
    undefined,
    e.ctx,
  );
  const action = {
    version: "1.0",
    action: {
      name: "submit",
      surfaceId: "sharing",
      sourceComponentId: "root",
      timestamp: "2026-01-01T00:00:00Z",
      context: {},
    },
  };
  const metadata = {
    a2uiRendererDataModel: { version: "1.0", surfaces: { sharing: { value: "after" }, another: { secret: "no" } } },
  };
  e.views[0].message({ message: action, metadata });
  await delay(0);
  const detail = e.sent[0].message.details;
  assert.equal(detail.snapshot[0].createSurface.dataModel.value, "after");
  assert.equal(JSON.parse(e.sent[0].message.content).metadata.a2uiRendererDataModel.surfaces.another, undefined);
  e.views[0].queryValue = { version: "1.0", surfaces: { sharing: { value: "typed" }, another: { secret: "no" } } };
  const context = await e.events.get("before_agent_start")({ messageType: "user" }, e.ctx);
  assert.equal(JSON.parse(context.message.content).a2uiRendererDataModel.surfaces.sharing.value, "typed");
  assert.equal(JSON.parse(context.message.content).a2uiRendererDataModel.surfaces.another, undefined);
  const branch = [
    { type: "message", message: { role: "toolResult", toolName: "present_a2ui", details: created.details } },
    { type: "custom_message", customType: "a2ui-response", details: detail },
  ];
  const fresh = extension(),
    ctx = { ...fresh.ctx, sessionManager: { getBranch: () => branch } };
  await fresh.events.get("session_start")({}, ctx);
  const card = fresh.tools[3].renderCall(
    { title: "Sharing", messages: [create] },
    fresh.theme,
    fresh.context("card", {}),
  );
  assert.match(card.presentation.html, /after/);
  assert.equal(fresh.views.length, 0);
  await e.events.get("session_shutdown")();
  await fresh.events.get("session_shutdown")();
});
test("A2UI surface state restores from branch history without launching a browser", async () => {
  const e = extension();
  const messages = [
    {
      version: "1.0",
      createSurface: {
        surfaceId: "resume",
        catalogId: "https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json",
        components: [{ id: "root", component: "Text", text: { "@path": "/heading" } }],
        dataModel: { heading: "initial" },
      },
    },
  ];
  const created = await e.tools[3].execute("surface", { title: "Resume", messages }, undefined, undefined, e.ctx);
  const updateMessage = {
    version: "1.0",
    updateDataModel: { surfaceId: "resume", path: "/heading", value: "updated" },
  };
  const updated = await e.tools[4].execute("update", { surfaceId: "resume", messages: [updateMessage] });
  assert.equal(updated.isError, undefined);
  const branch = [
    { type: "message", message: { role: "toolResult", toolName: "present_a2ui", details: created.details } },
    {
      type: "message",
      message: {
        role: "assistant",
        content: [
          {
            type: "toolCall",
            id: "update-call",
            name: "update_a2ui",
            arguments: { surfaceId: "resume", messages: [updateMessage] },
          },
        ],
      },
    },
    {
      type: "message",
      message: { role: "toolResult", toolCallId: "update-call", toolName: "update_a2ui", details: updated.details },
    },
  ];
  const fresh = extension(),
    ctx = { ...fresh.ctx, sessionManager: { getBranch: () => branch } };
  await fresh.events.get("session_start")({}, ctx);
  assert.equal(fresh.views.length, 0);
  const card = fresh.tools[3].renderCall(
    { title: "Resume", messages },
    fresh.theme,
    fresh.context("surface", { title: "Resume", messages }),
  );
  assert.match(card.presentation.html, /updated/);
  fresh.tools[3].renderResult(
    { details: created.details },
    {},
    fresh.theme,
    fresh.context("surface", { title: "Resume", messages }),
  );
  assert.match(card.presentation.html, /updated/, "old tool result must not replace restored state");
  const later = await fresh.tools[4].execute("next", {
    surfaceId: "resume",
    messages: [{ version: "1.0", updateDataModel: { surfaceId: "resume", path: "/heading", value: "later" } }],
  });
  assert.equal(later.isError, undefined);
  assert.match(card.presentation.html, /later/);
  assert.equal(fresh.views.length, 0);
  await e.events.get("session_shutdown")();
  await fresh.events.get("session_shutdown")();
});
test("register, discover and present an ephemeral session component", async () => {
  const e = extension();
  const html =
    '<session-card></session-card><script>customElements.define("session-card", class extends HTMLElement {});</script>';
  const registerArgs = {
    name: "session-card",
    html,
    description: "Session card",
    dataSchema: { type: "object", required: ["score"], properties: { score: { type: "number" } } },
  };
  const registration = await e.tools[2].execute("register", registerArgs, undefined, undefined, e.ctx);
  assert.equal(registration.isError, undefined);
  assert.deepEqual(text(registration), { status: "registered", name: "session:session-card" });
  const listing = await e.listTool.execute("list", {}, undefined, undefined, e.ctx);
  assert.match(listing.content[0].text, /session:session-card/);
  const invalid = await e.tool.execute(
    "invalid",
    { component: "session:session-card", data: { score: "bad" } },
    undefined,
    undefined,
    e.ctx,
  );
  assert.equal(invalid.isError, true);
  assert.equal(text(invalid).code, "INVALID_DATA");
  assert.equal(e.views.length, 0);
  const rendered = await e.tool.execute(
    "card",
    { component: "session:session-card", data: { score: 4 } },
    undefined,
    undefined,
    e.ctx,
  );
  assert.equal(rendered.isError, false);
  assert.equal(rendered.details.component.source, "session");
  assert.match(rendered.details.resolved.html, /session-card/);
  assert.match(rendered.details.resolved.html, /"score":4/);
  await e.events.get("session_tree")({}, e.ctx);
  const missing = await e.tool.execute("missing", { component: "session:session-card" }, undefined, undefined, e.ctx);
  assert.equal(text(missing).code, "UNKNOWN_COMPONENT");
  await e.events.get("session_shutdown")();
});
test("session registrations restore from the active branch without executing code", async () => {
  const original = extension();
  const html =
    '<restore-card></restore-card><script>customElements.define("restore-card",class extends HTMLElement{});</script>';
  const result = await original.tools[2].execute(
    "registration",
    { name: "restore-card", html },
    undefined,
    undefined,
    original.ctx,
  );
  let branch = [
    {
      type: "message",
      message: { role: "toolResult", toolName: "register_session_web_component", details: result.details },
    },
  ];
  const restored = extension();
  const ctx = { ...restored.ctx, sessionManager: { getBranch: () => branch } };
  await restored.events.get("session_start")({}, ctx);
  assert.equal(restored.views.length, 0, "restoration does not run component code");
  assert.match(
    (await restored.listTool.execute("list", {}, undefined, undefined, ctx)).content[0].text,
    /session:restore-card/,
  );
  const presented = await restored.tool.execute(
    "show",
    { component: "session:restore-card" },
    undefined,
    undefined,
    ctx,
  );
  assert.equal(presented.isError, false);
  assert.equal(restored.views.length, 1);
  branch = [];
  await restored.events.get("session_tree")({}, ctx);
  const missing = await restored.tool.execute(
    "missing",
    { component: "session:restore-card" },
    undefined,
    undefined,
    ctx,
  );
  assert.equal(text(missing).code, "UNKNOWN_COMPONENT");
  await restored.events.get("session_shutdown")();
});
test("invalid inputs never create a browser", async () => {
  const e = extension();
  const invalid = await e.tool.execute("id", {}, undefined, undefined, e.ctx);
  assert.equal(invalid.isError, true);
  assert.match(invalid.details.message, /exactly one of component/);
  assert.equal(text(invalid).code, "INVALID_ARGUMENTS");
  const untitled = await e.tool.execute("id", { html: "<p>x</p>" }, undefined, undefined, e.ctx);
  assert.match(text(untitled).message, /need a title/);
  const both = await e.tool.execute("id", { ...args, component: "thing" }, undefined, undefined, e.ctx);
  assert.match(text(both).message, /exactly one of component/);
  const blocked = await e.tool.execute(
    "id",
    { title: "Framed", html: '<iframe src="data:text/html,hi"></iframe>' },
    undefined,
    undefined,
    e.ctx,
  );
  assert.equal(text(blocked).code, "NESTED_FRAME");
  assert.match(text(blocked).message, /html:1/);
  assert.equal(e.views.length, 0);
  // Even when the row rendered before the tool rejected the fragment, it must not
  // become an openable card.
  const framed = { title: "Framed", html: '<iframe src="data:text/html,hi"></iframe>' };
  const card = e.tool.renderCall(framed, e.theme, e.context("blocked", framed));
  e.tool.renderResult(
    { details: { title: "Framed", cardId: "blocked", status: "error", message: "blocked", code: "NESTED_FRAME" } },
    {},
    e.theme,
    e.context("blocked", framed),
  );
  assert.equal(card.presentation, undefined);
  await e.events.get("session_start")({}, e.ctx);
  card.handleMouse(e.mouse(1, 0));
  assert.equal(e.views.length, 0, "a rejected fragment never opens a browser");
  await e.events.get("session_shutdown")();
});
test("rendering returns immediately and never waits for the user", async () => {
  const e = extension();
  const output = await e.tool.execute("one", args, undefined, undefined, e.ctx);
  assert.equal(output.isError, false);
  assert.deepEqual(text(output), { status: "displayed" });
  assert.equal(e.views.length, 1);
  assert.equal(e.sent.length, 0, "nothing is sent before the user acts");
  assert.equal(output.details.resolved, undefined, "inline HTML is not duplicated into the tool result");
  assert.equal(output.details.component, undefined);
});
test("one component renders at a time and a submission answers once, as a follow-up", async () => {
  const e = extension();
  assert.deepEqual(text(await e.tool.execute("one", args, undefined, undefined, e.ctx)), { status: "displayed" });
  assert.deepEqual(text(await e.tool.execute("two", { ...args, title: "Second" }, undefined, undefined, e.ctx)), {
    status: "displayed",
  });
  assert.equal(e.views.length, 2);
  assert.equal(e.views[0]!.paused, true, "the previous card is closed, not stacked");
  assert.equal(e.sent.length, 0, "presented components never answer on their own");
  e.views[1]!.submit({ choice: "design" });
  await delay(0);
  assert.equal(e.sent.length, 1);
  assert.equal(e.sent[0].message.customType, "web-component-response");
  assert.equal(e.sent[0].options.triggerTurn, true);
  assert.equal(e.sent[0].options.deliverAs, "followUp");
  assert.deepEqual(JSON.parse(e.sent[0].message.content).value, { choice: "design" });
  assert.ok(
    e.views.every((view) => view.closed),
    "a submission closes the rendered component",
  );
  e.views[1]!.submit({ choice: "late" });
  await delay(0);
  assert.equal(e.sent.length, 1, "a released runtime cannot answer twice");
  await e.events.get("session_shutdown")();
});
test("a component presented during an agent turn mounts when the run settles", async () => {
  const e = extension();
  const busy = { ...e.ctx, isIdle: () => false };
  const card = e.tool.renderCall(args, e.theme, e.context("one", args));
  assert.deepEqual(text(await e.tool.execute("one", args, undefined, undefined, busy)), { status: "displayed" });
  assert.equal(e.views.length, 0, "nothing renders inside the agent's own turn");
  assert.match(card.render(96)[1]!, /renders when you take your turn/);
  e.events.get("agent_settled")!({ aborted: false });
  assert.equal(e.views.length, 1);
  assert.equal(card.open, true);
  await e.events.get("session_shutdown")();
});
test("typing a prompt or starting an agent run closes every rendered component", async () => {
  const e = extension();
  await e.tool.execute("one", args, undefined, undefined, e.ctx);
  e.events.get("input")!({ source: "interactive", text: "do something else" });
  assert.ok(e.views.every((view) => view.closed));
  await e.tool.execute("two", args, undefined, undefined, e.ctx);
  e.events.get("before_agent_start")!({ messageType: "user", prompt: "hi" });
  assert.ok(e.views.every((view) => view.closed));
  await e.events.get("session_shutdown")();
});
test("a reopened card reports later submissions without a duplicate tool result", async () => {
  const e = extension();
  const card = e.tool.renderCall(args, e.theme, e.context("one", args));
  await e.tool.execute("one", args, undefined, undefined, e.ctx);
  card.render(96);
  card.handleInput("\x11");
  assert.ok(card.render(96)[0]!.includes("[Reopen]"));
  card.handleMouse(e.mouse(1, 0));
  e.views[0]!.submit({ choice: "later" });
  await delay(0);
  assert.equal(e.sent.length, 1);
  assert.equal(e.sent[0].message.customType, "web-component-response");
  assert.equal(e.sent[0].options.triggerTurn, true);
  assert.equal(JSON.parse(e.sent[0].message.content).value.choice, "later");
  await e.events.get("session_shutdown")();
});
test("history cards reopen from args without executing code during rendering", async () => {
  const e = extension();
  const context = e.context("saved", args);
  const card = e.tool.renderCall(args, e.theme, context);
  e.tool.renderResult({ details: { title: args.title, cardId: "saved", status: "displayed" } }, {}, e.theme, context);
  assert.equal(e.views.length, 0);
  assert.match(card.render(96)[1]!, /to open/);
  assert.match(card.presentation!.html, /window\.pi/, "the bridge is rebuilt from the tool arguments");
  await e.events.get("session_start")({}, e.ctx);
  card.handleMouse(e.mouse(1, 0));
  assert.equal(e.views.length, 1);
  await e.events.get("session_shutdown")();
});
test("a later call-renderer pass never strips the composed bridge", async () => {
  const e = extension();
  const context = e.context("one", args);
  const card = e.tool.renderCall(args, e.theme, context);
  const output = await e.tool.execute("one", args, undefined, undefined, e.ctx);
  e.tool.renderResult({ details: output.details }, {}, e.theme, e.context("one", args));
  const composed = card.presentation!.html;
  // Pi re-runs renderCall on every updateDisplay (invalidate, resize, arg update).
  e.tool.renderCall(args, e.theme, e.context("one", args));
  assert.equal(card.presentation!.html, composed, "raw arguments must never replace the resolved presentation");
  assert.match(card.presentation!.html, /window\.pi/);
  card.handleMouse(e.mouse(1, 0));
  assert.equal(e.views.length, 1);
  await e.events.get("session_shutdown")();
});
test("restored rows are openable once their result is complete", async () => {
  const e = extension();
  // Pi builds history rows with argsComplete=false and only calls setArgsComplete()
  // for live calls, so completeness must also follow from a finished result.
  const history = { ...e.context("saved", args), argsComplete: false, isPartial: false };
  const card = e.tool.renderCall(args, e.theme, history);
  assert.equal(card.completeArgs, true);
  e.tool.renderResult({ details: { title: args.title, cardId: "saved", status: "displayed" } }, {}, e.theme, history);
  await e.events.get("session_start")({}, e.ctx);
  card.handleMouse(e.mouse(1, 0));
  assert.equal(e.views.length, 1, "a restored card opens from its composed arguments");
  await e.events.get("session_shutdown")();
});

test("a predefined component renders by name with its data model", async () => {
  const e = extension();
  const root = await mkdtemp(join(tmpdir(), "pi-wc-ext-"));
  const dir = join(root, ".pi", "web-components", "rating-form");
  await mkdir(dir, { recursive: true });
  await writeFile(
    join(dir, "component.html"),
    '<rating-form></rating-form><script>customElements.define("rating-form", class extends HTMLElement {})</script>',
  );
  await writeFile(
    join(dir, "meta.json"),
    JSON.stringify({
      description: "Collect a 1–5 rating.",
      defaultData: { score: 3 },
      dataSchema: { properties: { score: { type: "integer" } }, required: ["score"] },
    }),
  );
  const ctx = e.ctxAt(root);
  const componentArgs = { component: "rating-form", data: { score: 5 } };
  const card = e.tool.renderCall(componentArgs, e.theme, e.context("rating", componentArgs));
  assert.ok(card.render(96)[0]!.includes("Rating Form"), "the title hint shows while the component resolves");
  const namespaced = e.tool.renderCall(
    { component: "project:rating-form" },
    e.theme,
    e.context("namespaced", { component: "project:rating-form" }),
  );
  assert.ok(namespaced.render(96)[0]!.includes("Rating Form"), "namespaced references still show a readable hint");

  const output = await e.tool.execute("rating", componentArgs, undefined, undefined, ctx);
  assert.deepEqual(text(output), { status: "displayed" });
  assert.equal(e.views.length, 1);
  assert.equal(output.details.component.name, "rating-form");
  assert.equal(output.details.component.source, "project");
  assert.equal(output.details.resolved.title, "Rating Form");
  assert.match(output.details.resolved.html, /window\.pi/);
  assert.match(output.details.resolved.html, /"score":5/);

  const unknown = await e.tool.execute("x", { component: "missing" }, undefined, undefined, ctx);
  assert.equal(text(unknown).code, "UNKNOWN_COMPONENT");
  const badData = await e.tool.execute("y", { component: "rating-form", data: {} }, undefined, undefined, ctx);
  assert.equal(text(badData).code, "INVALID_DATA");
  assert.match(text(badData).message, /missing required field "score"/);
  await e.events.get("session_shutdown")();
});
test("restored component cards reopen from the resolved presentation", async () => {
  const e = extension();
  const root = await mkdtemp(join(tmpdir(), "pi-wc-ext-"));
  await mkdir(join(root, ".pi", "web-components", "note"), { recursive: true });
  await writeFile(
    join(root, ".pi", "web-components", "note", "component.html"),
    '<note-card></note-card><script>customElements.define("note-card", class extends HTMLElement {})</script>',
  );
  await writeFile(
    join(root, ".pi", "web-components", "note", "meta.json"),
    JSON.stringify({ description: "Show a note." }),
  );
  const ctx = e.ctxAt(root);
  const componentArgs = { component: "note", data: { text: "hello" } };
  const output = await e.tool.execute("note", componentArgs, undefined, undefined, ctx);
  assert.deepEqual(text(output), { status: "displayed" });
  assert.match(output.details.resolved.html, /"text":"hello"/);
  await e.events.get("session_shutdown")();

  // A new session replays only the persisted tool args and details; the card must
  // still reopen even though the args carry no html.
  const saved = JSON.parse(JSON.stringify(output.details));
  const fresh = extension();
  const restoredCtx = fresh.ctxAt(root);
  await fresh.events.get("session_start")({}, restoredCtx);
  const context = fresh.context("note", componentArgs);
  const card = fresh.tool.renderCall(componentArgs, fresh.theme, context);
  fresh.tool.renderResult({ details: saved }, {}, fresh.theme, context);
  assert.equal(fresh.views.length, 0, "history rendering never starts a browser");
  card.handleMouse(fresh.mouse(1, 0));
  assert.equal(fresh.views.length, 1, "the restored card reopens from details.resolved");
  await fresh.events.get("session_shutdown")();
});
test("list_web_components reports project and global registries", async () => {
  const e = extension();
  const root = await mkdtemp(join(tmpdir(), "pi-wc-list-"));
  const home = await mkdtemp(join(tmpdir(), "pi-wc-home-"));
  const previous = process.env.PI_WEB_COMPONENTS_HOME;
  process.env.PI_WEB_COMPONENTS_HOME = join(home, ".pi", "web-components");
  try {
    for (const [base, name, description] of [
      [join(root, ".pi", "web-components"), "project-panel", "A project panel."],
      [process.env.PI_WEB_COMPONENTS_HOME, "global-chart", "A global chart."],
    ] as const) {
      await mkdir(join(base, name), { recursive: true });
      await writeFile(
        join(base, name, "component.html"),
        '<x-demo></x-demo><script>customElements.define("x-demo", class extends HTMLElement {})</script>',
      );
      await writeFile(join(base, name, "meta.json"), JSON.stringify({ description }));
    }
    const output = await e.listTool.execute("l", {}, undefined, undefined, e.ctxAt(root));
    assert.equal(output.isError, false);
    assert.match(output.content[0].text, /- project-panel · A project panel\./);
    assert.match(output.content[0].text, /- global-chart · A global chart\./);
    assert.equal(output.details.components, 2);
    assert.deepEqual(
      output.details.roots.map((entry: string) => entry.split(":")[0]),
      ["project", "global"],
    );
  } finally {
    if (previous === undefined) delete process.env.PI_WEB_COMPONENTS_HOME;
    else process.env.PI_WEB_COMPONENTS_HOME = previous;
  }
  await e.events.get("session_shutdown")();
});
