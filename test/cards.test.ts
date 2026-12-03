import assert from "node:assert/strict";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { visibleWidth } from "@earendil-works/pi-tui";
import { CardManager } from "../src/cards.js";
import { fixture } from "./card-fixture.js";
const input = { title: "Counter", html: "<counter-demo></counter-demo>" };

test("a component renders below response text, never as an overlay, and does not steal the editor's focus", async () => {
  const f = fixture();
  const manager = new CardManager({ createView: f.createView, onSubmission: () => {} });
  const card = manager.card("one", input);
  assert.deepEqual(await manager.present(f.ctx, "one", input), { status: "displayed" });
  const transcript = ["Agent response", "Thinking text", ...card.render(160), "EDITOR"];
  assert.ok(transcript.indexOf("BROWSER SURFACE") > transcript.indexOf("Thinking text"));
  assert.equal(card.open, true);
  assert.equal(card.width, 96);
  assert.equal(f.customCalls, 0);
  assert.equal(f.widgets.size, 1);
  assert.deepEqual((f.widgets.values().next().value as { render: (width: number) => string[] }).render(160), []);
  assert.equal(f.focus, f.editor, "typing a prompt must stay possible while a card is rendered");
  assert.equal(f.views.length, 1);
  card.handleMouse(f.mouse(2, 0));
  assert.equal(f.focus, card);
  card.handleInput("\x1b");
  assert.equal(f.focus, f.editor, "Escape returns the keyboard to the editor");
  await manager.dispose();
});

test("only one component renders at a time; the previous one is cached", async () => {
  const f = fixture();
  const manager = new CardManager({ createView: f.createView, onSubmission: () => {} });
  assert.deepEqual(await manager.present(f.ctx, "one", input), { status: "displayed" });
  assert.deepEqual(await manager.present(f.ctx, "two", { ...input, title: "Second" }), { status: "displayed" });
  assert.equal(manager.card("one").open, false);
  assert.equal(manager.card("two").open, true);
  assert.equal(f.views.length, 2);
  assert.equal(f.views[0]!.paused, true);
  // Reopening the older card replaces the newer one, never stacks two.
  manager.card("one").handleMouse(f.mouse(1, 0));
  assert.equal(manager.card("one").open, true);
  assert.equal(manager.card("two").open, false);
  manager.closeAll();
  assert.ok(
    f.views.every((view) => view.closed),
    "closing a turn releases every browser",
  );
  assert.match(manager.card("one").render(96)[1]!, /to open/);
  await manager.dispose();
});

test("a submission is reported once and closes every rendered component", async () => {
  const f = fixture();
  const submitted: unknown[] = [];
  const manager = new CardManager({ createView: f.createView, onSubmission: (_card, value) => submitted.push(value) });
  await manager.present(f.ctx, "one", input);
  await manager.present(f.ctx, "two", { ...input, title: "Second" });
  f.views[0]!.submit({ count: 2 });
  await delay(0);
  assert.deepEqual(submitted, [], "a cached, hidden runtime cannot speak for the user");
  f.views[1]!.submit({ count: 3 });
  await delay(0);
  assert.deepEqual(submitted, [{ count: 3 }]);
  assert.equal(manager.card("one").open, false);
  assert.equal(manager.card("two").open, false);
  assert.ok(f.views.every((view) => view.closed));
  f.views[1]!.submit({ count: 9 });
  await delay(0);
  assert.deepEqual(submitted, [{ count: 3 }], "a released runtime cannot report again");
  await manager.dispose();
});

test("presentations made during an agent turn wait for the user's turn", async () => {
  const f = fixture();
  const manager = new CardManager({ createView: f.createView, onSubmission: () => {} });
  assert.deepEqual(await manager.present(f.ctx, "one", input, "tool", { defer: true }), { status: "displayed" });
  assert.equal(f.views.length, 0);
  assert.equal(manager.card("one").open, false);
  assert.equal(manager.pending, true);
  assert.match(manager.card("one").render(96)[1]!, /renders when you take your turn/);
  manager.flush();
  assert.equal(f.views.length, 1);
  assert.equal(manager.card("one").open, true);
  assert.equal(manager.pending, false);
  // Only the newest deferred presentation is mounted.
  await manager.present(f.ctx, "two", { ...input, title: "Second" }, "tool", { defer: true });
  await manager.present(f.ctx, "three", { ...input, title: "Third" }, "tool", { defer: true });
  manager.flush();
  assert.equal(manager.card("three").open, true);
  assert.equal(manager.card("two").open, false);
  assert.equal(manager.card("two").queued, false);
  assert.match(manager.card("two").render(96)[1]!, /Replaced by a newer component/);
  assert.equal(manager.card("one").open, false, "mounting the newest replaces the visible one");
  manager.closeAll();
  assert.equal(manager.pending, false);
  await manager.dispose();
});

test("closing one card manually keeps live state; clicking reopens it, and it can still submit", async () => {
  const f = fixture();
  const submitted: unknown[] = [];
  const manager = new CardManager({ createView: f.createView, onSubmission: (_card, value) => submitted.push(value) });
  const card = manager.card("one", input);
  await manager.present(f.ctx, "one", input);
  card.render(96);
  card.handleInput("\r");
  card.handleInput("\r");
  assert.equal(card.open, true);
  card.handleMouse(f.mouse(95, 0));
  assert.equal(card.open, false);
  assert.equal(f.views[0]!.paused, true);
  assert.ok(card.render(96)[0]!.includes("[Reopen]"));
  card.handleMouse(f.mouse(2, 0));
  assert.equal(card.open, true);
  assert.equal(f.views.length, 1);
  assert.equal(f.views[0]!.count, 2);
  assert.equal(f.focus, card);
  card.handleInput("\r");
  assert.equal(f.views[0]!.count, 3);
  f.views[0]!.submit({ count: 3 });
  await delay(0);
  assert.deepEqual(submitted, [{ count: 3 }]);
  await manager.dispose();
});

test("expired caches remain clickable and reopen as a new instance", async () => {
  const f = fixture();
  const manager = new CardManager({ createView: f.createView, onSubmission: () => {}, cacheMs: 20 });
  await manager.present(f.ctx, "one", input);
  const card = manager.card("one");
  manager.collapse(card);
  await delay(40);
  assert.equal(f.views[0]!.closed, true);
  assert.equal(card.cached, false);
  card.render(96);
  card.handleMouse(f.mouse(1, 1));
  assert.equal(f.views.length, 2);
  assert.equal(card.open, true);
  await manager.dispose();
});

test("history rendering does not launch browsers and can reopen from saved tool arguments", async () => {
  const f = fixture();
  const manager = new CardManager({ createView: f.createView, onSubmission: () => {} });
  const card = manager.card("restored", input);
  card.hydrate({ status: "displayed" });
  assert.equal(f.views.length, 0);
  assert.match(card.render(96)[1]!, /to open/);
  manager.bind(f.ctx);
  card.handleMouse(f.mouse(1, 0));
  assert.equal(f.views.length, 1);
  await manager.dispose();
});

test("reload lifecycle widget has no visual rows and tears down cached browsers", async () => {
  const f = fixture();
  const manager = new CardManager({ createView: f.createView, onSubmission: () => {} });
  await manager.present(f.ctx, "one", input);
  manager.collapse(manager.card("one"));
  const guard = f.widgets.values().next().value as { render: (width: number) => string[]; dispose: () => void };
  assert.deepEqual(guard.render(160), []);
  guard.dispose();
  assert.equal(f.views[0]!.closed, true);
  f.widgets.clear();
  manager.bind(f.ctx);
  assert.equal(f.widgets.size, 1);
  await manager.dispose();
});

test("narrow card headers and controls never overflow the terminal", async () => {
  const f = fixture();
  const manager = new CardManager({ createView: f.createView, onSubmission: () => {} });
  const card = manager.card("small", { ...input, title: "选择一个组件" });
  for (const width of [1, 2, 4, 8, 20]) assert.ok(card.render(width).every((line) => visibleWidth(line) <= width));
  await manager.dispose();
});

test("retained cards stay bounded and every card is released on dispose", async () => {
  const f = fixture();
  const manager = new CardManager({ createView: f.createView, onSubmission: () => {}, maxCards: 3 });
  await manager.present(f.ctx, "cap-0", input);
  const rowCard = manager.card("cap-0"); // the reference its rendered row keeps
  for (let index = 1; index < 8; index++) {
    await manager.present(f.ctx, "cap-" + index, { ...input, title: "Card " + index });
    assert.ok(
      manager.retainedCards <= 3,
      "retained " + manager.retainedCards + " cards after " + (index + 1) + " presentations",
    );
  }
  assert.notEqual(manager.card("cap-0"), rowCard, "the oldest closed card was released from the manager");
  // The released card is still owned by its row and is re-adopted when reopened.
  rowCard.handleMouse(f.mouse(1, 0));
  assert.equal(rowCard.open, true);
  assert.ok(manager.retainedCards <= 3, "reopening a released card never grows the map past the cap");
  manager.closeAll();
  assert.ok(
    f.views.every((view) => view.closed),
    "a re-adopted card is closed with the rest",
  );
  await manager.dispose();
  assert.equal(manager.retainedCards, 0, "dispose releases every retained card");
});
test("shutdown releases every rendered browser", async () => {
  const f = fixture();
  const manager = new CardManager({ createView: f.createView, onSubmission: () => {} });
  await manager.present(f.ctx, "one", input);
  await manager.present(f.ctx, "two", { ...input, title: "Second" });
  await manager.dispose();
  assert.ok(f.views.every((view) => view.closed));
});
