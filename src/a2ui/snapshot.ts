import { AgentToRendererMessageSchema } from "@a2ui/web_core/v1_0";
import { normalizeJson, ComponentError } from "../components.js";
import { MAX_HTML_BYTES, type JsonValue, type Presentation } from "../protocol.js";
import type { SessionComponents } from "../session-components.js";
import { SESSION_CATALOG_ID } from "./catalog.js";
export { SESSION_CATALOG_ID } from "./catalog.js";

export const BASIC_CATALOG_ID = "https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json";

/** SessionWidget.name is deliberately static: it selects an installed implementation. */
export function sessionWidgetNames(messages: JsonValue[], defaultCatalogId?: string): string[] {
  const names = new Set<string>();
  for (const message of messages) {
    if (!message || typeof message !== "object" || Array.isArray(message)) continue;
    const create = message.createSurface;
    if (create && typeof create === "object" && !Array.isArray(create) && typeof create.catalogId === "string")
      defaultCatalogId = create.catalogId;
  }
  for (const message of messages) {
    if (!message || typeof message !== "object" || Array.isArray(message)) continue;
    for (const kind of ["createSurface", "updateComponents"]) {
      const body = message[kind];
      if (!body || typeof body !== "object" || Array.isArray(body) || !Array.isArray(body.components)) continue;
      for (const component of body.components) {
        if (
          !component ||
          typeof component !== "object" ||
          Array.isArray(component) ||
          component.component !== "SessionWidget"
        )
          continue;
        if ((component["@catalogId"] ?? defaultCatalogId) !== SESSION_CATALOG_ID || typeof component.name !== "string")
          throw new ComponentError(
            "INVALID_A2UI",
            "SessionWidget needs a static name and session catalog " + SESSION_CATALOG_ID + ".",
          );
        names.add(component.name);
      }
    }
  }
  return [...names];
}

export function a2uiUpdates(surfaceId: string, messages: unknown): JsonValue[] {
  const json = normalizeJson(messages, "messages");
  if (!Array.isArray(json) || !json.length || json.length > 128)
    throw new ComponentError("INVALID_ARGUMENTS", "messages must be an array of 1–128 A2UI messages.");
  for (const [index, message] of json.entries()) {
    if (!message || typeof message !== "object" || Array.isArray(message))
      throw new ComponentError("INVALID_A2UI", `messages[${index}] must be an A2UI message object.`);
    const keys = Object.keys(message).filter((key) => key !== "version");
    if (
      message.version !== "1.0" ||
      keys.length !== 1 ||
      ![
        "updateComponents",
        "updateDataModel",
        "deleteSurface",
        "callRendererFunction",
        "agentFunctionResponse",
      ].includes(keys[0]!)
    )
      throw new ComponentError("UNSUPPORTED_A2UI", `messages[${index}] is not a supported v1.0 update.`);
    const parsed = AgentToRendererMessageSchema.safeParse(message);
    if (!parsed.success)
      throw new ComponentError(
        "INVALID_A2UI",
        `messages[${index}]: ${parsed.error.issues[0]?.message ?? "invalid message"}.`,
      );
    const payload = message[keys[0]!];
    if (!payload || typeof payload !== "object" || Array.isArray(payload))
      throw new ComponentError("INVALID_A2UI", `messages[${index}] has an invalid payload.`);
    if (typeof payload.surfaceId === "string" && payload.surfaceId !== surfaceId)
      throw new ComponentError("INVALID_A2UI", `messages[${index}] targets another surface.`);
    if (keys[0] === "deleteSurface" && index !== json.length - 1)
      throw new ComponentError("INVALID_A2UI", "deleteSurface must be the final message.");
  }
  return json;
}

/** Build a one-shot A2UI surface using the official v1 wire schema. */
export function a2uiSnapshot(title: string, messages: unknown, session?: SessionComponents): Presentation {
  if (typeof title !== "string" || !title.trim() || title.length > 120)
    throw new ComponentError("INVALID_ARGUMENTS", "title must be 1–120 characters.");
  const json = normalizeJson(messages, "messages");
  if (!Array.isArray(json) || !json.length || json.length > 128)
    throw new ComponentError("INVALID_ARGUMENTS", "messages must be an array of 1–128 A2UI messages.");
  let surfaceId: string | undefined;
  for (const [index, message] of json.entries()) {
    if (!message || typeof message !== "object" || Array.isArray(message))
      throw new ComponentError("INVALID_A2UI", `messages[${index}] must be an A2UI message object.`);
    const keys = Object.keys(message).filter((key) => key !== "version");
    if (
      message.version !== "1.0" ||
      keys.length !== 1 ||
      !["createSurface", "updateComponents", "updateDataModel"].includes(keys[0]!)
    ) {
      throw new ComponentError(
        "UNSUPPORTED_A2UI",
        `messages[${index}] must contain version 1.0 and one supported createSurface, updateComponents or updateDataModel message.`,
      );
    }
    const parsed = AgentToRendererMessageSchema.safeParse(message);
    if (!parsed.success)
      throw new ComponentError(
        "INVALID_A2UI",
        `messages[${index}]: ${parsed.error.issues[0]?.message ?? "invalid message"}.`,
      );
    const type = keys[0]!;
    const payload = message[type];
    if (!payload || typeof payload !== "object" || Array.isArray(payload) || typeof payload.surfaceId !== "string")
      throw new ComponentError("INVALID_A2UI", `messages[${index}] needs a surfaceId.`);
    if (type === "createSurface") {
      if (surfaceId) throw new ComponentError("UNSUPPORTED_A2UI", "Only one surface is supported per snapshot.");
      if (
        payload.catalogId !== undefined &&
        payload.catalogId !== BASIC_CATALOG_ID &&
        payload.catalogId !== SESSION_CATALOG_ID
      )
        throw new ComponentError(
          "UNSUPPORTED_A2UI",
          "Supported catalogs are the A2UI v1.0 Basic Catalog and Pi session catalog.",
        );
      surfaceId = payload.surfaceId;
    } else if (!surfaceId || payload.surfaceId !== surfaceId) {
      throw new ComponentError("INVALID_A2UI", "Create the surface before updating it, and use the same surfaceId.");
    }
  }
  if (!surfaceId) throw new ComponentError("INVALID_A2UI", "A createSurface message is required.");
  const names = sessionWidgetNames(json);
  if (names.length && !session)
    throw new ComponentError("UNKNOWN_COMPONENT", "Session widgets require a live session registry.");
  const widgets = names.map((name) => session!.source(name));
  const config = JSON.stringify({ messages: json, surfaceId, widgets })
    .replace(/</g, "\\u003c")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
  const html = '<body><script type="application/json" id="pi-a2ui-config">' + config + "</script></body>";
  if (Buffer.byteLength(html, "utf8") > MAX_HTML_BYTES)
    throw new ComponentError("TOO_LARGE", "The A2UI surface and its session components exceed 256 KiB.");
  return { title: title.trim(), renderer: "a2ui-v1", html };
}
