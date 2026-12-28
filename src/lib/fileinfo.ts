/**
 * Raw ffprobe report -> MediaInfo-style sections and rows for the
 * "File info" tab. Everything shown comes from `ffprobe -show_format
 * -show_streams`; fields that are absent for a given file are omitted, so
 * videos, audio files and images each get the rows that make sense.
 */
import { mediaKind } from "./media";
import { formatBitrate, formatClock, formatSize, parseRate } from "./time";
import { splitPath } from "./paths";

export interface RawStream {
  index?: number;
  id?: string;
  codec_name?: string;
  codec_long_name?: string;
  codec_type?: string;
  codec_tag_string?: string;
  profile?: string;
  width?: number;
  height?: number;
  pix_fmt?: string;
  level?: number;
  sample_aspect_ratio?: string;
  display_aspect_ratio?: string;
  r_frame_rate?: string;
  avg_frame_rate?: string;
  field_order?: string;
  color_range?: string;
  color_space?: string;
  color_transfer?: string;
  color_primaries?: string;
  bits_per_raw_sample?: string;
  bits_per_sample?: number;
  has_b_frames?: number;
  sample_fmt?: string;
  sample_rate?: string;
  channels?: number;
  channel_layout?: string;
  duration?: string;
  bit_rate?: string;
  nb_frames?: string;
  disposition?: Record<string, number>;
  tags?: Record<string, string | number>;
}

export interface RawFormat {
  filename?: string;
  format_name?: string;
  format_long_name?: string;
  nb_streams?: number;
  duration?: string;
  size?: string;
  bit_rate?: string;
  tags?: Record<string, string | number>;
}

export interface RawProbe {
  streams?: RawStream[];
  format?: RawFormat;
}

export interface InfoRow {
  label: string;
  value: string;
}

export interface InfoSection {
  id: string;
  title: string;
  rows: InfoRow[];
}

export type Translate = (key: string, params?: Record<string, unknown>) => string;

const text = (value: unknown): string =>
  value === undefined || value === null ? "" : String(value).trim();

const positive = (value: unknown): number => {
  const n = Number.parseFloat(text(value));
  return Number.isFinite(n) && n > 0 ? n : 0;
};

const tag = (tags: Record<string, string | number> | undefined, key: string): string => {
  const value = tags?.[key];
  return value === undefined || value === null ? "" : String(value);
};

/** Container codec tag; "[0][0][0][0]" style placeholders carry no information. */
function codecTag(stream: RawStream): string {
  const raw = text(stream.codec_tag_string);
  return /^(\[[0-9a-fA-F]+\])+$/.test(raw) ? "" : raw;
}

/** Short codec names in the MediaInfo style (AVC, AAC, ...). */
const VIDEO_FORMATS: Record<string, string> = {
  h264: "AVC",
  hevc: "HEVC",
  h265: "HEVC",
  vp8: "VP8",
  vp9: "VP9",
  av1: "AV1",
  mpeg4: "MPEG-4 Visual",
  mpeg2video: "MPEG Video",
  mpeg1video: "MPEG Video",
  mjpeg: "JPEG",
  png: "PNG",
  webp: "WebP",
  gif: "GIF",
  bmp: "Bitmap",
  tiff: "TIFF",
  prores: "ProRes",
  theora: "Theora",
  wmv3: "VC-1",
  vc1: "VC-1",
  h263: "H.263",
  flv1: "Sorenson Spark",
  rawvideo: "RGB",
};

const AUDIO_FORMATS: Record<string, string> = {
  aac: "AAC",
  mp3: "MPEG Audio",
  mp2: "MPEG Audio",
  mp1: "MPEG Audio",
  opus: "Opus",
  vorbis: "Vorbis",
  flac: "FLAC",
  alac: "ALAC",
  ac3: "AC-3",
  eac3: "E-AC-3",
  dts: "DTS",
  truehd: "TrueHD",
  wmav2: "WMA",
  wmav1: "WMA",
  pcm_s16le: "PCM",
  pcm_s16be: "PCM",
  pcm_s24le: "PCM",
  pcm_s24be: "PCM",
  pcm_s32le: "PCM",
  pcm_f32le: "PCM",
  pcm_u8: "PCM",
};

/** MP4 `major_brand` -> the profile name MediaInfo prints. */
const BRAND_PROFILES: Record<string, string> = {
  isom: "Base Media",
  iso2: "Base Media",
  mp41: "Base Media / Version 1",
  mp42: "Base Media / Version 2",
  qt: "QuickTime",
  m4a: "Apple audio with iTunes info",
  m4b: "Apple audio with iTunes info",
  m4v: "Apple video with iTunes info",
  "3gp4": "3GPP Media Release 4",
  "3gp5": "3GPP Media Release 5",
  "3gp6": "3GPP Media Release 6",
};

const FIELD_ORDERS = new Set(["progressive", "tt", "bb", "tb", "bt"]);

const COLOR_TRANSFERS: Record<string, string> = {
  bt709: "BT.709",
  smpte170m: "BT.601 (NTSC)",
  bt470bg: "BT.601 (PAL)",
  "bt2020-10": "BT.2020 (10-bit)",
  "bt2020-12": "BT.2020 (12-bit)",
  smpte2084: "PQ (HDR10)",
  "arib-std-b67": "HLG",
};

/** Containers that only wrap a single image: show a friendly format name. */
function formatDisplay(format: RawFormat, ext: string): string {
  const name = (format.format_name ?? "").toLowerCase();
  const long = text(format.format_long_name);
  const e = ext.toLowerCase();
  if (name.includes("mp4") || name.includes("mov")) {
    if (e === "mov") return "QuickTime / MOV";
    if (e === "3gp" || e === "3g2") return "3GPP";
    return "MPEG-4";
  }
  if (name.includes("matroska") || name.includes("webm")) return e === "webm" ? "WebM" : "Matroska";
  if (name === "mp3") return "MPEG Audio";
  if (name === "wav" || name === "w64") return "Wave";
  if (name === "flac") return "FLAC";
  if (name === "ogg") return "Ogg";
  if (name === "avi") return "AVI";
  if (name === "flv") return "Flash Video";
  if (name === "mpegts") return "MPEG-TS";
  if (name === "mpeg") return "MPEG-PS";
  if (name === "aac") return "ADTS";
  if (name === "ac3") return "AC-3";
  if (name === "eac3") return "E-AC-3";
  if (name.startsWith("png")) return "PNG";
  if (name.startsWith("webp")) return "WebP";
  if (name.startsWith("tiff")) return "TIFF";
  if (name.startsWith("bmp")) return "Bitmap";
  if (name.startsWith("gif")) return "GIF";
  if (name === "image2" || name.startsWith("jpeg")) {
    if (e === "png") return "PNG";
    if (e === "webp") return "WebP";
    if (e === "gif") return "GIF";
    return "JPEG";
  }
  return long || text(format.format_name);
}

function videoFormat(codec: string): string {
  return VIDEO_FORMATS[codec] ?? (codec ? codec.toUpperCase() : "");
}

function audioFormat(codec: string): string {
  return AUDIO_FORMATS[codec] ?? (codec ? codec.toUpperCase() : "");
}

/** Frame rate as shown in info lists (29.97, 25, ...). */
function fpsValue(stream: RawStream): number {
  const avg = parseRate(stream.avg_frame_rate);
  if (avg && avg > 0) return avg;
  const r = parseRate(stream.r_frame_rate);
  return r && r > 0 ? r : 0;
}

const formatFps = (fps: number): string => `${Number(fps.toFixed(3))} FPS`;

function formatSampleRate(rate: number): string {
  if (rate % 1000 === 0) return `${rate / 1000} kHz`;
  return `${Number((rate / 1000).toFixed(3))} kHz`;
}

/** `profile@L3.1` style level for H.264 / H.265; plain number otherwise. */
function levelText(codec: string, level: number | undefined): string {
  if (!level || level <= 0) return "";
  if (codec === "h264") return `L${Number((level / 10).toFixed(1))}`;
  if (codec === "hevc" || codec === "h265") return `L${Number((level / 30).toFixed(1))}`;
  return String(level);
}

function durationText(seconds: number, t: Translate): string {
  if (!(seconds > 0)) return formatClock(0);
  const totalMs = Math.round(seconds * 1000);
  const ms = totalMs % 1000;
  const total = (totalMs - ms) / 1000;
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const parts: string[] = [];
  if (h) parts.push(t("fileInfo.durationHour", { n: h }));
  if (m) parts.push(t("fileInfo.durationMin", { n: m }));
  if (s || (!h && !m && !ms)) parts.push(t("fileInfo.durationSec", { n: s }));
  if (ms) parts.push(t("fileInfo.durationMs", { n: ms }));
  return parts.join(" ");
}

const META_TAG_KEYS: Record<string, string> = {
  title: "title",
  artist: "artist",
  album: "album",
  album_artist: "albumArtist",
  date: "date",
  year: "date",
  comment: "comment",
  genre: "genre",
  track: "track",
  disc: "disc",
  composer: "composer",
  lyrics: "lyrics",
  copyright: "copyright",
  description: "description",
  synopsis: "description",
  creation_time: "creationTime",
  language: "language",
};

const STRUCTURAL_TAGS = new Set(["encoder", "major_brand", "minor_version", "compatible_brands"]);

function metaTagLabel(key: string, t: Translate): string {
  const mapped = META_TAG_KEYS[key.toLowerCase()];
  return mapped ? t(`fileInfo.tag.${mapped}`) : key;
}

/**
 * Turn an ffprobe JSON report into ordered sections (General, then one per
 * stream, then Metadata tags). `path` supplies the complete name when the
 * report was produced from a different spelling.
 */
export function buildInfoSections(probe: RawProbe, path: string, t: Translate): InfoSection[] {
  const format = probe.format ?? {};
  const streams = Array.isArray(probe.streams) ? probe.streams : [];
  const { ext } = splitPath(path);
  const extKind = mediaKind(ext.toLowerCase());
  const isImageFile = extKind === "image" || format.format_name?.endsWith("_pipe") === true;
  const sections: InfoSection[] = [];

  const firstVideo = streams.find(
    (s) => s.codec_type === "video" && !s.disposition?.attached_pic,
  );

  // ---- General ----
  {
    const rows: InfoRow[] = [];
    const push = (key: string, value: string): void => {
      const v = value.trim();
      if (v) rows.push({ label: t(`fileInfo.row.${key}`), value: v });
    };
    push("completeName", format.filename || path);
    push("format", formatDisplay(format, ext));

    const tags = format.tags;
    const major = tag(tags, "major_brand");
    if (major) {
      push("formatProfile", BRAND_PROFILES[major.toLowerCase()] ?? major);
      const compatible = tag(tags, "compatible_brands");
      push("codecId", compatible ? `${major} (${compatible})` : major);
    }

    const size = positive(format.size);
    if (size) push("fileSize", formatSize(size));

    if (!isImageFile) {
      const duration = positive(format.duration);
      if (duration) push("duration", durationText(duration, t));
      const bitRate = positive(format.bit_rate);
      if (bitRate) push("overallBitrate", formatBitrate(bitRate));
      const fps = firstVideo ? fpsValue(firstVideo) : 0;
      if (fps > 0) push("frameRate", formatFps(fps));
    }

    if (format.nb_streams) push("streams", String(format.nb_streams));
    const encoder = tag(tags, "encoder");
    if (encoder) push("writingApp", encoder);

    const section: InfoSection = { id: "general", title: `${t("fileInfo.section.general")} # 1`, rows };
    if (rows.length) sections.push(section);
  }

  // ---- Streams (video / audio / subtitle / data ...), counted per type ----
  const counts: Record<string, number> = {};
  for (const stream of streams) {
    const type = stream.codec_type ?? "unknown";
    const attached = type === "video" && stream.disposition?.attached_pic === 1;
    const kind = attached ? "cover" : type;
    counts[kind] = (counts[kind] ?? 0) + 1;
    const n = counts[kind];
    const rows: InfoRow[] = [];
    const push = (key: string, value: string): void => {
      const v = text(value);
      if (v) rows.push({ label: t(`fileInfo.row.${key}`), value: v });
    };
    const codec = text(stream.codec_name);
    const long = text(stream.codec_long_name);
    const streamTags = stream.tags;
    // An unset flag (default=0) on a single-stream file is just noise.
    const showDisposition = (value: number | undefined): boolean =>
      value !== undefined && (value !== 0 || streams.length > 1);

    push("id", text(stream.id) || String((stream.index ?? 0) + 1));

    if (type === "video") {
      const label = attached ? "cover" : isImageFile ? "image" : "video";
      const short = videoFormat(codec);
      push("format", short || long);
      if (long && long !== short) push("formatInfo", long);
      const level = levelText(codec, stream.level);
      const profile = text(stream.profile);
      if (profile || level) push("formatProfile", [profile, level ? `@${level}` : ""].join(""));
      push("codecId", codecTag(stream));
      if (stream.width) push("width", t("fileInfo.pixels", { n: stream.width }));
      if (stream.height) push("height", t("fileInfo.pixels", { n: stream.height }));
      push("displayAspectRatio", text(stream.display_aspect_ratio));
      if (!attached && !isImageFile) {
        const order = text(stream.field_order);
        if (order) push("fieldOrder", FIELD_ORDERS.has(order) ? t(`fileInfo.fieldOrder.${order}`) : order);
      }
      push("pixelFormat", text(stream.pix_fmt));
      const depth = text(stream.bits_per_raw_sample) || text(stream.bits_per_sample);
      if (positive(depth)) push("bitDepth", `${Number(depth)} bit`);
      if (!attached && !isImageFile) {
        const fps = fpsValue(stream);
        if (fps > 0) {
          push("frameRate", formatFps(fps));
          const r = parseRate(stream.r_frame_rate) ?? 0;
          const avg = parseRate(stream.avg_frame_rate) ?? 0;
          if (r > 0 && avg > 0) {
            const variable = Math.abs(r - avg) / Math.max(r, avg) > 0.005;
            push("frameRateMode", t(variable ? "fileInfo.fpsVariable" : "fileInfo.fpsConstant"));
          }
        }
        push("bitRate", positive(stream.bit_rate) ? formatBitrate(positive(stream.bit_rate)) : "");
        push("duration", positive(stream.duration) ? durationText(positive(stream.duration), t) : "");
        push("frames", text(stream.nb_frames));
        if (stream.has_b_frames !== undefined) push("bFrames", String(stream.has_b_frames));
      }
      const range = text(stream.color_range);
      if (range === "pc" || range === "full" || range === "jpeg") {
        push("colorRange", t("fileInfo.colorRangeFull"));
      } else if (range === "tv" || range === "limited" || range === "mpeg") {
        push("colorRange", t("fileInfo.colorRangeLimited"));
      } else {
        push("colorRange", range);
      }
      push("colorSpace", text(stream.color_space));
      push("colorPrimaries", text(stream.color_primaries));
      const transfer = text(stream.color_transfer);
      if (transfer) push("colorTransfer", COLOR_TRANSFERS[transfer] ?? transfer);
      push("writingLib", tag(streamTags, "encoder"));
      const lang = tag(streamTags, "language");
      if (lang && lang !== "und") push("language", lang);
      push("title", tag(streamTags, "title"));
      if (showDisposition(stream.disposition?.default)) {
        push("default", t(stream.disposition?.default ? "fileInfo.yes" : "fileInfo.no"));
      }
      sections.push({
        id: `${kind}-${n}`,
        title: `${t(`fileInfo.section.${label}`)} # ${n}`,
        rows,
      });
      continue;
    }

    if (type === "audio") {
      const short = audioFormat(codec);
      push("format", short || long);
      if (long && long !== short) push("formatInfo", long);
      push("formatProfile", text(stream.profile));
      push("codecId", codecTag(stream));
      push("bitRate", positive(stream.bit_rate) ? formatBitrate(positive(stream.bit_rate)) : "");
      if (stream.channels) {
        const layout = text(stream.channel_layout);
        push("channels", layout ? `${stream.channels} (${layout})` : String(stream.channels));
      }
      const rate = positive(stream.sample_rate);
      if (rate) push("sampleRate", formatSampleRate(rate));
      const depth = text(stream.bits_per_raw_sample) || text(stream.bits_per_sample);
      if (positive(depth)) push("bitDepth", `${Number(depth)} bit`);
      push("sampleFormat", text(stream.sample_fmt));
      push("duration", positive(stream.duration) ? durationText(positive(stream.duration), t) : "");
      push("writingLib", tag(streamTags, "encoder"));
      const lang = tag(streamTags, "language");
      if (lang && lang !== "und") push("language", lang);
      push("title", tag(streamTags, "title"));
      if (showDisposition(stream.disposition?.default)) {
        push("default", t(stream.disposition?.default ? "fileInfo.yes" : "fileInfo.no"));
      }
      sections.push({ id: `audio-${n}`, title: `${t("fileInfo.section.audio")} # ${n}`, rows });
      continue;
    }

    // Subtitles / text, attachments and data streams.
    const kindKey = type === "subtitle" ? "text" : type === "data" ? "data" : type === "attachment" ? "attachment" : "other";
    push("format", long || codec);
    push("codecId", codecTag(stream));
    const lang = tag(streamTags, "language");
    if (lang && lang !== "und") push("language", lang);
    push("title", tag(streamTags, "title") || tag(streamTags, "filename") || tag(streamTags, "handler_name"));
    if (showDisposition(stream.disposition?.default)) {
      push("default", t(stream.disposition?.default ? "fileInfo.yes" : "fileInfo.no"));
    }
    if (showDisposition(stream.disposition?.forced)) {
      push("forced", t(stream.disposition?.forced ? "fileInfo.yes" : "fileInfo.no"));
    }
    sections.push({ id: `${kindKey}-${n}`, title: `${t(`fileInfo.section.${kindKey}`)} # ${n}`, rows });
  }

  // ---- Remaining container tags (title, artist, album, comment ...) ----
  const metaRows: InfoRow[] = [];
  const tags = format.tags ?? {};
  for (const key of Object.keys(tags)) {
    if (STRUCTURAL_TAGS.has(key.toLowerCase())) continue;
    const value = text(tags[key]);
    if (!value) continue;
    metaRows.push({ label: metaTagLabel(key, t), value });
  }
  if (metaRows.length) {
    sections.push({ id: "metadata", title: t("fileInfo.section.metadata"), rows: metaRows });
  }

  return sections;
}
