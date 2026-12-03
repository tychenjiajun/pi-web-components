import { Catalog } from "@a2ui/web_core/catalog";
import { ActionSchema, DynamicValueSchema } from "@a2ui/web_core/v1_0";
import { z } from "zod";

export const SESSION_CATALOG_ID = "urn:pi:a2ui:session-components:v1";
/** Shared by the agent-facing catalog and the Web Component implementation. */
export const sessionWidgetApi = {
  name: "SessionWidget",
  schema: z.object({
    name: z.string().describe("Static name of a registered Pi session Web Component."),
    model: DynamicValueSchema.optional().describe("REF:#/$defs/DynamicValue"),
    action: ActionSchema.optional().describe("REF:#/$defs/Action"),
  }),
};
export function sessionCatalogDefinition(): Record<string, unknown> {
  return new Catalog(SESSION_CATALOG_ID, "1.0", [sessionWidgetApi]).toJson();
}
