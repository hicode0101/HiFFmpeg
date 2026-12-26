// Fetch a Windows FFmpeg build into FFmpegBin/ (ffmpeg.exe, ffprobe.exe and
// any DLLs sitting next to them). The binaries are git-ignored, so run this
// once after cloning (and the release workflow runs it before building).
//
// Usage:
//   node scripts/fetch-ffmpeg.mjs                 default build (BtbN 8.1 branch)
//   node scripts/fetch-ffmpeg.mjs <zip url>       any other Windows build zip
//
// Layouts handled: BtbN (`<build>/bin/*.exe`, static) and gyan.dev
// (`<build>/bin/*.exe` + DLLs). Everything in that bin folder is copied.
import { spawnSync } from "node:child_process";
import {
  closeSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  rmSync,
  statSync,
  writeSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const DEFAULT_URL =
  "https://github.com/FFmpeg-Builds/FFmpeg-Builds/releases/download/latest/ffmpeg-n8.1-latest-win64-gpl-8.1.zip";

const url = process.argv[2] || DEFAULT_URL;
const root = dirname(dirname(fileURLToPath(import.meta.url)));
const binDir = join(root, "FFmpegBin");
const workDir = join(tmpdir(), `hiffmpeg-fetch-${Date.now()}`);
const zipPath = join(workDir, "ffmpeg.zip");

async function download(target) {
  console.log(`[fetch-ffmpeg] downloading ${target}`);
  const response = await fetch(target, { redirect: "follow" });
  if (!response.ok || !response.body) {
    throw new Error(`download failed: HTTP ${response.status}`);
  }
  const total = Number(response.headers.get("content-length")) || 0;
  const fd = openSync(zipPath, "w");
  let received = 0;
  let lastPct = -1;
  const reader = response.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    writeSync(fd, value);
    received += value.length;
    if (total) {
      const pct = Math.floor((received / total) * 10) * 10;
      if (pct !== lastPct) {
        lastPct = pct;
        console.log(`[fetch-ffmpeg] ${pct}%`);
      }
    }
  }
  closeSync(fd);
  console.log(`[fetch-ffmpeg] saved ${(received / 1024 / 1024).toFixed(1)} MB`);
}

function extract() {
  // Windows ships bsdtar as tar.exe, which reads zip archives; elsewhere use unzip.
  const tar =
    process.platform === "win32" && existsSync(join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe"))
      ? join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe")
      : "tar";
  const outDir = join(workDir, "x");
  mkdirSync(outDir, { recursive: true });
  for (const [cmd, args] of [
    [tar, ["-xf", zipPath, "-C", outDir]],
    ["unzip", ["-q", zipPath, "-d", outDir]],
  ]) {
    const result = spawnSync(cmd, args, { stdio: "inherit" });
    if (result.status === 0) return outDir;
  }
  throw new Error("could not extract the zip (need tar.exe or unzip)");
}

function findFiles(dir, name, found = []) {
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) findFiles(path, name, found);
    else if (entry.toLowerCase() === name) found.push(path);
  }
  return found;
}

async function main() {
  if (process.platform !== "win32") {
    console.log("[fetch-ffmpeg] not Windows: skipping (the tool falls back to ffmpeg on PATH)");
    return;
  }
  mkdirSync(workDir, { recursive: true });
  try {
    await download(url);
    const extracted = extract();
    const ffmpeg = findFiles(extracted, "ffmpeg.exe")[0];
    if (!ffmpeg) throw new Error("ffmpeg.exe not found in the archive");
    const source = dirname(ffmpeg);
    mkdirSync(binDir, { recursive: true });
    for (const entry of readdirSync(source)) {
      const from = join(source, entry);
      if (statSync(from).isFile()) {
        copyFileSync(from, join(binDir, entry));
        console.log(`[fetch-ffmpeg] copied ${entry}`);
      }
    }
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
  const version = spawnSync(join(binDir, "ffmpeg.exe"), ["-version"], { encoding: "utf8" });
  console.log(`[fetch-ffmpeg] ${(version.stdout ?? "").split("\n")[0]}`);
}

main().catch((error) => {
  console.error(`[fetch-ffmpeg] ${error.message}`);
  process.exit(1);
});
