import { readdir, readFile, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { MAX_HTML_BYTES, MAX_RESULT_BYTES, parseSubmission, type JsonValue } from "./protocol.js";
import { checkData } from "./check-data.js";
export { checkData };

export const COMPONENT_FILE = "component.html";
export const META_FILE = "meta.json";
export const REGISTRY_DIR = "web-components";
export const MAX_META_BYTES = 64 * 1024;
export const NAME_PATTERN = /^[a-z][a-z0-9-]{0,63}$/;

export type ComponentSource = "path" | "project" | "global";

export interface ComponentMeta {
  name: string;
  title: string;
  description: string;
  tags: string[];
  /** Extra dependencies pinned by hand; nested custom elements resolve on their own. */
  uses: string[];
  /** When false, only `uses` is bundled and nested custom elements are left alone. */
  autoUses?: boolean;
  defaultData?: JsonValue;
  dataSchema?: Record<string, unknown>;
  a11y?: string;
  version?: number;
}

export interface ComponentDefinition {
  name: string;
  /** Absolute directory, or the file's directory for single-file components. */
  dir: string;
  file: string;
  source: ComponentSource;
  meta: ComponentMeta;
  html: string;
  /** Every component bundled into `html`, in bundle order (children first). */
  dependencies: string[];
  /** Custom-element tags referenced but neither defined nor installed. */
  warnings: string[];
}

export interface ComponentListing {
  name: string;
  title: string;
  description: string;
  tags: string[];
  source: ComponentSource;
  dir: string;
  uses: string[];
  data: { fields: string[]; required: string[]; hasDefault: boolean } | null;
  a11y?: string;
  /** Referenced custom elements that are neither defined here nor installed. */
  warnings?: string[];
}

export interface RegistryListing {
  components: ComponentListing[];
  errors: { source: ComponentSource; dir: string; message: string }[];
  roots: { source: ComponentSource; dir: string }[];
}

export interface RegistryOptions {
  cwd: string;
  /** Overrides the home directory used for the global registry (tests). */
  home?: string;
}

export class ComponentError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "ComponentError";
  }
}

export interface ContractViolation {
  code: string;
  line: number;
  message: string;
}

/** Filesystem registries searched for a component name, nearest first. */
export async function projectRegistries(cwd: string): Promise<string[]> {
  const found: string[] = [];
  let dir = resolve(cwd);
  for (;;) {
    const candidate = join(dir, ".pi", REGISTRY_DIR);
    if (await isDirectory(candidate)) found.push(candidate);
    const parent = dirname(dir);
    if (parent === dir) return found;
    dir = parent;
  }
}

export function globalRegistry(options: RegistryOptions): string {
  const configured = process.env.PI_WEB_COMPONENTS_HOME?.trim();
  if (configured) return resolve(configured);
  return join(options.home ?? homedir(), ".pi", REGISTRY_DIR);
}

/** Every registry in resolution order: project ancestors, then the global one. */
export async function registries(options: RegistryOptions): Promise<{ source: ComponentSource; dir: string }[]> {
  const global = { source: "global" as const, dir: globalRegistry(options) };
  const seen = new Set([resolve(global.dir)]);
  const roots: { source: ComponentSource; dir: string }[] = [];
  for (const dir of await projectRegistries(options.cwd)) {
    const key = resolve(dir);
    if (seen.has(key)) continue;
    seen.add(key);
    roots.push({ source: "project", dir });
  }
  roots.push(global);
  return roots;
}

export async function listComponents(options: RegistryOptions): Promise<RegistryListing> {
  const roots = await registries(options);
  const components: ComponentListing[] = [];
  const errors: RegistryListing["errors"] = [];
  const claimed = new Set<string>();
  for (const root of roots) {
    for (const entry of await registryEntries(root.dir)) {
      try {
        const definition =
          entry.kind === "dir"
            ? await loadComponent(entry.path, root.source, options)
            : await loadHtmlFile(entry.path, root.source, options);
        if (claimed.has(definition.name)) continue; // nearer registries shadow farther ones
        claimed.add(definition.name);
        components.push(summarize(definition));
      } catch (error) {
        // A directory with neither component.html nor meta.json is simply not a component.
        if (entry.kind === "dir" && !entry.looksLikeComponent) continue;
        errors.push({ source: root.source, dir: entry.path, message: errorMessage(error) });
      }
    }
  }
  components.sort((a, b) => a.name.localeCompare(b.name));
  return { components, errors, roots };
}

interface RegistryEntry {
  kind: "dir" | "file";
  path: string;
  looksLikeComponent?: boolean;
}

async function registryEntries(root: string): Promise<RegistryEntry[]> {
  let names;
  try {
    names = await readdir(root, { withFileTypes: true });
  } catch {
    return [];
  }
  const entries: RegistryEntry[] = [];
  for (const entry of names) {
    if (entry.name.startsWith(".")) continue;
    if (entry.isDirectory() && NAME_PATTERN.test(entry.name)) {
      entries.push({
        kind: "dir",
        path: join(root, entry.name),
        looksLikeComponent:
          (await hasFile(join(root, entry.name, COMPONENT_FILE))) || (await hasFile(join(root, entry.name, META_FILE))),
      });
    } else if (entry.isFile() && /\.html?$/i.test(entry.name)) {
      entries.push({ kind: "file", path: join(root, entry.name) });
    }
  }
  return entries;
}

/** Resolve a component by name, by `project:`/`global:`/`path:` reference, or by filesystem path. */
interface Target {
  kind: "dir" | "file";
  path: string;
  source: ComponentSource;
}
interface RawComponent {
  name: string;
  file: string;
  html: string;
  meta: ComponentMeta;
}
interface Bundle {
  loaded: Map<string, ComponentDefinition>;
  parts: string[];
  tags: Map<string, string>;
  stack: string[];
  dependencies: string[];
  warnings: string[];
  /** Memo of tag → installed component, so one load scans each registry once. */
  lookups: Map<string, Target | undefined>;
  roots?: { source: ComponentSource; dir: string }[];
}

export async function resolveComponent(reference: string, options: RegistryOptions): Promise<ComponentDefinition> {
  return loadTarget(await resolveReference(reference, options, options.cwd), options);
}

async function resolveReference(
  reference: string,
  options: RegistryOptions | undefined,
  baseDir: string,
): Promise<Target> {
  const ref = reference.trim();
  if (!ref) throw new ComponentError("INVALID_ARGUMENTS", "component must be a component name or a path.");
  const namespaced = /^(project|global|path):(.+)$/.exec(ref);
  if (namespaced) {
    const kind = namespaced[1]!;
    const rest = namespaced[2]!.trim();
    if (!rest)
      throw new ComponentError("INVALID_ARGUMENTS", 'component reference is missing a value after "' + kind + ':".');
    if (kind === "path") return pathTarget(rest, options, baseDir);
    if (!options)
      throw new ComponentError("INVALID_COMPONENT", 'Named components need a registry to resolve "' + rest + '".');
    const root = kind === "project" ? (await projectRegistries(options.cwd))[0] : globalRegistry(options);
    if (!root)
      throw new ComponentError(
        "UNKNOWN_COMPONENT",
        "No project " + REGISTRY_DIR + " directory was found above " + options.cwd + ".",
      );
    const found = await findNamed(root, rest);
    if (!found) throw new ComponentError("UNKNOWN_COMPONENT", 'No component named "' + rest + '" in ' + root + ".");
    return { kind: found.source, path: found.path, source: kind === "project" ? "project" : "global" };
  }
  if (looksLikePath(ref)) return pathTarget(ref, options, baseDir);
  if (!NAME_PATTERN.test(ref)) {
    throw new ComponentError(
      "INVALID_ARGUMENTS",
      'Component names use lowercase letters, digits and hyphens, like "rating-form". Got "' + ref + '".',
    );
  }
  if (!options)
    throw new ComponentError("INVALID_COMPONENT", 'Named components need a registry to resolve "' + ref + '".');
  for (const root of await registries(options)) {
    const found = await findNamed(root.dir, ref);
    if (found) return { kind: found.source, path: found.path, source: root.source };
  }
  throw new ComponentError(
    "UNKNOWN_COMPONENT",
    'No component named "' + ref + '". Call list_web_components to see the installed names.',
  );
}

async function pathTarget(reference: string, options: RegistryOptions | undefined, baseDir: string): Promise<Target> {
  const home = options?.home ?? homedir();
  const expanded = reference === "~" ? home : reference.startsWith("~/") ? join(home, reference.slice(2)) : reference;
  const target = isAbsolute(expanded) ? expanded : resolve(baseDir, expanded);
  const info = await stat(target).catch(() => undefined);
  if (!info) throw new ComponentError("UNKNOWN_COMPONENT", "No component at " + target + ".");
  if (info.isDirectory()) return { kind: "dir", path: target, source: "path" };
  if (info.isFile() && /\.html?$/i.test(target)) return { kind: "file", path: target, source: "path" };
  throw new ComponentError("INVALID_COMPONENT", target + " is neither a component directory nor an .html file.");
}

async function findNamed(root: string, name: string): Promise<{ source: "file" | "dir"; path: string } | undefined> {
  const dir = join(root, name);
  // A directory only shadows the sibling <name>.html when it actually looks
  // like a component; otherwise fall through to the file.
  if ((await isDirectory(dir)) && ((await hasFile(join(dir, COMPONENT_FILE))) || (await hasFile(join(dir, META_FILE)))))
    return { source: "dir", path: dir };
  const file = join(root, name + ".html");
  if (await hasFile(file)) return { source: "file", path: file };
  return undefined;
}

function looksLikePath(ref: string): boolean {
  return (
    ref.startsWith("~") ||
    ref.startsWith("/") ||
    ref.startsWith(".") ||
    ref.includes("/") ||
    ref.includes("\\") ||
    /\.html?$/i.test(ref)
  );
}

/**
 * Load one component plus, recursively, everything declared in its meta.json
 * `uses`. Composed documents keep the parent's markup last, so every child
 * definition is registered before the parent connects.
 */
async function loadTarget(target: Target, options?: RegistryOptions): Promise<ComponentDefinition> {
  const bundle: Bundle = {
    loaded: new Map(),
    parts: [],
    tags: new Map(),
    stack: [],
    dependencies: [],
    warnings: [],
    lookups: new Map(),
  };
  const root = await collect(target, options, bundle);
  return finish(
    {
      ...root,
      html: bundle.parts.length > 1 ? bundle.parts.join("\n") : root.html,
      dependencies: [...bundle.dependencies],
      warnings: [...new Set(bundle.warnings)],
    },
    bundle.parts.length > 1,
    target.kind === "dir",
  );
}

async function collect(
  target: Target,
  options: RegistryOptions | undefined,
  bundle: Bundle,
): Promise<ComponentDefinition> {
  const key = resolve(target.path);
  const cycleAt = bundle.stack.indexOf(key);
  if (cycleAt >= 0) {
    const chain = [...bundle.stack.slice(cycleAt), key].map((path) => basename(path));
    throw new ComponentError("CYCLIC_COMPONENT", "Component composition cycle: " + chain.join(" → ") + ".");
  }
  const cached = bundle.loaded.get(key);
  if (cached) return cached;
  const raw = await readTarget(target);
  const isRoot = bundle.stack.length === 0;
  const defines = definedTags(raw.html);
  const definition: ComponentDefinition = {
    name: raw.meta.name || raw.name,
    dir: dirname(raw.file),
    file: raw.file,
    source: target.source,
    meta: raw.meta,
    html: raw.html,
    dependencies: [],
    warnings: [],
  };
  bundle.stack.push(key);
  for (const use of raw.meta.uses) {
    const dependency = await resolveReference(use, options, definition.dir);
    await collect(dependency, options, bundle);
  }
  // Nested custom elements are dependencies too: resolve anything this file uses
  // but does not define itself, so composition needs no declaration.
  if (raw.meta.autoUses !== false && options) {
    for (const tag of usedTags(raw.html)) {
      if (defines.includes(tag) || bundle.tags.has(tag)) continue;
      const found = await findInstalled(tag, options, bundle);
      // A component usually mentions its own tag (demo markup, shadow template,
      // createElement); that is not a dependency and must not look like a cycle.
      if (found && resolve(found.path) !== key) await collect(found, options, bundle);
      else if (!found)
        bundle.warnings.push(basename(raw.file) + ": <" + tag + "> is neither defined here nor installed");
    }
  }
  bundle.stack.pop();
  for (const tag of defines) {
    const owner = bundle.tags.get(tag);
    if (owner)
      throw new ComponentError(
        "DUPLICATE_TAG",
        raw.file + " and " + owner + " both define <" + tag + ">; rename one of them.",
      );
    bundle.tags.set(tag, raw.file);
  }
  if (!isRoot) bundle.dependencies.push(definition.name);
  bundle.parts.push(raw.html);
  bundle.loaded.set(key, definition);
  return definition;
}

/** Resolve a custom-element tag against the registries, nearest first. */
async function findInstalled(tag: string, options: RegistryOptions, bundle: Bundle): Promise<Target | undefined> {
  if (bundle.lookups.has(tag)) return bundle.lookups.get(tag);
  const roots = bundle.roots ?? (bundle.roots = await registries(options));
  let target: Target | undefined;
  for (const root of roots) {
    const found = await findNamed(root.dir, tag);
    if (found) {
      target = { kind: found.source, path: found.path, source: root.source };
      break;
    }
  }
  bundle.lookups.set(tag, target);
  return target;
}

const USE_TAG = /<([a-z][a-z0-9]*-[a-z0-9-]*)/g;
const USE_CREATE = /createElement(?:NS)?\(\s*["'`]([a-z][a-z0-9]*-[a-z0-9-]*)["'`]/g;

/** Custom-element tags a document mentions in markup or via createElement(). */
function usedTags(html: string): string[] {
  const source = html.replace(/<!--[\s\S]*?-->/g, "");
  const tags = new Set<string>();
  for (const match of source.matchAll(USE_TAG)) tags.add(match[1]!);
  for (const match of source.matchAll(USE_CREATE)) tags.add(match[1]!);
  return [...tags];
}

async function readTarget(target: Target): Promise<RawComponent> {
  if (target.kind === "file") {
    const html = await readFile(target.path, "utf8");
    const raw = basename(target.path).replace(/\.html?$/i, "");
    const name = (
      raw
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "") || "component"
    ).slice(0, 64);
    return {
      name,
      file: target.path,
      html,
      meta: { name, title: humanize(name), description: "", tags: [], uses: [] },
    };
  }
  const file = join(target.path, COMPONENT_FILE);
  let html: string;
  try {
    html = await readFile(file, "utf8");
  } catch {
    throw new ComponentError("INVALID_COMPONENT", target.path + " has no " + COMPONENT_FILE + ".");
  }
  const meta = await readMeta(target.path);
  return { name: meta.name, file, html, meta };
}

/** Public: load a component directory, including its composition. */
export async function loadComponent(
  dir: string,
  source: ComponentSource,
  options?: RegistryOptions,
): Promise<ComponentDefinition> {
  return loadTarget({ kind: "dir", path: dir, source }, options);
}

/** Public: load a standalone .html file. */
export async function loadHtmlFile(
  file: string,
  source: ComponentSource,
  options?: RegistryOptions,
): Promise<ComponentDefinition> {
  return loadTarget({ kind: "file", path: file, source }, options);
}

function definedTags(html: string): string[] {
  const tags = new Set<string>();
  for (const match of html.matchAll(/customElements\.define\(\s*["'`]([a-z][a-z0-9-]*)["'`]/g)) tags.add(match[1]!);
  return [...tags];
}

function finish(definition: ComponentDefinition, composed = false, strict = false): ComponentDefinition {
  if (!definition.html.trim()) throw new ComponentError("INVALID_COMPONENT", definition.file + " is empty.");
  if (Buffer.byteLength(definition.html, "utf8") > MAX_HTML_BYTES) {
    throw new ComponentError(
      "TOO_LARGE",
      definition.file + " exceeds the 256 KiB HTML limit. The injected model and metadata share that budget.",
    );
  }
  const violations = lintHtml(definition.html);
  if (violations.length) {
    const first = violations[0]!;
    const extra = violations.length > 1 ? " (+" + (violations.length - 1) + " more contract violations)" : "";
    const where = composed ? "composed bundle line " + first.line : COMPONENT_FILE + ":" + first.line;
    throw new ContractViolationError(first.code, where + ": " + first.message + extra, violations);
  }
  // A directory component is the normative component.html form: it must call
  // customElements.define and own at most one literal element. A runtime-computed
  // name is allowed (the static scan cannot see it). Standalone .html files are
  // ad-hoc and may be plain markup.
  if (strict && !composed) {
    const defines = definedTags(definition.html);
    const defineCalls = definition.html.match(/customElements\.define\s*\(/g)?.length ?? 0;
    if (defineCalls === 0) {
      throw new ComponentError(
        "INVALID_COMPONENT",
        definition.file + " must call customElements.define(...) once; found none.",
      );
    }
    if (defines.length > 1) {
      throw new ComponentError(
        "INVALID_COMPONENT",
        definition.file + " defines more than one custom element; a component owns exactly one.",
      );
    }
    const tag = defines[0];
    // A name computed at runtime is invisible to the static scan; it is allowed
    // here (and already supported by dependency discovery), but a literal name
    // must be a valid hyphenated custom-element name.
    if (tag && (!NAME_PATTERN.test(tag) || !tag.includes("-"))) {
      throw new ComponentError(
        "INVALID_COMPONENT",
        definition.file +
          " defines <" +
          tag +
          ">; custom-element names must be lowercase, hyphenated and match " +
          NAME_PATTERN +
          ".",
      );
    }
  }
  // The bridge carries the data model and the full meta (including dataSchema and
  // defaultData), so validate the combined default presentation instead of
  // assuming a fixed reserve. Caller-supplied data is checked again when composed.
  try {
    composeComponentHtml(definition.html, {
      component: definition.name,
      source: definition.source,
      title: definition.meta.title,
      model: definition.meta.defaultData ?? null,
      meta: definition.meta,
    });
  } catch (error) {
    if (error instanceof ComponentError && error.code === "TOO_LARGE") {
      throw new ComponentError("TOO_LARGE", definition.file + ": " + error.message);
    }
    throw error;
  }
  return definition;
}

export class ContractViolationError extends ComponentError {
  constructor(
    code: string,
    message: string,
    readonly violations: ContractViolation[],
  ) {
    super(code, message);
  }
}

async function readMeta(dir: string): Promise<ComponentMeta> {
  const name = basename(dir);
  let raw: string;
  try {
    raw = await readFile(join(dir, META_FILE), "utf8");
  } catch {
    return { name, title: humanize(name), description: "", tags: [], uses: [] };
  }
  if (Buffer.byteLength(raw, "utf8") > MAX_META_BYTES)
    throw new ComponentError("INVALID_META", META_FILE + " exceeds 64 KiB.");
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new ComponentError("INVALID_META", META_FILE + " is not valid JSON: " + errorMessage(error));
  }
  if (!isRecord(parsed)) throw new ComponentError("INVALID_META", META_FILE + " must contain a JSON object.");
  const meta = parsed as Record<string, unknown>;
  const claimed = meta.name ?? name;
  if (typeof claimed !== "string" || !NAME_PATTERN.test(claimed)) {
    throw new ComponentError(
      "INVALID_META",
      'meta.json: "name" must be lowercase letters, digits and hyphens, like "rating-form".',
    );
  }
  if (claimed !== name && NAME_PATTERN.test(name)) {
    throw new ComponentError(
      "INVALID_META",
      'meta.json: "name" is "' +
        claimed +
        '" but the directory is "' +
        name +
        '". A component is resolved by its directory name, so they must match.',
    );
  }
  const title = meta.title ?? humanize(claimed);
  if (typeof title !== "string" || !title.trim() || title.length > 120)
    throw new ComponentError("INVALID_META", 'meta.json: "title" must be 1–120 characters.');
  if (meta.description !== undefined && typeof meta.description !== "string")
    throw new ComponentError("INVALID_META", 'meta.json: "description" must be a string.');
  const description = typeof meta.description === "string" ? meta.description.trim().slice(0, 300) : "";
  const tags = Array.isArray(meta.tags)
    ? meta.tags
        .filter((tag): tag is string => typeof tag === "string")
        .slice(0, 8)
        .map((tag) => tag.slice(0, 24))
    : [];
  let uses: string[] = [];
  if (meta.uses !== undefined) {
    if (
      !Array.isArray(meta.uses) ||
      meta.uses.length > 16 ||
      meta.uses.some((use) => typeof use !== "string" || !use.trim() || use.length > 256)
    ) {
      throw new ComponentError(
        "INVALID_META",
        'meta.json: "uses" must be an array of up to 16 component names or paths.',
      );
    }
    uses = meta.uses.map((use) => (use as string).trim());
  }
  if (meta.dataSchema !== undefined && !isRecord(meta.dataSchema))
    throw new ComponentError("INVALID_META", 'meta.json: "dataSchema" must be a JSON Schema object.');
  if (meta.autoUses !== undefined && typeof meta.autoUses !== "boolean")
    throw new ComponentError("INVALID_META", 'meta.json: "autoUses" must be a boolean.');
  if (meta.a11y !== undefined && typeof meta.a11y !== "string")
    throw new ComponentError("INVALID_META", 'meta.json: "a11y" must be a string.');
  const dataSchema = meta.dataSchema as Record<string, unknown> | undefined;
  let defaultData: JsonValue | undefined;
  if (meta.defaultData !== undefined) {
    defaultData = normalizeJson(meta.defaultData, "meta.json: defaultData");
    const problems = checkData(dataSchema, defaultData);
    if (problems.length)
      throw new ComponentError(
        "INVALID_DATA",
        "meta.json: defaultData does not match dataSchema: " + problems.join("; ") + ".",
      );
  }
  return {
    name: claimed,
    title: title.trim(),
    description,
    tags,
    uses,
    autoUses: meta.autoUses === false ? false : undefined,
    defaultData,
    dataSchema,
    a11y: typeof meta.a11y === "string" ? meta.a11y.slice(0, 500) : undefined,
    version: typeof meta.version === "number" ? meta.version : undefined,
  };
}

function summarize(definition: ComponentDefinition): ComponentListing {
  const schema = definition.meta.dataSchema;
  const properties = schema && isRecord(schema.properties) ? Object.keys(schema.properties) : [];
  const required =
    schema && Array.isArray(schema.required)
      ? schema.required.filter((key): key is string => typeof key === "string")
      : [];
  return {
    name: definition.name,
    title: definition.meta.title,
    description: definition.meta.description,
    tags: definition.meta.tags,
    source: definition.source,
    dir: definition.dir,
    uses: definition.dependencies.length ? definition.dependencies : definition.meta.uses,
    data:
      properties.length || required.length
        ? { fields: properties, required, hasDefault: definition.meta.defaultData !== undefined }
        : null,
    a11y: definition.meta.a11y,
    ...(definition.warnings.length ? { warnings: definition.warnings } : {}),
  };
}

/** Reject anything that is not a bounded, finite JSON value. */
export function normalizeJson(value: unknown, label = "data"): JsonValue {
  let payload: string;
  try {
    payload = JSON.stringify(value);
  } catch (error) {
    throw new ComponentError("INVALID_DATA", label + " must be JSON: " + errorMessage(error));
  }
  if (typeof payload !== "string") throw new ComponentError("INVALID_DATA", label + " must be a JSON value.");
  try {
    return parseSubmission(payload);
  } catch {
    throw new ComponentError(
      "INVALID_DATA",
      label + " must be JSON no larger than " + MAX_RESULT_BYTES / 1024 + " KiB with at most 32 levels of nesting.",
    );
  }
}

export interface Injection {
  component: string;
  source: ComponentSource | "inline" | "session";
  title: string;
  model: JsonValue;
  meta: ComponentMeta | null;
}

/**
 * Prefix the component with the model bridge. The renderer prepends its own CSP
 * and submit adapter before this, so the bridge runs before any component script.
 */
export function composeComponentHtml(html: string, injection: Injection): string {
  const bridge =
    "<script>(()=>{const pi=" +
    jsonLiteral(injection) +
    ";window.pi=Object.freeze(pi);" +
    'document.addEventListener("DOMContentLoaded",()=>document.dispatchEvent(new CustomEvent("pi:data",{detail:pi.model,bubbles:true})),{once:true});' +
    "})()</script>";
  const composed = bridge + html;
  const bytes = Buffer.byteLength(composed, "utf8");
  if (bytes > MAX_HTML_BYTES) {
    throw new ComponentError(
      "TOO_LARGE",
      "The component HTML plus its injected model and metadata is " +
        Math.ceil(bytes / 1024) +
        " KiB; the combined limit is 256 KiB. Reduce the HTML, the data model, or meta.json (dataSchema/defaultData).",
    );
  }
  return composed;
}

function jsonLiteral(value: unknown): string {
  const payload = JSON.stringify(value);
  if (typeof payload !== "string") return "null";
  return payload
    .replace(/</g, "\\u003c")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

const LINT_RULES: { code: string; pattern: RegExp; message: string }[] = [
  {
    code: "REMOTE_RESOURCE",
    pattern: /\b(?:src|href)\s*=\s*["']?\s*(?:https?:)?\/\//i,
    message: "remote resources are blocked; inline the asset as a data: or blob: URL",
  },
  {
    code: "REMOTE_RESOURCE",
    pattern: /url\(\s*["']?\s*(?:https?:)?\/\//i,
    message: "remote resources are blocked; inline the asset as a data: or blob: URL",
  },
  {
    code: "REMOTE_RESOURCE",
    pattern: /@import\s+(?:url\()?\s*["']?\s*(?:https?:)?\/\//i,
    message: "remote stylesheets are blocked; inline the CSS",
  },
  {
    code: "RESTRICTED_API",
    pattern: /\b(?:fetch|XMLHttpRequest|WebSocket|EventSource)\s*\(/,
    message: "network APIs are blocked; the component must be self-contained",
  },
  {
    code: "RESTRICTED_API",
    pattern: /\beval\s*\(|\bnew\s+Function\s*\(|\bnew\s+Worker\s*\(|\bimport\s*\(/,
    message: "eval, new Function, workers and dynamic import are blocked",
  },
  {
    code: "NESTED_FRAME",
    pattern: /<\s*(?:iframe|frame|frameset|object|embed|base)\b/i,
    message: "nested frames, plugins and <base> are blocked",
  },
  {
    code: "FORM_NAVIGATION",
    pattern: /<\s*form\b[^>]*\baction\s*=/i,
    message: "form navigation is blocked; handle submit in JavaScript and call preventDefault()",
  },
];

/** High-confidence checks for the documented sandbox restrictions. */
export function lintHtml(html: string): ContractViolation[] {
  const violations: ContractViolation[] = [];
  for (const rule of LINT_RULES) {
    const match = rule.pattern.exec(html);
    if (match) violations.push({ code: rule.code, line: lineOf(html, match.index), message: rule.message });
  }
  return violations;
}

function lineOf(html: string, index: number): number {
  let line = 1;
  for (let i = 0; i < index; i++) if (html.charCodeAt(i) === 10) line++;
  return line;
}

export function humanize(name: string): string {
  return (
    name
      .split(/[-_.\s]+/)
      .filter(Boolean)
      .map((word) => word[0]?.toUpperCase() + word.slice(1))
      .join(" ") || "Web Component"
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
async function hasFile(path: string): Promise<boolean> {
  return (await stat(path).catch(() => undefined))?.isFile() ?? false;
}
async function isDirectory(path: string): Promise<boolean> {
  return (await stat(path).catch(() => undefined))?.isDirectory() ?? false;
}
function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
