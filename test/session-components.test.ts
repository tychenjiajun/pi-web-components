import assert from "node:assert/strict";
import test from "node:test";
import { SessionComponents } from "../src/session-components.js";

const html =
  '<rating-card></rating-card><script>customElements.define("rating-card", class extends HTMLElement {});</script>';

test("session components support bounded data, default values and immutable names", () => {
  const registry = new SessionComponents();
  registry.register({
    name: "rating-card",
    html,
    defaultData: { score: 2 },
    dataSchema: { type: "object", required: ["score"], properties: { score: { type: "number" } } },
  });
  assert.match(registry.prepare("rating-card").html, /"score":2/);
  assert.match(registry.prepare("rating-card", { score: 5 }).html, /"score":5/);
  assert.throws(() => registry.prepare("rating-card", { score: "5" }), /does not match/);
  assert.throws(() => registry.register({ name: "rating-card", html }), /already registered/);
  registry.clear();
  assert.throws(() => registry.prepare("rating-card"), /No component registered/);
  registry.register({ name: "rating-card", html });
});

test("registration rejects invalid definitions and restricted APIs before storage", () => {
  const registry = new SessionComponents();
  assert.throws(() => registry.register({ name: "invalid", html }), /hyphen/);
  assert.throws(() => registry.register({ name: "other-card", html }), /exactly one/);
  assert.throws(() => registry.register({ name: "rating-card", html: html + "<iframe></iframe>" }), /nested frames/);
  assert.throws(
    () => registry.register({ name: "rating-card", html: html + '<script>fetch("x")</script>' }),
    /network APIs/,
  );
  assert.throws(() => registry.register({ name: "rating-card", html, dataSchema: [] }), /Schema object/);
  assert.throws(
    () =>
      registry.register({
        name: "rating-card",
        html,
        defaultData: { score: "x" },
        dataSchema: { required: ["score"], properties: { score: { type: "number" } } },
      }),
    /defaultData/,
  );
  assert.throws(
    () => registry.register({ name: "rating-card", html, defaultData: {}, dataSchema: { required: ["toString"] } }),
    /defaultData/,
  );
  assert.throws(
    () => registry.register({ name: "rating-card", html, defaultData: 3, dataSchema: { type: "object" } }),
    /data must be object/,
  );
  assert.equal(registry.list().length, 0);
});

test("registration enforces component and session storage bounds", () => {
  const registry = new SessionComponents();
  assert.throws(() => registry.register({ name: "rating-card", html: html + "x".repeat(253 * 1024) }), /252 KiB/);
  for (let i = 0; i < 32; i++) {
    const name = `item-${i}`;
    registry.register({
      name,
      html: `<${name}></${name}><script>customElements.define("${name}",class extends HTMLElement{});</script>`,
    });
  }
  assert.throws(
    () =>
      registry.register({
        name: "extra-item",
        html: '<script>customElements.define("extra-item",class extends HTMLElement{});</script>',
      }),
    /limit is 32/,
  );
  registry.clear();
  registry.register({ name: "rating-card", html });
});
