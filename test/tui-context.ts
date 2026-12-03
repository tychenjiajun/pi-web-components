// Synthetic preceding response/thinking text for the PTY layout gate. No model
// provider is involved; the main tool-row integration test uses Pi's real row.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { createAssistantMessageEventStream, type AssistantMessage, type ToolCall } from "@earendil-works/pi-ai";
export default function fixture(pi: ExtensionAPI) {
  // Deterministic provider: the PTY test must never call a real model or network.
  pi.registerProvider("offline-fixture", {
    baseUrl: "http://127.0.0.1",
    apiKey: "offline-fixture",
    api: "offline-fixture-api",
    models: [
      {
        id: "no-network",
        name: "Offline fixture",
        reasoning: false,
        input: ["text"],
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
        contextWindow: 8192,
        maxTokens: 128,
      },
    ],
    streamSimple(model, context) {
      const stream = createAssistantMessageEventStream();
      let index = -1,
        command = "";
      context.messages.forEach((message, i) => {
        if (message.role !== "user") return;
        const content = JSON.stringify(message.content);
        if (content.includes("MAKE_A2UI_JIT_FIXTURE")) {
          index = i;
          command = "jit";
        } else if (content.includes("MAKE_A2UI_FIXTURE")) {
          index = i;
          command = "basic";
        }
      });
      const later = context.messages.slice(index + 1);
      const didRegister = later.some(
        (message) => message.role === "toolResult" && message.toolName === "register_session_web_component",
      );
      const didPresent = later.some((message) => message.role === "toolResult" && message.toolName === "present_a2ui");
      let toolCall: ToolCall | undefined;
      if (index >= 0 && command === "jit" && !didRegister)
        toolCall = {
          type: "toolCall",
          id: "offline-jit-register",
          name: "register_session_web_component",
          arguments: {
            name: "jit-smoke",
            html: `<jit-smoke></jit-smoke><script>customElements.define("jit-smoke",class extends HTMLElement {connectedCallback(){const root=this.attachShadow({mode:"open"});const button=document.createElement("button");button.textContent="Share JIT";button.onclick=()=>this.dispatchEvent(new CustomEvent("pi:submit",{detail:{score:6},bubbles:true,composed:true}));root.append(button)}});</script>`,
          },
        };
      else if (index >= 0 && command === "jit" && !didPresent)
        toolCall = {
          type: "toolCall",
          id: "offline-jit-surface",
          name: "present_a2ui",
          arguments: {
            title: "A2UI JIT",
            messages: [
              {
                version: "1.0",
                createSurface: {
                  surfaceId: "jit",
                  catalogId: "https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json",
                  components: [
                    {
                      id: "root",
                      component: "SessionWidget",
                      "@catalogId": "urn:pi:a2ui:session-components:v1",
                      name: "jit-smoke",
                      model: { "@path": "/rating" },
                      action: { event: { name: "jit_confirm", context: { rating: { "@path": "/rating" } } } },
                    },
                  ],
                  dataModel: { rating: { score: 1 } },
                },
              },
            ],
          },
        };
      else if (index >= 0 && command === "basic" && !didPresent)
        toolCall = {
          type: "toolCall",
          id: "offline-a2ui-call",
          name: "present_a2ui",
          arguments: {
            title: "A2UI Live",
            messages: [
              {
                version: "1.0",
                createSurface: {
                  surfaceId: "smoke",
                  catalogId: "https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json",
                  components: [
                    {
                      id: "root",
                      component: "Button",
                      child: "label",
                      action: { event: { name: "smoke_confirm", context: { value: { "@path": "/value" } } } },
                    },
                    { id: "label", component: "Text", text: "Confirm" },
                  ],
                  dataModel: { value: 7 },
                },
              },
            ],
          },
        };
      const message: AssistantMessage = {
        role: "assistant",
        content: toolCall ? [toolCall] : [{ type: "text", text: "Offline fixture response." }],
        api: model.api,
        provider: model.provider,
        model: model.id,
        usage: {
          input: 0,
          output: 0,
          cacheRead: 0,
          cacheWrite: 0,
          totalTokens: 0,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
        },
        stopReason: toolCall ? "toolUse" : "stop",
        timestamp: Date.now(),
      };
      queueMicrotask(() => {
        stream.push({ type: "start", partial: message });
        if (toolCall) {
          stream.push({ type: "toolcall_start", contentIndex: 0, partial: message });
          stream.push({ type: "toolcall_end", contentIndex: 0, toolCall, partial: message });
        }
        stream.push({ type: "done", reason: toolCall ? "toolUse" : "stop", message });
        stream.end();
      });
      return stream;
    },
  });
  pi.registerCommand("inline-card-context", {
    description: "Test fixture only",
    handler: async () => {
      pi.sendMessage(
        { customType: "inline-card-context", content: "AGENT_RESPONSE_ABOVE_CARD\nTHINKING_ABOVE_CARD", display: true },
        { triggerTurn: false },
      );
    },
  });
}
