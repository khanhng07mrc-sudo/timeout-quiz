import fs from "node:fs";
import path from "node:path";
import type { BlindMediaKind } from "./media-perception";

export type GeminiMediaPart =
  | { inlineData: { mimeType: string; data: string } }
  | { text: string };

const MAX_CACHE_ITEMS = 28;
const MAX_RASTER_BYTES = 4 * 1024 * 1024;
const MAX_AUDIO_BYTES = 6 * 1024 * 1024;
const MAX_VIDEO_BYTES = 8 * 1024 * 1024;
const MAX_SVG_CHARS = 28_000;

const mediaPartCache = new Map<string, GeminiMediaPart>();

function putMediaCache(key: string, val: GeminiMediaPart) {
  if (mediaPartCache.size >= MAX_CACHE_ITEMS) {
    const oldest = mediaPartCache.keys().next().value;
    if (oldest) mediaPartCache.delete(oldest);
  }
  mediaPartCache.set(key, val);
}

const MIME_BY_EXT: Record<string, { mime: string; kind: BlindMediaKind | "svg"; maxBytes: number }> = {
  ".png": { mime: "image/png", kind: "image", maxBytes: MAX_RASTER_BYTES },
  ".jpg": { mime: "image/jpeg", kind: "image", maxBytes: MAX_RASTER_BYTES },
  ".jpeg": { mime: "image/jpeg", kind: "image", maxBytes: MAX_RASTER_BYTES },
  ".webp": { mime: "image/webp", kind: "image", maxBytes: MAX_RASTER_BYTES },
  ".gif": { mime: "image/gif", kind: "image", maxBytes: MAX_RASTER_BYTES },
  ".svg": { mime: "image/svg+xml", kind: "svg", maxBytes: 1024 * 1024 },
  ".mp3": { mime: "audio/mpeg", kind: "audio", maxBytes: MAX_AUDIO_BYTES },
  ".wav": { mime: "audio/wav", kind: "audio", maxBytes: MAX_AUDIO_BYTES },
  ".ogg": { mime: "audio/ogg", kind: "audio", maxBytes: MAX_AUDIO_BYTES },
  ".m4a": { mime: "audio/mp4", kind: "audio", maxBytes: MAX_AUDIO_BYTES },
  ".mp4": { mime: "video/mp4", kind: "video", maxBytes: MAX_VIDEO_BYTES },
  ".webm": { mime: "video/webm", kind: "video", maxBytes: MAX_VIDEO_BYTES },
  ".mov": { mime: "video/quicktime", kind: "video", maxBytes: MAX_VIDEO_BYTES },
  ".m4v": { mime: "video/mp4", kind: "video", maxBytes: MAX_VIDEO_BYTES },
};

/**
 * Resolves a local `public/` file path safely (blocks path traversal `..`).
 */
export function resolveSafePublicMediaPath(mediaUrl: string): string | null {
  const clean = String(mediaUrl ?? "").split("?")[0].split("#")[0].trim();
  if (!clean.startsWith("/")) return null;
  if (clean.includes("..")) return null;
  const publicRoot = path.resolve(process.cwd(), "public");
  const absTarget = path.resolve(publicRoot, clean.slice(1));
  if (!absTarget.startsWith(publicRoot + path.sep) && absTarget !== publicRoot) {
    return null;
  }
  return absTarget;
}

function parseInlineDataUrl(dataUrl?: string | null): GeminiMediaPart | null {
  const raw = String(dataUrl ?? "").trim();
  if (!raw.startsWith("data:")) return null;
  const m = /^data:((?:image|audio|video)\/[a-z0-9.+-]+);base64,([A-Za-z0-9+/=]+)$/i.exec(raw);
  if (!m) return null;
  const mimeType = m[1].toLowerCase();
  const base64 = m[2];
  // Restrict base64 string length (~1.8MB decoded) and reject SVG raw base64 unless converted to text
  if (!base64 || base64.length > 2_500_000) return null;
  if (mimeType === "image/svg+xml") {
    try {
      const xml = Buffer.from(base64, "base64").toString("utf8").slice(0, MAX_SVG_CHARS);
      return { text: `[SƠ ĐỒ SVG CÂU HỎI]:\n${xml}` };
    } catch {
      return null;
    }
  }
  return { inlineData: { mimeType, data: base64 } };
}

/**
 * Builds Answer-Blind Gemini `parts` for an optional media asset (image / SVG / audio / video).
 * Only attaches raw `.mp4`/`.webm` video inlineData when progressive `visualClueTexts` / transcript
 * are NOT already available and file size is within `MAX_VIDEO_BYTES`.
 */
export function loadServerMediaParts(opts: {
  mediaUrl?: string | null;
  inlineMediaDataUrl?: string | null;
  hasTextualVideoClues?: boolean;
}): GeminiMediaPart[] {
  const parts: GeminiMediaPart[] = [];

  if (opts.inlineMediaDataUrl) {
    const inlinePart = parseInlineDataUrl(opts.inlineMediaDataUrl);
    if (inlinePart) {
      parts.push(inlinePart);
      return parts;
    }
  }

  const rawUrl = String(opts.mediaUrl ?? "").trim();
  if (!rawUrl) return parts;

  // Support inline data URLs passed in mediaUrl as well
  if (rawUrl.startsWith("data:")) {
    const inlinePart = parseInlineDataUrl(rawUrl);
    if (inlinePart) parts.push(inlinePart);
    return parts;
  }

  const absPath = resolveSafePublicMediaPath(rawUrl);
  if (!absPath) return parts;

  const ext = path.extname(absPath).toLowerCase();
  const meta = MIME_BY_EXT[ext];
  if (!meta) return parts;

  // If progressive visual beats or videoTranscript already describe the Tăng Tốc/Về Đích video,
  // skip reading multi-MB MP4/WebM binary frames to preserve low latency & quota.
  if (meta.kind === "video" && opts.hasTextualVideoClues) {
    return parts;
  }

  const cacheKey = `${absPath}::${meta.kind}`;
  const cached = mediaPartCache.get(cacheKey);
  if (cached) {
    parts.push(cached);
    return parts;
  }

  try {
    if (!fs.existsSync(absPath)) return parts;
    const stat = fs.statSync(absPath);
    if (!stat.isFile() || stat.size <= 0 || stat.size > meta.maxBytes) return parts;

    if (meta.kind === "svg") {
      const svgRaw = fs.readFileSync(absPath, "utf8");
      const stripped = svgRaw
        .replace(/<!--[\s\S]*?-->/g, "")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, MAX_SVG_CHARS);
      if (!stripped) return parts;
      const part: GeminiMediaPart = { text: `[NỘI DUNG SƠ ĐỒ SVG CÂU HỎI]:\n${stripped}` };
      putMediaCache(cacheKey, part);
      parts.push(part);
      return parts;
    }

    const buf = fs.readFileSync(absPath);
    const part: GeminiMediaPart = {
      inlineData: {
        mimeType: meta.mime,
        data: buf.toString("base64"),
      },
    };
    putMediaCache(cacheKey, part);
    parts.push(part);
  } catch {
    // Non-fatal: gracefully proceed with text/clues if file cannot be read
  }

  return parts;
}
