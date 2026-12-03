import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { createServer } from "node:http";
import { setTimeout as delay } from "node:timers/promises";
import { getCapabilities, setCapabilities, type TUI, type TuiMouseEvent } from "@earendil-works/pi-tui";
import { PixelBrowser, pixelExecutable, type PixelLayout } from "../src/pixel/runtime.js";
import type { PixelFrame } from "../src/pixel/graphics.js";
import type { ComponentEvent } from "../src/protocol.js";
import { ComponentView } from "../src/view.js";
import { CardManager } from "../src/cards.js";
import { composeComponentHtml, resolveComponent } from "../src/components.js";
import { SessionComponents } from "../src/session-components.js";
import { a2uiSnapshot, BASIC_CATALOG_ID, SESSION_CATALOG_ID } from "../src/a2ui/snapshot.js";
import { a2uiRendererBundle } from "../src/a2ui/bundle.js";
import { fixture } from "./card-fixture.js";

const options = {
  skip: pixelExecutable() ? false : "Run pnpm setup:pixel to enable real Pixel tests",
  timeout: 30_000,
};
const html = (name: string) => readFile(new URL("../examples/" + name + ".html", import.meta.url), "utf8");
function session(t: TestContext) {
  let resolve!: (result: ComponentEvent) => void;
  let watchdog: ReturnType<typeof setTimeout>;
  const result = new Promise<ComponentEvent>((r, reject) => {
    resolve = r;
    watchdog = setTimeout(() => reject(new Error("Pixel did not submit")), 20_000);
    watchdog.unref();
  });
  void result.catch(() => {});
  const frames: PixelFrame[] = [];
  const events: ComponentEvent[] = [];
  const layout: PixelLayout = { cols: 100, rows: 32, cell: { widthPx: 9, heightPx: 18 } };
  const browser = new PixelBrowser({
    imageId: 0x7e420001,
    layout: () => layout,
    onFrame: (frame) => frames.push(frame),
    onResult: (r) => {
      events.push(r);
      clearTimeout(watchdog);
      resolve(r);
    },
  });
  t.after(async () => {
    clearTimeout(watchdog);
    await browser.close();
  });
  return { browser, frames, result, layout, events };
}
async function submitted(result: Promise<ComponentEvent>): Promise<any> {
  const r = await result;
  assert.equal(r.status, "submitted", JSON.stringify(r));
  return r.status === "submitted" ? r.value : undefined;
}
async function until(check: () => boolean) {
  const end = Date.now() + 10_000;
  while (!check()) {
    if (Date.now() > end) throw new Error("Pixel condition timed out");
    await delay(20);
  }
}
const keys = async (browser: PixelBrowser, ...values: string[]) => {
  for (const key of values) await browser.input({ kind: "press", key });
};

test("Pixel counter handles rapid keys, live resize, retained state and structured submission", options, async (t) => {
  const s = session(t);
  await s.browser.open(await html("counter"), { width: 900, height: 576 });
  assert.ok(s.frames.length > 0);
  assert.ok(s.frames.at(-1)!.sequence.includes("f=32"));
  await keys(s.browser, "Enter", "Enter");
  s.layout.cols = 76;
  s.layout.rows = 24;
  await s.browser.resize({ width: 684, height: 432 });
  await until(() => s.frames.at(-1)?.cols === 76 && s.frames.at(-1)?.rows === 24);
  assert.equal(s.frames.at(-1)!.width, 684);
  assert.equal(s.frames.at(-1)!.height, 432);
  await keys(s.browser, "Enter", "Tab", "Enter");
  assert.deepEqual(await submitted(s.result), { count: 3 });
});

test("A2UI v1 Basic Catalog renders Web Components and sends a bound action through Pixel", options, async (t) => {
  const presentation = a2uiSnapshot("A2UI", [
    {
      version: "1.0",
      createSurface: {
        surfaceId: "main",
        catalogId: BASIC_CATALOG_ID,
        components: [
          { id: "root", component: "Column", children: ["heading", "button"] },
          { id: "heading", component: "Text", text: { "@path": "/heading" } },
          {
            id: "button",
            component: "Button",
            child: "label",
            action: { event: { name: "confirm", context: { heading: { "@path": "/heading" } } } },
          },
          { id: "label", component: "Text", text: "Confirm" },
        ],
        sendDataModel: true,
        dataModel: { heading: "Hello A2UI" },
      },
    },
  ]);
  const s = session(t);
  await s.browser.open(presentation.html, { width: 900, height: 576 }, await a2uiRendererBundle());
  await s.browser.sendA2ui([
    { version: "1.0", updateDataModel: { surfaceId: "main", path: "/heading", value: "Updated" } },
  ]);
  assert.equal(((await s.browser.queryA2ui()) as any).surfaces.main.heading, "Updated");
  await keys(s.browser, "Tab", "Enter");
  const event = await s.result;
  assert.equal(event.status, "message");
  const result = event.status === "message" ? (event.value as any).message : undefined;
  assert.equal(result.version, "1.0");
  assert.equal(result.action.name, "confirm");
  assert.equal(result.action.surfaceId, "main");
  assert.deepEqual(result.action.context, { heading: "Updated" });
  assert.equal((event.value as any).metadata.a2uiRendererDataModel.surfaces.main.heading, "Updated");
  await s.browser.sendA2ui([
    { version: "1.0", updateDataModel: { surfaceId: "main", path: "/heading", value: "Again" } },
  ]);
  await keys(s.browser, "Enter");
  await until(() => s.events.length >= 2);
  const second = s.events[1];
  assert.equal(second?.status, "message");
  assert.equal((second as any).value.message.action.context.heading, "Again");
});

test("A2UI list templates resolve relative bindings for each item", options, async (t) => {
  const presentation = a2uiSnapshot("List", [
    {
      version: "1.0",
      createSurface: {
        surfaceId: "list",
        catalogId: BASIC_CATALOG_ID,
        components: [
          { id: "root", component: "Column", children: { path: "/people", componentId: "person" } },
          {
            id: "person",
            component: "Button",
            child: "label",
            action: { event: { name: "select", context: { name: { "@path": "name" } } } },
          },
          { id: "label", component: "Text", text: { "@path": "name" } },
        ],
        dataModel: { people: [{ name: "Ada" }, { name: "Grace" }] },
      },
    },
  ]);
  const s = session(t);
  await s.browser.open(presentation.html, { width: 900, height: 576 }, await a2uiRendererBundle());
  await keys(s.browser, "Tab", "Tab", "Enter");
  const event = await s.result;
  assert.equal(event.status, "message");
  assert.equal((event.value as any).message.action.context.name, "Grace");
});

test("A2UI text input updates the local model and action context", options, async (t) => {
  const presentation = a2uiSnapshot("Form", [
    {
      version: "1.0",
      createSurface: {
        surfaceId: "form",
        catalogId: BASIC_CATALOG_ID,
        sendDataModel: true,
        components: [
          { id: "root", component: "Column", children: ["field", "submit"] },
          { id: "field", component: "TextField", label: "Name", value: { "@path": "/name" } },
          {
            id: "submit",
            component: "Button",
            child: "label",
            action: { event: { name: "save", context: { name: { "@path": "/name" } } } },
          },
          { id: "label", component: "Text", text: "Save" },
        ],
        dataModel: { name: "" },
      },
    },
  ]);
  const s = session(t);
  await s.browser.open(presentation.html, { width: 900, height: 576 }, await a2uiRendererBundle());
  await keys(s.browser, "Tab");
  await s.browser.input({ kind: "text", text: "Ada" });
  assert.equal(((await s.browser.queryA2ui()) as any).surfaces.form.name, "Ada");
  await keys(s.browser, "Tab", "Enter");
  const event = await s.result;
  assert.equal(event.status, "message");
  assert.equal((event.value as any).message.action.context.name, "Ada");
});

test("A2UI renderer function RPC returns a structured permission error", options, async (t) => {
  const presentation = a2uiSnapshot("RPC", [
    {
      version: "1.0",
      createSurface: {
        surfaceId: "rpc",
        catalogId: BASIC_CATALOG_ID,
        components: [{ id: "root", component: "Text", text: "RPC" }],
      },
    },
  ]);
  const s = session(t);
  await s.browser.open(presentation.html, { width: 900, height: 576 }, await a2uiRendererBundle());
  await s.browser.sendA2ui([
    {
      version: "1.0",
      callRendererFunction: {
        surfaceId: "rpc",
        functionCallId: "rpc1",
        callFunction: { "@call": "formatString", catalogId: BASIC_CATALOG_ID, args: { value: "hello" } },
      },
    },
  ]);
  const event = await s.result;
  assert.equal(event.status, "message");
  const response = (event.value as any).message.rendererFunctionResponse;
  assert.equal(response.functionCallId, "rpc1");
  assert.equal(response.error.code, "INVALID_FUNCTION_CALL");
});

test("A2UI agent function RPC sends a request and accepts its response", options, async (t) => {
  const presentation = a2uiSnapshot("Agent RPC", [
    {
      version: "1.0",
      createSurface: {
        surfaceId: "agentRpc",
        catalogId: BASIC_CATALOG_ID,
        components: [
          {
            id: "root",
            component: "Button",
            child: "label",
            action: { functionCall: { "@call": "checkInventory", args: { sku: "ABC" } } },
          },
          { id: "label", component: "Text", text: "Check" },
        ],
      },
    },
  ]);
  const s = session(t);
  await s.browser.open(presentation.html, { width: 900, height: 576 }, await a2uiRendererBundle());
  await keys(s.browser, "Tab", "Enter");
  const event = await s.result;
  assert.equal(event.status, "message");
  const call = (event.value as any).message.callAgentFunction;
  assert.equal(call.callFunction["@call"], "checkInventory");
  assert.equal(call.callFunction.args.sku, "ABC");
  await s.browser.sendA2ui([
    { version: "1.0", agentFunctionResponse: { functionCallId: call.functionCallId, value: true } },
  ]);
});

test("an A2UI surface renders a just-in-time session Web Component with bound state", options, async (t) => {
  const registry = new SessionComponents();
  registry.register({
    name: "rating-widget",
    html: `<rating-widget></rating-widget><script>
    customElements.define("rating-widget",class extends HTMLElement {
      set model(value) { this.value=value; }
      connectedCallback() {
        const root=this.attachShadow({mode:"open"});
        const button=document.createElement("button"); button.textContent="Rate";
        button.addEventListener("click",()=>this.dispatchEvent(new CustomEvent("pi:submit",{detail:{score:(this.value?.score||0)+1},bubbles:true,composed:true})));
        root.append(button);
      }
    });
  </script>`,
  });
  const presentation = a2uiSnapshot(
    "Custom",
    [
      {
        version: "1.0",
        createSurface: {
          surfaceId: "custom",
          catalogId: BASIC_CATALOG_ID,
          components: [
            {
              id: "root",
              component: "SessionWidget",
              "@catalogId": SESSION_CATALOG_ID,
              name: "rating-widget",
              model: { "@path": "/rating" },
              action: { event: { name: "rated", context: { value: { "@path": "/rating" } } } },
            },
          ],
          dataModel: { rating: { score: 4 } },
        },
      },
    ],
    registry,
  );
  const s = session(t);
  await s.browser.open(presentation.html, { width: 900, height: 576 }, await a2uiRendererBundle());
  await keys(s.browser, "Tab", "Enter");
  const event = await s.result;
  assert.equal(event.status, "message");
  const action = (event.value as any).message.action;
  assert.equal(action.name, "rated");
  assert.deepEqual(action.context.value, { score: 5 });
});

test("session widget dataSchema blocks invalid A2UI submissions", options, async (t) => {
  const registry = new SessionComponents();
  registry.register({
    name: "validated-widget",
    dataSchema: { required: ["score"], properties: { score: { type: "number" } } },
    html: `<script>
    customElements.define("validated-widget",class extends HTMLElement {
      connectedCallback(){const root=this.attachShadow({mode:"open"});root.innerHTML='<button>Invalid</button><button>Valid</button>';
        const buttons=root.querySelectorAll('button');
        buttons[0].onclick=()=>this.dispatchEvent(new CustomEvent('pi:submit',{detail:{score:'bad'},bubbles:true,composed:true}));
        buttons[1].onclick=()=>this.dispatchEvent(new CustomEvent('pi:submit',{detail:{score:5},bubbles:true,composed:true}));
      }
    });
  </script>`,
  });
  const presentation = a2uiSnapshot(
    "Validate",
    [
      {
        version: "1.0",
        createSurface: {
          surfaceId: "validate",
          catalogId: BASIC_CATALOG_ID,
          components: [
            {
              id: "root",
              component: "SessionWidget",
              "@catalogId": SESSION_CATALOG_ID,
              name: "validated-widget",
              model: { "@path": "/rating" },
              action: { event: { name: "submit", context: { rating: { "@path": "/rating" } } } },
            },
          ],
          dataModel: { rating: { score: 1 } },
        },
      },
    ],
    registry,
  );
  const s = session(t);
  await s.browser.open(presentation.html, { width: 900, height: 576 }, await a2uiRendererBundle());
  await keys(s.browser, "Tab", "Enter");
  await delay(150);
  assert.equal(s.events.length, 0);
  await keys(s.browser, "Tab", "Enter");
  const event = await s.result;
  assert.equal(event.status, "message");
  assert.deepEqual((event.value as any).message.action.context.rating, { score: 5 });
});

test("the shipped A2UI rating example updates local state before submission", options, async (t) => {
  const registry = new SessionComponents();
  registry.register({
    name: "rating-widget",
    html: await readFile(new URL("../examples/a2ui-rating-widget.html", import.meta.url), "utf8"),
  });
  const messages = JSON.parse(await readFile(new URL("../examples/a2ui-rating-surface.json", import.meta.url), "utf8"));
  const presentation = a2uiSnapshot("Rating", messages, registry);
  const s = session(t);
  await s.browser.open(presentation.html, { width: 900, height: 576 }, await a2uiRendererBundle());
  await keys(s.browser, "Tab", "Tab", "Enter", "Tab", "Enter");
  const event = await s.result;
  assert.equal(event.status, "message");
  const action = (event.value as any).message.action;
  assert.equal(action.name, "rating_submitted");
  assert.deepEqual(action.context.rating, { score: 5 });
});

test("an existing A2UI surface installs and uses a newly registered Web Component", options, async (t) => {
  const registry = new SessionComponents();
  registry.register({
    name: "late-widget",
    html: `<script>
    customElements.define("late-widget",class extends HTMLElement {
      set model(value){this.value=value}
      connectedCallback(){const root=this.attachShadow({mode:"open"});const button=document.createElement("button");button.textContent="Share";
        button.addEventListener("click",()=>this.dispatchEvent(new CustomEvent("pi:submit",{detail:{count:9},bubbles:true,composed:true})));root.append(button)}
    });
  </script>`,
  });
  const presentation = a2uiSnapshot("Dynamic", [
    {
      version: "1.0",
      createSurface: {
        surfaceId: "dynamic",
        catalogId: BASIC_CATALOG_ID,
        components: [{ id: "root", component: "Text", text: "Loading" }],
        dataModel: { widget: { count: 0 } },
      },
    },
  ]);
  const s = session(t);
  await s.browser.open(presentation.html, { width: 900, height: 576 }, await a2uiRendererBundle());
  await s.browser.sendA2ui(
    [
      {
        version: "1.0",
        updateComponents: {
          surfaceId: "dynamic",
          components: [
            {
              id: "root",
              component: "SessionWidget",
              "@catalogId": SESSION_CATALOG_ID,
              name: "late-widget",
              model: { "@path": "/widget" },
              action: { event: { name: "shared", context: { value: { "@path": "/widget" } } } },
            },
          ],
        },
      },
    ],
    [registry.source("late-widget")],
  );
  await delay(150);
  await keys(s.browser, "Tab", "Enter");
  const event = await s.result;
  assert.equal(event.status, "message");
  assert.equal((event.value as any).message.action.name, "shared");
  assert.deepEqual((event.value as any).message.action.context.value, { count: 9 });
});

test("a just-in-time session component renders and submits through Pixel", options, async (t) => {
  const registry = new SessionComponents();
  registry.register({
    name: "jit-counter",
    html: `<jit-counter></jit-counter><script>
    customElements.define("jit-counter",class extends HTMLElement {
      connectedCallback() {
        const root=this.attachShadow({mode:"open"});
        const button=document.createElement("button");button.textContent="Share";
        button.addEventListener("click",()=>this.dispatchEvent(new CustomEvent("pi:submit",{detail:window.pi.model,bubbles:true,composed:true})));
        root.append(button);button.focus();
      }
    });
  </script>`,
  });
  const s = session(t);
  await s.browser.open(registry.prepare("jit-counter", { count: 7 }).html, { width: 900, height: 576 });
  await keys(s.browser, "Enter");
  assert.deepEqual(await submitted(s.result), { count: 7 });
});

test("selection demo runs unchanged in the Pixel guest", options, async (t) => {
  const s = session(t);
  await s.browser.open(await html("selection"), { width: 900, height: 576 });
  await keys(s.browser, "ArrowDown", "Tab", "Enter");
  assert.deepEqual(await submitted(s.result), { choice: "design" });
});

test("2048 runs unchanged, keeps per-move state local and shares the board", options, async (t) => {
  const s = session(t);
  const fixture =
    (await html("2048")) +
    '<script type="module">const game=document.querySelector("game-2048");game.board=[[2,2,2,2],[4,4,0,0],[0,0,0,0],[0,0,0,0]];game.score=0;game.moves=0;game.spawn=()=>{};game.draw();game.focus();</script>';
  await s.browser.open(fixture, { width: 900, height: 576 });
  await keys(s.browser, "ArrowLeft", "Tab", "Enter");
  const value = await submitted(s.result);
  assert.equal(value.moves, 1);
  assert.equal(value.score, 16);
  assert.deepEqual(value.board[0], [4, 4, 0, 0]);
  assert.deepEqual(value.board[1], [8, 0, 0, 0]);
});

test("Pixel keeps Chromium native Shadow DOM, slots, ElementInternals and isolation", options, async (t) => {
  const s = session(t);
  const fixture = `<form><native-probe name="answer"><span slot="label">native slot</span></native-probe></form>
  <script type="module">
  let connected=0,observed=0;
  class NativeProbe extends HTMLElement{
    static formAssociated=true;static observedAttributes=['value'];
    constructor(){super();this.attachShadow({mode:'closed'});this.internals=this.attachInternals();this.internals.setFormValue('42');}
    connectedCallback(){connected++}attributeChangedCallback(){observed++}
  }
  customElements.define('native-probe',NativeProbe);
  const host=document.querySelector('native-probe');host.setAttribute('value','x');
  const slotHost=document.createElement('div');const root=slotHost.attachShadow({mode:'open'});root.innerHTML='<slot></slot><b>style</b>';slotHost.append('native slot');document.body.append(slotHost);
  const sheet=new CSSStyleSheet();sheet.replaceSync('b{color:rgb(12,34,56)}');root.adoptedStyleSheets=[sheet];
  let parentBlocked=false;try{parent.document.body}catch{parentBlocked=true}
  window.dispatchEvent(new CustomEvent('pi:submit',{detail:{connected,observed,closed:host.shadowRoot===null,answer:new FormData(document.querySelector('form')).get('answer'),slot:root.querySelector('slot').assignedNodes()[0].textContent,color:getComputedStyle(root.querySelector('b')).color,parentBlocked,width:innerWidth,height:innerHeight,node:typeof process,require:typeof require,pixel:typeof window.pixel}}));
  </script>`;
  await s.browser.open(fixture, { width: 900, height: 576 });
  assert.deepEqual(await submitted(s.result), {
    connected: 1,
    observed: 1,
    closed: true,
    answer: "42",
    slot: "native slot",
    color: "rgb(12, 34, 56)",
    parentBlocked: true,
    width: 900,
    height: 576,
    node: "undefined",
    require: "undefined",
    pixel: "undefined",
  });
});

test("Pixel text insertion supports Unicode and editing without using system clipboard", options, async (t) => {
  const s = session(t);
  await s.browser.open(
    '<input id="entry"><button id="done">Submit</button><script>document.querySelector("#entry").focus();document.querySelector("#done").onclick=()=>window.dispatchEvent(new CustomEvent("pi:submit",{detail:document.querySelector("#entry").value}));</script>',
    { width: 900, height: 576 },
  );
  await keys(s.browser, "a", "b", "Backspace");
  await s.browser.input({ kind: "text", text: "中文" });
  await keys(s.browser, "+", "Tab", "Shift+Tab", "End", "c", "Tab", "Enter");
  assert.equal(await submitted(s.result), "a中文+c");
});

test("Pixel pointer forwarding produces trusted browser events with modifiers", options, async (t) => {
  const s = session(t);
  await s.browser.open(
    `<button style="position:fixed;inset:0" onclick="window.dispatchEvent(new CustomEvent('pi:submit',{detail:{trusted:event.isTrusted,shift:event.shiftKey}}))">Click</button>`,
    { width: 900, height: 576 },
  );
  const event = {
    button: "left",
    x: 5,
    y: 5,
    screenX: 5,
    screenY: 5,
    width: 100,
    height: 32,
    shift: true,
    alt: false,
    ctrl: false,
  } as const;
  await s.browser.pointer({ ...event, type: "press" } as TuiMouseEvent, 45, 90);
  // Submission may close the view before the final input ACK; standalone session
  // stays open here, so the acknowledged release still completes normally.
  await s.browser.pointer({ ...event, type: "release" } as TuiMouseEvent, 45, 90);
  assert.deepEqual(await submitted(s.result), { trusted: true, shift: true });
});

test("Pixel preserves large Unicode results across reply-pipe packet boundaries", options, async (t) => {
  const s = session(t);
  await s.browser.open(
    '<script>window.dispatchEvent(new CustomEvent("pi:submit",{detail:{text:"汉".repeat(18000)}}))</script>',
    { width: 900, height: 576 },
  );
  assert.deepEqual(await submitted(s.result), { text: "汉".repeat(18000) });
});

test("Pixel blocks HTTP and file resource reads independently of component code", options, async (t) => {
  let requests = 0;
  const server = createServer((_request, response) => {
    requests++;
    response.end("secret");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const s = session(t);
  const document =
    '<script type="module">const blocked=await Promise.all(' +
    JSON.stringify(["http://127.0.0.1:" + address.port, "file:///etc/passwd"]) +
    '.map(url=>fetch(url).then(()=>false,()=>true)));window.dispatchEvent(new CustomEvent("pi:submit",{detail:{blocked}}));</script>';
  await s.browser.open(document, { width: 900, height: 576 });
  assert.deepEqual(await submitted(s.result), { blocked: [true, true] });
  assert.equal(requests, 0);
});

test("Pixel script errors are returned as actionable errors", options, async (t) => {
  const s = session(t);
  await s.browser
    .open('<script>throw new Error("broken Pixel component")</script>', { width: 900, height: 576 })
    .catch(() => {});
  const result = await s.result;
  assert.equal(result.status, "error");
  if (result.status === "error") assert.match(result.message, /broken Pixel component/);
});

test("Pixel cancellation during startup cleans up its private directory and process", options, async (t) => {
  const s = session(t);
  const opening = s.browser.open("<p>Waiting</p>", { width: 900, height: 576 });
  void opening.catch(() => {});
  await until(() => !!(s.browser as unknown as { child?: { pid?: number } }).child?.pid);
  await s.browser.close();
  await opening.catch(() => {});
  await s.browser.close();
  const dir = (s.browser as unknown as { dir?: string }).dir;
  if (dir) assert.equal(existsSync(dir), false);
});

test("real Pixel inline card closes, click-reopens and submits its retained DOM state", options, async (t) => {
  const old = getCapabilities();
  setCapabilities({ images: "kitty", trueColor: true, hyperlinks: false });
  const f = fixture();
  const later: unknown[] = [];
  const manager = new CardManager({ onSubmission: (_card, value) => later.push({ status: "submitted", value }) });
  t.after(async () => {
    await manager.dispose();
    setCapabilities(old);
  });
  const input = { title: "Counter", html: await html("counter") };
  assert.deepEqual(await manager.present(f.ctx, "inline", input), { status: "displayed" });
  const card = manager.card("inline");
  await until(() => card.render(150).some((line) => line.includes("\u{10EEEE}")));
  await delay(150); // the guest is interactive once the first frame is painted
  assert.ok(card.height <= 24);
  assert.equal(card.width, 96);
  card.handleInput("\r");
  card.handleInput("\r");
  card.handleInput("\x11"); // activate twice, Ctrl+Q closes
  assert.ok(card.render(150)[0]!.includes("[Reopen]"));
  assert.equal(f.focus, f.editor);
  await delay(150); // let the native blur/visibility messages actually complete
  card.handleMouse(f.mouse(1, 0));
  card.handleInput("\r");
  card.handleInput("\t");
  card.handleInput("\r");
  await until(() => later.length === 1);
  assert.deepEqual(later, [{ status: "submitted", value: { count: 3 } }]);
  assert.equal(card.open, false);
});

test("real Pi card keeps an A2UI surface alive across actions and updates", options, async (t) => {
  const old = getCapabilities();
  setCapabilities({ images: "kitty", trueColor: true, hyperlinks: false });
  const f = fixture();
  const messages: any[] = [];
  const manager = new CardManager({ onSubmission: () => {}, onMessage: (_card, value) => messages.push(value) });
  t.after(async () => {
    await manager.dispose();
    setCapabilities(old);
  });
  const presentation = a2uiSnapshot("Live", [
    {
      version: "1.0",
      createSurface: {
        surfaceId: "live",
        catalogId: BASIC_CATALOG_ID,
        components: [
          {
            id: "root",
            component: "Button",
            child: "label",
            action: { event: { name: "submit", context: { value: { "@path": "/value" } } } },
          },
          { id: "label", component: "Text", text: "Send" },
        ],
        dataModel: { value: 1 },
      },
    },
  ]);
  assert.deepEqual(await manager.present(f.ctx, "live-card", presentation), { status: "displayed" });
  const card = manager.card("live-card");
  await manager.sendA2ui("live-card", [
    { version: "1.0", updateDataModel: { surfaceId: "live", path: "/value", value: 0 } },
  ]);
  await until(() => card.render(96).some((line) => line.includes("\u{10EEEE}")));
  card.handleInput("\t");
  card.handleInput("\r");
  await until(() => messages.length === 1);
  assert.equal(messages[0].message.action.context.value, 0);
  assert.equal(card.open, true);
  manager.closeAll(true);
  assert.equal(card.open, true);
  await manager.sendA2ui("live-card", [
    { version: "1.0", updateDataModel: { surfaceId: "live", path: "/value", value: 2 } },
  ]);
  card.handleInput("\r");
  await until(() => messages.length === 2);
  assert.equal(messages[1].message.action.context.value, 2);
  assert.equal(card.open, true);
});

test("Pi Pixel view emits replayable placeholders and completes without screenshot polling", options, async (t) => {
  const old = getCapabilities();
  setCapabilities({ images: "kitty", trueColor: true, hyperlinks: false });
  const writes: string[] = [];
  let resolve!: (r: ComponentEvent) => void;
  const result = new Promise<ComponentEvent>((r) => (resolve = r));
  const tui = {
    terminal: { rows: 40, columns: 100, write: (data: string) => writes.push(data) },
    requestRender: () => {},
  } as unknown as TUI;
  const component = new ComponentView(tui, { title: "Pixel counter", html: await html("counter") }, resolve);
  t.after(async () => {
    await component.disposeAsync();
    setCapabilities(old);
  });
  await until(() => component.render(96).some((line) => line.includes("\u{10EEEE}")));
  const first = component.render(96);
  assert.ok(first[0]!.includes("Pixel"));
  component.invalidate();
  assert.equal(component.render(96)[1], first[1]); // uploads survive full-redraw replay
  for (const key of ["\r", "\r", "\t", "\r"]) component.handleInput(key);
  assert.deepEqual(await result, { status: "submitted", value: { count: 2 } });
  await component.disposeAsync();
  assert.ok(writes.some((line) => line.includes("\x1b_Ga=d")));
});

test("the injected data model reaches a real component before it connects", options, async (t) => {
  const old = getCapabilities();
  setCapabilities({ images: "kitty", trueColor: true, hyperlinks: false });
  t.after(() => setCapabilities(old));
  const html = composeComponentHtml(
    `<model-probe></model-probe>
<script type="module">
  class ModelProbe extends HTMLElement {
    connectedCallback() {
      const root = this.attachShadow({ mode: "open" });
      root.innerHTML = '<button style="position:fixed;inset:0">go</button>';
      root.querySelector("button").addEventListener("click", () =>
        this.dispatchEvent(new CustomEvent("pi:submit", {
          detail: { model: window.pi.model, component: window.pi.component },
          bubbles: true,
          composed: true,
        })));
    }
  }
  customElements.define("model-probe", ModelProbe);
</script>`,
    { component: "model-probe", source: "project", title: "Probe", model: { answer: 42 }, meta: null },
  );
  let resolve!: (r: ComponentEvent) => void;
  const result = new Promise<ComponentEvent>((r) => (resolve = r));
  const tui = { terminal: { rows: 40, columns: 100, write: () => {} }, requestRender: () => {} } as unknown as TUI;
  const component = new ComponentView(tui, { title: "Probe", html }, resolve);
  t.after(async () => {
    await component.disposeAsync();
  });
  await until(() => component.render(96).some((line) => line.includes("\u{10EEEE}")));
  const base = {
    button: "left",
    x: 5,
    y: 5,
    screenX: 5,
    screenY: 5,
    width: 100,
    height: 34,
    shift: false,
    alt: false,
    ctrl: false,
  } as const;
  component.handleMouse({ ...base, type: "press" } as TuiMouseEvent);
  component.handleMouse({ ...base, type: "release" } as TuiMouseEvent);
  assert.deepEqual(await result, { status: "submitted", value: { model: { answer: 42 }, component: "model-probe" } });
});

test("the shipped components render and submit, including composed review-panel", options, async (t) => {
  const old = getCapabilities();
  setCapabilities({ images: "kitty", trueColor: true, hyperlinks: false });
  t.after(() => setCapabilities(old));
  const repo = new URL("..", import.meta.url).pathname;
  const open = async (name: string, data: unknown) => {
    const definition = await resolveComponent(name, { cwd: repo });
    let resolve!: (r: ComponentEvent) => void;
    const result = new Promise<ComponentEvent>((r) => (resolve = r));
    const tui = { terminal: { rows: 40, columns: 100, write: () => {} }, requestRender: () => {} } as unknown as TUI;
    const component = new ComponentView(
      tui,
      {
        title: definition.meta.title,
        html: composeComponentHtml(definition.html, {
          component: definition.name,
          source: definition.source,
          title: definition.meta.title,
          model: data as never,
          meta: definition.meta,
        }),
      },
      resolve,
    );
    await until(() => component.render(96).some((line) => line.includes("\u{10EEEE}")));
    return { component, result, definition };
  };

  const chart = await open("bar-chart", { title: "Builds", unit: "per day", labels: ["Mon", "Tue"], values: [3, 7] });
  try {
    assert.ok(chart.component.render(96).length > 3);
  } finally {
    await chart.component.disposeAsync();
  }

  for (const name of ["rating-form", "review-panel"]) {
    const data = { score: 4, comment: "ship it", title: "Quality", labels: ["A", "B"], values: [1, 2] };
    const { component, result, definition } = await open(name, data);
    try {
      if (name === "review-panel")
        assert.ok(definition.html.includes('customElements.define("rating-form"'), "composition bundles the child");
      component.handleInput("\r");
      for (let index = 0; index < 6; index++) component.handleInput("\t");
      component.handleInput("\r");
      assert.deepEqual(await result, { status: "submitted", value: { score: 1, comment: "ship it" } });
    } finally {
      await component.disposeAsync();
    }
  }
});
