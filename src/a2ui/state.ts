import { MessageProcessor } from "@a2ui/web_core/processing";
import { Catalog, type ComponentApi } from "@a2ui/web_core/catalog";
import { basicCatalog } from "@a2ui/web_core/catalogs/basic/v1";
import { normalizeJson, ComponentError } from "../components.js";
import type { JsonValue } from "../protocol.js";
import { SESSION_CATALOG_ID, sessionWidgetApi } from "./catalog.js";
import { AgentToRendererMessageSchema } from "@a2ui/web_core/v1_0";

/** Handle renderer RPC without a surface; no generated code or browser is run. */
export async function callGlobalRenderer(message: unknown): Promise<JsonValue> {
  const input = normalizeJson(message, "A2UI message");
  if (
    !input ||
    typeof input !== "object" ||
    Array.isArray(input) ||
    input.version !== "1.0" ||
    Object.keys(input).filter((key) => key !== "version").length !== 1 ||
    !input.callRendererFunction ||
    typeof input.callRendererFunction !== "object" ||
    Array.isArray(input.callRendererFunction) ||
    input.callRendererFunction.surfaceId !== undefined
  )
    throw new ComponentError("INVALID_A2UI", "Provide one v1.0 callRendererFunction without surfaceId.");
  const parsed = AgentToRendererMessageSchema.safeParse(input);
  if (!parsed.success)
    throw new ComponentError("INVALID_A2UI", parsed.error.issues[0]?.message ?? "Invalid renderer function request.");
  const sessionCatalog = new Catalog(SESSION_CATALOG_ID, "1.0", [sessionWidgetApi]);
  const processor = new MessageProcessor<ComponentApi>([basicCatalog, sessionCatalog], undefined, { version: "1.0" });
  try {
    const responses = await processor.processMessagesAsync([parsed.data]);
    if (responses.length !== 1) throw new ComponentError("INVALID_A2UI", "Renderer function produced no response.");
    return normalizeJson(responses[0], "A2UI renderer response");
  } finally {
    processor.dispose();
  }
}

/** Compact state-only messages using the official processor, without running UI code. */
export function compactA2uiState(messages: JsonValue[]): JsonValue[] {
  const first = messages[0];
  if (
    !first ||
    typeof first !== "object" ||
    Array.isArray(first) ||
    !first.createSurface ||
    typeof first.createSurface !== "object" ||
    Array.isArray(first.createSurface)
  )
    throw new ComponentError("INVALID_A2UI", "A createSurface message is required.");
  const original = first.createSurface;
  if (typeof original.surfaceId !== "string") throw new ComponentError("INVALID_A2UI", "A surfaceId is required.");
  const sessionCatalog = new Catalog(SESSION_CATALOG_ID, "1.0", [sessionWidgetApi]);
  const processor = new MessageProcessor<ComponentApi>([basicCatalog, sessionCatalog], undefined, { version: "1.0" });
  try {
    processor.processMessages(messages as Parameters<MessageProcessor["processMessages"]>[0]);
    const surface = processor.getSurface(original.surfaceId);
    if (!surface) throw new ComponentError("INVALID_A2UI", "Surface was not created.");
    const components = [...surface.componentsModel.values].map((component) => {
      const value = { ...component.componentTree };
      if (component.catalog.id !== surface.defaultCatalog?.id) value["@catalogId"] = component.catalog.id;
      return value;
    });
    const create: Record<string, unknown> = { surfaceId: original.surfaceId };
    if (original.catalogId !== undefined) create.catalogId = original.catalogId;
    if (original.sendDataModel !== undefined) create.sendDataModel = original.sendDataModel;
    if (original.metadata !== undefined) create.metadata = original.metadata;
    if (components.length) create.components = components;
    const model = surface.dataModel.get("/");
    if (model && typeof model === "object" && !Array.isArray(model)) create.dataModel = model;
    const result: unknown[] = [{ version: "1.0", createSurface: create }];
    if (model !== undefined && model !== null && (typeof model !== "object" || Array.isArray(model)))
      result.push({ version: "1.0", updateDataModel: { surfaceId: original.surfaceId, value: model } });
    return normalizeJson(result, "A2UI surface state") as JsonValue[];
  } finally {
    processor.dispose();
  }
}
