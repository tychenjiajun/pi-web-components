"use strict";
// Trusted preload for the host frame only. Nothing is exposed to component JS.
const { ipcRenderer } = require("electron");
if (process.isMainFrame) {
  window.addEventListener("message", (event) => {
    const frame = document.getElementById("component");
    if (!frame || event.source !== frame.contentWindow) return;
    const message = event.data;
    if (!message || typeof message !== "object") return;
    if (message.kind === "submit" || message.kind === "error" || message.kind === "a2ui" || message.kind === "a2ui-ack")
      ipcRenderer.send("pi-web-component", message);
  });
}
