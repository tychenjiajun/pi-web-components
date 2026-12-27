"use strict";
// Runs ONLY in the separate, patched Electron main process, never in Pi.
const path = require("node:path");
const readline = require("node:readline");
const net = require("node:net");
// Node creates extra stdio sockets in nonblocking mode. Pixel's terminal writer
// expects a blocking FD; otherwise a busy Pi render can turn backpressure into
// EAGAIN and terminate the native engine. Only this private pipe is affected.
const graphicsPipe = new net.Socket({ fd: 3, readable: false, writable: true });
graphicsPipe._handle.setBlocking(true);
graphicsPipe.unref();
// Replies have their own FD: renderer/native console output cannot impersonate
// result, readiness or input-ACK messages on stdout.
const replies = new net.Socket({ fd: 4, readable: false, writable: true });
replies.unref();
const { app, ipcMain } = require("electron");
// Pixel 0.6.0 gates WebContents behind a browser-host provider: importing the
// electron entry installs it (app/screen/clipboard + PageHost) before createRoot.
require("@zenbu-labs/pixel/electron");
const { createRoot } = require("@zenbu-labs/pixel");
const { makeInput } = require("./input.cjs");
const directory = process.argv[2];
app.setPath("userData", path.join(directory, "profile"));
app.setPath("sessionData", path.join(directory, "session"));
app.commandLine.appendSwitch("force-webrtc-ip-handling-policy", "disable_non_proxied_udp");
let channel,
  root,
  view,
  dispatch,
  stopped = false;
let inputs = Promise.resolve();
const send = (type, fields = {}) => {
  if (!stopped && channel) replies.write(JSON.stringify({ channel, type, ...fields }) + "\n");
};
function fail(error) {
  send("error", { message: error instanceof Error ? error.message : String(error) });
}
process.on("uncaughtException", fail);
process.on("unhandledRejection", fail);
process.on("SIGTERM", () => {
  if (stopped) return;
  stopped = true;
  try {
    root?.stop(0);
  } catch {}
  app.exit(0);
});

app.on("web-contents-created", (_event, contents) => {
  contents.setWindowOpenHandler(() => ({ action: "deny" }));
  contents.on("will-attach-webview", (event) => event.preventDefault());
  contents.on("will-navigate", (event, url) => {
    if (!url.startsWith("data:text/html;charset=utf-8,") && url !== "about:blank") event.preventDefault();
  });
  contents.on("will-frame-navigate", (event) => {
    if (
      event.url !== "about:srcdoc" &&
      event.url !== "about:blank" &&
      !event.url.startsWith("data:text/html;charset=utf-8,")
    )
      event.preventDefault();
  });
  contents.on("render-process-gone", (_event, details) => {
    if (!stopped) fail(new Error("Pixel renderer exited: " + details.reason));
  });
  const session = contents.session;
  session.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
  session.setPermissionCheckHandler(() => false);
  session.on("will-download", (_event, item) => item.cancel());
  session.webRequest.onBeforeRequest((details, callback) => {
    callback({ cancel: !/^(about:|data:|blob:)/.test(details.url) });
  });
});

ipcMain.on("pi-web-component", (event, message) => {
  if (!view || event.sender !== view.webContents || event.senderFrame !== view.webContents.mainFrame) return;
  if (!message || message.channel !== channel) return;
  if (message.kind === "submit" && typeof message.payload === "string") {
    if (Buffer.byteLength(message.payload, "utf8") > 65536) {
      fail(new Error("Submission exceeds 64 KiB."));
      return;
    }
    send("submit", { payload: message.payload });
  } else if (message.kind === "a2ui" && typeof message.payload === "string") {
    if (Buffer.byteLength(message.payload, "utf8") > 65536) {
      fail(new Error("A2UI message exceeds 64 KiB."));
      return;
    }
    send("a2ui", { payload: message.payload });
  } else if (message.kind === "a2ui-ack" && Number.isSafeInteger(message.id)) {
    send("a2ui-ack", {
      id: message.id,
      error: typeof message.error === "string" ? message.error.slice(0, 2000) : undefined,
      data: message.data,
    });
  } else if (message.kind === "error") fail(new Error(String(message.message).slice(0, 2000)));
});

const lines = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
lines.on("line", async (line) => {
  if (channel) {
    try {
      const request = JSON.parse(line);
      if (request.channel !== channel) return;
      if (request.type === "a2ui" || request.type === "a2ui-query") {
        if (!view || !Number.isSafeInteger(request.id)) throw new Error("Invalid A2UI request.");
        const payload = JSON.stringify({
          kind: request.type,
          id: request.id,
          messages: request.messages,
          widgets: request.widgets,
        }).replace(/</g, "\\u003c");
        inputs = inputs
          .then(() =>
            view.webContents.executeJavaScript(
              "document.getElementById('component').contentWindow.postMessage(" + payload + ",'*')",
            ),
          )
          .catch(fail);
        return;
      }
      if (request.type !== "input") return;
      inputs = inputs
        .then(async () => {
          if (!dispatch) throw new Error("Pixel input arrived before initialization.");
          await dispatch(request.input);
          send("input-ack", { id: request.id });
        })
        .catch(fail);
    } catch (error) {
      fail(error);
    }
    return;
  }
  try {
    const config = JSON.parse(line);
    channel = config.channel;
    await app.whenReady();
    if (process.platform === "darwin") app.dock?.hide();
    // The wrapper is trusted; only iframe srcdoc contains generated code.
    const encoded = JSON.stringify(config.document).replace(/</g, "\\u003c");
    const document =
      '<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;width:100%;height:100%;overflow:hidden;background:#151821}iframe{display:block;border:0;width:100%;height:100%}</style></head><body><script>' +
      'const frame=document.createElement("iframe");frame.id="component";frame.title="Interactive Web Component";' +
      'frame.setAttribute("sandbox","allow-scripts allow-forms");frame.referrerPolicy="no-referrer";' +
      "frame.setAttribute(\"allow\", \"camera 'none'; microphone 'none'; geolocation 'none'; clipboard-read 'none'; clipboard-write 'none'\");" +
      'window.addEventListener("message",event=>{if(event.source===frame.contentWindow&&event.data?.channel===' +
      JSON.stringify(channel) +
      '&&event.data.kind==="dom-ready")document.documentElement.dataset.componentReady="1"});' +
      // Connect/focus the initial blank frame BEFORE setting srcdoc. An inline
      // srcdoc can parse during append(); focusing afterward can erase an input
      // that the component already focused synchronously.
      "document.body.append(frame);frame.focus();frame.srcdoc=" +
      encoded +
      ";" +
      "</script></body></html>";
    root = createRoot({ name: "Pi Web Component", devtools: false, onExit: (code) => app.exit(code) });
    // join_embedded() itself sets O_NONBLOCK on the shared file description.
    // Restore blocking *after* native initialization, before large web frames.
    graphicsPipe._handle.setBlocking(true);
    view = root.loadURL("data:text/html;charset=utf-8," + encodeURIComponent(document), {
      persist: false,
      clipboardRead: false,
      devtools: false,
      autoFocus: true,
      preload: path.join(__dirname, "preload.cjs"),
      onOpenWindow: () => ({ action: "deny" }),
      onPermissionRequest: async () => false,
      onPermissionCheck: () => false,
      browserWindowOptions: {
        webPreferences: {
          nodeIntegration: false,
          nodeIntegrationInSubFrames: false,
          contextIsolation: true,
          sandbox: true,
          webSecurity: true,
          allowRunningInsecureContent: false,
          backgroundThrottling: false,
          disableDialogs: true,
          webviewTag: false,
        },
      },
    });
    dispatch = makeInput(view, root);
    view.setAudioMuted(true);
    let ready = false,
      preparing = false;
    const prepare = async () => {
      if (stopped || ready || preparing) return;
      preparing = true;
      try {
        await view.cdp("Page.setInterceptFileChooserDialog", { enabled: true });
        // Pixel can replace its initial frame while negotiating surface size.
        // Wait for the actual component iframe and its autofocus rendering turns.
        const loaded = await view.webContents.executeJavaScript(
          "new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(document.readyState === 'complete' && document.documentElement.dataset.componentReady === '1'))))",
        );
        if (loaded) {
          ready = true;
          send("ready");
        }
      } catch (error) {
        if (!/disposed|destroyed|context|frame/i.test(String(error))) fail(error);
      } finally {
        preparing = false;
        if (!ready && !stopped) setTimeout(prepare, 50).unref();
      }
    };
    view.webContents.on("did-finish-load", () => {
      void prepare();
    });
    view.webContents.on("did-fail-load", (_event, code, description, _url, isMainFrame) => {
      if (isMainFrame && code !== -3) fail(new Error(description));
    });
  } catch (error) {
    fail(error);
  }
});
