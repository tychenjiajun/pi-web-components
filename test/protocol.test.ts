import assert from "node:assert/strict";
import test from "node:test";
import {
  parseSubmission,
  terminalText,
  validatePresentation,
  MAX_HTML_BYTES,
  MAX_RESULT_BYTES,
} from "../src/protocol.js";

test("presentation bounds", () => {
  assert.deepEqual(validatePresentation({ title: "Question", html: "<my-app></my-app>" }), {
    title: "Question",
    html: "<my-app></my-app>",
  });
  for (const html of ["", " ", "x".repeat(MAX_HTML_BYTES + 1), "中".repeat(MAX_HTML_BYTES / 2)]) {
    assert.throws(() => validatePresentation({ title: "Q", html }));
  }
  assert.throws(() => validatePresentation({ title: "x".repeat(121), html: "x" }));
});

test("JSON values are returned without reinterpretation", () => {
  const value = { choice: "first", flags: [true, false, null, 0, "中文"] };
  assert.deepEqual(parseSubmission(JSON.stringify(value)), value);
  for (const value of [null, false, 3, "yes", []]) assert.deepEqual(parseSubmission(JSON.stringify(value)), value);
});

test("invalid, oversized, nonfinite and overly nested results are rejected", () => {
  for (const payload of [
    undefined,
    4,
    "not JSON",
    "1e999",
    '"' + "x".repeat(MAX_RESULT_BYTES) + '"',
    "[".repeat(34) + "0" + "]".repeat(34),
  ]) {
    assert.throws(() => parseSubmission(payload));
  }
});

test("terminal display removes escape sequences, controls and bidi overrides", () => {
  assert.equal(terminalText("\x1b[31mHello\x1b[0m\nworld\x00\u202e"), "Hello world  ");
});
