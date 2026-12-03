import { stripVTControlCharacters } from "node:util";

export const MAX_HTML_BYTES = 256 * 1024;
export const MAX_RESULT_BYTES = 64 * 1024;
export const MAX_RESULT_DEPTH = 32;

export type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue };

/** The tool never blocks: it renders the component and returns at once. */
export type InteractionResult = { status: "displayed" } | { status: "error"; message: string; code?: string };

/** What a mounted component reports back to the card manager. */
export type ComponentEvent =
  | { status: "message"; value: JsonValue }
  | { status: "submitted"; value: JsonValue }
  | { status: "closed" }
  | { status: "error"; message: string };

export interface Presentation {
  title: string;
  html: string;
  /** Internal renderer choice; never supplied by generated component HTML. */
  renderer?: "a2ui-v1";
}

export function terminalText(value: string): string {
  // oxlint-disable-next-line eslint/no-control-regex -- sanitizing terminal output, so control characters are the target
  return stripVTControlCharacters(value).replace(/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g, " ");
}

export function validatePresentation(input: Presentation): Presentation {
  if (typeof input.html !== "string" || !input.html.trim())
    throw new Error("html must be a non-empty self-contained HTML document or fragment.");
  if (Buffer.byteLength(input.html, "utf8") > MAX_HTML_BYTES) throw new Error("html exceeds the 256 KiB limit.");
  if (typeof input.title !== "string" || !input.title.trim() || input.title.length > 120)
    throw new Error("title must contain 1–120 characters.");
  if (input.renderer !== undefined && input.renderer !== "a2ui-v1") throw new Error("Unknown presentation renderer.");
  return {
    html: input.html,
    title: terminalText(input.title),
    ...(input.renderer ? { renderer: input.renderer } : {}),
  };
}

export function parseSubmission(payload: unknown): JsonValue {
  if (typeof payload !== "string" || Buffer.byteLength(payload, "utf8") > MAX_RESULT_BYTES) {
    throw new Error("Submission must be JSON no larger than 64 KiB.");
  }
  const value: unknown = JSON.parse(payload);
  const stack: Array<{ value: unknown; depth: number }> = [{ value, depth: 0 }];
  while (stack.length) {
    const item = stack.pop()!;
    if (item.depth > MAX_RESULT_DEPTH) throw new Error("Submission exceeds the maximum nesting depth of 32.");
    if (typeof item.value === "number" && !Number.isFinite(item.value))
      throw new Error("Submission numbers must be finite.");
    if (item.value !== null && typeof item.value === "object") {
      for (const child of Object.values(item.value)) stack.push({ value: child, depth: item.depth + 1 });
    }
  }
  return value as JsonValue;
}

export function errorMessage(error: unknown): string {
  return terminalText(error instanceof Error ? error.message : String(error)).slice(0, 2000);
}
