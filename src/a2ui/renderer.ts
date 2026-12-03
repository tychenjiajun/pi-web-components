import { MessageProcessor } from "@a2ui/web_core/processing";
import { Catalog } from "@a2ui/web_core/catalog";
import { basicCatalog, setMarkdownRenderer } from "@a2ui/web_core/catalogs/basic/v1";
import { renderMarkdown } from "@a2ui/markdown-it";
import { A2uiLitElement, registerUniversalElement } from "@a2ui/web_core/universal";
import { html, unsafeStatic } from "lit/static-html.js";
import { nothing } from "lit";
import "@a2ui/lit";
import { SESSION_CATALOG_ID, sessionWidgetApi } from "./catalog.js";
import { checkData } from "../check-data.js";
import type { JsonValue } from "../protocol.js";
const configElement = document.getElementById("pi-a2ui-config");
if (!configElement?.textContent) throw new Error("Missing A2UI surface configuration.");
const config = JSON.parse(configElement.textContent) as {
  messages: Parameters<MessageProcessor["processMessages"]>[0];
  surfaceId: string;
  widgets: { name: string; html: string; dataSchema?: Record<string, unknown> }[];
};
const allowedWidgets = new Set(config.widgets.map((widget) => widget.name));
const widgetSchemas = new Map(config.widgets.map((widget) => [widget.name, widget.dataSchema]));

/** Adapts a generated element to the A2UI node and binding contract. */
class SessionWidget extends A2uiLitElement {
  static readonly tagName = "pi-a2ui-session-widget";
  private validationError = "";
  private lastModel: unknown;
  protected render() {
    const props = this.controller?.props as
      | { name?: string; model?: unknown; setModel?: (value: unknown) => void; action?: () => void }
      | undefined;
    if (
      !props?.name ||
      !allowedWidgets.has(props.name) ||
      !/^[a-z][a-z0-9-]*-[a-z0-9-]+$/.test(props.name) ||
      !customElements.get(props.name)
    )
      return nothing;
    const tag = unsafeStatic(props.name);
    if (props.model !== this.lastModel) {
      this.validationError = "";
      this.lastModel = props.model;
    }
    const schema = widgetSchemas.get(props.name);
    const currentError = this.validationError || checkData(schema, props.model as JsonValue).join("; ");
    const update = (event: Event) => {
      event.stopPropagation();
      const detail = (event as CustomEvent).detail as JsonValue;
      this.validationError = checkData(schema, detail).join("; ");
      props.setModel?.(detail);
      this.requestUpdate();
    };
    const submit = (event: Event) => {
      event.stopPropagation();
      const detail = (event as CustomEvent).detail as JsonValue;
      this.validationError = checkData(schema, detail).join("; ");
      if (this.validationError) {
        this.requestUpdate();
        return;
      }
      props.setModel?.(detail);
      props.action?.();
    };
    return html`<${tag} .model=${props.model} @pi:update=${update} @pi:submit=${submit}></${tag}
      >${currentError ? html`<div role="alert" style="color:#ffb4b4">${currentError}</div>` : nothing}`;
  }
}

async function installWidget(widget: {
  name: string;
  html: string;
  dataSchema?: Record<string, unknown>;
}): Promise<void> {
  const template = document.createElement("template");
  template.innerHTML = widget.html;
  for (const original of Array.from(template.content.querySelectorAll("script"))) {
    const type = original.getAttribute("type")?.toLowerCase() ?? "";
    if (type && type !== "module" && type !== "text/javascript" && type !== "application/javascript") continue;
    const script = document.createElement("script");
    for (const attr of Array.from(original.attributes)) script.setAttribute(attr.name, attr.value);
    script.textContent = original.textContent;
    if (script.src || type === "module") {
      await new Promise<void>((resolve, reject) => {
        script.onload = () => resolve();
        script.onerror = () => reject(new Error("Unable to load session component " + widget.name));
        document.head.append(script);
      });
    } else document.head.append(script);
  }
  if (!customElements.get(widget.name)) throw new Error("Session component did not define " + widget.name + ".");
}

async function start(): Promise<void> {
  setMarkdownRenderer(renderMarkdown);
  for (const widget of config.widgets) await installWidget(widget);
  basicCatalog.components.forEach((implementation) => registerUniversalElement(implementation));
  const sessionImplementation = { ...sessionWidgetApi, tagName: SessionWidget.tagName, element: SessionWidget };
  registerUniversalElement(sessionImplementation);
  const sessionCatalog = new Catalog(SESSION_CATALOG_ID, "1.0", [sessionImplementation]);
  const processor = new MessageProcessor([basicCatalog, sessionCatalog], undefined, {
    version: "1.0",
    unifiedOutbound: true,
    outboundListener: (message) => {
      const dataModel = processor.getRendererDataModel("1.0");
      window.dispatchEvent(
        new CustomEvent("pi:a2ui", {
          detail: dataModel ? { message, metadata: { a2uiRendererDataModel: dataModel } } : { message },
        }),
      );
    },
  });
  processor.processMessages(config.messages);
  const model = processor.getSurface(config.surfaceId);
  if (!model) throw new Error("A2UI surface was not created.");
  const surface = document.createElement("a2ui-surface") as HTMLElement & { surface: unknown };
  surface.surface = model;
  surface.style.cssText = "display:block;box-sizing:border-box;padding:12px;";
  document.body.append(surface);
  let requests = Promise.resolve();
  window.addEventListener("message", (event) => {
    if (event.source !== parent || !event.data || !Number.isSafeInteger(event.data.id)) return;
    if (event.data.kind === "a2ui-query") {
      const id = event.data.id;
      requests = requests.then(() => {
        try {
          window.dispatchEvent(
            new CustomEvent("pi:a2ui-ack", { detail: { id, data: processor.getRendererDataModel("1.0") } }),
          );
        } catch (error) {
          window.dispatchEvent(
            new CustomEvent("pi:a2ui-ack", {
              detail: { id, error: error instanceof Error ? error.message : String(error) },
            }),
          );
        }
      });
      return;
    }
    if (event.data.kind !== "a2ui") return;
    const { id, messages, widgets } = event.data;
    requests = requests.then(async () => {
      try {
        if (widgets !== undefined) {
          if (!Array.isArray(widgets)) throw new Error("Invalid session widget registrations.");
          for (const widget of widgets as { name: string; html: string; dataSchema?: Record<string, unknown> }[]) {
            if (!allowedWidgets.has(widget.name)) {
              await installWidget(widget);
              allowedWidgets.add(widget.name);
              widgetSchemas.set(widget.name, widget.dataSchema);
            }
          }
        }
        // Synchronous processing schedules renderer RPC asynchronously. Waiting
        // for RPC completion here can deadlock an agentFunctionResponse that must
        // arrive through the same ordered channel.
        processor.processMessages(messages);
        surface.surface = processor.getSurface(config.surfaceId);
        window.dispatchEvent(new CustomEvent("pi:a2ui-ack", { detail: { id } }));
      } catch (error) {
        window.dispatchEvent(
          new CustomEvent("pi:a2ui-ack", {
            detail: { id, error: error instanceof Error ? error.message : String(error) },
          }),
        );
      }
    });
  });
  window.dispatchEvent(new Event("pi:a2ui-ready"));
}
void start().catch((error) => {
  setTimeout(() => {
    throw error;
  });
});
