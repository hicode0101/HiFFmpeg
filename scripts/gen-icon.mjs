// Generate the app source icon (1024x1024 PNG) without any image dependency:
// a Fluent-blue rounded square with a white play triangle and two audio bars.
// Feed it to `npx tauri icon` to produce the full platform icon set.
// Also writes 64px taskbar icon variants — default (blue), recording (green),
// error (red) — that the Rust side embeds with include_bytes! and applies
// through WM_SETICON via CreateIconFromResourceEx.
import { deflateSync } from "node:zlib";
import { writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const SIZE = 1024;
const TASKBAR_SIZE = 64;
const SS = 3; // supersampling factor per axis

function clamp01(v) {
  return Math.min(Math.max(v, 0), 1);
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function mix(c1, c2, t) {
  return [lerp(c1[0], c2[0], t), lerp(c1[1], c2[1], t), lerp(c1[2], c2[2], t)];
}

// Rounded-rectangle coverage via a signed distance function.
function roundedRectCoverage(x, y, x0, y0, x1, y1, r) {
  const cx = Math.min(Math.max(x, x0 + r), x1 - r);
  const cy = Math.min(Math.max(y, y0 + r), y1 - r);
  const dist = Math.hypot(x - cx, y - cy) - r;
  return clamp01(0.5 - dist / 1.6);
}

// Signed distance of p from the directed edge a->b (per axis unit length).
function edge(a, b, p) {
  return ((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])) /
    Math.hypot(b[0] - a[0], b[1] - a[1]);
}

// Triangle coverage with a soft 1.6px edge (edges wound counter-clockwise).
// For a convex shape the smallest signed edge distance is its signed distance.
function triangleCoverage(x, y, a, b, c) {
  const p = [x, y];
  const dist = Math.min(edge(a, b, p), edge(b, c, p), edge(c, a, p));
  return clamp01(0.5 + dist / 1.6);
}

// Background gradient, parametrized by its top / bottom color.
function bgColor(top, bottom) {
  return (t) =>
    [
      Math.round(lerp(top[0], bottom[0], t)),
      Math.round(lerp(top[1], bottom[1], t)),
      Math.round(lerp(top[2], bottom[2], t)),
    ];
}

const WHITE = [255, 255, 255];

// Play triangle (right-pointing) plus two rounded audio bars on its right.
// Wound counter-clockwise so the edge tests are positive inside.
const TRIANGLE = [
  [248, 762],
  [248, 262],
  [614, 512],
];
const BARS = [
  { x0: 694, y0: 422, x1: 754, y1: 602 }, // short bar
  { x0: 804, y0: 332, x1: 864, y1: 692 }, // tall bar
];

function pixel(px, py, size, background) {
  // 3x3 supersample; geometry is defined in the 1024 space, so sample
  // points are scaled into it first (glyph edges stay smooth at any size).
  let r = 0;
  let g = 0;
  let b = 0;
  let a = 0;
  for (let sy = 0; sy < SS; sy++) {
    for (let sx = 0; sx < SS; sx++) {
      const scale = SIZE / size;
      const x = (px + (sx + 0.5) / SS) * scale;
      const y = (py + (sy + 0.5) / SS) * scale;

      const bg = roundedRectCoverage(x, y, 0, 0, SIZE, SIZE, 176);
      let color = [0, 0, 0];
      if (bg > 0) {
        color = background(clamp01((y / SIZE - 0.12) / 0.76));
        let glyph = triangleCoverage(x, y, ...TRIANGLE);
        for (const bar of BARS) {
          glyph = Math.max(
            glyph,
            roundedRectCoverage(x, y, bar.x0, bar.y0, bar.x1, bar.y1, 30),
          );
        }
        if (glyph > 0) color = mix(color, WHITE, glyph);
      }
      r += color[0] * bg;
      g += color[1] * bg;
      b += color[2] * bg;
      a += bg;
    }
  }
  const n = SS * SS;
  return [Math.round(r / n), Math.round(g / n), Math.round(b / n), Math.round((a / n) * 255)];
}

// ---- PNG encode ------------------------------------------------------

function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    let c = (crc ^ buf[i]) & 0xff;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const typeBuf = Buffer.from(type, "ascii");
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])));
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function encodePng(size, background) {
  const raw = Buffer.alloc(size * (size * 4 + 1));
  let off = 0;
  for (let y = 0; y < size; y++) {
    raw[off++] = 0; // filter: none
    for (let x = 0; x < size; x++) {
      const [pr, pg, pb, pa] = pixel(x, y, size, background);
      raw[off++] = pr;
      raw[off++] = pg;
      raw[off++] = pb;
      raw[off++] = pa;
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // color type: RGBA
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace

  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const outDir = join(root, "scripts");
const iconsDir = join(root, "src-tauri", "icons");
mkdirSync(outDir, { recursive: true });
mkdirSync(iconsDir, { recursive: true });

// Fluent accent palette per state: normal blue, recording green, error red.
const VARIANTS = [
  { file: join(outDir, "icon.png"), size: SIZE, top: [0, 120, 212], bottom: [0, 88, 163] },
  {
    file: join(iconsDir, "icon-default.png"),
    size: TASKBAR_SIZE,
    top: [0, 120, 212],
    bottom: [0, 88, 163],
  },
  {
    file: join(iconsDir, "icon-recording.png"),
    size: TASKBAR_SIZE,
    top: [15, 123, 15],
    bottom: [11, 94, 11],
  },
  {
    file: join(iconsDir, "icon-error.png"),
    size: TASKBAR_SIZE,
    top: [196, 43, 28],
    bottom: [157, 32, 21],
  },
];

for (const variant of VARIANTS) {
  const png = encodePng(variant.size, bgColor(variant.top, variant.bottom));
  writeFileSync(variant.file, png);
  console.log(`[gen-icon] wrote ${variant.file} (${variant.size}x${variant.size})`);
}
