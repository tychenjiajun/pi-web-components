import { build } from "esbuild";
import { fileURLToPath } from "node:url";

// The bundle is trusted extension code, not agent-provided HTML. Build it from
// installed local dependencies once per process; the guest has no network access.
let cached: Promise<string> | undefined;
export function a2uiRendererBundle(): Promise<string> {
  if (!cached)
    cached = build({
      entryPoints: [fileURLToPath(new URL("./renderer.ts", import.meta.url))],
      bundle: true,
      write: false,
      platform: "browser",
      format: "iife",
      target: "chrome120",
      minify: true,
    })
      .then((result) => {
        const source = result.outputFiles?.[0]?.text;
        if (!source) throw new Error("Unable to build the A2UI renderer.");
        // A closing script tag inside a JavaScript string must not end the bootstrap.
        return source.replace(/<\/script/gi, "<\\/script");
      })
      .catch((error) => {
        cached = undefined;
        throw error;
      });
  return cached;
}
