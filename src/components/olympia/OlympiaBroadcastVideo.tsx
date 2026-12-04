"use client";

import React, { useRef, useEffect, useState, useCallback } from "react";
import { resolveMediaUrl } from "./ui";

interface OlympiaBroadcastVideoProps {
  src?: string;
  isTiming: boolean;
  /** Clue duration limit in seconds (e.g. 30 or 40). Video pauses cleanly before this point while playAnswerTail is false. */
  clueLimitSec?: number;
  /** When true, seeks cleanly to clueLimitSec and plays the dramatic ~4.5s answer-reveal tail */
  playAnswerTail?: boolean;
  className?: string;
  onEnded?: () => void;
}

// Global in-memory Blob URL cache across component remounts
const _blobUrlCache = new Map<string, string>();
const _blobLoadingPromises = new Map<string, Promise<string>>();

/**
 * Broadcast-Grade Olympia Video Engine:
 * - Preloads video into RAM Blob URL as soon as question mounts.
 * - Latches activeSrc once playback begins (NEVER swaps src mid-playback when background fetch completes).
 * - Waits until buffer is genuinely playable (blobUrl ready OR video readyState >= 3) before starting,
 *   and automatically calls video.play() the exact millisecond readiness arrives while isTiming is true.
 */
export function OlympiaBroadcastVideo({
  src,
  isTiming,
  clueLimitSec,
  playAnswerTail = false,
  className = "w-full h-full object-contain",
  onEnded,
}: OlympiaBroadcastVideoProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const resolvedSrc = resolveMediaUrl(src);

  const [blobUrl, setBlobUrl] = useState<string | null>(() =>
    resolvedSrc && _blobUrlCache.has(resolvedSrc) ? _blobUrlCache.get(resolvedSrc)! : null
  );
  // Locked src prevents mid-playback src swap when background blob fetch finishes after streaming started
  const [lockedSrc, setLockedSrc] = useState<string | null>(() =>
    resolvedSrc && _blobUrlCache.has(resolvedSrc) ? _blobUrlCache.get(resolvedSrc)! : null
  );
  const [loadProgress, setLoadProgress] = useState<number>(() =>
    resolvedSrc && _blobUrlCache.has(resolvedSrc) ? 100 : 0
  );
  const [isBufferedReady, setIsBufferedReady] = useState<boolean>(() =>
    Boolean(resolvedSrc && _blobUrlCache.has(resolvedSrc))
  );
  const [hasStartedPlaying, setHasStartedPlaying] = useState<boolean>(false);
  const [isFinished, setIsFinished] = useState<boolean>(false);

  // Reset state cleanly ONLY when resolvedSrc changes (new question)
  useEffect(() => {
    setHasStartedPlaying(false);
    setIsFinished(false);
    if (!resolvedSrc) {
      setBlobUrl(null);
      setLockedSrc(null);
      setLoadProgress(0);
      setIsBufferedReady(false);
      return;
    }

    if (_blobUrlCache.has(resolvedSrc)) {
      const cached = _blobUrlCache.get(resolvedSrc)!;
      setBlobUrl(cached);
      setLockedSrc(cached);
      setLoadProgress(100);
      setIsBufferedReady(true);
      return;
    }

    let active = true;
    setBlobUrl(null);
    setLockedSrc(resolvedSrc);
    setLoadProgress(0);
    setIsBufferedReady(false);

    let loadPromise = _blobLoadingPromises.get(resolvedSrc);
    if (!loadPromise) {
      loadPromise = (async () => {
        try {
          const resp = await fetch(resolvedSrc);
          if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
          const contentLength = resp.headers.get("content-length");
          const totalBytes = contentLength ? parseInt(contentLength, 10) : 0;

          if (!resp.body || totalBytes === 0) {
            const blob = await resp.blob();
            const url = URL.createObjectURL(blob);
            _blobUrlCache.set(resolvedSrc, url);
            return url;
          }

          const reader = resp.body.getReader();
          const chunks: Uint8Array[] = [];
          let receivedBytes = 0;

          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            chunks.push(value);
            receivedBytes += value.length;
            if (active && totalBytes > 0) {
              const pct = Math.min(99, Math.round((receivedBytes / totalBytes) * 100));
              setLoadProgress(pct);
            }
          }

          const blob = new Blob(chunks as unknown as BlobPart[], {
            type: resp.headers.get("content-type") || "video/mp4",
          });
          const url = URL.createObjectURL(blob);
          _blobUrlCache.set(resolvedSrc, url);
          return url;
        } catch {
          return resolvedSrc;
        }
      })();
      _blobLoadingPromises.set(resolvedSrc, loadPromise);
    }

    loadPromise
      .then((url) => {
        if (!active) return;
        setBlobUrl(url);
        setLoadProgress(100);
        setIsBufferedReady(true);
        // Only upgrade lockedSrc to Blob URL if playback has NOT started yet (never interrupt active playback!)
        setLockedSrc((prev) => (prev === resolvedSrc && !videoRef.current?.currentTime ? url : prev || url));
      })
      .catch(() => {
        if (!active) return;
        setIsBufferedReady(true);
      });

    return () => {
      active = false;
    };
  }, [resolvedSrc]);

  const tryStartPlayback = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    const readyNow = isBufferedReady || video.readyState >= 3;
    if (!readyNow) return;

    if (playAnswerTail) {
      if (!hasStartedPlaying) setHasStartedPlaying(true);
      if (clueLimitSec != null && clueLimitSec > 0 && video.currentTime < clueLimitSec - 0.15) {
        try {
          video.currentTime = clueLimitSec;
        } catch {}
      }
      if (video.paused && !video.ended) {
        video.play().catch((err) => {
          console.warn("[OlympiaVideo] Answer tail retry:", err);
        });
      }
      return;
    }

    if (!isTiming || isFinished) return;
    if (clueLimitSec != null && clueLimitSec > 0 && video.currentTime >= clueLimitSec - 0.08) {
      video.pause();
      return;
    }

    if (!hasStartedPlaying) {
      setHasStartedPlaying(true);
    }
    if (video.paused && !video.ended) {
      video.play().catch((err) => {
        console.warn("[OlympiaVideo] Playback retry:", err);
      });
    }
  }, [isTiming, isFinished, isBufferedReady, hasStartedPlaying, playAnswerTail, clueLimitSec]);

  // Reset completion lock whenever playAnswerTail activates
  useEffect(() => {
    if (playAnswerTail) {
      setIsFinished(false);
    }
  }, [playAnswerTail]);

  // Strictly clamp playback at clueLimitSec - 0.08s during question countdown so answer tail never leaks
  useEffect(() => {
    const video = videoRef.current;
    if (!video || playAnswerTail || !clueLimitSec || clueLimitSec <= 0) return;
    const clampCheck = () => {
      if (video.currentTime >= clueLimitSec - 0.08) {
        try {
          video.currentTime = Math.max(0, clueLimitSec - 0.08);
        } catch {}
        if (!video.paused) video.pause();
      }
    };
    const id = setInterval(clampCheck, 80);
    video.addEventListener("timeupdate", clampCheck);
    return () => {
      clearInterval(id);
      video.removeEventListener("timeupdate", clampCheck);
    };
  }, [playAnswerTail, clueLimitSec, lockedSrc, blobUrl, resolvedSrc]);

  // Trigger playback whenever isTiming or readiness changes
  useEffect(() => {
    tryStartPlayback();
  }, [tryStartPlayback, lockedSrc, blobUrl]);

  const handleEnded = useCallback(() => {
    setIsFinished(true);
    if (videoRef.current) {
      videoRef.current.pause();
    }
    onEnded?.();
  }, [onEnded]);

  // Broadcast video readiness/loading status strictly to Host Console (Display stays clean!)
  useEffect(() => {
    if (typeof window === "undefined" || typeof BroadcastChannel === "undefined" || !resolvedSrc) return;
    try {
      const ch = new BroadcastChannel("quizorra_olympia_video_status");
      ch.postMessage({
        src: resolvedSrc,
        ready: isBufferedReady,
        progress: loadProgress,
        playing: hasStartedPlaying && !isFinished,
        ts: Date.now(),
      });
      ch.close();
    } catch {
      // ignore
    }
  }, [resolvedSrc, isBufferedReady, loadProgress, hasStartedPlaying, isFinished]);

  if (!resolvedSrc) return null;

  const activeSrc = lockedSrc || blobUrl || resolvedSrc;
  const showVideo = (isTiming || hasStartedPlaying || playAnswerTail) && isBufferedReady;

  return (
    <div className="relative w-full h-full flex items-center justify-center overflow-hidden bg-slate-950">
      {/* ── Clean Dark Standby Frame (zero loading text on Display; status reported to Host Console only) ── */}
      {!showVideo && (
        <div className="absolute inset-0 z-10 bg-gradient-to-br from-[#040e24] via-[#020712] to-[#01040a] pointer-events-none" />
      )}

      {/* ── Native HTML5 Video Element (src latched so mid-play fetch never resets playback) ── */}
      <video
        ref={videoRef}
        src={activeSrc}
        playsInline
        muted
        preload="auto"
        onCanPlay={() => {
          setIsBufferedReady(true);
          tryStartPlayback();
        }}
        onCanPlayThrough={() => {
          setIsBufferedReady(true);
          tryStartPlayback();
        }}
        onEnded={handleEnded}
        className={`${className} transition-opacity duration-300 ${
          showVideo ? "opacity-100" : "opacity-0 pointer-events-none"
        }`}
        style={{
          transform: "translateZ(0)",
          willChange: "transform",
        }}
      />
    </div>
  );
}
