"use client";

import React, { useRef, useEffect, useState, useCallback } from "react";
import { resolveMediaUrl } from "./ui";

interface OlympiaBroadcastVideoProps {
  src?: string;
  isTiming: boolean;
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
    if (!video || !isTiming || isFinished) return;
    const readyNow = isBufferedReady || video.readyState >= 3;
    if (!readyNow) return;

    if (!hasStartedPlaying) {
      setHasStartedPlaying(true);
    }
    if (video.paused && !video.ended) {
      video.play().catch((err) => {
        console.warn("[OlympiaVideo] Playback retry:", err);
      });
    }
  }, [isTiming, isFinished, isBufferedReady, hasStartedPlaying]);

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

  if (!resolvedSrc) return null;

  const activeSrc = lockedSrc || blobUrl || resolvedSrc;
  const showVideo = (isTiming || hasStartedPlaying) && isBufferedReady;

  return (
    <div className="relative w-full h-full flex items-center justify-center overflow-hidden bg-slate-950">
      {/* ── Standby / Buffering Portal Screen ── */}
      {!showVideo && (
        <div className="absolute inset-0 z-10 flex flex-col items-center justify-center bg-gradient-to-br from-[#040e24] via-[#020712] to-[#01040a] p-6 text-center select-none animate-fade-in">
          <div className="relative flex flex-col items-center gap-3.5 max-w-md w-full">
            <div
              className={`w-14 h-14 sm:w-16 sm:h-16 rounded-2xl border-2 flex items-center justify-center transition-all ${
                isBufferedReady
                  ? "border-emerald-400/50 bg-emerald-500/15 shadow-[0_0_30px_rgba(16,185,129,0.3)]"
                  : "border-cyan-400/40 bg-cyan-500/15 shadow-[0_0_25px_rgba(6,182,212,0.25)] animate-pulse"
              }`}
            >
              <span className="text-2xl sm:text-3xl">{isBufferedReady ? "🎬" : "⏳"}</span>
            </div>

            <div className="w-full">
              <p className="text-cyan-300 font-black tracking-widest text-xs sm:text-sm uppercase drop-shadow">
                CÂU HỎI VIDEO
              </p>

              {isBufferedReady ? (
                <div className="mt-2 flex flex-col items-center gap-1">
                  <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-500/20 border border-emerald-400/40 text-emerald-300 font-bold text-xs shadow-sm">
                    <span className="w-2 h-2 rounded-full bg-emerald-400 animate-ping" />
                    ĐÃ NẠP SẴN SÀNG PHÁT MƯỢT
                  </span>
                  <p className="text-slate-400 font-medium text-[11px] sm:text-xs mt-1">
                    Video sẽ tự động phát ngay khi MC bấm Bắt đầu tính giờ
                  </p>
                </div>
              ) : (
                <div className="mt-2 flex flex-col items-center gap-2 w-full">
                  <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-amber-500/20 border border-amber-400/40 text-amber-300 font-bold text-xs">
                    <span className="w-2 h-2 rounded-full bg-amber-400 animate-pulse" />
                    ĐANG NẠP VIDEO VÀO BỘ NHỚ ({loadProgress}%)
                  </span>
                  <div className="w-full max-w-xs h-2 bg-slate-900 rounded-full overflow-hidden border border-cyan-400/30 p-0.5">
                    <div
                      className="h-full bg-gradient-to-r from-cyan-400 to-emerald-400 rounded-full transition-all duration-150 ease-out shadow-[0_0_10px_rgba(6,182,212,0.6)]"
                      style={{ width: `${Math.max(5, loadProgress)}%` }}
                    />
                  </div>
                </div>
              )}

              {isTiming && !isBufferedReady && (
                <div className="mt-3 px-3 py-1.5 rounded-lg bg-rose-500/20 border border-rose-400/50 text-rose-300 text-xs font-bold animate-pulse">
                  ⚠️ Đang hoàn tất nạp bộ đệm, video sẽ tự phát ngay lập tức khi xong...
                </div>
              )}
            </div>
          </div>
        </div>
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
