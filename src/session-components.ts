import {
  ComponentError,
  ContractViolationError,
  NAME_PATTERN,
  checkData,
  composeComponentHtml,
  humanize,
  lintHtml,
  normalizeJson,
  type ComponentMeta,
} from "./components.js";
import { MAX_HTML_BYTES, type Presentation } from "./protocol.js";

const MAX_COMPONENTS = 32;
const MAX_SESSION_BYTES = 2 * 1024 * 1024;
const MAX_SCHEMA_BYTES = 64 * 1024;
const HTML_RESERVE = 4096;

export interface SessionComponentInput {
  name: string;
  html: string;
  title?: string;
  description?: string;
  dataSchema?: unknown;
  defaultData?: unknown;
}

interface SessionComponent {
  html: string;
  meta: ComponentMeta;
  bytes: number;
}

/** The registry itself is ephemeral; Pi may persist the tool-call arguments in session history. */
export class SessionComponents {
  private readonly components = new Map<string, SessionComponent>();
  private bytes = 0;

  register(input: SessionComponentInput): ComponentMeta {
    const { name, html } = input;
    if (typeof name !== "string" || !NAME_PATTERN.test(name) || !name.includes("-")) {
      throw new ComponentError(
        "INVALID_COMPONENT",
        "name must be a lowercase custom-element name containing a hyphen.",
      );
    }
    if (this.components.has(name))
      throw new ComponentError("DUPLICATE_COMPONENT", "session:" + name + " is already registered; use a new name.");
    if (this.components.size >= MAX_COMPONENTS)
      throw new ComponentError("TOO_LARGE", "The session component limit is 32.");
    if (typeof html !== "string" || !html.trim())
      throw new ComponentError("INVALID_COMPONENT", "html must be non-empty.");
    const bytes = Buffer.byteLength(html, "utf8");
    if (bytes > MAX_HTML_BYTES - HTML_RESERVE)
      throw new ComponentError("TOO_LARGE", "The component exceeds the 252 KiB limit.");
    if (this.bytes + bytes > MAX_SESSION_BYTES)
      throw new ComponentError("TOO_LARGE", "The session component storage limit is 2 MiB.");
    const tags = [...html.matchAll(/customElements\.define\(\s*["'`]([a-z][a-z0-9-]*)["'`]/g)].map((match) => match[1]);
    if (tags.length !== 1 || tags[0] !== name)
      throw new ComponentError("INVALID_COMPONENT", "html must define exactly one custom element named " + name + ".");
    const violations = lintHtml(html);
    if (violations.length) {
      const first = violations[0]!;
      throw new ContractViolationError(first.code, "html:" + first.line + ": " + first.message, violations);
    }
    const title = input.title === undefined ? humanize(name) : input.title;
    if (typeof title !== "string" || !title.trim() || title.length > 120)
      throw new ComponentError("INVALID_META", "title must be 1–120 characters.");
    if (input.description !== undefined && (typeof input.description !== "string" || input.description.length > 300))
      throw new ComponentError("INVALID_META", "description must be a string of at most 300 characters.");
    let schema: Record<string, unknown> | undefined;
    if (input.dataSchema !== undefined) {
      const value = normalizeJson(input.dataSchema, "dataSchema");
      if (!value || typeof value !== "object" || Array.isArray(value))
        throw new ComponentError("INVALID_META", "dataSchema must be a JSON Schema object.");
      if (Buffer.byteLength(JSON.stringify(value), "utf8") > MAX_SCHEMA_BYTES)
        throw new ComponentError("INVALID_META", "dataSchema exceeds 64 KiB.");
      schema = value;
    }
    const defaultData = input.defaultData === undefined ? undefined : normalizeJson(input.defaultData, "defaultData");
    if (defaultData !== undefined) {
      const errors = checkData(schema, defaultData);
      if (errors.length)
        throw new ComponentError("INVALID_DATA", "defaultData does not match dataSchema: " + errors.join("; ") + ".");
    }
    const meta: ComponentMeta = {
      name,
      title: title.trim(),
      description: (input.description ?? "").trim(),
      tags: [],
      uses: [],
      dataSchema: schema,
      defaultData,
    };
    try {
      composeComponentHtml(html, {
        component: name,
        source: "session",
        title: meta.title,
        model: meta.defaultData ?? null,
        meta,
      });
    } catch (error) {
      if (error instanceof ComponentError && error.code === "TOO_LARGE")
        throw new ComponentError(
          "TOO_LARGE",
          "The session component plus its injected default data exceeds the 256 KiB limit.",
        );
      throw error;
    }
    this.components.set(name, { html, meta, bytes });
    this.bytes += bytes;
    return meta;
  }

  list(): ComponentMeta[] {
    return [...this.components.values()].map((component) => component.meta);
  }

  source(name: string): { name: string; html: string; dataSchema?: Record<string, unknown> } {
    const component = this.components.get(name);
    if (!component) throw new ComponentError("UNKNOWN_COMPONENT", "No component registered as session:" + name + ".");
    return {
      name,
      html: component.html,
      ...(component.meta.dataSchema ? { dataSchema: component.meta.dataSchema } : {}),
    };
  }

  prepare(name: string, data?: unknown, title?: string): Presentation {
    const component = this.components.get(name);
    if (!component) throw new ComponentError("UNKNOWN_COMPONENT", "No component registered as session:" + name + ".");
    const model = data === undefined ? (component.meta.defaultData ?? null) : normalizeJson(data, "data");
    const errors = checkData(component.meta.dataSchema, model);
    if (errors.length)
      throw new ComponentError(
        "INVALID_DATA",
        "data does not match " + name + "'s dataSchema: " + errors.join("; ") + ".",
      );
    const resolvedTitle = title?.trim() || component.meta.title;
    return {
      title: resolvedTitle,
      html: composeComponentHtml(component.html, {
        component: name,
        source: "session",
        title: resolvedTitle,
        model,
        meta: component.meta,
      }),
    };
  }

  clear(): void {
    this.components.clear();
    this.bytes = 0;
  }
}
