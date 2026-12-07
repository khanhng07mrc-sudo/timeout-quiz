import { getVideoPoolEntryById } from "./tangtoc-video-pool";
import type { TangTocClueImage } from "./types";

export type BlindMediaKind = "image" | "audio" | "video";

export function inferMediaKindFromUrl(url?: string | null): BlindMediaKind | null {
  const clean = String(url ?? "").trim().toLowerCase();
  if (!clean) return null;
  if (clean.startsWith("data:image/")) return "image";
  if (clean.startsWith("data:audio/")) return "audio";
  if (clean.startsWith("data:video/")) return "video";
  if (/\.(?:mp3|wav|ogg|m4a|aac|flac)(?:\?|#|$)/i.test(clean)) return "audio";
  if (/\.(?:mp4|webm|mov|m4v)(?:\?|#|$)/i.test(clean)) return "video";
  if (/\.(?:png|jpe?g|webp|gif|svg|bmp|avif)(?:\?|#|$)/i.test(clean)) return "image";
  return null;
}

export function clampRevealFraction(raw?: number | null): number {
  const n = typeof raw === "number" && Number.isFinite(raw) ? raw : 1;
  return Math.max(0.2, Math.min(1, n));
}

export interface BlindVideoPoolClueSnapshot {
  topicTag: string;
  visualClueTexts: string[];
  totalBeats: number;
  revealedCount: number;
}

/**
 * Extracts strictly Answer-Blind progressive visual beats from a Tăng Tốc Video Pool entry.
 * NEVER exposes `title`, `answer`, `acceptedAnswers`, or `explanation`.
 */
export function resolveVideoPoolVisualClues(
  videoPoolId?: string | null,
  revealFraction = 1
): BlindVideoPoolClueSnapshot | null {
  const entry = getVideoPoolEntryById(videoPoolId);
  if (!entry) return null;
  const beats = Array.isArray(entry.beats) ? entry.beats : [];
  const totalBeats = beats.length;
  const clamped = clampRevealFraction(revealFraction);
  const revealedCount =
    totalBeats > 0 ? Math.max(1, Math.min(totalBeats, Math.ceil(totalBeats * clamped))) : 0;

  const visualClueTexts: string[] = [];
  if (entry.topicTag) {
    visualClueTexts.push(`Chủ đề dữ kiện hiển thị: ${entry.topicTag}`);
  }
  for (const beat of beats.slice(0, revealedCount)) {
    const line = `Mốc ${beat.step}: [${beat.keyword}] ${beat.detail}`.trim();
    if (line) visualClueTexts.push(line);
  }
  if (visualClueTexts.length <= 1 && Array.isArray(entry.clues) && entry.clues.length > 0) {
    const clueCount = Math.max(1, Math.ceil(entry.clues.length * clamped));
    for (const c of entry.clues.slice(0, clueCount)) {
      visualClueTexts.push(`Dữ kiện ${c.step}: [${c.label}] ${c.detail}`.trim());
    }
  }
  return {
    topicTag: entry.topicTag || "",
    visualClueTexts,
    totalBeats,
    revealedCount,
  };
}

/**
 * Resolves the visible media URL and progressive clue descriptions for Tăng Tốc / Khởi Động / Về Đích
 * at a given reveal fraction (`~0.5` mid-video vs `~0.85` late-video).
 */
export function extractProgressiveMediaContext(opts: {
  media?: string | null;
  media30s?: string | null;
  media40s?: string | null;
  videoPoolId?: string | null;
  videoTranscript?: string | null;
  clueImages?: TangTocClueImage[] | null;
  revealFraction?: number;
  uses40s?: boolean;
}): {
  mediaUrl: string | null;
  mediaKind: BlindMediaKind | null;
  visualClueTexts: string[];
} {
  const fraction = clampRevealFraction(opts.revealFraction);
  const visualClueTexts: string[] = [];

  if (opts.videoPoolId) {
    const poolSnap = resolveVideoPoolVisualClues(opts.videoPoolId, fraction);
    if (poolSnap && poolSnap.visualClueTexts.length > 0) {
      visualClueTexts.push(...poolSnap.visualClueTexts);
    }
  }

  const transcript = String(opts.videoTranscript ?? "").trim();
  if (transcript) {
    visualClueTexts.push(`Lời thuyết minh video: ${transcript.slice(0, 750)}`);
  }

  let chosenMediaUrl: string | null = null;
  if (Array.isArray(opts.clueImages) && opts.clueImages.length > 0) {
    const sorted = [...opts.clueImages].sort((a, b) => (a.atSecond ?? 0) - (b.atSecond ?? 0));
    const visibleCount = Math.max(1, Math.min(sorted.length, Math.ceil(sorted.length * fraction)));
    const visibleItems = sorted.slice(0, visibleCount);
    for (const item of visibleItems) {
      if (item.label?.trim()) {
        visualClueTexts.push(`Gợi ý hình (${item.atSecond ?? item.atSec ?? 0}s): ${item.label.trim()}`);
      }
    }
    const latestWithUrl = [...visibleItems].reverse().find((x) => Boolean(x.url?.trim()));
    if (latestWithUrl?.url) {
      chosenMediaUrl = latestWithUrl.url.trim();
    }
  }

  if (!chosenMediaUrl) {
    const rawCandidate =
      (opts.uses40s ? opts.media40s : undefined) ||
      opts.media30s ||
      opts.media ||
      opts.media40s ||
      null;
    if (rawCandidate && rawCandidate.trim()) {
      chosenMediaUrl = rawCandidate.trim();
    }
  }

  const mediaKind = inferMediaKindFromUrl(chosenMediaUrl);
  return {
    mediaUrl: chosenMediaUrl,
    mediaKind,
    visualClueTexts,
  };
}

/**
 * Browser-only helper: renders a VCNV `mysteryImage` onto an offscreen canvas and blacks out
 * ALL unrevealed pieces (`piecesRevealed[0..4]`) so Gemini Vision ONLY sees the revealed portions.
 * Returns `null` safely on SSR or cross-origin/decode failure.
 */
export async function buildOccludedVcnvImageDataUrl(
  imageUrl?: string | null,
  piecesRevealed?: boolean[] | null
): Promise<string | null> {
  if (typeof window === "undefined" || typeof document === "undefined") return null;
  const cleanUrl = String(imageUrl ?? "").trim();
  if (!cleanUrl) return null;
  const revealed = Array.isArray(piecesRevealed) ? piecesRevealed : [];
  if (!revealed.some(Boolean)) return null;
  // If all 5 pieces are opened, caller can send the direct image URL cleanly without re-encoding
  if ([0, 1, 2, 3, 4].every((i) => Boolean(revealed[i]))) return null;

  return new Promise<string | null>((resolve) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    const timer = window.setTimeout(() => resolve(null), 1800);
    img.onload = () => {
      window.clearTimeout(timer);
      try {
        const w = 640;
        const h = 360;
        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          resolve(null);
          return;
        }
        ctx.drawImage(img, 0, 0, w, h);

        // Mask unopened quadrants [0..3] and center diamond/panel [4]
        ctx.fillStyle = "#030712";
        if (!revealed[0]) ctx.fillRect(0, 0, w / 2, h / 2);
        if (!revealed[1]) ctx.fillRect(w / 2, 0, w / 2, h / 2);
        if (!revealed[2]) ctx.fillRect(0, h / 2, w / 2, h / 2);
        if (!revealed[3]) ctx.fillRect(w / 2, h / 2, w / 2, h / 2);
        if (!revealed[4]) {
          ctx.fillRect(w * 0.28, h * 0.24, w * 0.44, h * 0.52);
        }

        const dataUrl = canvas.toDataURL("image/jpeg", 0.78);
        resolve(dataUrl.length <= 1_400_000 ? dataUrl : null);
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => {
      window.clearTimeout(timer);
      resolve(null);
    };
    img.src = cleanUrl;
  });
}
