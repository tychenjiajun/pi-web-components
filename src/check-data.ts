import type { JsonValue } from "./protocol.js";

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** Shallow, documented-as-advisory check of a data model against meta.dataSchema. */
export function checkData(schema: Record<string, unknown> | undefined, data: JsonValue): string[] {
  if (!schema) return [];
  if (typeof schema.type === "string" && !matchesType(schema.type, data)) return ["data must be " + schema.type];
  if (!isRecord(data)) return [];
  const problems: string[] = [];
  const properties = isRecord(schema.properties) ? schema.properties : {};
  const required = Array.isArray(schema.required)
    ? schema.required.filter((key): key is string => typeof key === "string")
    : [];
  for (const key of required)
    if (!Object.hasOwn(data, key)) problems.push('data is missing required field "' + key + '"');
  for (const [key, spec] of Object.entries(properties)) {
    if (!Object.hasOwn(data, key) || !isRecord(spec) || typeof spec.type !== "string") continue;
    if (!matchesType(spec.type, data[key])) problems.push("data." + key + " must be " + spec.type);
  }
  return problems;
}

function matchesType(expected: string, value: unknown): boolean {
  switch (expected) {
    case "array":
      return Array.isArray(value);
    case "object":
      return isRecord(value);
    case "integer":
      return typeof value === "number" && Number.isInteger(value);
    case "number":
      return typeof value === "number" && Number.isFinite(value);
    case "string":
      return typeof value === "string";
    case "boolean":
      return typeof value === "boolean";
    case "null":
      return value === null;
    default:
      return true;
  }
}
