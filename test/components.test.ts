import assert from "node:assert/strict";
import test from "node:test";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  ComponentError,
  ContractViolationError,
  checkData,
  composeComponentHtml,
  lintHtml,
  listComponents,
  loadComponent,
  normalizeJson,
  resolveComponent,
} from "../src/components.js";

async function workspace(): Promise<{ root: string; project: string; global: string }> {
  const root = await mkdtemp(join(tmpdir(), "pi-wc-"));
  const project = join(root, "project");
  const global = join(root, "home", ".pi", "web-components");
  await mkdir(join(project, "src", "nested"), { recursive: true });
  await mkdir(global, { recursive: true });
  return { root, project, global };
}

async function component(dir: string, html: string, meta?: unknown): Promise<void> {
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, "component.html"), html);
  if (meta !== undefined) await writeFile(join(dir, "meta.json"), JSON.stringify(meta));
}

const options = (wc: { project: string; root: string }) => ({
  cwd: join(wc.project, "src", "nested"),
  home: join(wc.root, "home"),
});

test("component contract: meta.json drives title, purpose, defaults and interaction", async () => {
  const wc = await workspace();
  await component(
    join(wc.global, "rating-form"),
    '<rating-form></rating-form><script>customElements.define("rating-form", class extends HTMLElement {})</script>',
    {
      description: "Collects a 1–5 star rating with an optional comment.",
      tags: ["feedback", "form"],
      defaultData: { score: 3 },
      dataSchema: { type: "object", properties: { score: { type: "integer" } }, required: ["score"] },
      a11y: "Five star buttons; Enter submits.",
    },
  );
  const definition = await resolveComponent("rating-form", options(wc));
  assert.equal(definition.name, "rating-form");
  assert.equal(definition.source, "global");
  assert.equal(definition.meta.title, "Rating Form");
  assert.match(definition.meta.description, /star rating/);
  assert.deepEqual(definition.meta.defaultData, { score: 3 });
});

test("component.html is required and meta.json must agree with the directory name", async () => {
  const wc = await workspace();
  await mkdir(join(wc.global, "broken"), { recursive: true });
  await assert.rejects(() => loadComponent(join(wc.global, "broken"), "global"), /has no component\.html/);
  await component(join(wc.global, "mismatch"), "<p>hi</p>", { name: "other-name" });
  await assert.rejects(() => loadComponent(join(wc.global, "mismatch"), "global"), /directory is "mismatch"/);
  await component(join(wc.global, "bad-json"), "<p>hi</p>");
  await writeFile(join(wc.global, "bad-json", "meta.json"), "{oops");
  await assert.rejects(() => loadComponent(join(wc.global, "bad-json"), "global"), /not valid JSON/);
});

test("the published restrictions are rejected before the browser starts", async () => {
  const wc = await workspace();
  const cases: Array<[string, RegExp, string]> = [
    ['<img src="https://example.com/x.png">', /remote resources are blocked/, "REMOTE_RESOURCE"],
    ["<style>body{background:url(//cdn/x.png)}</style>", /remote resources are blocked/, "REMOTE_RESOURCE"],
    ["<script>fetch('/api')</script>", /network APIs are blocked/, "RESTRICTED_API"],
    ["<script>eval('1')</script>", /eval, new Function, workers/, "RESTRICTED_API"],
    ['<iframe src="data:text/html,hi"></iframe>', /nested frames/, "NESTED_FRAME"],
    ['<form action="/x"></form>', /form navigation is blocked/, "FORM_NAVIGATION"],
  ];
  for (const [html, message, code] of cases) {
    const violations = lintHtml(html);
    assert.equal(violations.length, 1, html);
    assert.match(violations[0]!.message, message);
    assert.equal(violations[0]!.code, code);
    assert.equal(violations[0]!.line, 1);
  }
  assert.deepEqual(lintHtml("<button>Submit</button>"), []);
  await component(join(wc.global, "bad-frame"), "<p>ok</p>\n<iframe></iframe>");
  await assert.rejects(
    () => loadComponent(join(wc.global, "bad-frame"), "global"),
    (error: unknown) => {
      assert.ok(error instanceof ContractViolationError);
      assert.match(error.message, /component\.html:2:/);
      return true;
    },
  );
});

test("the injected bridge exposes window.pi.model before any component script", async () => {
  const html = composeComponentHtml("<my-chart></my-chart>", {
    component: "bar-chart",
    source: "project",
    title: "Revenue",
    model: { series: [1, 2], note: "</script><b>" },
    meta: null,
  });
  assert.ok(html.startsWith("<script>"));
  assert.ok(html.indexOf("window.pi") < html.indexOf("<my-chart>"));
  assert.ok(html.includes('"series":[1,2]'));
  assert.ok(
    !html.slice(0, html.indexOf("<my-chart>")).includes("</script><b>"),
    "the model must not close the bridge script",
  );
  assert.ok(html.includes("\\u003c/script>"));
  assert.ok(html.includes("DOMContentLoaded"));
});

test("names resolve project-first, then globally, and paths work for ad-hoc components", async () => {
  const wc = await workspace();
  await component(
    join(wc.project, ".pi", "web-components", "shared"),
    '<shared-widget></shared-widget><script>customElements.define("shared-widget", class extends HTMLElement {})</script>',
    { description: "project copy" },
  );
  await component(
    join(wc.global, "shared"),
    '<global-widget></global-widget><script>customElements.define("global-widget", class extends HTMLElement {})</script>',
    { description: "global copy" },
  );
  await component(
    join(wc.global, "solo"),
    '<solo-widget></solo-widget><script>customElements.define("solo-widget", class extends HTMLElement {})</script>',
    { description: "only global" },
  );
  const opts = options(wc);

  const shared = await resolveComponent("shared", opts);
  assert.equal(shared.source, "project");
  assert.equal(shared.meta.description, "project copy");

  const solo = await resolveComponent("solo", opts);
  assert.equal(solo.source, "global");

  const forcedGlobal = await resolveComponent("global:shared", opts);
  assert.match(forcedGlobal.html, /customElements\.define\("global-widget"/);

  await writeFile(join(wc.root, "scratch.html"), "<p>scratch</p>");
  const scratch = await resolveComponent(join(wc.root, "scratch.html"), opts);
  assert.equal(scratch.source, "path");
  assert.equal(scratch.name, "scratch");

  await assert.rejects(
    () => resolveComponent("nope", opts),
    (error: unknown) => {
      assert.ok(error instanceof ComponentError);
      assert.equal(error.code, "UNKNOWN_COMPONENT");
      assert.match(error.message, /list_web_components/);
      return true;
    },
  );
  await assert.rejects(() => resolveComponent("Not A Name", opts), /lowercase letters, digits and hyphens/);
});

test("listing reports both registries, shadowing and malformed components", async () => {
  const wc = await workspace();
  await component(
    join(wc.project, ".pi", "web-components", "shared"),
    '<shared-widget></shared-widget><script>customElements.define("shared-widget", class extends HTMLElement {})</script>',
    { description: "project copy" },
  );
  await component(
    join(wc.global, "shared"),
    '<global-widget></global-widget><script>customElements.define("global-widget", class extends HTMLElement {})</script>',
    { description: "global copy" },
  );
  await component(
    join(wc.global, "zebra-chart"),
    '<zebra-chart></zebra-chart><script>customElements.define("zebra-chart", class extends HTMLElement {})</script>',
    {
      description: "Display a series.",
      dataSchema: { properties: { series: { type: "array" } }, required: ["series"] },
    },
  );
  await writeFile(join(wc.global, "single.html"), "<p>single</p>");
  await mkdir(join(wc.global, "malformed"), { recursive: true });
  await writeFile(join(wc.global, "malformed", "meta.json"), '{"description":"no html"}');

  const listing = await listComponents(options(wc));
  assert.deepEqual(
    listing.components.map((c) => c.name),
    ["shared", "single", "zebra-chart"],
  );
  const zebra = listing.components.find((c) => c.name === "zebra-chart")!;
  assert.deepEqual(zebra.data, { fields: ["series"], required: ["series"], hasDefault: false });
  assert.equal(listing.errors.length, 1);
  assert.match(listing.errors[0]!.message, /has no component\.html/);
  assert.equal(listing.roots[0]!.source, "project");
  assert.equal(listing.roots.at(-1)!.source, "global");
});

test("nested custom elements resolve by tag without declaring uses", async () => {
  const wc = await workspace();
  await component(join(wc.global, "input-field"), widget("input-field"), { description: "input" });
  await component(
    join(wc.global, "knob-dial"),
    `<script>customElements.define("knob-dial", class extends HTMLElement {})</script>`,
    { description: "knob" },
  );
  await component(
    join(wc.global, "custom-panel"),
    `<custom-panel><input-field></input-field></custom-panel>
<script>customElements.define("custom-panel", class extends HTMLElement {
  connectedCallback() { this.attachShadow({mode:"open"}).innerHTML = "<knob-dial></knob-dial>" }
})</script>`,
    { description: "panel" },
  );

  const panel = await resolveComponent("custom-panel", options(wc));
  const order = [...panel.html.matchAll(/customElements\.define\("([a-z-]+)"/g)].map((match) => match[1]);
  assert.deepEqual(order, ["input-field", "knob-dial", "custom-panel"], "children register before the parent");
  assert.deepEqual(panel.dependencies, ["input-field", "knob-dial"]);
  assert.deepEqual(panel.warnings, []);

  const listing = await listComponents(options(wc));
  const listed = listing.components.find((component) => component.name === "custom-panel")!;
  assert.deepEqual(listed.uses, ["input-field", "knob-dial"], "the listing shows the resolved closure");
  assert.equal(listed.warnings, undefined);
});

test("auto-resolved tags use the nearest registry and never load a component into itself", async () => {
  const wc = await workspace();
  await component(
    join(wc.project, ".pi", "web-components", "input-field"),
    widget("input-field", "\n<!-- project copy -->"),
    { description: "project input" },
  );
  await component(join(wc.global, "input-field"), widget("input-field", "\n<!-- global copy -->"), {
    description: "global input",
  });
  await component(
    join(wc.global, "custom-panel"),
    `<custom-panel><input-field></input-field></custom-panel>
<script>customElements.define("custom-panel", class extends HTMLElement {})</script>`,
    { description: "panel" },
  );
  const panel = await resolveComponent("custom-panel", options(wc));
  assert.match(panel.html, /project copy/);
  assert.ok(!panel.html.includes("global copy"), "a nearer registry shadows the global one");

  // Defining your own tag through a variable is invisible to the static scan; the
  // self reference must not be mistaken for a dependency cycle.
  await component(
    join(wc.global, "solo-widget"),
    `<solo-widget></solo-widget>
<script>const TAG = "solo-widget"; customElements.define(TAG, class extends HTMLElement {})</script>`,
    { description: "solo" },
  );
  const solo = await resolveComponent("solo-widget", options(wc));
  assert.deepEqual(solo.dependencies, []);
});

test("autoUses:false keeps bundling explicit, and unresolved tags warn instead of failing", async () => {
  const wc = await workspace();
  await component(join(wc.global, "input-field"), widget("input-field"), { description: "input" });
  await component(
    join(wc.global, "knob-dial"),
    `<script>customElements.define("knob-dial", class extends HTMLElement {})</script>`,
    { description: "knob" },
  );
  await component(
    join(wc.global, "manual-panel"),
    `<manual-panel><input-field></input-field></manual-panel>
<script>customElements.define("manual-panel", class extends HTMLElement {})</script>`,
    { description: "manual", autoUses: false },
  );
  const manual = await resolveComponent("manual-panel", options(wc));
  assert.deepEqual(manual.dependencies, [], "autoUses:false bundles nothing implicitly");
  assert.ok(!/customElements\.define\("input-field"/.test(manual.html), "the nested element stays unbundled");

  await component(
    join(wc.global, "typed-panel"),
    `<typed-panel><imput-field></imput-field></typed-panel>
<script>customElements.define("typed-panel", class extends HTMLElement {})
const chip = document.createElement("knob-dial")</script>`,
    { description: "typed" },
  );
  const typed = await resolveComponent("typed-panel", options(wc));
  assert.deepEqual(typed.dependencies, ["knob-dial"], "createElement() is scanned too");
  assert.equal(typed.warnings.length, 1);
  assert.match(typed.warnings[0]!, /<imput-field> is neither defined here nor installed/);
  const listing = await listComponents(options(wc));
  const warned = listing.components.find((component) => component.name === "typed-panel")!;
  assert.match(warned.warnings![0]!, /component\.html/);
});

test("implicit composition still rejects cycles", async () => {
  const wc = await workspace();
  const root = join(wc.project, ".pi", "web-components");
  await component(
    join(root, "loop-a"),
    `<loop-a></loop-a><loop-b></loop-b>
<script>customElements.define("loop-a", class extends HTMLElement {})</script>`,
    { description: "a" },
  );
  await component(
    join(root, "loop-b"),
    `<loop-b></loop-b><loop-a></loop-a>
<script>customElements.define("loop-b", class extends HTMLElement {})</script>`,
    { description: "b" },
  );
  await assert.rejects(() => resolveComponent("loop-a", options(wc)), /composition cycle: loop-a → loop-b → loop-a/);
});

test("data models are bounded JSON and are checked against the component schema", async () => {
  assert.deepEqual(normalizeJson({ a: [1, "x", null] }), { a: [1, "x", null] });
  assert.throws(() => normalizeJson(undefined), /must be a JSON value/);
  assert.throws(() => normalizeJson({ big: "x".repeat(70 * 1024) }), /64 KiB/);

  const schema = { properties: { score: { type: "integer" }, note: { type: "string" } }, required: ["score"] };
  assert.deepEqual(checkData(schema, { score: 4, note: "ok" }), []);
  assert.deepEqual(checkData(schema, { note: "ok" }), ['data is missing required field "score"']);
  assert.deepEqual(checkData(schema, { score: 4.5, note: 2 }), [
    "data.score must be integer",
    "data.note must be string",
  ]);
});

test("directory components must define exactly one hyphenated custom element", async () => {
  const wc = await workspace();
  await component(join(wc.global, "plain-card"), "<plain-card></plain-card>", { description: "plain" });
  await assert.rejects(
    () => loadComponent(join(wc.global, "plain-card"), "global"),
    /must call customElements\.define/,
  );
  await component(
    join(wc.global, "two-card"),
    '<two-card></two-card><script>customElements.define("two-card", class extends HTMLElement {}); customElements.define("other-card", class extends HTMLElement {})</script>',
    { description: "two" },
  );
  await assert.rejects(() => loadComponent(join(wc.global, "two-card"), "global"), /more than one custom element/);
  await component(
    join(wc.global, "no-hyphen"),
    '<nohyphen></nohyphen><script>customElements.define("nohyphen", class extends HTMLElement {})</script>',
    { description: "bad tag" },
  );
  await assert.rejects(() => loadComponent(join(wc.global, "no-hyphen"), "global"), /lowercase, hyphenated/);
  // Standalone .html paths remain ad-hoc and may be plain markup.
  await writeFile(join(wc.global, "static.html"), "<p>static</p>");
  assert.equal((await resolveComponent(join(wc.global, "static.html"), options(wc))).name, "static");
});

test("meta.json defaultData is checked against dataSchema", async () => {
  const wc = await workspace();
  await component(
    join(wc.global, "bad-default"),
    '<bad-default></bad-default><script>customElements.define("bad-default", class extends HTMLElement {})</script>',
    {
      defaultData: { score: "x" },
      dataSchema: { type: "object", required: ["score"], properties: { score: { type: "number" } } },
    },
  );
  await assert.rejects(
    () => loadComponent(join(wc.global, "bad-default"), "global"),
    /defaultData does not match dataSchema/,
  );
});

test("the bridge budget includes the data model and meta.json payload", async () => {
  const wc = await workspace();
  const html =
    '<budget-card></budget-card><script>customElements.define("budget-card", class extends HTMLElement {})</script>' +
    "x".repeat(200 * 1024);
  await component(join(wc.global, "budget-card"), html, {
    description: "budget",
    dataSchema: { type: "object", description: "d".repeat(60 * 1024) },
  });
  await assert.rejects(
    () => loadComponent(join(wc.global, "budget-card"), "global"),
    (error: unknown) => {
      assert.ok(error instanceof ComponentError);
      assert.equal(error.code, "TOO_LARGE");
      assert.match(error.message, /combined limit is 256 KiB/);
      return true;
    },
  );
});
test("the components shipped in this repository satisfy the contract", async () => {
  const repo = new URL("..", import.meta.url).pathname;
  const listing = await listComponents({ cwd: repo, home: join(tmpdir(), "pi-wc-unused-home") });
  const names = listing.components.map((component) => component.name);
  assert.ok(names.includes("rating-form"), names.join(","));
  assert.ok(names.includes("bar-chart"), names.join(","));
  assert.ok(names.includes("review-panel"), names.join(","));
  const review = listing.components.find((component) => component.name === "review-panel")!;
  assert.deepEqual(review.uses, ["bar-chart", "rating-form"]);
  const rating = listing.components.find((component) => component.name === "rating-form")!;
  assert.equal(rating.source, "project");
  const chart = listing.components.find((component) => component.name === "bar-chart")!;
  assert.equal(chart.description.length > 0, true);
  assert.deepEqual(
    listing.errors.filter((problem) => problem.dir.startsWith(repo)),
    [],
  );
});

const widget = (tag: string, extra = "") =>
  `<${tag}></${tag}>\n<script>customElements.define("${tag}", class extends HTMLElement {})</script>${extra}`;

test("meta.json uses composes components, children registered before the parent", async () => {
  const wc = await workspace();
  for (const [name, uses] of [
    ["text-input", undefined],
    ["select-field", undefined],
    ["custom-form", ["text-input", "select-field"]],
  ] as const) {
    await component(join(wc.project, ".pi", "web-components", name), widget(name), {
      description: name,
      ...(uses ? { uses } : {}),
    });
  }
  const form = await resolveComponent("custom-form", options(wc));
  assert.deepEqual(form.meta.uses, ["text-input", "select-field"]);
  const order = [...form.html.matchAll(/customElements\.define\("([a-z-]+)"/g)].map((match) => match[1]);
  assert.deepEqual(order, ["text-input", "select-field", "custom-form"]);
  const listing = await listComponents(options(wc));
  assert.deepEqual(listing.components.find((component) => component.name === "custom-form")!.uses, [
    "text-input",
    "select-field",
  ]);
});

test("composition is deduplicated and path dependencies resolve next to their parent", async () => {
  const wc = await workspace();
  const root = join(wc.project, ".pi", "web-components");
  await component(join(root, "shared-chip"), widget("shared-chip"), { description: "chip" });
  await component(join(root, "panel-a"), widget("panel-a"), { description: "a", uses: ["shared-chip"] });
  await component(join(root, "panel-b"), widget("panel-b"), { description: "b", uses: ["./../shared-chip"] });
  await component(join(root, "dashboard"), widget("dashboard"), { description: "dash", uses: ["panel-a", "panel-b"] });
  const dashboard = await resolveComponent("dashboard", options(wc));
  assert.equal(
    dashboard.html.match(/customElements\.define\("shared-chip"/g)?.length,
    1,
    "a shared dependency is bundled once",
  );
  const order = [...dashboard.html.matchAll(/customElements\.define\("([a-z-]+)"/g)].map((match) => match[1]);
  assert.deepEqual(order, ["shared-chip", "panel-a", "panel-b", "dashboard"]);
});

test("composition errors are repairable: unknown, cyclic and duplicate tags", async () => {
  const wc = await workspace();
  const root = join(wc.project, ".pi", "web-components");
  await component(join(root, "needs-missing"), widget("needs-missing"), { description: "x", uses: ["nope"] });
  await assert.rejects(
    () => resolveComponent("needs-missing", options(wc)),
    (error: unknown) => {
      assert.ok(error instanceof ComponentError);
      assert.equal(error.code, "UNKNOWN_COMPONENT");
      return true;
    },
  );

  await component(join(root, "loop-a"), widget("loop-a"), { description: "a", uses: ["loop-b"] });
  await component(join(root, "loop-b"), widget("loop-b"), { description: "b", uses: ["loop-a"] });
  await assert.rejects(() => resolveComponent("loop-a", options(wc)), /composition cycle: loop-a → loop-b → loop-a/);

  await component(join(root, "dup-one"), widget("same-tag"), { description: "one" });
  await component(join(root, "dup-two"), widget("same-tag"), { description: "two" });
  await component(join(root, "dup-parent"), widget("dup-parent"), {
    description: "parent",
    uses: ["dup-one", "dup-two"],
  });
  await assert.rejects(
    () => resolveComponent("dup-parent", options(wc)),
    (error: unknown) => {
      assert.ok(error instanceof ComponentError);
      assert.equal(error.code, "DUPLICATE_TAG");
      return true;
    },
  );

  await component(join(root, "bad-uses"), widget("bad-uses"), { description: "bad", uses: "text-input" });
  await assert.rejects(() => resolveComponent("bad-uses", options(wc)), /"uses" must be an array/);
});
