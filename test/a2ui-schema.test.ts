import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { Ajv2020 } from "ajv/dist/2020.js";
import { createRequire } from "node:module";
const addFormats: (ajv: Ajv2020) => void = createRequire(import.meta.url)("ajv-formats");
import { BASIC_CATALOG_ID } from "../src/a2ui/snapshot.js";
import { callGlobalRenderer } from "../src/a2ui/state.js";
import { sessionCatalogDefinition } from "../src/a2ui/catalog.js";

// Validate wire examples independently against the published v1.0 JSON Schema,
// not just against the SDK's Zod validators. The protocol schema uses a
// catalog.json placeholder; catalog-specific component validation is separate.
async function validators() {
  const base = new URL("./schemas/", import.meta.resolve("@a2ui/web_core/v1_0"));
  const load = async (name: string) => JSON.parse(await readFile(new URL(name, base), "utf8"));
  const ajv = new Ajv2020({ strict: false, allErrors: true });
  addFormats(ajv);
  ajv.addSchema({
    $id: "https://a2ui.org/specification/v1_0/catalog.json",
    $defs: {
      anyComponent: { type: "object", additionalProperties: true },
      anyFunction: { type: "object", additionalProperties: true },
    },
  });
  ajv.addSchema(await load("common_types.json"));
  return {
    agent: ajv.compile(await load("agent_to_renderer.json")),
    renderer: ajv.compile(await load("renderer_to_agent.json")),
    catalog: ajv.compile(await load("catalog_definition.json")),
    capabilities: ajv.compile(await load("renderer_capabilities.json")),
    model: ajv.compile(await load("renderer_data_model.json")),
  };
}

test("A2UI v1 wire envelopes and session catalog match published JSON schemas", async () => {
  const v = await validators();
  const incoming = [
    {
      version: "1.0",
      createSurface: {
        surfaceId: "s",
        catalogId: BASIC_CATALOG_ID,
        components: [{ id: "root", component: "Text", text: "Hi" }],
        dataModel: { name: "Ada" },
      },
    },
    {
      version: "1.0",
      updateComponents: { surfaceId: "s", components: [{ id: "root", component: "Text", text: { "@path": "/name" } }] },
    },
    { version: "1.0", updateDataModel: { surfaceId: "s", path: "/name", value: "Grace" } },
    {
      version: "1.0",
      callRendererFunction: {
        functionCallId: "rpc1",
        callFunction: { "@call": "formatString", catalogId: BASIC_CATALOG_ID, args: { value: "Hi" } },
      },
    },
    { version: "1.0", agentFunctionResponse: { functionCallId: "rpc2", value: true } },
    { version: "1.0", deleteSurface: { surfaceId: "s" } },
  ];
  for (const message of incoming) assert.equal(v.agent(message), true, JSON.stringify(v.agent.errors));
  const response = await callGlobalRenderer(incoming[3]);
  const outgoing = [
    response,
    {
      version: "1.0",
      action: {
        name: "select",
        surfaceId: "s",
        sourceComponentId: "root",
        timestamp: "2026-01-01T00:00:00Z",
        context: { value: "Grace" },
      },
    },
    {
      version: "1.0",
      callAgentFunction: {
        surfaceId: "s",
        functionCallId: "rpc2",
        callFunction: { "@call": "lookup", catalogId: BASIC_CATALOG_ID, args: {} },
      },
    },
    { version: "1.0", error: { code: "INTEGRITY_ERROR", surfaceId: "s", message: "Invalid surface" } },
  ];
  for (const message of outgoing) assert.equal(v.renderer(message), true, JSON.stringify(v.renderer.errors));
  const session = sessionCatalogDefinition();
  assert.equal(v.catalog(session), true, JSON.stringify(v.catalog.errors));
  assert.equal(
    v.capabilities({ "1.0": { supportedCatalogIds: [BASIC_CATALOG_ID], inlineCatalogs: [session] } }),
    true,
    JSON.stringify(v.capabilities.errors),
  );
  assert.equal(v.model({ version: "1.0", surfaces: { s: { name: "Ada" } } }), true, JSON.stringify(v.model.errors));
});
