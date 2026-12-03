import assert from "node:assert/strict";
import test from "node:test";
import { a2uiSnapshot, a2uiUpdates, BASIC_CATALOG_ID, SESSION_CATALOG_ID } from "../src/a2ui/snapshot.js";
import { callGlobalRenderer, compactA2uiState } from "../src/a2ui/state.js";
import { A2uiEventLimiter } from "../src/a2ui/limiter.js";
import { SessionComponents } from "../src/session-components.js";
import type { JsonValue } from "../src/protocol.js";

const create = {
  version: "1.0",
  createSurface: {
    surfaceId: "main",
    catalogId: BASIC_CATALOG_ID,
    components: [{ id: "root", component: "Text", text: { "@path": "/heading" } }],
    dataModel: { heading: "Hello" },
  },
};

test("surface-less renderer RPC returns a standard permission error", async () => {
  const response = (await callGlobalRenderer({
    version: "1.0",
    callRendererFunction: {
      functionCallId: "rpc1",
      callFunction: { "@call": "formatString", catalogId: BASIC_CATALOG_ID, args: { value: "hello" } },
    },
  })) as any;
  assert.equal(response.version, "1.0");
  assert.equal(response.rendererFunctionResponse.functionCallId, "rpc1");
  assert.equal(response.rendererFunctionResponse.error.code, "INVALID_FUNCTION_CALL");
  await assert.rejects(
    () =>
      callGlobalRenderer({
        version: "1.0",
        callRendererFunction: {
          surfaceId: "s",
          functionCallId: "rpc1",
          callFunction: { "@call": "formatString", catalogId: BASIC_CATALOG_ID, args: { value: "hello" } },
        },
      }),
    /without surfaceId/,
  );
});
test("A2UI snapshot accepts v1 Basic Catalog messages and safely serializes data", () => {
  const presentation = a2uiSnapshot("Test", [
    create,
    {
      version: "1.0",
      updateDataModel: { surfaceId: "main", path: "/heading", value: "</script><script>bad()</script>" },
    },
  ]);
  assert.equal(presentation.renderer, "a2ui-v1");
  assert.doesNotMatch(presentation.html, /<script>bad/);
  assert.match(presentation.html, /\\u003c\/script/);
});

test("state compaction preserves data updates and per-component catalogs", () => {
  const initial = {
    version: "1.0",
    createSurface: {
      surfaceId: "s",
      catalogId: BASIC_CATALOG_ID,
      components: [
        {
          id: "root",
          component: "SessionWidget",
          "@catalogId": SESSION_CATALOG_ID,
          name: "test-widget",
          model: { "@path": "/model" },
        },
      ],
      dataModel: { model: { score: 1 } },
    },
  };
  const update = { version: "1.0", updateDataModel: { surfaceId: "s", path: "/model/score", value: 3 } };
  const result = compactA2uiState([initial, update] as JsonValue[]);
  const surface = (result[0] as any).createSurface;
  assert.equal(surface.dataModel.model.score, 3);
  assert.equal(surface.components[0]["@catalogId"], SESSION_CATALOG_ID);
  const registry = new SessionComponents();
  registry.register({
    name: "test-widget",
    html: '<script>customElements.define("test-widget",class extends HTMLElement{});</script>',
  });
  assert.equal(a2uiSnapshot("Test", result, registry).renderer, "a2ui-v1");
  const sessionDefault = [
    {
      version: "1.0",
      createSurface: {
        surfaceId: "own",
        catalogId: SESSION_CATALOG_ID,
        components: [{ id: "root", component: "SessionWidget", name: "test-widget" }],
      },
    },
  ];
  assert.equal(a2uiSnapshot("Own", sessionDefault, registry).renderer, "a2ui-v1");
  const noDefault = [
    {
      version: "1.0",
      createSurface: {
        surfaceId: "own",
        components: [{ id: "root", component: "Text", "@catalogId": BASIC_CATALOG_ID, text: "Hi" }],
      },
    },
  ];
  assert.equal(a2uiSnapshot("Own", noDefault, registry).renderer, "a2ui-v1");
  const noDefaultState = compactA2uiState(noDefault as JsonValue[]);
  assert.equal((noDefaultState[0] as any).createSurface.components[0]["@catalogId"], BASIC_CATALOG_ID);
  assert.deepEqual(a2uiUpdates("s", [update]), [update]);
  assert.throws(() => a2uiUpdates("wrong", [update]), /another surface/);
});

test("A2UI snapshot rejects wrong versions, lifecycle, catalog and unsupported features", () => {
  assert.throws(() => a2uiSnapshot("", [create]), /title/);
  assert.throws(() => a2uiSnapshot("x", []), /1–128/);
  assert.throws(() => a2uiSnapshot("x", [{ ...create, version: "v0.9" }]), /version 1.0/);
  assert.throws(
    () => a2uiSnapshot("x", [{ version: "1.0", updateDataModel: { surfaceId: "main", value: {} } }]),
    /Create the surface/,
  );
  assert.throws(
    () => a2uiSnapshot("x", [{ version: "1.0", createSurface: { surfaceId: "main", catalogId: "other" } }]),
    /Basic Catalog/,
  );
  assert.throws(() => a2uiSnapshot("x", [create, create]), /one surface/);
  assert.throws(
    () => a2uiSnapshot("x", [create, { version: "1.0", deleteSurface: { surfaceId: "main" } }]),
    /supported/,
  );
  assert.throws(
    () =>
      a2uiSnapshot("x", [
        create,
        {
          version: "1.0",
          updateComponents: { surfaceId: "other", components: [{ id: "root", component: "Text", text: "x" }] },
        },
      ]),
    /same surfaceId/,
  );
  assert.throws(() => a2uiSnapshot("x", [{ version: "1.0", createSurface: {} }]), /messages\[0\]/);
});

test("A2UI event limiting bounds bursts and refills over time", () => {
  let now = 0;
  const limiter = new A2uiEventLimiter(3, 1000, () => now);
  assert.equal([limiter.take(), limiter.take(), limiter.take()].every(Boolean), true);
  assert.equal(limiter.take(), false);
  now = 500;
  assert.equal(limiter.take(), false);
  now = 1000;
  assert.equal(limiter.take(), true);
  now = 1010;
  assert.equal(limiter.take(), false);
  now = 2000;
  assert.equal(limiter.take(), true);
});
