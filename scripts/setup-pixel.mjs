import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { createHash } from "node:crypto";
import {
  existsSync,
  readFileSync,
  writeFileSync,
  mkdirSync,
  rmSync,
  renameSync,
  mkdtempSync,
  copyFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";

const require = createRequire(import.meta.url);
const root = join(dirname(require.resolve("@zenbu-labs/pixel")), "..");
const version = JSON.parse(readFileSync(join(root, "package.json"), "utf8")).config.electron;
const dest = join(root, "electron/dist");
const binary = process.platform === "darwin" ? join(dest, "Electron.app/Contents/MacOS/pixel") : join(dest, "pixel");
const index = process.argv.indexOf("--from-dir");
const directory = index >= 0 ? process.argv[index + 1] : undefined;

if (!directory) {
  if (
    existsSync(binary) &&
    existsSync(join(dest, ".zenbu-electron-sha256")) &&
    readFileSync(join(dest, "version"), "utf8").trim() === version
  ) {
    console.log("Pixel Electron " + version + " is already installed.");
  } else {
    const result = spawnSync(process.execPath, [join(root, "scripts/postinstall.mjs")], { stdio: "inherit" });
    if (result.status !== 0) {
      console.error(
        "Pixel setup failed. You can download the official release assets and run pnpm setup:pixel --from-dir /path/to/assets.",
      );
      console.error("https://github.com/zenbu-labs/terminal-browser/releases/tag/electron-v" + version);
      process.exit(result.status ?? 1);
    }
  }
} else {
  const zip = "electron-v" + version + "-" + process.platform + "-" + process.arch + ".zip";
  const manifest = readFileSync(join(directory, "SHASUMS256.txt"), "utf8");
  const sums = new Map(
    manifest
      .trim()
      .split(/\r?\n/)
      .map((line) => {
        const [hash, name] = line.trim().split(/\s+/);
        return [name?.replace(/^\*/, ""), hash];
      }),
  );
  const verify = (name) => {
    const bytes = readFileSync(join(directory, name));
    const expected = sums.get(name);
    if (!expected || !/^[a-f0-9]{64}$/.test(expected) || createHash("sha256").update(bytes).digest("hex") !== expected)
      throw new Error("SHA-256 mismatch: " + name);
    return bytes;
  };
  verify(zip);
  verify("electron.d.ts");
  const temp = mkdtempSync(join(tmpdir(), "pwc-install-"));
  try {
    const unpacked = join(temp, "app");
    mkdirSync(unpacked);
    const result = spawnSync("unzip", ["-q", join(directory, zip), "-d", unpacked], { stdio: "inherit" });
    if (result.status !== 0) throw new Error("Could not extract Pixel Electron.");
    if (readFileSync(join(unpacked, "version"), "utf8").trim() !== version)
      throw new Error("Pixel Electron version does not match the package.");
    rmSync(dest, { recursive: true, force: true });
    renameSync(unpacked, dest);
    writeFileSync(join(dest, ".zenbu-electron-sha256"), sums.get(zip));
    copyFileSync(join(directory, "electron.d.ts"), join(root, "electron/electron.d.ts"));
    writeFileSync(join(root, "electron/.electron.d.ts.source"), version + " " + sums.get("electron.d.ts"));
    console.log("Installed verified Pixel Electron " + version + " (" + process.platform + "-" + process.arch + ").");
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}
