import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import { visibleWidth } from "@earendil-works/pi-tui";
import { GraphicsDecoder, placeholderRows, type PixelFrame } from "../src/pixel/graphics.js";
const { keyDescription } = createRequire(import.meta.url)("../src/pixel/input.cjs");
const id = 0x7e420001;
const packet = (control: string, payload = "AAAA") => "\x1b_G" + control + ";" + payload + "\x1b\\";
const initial = "a=T,f=32,o=z,t=d,s=90,v=60,i=" + id + ",U=1,c=10,r=3";

test("graphics firewall tolerates arbitrary pipe fragmentation and only forwards image uploads", () => {
  const frames: PixelFrame[] = [];
  const decoder = new GraphicsDecoder(id, (frame) => frames.push(frame));
  const input = "\x1b[2J\x1b[?1049hINJECTED" + packet(initial + ",m=1") + packet("m=0", "BBBB") + "\x1b]22;pointer\x07";
  for (const byte of Buffer.from(input)) decoder.feed(Buffer.from([byte]));
  assert.equal(frames.length, 1);
  assert.equal(frames[0]!.cols, 10);
  assert.equal(frames[0]!.width, 90);
  assert.ok(frames[0]!.sequence.includes("C=1"));
  assert.ok(!frames[0]!.sequence.includes("INJECTED"));
  assert.ok(!frames[0]!.sequence.includes("1049h"));
  assert.ok(!frames[0]!.sequence.includes("22;pointer"));
});
test("graphics firewall rejects unrelated IDs, invalid data and nonvirtual placements", () => {
  for (const control of [
    initial.replace(String(id), "123"),
    initial.replace("U=1", "U=0"),
    initial.replace("c=10", "c=9999"),
    initial.replace("t=d", "t=f"),
    initial.replace("f=32", "f=100"),
  ]) {
    assert.throws(() => new GraphicsDecoder(id, () => {}).feed(packet(control)));
  }
  assert.throws(() => new GraphicsDecoder(id, () => {}).feed(packet(initial, "bad!")), /invalid image data/);
  assert.throws(() => new GraphicsDecoder(id, () => {}).feed(packet("m=0")), /no initial/);
});
test("guest deletion and non-image terminal control never enter the render tree", () => {
  let count = 0;
  const decoder = new GraphicsDecoder(id, () => count++);
  decoder.feed(packet("a=d,d=A") + "\x1b[?1049l");
  assert.equal(count, 0);
});
test("Unicode placeholders preserve 31-bit Pi IDs and exact terminal cell dimensions", () => {
  const frame: PixelFrame = { imageId: id, cols: 10, rows: 3, width: 90, height: 60, sequence: packet(initial) };
  const lines = placeholderRows(frame);
  assert.equal(lines.length, 3);
  assert.ok(lines.every((line) => visibleWidth(line) === 10));
  assert.ok(lines[0]!.startsWith(frame.sequence));
  assert.equal([...lines[1]!.matchAll(/\u{10EEEE}/gu)].length, 10);
  // Base char + row mark + column mark + high-byte mark, not RGB truncation.
  assert.ok(/\u{10EEEE}\p{M}\p{M}\p{M}/u.test(lines[1]!));
  assert.equal(placeholderRows(frame, 4, 2).length, 2);
  assert.equal(visibleWidth(placeholderRows(frame, 4, 2)[1]!), 4);
});
test("browser input descriptions preserve native Enter, modifiers and printable text", () => {
  assert.equal(keyDescription("Enter").text, "\r");
  assert.equal(keyDescription("Enter").windowsVirtualKeyCode, 13);
  assert.equal(keyDescription("Shift+Tab").modifiers, 8);
  assert.equal(keyDescription("Control+a").text, undefined);
  assert.equal(keyDescription("a").text, "a");
  assert.equal(keyDescription("+").text, "+");
  assert.equal(keyDescription("+").modifiers, 8);
});
