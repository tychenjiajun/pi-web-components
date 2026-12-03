// Replay the actual Pi byte stream in a terminal emulator, not a regex-only
// assertion. Kitty uploads are ignored by xterm; their Unicode placeholder cells
// still provide the exact image rectangle in the visible terminal grid.
import { readFileSync } from "node:fs";
import xterm from "@xterm/headless";
const [, , file, columns, rows] = process.argv;
const terminal = new xterm.Terminal({
  cols: Number(columns),
  rows: Number(rows),
  allowProposedApi: true,
  scrollback: 2000,
});
await new Promise((resolve) => terminal.write(readFileSync(file), resolve));
const buffer = terminal.buffer.active;
const lines = Array.from(
  { length: terminal.rows },
  (_, row) => buffer.getLine(buffer.viewportY + row)?.translateToString(true) ?? "",
);
console.log(
  JSON.stringify({ lines, imageRows: lines.flatMap((line, row) => (line.includes("\u{10EEEE}") ? [row] : [])) }),
);
terminal.dispose();
