/**
 * File-type sets and the normalized view of an ffprobe report.
 */
import { parseRate } from "./time";

export const VIDEO_EXTS = [
  "mp4", "mkv", "mov", "avi", "flv", "wmv", "webm", "ts", "m2ts", "mts", "3gp",
  "mpg", "mpeg", "m4v", "vob", "ogv", "h264", "h265", "hevc", "rmvb", "rm", "asf",
];
export const AUDIO_EXTS = [
  "mp3", "wav", "flac", "aac", "m4a", "ogg", "opus", "wma", "ac3", "amr", "ape",
  "mka", "aiff", "m4b",
];
export const IMAGE_EXTS = ["jpg", "jpeg", "png", "webp", "bmp", "gif", "tif", "tiff"];

export const ALL_MEDIA_EXTS: readonly string[] = [...VIDEO_EXTS, ...AUDIO_EXTS, ...IMAGE_EXTS];

export type MediaKind = "video" | "audio" | "image";

export function mediaKind(ext: string): MediaKind | null {
  if (VIDEO_EXTS.includes(ext)) return "video";
  if (AUDIO_EXTS.includes(ext)) return "audio";
  if (IMAGE_EXTS.includes(ext)) return "image";
  return null;
}

/** The subset of the ffprobe JSON the tool reads (everything else is ignored). */
export interface ProbeStream {
  codec_type?: string;
  codec_name?: string;
  width?: number;
  height?: number;
  r_frame_rate?: string;
  sample_rate?: string;
  channels?: number;
  duration?: string;
  disposition?: { attached_pic?: number };
}

export interface ProbeFormat {
  format_name?: string;
  duration?: string;
  size?: string;
  bit_rate?: string;
}

export interface ProbeReport {
  streams?: ProbeStream[];
  format?: ProbeFormat;
}

export interface VideoSummary {
  codec: string;
  width: number;
  height: number;
  fps: number | null;
}

export interface AudioSummary {
  codec: string;
  sampleRate: number | null;
  channels: number | null;
}

export interface MediaInfo {
  duration: number | null;
  size: number | null;
  bitRate: number | null;
  format: string | null;
  video: VideoSummary | null;
  audio: AudioSummary | null;
}

function toNumber(value: string | undefined): number | null {
  if (value === undefined || value === "N/A") return null;
  const n = Number.parseFloat(value);
  return Number.isFinite(n) ? n : null;
}

/** Normalize an ffprobe JSON document into what the task list displays. */
export function toMediaInfo(report: ProbeReport | null | undefined): MediaInfo | null {
  if (!report || typeof report !== "object") return null;
  const streams = Array.isArray(report.streams) ? report.streams : [];
  const format = report.format ?? {};
  const video = streams.find(
    (s) => s.codec_type === "video" && !s.disposition?.attached_pic,
  );
  const audio = streams.find((s) => s.codec_type === "audio");
  // Some containers report the duration per stream instead of per format.
  const duration =
    toNumber(format.duration) ??
    streams.map((s) => toNumber(s.duration)).find((d) => d !== null && d > 0) ??
    null;
  return {
    duration,
    size: toNumber(format.size),
    bitRate: toNumber(format.bit_rate),
    format: format.format_name ?? null,
    video: video
      ? {
          codec: video.codec_name ?? "?",
          width: video.width ?? 0,
          height: video.height ?? 0,
          fps: parseRate(video.r_frame_rate),
        }
      : null,
    audio: audio
      ? {
          codec: audio.codec_name ?? "?",
          sampleRate: toNumber(audio.sample_rate),
          channels: audio.channels ?? null,
        }
      : null,
  };
}
