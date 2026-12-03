// Kitty Unicode placeholder coordinates, from the MIT-licensed terminal-browser
// embedded example. https://github.com/zenbu-labs/terminal-browser
const DIACRITICS = [
  0x0305, 0x030d, 0x030e, 0x0310, 0x0312, 0x033d, 0x033e, 0x033f, 0x0346, 0x034a, 0x034b, 0x034c, 0x0350, 0x0351,
  0x0352, 0x0357, 0x035b, 0x0363, 0x0364, 0x0365, 0x0366, 0x0367, 0x0368, 0x0369, 0x036a, 0x036b, 0x036c, 0x036d,
  0x036e, 0x036f, 0x0483, 0x0484, 0x0485, 0x0486, 0x0487, 0x0592, 0x0593, 0x0594, 0x0595, 0x0597, 0x0598, 0x0599,
  0x059c, 0x059d, 0x059e, 0x059f, 0x05a0, 0x05a1, 0x05a8, 0x05a9, 0x05ab, 0x05ac, 0x05af, 0x05c4, 0x0610, 0x0611,
  0x0612, 0x0613, 0x0614, 0x0615, 0x0616, 0x0617, 0x0657, 0x0658, 0x0659, 0x065a, 0x065b, 0x065d, 0x065e, 0x06d6,
  0x06d7, 0x06d8, 0x06d9, 0x06da, 0x06db, 0x06dc, 0x06df, 0x06e0, 0x06e1, 0x06e2, 0x06e4, 0x06e7, 0x06e8, 0x06eb,
  0x06ec, 0x0730, 0x0732, 0x0733, 0x0735, 0x0736, 0x073a, 0x073d, 0x073f, 0x0740, 0x0741, 0x0743, 0x0745, 0x0747,
  0x0749, 0x074a, 0x07eb, 0x07ec, 0x07ed, 0x07ee, 0x07ef, 0x07f0, 0x07f1, 0x07f3, 0x0816, 0x0817, 0x0818, 0x0819,
  0x081b, 0x081c, 0x081d, 0x081e, 0x081f, 0x0820, 0x0821, 0x0822, 0x0823, 0x0825, 0x0826, 0x0827, 0x0829, 0x082a,
  0x082b, 0x082c, 0x082d, 0x0951, 0x0953, 0x0954, 0x0f82, 0x0f83, 0x0f86, 0x0f87, 0x135d, 0x135e, 0x135f, 0x17dd,
  0x193a, 0x1a17, 0x1a75, 0x1a76, 0x1a77, 0x1a78, 0x1a79, 0x1a7a, 0x1a7b, 0x1a7c, 0x1b6b, 0x1b6d, 0x1b6e, 0x1b6f,
  0x1b70, 0x1b71, 0x1b72, 0x1b73, 0x1cd0, 0x1cd1, 0x1cd2, 0x1cda, 0x1cdb, 0x1ce0, 0x1dc0, 0x1dc1, 0x1dc3, 0x1dc4,
  0x1dc5, 0x1dc6, 0x1dc7, 0x1dc8, 0x1dc9, 0x1dcb, 0x1dcc, 0x1dd1, 0x1dd2, 0x1dd3, 0x1dd4, 0x1dd5, 0x1dd6, 0x1dd7,
  0x1dd8, 0x1dd9, 0x1dda, 0x1ddb, 0x1ddc, 0x1ddd, 0x1dde, 0x1ddf, 0x1de0, 0x1de1, 0x1de2, 0x1de3, 0x1de4, 0x1de5,
  0x1de6, 0x1dfe, 0x20d0, 0x20d1, 0x20d4, 0x20d5, 0x20d6, 0x20d7, 0x20db, 0x20dc, 0x20e1, 0x20e7, 0x20e9, 0x20f0,
  0x2cef, 0x2cf0, 0x2cf1, 0x2de0, 0x2de1, 0x2de2, 0x2de3, 0x2de4, 0x2de5, 0x2de6, 0x2de7, 0x2de8, 0x2de9, 0x2dea,
  0x2deb, 0x2dec, 0x2ded, 0x2dee, 0x2def, 0x2df0, 0x2df1, 0x2df2, 0x2df3, 0x2df4, 0x2df5, 0x2df6, 0x2df7, 0x2df8,
  0x2df9, 0x2dfa, 0x2dfb, 0x2dfc, 0x2dfd, 0x2dfe, 0x2dff, 0xa66f, 0xa67c, 0xa67d, 0xa6f0, 0xa6f1, 0xa8e0, 0xa8e1,
  0xa8e2, 0xa8e3, 0xa8e4, 0xa8e5, 0xa8e6, 0xa8e7, 0xa8e8, 0xa8e9, 0xa8ea, 0xa8eb, 0xa8ec, 0xa8ed, 0xa8ee, 0xa8ef,
  0xa8f0, 0xa8f1, 0xaab0, 0xaab2, 0xaab3, 0xaab7, 0xaab8, 0xaabe, 0xaabf, 0xaac1, 0xfe20, 0xfe21, 0xfe22, 0xfe23,
  0xfe24, 0xfe25, 0xfe26, 0x10a0f, 0x10a38, 0x1d185, 0x1d186, 0x1d187, 0x1d188, 0x1d189, 0x1d1aa, 0x1d1ab, 0x1d1ac,
  0x1d1ad, 0x1d242, 0x1d243, 0x1d244,
].map((value) => String.fromCodePoint(value));
export const MAX_GRID = DIACRITICS.length;
export const PLACEHOLDER = "\u{10EEEE}";
const APC = "\x1b_G";
const ST = "\x1b\\";
const MAX_FRAME_BYTES = 16 * 1024 * 1024;

export interface PixelFrame {
  sequence: string;
  imageId: number;
  cols: number;
  rows: number;
  width: number;
  height: number;
}

// A deliberately narrow terminal-output firewall: only complete Kitty image
// uploads for this interaction are accepted. Cursor moves, screen switches, OSC,
// arbitrary text and deletion commands from the guest never reach Pi's terminal.
export class GraphicsDecoder {
  private buffer = "";
  private sequence = "";
  private metadata?: Omit<PixelFrame, "sequence">;
  constructor(
    private readonly imageId: number,
    private readonly onFrame: (frame: PixelFrame) => void,
  ) {}

  feed(data: Buffer | string): void {
    this.buffer += data.toString();
    if (this.buffer.length > MAX_FRAME_BYTES) throw new Error("Pixel graphics packet exceeds 16 MiB.");
    for (;;) {
      const start = this.buffer.indexOf(APC);
      if (start < 0) {
        this.buffer = this.buffer.slice(-2);
        return;
      }
      if (start > 0) this.buffer = this.buffer.slice(start);
      const end = this.buffer.indexOf(ST, APC.length);
      if (end < 0) return;
      const body = this.buffer.slice(APC.length, end);
      this.buffer = this.buffer.slice(end + ST.length);
      const separator = body.indexOf(";");
      const control = separator < 0 ? body : body.slice(0, separator);
      const payload = separator < 0 ? "" : body.slice(separator + 1);
      if (!/^[A-Za-z0-9+/=]*$/.test(payload)) throw new Error("Pixel graphics contains invalid image data.");
      const fields = new Map(
        control
          .split(",")
          .filter(Boolean)
          .map((field) => {
            if (!/^[A-Za-z]=[A-Za-z0-9-]+$/.test(field)) throw new Error("Invalid Pixel graphics control.");
            return [field[0]!, field.slice(2)];
          }),
      );
      if (fields.get("a") === "d") continue; // Pi owns image deletion.
      const allowed = fields.has("a") ? ["a", "f", "o", "s", "v", "t", "i", "U", "c", "r", "q", "m", "C"] : ["m", "q"];
      if ([...fields.keys()].some((key) => !allowed.includes(key)))
        throw new Error("Unexpected Pixel graphics operation.");
      if (fields.has("m") && !["0", "1"].includes(fields.get("m")!))
        throw new Error("Invalid Pixel chunk continuation.");
      if (fields.has("i") && Number(fields.get("i")) !== this.imageId)
        throw new Error("Pixel attempted to upload an unrelated image ID.");
      if (fields.has("a")) {
        if (fields.get("a") !== "T" || fields.get("U") !== "1")
          throw new Error("Pixel must upload a virtual Kitty placement.");
        if (
          Number(fields.get("i")) !== this.imageId ||
          fields.get("t") !== "d" ||
          fields.get("f") !== "32" ||
          fields.get("o") !== "z"
        ) {
          throw new Error("Pixel must use inline compressed RGBA, never file/shared-memory terminal reads.");
        }
        fields.set("q", "2");
        const number = (name: string, max: number): number => {
          const value = Number(fields.get(name));
          if (!Number.isInteger(value) || value < 1 || value > max)
            throw new Error("Invalid Pixel image dimensions: " + name);
          return value;
        };
        this.metadata = {
          imageId: this.imageId,
          cols: number("c", MAX_GRID),
          rows: number("r", MAX_GRID),
          width: number("s", 1600),
          height: number("v", 1000),
        };
        this.sequence = "";
        fields.set("C", "1"); // Never let an upload advance Pi's cursor.
      } else if (!this.metadata) throw new Error("Pixel graphics chunk has no initial upload.");
      this.sequence += APC + [...fields].map(([key, value]) => key + "=" + value).join(",") + ";" + payload + ST;
      if (this.sequence.length > MAX_FRAME_BYTES) throw new Error("Pixel frame exceeds 16 MiB.");
      if (fields.get("m") !== "1") {
        const frame = this.metadata!;
        this.metadata = undefined;
        this.onFrame({ ...frame, sequence: this.sequence });
        this.sequence = "";
      }
    }
  }
}

export function placeholderRows(frame: PixelFrame, columns = frame.cols, rows = frame.rows): string[] {
  const { imageId } = frame;
  const color = "\x1b[38;2;" + ((imageId >>> 16) & 255) + ";" + ((imageId >>> 8) & 255) + ";" + (imageId & 255) + "m";
  // Pi allocates 31-bit IDs. The third diacritic encodes the high byte;
  // foreground RGB alone would silently truncate those IDs to 24 bits.
  const high = DIACRITICS[imageId >>> 24]!;
  const output: string[] = [];
  for (let row = 0; row < Math.min(rows, frame.rows, MAX_GRID); row++) {
    let line = color;
    for (let column = 0; column < Math.min(columns, frame.cols, MAX_GRID); column++) {
      line += PLACEHOLDER + DIACRITICS[row] + DIACRITICS[column] + high;
    }
    output.push(line + "\x1b[39m");
  }
  // Keep image data in Pi's render tree. Pi can then replay it after a full
  // redraw/placement reset; writing it directly to /dev/tty would bypass that.
  if (output.length) output[0] = frame.sequence + output[0];
  return output;
}
