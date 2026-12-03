import assert from "node:assert/strict";
import test from "node:test";
import { stripVTControlCharacters } from "node:util";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { Container, Text } from "@earendil-works/pi-tui";
import { CardManager } from "../src/cards.js";
import { fixture } from "./card-fixture.js";

test("real Pi tool renderer places the interactive card after thinking and forwards reopen clicks", async () => {
  const file = join(
    dirname(fileURLToPath(import.meta.resolve("@earendil-works/pi-coding-agent"))),
    "modes/interactive/components/tool-execution.js",
  );
  const { ToolExecutionComponent } = await import(pathToFileURL(file).href);
  const f = fixture();
  const manager = new CardManager({ createView: f.createView, onSubmission: () => {} });
  const args = { title: "Counter", html: "<counter-demo></counter-demo>" };
  const card = manager.card("tool-one", args);
  const definition = {
    renderShell: "self",
    renderCall: (_args: unknown, _theme: unknown, context: any) => {
      card.rendererInvalidate = context.invalidate;
      return card;
    },
    renderResult: () => ({ render: () => [], invalidate() {} }),
  };
  const row = new ToolExecutionComponent(
    "present_web_component",
    "tool-one",
    args,
    { outputPad: 0 },
    definition,
    f.tui,
    process.cwd(),
  );
  const transcript = new Container();
  transcript.addChild(new Text("Agent response\nThinking text", 0, 0));
  transcript.addChild(row);
  transcript.addChild(new Text("EDITOR", 0, 0));
  assert.deepEqual(await manager.present(f.ctx, "tool-one", args), { status: "displayed" });
  const lines = transcript.render(160);
  const plain = lines.map((line) => stripVTControlCharacters(line).trimEnd());
  assert.ok(plain.indexOf("BROWSER SURFACE") > plain.indexOf("Thinking text"));
  assert.ok(plain.indexOf("EDITOR") > plain.indexOf("BROWSER SURFACE"));
  row.handleMouse(f.mouse(95, 1));
  assert.equal(card.open, false, "the header control closes the rendered card");
  row.render(160);
  row.handleMouse(f.mouse(1, 1));
  assert.equal(card.open, true);
  assert.equal(f.views.length, 1);
  card.handleMouse(f.mouse(2, 0));
  assert.equal(f.focus, card, "clicking the header focuses the card");
  await manager.dispose();
});
