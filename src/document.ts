import { MAX_RESULT_BYTES } from "./protocol.js";

// The app runs in an opaque-origin sandbox. No DOM, custom-elements, or event APIs
// are polyfilled. This script is only the optional completion protocol adapter.
export function buildAppDocument(html: string, channel: string): string {
  const csp = [
    "default-src 'none'",
    "script-src 'unsafe-inline' data: blob:",
    "style-src 'unsafe-inline' data: blob:",
    "img-src data: blob:",
    "font-src data:",
    "media-src data: blob:",
    "connect-src 'none'",
    "frame-src 'none'",
    "worker-src 'none'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
  ].join("; ");
  const bootstrap =
    '<meta charset="utf-8">' +
    '<meta http-equiv="Content-Security-Policy" content="' + csp + '">' +
    '<meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<style>html{color-scheme:dark;background:#151821;color:#edf2ff}body{margin:0;font:18px system-ui,sans-serif}*,*::before,*::after{box-sizing:border-box}</style>' +
    '<script>(()=>{' +
    'const channel=' + JSON.stringify(channel) + ';' +
    'let finished=false;' +
    'window.addEventListener("DOMContentLoaded",()=>parent.postMessage({channel,kind:"dom-ready"},"*"),{capture:true,once:true});' +
    'const fail=(message)=>parent.postMessage({channel,kind:"error",message:String(message).slice(0,2000)},"*");' +
    'window.addEventListener("pi:submit",(event)=>{' +
    'if(finished)return;' +
    'try{' +
    'const payload=JSON.stringify(event.detail);' +
    'if(typeof payload!=="string")throw Error("pi:submit detail must be JSON-serializable.");' +
    'if(new TextEncoder().encode(payload).byteLength>' + MAX_RESULT_BYTES + ')throw Error("Submission exceeds 64 KiB.");' +
    'finished=true;parent.postMessage({channel,kind:"submit",payload},"*");' +
    '}catch(error){fail(error instanceof Error?error.message:error)}' +
    '});' +
    'window.addEventListener("error",(event)=>fail(event.message||"Component script failed."));' +
    'window.addEventListener("unhandledrejection",(event)=>fail(event.reason instanceof Error?event.reason.message:String(event.reason)));' +
    '})()</script>';

  // Prepend the policy and bridge before *any* supplied script. Chromium's HTML
  // parser handles both complete documents and fragments; the app is not parsed
  // or rewritten by a home-grown HTML/custom-element implementation.
  return "<!doctype html>" + bootstrap + html;
}
