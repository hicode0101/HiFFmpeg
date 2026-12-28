/**
 * Conversion scenarios (presets) and the ffmpeg command builder.
 *
 * Every preset declares its fields declaratively (rendered by FieldRenderer
 * inside the task dialog) and a `build` function that turns field values +
 * a task into an argv array. Options follow the official ffmpeg documentation:
 * https://ffmpeg.org/ffmpeg.html
 */
import { escapeFilterPath, escapeFilterText, tokenize } from "./ffargs";
import type { MediaInfo } from "./media";
import { joinPath, samePath, splitPath } from "./paths";
import { formatClock, parseTime } from "./time";

export type PresetCategory = "convert" | "edit" | "audio" | "visual" | "image" | "record" | "custom";

export const PRESET_CATEGORIES: { id: PresetCategory; nameKey: string }[] = [
  { id: "convert", nameKey: "category.convert" },
  { id: "edit", nameKey: "category.edit" },
  { id: "audio", nameKey: "category.audio" },
  { id: "visual", nameKey: "category.visual" },
  { id: "image", nameKey: "category.image" },
  { id: "record", nameKey: "category.record" },
  { id: "custom", nameKey: "category.custom" },
];

export type FieldKind =
  | "select"
  | "text"
  | "number"
  | "switch"
  | "time"
  | "textarea"
  | "file";

export interface SelectOption {
  value: string;
  /** i18n key for the label; the raw value is shown when omitted. */
  labelKey?: string;
}

export type Values = Record<string, unknown>;

export interface PresetField {
  key: string;
  kind: FieldKind;
  labelKey: string;
  hintKey?: string;
  default: unknown;
  options?: SelectOption[];
  /** Select only: allow several values. */
  multiple?: boolean;
  min?: number;
  max?: number;
  step?: number;
  /** Technical placeholder (a format hint such as HH:MM:SS), never translated. */
  placeholder?: string;
  /** file kind: accepted extensions. */
  accept?: string[];
  /** file kind: open a save dialog instead of an open dialog. */
  save?: boolean;
  showIf?: (values: Values) => boolean;
  /** Folded behind the "advanced" toggle. */
  advanced?: boolean;
  /** Span the whole form row (long values such as URLs). */
  wide?: boolean;
}

/** Where the preset gets its input from. */
export type InputKind = "files" | "folder" | "url" | "none";

/** Which inputs the preset can work with. */
export type Accepts = "media" | "video" | "audio" | "folder";

/** The part of a task the builders need. */
export interface BuildInput {
  path: string;
  name: string;
  ext: string;
  dir: string;
  isDir: boolean;
  media?: MediaInfo | null;
}

export interface BuildResult {
  args: string[];
  /** Main output file, or the pattern for multi-file outputs. */
  output: string;
  /** Directory to create before ffmpeg starts. */
  outputDir?: string;
  /** True when several files are produced (no overwrite pre-check). */
  multi?: boolean;
}

export interface BuildContext {
  values: Values;
  task: BuildInput;
  /** Output folder chosen in the UI; null = next to the source. */
  outDir: string | null;
  overwrite: boolean;
}

/** Thrown by builders; the key is translated by the runner. */
export class PresetError extends Error {
  constructor(
    public key: string,
    public params?: Record<string, unknown>,
  ) {
    super(key);
    this.name = "PresetError";
  }
}

export interface Preset {
  id: string;
  category: PresetCategory;
  icon: string;
  nameKey: string;
  descKey: string;
  input: InputKind;
  accepts: Accepts;
  /** Appended to the name when the output keeps the source extension. */
  suffix?: string;
  /**
   * Lives on its own recorder tab and starts immediately (never queued).
   * Excluded from the task-type grid, the type chooser and the queue.
   */
  standalone?: boolean;
  fields: PresetField[];
  build: (ctx: BuildContext) => BuildResult;
}

// ---------- shared option lists ----------

const raw = (values: string[]): SelectOption[] => values.map((value) => ({ value }));
const MP4_FAMILY = ["mp4", "mov", "m4v"];

const CONTAINER_OPTS = raw(["mp4", "mkv", "mov", "avi", "flv", "ts", "webm", "wmv", "m4v", "3gp"]);
const SAME_SOURCE: SelectOption = { value: "same", labelKey: "opt.sameAsSource" };
const KEEP: SelectOption = { value: "keep", labelKey: "opt.keep" };

const VCODEC_OPTS: SelectOption[] = [
  { value: "libx264", labelKey: "opt.vcodec.libx264" },
  { value: "libx265", labelKey: "opt.vcodec.libx265" },
  { value: "libvpx-vp9", labelKey: "opt.vcodec.libvpx-vp9" },
  { value: "libaom-av1", labelKey: "opt.vcodec.libaom-av1" },
  { value: "libsvtav1", labelKey: "opt.vcodec.libsvtav1" },
  { value: "mpeg4", labelKey: "opt.vcodec.mpeg4" },
  { value: "copy", labelKey: "opt.streamCopy" },
];

const ACODEC_OPTS: SelectOption[] = [
  { value: "aac", labelKey: "opt.acodec.aac" },
  { value: "libmp3lame", labelKey: "opt.acodec.mp3" },
  { value: "libopus", labelKey: "opt.acodec.opus" },
  { value: "libvorbis", labelKey: "opt.acodec.vorbis" },
  { value: "ac3", labelKey: "opt.acodec.ac3" },
  { value: "copy", labelKey: "opt.streamCopy" },
  { value: "none", labelKey: "opt.noAudio" },
];

const X264_PRESET_OPTS = raw([
  "ultrafast", "superfast", "veryfast", "faster", "fast", "medium", "slow", "slower", "veryslow",
]);
const QUALITY_MODE_OPTS: SelectOption[] = [
  { value: "crf", labelKey: "opt.qualityCrf" },
  { value: "bitrate", labelKey: "opt.qualityBitrate" },
];
const BITRATE_OPTS = raw(["1M", "2M", "4M", "6M", "8M", "12M"]);
const ABITRATE_OPTS = raw(["96k", "128k", "192k", "256k", "320k"]);
const SCALE_OPTS: SelectOption[] = [
  KEEP,
  { value: "480", labelKey: "opt.480p" },
  { value: "720", labelKey: "opt.720p" },
  { value: "1080", labelKey: "opt.1080p" },
  { value: "1440", labelKey: "opt.1440p" },
  { value: "2160", labelKey: "opt.2160p" },
];
const FPS_OPTS: SelectOption[] = [KEEP, ...raw(["23.976", "24", "25", "30", "50", "60"])];
const IMAGE_FORMAT_OPTS = raw(["jpg", "png", "webp"]);
const AUDIO_FORMAT_OPTS = raw(["mp3", "m4a", "aac", "wav", "flac", "ogg", "opus", "ac3"]);

/** Encoder picked by "auto (by format)" for each audio container/extension. */
const AUDIO_FORMAT_CODECS: Record<string, string> = {
  mp3: "libmp3lame",
  m4a: "aac",
  m4b: "aac",
  aac: "aac",
  wav: "pcm_s16le",
  flac: "flac",
  ogg: "libvorbis",
  oga: "libvorbis",
  opus: "libopus",
  ac3: "ac3",
  wma: "wmav2",
  aiff: "pcm_s16be",
  mka: "libopus",
};

/** Encoders that take a bitrate (-b:a) or MP3 VBR quality (-q:a). */
const LOSSY_AUDIO_CODECS = ["libmp3lame", "aac", "libopus", "libvorbis", "ac3", "wmav2"];

// ---------- small helpers ----------

const str = (v: unknown, fallback: string): string =>
  typeof v === "string" ? v : v === undefined || v === null ? fallback : String(v);
const bool = (v: unknown): boolean => v === true;
const num = (v: unknown, fallback: number): number =>
  typeof v === "number" && Number.isFinite(v) ? v : fallback;
const int = (v: unknown, fallback: number): number => Math.round(num(v, fallback));

const overwriteFlag = (overwrite: boolean): string => (overwrite ? "-y" : "-n");

/** `-ss` for a start position; omitted when the start is 0. */
function seekArgs(seconds: number): string[] {
  return seconds > 0 ? ["-ss", formatClock(seconds)] : [];
}

/** Resolve `{name}.{ext}`: the chosen output folder, or the source folder. */
function outputFor(task: BuildInput, outDir: string | null, ext: string, suffix = ""): string {
  const dir = outDir || task.dir;
  const name = !task.isDir && ext === task.ext ? `${task.name}${suffix}` : task.name;
  return joinPath(dir, `${name}.${ext}`);
}

function requireTime(value: unknown, key: string): number {
  const seconds = parseTime(str(value, ""));
  if (seconds === null) throw new PresetError(key);
  return seconds;
}

function faststartIf(values: Values, format: string): string[] {
  return bool(values.faststart) && MP4_FAMILY.includes(format) ? ["-movflags", "+faststart"] : [];
}

/** Refuse cuts that start past the end of the file. */
function guardStart(task: BuildInput, start: number): void {
  if (task.media?.duration && start >= task.media.duration) {
    throw new PresetError("error.startBeyondEnd", {
      duration: formatClock(task.media.duration),
    });
  }
}

const effectiveAudioCodec = (values: Values): string => {
  const codec = str(values.codec, "auto");
  if (codec !== "auto") return codec;
  return AUDIO_FORMAT_CODECS[str(values.format, "mp3")] ?? "aac";
};

/** Audio-cut encoder: "auto" follows the chosen output format, or the source extension for "same". */
const cutAudioCodec = (values: Values, ext: string): string => {
  const codec = str(values.codec, "auto");
  if (codec !== "auto") return codec;
  const format = str(values.format, "same");
  return AUDIO_FORMAT_CODECS[(format === "same" ? ext : format).toLowerCase()] ?? "aac";
};

const cutAudioMp3 = (values: Values): boolean =>
  str(values.codec, "auto") === "libmp3lame" ||
  (str(values.codec, "auto") === "auto" && str(values.format, "same") === "mp3");

const cutAudioLossy = (values: Values): boolean => {
  const codec = str(values.codec, "auto");
  if (codec === "auto") {
    const format = str(values.format, "same");
    // "same" may be a lossless source (WAV / FLAC); keep the bitrate visible until the source is known.
    return format === "same" || LOSSY_AUDIO_CODECS.includes(AUDIO_FORMAT_CODECS[format] ?? "aac");
  }
  return LOSSY_AUDIO_CODECS.includes(codec);
};

// ---------- presets ----------

const remux: Preset = {
  id: "remux",
  category: "convert",
  icon: "repeat",
  nameKey: "preset.remux.name",
  descKey: "preset.remux.desc",
  input: "files",
  accepts: "media",
  suffix: "_out",
  fields: [
    { key: "format", kind: "select", labelKey: "field.targetFormat", default: "mp4", options: CONTAINER_OPTS },
    { key: "mapAll", kind: "switch", labelKey: "field.mapAll", hintKey: "field.mapAllHint", default: false },
    {
      key: "faststart",
      kind: "switch",
      labelKey: "field.faststart",
      hintKey: "field.faststartHint",
      default: true,
      showIf: (v) => MP4_FAMILY.includes(str(v.format, "mp4")),
    },
  ],
  build({ values, task, outDir, overwrite }) {
    const format = str(values.format, "mp4");
    const output = outputFor(task, outDir, format, "_out");
    const args = [
      overwriteFlag(overwrite),
      "-i",
      task.path,
      // -map is an output option, so it follows the input.
      ...(bool(values.mapAll) ? ["-map", "0"] : []),
      // Stream copy: new container, identical streams, no quality loss.
      "-c",
      "copy",
      ...faststartIf(values, format),
      output,
    ];
    return { args, output };
  },
};

const transcode: Preset = {
  id: "transcode",
  category: "convert",
  icon: "settings",
  nameKey: "preset.transcode.name",
  descKey: "preset.transcode.desc",
  input: "files",
  accepts: "video",
  suffix: "_out",
  fields: [
    { key: "format", kind: "select", labelKey: "field.targetFormat", default: "mp4", options: CONTAINER_OPTS },
    { key: "vcodec", kind: "select", labelKey: "field.vcodec", default: "libx264", options: VCODEC_OPTS },
    {
      key: "qualityMode",
      kind: "select",
      labelKey: "field.qualityMode",
      default: "crf",
      options: QUALITY_MODE_OPTS,
      showIf: (v) => str(v.vcodec, "") !== "copy",
    },
    {
      key: "crf",
      kind: "number",
      labelKey: "field.crf",
      hintKey: "field.crfHint",
      default: 23,
      min: 0,
      max: 51,
      showIf: (v) => str(v.vcodec, "") !== "copy" && str(v.qualityMode, "crf") === "crf",
    },
    {
      key: "bitrate",
      kind: "select",
      labelKey: "field.bitrate",
      default: "4M",
      options: BITRATE_OPTS,
      showIf: (v) => str(v.vcodec, "") !== "copy" && str(v.qualityMode, "crf") === "bitrate",
    },
    {
      key: "preset",
      kind: "select",
      labelKey: "field.encoderPreset",
      hintKey: "field.encoderPresetHint",
      default: "medium",
      options: X264_PRESET_OPTS,
      showIf: (v) => ["libx264", "libx265"].includes(str(v.vcodec, "")),
    },
    {
      key: "scale",
      kind: "select",
      labelKey: "field.resolution",
      default: "keep",
      options: SCALE_OPTS,
      advanced: true,
      showIf: (v) => str(v.vcodec, "") !== "copy",
    },
    {
      key: "fps",
      kind: "select",
      labelKey: "field.fps",
      default: "keep",
      options: FPS_OPTS,
      advanced: true,
      showIf: (v) => str(v.vcodec, "") !== "copy",
    },
    {
      key: "gop",
      kind: "number",
      labelKey: "field.gop",
      hintKey: "field.gopHint",
      default: 0,
      min: 0,
      placeholder: "auto",
      advanced: true,
      showIf: (v) => str(v.vcodec, "") !== "copy",
    },
    {
      key: "pixfmt",
      kind: "switch",
      labelKey: "field.pixfmt",
      hintKey: "field.pixfmtHint",
      default: true,
      advanced: true,
      showIf: (v) => str(v.vcodec, "") !== "copy",
    },
    { key: "acodec", kind: "select", labelKey: "field.acodec", default: "aac", options: ACODEC_OPTS },
    {
      key: "abitrate",
      kind: "select",
      labelKey: "field.abitrate",
      default: "192k",
      options: ABITRATE_OPTS,
      showIf: (v) => !["copy", "none"].includes(str(v.acodec, "aac")),
    },
    {
      key: "channels",
      kind: "select",
      labelKey: "field.channels",
      default: "keep",
      options: [KEEP, ...raw(["1", "2"])],
      advanced: true,
      showIf: (v) => !["copy", "none"].includes(str(v.acodec, "aac")),
    },
    {
      key: "sampleRate",
      kind: "select",
      labelKey: "field.sampleRate",
      default: "keep",
      options: [KEEP, ...raw(["44100", "48000"])],
      advanced: true,
      showIf: (v) => !["copy", "none"].includes(str(v.acodec, "aac")),
    },
    {
      key: "faststart",
      kind: "switch",
      labelKey: "field.faststart",
      hintKey: "field.faststartHint",
      default: true,
      showIf: (v) => MP4_FAMILY.includes(str(v.format, "mp4")),
    },
  ],
  build({ values, task, outDir, overwrite }) {
    const format = str(values.format, "mp4");
    const vcodec = str(values.vcodec, "libx264");
    const acodec = str(values.acodec, "aac");
    const args = [overwriteFlag(overwrite), "-i", task.path];

    if (vcodec === "copy") {
      args.push("-c:v", "copy");
    } else {
      args.push("-c:v", vcodec);
      if (str(values.qualityMode, "crf") === "crf") {
        // Constant Rate Factor: quality-targeted VBR.
        args.push("-crf", String(int(values.crf, 23)));
        // VP9 / AV1 only enter constant-quality mode with -b:v 0.
        if (vcodec === "libvpx-vp9" || vcodec === "libaom-av1") args.push("-b:v", "0");
      } else {
        args.push("-b:v", str(values.bitrate, "4M"));
      }
      if (vcodec === "libx264" || vcodec === "libx265") {
        args.push("-preset", str(values.preset, "medium"));
      }
      // `-s` only appends a scale filter at the end of the graph; the
      // documentation recommends using the scale filter directly.
      const scale = str(values.scale, "keep");
      if (scale !== "keep") args.push("-vf", `scale=-2:${scale}`);
      if (str(values.fps, "keep") !== "keep") args.push("-r", str(values.fps, "keep"));
      if (int(values.gop, 0) > 0) args.push("-g", String(int(values.gop, 0)));
      if (bool(values.pixfmt)) args.push("-pix_fmt", "yuv420p");
    }

    if (acodec === "none") {
      args.push("-an");
    } else {
      args.push("-c:a", acodec);
      if (acodec !== "copy") {
        args.push("-b:a", str(values.abitrate, "192k"));
        if (str(values.channels, "keep") !== "keep") args.push("-ac", str(values.channels, "keep"));
        if (str(values.sampleRate, "keep") !== "keep") args.push("-ar", str(values.sampleRate, "keep"));
      }
    }

    const output = outputFor(task, outDir, format, "_out");
    args.push(...faststartIf(values, format), output);
    return { args, output };
  },
};

const cut: Preset = {
  id: "cut",
  category: "edit",
  icon: "scissors",
  nameKey: "preset.cut.name",
  descKey: "preset.cut.desc",
  input: "files",
  accepts: "video",
  suffix: "_cut",
  fields: [
    {
      key: "seek",
      kind: "select",
      labelKey: "field.seekMode",
      hintKey: "field.seekModeHint",
      default: "fast",
      options: [
        { value: "fast", labelKey: "opt.seekFast" },
        { value: "precise", labelKey: "opt.seekPrecise" },
      ],
    },
    { key: "start", kind: "time", labelKey: "field.startTime", default: "00:00:00", placeholder: "00:01:10" },
    {
      key: "endMode",
      kind: "select",
      labelKey: "field.endMode",
      hintKey: "field.endModeHint",
      default: "duration",
      options: [
        { value: "duration", labelKey: "opt.byDuration" },
        { value: "end", labelKey: "opt.byEndTime" },
      ],
    },
    { key: "duration", kind: "time", labelKey: "field.duration", default: "00:01:00", placeholder: "00:01:00", showIf: (v) => str(v.endMode, "duration") === "duration" },
    { key: "end", kind: "time", labelKey: "field.endTime", default: "00:02:00", placeholder: "00:02:10", showIf: (v) => str(v.endMode, "duration") === "end" },
    { key: "format", kind: "select", labelKey: "field.outputFormat", default: "same", options: [SAME_SOURCE, ...CONTAINER_OPTS] },
  ],
  build({ values, task, outDir, overwrite }) {
    const start = requireTime(values.start, "error.invalidTime");
    let duration: number;
    if (str(values.endMode, "duration") === "duration") {
      duration = requireTime(values.duration, "error.invalidDuration");
    } else {
      // End time is on the source timeline; with `-ss` in front of `-i`
      // ffmpeg resets timestamps, so the cut is expressed as a duration.
      duration = requireTime(values.end, "error.invalidTime") - start;
    }
    if (duration <= 0) throw new PresetError("error.invalidDuration");
    guardStart(task, start);

    const format = str(values.format, "same");
    const ext = format === "same" ? task.ext || "mp4" : format;
    const output = outputFor(task, outDir, ext, "_cut");
    const args = [overwriteFlag(overwrite)];
    if (str(values.seek, "fast") === "fast") {
      // Input seeking jumps to the keyframe before `start` (fast, exact
      // enough for stream copy); `-t` counts from the seek point.
      args.push(...seekArgs(start), "-i", task.path, "-t", formatClock(duration), "-c", "copy");
    } else {
      // Output seeking decodes and discards up to `start`: frame-exact,
      // which only works when re-encoding.
      args.push("-i", task.path, ...seekArgs(start), "-t", formatClock(duration), "-c:v", "libx264", "-crf", "23", "-preset", "veryfast", "-c:a", "aac");
    }
    args.push(output);
    return { args, output };
  },
};

const ROTATION: Record<string, string> = { cw: "270", ccw: "90", "180": "180" };
const TRANSPOSE: Record<string, string> = {
  cw: "transpose=1",
  ccw: "transpose=2",
  "180": "transpose=1,transpose=1",
  hflip: "hflip",
  vflip: "vflip",
};

const rotate: Preset = {
  id: "rotate",
  category: "edit",
  icon: "rotate",
  nameKey: "preset.rotate.name",
  descKey: "preset.rotate.desc",
  input: "files",
  accepts: "video",
  suffix: "_rot",
  fields: [
    {
      key: "mode",
      kind: "select",
      labelKey: "field.rotateMode",
      hintKey: "field.rotateModeHint",
      default: "lossless",
      options: [
        { value: "lossless", labelKey: "opt.rotateLossless" },
        { value: "encode", labelKey: "opt.rotateEncode" },
      ],
    },
    {
      key: "action",
      kind: "select",
      labelKey: "field.rotateAction",
      default: "cw",
      options: [
        { value: "cw", labelKey: "opt.rotateCw" },
        { value: "ccw", labelKey: "opt.rotateCcw" },
        { value: "180", labelKey: "opt.rotate180" },
        { value: "hflip", labelKey: "opt.flipH" },
        { value: "vflip", labelKey: "opt.flipV" },
      ],
      showIf: (v) => str(v.mode, "lossless") === "encode",
    },
    {
      key: "rotateOnly",
      kind: "select",
      labelKey: "field.rotateAction",
      default: "cw",
      options: [
        { value: "cw", labelKey: "opt.rotateCw" },
        { value: "ccw", labelKey: "opt.rotateCcw" },
        { value: "180", labelKey: "opt.rotate180" },
      ],
      showIf: (v) => str(v.mode, "lossless") === "lossless",
    },
    {
      key: "format",
      kind: "select",
      labelKey: "field.outputFormat",
      default: "mp4",
      options: raw(["mp4", "mov"]),
      hintKey: "field.rotateFormatHint",
      showIf: (v) => str(v.mode, "lossless") === "lossless",
    },
    {
      key: "encodeFormat",
      kind: "select",
      labelKey: "field.outputFormat",
      default: "mp4",
      options: raw(["mp4", "mkv", "mov", "webm"]),
      showIf: (v) => str(v.mode, "lossless") === "encode",
    },
  ],
  build({ values, task, outDir, overwrite }) {
    const lossless = str(values.mode, "lossless") === "lossless";
    if (lossless) {
      // `-display_rotation` is an input option in counter-clockwise degrees;
      // with stream copy the value is written as rotation metadata.
      const format = str(values.format, "mp4");
      const output = outputFor(task, outDir, format, "_rot");
      const args = [
        overwriteFlag(overwrite),
        "-display_rotation",
        ROTATION[str(values.rotateOnly, "cw")] ?? "270",
        "-i",
        task.path,
        "-c",
        "copy",
        ...faststartIf(values, format),
        output,
      ];
      return { args, output };
    }
    const format = str(values.encodeFormat, "mp4");
    const output = outputFor(task, outDir, format, "_rot");
    const args = [
      overwriteFlag(overwrite),
      "-i",
      task.path,
      "-vf",
      TRANSPOSE[str(values.action, "cw")] ?? "transpose=1",
      "-c:v",
      "libx264",
      "-crf",
      "23",
      "-preset",
      "medium",
      "-c:a",
      "copy",
      ...faststartIf(values, format),
      output,
    ];
    return { args, output };
  },
};

const mux: Preset = {
  id: "mux",
  category: "edit",
  icon: "merge",
  nameKey: "preset.mux.name",
  descKey: "preset.mux.desc",
  input: "files",
  accepts: "video",
  suffix: "_mux",
  fields: [
    {
      key: "audio",
      kind: "file",
      labelKey: "field.audioFile",
      hintKey: "field.audioFileHint",
      default: "",
      accept: ["mp3", "m4a", "aac", "wav", "flac", "ogg", "opus", "ac3", "mp4", "mkv"],
    },
    {
      key: "acodec",
      kind: "select",
      labelKey: "field.audioCodec",
      default: "aac",
      options: [
        { value: "aac", labelKey: "opt.acodec.aac" },
        { value: "copy", labelKey: "opt.streamCopy" },
        { value: "libmp3lame", labelKey: "opt.acodec.mp3" },
      ],
    },
    { key: "shortest", kind: "switch", labelKey: "field.shortest", hintKey: "field.shortestHint", default: false },
    { key: "format", kind: "select", labelKey: "field.outputFormat", default: "mp4", options: raw(["mp4", "mkv", "mov"]) },
  ],
  build({ values, task, outDir, overwrite }) {
    const audio = str(values.audio, "").trim();
    if (!audio) throw new PresetError("error.audioRequired");
    if (samePath(audio, task.path)) throw new PresetError("error.audioSameAsInput");
    const format = str(values.format, "mp4");
    const output = outputFor(task, outDir, format, "_mux");
    const args = [
      overwriteFlag(overwrite),
      "-i",
      task.path,
      "-i",
      audio,
      // Explicit maps: video from the first input, audio from the second.
      "-map",
      "0:v:0",
      "-map",
      "1:a:0",
      "-c:v",
      "copy",
      "-c:a",
      str(values.acodec, "aac"),
      ...(bool(values.shortest) ? ["-shortest"] : []),
      ...faststartIf(values, format),
      output,
    ];
    return { args, output };
  },
};

const extractAudio: Preset = {
  id: "extract_audio",
  category: "audio",
  icon: "music",
  nameKey: "preset.extractAudio.name",
  descKey: "preset.extractAudio.desc",
  input: "files",
  accepts: "media",
  suffix: "_audio",
  fields: [
    { key: "format", kind: "select", labelKey: "field.audioFormat", default: "mp3", options: AUDIO_FORMAT_OPTS },
    {
      key: "codec",
      kind: "select",
      labelKey: "field.audioCodec",
      default: "auto",
      options: [
        { value: "auto", labelKey: "opt.autoByFormat" },
        { value: "copy", labelKey: "opt.streamCopy" },
        { value: "libmp3lame", labelKey: "opt.acodec.mp3" },
        { value: "aac", labelKey: "opt.acodec.aac" },
        { value: "libopus", labelKey: "opt.acodec.opus" },
        { value: "libvorbis", labelKey: "opt.acodec.vorbis" },
        { value: "flac", labelKey: "opt.acodec.flac" },
        { value: "pcm_s16le", labelKey: "opt.acodec.pcm" },
      ],
    },
    {
      key: "vbrQuality",
      kind: "number",
      labelKey: "field.vbrQuality",
      hintKey: "field.vbrQualityHint",
      default: 2,
      min: 0,
      max: 9,
      showIf: (v) => effectiveAudioCodec(v) === "libmp3lame",
    },
    {
      key: "abitrate",
      kind: "select",
      labelKey: "field.abitrate",
      default: "192k",
      options: ABITRATE_OPTS,
      showIf: (v) => ["aac", "libopus", "libvorbis"].includes(effectiveAudioCodec(v)),
    },
  ],
  build({ values, task, outDir, overwrite }) {
    const format = str(values.format, "mp3");
    const codec = effectiveAudioCodec(values);
    const output = outputFor(task, outDir, format, "_audio");
    const args = [overwriteFlag(overwrite), "-i", task.path, "-vn"];
    if (codec === "copy") {
      args.push("-c:a", "copy");
    } else {
      args.push("-c:a", codec);
      if (codec === "libmp3lame") {
        // VBR quality scale for LAME: 0 best .. 9 worst.
        args.push("-q:a", String(int(values.vbrQuality, 2)));
      } else {
        args.push("-b:a", str(values.abitrate, "192k"));
      }
    }
    args.push(output);
    return { args, output };
  },
};

const cutAudio: Preset = {
  id: "cut_audio",
  category: "audio",
  icon: "scissors",
  nameKey: "preset.cutAudio.name",
  descKey: "preset.cutAudio.desc",
  input: "files",
  accepts: "audio",
  suffix: "_cut",
  fields: [
    {
      key: "mode",
      kind: "select",
      labelKey: "field.cutAudioMode",
      hintKey: "field.cutAudioModeHint",
      default: "copy",
      options: [
        { value: "copy", labelKey: "opt.audioCutCopy" },
        { value: "encode", labelKey: "opt.audioCutEncode" },
      ],
    },
    { key: "start", kind: "time", labelKey: "field.startTime", default: "00:00:00", placeholder: "00:03:08" },
    {
      key: "endMode",
      kind: "select",
      labelKey: "field.endMode",
      hintKey: "field.endModeHint",
      default: "duration",
      options: [
        { value: "duration", labelKey: "opt.byDuration" },
        { value: "end", labelKey: "opt.byEndTime" },
      ],
    },
    {
      key: "duration",
      kind: "time",
      labelKey: "field.duration",
      default: "00:01:00",
      placeholder: "00:02:27",
      showIf: (v) => str(v.endMode, "duration") === "duration",
    },
    {
      key: "end",
      kind: "time",
      labelKey: "field.endTime",
      default: "00:05:35",
      placeholder: "00:05:35",
      showIf: (v) => str(v.endMode, "duration") === "end",
    },
    { key: "format", kind: "select", labelKey: "field.outputFormat", default: "same", options: [SAME_SOURCE, ...AUDIO_FORMAT_OPTS] },
    {
      key: "codec",
      kind: "select",
      labelKey: "field.audioCodec",
      default: "auto",
      options: [
        { value: "auto", labelKey: "opt.autoByFormat" },
        { value: "libmp3lame", labelKey: "opt.acodec.mp3" },
        { value: "aac", labelKey: "opt.acodec.aac" },
        { value: "libopus", labelKey: "opt.acodec.opus" },
        { value: "libvorbis", labelKey: "opt.acodec.vorbis" },
        { value: "ac3", labelKey: "opt.acodec.ac3" },
        { value: "flac", labelKey: "opt.acodec.flac" },
        { value: "pcm_s16le", labelKey: "opt.acodec.pcm" },
      ],
      showIf: (v) => str(v.mode, "copy") === "encode",
    },
    {
      key: "bitrateMode",
      kind: "select",
      labelKey: "field.bitrateMode",
      hintKey: "field.bitrateModeHint",
      default: "cbr",
      options: [
        { value: "cbr", labelKey: "opt.rateCbr" },
        { value: "vbr", labelKey: "opt.rateVbr" },
      ],
      showIf: (v) => str(v.mode, "copy") === "encode" && cutAudioMp3(v),
    },
    {
      key: "abitrate",
      kind: "select",
      labelKey: "field.abitrate",
      default: "192k",
      options: ABITRATE_OPTS,
      showIf: (v) =>
        str(v.mode, "copy") === "encode" &&
        cutAudioLossy(v) &&
        !(cutAudioMp3(v) && str(v.bitrateMode, "cbr") === "vbr"),
    },
    {
      key: "vbrQuality",
      kind: "number",
      labelKey: "field.vbrQuality",
      hintKey: "field.vbrQualityHint",
      default: 2,
      min: 0,
      max: 9,
      showIf: (v) =>
        str(v.mode, "copy") === "encode" && cutAudioMp3(v) && str(v.bitrateMode, "cbr") === "vbr",
    },
    {
      key: "sampleRate",
      kind: "select",
      labelKey: "field.sampleRate",
      default: "keep",
      options: [KEEP, ...raw(["8000", "16000", "22050", "44100", "48000"])],
      advanced: true,
      showIf: (v) => str(v.mode, "copy") === "encode",
    },
    {
      key: "channels",
      kind: "select",
      labelKey: "field.channels",
      default: "keep",
      options: [KEEP, ...raw(["1", "2"])],
      advanced: true,
      showIf: (v) => str(v.mode, "copy") === "encode",
    },
  ],
  build({ values, task, outDir, overwrite }) {
    const start = requireTime(values.start, "error.invalidTime");
    const byEnd = str(values.endMode, "duration") === "end";
    const end = byEnd ? requireTime(values.end, "error.invalidTime") : 0;
    const duration = byEnd ? end - start : requireTime(values.duration, "error.invalidDuration");
    if (duration <= 0) throw new PresetError("error.invalidDuration");
    guardStart(task, start);

    const format = str(values.format, "same");
    const ext = format === "same" ? task.ext || "mp3" : format;
    const output = outputFor(task, outDir, ext, "_cut");
    const args = [overwriteFlag(overwrite)];

    if (str(values.mode, "copy") !== "encode") {
      // Stream copy: seek on the input (fast, jumps to the previous packet /
      // frame boundary) and bound the output with -t; tags and encoding stay
      // untouched. `-ss` before `-i` resets timestamps, so an end time is
      // converted to a duration first.
      args.push(...seekArgs(start), "-i", task.path, "-t", formatClock(duration), "-vn", "-c", "copy");
      args.push(output);
      return { args, output };
    }

    const codec = cutAudioCodec(values, ext);
    // Re-encoding: seek on the output so everything before `start` is decoded
    // and discarded — sample-exact, matching the reference command
    // `-i in.mp3 -ss 00:03:08 -to 00:05:35 -c:a libmp3lame -b:a 192k out.mp3`.
    args.push("-i", task.path, ...seekArgs(start), "-vn");
    if (byEnd) {
      // With output seeking, -to is still on the source timeline.
      args.push("-to", formatClock(end));
    } else {
      args.push("-t", formatClock(duration));
    }
    args.push("-c:a", codec);
    if (codec === "libmp3lame" && str(values.bitrateMode, "cbr") === "vbr") {
      // LAME VBR quality scale: 0 best .. 9 worst.
      args.push("-q:a", String(Math.min(9, Math.max(0, int(values.vbrQuality, 2)))));
    } else if (LOSSY_AUDIO_CODECS.includes(codec)) {
      args.push("-b:a", str(values.abitrate, "192k"));
    }
    if (str(values.sampleRate, "keep") !== "keep") args.push("-ar", str(values.sampleRate, "keep"));
    if (str(values.channels, "keep") !== "keep") args.push("-ac", str(values.channels, "keep"));
    args.push(output);
    return { args, output };
  },
};

const removeAudio: Preset = {
  id: "remove_audio",
  category: "audio",
  icon: "musicOff",
  nameKey: "preset.removeAudio.name",
  descKey: "preset.removeAudio.desc",
  input: "files",
  accepts: "video",
  suffix: "_no_audio",
  fields: [
    { key: "format", kind: "select", labelKey: "field.outputFormat", default: "same", options: [SAME_SOURCE, ...CONTAINER_OPTS] },
  ],
  build({ values, task, outDir, overwrite }) {
    const format = str(values.format, "same");
    const ext = format === "same" ? task.ext || "mp4" : format;
    const output = outputFor(task, outDir, ext, "_no_audio");
    const args = [
      overwriteFlag(overwrite),
      "-i",
      task.path,
      "-map",
      "0:v:0",
      "-an",
      "-c:v",
      "copy",
      ...faststartIf(values, ext),
      output,
    ];
    return { args, output };
  },
};

/** drawtext x/y expressions per anchor, with a margin from the frame edge. */
const WATERMARK_POS: Record<string, (m: number) => [string, string]> = {
  tl: (m) => [`${m}`, `${m}`],
  tr: (m) => [`w-text_w-${m}`, `${m}`],
  bl: (m) => [`${m}`, `h-text_h-${m}`],
  br: (m) => [`w-text_w-${m}`, `h-text_h-${m}`],
  center: () => [`(w-text_w)/2`, `(h-text_h)/2`],
};

const watermark: Preset = {
  id: "watermark",
  category: "visual",
  icon: "text",
  nameKey: "preset.watermark.name",
  descKey: "preset.watermark.desc",
  input: "files",
  accepts: "video",
  suffix: "_wm",
  fields: [
    { key: "text", kind: "textarea", labelKey: "field.watermarkText", default: "HiFFmpeg" },
    {
      key: "position",
      kind: "select",
      labelKey: "field.position",
      default: "br",
      options: [
        { value: "br", labelKey: "opt.pos.br" },
        { value: "bl", labelKey: "opt.pos.bl" },
        { value: "tr", labelKey: "opt.pos.tr" },
        { value: "tl", labelKey: "opt.pos.tl" },
        { value: "center", labelKey: "opt.pos.center" },
        { value: "random", labelKey: "opt.pos.random" },
      ],
    },
    { key: "fontsize", kind: "number", labelKey: "field.fontSize", default: 48, min: 4, max: 2000 },
    { key: "fontcolor", kind: "text", labelKey: "field.fontColor", hintKey: "field.fontColorHint", default: "white" },
    { key: "alpha", kind: "number", labelKey: "field.opacity", default: 0.8, min: 0, max: 1, step: 0.05 },
    { key: "margin", kind: "number", labelKey: "field.margin", default: 16, min: 0 },
    { key: "box", kind: "switch", labelKey: "field.textBox", default: false },
    {
      key: "fontfile",
      kind: "file",
      labelKey: "field.fontFile",
      hintKey: "field.fontFileHint",
      default: "",
      accept: ["ttf", "otf", "ttc"],
      advanced: true,
    },
    { key: "crf", kind: "number", labelKey: "field.crf", default: 23, min: 0, max: 51, advanced: true },
  ],
  build({ values, task, outDir, overwrite }) {
    const text = str(values.text, "").replace(/\r?\n/g, " ").trim();
    if (!text) throw new PresetError("error.textRequired");
    const color = str(values.fontcolor, "white").trim();
    if (!/^(0x[0-9a-f]+|[a-z]+)$/i.test(color)) throw new PresetError("error.invalidColor");
    let anchor = str(values.position, "br");
    if (anchor === "random") {
      const anchors = Object.keys(WATERMARK_POS);
      anchor = anchors[Math.floor(Math.random() * anchors.length)] ?? "br";
    }
    const margin = Math.max(0, int(values.margin, 16));
    const [x, y] = (WATERMARK_POS[anchor] ?? WATERMARK_POS.br)(margin);
    const alpha = Math.min(1, Math.max(0, num(values.alpha, 0.8)));
    const fontfile = str(values.fontfile, "").trim();
    const drawtext = [
      `drawtext=text=${escapeFilterText(text)}`,
      `fontsize=${int(values.fontsize, 48)}`,
      `fontcolor=${color}@${alpha}`,
      `x=${x}`,
      `y=${y}`,
      bool(values.box) ? "box=1:boxcolor=black@0.4:boxborderw=10" : "",
      fontfile ? `fontfile=${escapeFilterPath(fontfile)}` : "",
      // Literal text: no %{...} expansion.
      "expansion=none",
    ]
      .filter(Boolean)
      .join(":");
    const ext = task.ext || "mp4";
    const output = outputFor(task, outDir, ext, "_wm");
    const args = [
      overwriteFlag(overwrite),
      "-i",
      task.path,
      "-vf",
      drawtext,
      "-c:v",
      "libx264",
      "-crf",
      String(int(values.crf, 23)),
      "-preset",
      "medium",
      "-c:a",
      "copy",
      ...faststartIf(values, ext),
      output,
    ];
    return { args, output };
  },
};

/** overlay x/y expressions per anchor, with a margin from the frame edge. */
const IMAGE_WM_POS: Record<string, (m: number) => [string, string]> = {
  tl: (m) => [`${m}`, `${m}`],
  tr: (m) => [`main_w-overlay_w-${m}`, `${m}`],
  bl: (m) => [`${m}`, `main_h-overlay_h-${m}`],
  br: (m) => [`main_w-overlay_w-${m}`, `main_h-overlay_h-${m}`],
  center: () => [`(main_w-overlay_w)/2`, `(main_h-overlay_h)/2`],
};

const imageWatermark: Preset = {
  id: "image_watermark",
  category: "visual",
  icon: "image",
  nameKey: "preset.imageWatermark.name",
  descKey: "preset.imageWatermark.desc",
  input: "files",
  accepts: "video",
  suffix: "_logo",
  fields: [
    {
      key: "logo",
      kind: "file",
      labelKey: "field.logoImage",
      hintKey: "field.logoImageHint",
      default: "",
      accept: ["png", "webp", "gif", "jpg", "jpeg", "bmp", "tif", "tiff"],
    },
    {
      key: "position",
      kind: "select",
      labelKey: "field.position",
      default: "br",
      options: [
        { value: "br", labelKey: "opt.pos.br" },
        { value: "bl", labelKey: "opt.pos.bl" },
        { value: "tr", labelKey: "opt.pos.tr" },
        { value: "tl", labelKey: "opt.pos.tl" },
        { value: "center", labelKey: "opt.pos.center" },
        { value: "random", labelKey: "opt.pos.random" },
      ],
    },
    { key: "scale", kind: "number", labelKey: "field.logoScale", hintKey: "field.logoScaleHint", default: 20, min: 1, max: 100 },
    { key: "opacity", kind: "number", labelKey: "field.opacity", hintKey: "field.logoOpacityHint", default: 100, min: 5, max: 100 },
    { key: "margin", kind: "number", labelKey: "field.margin", default: 16, min: 0 },
    { key: "crf", kind: "number", labelKey: "field.crf", default: 23, min: 0, max: 51, advanced: true },
  ],
  build({ values, task, outDir, overwrite }) {
    const logo = str(values.logo, "").trim();
    if (!logo) throw new PresetError("error.logoRequired");
    let anchor = str(values.position, "br");
    if (anchor === "random") {
      const anchors = Object.keys(IMAGE_WM_POS);
      anchor = anchors[Math.floor(Math.random() * anchors.length)] ?? "br";
    }
    const margin = Math.max(0, int(values.margin, 16));
    const [x, y] = (IMAGE_WM_POS[anchor] ?? IMAGE_WM_POS.br)(margin);
    const opacity = Math.min(100, Math.max(5, int(values.opacity, 100)));
    // Scale to a percentage of the video's own width (even px). The width is
    // known from the ffprobe done when the file was staged; without it the
    // logo keeps its original size.
    const videoWidth = task.media?.video?.width ?? 0;
    const scale = Math.min(100, Math.max(1, int(values.scale, 20)));
    const targetW = videoWidth > 0 ? Math.max(2, Math.trunc(((videoWidth * scale) / 100 / 2)) * 2) : 0;
    // The image keeps its own transparency; opacity just multiplies the alpha.
    const chain: string[] = [];
    if (opacity < 100) chain.push("format=rgba", `colorchannelmixer=aa=${(opacity / 100).toFixed(2)}`);
    if (targetW > 0) chain.push(`scale=${targetW}:-2`);
    const filter = chain.length
      ? `[1:v]${chain.join(",")}[wm];[0:v][wm]overlay=x=${x}:y=${y}[v]`
      : `[0:v][1:v]overlay=x=${x}:y=${y}[v]`;
    const ext = task.ext || "mp4";
    const output = outputFor(task, outDir, ext, "_logo");
    const args = [
      overwriteFlag(overwrite),
      "-i",
      task.path,
      "-i",
      logo,
      "-filter_complex",
      filter,
      "-map",
      "[v]",
      "-map",
      "0:a?",
      "-c:v",
      "libx264",
      "-crf",
      String(int(values.crf, 23)),
      "-preset",
      "medium",
      "-c:a",
      "copy",
      ...faststartIf(values, ext),
      output,
    ];
    return { args, output };
  },
};

const gif: Preset = {
  id: "gif",
  category: "visual",
  icon: "gif",
  nameKey: "preset.gif.name",
  descKey: "preset.gif.desc",
  input: "files",
  accepts: "video",
  fields: [
    { key: "start", kind: "time", labelKey: "field.startTime", default: "00:00:00", placeholder: "00:00:08" },
    { key: "duration", kind: "time", labelKey: "field.duration", default: "00:00:04", placeholder: "00:00:04" },
    { key: "fps", kind: "number", labelKey: "field.gifFps", default: 10, min: 1, max: 60 },
    { key: "width", kind: "number", labelKey: "field.gifWidth", default: 480, min: 16, max: 7680 },
    { key: "palette", kind: "switch", labelKey: "field.palette", hintKey: "field.paletteHint", default: true },
  ],
  build({ values, task, outDir, overwrite }) {
    const start = requireTime(values.start, "error.invalidTime");
    const duration = requireTime(values.duration, "error.invalidDuration");
    if (duration <= 0) throw new PresetError("error.invalidDuration");
    guardStart(task, start);
    const scale = `fps=${int(values.fps, 10)},scale=${int(values.width, 480)}:-2:flags=lanczos`;
    const output = outputFor(task, outDir, "gif");
    const args = [overwriteFlag(overwrite), ...seekArgs(start), "-i", task.path, "-t", formatClock(duration)];
    if (bool(values.palette)) {
      // One-pass palette: generate and apply in the same graph for clean colors.
      args.push(
        "-filter_complex",
        `${scale},split[a][b];[a]palettegen=stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=5`,
      );
    } else {
      args.push("-vf", scale);
    }
    args.push(output);
    return { args, output };
  },
};

const frames: Preset = {
  id: "frames",
  category: "image",
  icon: "image",
  nameKey: "preset.frames.name",
  descKey: "preset.frames.desc",
  input: "files",
  accepts: "video",
  fields: [
    {
      key: "mode",
      kind: "select",
      labelKey: "field.captureMode",
      default: "sequence",
      options: [
        { value: "sequence", labelKey: "opt.framesSequence" },
        { value: "snapshot", labelKey: "opt.framesSnapshot" },
      ],
    },
    { key: "fps", kind: "number", labelKey: "field.framesPerSecond", hintKey: "field.framesPerSecondHint", default: 1, min: 0.1, max: 120, step: 0.5, showIf: (v) => str(v.mode, "sequence") === "sequence" },
    { key: "start", kind: "time", labelKey: "field.startTime", default: "00:00:00", placeholder: "00:00:00", showIf: (v) => str(v.mode, "sequence") === "sequence" },
    { key: "duration", kind: "time", labelKey: "field.duration", hintKey: "field.durationOptional", default: "", placeholder: "00:00:30", showIf: (v) => str(v.mode, "sequence") === "sequence" },
    { key: "at", kind: "time", labelKey: "field.captureAt", default: "00:00:10", placeholder: "00:00:10", showIf: (v) => str(v.mode, "sequence") === "snapshot" },
    { key: "format", kind: "select", labelKey: "field.imageFormat", default: "jpg", options: IMAGE_FORMAT_OPTS },
    { key: "width", kind: "number", labelKey: "field.maxWidth", hintKey: "field.maxWidthHint", default: 0, min: 0, placeholder: "auto" },
  ],
  build({ values, task, outDir, overwrite }) {
    const format = str(values.format, "jpg");
    const quality = format === "jpg" ? ["-q:v", "2"] : [];
    const width = int(values.width, 0);
    const scale = width > 0 ? `scale=${width}:-2` : "";
    const baseDir = outDir || task.dir;

    if (str(values.mode, "sequence") === "snapshot") {
      const at = requireTime(values.at, "error.invalidTime");
      guardStart(task, at);
      const stamp = formatClock(at).replace(/:/g, "-");
      const output = joinPath(baseDir, `${task.name}_${stamp}.${format}`);
      const args = [
        overwriteFlag(overwrite),
        ...seekArgs(at),
        "-i",
        task.path,
        "-frames:v",
        "1",
        ...(scale ? ["-vf", scale] : []),
        ...quality,
        output,
      ];
      return { args, output };
    }

    const fps = num(values.fps, 1);
    if (!(fps > 0)) throw new PresetError("error.invalidFps");
    const start = requireTime(values.start, "error.invalidTime");
    guardStart(task, start);
    const durationText = str(values.duration, "").trim();
    const duration = durationText ? requireTime(durationText, "error.invalidDuration") : null;
    if (duration !== null && duration <= 0) throw new PresetError("error.invalidDuration");
    // One image per tick, written into a folder named after the source.
    const outputDir = joinPath(baseDir, task.name);
    const output = joinPath(outputDir, `${task.name}_%04d.${format}`);
    const args = [
      overwriteFlag(overwrite),
      ...seekArgs(start),
      "-i",
      task.path,
      ...(duration !== null ? ["-t", formatClock(duration)] : []),
      "-vf",
      `fps=${fps}${scale ? `,${scale}` : ""}`,
      ...quality,
      output,
    ];
    return { args, output, outputDir, multi: true };
  },
};

const imagesToVideo: Preset = {
  id: "images_to_video",
  category: "image",
  icon: "film",
  nameKey: "preset.imagesToVideo.name",
  descKey: "preset.imagesToVideo.desc",
  input: "folder",
  accepts: "folder",
  fields: [
    { key: "pattern", kind: "text", labelKey: "field.filePattern", default: "", wide: true, placeholder: "image_%04d.jpg", hintKey: "field.filePatternHint" },
    { key: "startNumber", kind: "number", labelKey: "field.startNumber", default: 1, min: 0 },
    { key: "fps", kind: "number", labelKey: "field.imageRate", hintKey: "field.imageRateHint", default: 1, min: 0.1, max: 60, step: 0.1 },
    { key: "outputFps", kind: "number", labelKey: "field.outputFps", default: 30, min: 1, max: 120 },
    { key: "scale", kind: "select", labelKey: "field.resolution", default: "keep", options: [KEEP, { value: "480", labelKey: "opt.480p" }, { value: "720", labelKey: "opt.720p" }, { value: "1080", labelKey: "opt.1080p" }] },
  ],
  build({ values, task, outDir }) {
    const pattern = str(values.pattern, "").trim();
    if (!pattern) throw new PresetError("error.patternRequired");
    if (!/%0?\d*d/.test(pattern)) throw new PresetError("error.patternInvalid");
    const scale = str(values.scale, "keep");
    // yuv420p (and libx264) need even dimensions.
    const vf = scale === "keep" ? "scale=trunc(iw/2)*2:trunc(ih/2)*2" : `scale=-2:${scale}`;
    const output = outputFor(task, outDir, "mp4");
    const args = [
      // image2 demuxer: input rate = how long each picture is shown.
      "-y",
      "-framerate",
      String(num(values.fps, 1)),
      "-start_number",
      String(int(values.startNumber, 1)),
      "-i",
      joinPath(task.path, pattern),
      "-vf",
      vf,
      "-c:v",
      "libx264",
      "-pix_fmt",
      "yuv420p",
      "-r",
      String(int(values.outputFps, 30)),
      "-movflags",
      "+faststart",
      output,
    ];
    return { args, output };
  },
};

/**
 * Placeholder output standing in for the recording's audio pipe in the
 * command preview. Before a real start, stores/recording.ts swaps it for the
 * per-session pipe served by the Rust side (`recaudio::pipe_name`).
 */
export const REC_AUDIO_PIPE = "\\\\.\\pipe\\hiffmpeg-rec-audio";

/** The monitor rectangle the recorder tab's source picker stores. */
export interface SourceRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** The rect stored next to `source`, or null when absent / malformed. */
export function sourceRectOf(value: unknown): SourceRect | null {
  if (!value || typeof value !== "object") return null;
  const r = value as Partial<SourceRect>;
  if (
    typeof r.x !== "number" ||
    typeof r.y !== "number" ||
    typeof r.width !== "number" ||
    typeof r.height !== "number"
  ) {
    return null;
  }
  return { x: r.x, y: r.y, width: r.width, height: r.height };
}

const screenRecord: Preset = {
  id: "screen_record",
  category: "record",
  icon: "monitor",
  nameKey: "preset.screenRecord.name",
  descKey: "preset.screenRecord.desc",
  input: "none",
  accepts: "media",
  // Its own tab with an immediate start; a graceful stop finishes the file.
  standalone: true,
  fields: [
    { key: "output", kind: "file", labelKey: "field.outputFile", default: "", save: true, accept: ["mp4", "mkv", "mov"] },
    { key: "region", kind: "switch", labelKey: "field.captureRegion", default: false, showIf: (v) => !str(v.source, "") },
    { key: "x", kind: "number", labelKey: "field.offsetX", default: 0, min: 0, showIf: (v) => bool(v.region) && !str(v.source, "") },
    { key: "y", kind: "number", labelKey: "field.offsetY", default: 0, min: 0, showIf: (v) => bool(v.region) && !str(v.source, "") },
    { key: "width", kind: "number", labelKey: "field.regionWidth", default: 1920, min: 16, showIf: (v) => bool(v.region) && !str(v.source, "") },
    { key: "height", kind: "number", labelKey: "field.regionHeight", default: 1080, min: 16, showIf: (v) => bool(v.region) && !str(v.source, "") },
    { key: "framerate", kind: "select", labelKey: "field.captureFps", default: "30", options: raw(["15", "24", "30", "60"]) },
    { key: "qualityMode", kind: "select", labelKey: "field.qualityMode", default: "crf", options: QUALITY_MODE_OPTS },
    { key: "crf", kind: "number", labelKey: "field.crf", default: 23, min: 0, max: 51, showIf: (v) => str(v.qualityMode, "crf") === "crf" },
    { key: "bitrate", kind: "select", labelKey: "field.bitrate", default: "4M", options: raw(["1M", "2M", "4M", "8M"]), showIf: (v) => str(v.qualityMode, "crf") === "bitrate" },
    { key: "preset", kind: "select", labelKey: "field.encoderPreset", default: "fast", options: raw(["ultrafast", "superfast", "veryfast", "faster", "fast", "medium"]) },
    { key: "abitrate", kind: "select", labelKey: "field.abitrate", default: "128k", options: raw(["96k", "128k", "192k", "256k"]), showIf: (v) => bool(v.systemAudio) || bool(v.micEnabled) },
    { key: "pixfmt", kind: "switch", labelKey: "field.pixfmt", hintKey: "field.pixfmtHint", default: true, advanced: true },
  ],
  build({ values }) {
    const output = str(values.output, "").trim();
    if (!output) throw new PresetError("error.outputRequired");
    const args: string[] = [];
    const srcRect = str(values.source, "") ? sourceRectOf(values.sourceRect) : null;
    if (srcRect) {
      // A display picked in the source panel: crop gdigrab to that monitor.
      args.push(
        "-offset_x",
        String(Math.trunc(srcRect.x)),
        "-offset_y",
        String(Math.trunc(srcRect.y)),
        "-video_size",
        `${Math.trunc(srcRect.width)}x${Math.trunc(srcRect.height)}`,
      );
    } else if (bool(values.region)) {
      // gdigrab input options: crop the capture to a rectangle of the desktop.
      args.push(
        "-offset_x",
        String(int(values.x, 0)),
        "-offset_y",
        String(int(values.y, 0)),
        "-video_size",
        `${int(values.width, 1920)}x${int(values.height, 1080)}`,
      );
    }
    args.push("-f", "gdigrab", "-framerate", str(values.framerate, "30"));
    if (!bool(values.drawMouse)) args.push("-draw_mouse", "0");
    // Stamp frames with the arrival wall clock. gdigrab's nominal frame
    // counting falls behind real time whenever the encoder lags (frames are
    // dropped), and the video track would drift against the audio track more
    // the longer the recording runs. The audio input must NOT get this
    // option: wallclock stamps hit when ffmpeg reads a packet, and the
    // video-paced demux loop reads the pipe in bursts — a backlog read in
    // one gulp stamps a seconds-long span with one instant and corrupts the
    // audio timeline. Sample-count timestamps (what the WAV demuxer derives
    // from the byte stream) are inherently real-time because the writer
    // paces 20 ms chunks, so the audio track never drifts on its own.
    args.push("-use_wallclock_as_timestamps", "1");
    args.push("-i", "desktop");
    const hasAudio = bool(values.systemAudio) || bool(values.micEnabled);
    if (hasAudio) {
      // Native capture (loopback + mic, mixed in Rust) streams this pipe as a
      // WAV stream of 48 kHz stereo f32 (the Rust side writes the header);
      // the placeholder is swapped for the session pipe before start. Regular
      // WAV timestamps pair with the wallclock video above: both timelines
      // advance at real-time pace, so the mux lines the tracks up.
      args.push("-f", "wav", "-i", REC_AUDIO_PIPE);
    }
    args.push("-fps_mode:v", "vfr", "-c:v", "libx264", "-preset", str(values.preset, "fast"));
    if (str(values.qualityMode, "crf") === "crf") {
      args.push("-crf", String(int(values.crf, 23)));
    } else {
      args.push("-b:v", str(values.bitrate, "4M"));
    }
    if (bool(values.pixfmt)) args.push("-pix_fmt", "yuv420p");
    if (hasAudio) args.push("-c:a", "aac", "-b:a", str(values.abitrate, "128k"));
    // The target was just chosen in a save dialog, so overwriting is intended.
    args.push("-y", output);
    return { args, output, outputDir: splitPath(output).dir || undefined };
  },
};

const streamRecord: Preset = {
  id: "stream_record",
  category: "record",
  icon: "cast",
  nameKey: "preset.streamRecord.name",
  descKey: "preset.streamRecord.desc",
  input: "url",
  accepts: "media",
  // Its own tab with an immediate start; a graceful stop finishes the file.
  standalone: true,
  fields: [
    { key: "url", kind: "text", labelKey: "field.streamUrl", default: "", wide: true, placeholder: "rtsp:// / rtmp:// / https://…/playlist.m3u8" },
    { key: "format", kind: "select", labelKey: "field.outputFormat", default: "mp4", options: raw(["mp4", "ts", "flv", "mkv"]) },
    {
      key: "mode",
      kind: "select",
      labelKey: "field.streamMode",
      default: "copy",
      options: [
        { value: "copy", labelKey: "opt.streamCopy" },
        { value: "transcode", labelKey: "opt.transcode" },
      ],
    },
    { key: "duration", kind: "time", labelKey: "field.recordDuration", hintKey: "field.recordDurationHint", default: "", placeholder: "00:08:20" },
    { key: "segment", kind: "switch", labelKey: "field.segment", hintKey: "field.segmentHint", default: false },
    { key: "segmentTime", kind: "number", labelKey: "field.segmentTime", default: 120, min: 1, showIf: (v) => bool(v.segment) },
    { key: "mapAll", kind: "switch", labelKey: "field.mapAll", default: true, advanced: true },
  ],
  build({ values, task, outDir, overwrite }) {
    const url = str(values.url, "").trim();
    if (!url) throw new PresetError("error.urlRequired");
    if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(url)) throw new PresetError("error.invalidUrl");
    const format = str(values.format, "mp4");
    const segment = bool(values.segment);
    const args = [overwriteFlag(overwrite)];
    // Everything after the input is an output option (codecs, mapping, muxer).
    args.push("-i", url);
    if (str(values.mode, "copy") === "copy") {
      args.push("-c", "copy");
    } else {
      args.push("-c:v", "libx264", "-preset", "veryfast", "-crf", "23", "-c:a", "aac", "-b:a", "128k");
    }
    if (bool(values.mapAll)) args.push("-map", "0");
    if (segment) {
      // A segment can only start on a keyframe: when transcoding, force
      // one at every split point so segments keep the requested length.
      if (str(values.mode, "copy") !== "copy") {
        args.push("-force_key_frames", `expr:gte(t,n_forced*${int(values.segmentTime, 120)})`);
      }
      // segment muxer: roll to a new file every segmentTime seconds.
      args.push(
        "-f",
        "segment",
        "-segment_time",
        String(int(values.segmentTime, 120)),
        "-segment_format",
        format,
        "-reset_timestamps",
        "1",
      );
    }
    const durationText = str(values.duration, "").trim();
    if (durationText) {
      const duration = requireTime(durationText, "error.invalidDuration");
      if (duration <= 0) throw new PresetError("error.invalidDuration");
      args.push("-t", formatClock(duration));
    }
    const dir = outDir || task.dir;
    const output = joinPath(dir, segment ? `${task.name}_%03d.${format}` : `${task.name}.${format}`);
    args.push(output);
    return { args, output, outputDir: dir || undefined, multi: segment };
  },
};

const custom: Preset = {
  id: "custom",
  category: "custom",
  icon: "terminal",
  nameKey: "preset.custom.name",
  descKey: "preset.custom.desc",
  input: "files",
  accepts: "media",
  suffix: "_out",
  fields: [
    { key: "inputArgs", kind: "text", labelKey: "field.inputArgs", hintKey: "field.inputArgsHint", default: "", placeholder: "-ss 00:01:00" },
    { key: "outputArgs", kind: "text", labelKey: "field.outputArgs", hintKey: "field.outputArgsHint", default: "", placeholder: "-t 60 -c copy" },
    { key: "ext", kind: "text", labelKey: "field.outputExt", default: "mp4" },
  ],
  build({ values, task, outDir, overwrite }) {
    const ext = (str(values.ext, "mp4") || "mp4").replace(/^\./, "").toLowerCase();
    const output = outputFor(task, outDir, ext, "_out");
    // {input} / {output} stand in for the task's paths.
    const substitute = (token: string) =>
      token.replace(/\{input\}/g, task.path).replace(/\{output\}/g, output);
    const inputArgs = tokenize(str(values.inputArgs, "")).map(substitute);
    const outputArgs = tokenize(str(values.outputArgs, "")).map(substitute);
    const args = [overwriteFlag(overwrite), ...inputArgs, "-i", task.path, ...outputArgs, output];
    return { args, output };
  },
};

export const PRESETS: Preset[] = [
  remux,
  transcode,
  cut,
  rotate,
  mux,
  extractAudio,
  cutAudio,
  removeAudio,
  watermark,
  imageWatermark,
  gif,
  frames,
  imagesToVideo,
  screenRecord,
  streamRecord,
  custom,
];

export function presetById(id: string): Preset {
  return PRESETS.find((p) => p.id === id) ?? PRESETS[0];
}

/** Field values of a preset, each starting from its default. */
export function defaultValues(preset: Preset): Values {
  return Object.fromEntries(preset.fields.map((f) => [f.key, structuredClone(f.default)]));
}

/** Fill in values that are missing (e.g. after a preset gained a field). */
export function normalizeValues(preset: Preset, values: Values): Values {
  const out: Values = { ...values };
  for (const field of preset.fields) {
    if (out[field.key] === undefined) out[field.key] = structuredClone(field.default);
  }
  return out;
}

/** Detect the `%0Nd` pattern of an image sequence from its file names. */
export function detectImagePattern(names: string[]): { pattern: string; startNumber: number } | null {
  const parts = names.map((name) => {
    const match = /^(.*?)(\d+)(\D*)$/.exec(name);
    return match ? { prefix: match[1], digits: match[2], suffix: match[3] } : null;
  });
  if (names.length < 2 || parts.some((p) => p === null)) return null;
  const first = parts[0];
  if (!first || parts.some((p) => p?.prefix !== first.prefix || p?.suffix !== first.suffix)) {
    return null;
  }
  const width = first.digits.length;
  const padded = parts.every((p) => p?.digits.length === width);
  const numbers = parts.map((p) => Number(p?.digits));
  return {
    pattern: `${first.prefix}${padded ? `%0${width}d` : "%d"}${first.suffix}`,
    startNumber: Math.min(...numbers),
  };
}
