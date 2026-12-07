"use client";

import { useEffect, useState, useCallback, useRef, memo } from "react";
import { createPortal } from "react-dom";
import { resolveEffectiveVeDichRules } from "@/lib/olympia/rulesets";
import { ROUND_LABELS, type OlympiaState, type TimerState } from "@/lib/olympia/types";
import { getVcnvUnit } from "@/lib/olympia/engine";
import { useOlympiaSocket, useStableToken, prewarmBuzzerSounds } from "./hooks";
import { ChpDrawLotsBoard } from "./ChpDrawLotsBoard";
import { MediaView, resolveMediaUrl, SEAT_COLORS, seatName, activeSeats } from "./ui";
import { BoundedText, VCNV_QUAD_PIECES } from "./Vtv3BroadcastGraphics";

type ZoomedMediaState =
  | { kind: "image"; url: string }
  | { kind: "video"; url: string }
  | { kind: "tangTocVideo"; url: string; clueLimitSec?: number }
  | { kind: "vcnvPuzzle" };

export function getIntegerCountdownSeconds(remainingMs: number): number {
  if (!Number.isFinite(remainingMs) || remainingMs <= 0) return 0;
  return Math.ceil(remainingMs / 1000);
}

export function formatBuzzerUnlockCountdownLabel(remainingMs: number): string {
  const sec = getIntegerCountdownSeconds(remainingMs);
  return sec > 0 ? `MỞ SAU ${sec}s` : "BẤM CHUÔNG";
}

type Emit = (e: string, p?: unknown) => Promise<{ ok: boolean; error?: string }>;

function PlayerPadCountdown({
  timer,
  serverNow,
  isClassic,
  isSandbox,
  inline,
}: {
  timer: TimerState | null | undefined;
  serverNow: () => number;
  isClassic?: boolean;
  isSandbox?: boolean;
  inline?: boolean;
}) {
  const getSeconds = useCallback(() => {
    if (!timer) return 0;
    if (timer.startedAt == null) return Math.max(0, Math.ceil((timer.remainingMs ?? 0) / 1000));
    const ms = Math.max(0, timer.remainingMs - (serverNow() - timer.startedAt));
    return Math.max(0, Math.ceil(ms / 1000));
  }, [timer, serverNow]);

  const [seconds, setSeconds] = useState<number>(getSeconds);
  const running = timer?.startedAt != null;

  useEffect(() => {
    setSeconds(getSeconds());
    if (!running) return;

    // 1Hz tick for countdown numerical display
    const intervalId = setInterval(() => {
      setSeconds(getSeconds());
    }, 1000);

    return () => {
      clearInterval(intervalId);
    };
  }, [running, timer, getSeconds]);

  const low = seconds <= 5 && seconds > 0;

  return (
    <div className={inline ? "inline-flex items-center shrink-0" : `w-full flex flex-col items-center justify-center ${isSandbox ? "py-0.5" : "py-1"}`}>
      <div
        className={`font-mono font-black tabular-nums transition-colors duration-200 rounded-lg ${
          inline ? (isSandbox ? "px-2 py-0.5 text-xs" : "px-2.5 py-0.5 text-sm sm:text-base") : "px-3 py-0.5"
        } border shadow-sm flex items-center gap-1 ${
          low
            ? "bg-red-950/80 border-red-500/80 text-red-400 animate-pulse shadow-[0_0_12px_rgba(239,68,68,0.4)]"
            : running
            ? isClassic
              ? "bg-amber-950/70 border-amber-500/70 text-amber-300 shadow-[0_0_10px_rgba(245,158,11,0.3)]"
              : "bg-indigo-950/70 border-indigo-500/70 text-indigo-300 shadow-[0_0_10px_rgba(99,102,241,0.3)]"
            : isClassic
            ? "bg-black/50 border-amber-400/20 text-amber-200/50"
            : "bg-black/50 border-white/10 text-white/50"
        } ${isSandbox ? "text-xs sm:text-sm" : "text-sm sm:text-base"}`}
      >
        <span>⏱️</span>
        <span>{seconds}s</span>
      </div>
    </div>
  );
}

const PlayerPad = memo(function PlayerPad({
  code,
  initialSeat,
  initialName,
  isSandbox = false,
  embedded = false,
}: {
  code: string;
  initialSeat?: number;
  initialName?: string;
  isSandbox?: boolean;
  embedded?: boolean;
}) {
  const viewportPosClass = embedded ? "absolute inset-0 w-full h-full" : "fixed inset-0 w-full h-full min-h-screen";
  const mainViewportPosClass = embedded ? "absolute inset-0 w-full h-full" : "fixed inset-0 w-full h-full";
  const defaultToken = useStableToken();
  const token = initialSeat !== undefined ? `sandbox_${code}_seat_${initialSeat}` : defaultToken;
  const isSandboxMode =
    isSandbox ||
    (typeof window !== "undefined" &&
      (window.location.search.includes("sandbox=1") ||
        window.location.search.includes("variant=sandbox") ||
        (token.startsWith("sandbox_") && window.self !== window.top)));
  const padObserverRef = useRef<ResizeObserver | null>(null);
  const [padSize, setPadSize] = useState<{ width: number; height: number }>({ width: 0, height: 0 });
  const padRootRef = useCallback((el: HTMLDivElement | null) => {
    padObserverRef.current?.disconnect();
    padObserverRef.current = null;
    if (!el || typeof ResizeObserver === "undefined") return;
    const updateSize = () => {
      const rect = el.getBoundingClientRect();
      const nextW = Math.round(rect.width);
      const nextH = Math.round(rect.height);
      setPadSize((prev) =>
        Math.abs(prev.width - nextW) >= 2 || Math.abs(prev.height - nextH) >= 2
          ? { width: nextW, height: nextH }
          : prev
      );
    };
    updateSize();
    const ro = new ResizeObserver(updateSize);
    ro.observe(el);
    padObserverRef.current = ro;
  }, []);
  useEffect(() => () => padObserverRef.current?.disconnect(), []);

  const [selectedSeat, setSelectedSeat] = useState<number>(initialSeat ?? 0);
  const [school, setSchool] = useState<string>("");
  const [name, setName] = useState<string | null>(
    initialName || (initialSeat !== undefined ? `Thí sinh ${initialSeat + 1}` : null)
  );

  useEffect(() => {
    if (initialSeat !== undefined) {
      setSelectedSeat(initialSeat);
    }
    if (initialName !== undefined) {
      setName(initialName);
    } else if (initialSeat !== undefined) {
      setName(`Thí sinh ${initialSeat + 1}`);
    } else {
      setName(sessionStorage.getItem("playerName") || "");
    }
  }, [initialName, initialSeat]);

  const effectiveName = initialName !== undefined ? initialName : (name ?? "");
  const [inputName, setInputName] = useState("");
  const { state, join, connected, emit, serverNow, kickedMessage } = useOlympiaSocket({
    code,
    role: "player",
    name: effectiveName,
    token,
    seatId: initialSeat !== undefined ? initialSeat : selectedSeat,
    school,
    enabled: !!token,
    persistToSession: !embedded,
  });

  useEffect(() => {
    if (isSandboxMode || !join?.audioSeason) return;
    prewarmBuzzerSounds(join.audioSeason);
  }, [isSandboxMode, join?.audioSeason]);

  const effectiveSeatId = initialSeat !== undefined ? initialSeat : (join?.seatId ?? selectedSeat);
  const lastBuzzEmitAtRef = useRef<number>(0);
  const [optimisticBuzzPending, setOptimisticBuzzPending] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [zoomedMedia, setZoomedMedia] = useState<ZoomedMediaState | null>(null);

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    setZoomedMedia(null);
  }, [
    state?.stage,
    state?.currentRound,
    state?.khoiDong?.qIdx,
    state?.tangToc?.qIdx,
    state?.veDich?.turnIdx,
    state?.veDich?.qIdx,
    state?.cauHoiPhu?.qIdx,
  ]);

  useEffect(() => {
    if (!zoomedMedia) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" || e.code === "Escape" || e.key === "Esc") {
        e.preventDefault();
        e.stopPropagation();
        setZoomedMedia(null);
      }
    };
    document.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [zoomedMedia]);

  const triggerBuzz = useCallback(async () => {
    const nowLocal = performance.now();
    if (nowLocal - lastBuzzEmitAtRef.current < 90) return;
    lastBuzzEmitAtRef.current = nowLocal;
    setOptimisticBuzzPending(true);

    try {
      await emit("buzz", isSandboxMode ? { seatId: effectiveSeatId } : undefined);
    } finally {
      setTimeout(() => setOptimisticBuzzPending(false), 600);
    }
  }, [emit, isSandboxMode, effectiveSeatId]);

  // Forward first user interaction to parent to unlock display iframe audio in sandbox mode
  useEffect(() => {
    if (typeof window === "undefined") return;
    let unlocked = false;
    const notifyParentUnlock = () => {
      if (unlocked) return;
      unlocked = true;
      try {
        if (window.parent && window.parent !== window) {
          window.parent.postMessage({ type: "UNLOCK_AUDIO" }, "*");
          if (typeof (window.parent as any).__OLYMPIA_FORWARD_UNLOCK__ === "function") {
            (window.parent as any).__OLYMPIA_FORWARD_UNLOCK__();
          }
        }
      } catch {}
    };
    window.addEventListener("pointerdown", notifyParentUnlock, { once: true, passive: true });
    window.addEventListener("keydown", notifyParentUnlock, { once: true, passive: true });
    return () => {
      window.removeEventListener("pointerdown", notifyParentUnlock);
      window.removeEventListener("keydown", notifyParentUnlock);
    };
  }, []);

  const seatId = join?.seatId ?? -1;

  // Compute buzzer availability for keyboard Space shortcut (with !e.repeat anti-spam & server +180ms unlock tolerance)
  const canPressMainBuzz = useCallback((): boolean => {
    if (!state || seatId < 0) return false;
    if (state.bellTestMode) return true;
    if (state.stage !== "playing" || state.introTimer || state.introStandby || state.entranceState?.active) return false;
    const now = serverNow();

    switch (state.currentRound) {
      case "khoiDong": {
        const kd = state.khoiDong;
        if (!kd || kd.phase !== "question") return false;
        const seg = kd.segments[kd.segIdx];
        if (!seg || seg.kind === "solo") return false;
        const isGlobalTimeUp = Boolean(
          seg.globalMs &&
          kd.globalTimer &&
          (kd.globalTimer.remainingMs <= 0 ||
            (kd.globalTimer.startedAt != null && now - kd.globalTimer.startedAt >= kd.globalTimer.remainingMs))
        );
        if (isGlobalTimeUp) return false;
        if (kd.lockedSeats.includes(seatId) || kd.buzzedSeat != null) return false;
        if (kd.buzzUnlockAt && now < kd.buzzUnlockAt) return false;
        return kd.buzzOpen || Boolean(kd.buzzUnlockAt && now >= kd.buzzUnlockAt);
      }
      case "vcnv": {
        const v = state.vcnv;
        if (!v || v.phase === "done") return false;
        return !v.eliminatedSeats.includes(seatId) && !v.bells.some((b) => b.seat === seatId);
      }
      case "veDich": {
        const vd = state.veDich;
        if (!vd || vd.phase !== "stealing" || !vd.steal?.open) return false;
        const owner = vd.order[vd.turnIdx];
        return owner !== seatId && vd.steal.buzzedSeat == null;
      }
      case "cauHoiPhu": {
        const cp = state.cauHoiPhu;
        if (!cp) return false;
        if (cp.phase === "drawLots" && cp.drawLots) {
          return (
            cp.drawLots.phase === "waitingBell" &&
            cp.drawLots.bellOpen &&
            cp.tied.includes(seatId) &&
            !cp.drawLots.buzzOrder.includes(seatId)
          );
        }
        if (cp.phase !== "question" || !cp.buzzOpen) return false;
        return cp.tied.includes(seatId) && !cp.buzzedThisQuestion.includes(seatId) && cp.buzzedSeat == null;
      }
      default:
        return false;
    }
  }, [state, seatId, serverNow]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.repeat) return; // Anti-spam guard: ignore held-down key repeats
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (e.code === "Space") {
        if (canPressMainBuzz()) {
          e.preventDefault();
          triggerBuzz();
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [canPressMainBuzz, triggerBuzz]);

  if (kickedMessage) {
    return (
      <div className={`${viewportPosClass} bg-gradient-to-b from-[#1a0505] via-[#2d0a0a] to-[#0a0202] text-white p-6 flex flex-col items-center justify-center gap-6 text-center select-none`}>
        <div className="w-20 h-20 rounded-full bg-rose-500/20 border-2 border-rose-500/50 flex items-center justify-center text-4xl shadow-xl shadow-rose-950/50">
          🚫
        </div>
        <div className="space-y-2 max-w-md">
          <h2 className="text-xl sm:text-2xl font-black text-rose-300">ĐÃ RỜI PHÒNG THI</h2>
          <p className="text-sm text-slate-300">{kickedMessage}</p>
        </div>
        <div className="flex flex-wrap gap-3 justify-center">
          <a
            href="/"
            className="px-5 py-2.5 rounded-xl bg-white/10 hover:bg-white/20 text-white font-bold text-sm border border-white/20 transition cursor-pointer"
          >
            ← Về trang chủ
          </a>
          <button
            type="button"
            onClick={() => {
              if (typeof window !== "undefined") {
                sessionStorage.removeItem("playerName");
                localStorage.removeItem("playerName");
                window.location.href = `/play?pin=${code}`;
              }
            }}
            className="px-5 py-2.5 rounded-xl bg-gradient-to-r from-cyan-600 to-blue-600 hover:from-cyan-500 hover:to-blue-500 text-white font-black text-sm shadow-lg shadow-cyan-900/50 transition cursor-pointer"
          >
            🔄 Tham gia lại
          </button>
        </div>
      </div>
    );
  }

  if (!name) {
    const totalSeats = state?.seatCount || 4;
    const isClassic = state?.themeMode === "o26_classic";

    return (
      <div
        className={`${viewportPosClass} text-white p-6 flex flex-col items-center justify-center select-none overflow-y-auto ${
          isClassic
            ? "bg-gradient-to-b from-[#24272c] via-[#1a1c20] to-[#101114]"
            : "bg-gradient-to-b from-[#080d24] via-[#0e173b] to-[#040714]"
        }`}
      >
        <div
          className={`w-full max-w-md rounded-3xl p-6 sm:p-8 space-y-5 shadow-2xl backdrop-blur-xl text-center my-auto transition-all ${
            isClassic
              ? "bg-gradient-to-b from-[#1c1e22] via-[#26292f] to-[#1c1e22] border-2 border-[#d4af37]/60 shadow-[0_8px_32px_rgba(0,0,0,0.8)]"
              : "bg-slate-900/95 border border-cyan-500/40"
          }`}
        >
          <div className="text-4xl">🏔️</div>
          <div className="space-y-1">
            <h2 className="text-xl font-black text-transparent bg-clip-text bg-gradient-to-r from-amber-300 to-yellow-400">
              ĐƯỜNG LÊN ĐỈNH OLYMPIA
            </h2>
            <p className="text-xs text-slate-400">
              Phòng thi PIN: <b className="text-cyan-400 font-mono text-sm tracking-widest">{code}</b>
            </p>
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              const trimmed = inputName.trim();
              if (trimmed) {
                sessionStorage.setItem("playerName", trimmed);
                setName(trimmed);
              }
            }}
            className="space-y-4 text-left"
          >
            <div>
              <label className="block text-xs font-bold text-slate-300 mb-1.5">Họ và tên thí sinh:</label>
              <input
                type="text"
                autoFocus
                required
                maxLength={30}
                value={inputName}
                onChange={(e) => setInputName(e.target.value)}
                placeholder="Nhập họ và tên..."
                className={`w-full px-4 py-3 rounded-xl font-bold placeholder:text-slate-500 focus:outline-none text-sm transition-all ${
                  isClassic
                    ? "bg-[#121418] border-2 border-[#d4af37]/60 text-white placeholder:text-amber-200/40 focus:border-[#d4af37] focus:ring-2 focus:ring-[#d4af37]/30"
                    : "bg-black/60 border border-white/20 text-white focus:border-cyan-400 focus:ring-2 focus:ring-cyan-400/20"
                }`}
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-300 mb-1.5">Trường / Đơn vị (tùy chọn):</label>
              <input
                type="text"
                maxLength={50}
                value={school}
                onChange={(e) => setSchool(e.target.value)}
                placeholder="VD: THPT Chuyên Hà Nội - Amsterdam"
                className={`w-full px-4 py-2.5 rounded-xl text-xs placeholder:text-slate-500 focus:outline-none transition-all ${
                  isClassic
                    ? "bg-[#121418] border border-[#d4af37]/40 text-white placeholder:text-amber-200/40 focus:border-[#d4af37]"
                    : "bg-black/60 border border-white/20 text-white focus:border-cyan-400"
                }`}
              />
            </div>

            {/* Visual Seat Picker */}
            <div className="space-y-2 pt-1">
              <label className="block text-xs font-bold text-slate-300">
                Chọn vị trí dự thi ({totalSeats} ghế):
              </label>
              <div className="grid grid-cols-2 gap-2.5">
                {Array.from({ length: totalSeats }).map((_, idx) => {
                  const seat = state?.seats?.[idx];
                  const isOccupied = Boolean(seat?.approved && seat?.playerKey && seat.playerKey !== token);
                  const isSelected = selectedSeat === idx;
                  const color = SEAT_COLORS[idx % SEAT_COLORS.length] || "#0284c7";

                  const seatButtonClass = isOccupied
                    ? "bg-slate-950/60 border-slate-800 opacity-50 cursor-not-allowed"
                    : isSelected
                    ? isClassic
                      ? "bg-amber-500/20 border-2 border-[#fef08a] ring-2 ring-[#d4af37]/40 shadow-lg cursor-pointer"
                      : "bg-cyan-500/20 border-cyan-400 ring-2 ring-cyan-400/40 shadow-lg cursor-pointer"
                    : isClassic
                    ? "bg-[#141619] border border-[#d4af37]/30 hover:border-[#d4af37]/60 cursor-pointer"
                    : "bg-slate-800/60 border-white/10 hover:border-white/30 cursor-pointer";

                  return (
                    <button
                      key={idx}
                      type="button"
                      disabled={isOccupied}
                      onClick={() => setSelectedSeat(idx)}
                      className={`p-3 rounded-2xl border text-left transition flex flex-col justify-between ${seatButtonClass}`}
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-black uppercase tracking-wider" style={{ color }}>
                          Vị trí {idx + 1}
                        </span>
                        {isOccupied && <span className="text-[10px] text-slate-500 font-bold">ĐÃ CÓ NGƯỜI</span>}
                        {!isOccupied && isSelected && (
                          <span className={`text-xs ${isClassic ? "text-[#fef08a]" : "text-cyan-400"}`}>✓ Đang chọn</span>
                        )}
                      </div>
                      <div className="text-xs font-bold text-white truncate mt-1">
                        {isOccupied ? seat?.name || "Đã duyệt" : "Còn trống"}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            <button
              type="submit"
              disabled={!inputName.trim()}
              className={`w-full py-3.5 rounded-xl font-black text-sm shadow-lg disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer transition transform active:scale-95 ${
                isClassic
                  ? "bg-gradient-to-b from-[#d97706] via-[#b45309] to-[#78350f] border border-[#fef08a] hover:brightness-110 text-white shadow-amber-900/40"
                  : "bg-gradient-to-r from-amber-500 via-red-500 to-violet-600 hover:from-amber-400 hover:to-violet-500 text-white shadow-amber-500/30"
              }`}
            >
              🚀 ĐĂNG KÝ VỊ TRÍ & VÀO PHÒNG
            </button>
          </form>
        </div>
      </div>
    );
  }

  if (join && !join.ok) {
    return (
      <div className={`${viewportPosClass} bg-gradient-to-b from-[#080d24] via-[#0e173b] to-[#040714] text-white p-6 flex flex-col items-center justify-center gap-4`}>
        <div className="text-rose-300 text-lg text-center font-bold">{join.error}</div>
        <div className="flex items-center gap-4 mt-2">
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="px-4 py-2 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-white font-bold text-sm shadow cursor-pointer transition"
          >
            🔄 Thử kết nối lại
          </button>
          <a href="/play" className="underline text-sky-300 text-sm">
            ← Quay lại
          </a>
        </div>
      </div>
    );
  }

  if (!state || join?.seatId == null) {
    return (
      <div className={`${viewportPosClass} bg-gradient-to-b from-[#080d24] via-[#0e173b] to-[#040714] text-sky-200 flex items-center justify-center p-8 text-lg font-bold`}>
        Đang kết nối…
      </div>
    );
  }

  const mySeatId = initialSeat !== undefined ? initialSeat : (join?.seatId ?? selectedSeat);
  const me = state.seats[mySeatId];
  const isApproved =
    me?.approved === true ||
    token.startsWith("sandbox_") ||
    state.stage !== "lobby";

  // Check if player is waiting for Host approval or was rejected
  if (!isApproved) {
    const isPending =
      state.joinRequests?.some((r) => r.id === token) ||
      (me?.playerKey === token && me?.approved === false);

    if (!isPending && me?.playerKey !== token) {
      return (
        <div className={`${viewportPosClass} bg-gradient-to-b from-[#1a0505] via-[#2d0a0a] to-[#0a0202] text-white p-6 flex flex-col items-center justify-center gap-6 text-center select-none animate-fade-in`}>
          <div className="w-20 h-20 rounded-full bg-rose-500/20 border-2 border-rose-500/50 flex items-center justify-center text-4xl shadow-xl shadow-rose-950/50">
            ⚠️
          </div>
          <div className="space-y-2 max-w-md">
            <h2 className="text-xl sm:text-2xl font-black text-rose-300 uppercase">
              YÊU CẦU ĐÃ BỊ TỪ CHỐI
            </h2>
            <p className="text-sm text-slate-300">
              Host đã từ chối yêu cầu tham gia Vị trí {mySeatId + 1} của bạn. Vui lòng chọn lại vị trí khác hoặc đổi tên.
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              sessionStorage.removeItem("playerName");
              setName(null);
            }}
            className="px-6 py-3 rounded-xl bg-gradient-to-r from-cyan-600 to-blue-600 hover:from-cyan-500 hover:to-blue-500 text-white font-black text-sm shadow-lg shadow-cyan-900/50 transition cursor-pointer"
          >
            🔄 Chọn lại vị trí khác
          </button>
        </div>
      );
    }

    const isClassic = state?.themeMode === "o26_classic";

    return (
      <div
        className={`${viewportPosClass} text-white p-6 flex flex-col items-center justify-center select-none animate-fade-in ${
          isClassic
            ? "bg-gradient-to-b from-[#24272c] via-[#1a1c20] to-[#101114]"
            : "bg-gradient-to-b from-[#080d24] via-[#0e173b] to-[#040714]"
        }`}
      >
        <div
          className={`w-full max-w-md rounded-3xl p-8 space-y-6 shadow-2xl backdrop-blur-xl text-center transition-all ${
            isClassic
              ? "bg-gradient-to-b from-[#1c1e22] via-[#26292f] to-[#1c1e22] border-2 border-[#d4af37]/60 shadow-[0_8px_32px_rgba(0,0,0,0.8)]"
              : "bg-slate-900/95 border border-amber-400/40"
          }`}
        >
          <div className="relative inline-flex items-center justify-center">
            <div className="w-20 h-20 rounded-full bg-amber-400/10 border-2 border-amber-400/60 flex items-center justify-center text-3xl animate-pulse">
              ⏳
            </div>
            <div className="absolute inset-0 rounded-full border border-amber-400/30 animate-ping" />
          </div>
          <div className="space-y-2">
            <h2 className="text-2xl font-black text-transparent bg-clip-text bg-gradient-to-r from-amber-300 to-yellow-400 uppercase tracking-wide">
              ĐANG CHỜ PHÊ DUYỆT
            </h2>
            <p className="text-sm text-slate-300">
              Xin chào <b className="text-amber-300">{name}</b>!
            </p>
            <div
              className={`p-3.5 rounded-2xl text-xs sm:text-sm font-semibold ${
                isClassic
                  ? "bg-[#2a2d33] border border-[#d4af37]/40 text-amber-200 shadow"
                  : "bg-amber-500/10 border border-amber-400/30 text-amber-200"
              }`}
            >
              Bạn đã đăng ký tham gia thi đấu tại <b>Vị trí {mySeatId + 1}</b>.
            </div>
            <p className="text-xs text-slate-400 leading-relaxed">
              Vui lòng đợi Quản trò (Host) phê duyệt danh sách chính thức để bắt đầu cuộc thi...
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              sessionStorage.removeItem("playerName");
              setName(null);
            }}
            className={`px-5 py-2.5 rounded-xl text-xs font-bold transition cursor-pointer ${
              isClassic
                ? "bg-[#141619] hover:bg-[#202328] text-amber-200 border border-[#d4af37]/40"
                : "bg-white/10 hover:bg-white/20 text-slate-300 hover:text-white border border-white/20"
            }`}
          >
            ← Chọn lại vị trí khác / Đổi tên
          </button>
        </div>
      </div>
    );
  }

  const seats = activeSeats(state);
  const myTestLog = state.bellTestLogs?.find((b) => b.seat === me.id);

  // Determine active timer for the top display box (support both per-question and global round timer in Khởi Động)
  const kdTimer = state.khoiDong
    ? (state.khoiDong.timer?.startedAt != null
        ? state.khoiDong.timer
        : state.khoiDong.globalTimer?.startedAt != null
        ? state.khoiDong.globalTimer
        : (state.khoiDong.globalTimer || state.khoiDong.timer))
    : null;

  const activeTimer =
    state.currentRound === "khoiDong"
      ? kdTimer
      : state.currentRound === "vcnv"
      ? state.vcnv?.timer
      : state.currentRound === "tangToc"
      ? state.tangToc?.timer
      : state.currentRound === "veDich"
      ? state.veDich?.phase === "stealing" && state.veDich.steal
        ? state.veDich.steal.timer
        : state.veDich?.timer
      : state.currentRound === "cauHoiPhu"
      ? state.cauHoiPhu?.timer
      : null;

  // Determine if current state is Solo Khởi Động (no buzzer/input required, single status line)
  const isSoloKd =
    state.stage === "playing" &&
    state.currentRound === "khoiDong" &&
    state.khoiDong?.segments[state.khoiDong.segIdx]?.kind === "solo";

  const isBuzzerRound =
    Boolean(state.bellTestMode) ||
    (state.stage === "playing" && state.currentRound === "khoiDong" && !isSoloKd && Boolean(state.khoiDong?.started)) ||
    (state.stage === "playing" && state.currentRound === "veDich" && state.veDich?.phase === "stealing") ||
    (state.stage === "playing" &&
      state.currentRound === "cauHoiPhu" &&
      (state.cauHoiPhu?.phase === "question" || state.cauHoiPhu?.phase === "drawLots"));

  const isClassic = state?.themeMode === "o26_classic";
  const compactUi = Boolean(isSandboxMode || (padSize.height > 0 && padSize.height < 460));
  const isTinyHeight = padSize.height > 0 && padSize.height < 300;
  const isCompactWidth = padSize.width > 0 && padSize.width < 440;

  return (
    <div
      ref={padRootRef}
      className={`${mainViewportPosClass} ${
        isTinyHeight
          ? "overflow-y-auto overflow-x-hidden [scrollbar-width:thin] [scrollbar-color:rgba(251,191,36,0.35)_transparent]"
          : "overflow-hidden"
      } text-white ${
        compactUi ? "p-1 gap-1" : "p-2 sm:p-3 gap-2"
      } flex flex-col justify-between select-none relative ${
        isClassic
          ? "bg-gradient-to-b from-[#24272c] via-[#1a1c20] to-[#101114] font-classic-arial"
          : "bg-gradient-to-b from-[#070b1e] via-[#0c1433] to-[#040611]"
      }`}
      style={isClassic ? { fontFamily: "Arial, 'Helvetica Neue', Helvetica, sans-serif" } : undefined}
    >
      {/* Subtle radial warmth / gold sheen when in Classic Mode */}
      {isClassic && (
        <div
          className="absolute inset-0 pointer-events-none opacity-40 z-0"
          style={{
            backgroundImage: "radial-gradient(ellipse at 50% 0%, rgba(212,175,55,0.15) 0%, transparent 70%)",
          }}
        />
      )}

      {/* ═══════════════════════════════════════════════════════════════════════
          TOP DISPLAY AREA (Header + 4-Contestant Score Cards + Question Box)
         ═══════════════════════════════════════════════════════════════════════ */}
      <div
        className={`${
          isTinyHeight ? "shrink-0 min-h-[168px]" : "flex-1 min-h-0 overflow-hidden"
        } flex flex-col ${compactUi ? "gap-1" : "gap-2"} relative z-10`}
      >
        {/* 1. Round Header + Sub-status + Bell Test Mode Indicator */}
        <div
          className={`shrink-0 flex items-center justify-between gap-1.5 transition-all ${
            compactUi ? "rounded-lg px-2 py-0.5" : "rounded-xl px-3 py-1.5"
          } ${
            isClassic
              ? "bg-gradient-to-r from-[#1c1e22] via-[#26292f] to-[#1c1e22] border border-[#d4af37]/60 shadow-[0_2px_8px_rgba(0,0,0,0.7)]"
              : "bg-slate-950/85 border border-white/15"
          }`}
        >
          <div className="flex items-center gap-1.5 min-w-0">
            <span
              className={`rounded-lg uppercase tracking-wider shrink-0 transition-all ${
                compactUi
                  ? "px-1.5 py-0.2 text-[10px] sm:text-[11px] font-black"
                  : "px-2.5 py-0.5 text-xs sm:text-sm font-black"
              }`}
              style={{
                background: isClassic
                  ? "linear-gradient(135deg, #b8860b 0%, #854d0e 50%, #451a03 100%)"
                  : "linear-gradient(135deg, #c62828 0%, #8e0000 100%)",
                border: isClassic ? "1.5px solid #fef08a" : "1px solid rgba(255,255,255,0.25)",
                color: isClassic ? "#fef3c7" : "#ffffff",
              }}
            >
              {state.currentRound ? ROUND_LABELS[state.currentRound] : state.stage === "lobby" ? "PHÒNG CHỜ" : "KẾT THÚC"}
            </span>
            <span className={`${compactUi ? "text-[11px]" : "text-xs sm:text-sm"} font-bold truncate ${isClassic ? "text-amber-200" : "text-slate-300"}`}>
              {getSubRoundLabel(state)}
            </span>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {state.bellTestMode && (
              <span
                className={`rounded-full font-black animate-pulse ${
                  compactUi ? "px-1.5 py-0.2 text-[9.5px]" : "px-2.5 py-0.5 text-[11px] sm:text-xs"
                } ${
                  isClassic
                    ? "bg-amber-500/25 border border-[#d4af37] text-amber-200 shadow-[0_0_10px_rgba(212,175,55,0.4)]"
                    : "bg-amber-500/25 border border-amber-400 text-amber-300"
                }`}
              >
                🔔 {compactUi ? "THỬ CHUÔNG" : `CHẾ ĐỘ THỬ CHUÔNG ${myTestLog ? `(Lượt ${myTestLog.order})` : ""}`}
              </span>
            )}
            <span className={`${compactUi ? "text-[10px]" : "text-[11px] sm:text-xs"} font-bold ${isClassic ? "text-amber-300/80" : "text-slate-400"}`}>
              Ghế {me.id + 1} {connected ? "🟢" : "🔴"}
            </span>
            {activeTimer && (
              <PlayerPadCountdown
                timer={activeTimer}
                serverNow={serverNow}
                isClassic={isClassic}
                isSandbox={compactUi}
                inline
              />
            )}
          </div>
        </div>

        {/* 2. All Contestant Score Cards Bar: Strictly 1 Single Line for all shapes */}
        <div
          className={`shrink-0 grid ${compactUi ? "gap-1" : "gap-1 sm:gap-1.5"} w-full items-center`}
          style={{
            gridTemplateColumns: `repeat(${Math.max(1, seats.length)}, minmax(0, 1fr))`,
          }}
        >
          {seats.map((s) => {
            const isMe = s.id === me.id;
            const isBuzzed =
              (state.currentRound === "khoiDong" && state.khoiDong?.buzzedSeat === s.id) ||
              (state.currentRound === "vcnv" && state.vcnv?.bells.some((b) => b.seat === s.id)) ||
              (state.currentRound === "veDich" && state.veDich?.steal?.buzzedSeat === s.id) ||
              (state.currentRound === "cauHoiPhu" && state.cauHoiPhu?.buzzedSeat === s.id);
            const isLocked =
              (state.currentRound === "khoiDong" && state.khoiDong?.lockedSeats.includes(s.id)) ||
              (state.currentRound === "vcnv" && state.vcnv?.eliminatedSeats.includes(s.id));

            const cardClass = isClassic
              ? isMe
                ? "bg-gradient-to-b from-[#4a1515] via-[#2b1010] to-[#1a0808] border-2 border-[#f59e0b] shadow-[0_0_12px_rgba(245,158,11,0.5)]"
                : isBuzzed
                ? "bg-gradient-to-b from-[#452b0a] via-[#2d1c05] to-[#170e02] border-2 border-[#fef08a] shadow-[0_0_16px_rgba(254,240,138,0.8)]"
                : "bg-gradient-to-b from-[#2a2d33] via-[#1e2025] to-[#141518] border border-[#d4af37]/50 shadow-[0_2px_6px_rgba(0,0,0,0.6)]"
              : isMe
              ? "border-2 border-red-500 bg-gradient-to-b from-red-950/75 via-slate-900/95 to-slate-950 shadow-[0_0_16px_rgba(239,68,68,0.45)]"
              : isBuzzed
              ? "border-2 border-amber-400 bg-amber-950/50 shadow-[0_0_14px_rgba(245,158,11,0.4)]"
              : "border border-white/15 bg-slate-900/80";

            const nameColor = isClassic
              ? isMe
                ? "text-amber-200"
                : isBuzzed
                ? "text-amber-100"
                : "text-amber-200"
              : isMe
              ? "text-amber-300"
              : "text-slate-300";

            const scoreColor = isClassic
              ? isMe
                ? "text-white drop-shadow-[0_0_8px_rgba(245,158,11,0.5)]"
                : isBuzzed
                ? "text-[#fef08a]"
                : "text-[#fbbf24]"
              : isMe
              ? "text-white"
              : "text-amber-300";

            const borderLeftColor = isClassic
              ? isMe
                ? "#f59e0b"
                : isBuzzed
                ? "#fef08a"
                : SEAT_COLORS[s.id] || "#d4af37"
              : isMe
              ? "#ef4444"
              : SEAT_COLORS[s.id] || "#38bdf8";

            return (
              <div
                key={s.id}
                className={`${
                  compactUi ? "h-7 rounded-lg px-1.5 py-0.5" : "h-8 sm:h-9 md:h-10 rounded-lg sm:rounded-xl px-1.5 sm:px-2 py-0.5"
                } flex items-center justify-between gap-1 transition-all relative overflow-hidden min-w-0 ${cardClass}`}
                style={{
                  borderLeftWidth: compactUi ? "3px" : "4px",
                  borderLeftColor,
                }}
              >
                <div className="flex items-center gap-1 min-w-0 overflow-hidden flex-1 py-0.5">
                  <span
                    className={`${
                      compactUi ? "text-[9.5px]" : "text-[10px] sm:text-xs"
                    } font-extrabold uppercase truncate tracking-tight text-left leading-normal ${nameColor}`}
                    style={{
                      fontStretch: "condensed",
                      letterSpacing: "-0.03em",
                      transform: "scaleX(0.96)",
                      transformOrigin: "left center",
                    }}
                    title={s.name || `TS ${s.id + 1}`}
                  >
                    {s.name || `TS ${s.id + 1}`}
                  </span>
                  {isMe && (
                    <span
                      className={`px-1 py-0.2 rounded ${
                        compactUi ? "text-[7px]" : "text-[8px] sm:text-[8.5px]"
                      } font-black uppercase shrink-0 ${
                        isClassic
                          ? "bg-gradient-to-b from-[#b91c1c] to-[#7f1d1d] border border-[#fef08a] text-amber-100 shadow"
                          : "bg-red-600 text-white"
                      }`}
                    >
                      BẠN
                    </span>
                  )}
                  {isBuzzed && <span className={`${compactUi ? "text-[9px]" : "text-[10px] sm:text-xs"} animate-bounce shrink-0`}>🔔</span>}
                  {isLocked && <span className={`${compactUi ? "text-[9px]" : "text-[10px] sm:text-xs"} text-rose-400 shrink-0`}>🔒</span>}
                </div>
                <span className={`${compactUi ? "text-xs" : "text-xs sm:text-sm md:text-base"} font-black font-mono tabular-nums leading-none shrink-0 ml-1 ${scoreColor}`}>
                  {s.score}
                </span>
              </div>
            );
          })}
        </div>

        {/* 3. Fixed Question & Media Box */}
        <div
          className={`flex-1 ${
            isTinyHeight
              ? "min-h-[104px] rounded-xl p-1.5"
              : compactUi
              ? "min-h-0 rounded-xl p-1.5 sm:p-2"
              : "min-h-[90px] rounded-2xl p-2 sm:p-3"
          } flex flex-col justify-between relative overflow-hidden transition-all ${
            isClassic
              ? "bg-gradient-to-b from-[#181b22] via-[#121418] to-[#0a0b0e] border-2 sm:border-[3px] border-[#d4af37] shadow-[0_8px_30px_rgba(0,0,0,0.9),0_0_15px_rgba(212,175,55,0.25)] outline outline-1 outline-[#78350f] outline-offset-[-3px]"
              : "bg-slate-950/85 border-2 border-white/15 shadow-inner"
          }`}
        >
          {/* VCNV Eliminated Lock Status Badge (merged single-view CNV & Hàng ngang layout) */}
          {state.stage === "playing" &&
            state.currentRound === "vcnv" &&
            state.vcnv?.eliminatedSeats.includes(me.id) && (
              <div
                className={`shrink-0 flex items-center justify-end ${
                  compactUi ? "mb-1 pb-1" : "mb-1.5 pb-1.5"
                } border-b w-full ${isClassic ? "border-[#d4af37]/30" : "border-white/10"}`}
              >
                <span
                  className={`${
                    compactUi ? "text-[9.5px] px-1.5 py-0.5" : "text-xs px-2 py-0.5"
                  } font-black rounded-lg border shrink-0 whitespace-nowrap ${
                    isClassic
                      ? "text-rose-300 bg-rose-950/70 border-rose-500/50 shadow"
                      : "text-rose-400 bg-rose-950/60 border border-rose-500/40"
                  }`}
                >
                  🔒 Khóa quyền
                </span>
              </div>
            )}

          {/* Main Question / Content Area - top-left aligned across all rounds & themes (timer moved to top-right header) */}
          <div className="flex-1 min-h-0 flex flex-col items-start justify-start text-left overflow-y-auto [scrollbar-width:thin] [scrollbar-color:rgba(251,191,36,0.35)_transparent] px-1.5 py-0.5 w-full">
            <div className="w-full flex flex-col items-start justify-start py-0.5 text-left">
              <QuestionBoxContent
                state={state}
                seatId={me.id}
                emit={emit}
                serverNow={serverNow}
                isClassic={isClassic}
                isSandbox={compactUi}
                isTinyHeight={isTinyHeight}
                isCompactWidth={isCompactWidth}
                onZoomMedia={setZoomedMedia}
              />
            </div>
          </div>
        </div>
      </div>

      {/* ═══════════════════════════════════════════════════════════════════════
          BOTTOM FIXED INTERACTION AREA (Buzzer / Answer Input / CNV Bell)
         ═══════════════════════════════════════════════════════════════════════ */}
      <div
        className={`shrink-0 ${isTinyHeight ? "sticky bottom-0 z-20" : "relative z-10"} ${
          compactUi ? "rounded-xl px-2 py-1" : "rounded-2xl px-3 sm:px-6 py-1.5"
        } flex items-center justify-center overflow-hidden shadow-2xl transition-all ${
          isClassic
            ? "bg-gradient-to-r from-[#1c1e22] via-[#26292f] to-[#1c1e22] border-2 border-[#d4af37]/60 shadow-[0_6px_20px_rgba(0,0,0,0.8)]"
            : "bg-slate-950/95 border-2 border-white/15"
        } ${
          compactUi
            ? isBuzzerRound
              ? "h-auto min-h-[48px] max-h-[66px]"
              : "h-auto min-h-[38px] max-h-[54px]"
            : isBuzzerRound
            ? "h-auto min-h-[96px] sm:min-h-[110px] max-h-[140px]"
            : "h-auto min-h-[46px] sm:min-h-[52px] max-h-[76px]"
        }`}
      >
        <InteractionZone
          state={state}
          seatId={me.id}
          emit={emit}
          triggerBuzz={triggerBuzz}
          serverNow={serverNow}
          optimisticBuzzPending={optimisticBuzzPending}
          isClassic={isClassic}
          isSandbox={compactUi}
        />
      </div>

      {mounted &&
        typeof document !== "undefined" &&
        zoomedMedia &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Phóng to hình ảnh / video"
            className="fixed inset-0 z-[100] bg-black/85 backdrop-blur-md flex items-center justify-center p-4 sm:p-8 animate-fade-in"
            onClick={() => setZoomedMedia(null)}
          >
            <button
              type="button"
              onClick={() => setZoomedMedia(null)}
              aria-label="Đóng phóng to"
              className="fixed top-4 right-4 z-[110] w-10 h-10 rounded-full bg-slate-900/90 hover:bg-rose-600 text-white border border-white/25 font-black text-lg flex items-center justify-center shadow-2xl cursor-pointer transition"
            >
              ✕
            </button>
            <div
              className="relative max-w-[92vw] max-h-[88vh] flex items-center justify-center"
              onClick={(e) => e.stopPropagation()}
            >
              {zoomedMedia.kind === "image" && (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={zoomedMedia.url}
                  alt=""
                  className="max-w-[90vw] max-h-[84vh] object-contain rounded-2xl shadow-2xl border border-white/15"
                />
              )}
              {zoomedMedia.kind === "video" && (
                <video
                  src={zoomedMedia.url}
                  controls
                  playsInline
                  className="max-w-[90vw] max-h-[84vh] rounded-2xl shadow-2xl border border-white/15 bg-black"
                />
              )}
              {zoomedMedia.kind === "tangTocVideo" && (
                <div className="w-[min(90vw,960px)] aspect-video rounded-2xl overflow-hidden border border-cyan-400/40 shadow-2xl bg-slate-950">
                  <SyncedTangTocVideo
                    url={zoomedMedia.url}
                    timer={state.tangToc?.timer}
                    serverNow={serverNow}
                    clueLimitSec={zoomedMedia.clueLimitSec}
                    className="w-full h-full object-contain"
                  />
                </div>
              )}
              {zoomedMedia.kind === "vcnvPuzzle" && state.vcnv && (
                <div
                  className={`relative w-[min(90vw,860px)] aspect-video rounded-2xl overflow-hidden border-2 shadow-2xl ${
                    isClassic ? "border-amber-400/80 bg-[#0d131f]" : "border-cyan-400/70 bg-[#071739]"
                  }`}
                >
                  <VcnvMaskedPuzzleSurface vcnv={state.vcnv} isClassic={isClassic} compact={false} isZoomed={true} />
                </div>
              )}
            </div>
          </div>,
          document.body
        )}
    </div>
  );
});

export default PlayerPad;

function getSubRoundLabel(state: OlympiaState): string {
  if (state.stage === "lobby") return "Đang chờ quản trò bắt đầu trận đấu";
  if (state.stage === "finished") return "Trận đấu đã kết thúc";
  if (state.introTimer || state.introStandby || state.entranceState?.active) {
    return state.entranceState?.active ? "Chào sân & Giới thiệu thí sinh" : "Khai mạc & Giới thiệu trận đấu";
  }
  if (state.banner) return state.banner;

  switch (state.currentRound) {
    case "khoiDong": {
      const kd = state.khoiDong;
      if (!kd) return "";
      const seg = kd.segments[kd.segIdx];
      const isUnlimitedQ = seg.questions >= 50 || Boolean(seg.globalMs && seg.questions >= 30);
      const qNum = kd.qIdx >= 0 ? ` · Câu ${kd.qIdx + 1}${!isUnlimitedQ ? `/${seg.questions}` : ""}` : "";
      if (seg.kind === "solo") {
        return `Khởi động riêng — ${seatName(state, seg.seat)}${qNum}`;
      }
      return `Khởi động chung${qNum}`;
    }
    case "vcnv": {
      const v = state.vcnv;
      if (!v) return "";
      const kwLen = v.keywordLength ?? (v.keyword ? v.keyword.replace(/\s+/g, "").length : 0);
      if (v.currentRow >= 0 && v.currentRow < 4) {
        const lc = v.rows[v.currentRow]?.letterCount || v.rows[v.currentRow]?.answer?.length || "?";
        const rowUnit = getVcnvUnit(v.rows[v.currentRow]?.answer || "");
        const kwUnit = getVcnvUnit(v.keyword || "");
        return `Hàng ngang số ${v.currentRow + 1} (${lc} ${rowUnit}) · CNV: ${kwLen} ${kwUnit}`;
      }
      if (v.currentRow === 4) {
        const kwUnit = getVcnvUnit(v.keyword || "");
        return `Ô trung tâm · CNV: ${kwLen} ${kwUnit}`;
      }
      const kwUnit = getVcnvUnit(v.keyword || "");
      return `Chướng ngại vật gồm ${kwLen} ${kwUnit}`;
    }
    case "tangToc": {
      const tt = state.tangToc;
      if (!tt || tt.qIdx < 0) return "Chuẩn bị câu hỏi Tăng Tốc";
      return `Tăng tốc câu số ${tt.qIdx + 1}/4`;
    }
    case "veDich": {
      const vd = state.veDich;
      if (!vd) return "";
      const owner = vd.order[vd.turnIdx];
      const qInfo = vd.current ? ` · Câu ${vd.qIdx + 1} (${vd.current.points} điểm)` : "";
      return `Lượt thi của ${seatName(state, owner)}${qInfo}`;
    }
    case "cauHoiPhu": {
      const cp = state.cauHoiPhu;
      if (!cp) return "";
      if (cp.phase === "drawLots") return "Bốc thăm may mắn";
      if (cp.qIdx < 0) return "Câu hỏi phụ";
      return state.chpQuestionLimit === "unlimited"
        ? `Câu hỏi phụ ${cp.qIdx + 1}`
        : `Câu hỏi phụ ${Math.min(3, cp.qIdx + 1)}/3`;
    }
    default:
      return "";
  }
}

function VcnvMaskedPuzzleSurface({
  vcnv,
  isClassic,
  compact,
  isZoomed = false,
}: {
  vcnv: NonNullable<OlympiaState["vcnv"]>;
  isClassic?: boolean;
  compact?: boolean;
  isZoomed?: boolean;
}) {
  const resolvedMystery = resolveMediaUrl(vcnv.mysteryImage) ?? vcnv.mysteryImage;
  return (
    <>
      {resolvedMystery ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={resolvedMystery} alt="Hình ảnh CNV" className="absolute inset-0 z-0 w-full h-full object-cover" />
      ) : (
        <div className="absolute inset-0 z-0 flex items-center justify-center text-[10px] text-slate-400 px-2">Chưa có ảnh CNV</div>
      )}
      {/* 4 L-Shaped Corner Quadrants (1, 2, 4, 3) — 100% Opaque, Zero Overlap with Center Piece 5 */}
      <div className="absolute inset-0 z-10 grid grid-cols-2 grid-rows-2">
        {VCNV_QUAD_PIECES.map((piece) => {
          const isRevealed = Boolean(vcnv.piecesRevealed?.[piece.index]);
          const isSelectedPiece = vcnv.currentRow === piece.index;
          return (
            <div
              key={piece.index}
              className={`relative ${
                isRevealed
                  ? "opacity-0 pointer-events-none transition-opacity duration-500"
                  : isSelectedPiece
                  ? isClassic
                    ? "bg-gradient-to-br from-[#3b2406] to-[#1a0f02] opacity-100"
                    : "bg-gradient-to-br from-[#0f3178] to-[#081d4a] opacity-100"
                  : isClassic
                  ? "bg-[#141924] opacity-100"
                  : "bg-[#0b1b3d] opacity-100"
              }`}
              style={{ clipPath: piece.clipPath }}
            >
              <svg
                viewBox="0 0 100 100"
                preserveAspectRatio="none"
                className="absolute inset-0 w-full h-full pointer-events-none"
              >
                <polygon
                  points={piece.svgPoints}
                  fill="none"
                  stroke={
                    isSelectedPiece
                      ? "#fbbf24"
                      : isClassic
                      ? "rgba(212, 175, 55, 0.72)"
                      : "rgba(34, 211, 238, 0.7)"
                  }
                  strokeWidth={isSelectedPiece ? "2.4" : "1.5"}
                  vectorEffect="non-scaling-stroke"
                />
              </svg>
              <span
                className={`absolute -translate-x-1/2 -translate-y-1/2 ${piece.labelPos} ${
                  isZoomed ? "text-2xl sm:text-3xl" : compact ? "text-[11px]" : "text-sm sm:text-base"
                } font-black select-none drop-shadow-[0_2px_4px_rgba(0,0,0,0.9)] ${
                  isSelectedPiece ? "text-amber-300" : isClassic ? "text-amber-100" : "text-white"
                }`}
              >
                {piece.label}
              </span>
            </div>
          );
        })}
      </div>
      {/* Center Piece #5 — 100% Opaque 45%x45% */}
      {!vcnv.piecesRevealed?.[4] && (
        <div
          className={`absolute left-[27.5%] top-[27.5%] w-[45%] h-[45%] z-20 border-2 opacity-100 flex items-center justify-center font-black shadow-lg ${
            isZoomed ? "text-2xl sm:text-3xl" : compact ? "text-[11px]" : "text-sm sm:text-base"
          } ${
            vcnv.currentRow === 4
              ? "bg-gradient-to-br from-[#0c2866] to-[#04153a] border-amber-400 text-amber-300"
              : isClassic
              ? "bg-[#15181f] border-amber-400 text-amber-200"
              : "bg-[#071739] border-cyan-400 text-white"
          }`}
        >
          5
        </div>
      )}
    </>
  );
}

function QuestionBoxContent({
  state,
  seatId,
  emit,
  serverNow,
  isClassic,
  isSandbox,
  isTinyHeight = false,
  isCompactWidth = false,
  onZoomMedia,
}: {
  state: OlympiaState;
  seatId: number;
  emit: Emit;
  serverNow: () => number;
  isClassic?: boolean;
  isSandbox?: boolean;
  isTinyHeight?: boolean;
  isCompactWidth?: boolean;
  onZoomMedia?: (media: ZoomedMediaState) => void;
}) {
  const mediaFrameClass = `${
    isSandbox ? "max-h-[clamp(170px,36vh,250px)]" : "max-h-[clamp(220px,44vh,360px)]"
  } w-auto max-w-full object-contain rounded-xl mx-auto shadow-lg`;
  if (state.stage === "lobby") {
    return (
      <div className={`w-full text-center ${isClassic ? "text-amber-200/90 text-lg sm:text-xl font-bold" : "text-slate-300 text-lg sm:text-xl font-bold"}`}>
        Đã kết nối máy thí sinh. Chờ MC bắt đầu trận đấu…
      </div>
    );
  }
  if (state.stage === "finished") {
    const myScore = state.seats[seatId]?.score ?? 0;
    return (
      <div className="w-full text-center space-y-2">
        <div className={`text-2xl sm:text-3xl font-black ${isClassic ? "text-[#fbbf24] drop-shadow-[0_2px_8px_rgba(251,191,36,0.6)]" : "text-amber-300"}`}>
          TRẬN ĐẤU KẾT THÚC
        </div>
        <div className="text-lg text-white">
          Điểm chung cuộc của bạn: <b className={`text-2xl ${isClassic ? "text-[#fef08a]" : "text-amber-300"}`}>{myScore}</b>
        </div>
      </div>
    );
  }
  if (state.introTimer || state.introStandby || state.entranceState?.active) {
    return (
      <div className="w-full text-center space-y-1 max-w-full">
        <div className={`text-base sm:text-xl md:text-2xl font-black tracking-wider uppercase animate-pulse ${
          isClassic ? "text-amber-300 drop-shadow-[0_0_10px_rgba(251,191,36,0.6)]" : "text-cyan-300"
        }`}>
          {state.entranceState?.active ? "CHÀO SÂN THÍ SINH" : "SẴN SÀNG THI ĐẤU"}
        </div>
        <div className={isClassic ? "text-amber-200/70 text-xs sm:text-sm" : "text-slate-400 text-xs sm:text-sm"}>
          {state.entranceState?.active
            ? "Đang giới thiệu từng thí sinh bước vào vị trí thi đấu…"
            : "Đang ở phần giới thiệu trận đấu — Chờ MC mở màn…"}
        </div>
      </div>
    );
  }
  if (state.banner) {
    return (
      <div className={`w-full text-center text-xl sm:text-3xl font-black uppercase tracking-wider ${
        isClassic ? "text-[#fbbf24] drop-shadow-[0_2px_8px_rgba(251,191,36,0.6)]" : "text-amber-300"
      }`}>
        {state.banner}
      </div>
    );
  }

  switch (state.currentRound) {
    case "khoiDong": {
      const kd = state.khoiDong;
      if (!kd || !kd.started || kd.phase === "segmentDone") {
        return (
          <div className={`w-full text-center ${isClassic ? "text-amber-200/70 text-sm sm:text-base font-semibold" : "text-slate-400 text-sm sm:text-base font-semibold"}`}>
            Đang đợi bắt đầu lượt Khởi động…
          </div>
        );
      }
      if (!kd.questionRevealed || !kd.current) {
        return (
          <div className={`w-full text-center ${isClassic ? "text-amber-300 text-base sm:text-lg font-black uppercase animate-pulse drop-shadow" : "text-sky-300 text-base sm:text-lg font-black uppercase animate-pulse"}`}>
            Sẵn sàng thi đấu…
          </div>
        );
      }
      return (
        <div className="space-y-1.5 w-full max-w-3xl text-left">
          <div className={`select-text text-left py-1 ${
            isSandbox
              ? "text-xs sm:text-sm font-black leading-normal text-white"
              : isClassic
              ? "text-base sm:text-lg md:text-xl xl:text-2xl font-black text-white drop-shadow-[0_2px_6px_rgba(0,0,0,0.95)] leading-normal sm:leading-relaxed"
              : "text-white text-sm sm:text-base md:text-lg font-bold leading-normal sm:leading-relaxed"
          }`}>
            {kd.current.q}
          </div>
          {kd.current.media && (
            <MediaView
              url={kd.current.media}
              type={kd.current.mediaType}
              className={mediaFrameClass}
              onZoom={
                onZoomMedia
                  ? ({ url, isVideo }) => onZoomMedia({ kind: isVideo ? "video" : "image", url })
                  : undefined
              }
            />
          )}
          {kd.phase === "result" && kd.current.a && (
            <div className={`mt-1 inline-block px-3 py-1 rounded-xl font-black text-xs sm:text-sm ${
              isClassic
                ? "bg-gradient-to-r from-[#064e3b] to-[#042f2e] border-2 border-emerald-400/80 text-emerald-200 shadow-md"
                : "bg-emerald-950/80 border border-emerald-400 text-emerald-300"
            }`}>
              ✔ Đáp án: <span className="text-white">{kd.current.a}</span>
            </div>
          )}
        </div>
      );
    }

    case "vcnv": {
      const v = state.vcnv;
      if (!v) return null;
      const kwLen = v.keywordLength ?? (v.keyword ? v.keyword.replace(/\s+/g, "").length : "?");
      const kwUnit = getVcnvUnit(v.keyword || "");
      const hasActiveRowQ = v.currentRow >= 0 && v.phase !== "selecting" && v.phase !== "grid";
      const activeRowObj = v.currentRow >= 0 && v.currentRow < 4 ? v.rows[v.currentRow] : null;
      const activeRowLc = activeRowObj ? activeRowObj.letterCount || activeRowObj.answer?.length || "?" : "";

      const renderPuzzleVisual = (compact: boolean, tallMode = false) => {
        const canZoomPuzzle = Boolean(v.mysteryImage && onZoomMedia);
        return (
          <div className="w-full space-y-0.5 flex flex-col items-center">
            <div className="w-full flex items-center justify-between gap-1">
              <span className={`${compact ? "text-[9px]" : "text-[11px]"} font-black uppercase tracking-wider truncate ${isClassic ? "text-[#fbbf24]" : "text-amber-300"}`}>
                🧩 Ảnh CNV ({kwLen} {kwUnit})
              </span>
              <span className={`${compact ? "text-[9px]" : "text-[10px]"} font-bold shrink-0 ${isClassic ? "text-amber-200/70" : "text-slate-400"}`}>
                Mở {(v.piecesRevealed || []).filter(Boolean).length}/5 ô
              </span>
            </div>
            <div
              role={canZoomPuzzle ? "button" : undefined}
              tabIndex={canZoomPuzzle ? 0 : undefined}
              onClick={canZoomPuzzle ? () => onZoomMedia?.({ kind: "vcnvPuzzle" }) : undefined}
              onKeyDown={
                canZoomPuzzle
                  ? (e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        onZoomMedia?.({ kind: "vcnvPuzzle" });
                      }
                    }
                  : undefined
              }
              title={canZoomPuzzle ? "Bấm để phóng to ảnh CNV" : undefined}
              className={`relative aspect-video rounded-lg overflow-hidden border mx-auto group ${
                canZoomPuzzle ? "cursor-zoom-in focus:outline-none focus:ring-2 focus:ring-cyan-400/60" : ""
              } ${
                isClassic ? "border-amber-400/70 bg-[#0d131f]" : "border-cyan-400/60 bg-[#071739]"
              } ${
                compact
                  ? tallMode
                    ? "w-[188px] sm:w-[224px] max-w-full"
                    : "w-[176px] sm:w-[212px] max-w-full"
                  : "w-[240px] sm:w-[340px] md:w-[400px] max-w-full"
              }`}
            >
              <VcnvMaskedPuzzleSurface vcnv={v} isClassic={isClassic} compact={compact} />
              {canZoomPuzzle && (
                <span className="absolute bottom-1 right-1 z-30 px-1.5 py-0.5 rounded bg-black/75 border border-white/25 text-[9px] font-bold text-white/90 opacity-85 group-hover:opacity-100 pointer-events-none">
                  🔍
                </span>
              )}
            </div>
          </div>
        );
      };

      const renderRowsList = (compact: boolean) => (
        <div className={`w-full grid ${compact ? "grid-cols-2 gap-1" : "grid-cols-2 gap-1.5"} text-left`}>
          {[0, 1, 2, 3].map((rIdx) => {
            const row = v.rows[rIdx];
            const lc = row?.letterCount || row?.answer?.length || "?";
            const isSolved = Boolean(row?.opened && !row?.wrong);
            const isCurrent = v.currentRow === rIdx;
            const statusText = isSolved ? row?.answer || "Đã mở" : row?.opened ? "Đã mở (Sai)" : "🔒 Chưa mở";
            return (
              <div
                key={rIdx}
                className={`rounded-lg border transition-all min-w-0 ${
                  compact ? "px-1.5 py-0.5 flex items-center justify-between gap-1" : "p-1.5 sm:p-2"
                } ${
                  isCurrent
                    ? "ring-1 ring-amber-300 border-amber-300 bg-amber-950/40"
                    : isSolved
                    ? "bg-emerald-950/60 border-emerald-400/60 text-white"
                    : row?.opened
                    ? "bg-rose-950/40 border-rose-500/40 text-slate-300"
                    : isClassic
                    ? "bg-[#202226] border-[#d4af37]/40 text-amber-100"
                    : "bg-slate-900/80 border-white/10 text-slate-300"
                }`}
                title={`HN ${rIdx + 1} (${lc}): ${statusText}`}
              >
                <div className={`${compact ? "text-[9px] shrink-0" : "text-[10px]"} font-black uppercase ${isClassic ? "text-[#fbbf24]" : "text-amber-300"}`}>
                  HN {rIdx + 1} ({lc})
                </div>
                <div className={`${compact ? "text-[10px] min-w-0" : "text-xs sm:text-sm"} font-bold truncate`}>
                  {statusText}
                </div>
              </div>
            );
          })}
        </div>
      );

      return (
        <div
          className={`w-full grid ${
            isCompactWidth ? "grid-cols-1 gap-1.5" : "grid-cols-[auto_1fr] gap-2 sm:gap-2.5"
          } items-start text-left`}
        >
          <div className="w-full space-y-1">
            {renderPuzzleVisual(Boolean(isSandbox))}
          </div>
          <div className="w-full space-y-1 min-w-0">
            {v.currentRow < 0 ? (
              <div className={`rounded-lg ${isSandbox ? "px-2 py-1 text-[10.5px]" : "px-2.5 py-1.5 text-xs sm:text-sm"} border border-white/10 bg-slate-900/50 ${isClassic ? "text-amber-200/80" : "text-slate-300"} font-semibold`}>
                Đang đợi MC chọn hàng ngang…
              </div>
            ) : v.phase === "selecting" ? (
              <div className="rounded-lg px-2 py-1 border border-amber-400/40 bg-amber-950/30 space-y-0.5">
                <div className={`${isSandbox ? "text-[10.5px]" : "text-sm sm:text-base"} font-black uppercase ${isClassic ? "text-[#fbbf24]" : "text-amber-300"}`}>
                  {v.currentRow < 4 ? `HÀNG NGANG SỐ ${v.currentRow + 1} (${activeRowLc} ${getVcnvUnit(activeRowObj?.answer || "").toUpperCase()})` : "⭐ Ô TRUNG TÂM"}
                </div>
                <div className={`${isSandbox ? "text-[9.5px]" : "text-xs"} text-amber-200/75`}>
                  Đã chọn hàng ngang. Đang đợi mở câu hỏi…
                </div>
              </div>
            ) : hasActiveRowQ ? (
              <div className="rounded-lg px-2 py-1 border border-sky-400/35 bg-slate-900/70 space-y-0.5">
                <div className={`${isSandbox ? "text-[9.5px]" : "text-xs"} font-black uppercase tracking-wider ${isClassic ? "text-[#fbbf24]" : "text-sky-300"}`}>
                  {v.currentRow < 4
                    ? `Hàng ngang số ${v.currentRow + 1} (${activeRowLc} ${getVcnvUnit(activeRowObj?.answer || "")})`
                    : "⭐ CÂU HỎI Ô TRUNG TÂM"}
                </div>
                <div
                  className={`select-text text-left ${
                    isSandbox
                      ? "text-[11px] font-bold leading-snug text-white"
                      : isClassic
                      ? "text-sm sm:text-base md:text-lg font-black text-white leading-snug"
                      : "text-white text-sm sm:text-base font-bold leading-snug"
                  }`}
                >
                  {v.currentRow < 4
                    ? activeRowObj?.hint || "Đang tải câu hỏi…"
                    : v.centerQuestion?.q || "Đang tải câu hỏi trung tâm…"}
                </div>
              </div>
            ) : null}
            {renderRowsList(Boolean(isSandbox || !isCompactWidth))}
          </div>
        </div>
      );
    }

    case "tangToc": {
      const tt = state.tangToc;
      if (!tt || tt.qIdx < 0 || tt.phase === "idle") {
        return (
          <div className={`w-full text-center ${isClassic ? "text-amber-200/70 text-sm sm:text-base font-semibold" : "text-slate-400 text-sm sm:text-base font-semibold"}`}>
            Chuẩn bị mở câu hỏi Tăng Tốc…
          </div>
        );
      }
      const q = tt.questions[tt.qIdx];
      return (
        <div className="space-y-1.5 w-full max-w-3xl text-left">
          <div className={`select-text text-left py-1 ${
            isSandbox
              ? "text-xs sm:text-sm font-black leading-normal text-white"
              : isClassic
              ? "text-base sm:text-lg md:text-xl xl:text-2xl font-black text-white drop-shadow-[0_2px_6px_rgba(0,0,0,0.95)] leading-normal"
              : "text-white text-sm sm:text-base md:text-lg font-bold leading-normal"
          }`}>
            {q?.q || "Quan sát dữ kiện trên màn hình chính"}
          </div>
          {q?.media && (
            (q.type === "video" || /\.(mp4|webm|mov|m4v)(\?|$)/i.test(q.media)) ? (
              state.tangTocVideoOnPlayer ? (
                <SyncedTangTocVideo
                  url={resolveMediaUrl(q.media) ?? q.media}
                  timer={tt.timer}
                  serverNow={serverNow}
                  clueLimitSec={q.videoClueEndSec ?? Math.round((tt.timer?.totalMs ?? 30000) / 1000)}
                  className={mediaFrameClass}
                  onZoom={
                    onZoomMedia
                      ? () =>
                          onZoomMedia({
                            kind: "tangTocVideo",
                            url: resolveMediaUrl(q.media) ?? q.media!,
                            clueLimitSec: q.videoClueEndSec ?? Math.round((tt.timer?.totalMs ?? 30000) / 1000),
                          })
                      : undefined
                  }
                />
              ) : (
                <div className={`px-3 py-1.5 rounded-lg border text-center font-semibold ${
                  isSandbox ? "text-[10px]" : "text-xs sm:text-sm"
                } ${
                  isClassic
                    ? "bg-[#1a1c22]/80 border-[#d4af37]/40 text-amber-200/80"
                    : "bg-slate-900/70 border-cyan-500/30 text-cyan-200/80"
                }`}>
                  🎬 Theo dõi video câu hỏi trực tiếp trên màn hình Display
                </div>
              )
            ) : (
              <MediaView
                url={q.media}
                className={mediaFrameClass}
                onZoom={
                  onZoomMedia
                    ? ({ url, isVideo }) => onZoomMedia({ kind: isVideo ? "video" : "image", url })
                    : undefined
                }
              />
            )
          )}
        </div>
      );
    }

    case "veDich": {
      const vd = state.veDich;
      if (!vd) return null;
      const owner = vd.order[vd.turnIdx];
      const rs = resolveEffectiveVeDichRules(state.rulesetId, state.o22Quarter);
      const allowedPointOptions = rs.pointOptions;
      const questionCount = rs.questionsPerSeat;

      if (vd.phase === "choosing" || (vd.phase === "idle" && vd.onStage)) {
        if (owner === seatId) {
          return (
            <div
              className={`w-full max-w-md mx-auto p-4 rounded-2xl text-center space-y-2 select-none shadow-xl border-2 ${
                isClassic
                  ? "bg-gradient-to-b from-[#24272c] to-[#181a1d] border-[#d4af37]/70 text-amber-200"
                  : "bg-slate-900/90 border-cyan-500/40 text-cyan-200"
              }`}
            >
              <div className="text-2xl animate-bounce">🎙️</div>
              <div className="text-base sm:text-lg font-black tracking-wide text-white uppercase drop-shadow">
                Bạn đang trên bục Về Đích
              </div>
              <div className="text-xs sm:text-sm font-semibold opacity-90 leading-relaxed text-amber-300">
                Vui lòng báo gói câu hỏi đã chọn cho MC.
                <br />
                Quản trò / MC sẽ xác nhận gói câu hỏi trên bàn điều khiển.
              </div>
            </div>
          );
        }
        return (
          <div className={`w-full text-center ${isClassic ? "text-[#fbbf24] text-base sm:text-lg font-bold drop-shadow" : "text-amber-300 text-base sm:text-lg font-bold"}`}>
            {seatName(state, owner)} đang lựa chọn gói câu hỏi Về Đích…
          </div>
        );
      }

      if (!vd.current) {
        const pkg = vd.packages[owner];
        return (
          <div className="w-full text-center space-y-1.5">
            <div className={`text-xs sm:text-sm font-bold uppercase ${isClassic ? "text-[#fbbf24]" : "text-amber-300"}`}>
              Gói câu hỏi của {seatName(state, owner)}
            </div>
            {pkg && (
              <div className="flex items-center justify-center gap-2">
                {pkg.map((p, i) => (
                  <div
                    key={i}
                    className={`px-3.5 py-1.5 rounded-xl font-black text-lg transition-all ${
                      isClassic
                        ? "bg-gradient-to-b from-[#854d0e] via-[#78350f] to-[#451a03] border-2 border-[#fef08a] text-amber-100 shadow-[0_0_10px_rgba(212,175,55,0.4)]"
                        : "bg-red-600/80 border border-amber-300 text-white"
                    }`}
                  >
                    {p.points}đ
                  </div>
                ))}
              </div>
            )}
          </div>
        );
      }

      return (
        <div className="space-y-1.5 w-full max-w-3xl text-left">
          <div className={`flex items-center justify-start gap-2 text-xs sm:text-sm font-black uppercase ${
            isClassic ? "text-[#fbbf24]" : "text-amber-300"
          }`}>
            <span>Câu {vd.qIdx + 1} · {vd.current.points} điểm</span>
            {vd.hopeStarActive && (
              <span className={isClassic ? "text-[#fde047] drop-shadow-[0_0_8px_rgba(250,204,21,0.8)] font-black" : "text-yellow-300"}>
                ⭐ NGÔI SAO HY VỌNG
              </span>
            )}
          </div>
          <div className={`select-text text-left py-1 ${
            isSandbox
              ? "text-xs sm:text-sm font-black leading-normal text-white"
              : isClassic
              ? "text-base sm:text-lg md:text-xl xl:text-2xl font-black text-white drop-shadow-[0_2px_6px_rgba(0,0,0,0.95)] leading-normal sm:leading-relaxed"
              : "text-white text-sm sm:text-base md:text-lg font-bold leading-normal sm:leading-relaxed"
          }`}>
            {vd.current.q.q}
          </div>
          {vd.current.q.media && vd.current.q.mediaType === "video" ? (
            <VeDichSyncedVideoPanel
              url={vd.current.q.media}
              videoModal={vd.videoModal}
              videoDurationSec={vd.current.q.videoDurationSec}
              serverNow={serverNow}
              mediaFrameClass={mediaFrameClass}
              isSandbox={isSandbox}
              onZoom={
                onZoomMedia
                  ? () =>
                      onZoomMedia({
                        kind: "video",
                        url: resolveMediaUrl(vd.current!.q.media) || vd.current!.q.media!,
                      })
                  : undefined
              }
            />
          ) : (
            vd.current.q.media && (
              <MediaView
                url={vd.current.q.media}
                type={vd.current.q.mediaType}
                className={mediaFrameClass}
                onZoom={
                  onZoomMedia
                    ? ({ url, isVideo }) => onZoomMedia({ kind: isVideo ? "video" : "image", url })
                    : undefined
                }
              />
            )
          )}
          {vd.phase === "result" && vd.lastVerdict !== "wrong" && vd.current.q.a && (
            <div className={`mt-1 inline-block px-3 py-1 rounded-xl font-black text-xs sm:text-sm text-left ${
              isClassic
                ? "bg-gradient-to-r from-[#064e3b] to-[#042f2e] border-2 border-emerald-400/80 text-emerald-200 shadow-md"
                : "bg-emerald-950/80 border border-emerald-400 text-emerald-300"
            }`}>
              ✔ Đáp án: <span className="text-white">{vd.current.q.a}</span>
            </div>
          )}
        </div>
      );
    }

    case "cauHoiPhu": {
      const cp = state.cauHoiPhu;
      if (!cp) return null;
      if ((cp.phase === "drawLots" || cp.phase === "result") && cp.drawLots) {
        return (
          <div className="w-full max-w-3xl mx-auto">
            <ChpDrawLotsBoard
              state={state}
              viewerRole="player"
              viewerSeatId={seatId}
              compact={isSandbox}
              onPickCard={(cardId) =>
                emit?.("drawPick", isSandbox ? { cardId, seatId } : { cardId })
              }
            />
          </div>
        );
      }
      const q = cp.questions[cp.qIdx];
      if (!q || cp.phase === "idle") {
        return (
          <div className={`w-full text-center ${isClassic ? "text-amber-200/70 text-sm sm:text-base font-semibold" : "text-slate-400 text-sm sm:text-base font-semibold"}`}>
            Chuẩn bị Câu hỏi phụ…
          </div>
        );
      }
      return (
        <div className="space-y-1.5 max-w-3xl text-left w-full">
          <div className={`text-xs sm:text-sm font-black uppercase tracking-wider text-left ${
            isClassic ? "text-[#fbbf24]" : "text-amber-300"
          }`}>
            CÂU HỎI PHỤ{" "}
            {cp.qIdx >= 0
              ? state.chpQuestionLimit === "unlimited"
                ? `${cp.qIdx + 1}`
                : `${Math.min(3, cp.qIdx + 1)}/3`
              : ""}
          </div>
          <div className={`select-text text-left py-1 ${
            isSandbox
              ? "text-xs sm:text-sm font-black leading-normal text-white"
              : isClassic
              ? "text-base sm:text-lg md:text-xl xl:text-2xl font-black text-white drop-shadow-[0_2px_6px_rgba(0,0,0,0.95)] leading-normal sm:leading-relaxed"
              : "text-white text-sm sm:text-base md:text-lg font-bold leading-normal sm:leading-relaxed"
          }`}>
            {q.q}
          </div>
          {q.media && (
            <MediaView
              url={q.media}
              type={q.mediaType}
              className={mediaFrameClass}
              onZoom={
                onZoomMedia
                  ? ({ url, isVideo }) => onZoomMedia({ kind: isVideo ? "video" : "image", url })
                  : undefined
              }
            />
          )}
          {cp.phase === "result" && q.a && (
            <div className={`font-black text-sm sm:text-base text-left ${isClassic ? "text-emerald-300 drop-shadow" : "text-emerald-300"}`}>
              ✔ Đáp án: {q.a}
            </div>
          )}
        </div>
      );
    }

    default:
      return null;
  }
}

function InteractionZone({
  state,
  seatId,
  emit,
  triggerBuzz,
  serverNow,
  optimisticBuzzPending = false,
  isClassic,
  isSandbox = false,
}: {
  state: OlympiaState;
  seatId: number;
  emit: Emit;
  triggerBuzz: () => void;
  serverNow: () => number;
  optimisticBuzzPending?: boolean;
  isClassic?: boolean;
  isSandbox?: boolean;
}) {
  // 1. Bell Test Mode overrides the bottom 30% zone so contestants can test their buzzer anytime
  if (state.bellTestMode) {
    const myLog = state.bellTestLogs?.find((b) => b.seat === seatId);
    return (
      <div className={`w-full h-full flex items-center justify-center ${isSandbox ? "gap-2" : "gap-6"}`}>
        <CircularBuzzer3D
          enabled={!myLog}
          onPress={triggerBuzz}
          label={myLog ? `ĐÃ THỬ (${myLog.order})` : "THỬ CHUÔNG"}
          subLabel={myLog ? "Tín hiệu chuông tốt" : "Nhấn Space hoặc chạm nút để bấm chuông"}
          isClassic={isClassic}
          isSandbox={isSandbox}
        />
        {!isSandbox && (
          <div className="hidden sm:flex flex-col gap-1 text-left max-w-xs">
            <div className={`font-black text-sm uppercase ${isClassic ? "text-[#fbbf24]" : "text-amber-300"}`}>
              🔔 Chế độ kiểm tra chuông
            </div>
            <div className={`text-xs ${isClassic ? "text-amber-200/80" : "text-slate-300"}`}>
              Bấm thử chuông để kiểm tra độ nhạy bàn phím (Space) hoặc chuột trước khi vào phần thi chính thức.
            </div>
            {myLog && (
              <div className="text-emerald-400 text-xs font-bold mt-1">
                ✔ Máy chủ đã ghi nhận tín hiệu chuông của bạn (Lượt {myLog.order}).
              </div>
            )}
          </div>
        )}
      </div>
    );
  }

  if (
    state.stage !== "playing" ||
    state.introTimer ||
    state.introStandby ||
    state.entranceState?.active ||
    !state.currentRound ||
    (state.currentRound === "khoiDong" && !state.khoiDong?.started)
  ) {
    return (
      <div className={`${isSandbox ? "text-xs" : "text-sm"} font-bold uppercase tracking-wider ${isClassic ? "text-amber-200/50" : "text-slate-500"}`}>
        Khu vực tương tác sẽ mở khi phần thi bắt đầu
      </div>
    );
  }

  const now = serverNow();

  switch (state.currentRound) {
    case "khoiDong": {
      const kd = state.khoiDong;
      if (!kd) return null;
      const seg = kd.segments[kd.segIdx];
      if (seg?.kind === "solo") {
        const isMyTurn = seg.seat === seatId;
        return (
          <div
            className={`${isSandbox ? "p-1.5" : "p-2.5 sm:p-3"} rounded-xl w-full text-center transition-all ${
              isClassic
                ? "bg-gradient-to-r from-[#24272c] via-[#2c3037] to-[#24272c] border border-[#d4af37]/50 shadow-[0_2px_8px_rgba(0,0,0,0.6)]"
                : ""
            }`}
          >
            <div
              className={`${isSandbox ? "text-xs sm:text-sm font-black" : "text-base sm:text-lg font-black"} uppercase ${
                isMyTurn
                  ? isClassic
                    ? "text-[#fbbf24]"
                    : "text-amber-300"
                  : isClassic
                  ? "text-amber-200/60"
                  : "text-slate-400"
              }`}
            >
              {isMyTurn ? "🎙️ Khởi động riêng — Trả lời trực tiếp MC" : `Đang là lượt Khởi động riêng của ${seatName(state, seg.seat)}`}
            </div>
          </div>
        );
      }

      return (
        <KhoiDongBuzzControl
          state={state}
          seatId={seatId}
          serverNow={serverNow}
          optimisticBuzzPending={optimisticBuzzPending}
          triggerBuzz={triggerBuzz}
          isClassic={isClassic}
          isSandbox={isSandbox}
        />
      );
    }

    case "vcnv": {
      const v = state.vcnv;
      if (!v) return null;
      const running = v.timer.startedAt != null;
      const out = v.eliminatedSeats.includes(seatId);
      const hasBuzzed = v.bells.some((b) => b.seat === seatId);
      const canAnswerRow =
        running &&
        !out &&
        !hasBuzzed &&
        (v.phase === "question" || v.phase === "waitingAnswer") &&
        v.currentRow >= 0 &&
        v.currentRow <= 4;
      const canBuzzCnv =
        !out &&
        !hasBuzzed &&
        v.phase !== "done" &&
        v.solvedBy == null &&
        Boolean(v.gridRevealed) &&
        state.graphicsOnAir !== false &&
        !state.summaryState?.active;
      const submittedText = v.answers[seatId]?.text;

      return (
        <div className={`w-full h-full flex items-center justify-between ${isSandbox ? "gap-2" : "gap-3 sm:gap-5"}`}>
          {/* Left / Center: Fixed Horizontal Answer Input Bar */}
          <div className={`flex-1 min-w-0 flex flex-col justify-center ${isSandbox ? "gap-0.5" : "gap-1.5"}`}>
            <HorizontalAnswerBar
              enabled={canAnswerRow}
              emit={emit}
              placeholder={
                hasBuzzed
                  ? "🔔 Bạn đã bấm chuông CNV — Chờ MC chấm"
                  : out
                  ? "🔒 Quyền chơi VCNV đang khóa"
                  : isSandbox
                  ? "Nhập đáp án hàng ngang…"
                  : "Nhập đáp án hàng ngang rồi nhấn Enter hoặc GỬI…"
              }
              resetKey={`vcnv_${seatId}_${v.currentRow}`}
              serverSubmittedText={submittedText}
              isClassic={isClassic}
              isSandbox={isSandbox}
            />
            {!isSandbox && (hasBuzzed || out) && (
              <div className={`text-xs sm:text-sm font-extrabold flex items-center gap-1.5 truncate ${isClassic ? "text-[#fbbf24]" : "text-amber-300"}`}>
                <span className="shrink-0">🔔</span>
                <span className="truncate">
                  {hasBuzzed
                    ? "Bạn đã bấm chuông CNV — Chờ MC chấm."
                    : "Quyền chơi VCNV đang khóa."}
                </span>
              </div>
            )}
          </div>

          {/* Fixed Right: Compact CNV Buzzer Pill Button */}
          <div className="shrink-0 flex items-center justify-center">
            <button
              type="button"
              disabled={!canBuzzCnv}
              onPointerDown={(e) => {
                if (!canBuzzCnv) return;
                e.preventDefault();
                triggerBuzz();
              }}
              onClick={() => {
                if (!canBuzzCnv) return;
                triggerBuzz();
              }}
              className={`${
                isSandbox ? "h-8 px-2.5 text-[11px]" : "h-11 sm:h-12 px-3 sm:px-4 text-xs sm:text-sm"
              } rounded-xl font-black uppercase tracking-wider border-2 flex items-center justify-center gap-1.5 transition active:scale-95 cursor-pointer shadow-lg whitespace-nowrap ${
                canBuzzCnv
                  ? isClassic
                    ? "bg-gradient-to-b from-amber-600 via-red-700 to-red-900 border-2 border-amber-300 text-white shadow-[0_0_20px_rgba(212,175,55,0.6)] animate-pulse"
                    : "bg-gradient-to-r from-amber-500 via-red-600 to-rose-700 border-amber-300 text-white shadow-[0_0_20px_rgba(239,68,68,0.55)] animate-pulse"
                  : isClassic
                  ? "bg-[#1e2025] border-2 border-[#78350f]/60 text-amber-200/40 cursor-not-allowed opacity-60"
                  : "bg-slate-800 border-slate-700 text-slate-500 cursor-not-allowed opacity-60"
              }`}
            >
              <span className={isSandbox ? "text-sm" : "text-base sm:text-lg"}>🔔</span>
              <span>
                {hasBuzzed ? "ĐÃ BẤM CNV" : out ? "ĐÃ KHÓA" : "CHUÔNG CNV"}
              </span>
            </button>
          </div>
        </div>
      );
    }

    case "tangToc": {
      const tt = state.tangToc;
      if (!tt) return null;
      const canAnswer = tt.phase === "question" && tt.timer.startedAt != null;
      const sub = tt.submissions[seatId];
      return (
        <div className="w-full max-w-3xl mx-auto flex flex-col justify-center">
          <HorizontalAnswerBar
            enabled={canAnswer}
            emit={emit}
            placeholder={isSandbox ? "Nhập đáp án Tăng Tốc…" : "Nhập đáp án Tăng Tốc rồi nhấn Enter hoặc GỬI…"}
            resetKey={`tt_${seatId}_${tt.qIdx}`}
            serverSubmittedText={sub ? `${sub.answer} (${(sub.ms / 1000).toFixed(2)}s)` : undefined}
            isClassic={isClassic}
            isSandbox={isSandbox}
          />
        </div>
      );
    }

    case "veDich": {
      const vd = state.veDich;
      if (!vd) return null;
      const owner = vd.order[vd.turnIdx];
      const isStealOpen = vd.phase === "stealing" && Boolean(vd.steal?.open) && vd.steal?.buzzedSeat == null;
      const canSteal = owner !== seatId && isStealOpen;

      const label =
        owner === seatId
          ? "ĐANG TRÊN BỤC"
          : vd.steal?.buzzedSeat === seatId
          ? "ĐÃ BẤM CƯỚP"
          : canSteal
          ? "CƯỚP ĐIỂM (5s)"
          : "CHỜ CƯỚP ĐIỂM";

      const subLabel =
        owner === seatId
          ? "Bạn là thí sinh đang thi gói Về Đích"
          : vd.steal?.buzzedSeat != null
          ? `🔔 ${seatName(state, vd.steal.buzzedSeat)} đã giành quyền trả lời`
          : canSteal
          ? "Nhấn Space hoặc bấm nút ngay!"
          : "Nhấn Space hoặc chạm nút để bấm chuông";

      return (
        <CircularBuzzer3D
          enabled={canSteal}
          onPress={triggerBuzz}
          label={label}
          subLabel={subLabel}
          isClassic={isClassic}
          isSandbox={isSandbox}
        />
      );
    }

    case "cauHoiPhu": {
      const cp = state.cauHoiPhu;
      if (!cp) return null;
      const mine = cp.tied.includes(seatId);
      if (cp.phase === "drawLots" && cp.drawLots) {
        const dl = cp.drawLots;
        const orderPos = dl.buzzOrder.indexOf(seatId);
        const alreadyBuzzedDraw = orderPos >= 0;
        const canBuzzDraw = mine && dl.phase === "waitingBell" && dl.bellOpen && !alreadyBuzzedDraw;
        if (dl.phase === "waitingBell") {
          return (
            <CircularBuzzer3D
              enabled={canBuzzDraw}
              onPress={triggerBuzz}
              label={
                !mine
                  ? "NGOÀI NHÓM BỐC THĂM"
                  : alreadyBuzzedDraw
                  ? `ĐÃ BẤM (#${orderPos + 1})`
                  : "BẤM CHUÔNG BỐC THĂM"
              }
              subLabel={
                canBuzzDraw
                  ? "Nhấn Space hoặc chạm nút ngay để giành thứ tự!"
                  : dl.bellOpen
                  ? alreadyBuzzedDraw
                    ? `Thứ tự bốc thăm của bạn: #${orderPos + 1}`
                    : "Không thuộc nhóm bốc thăm"
                  : "Chờ Host nhấn Bắt đầu bấm chuông..."
              }
              isClassic={isClassic}
              isSandbox={isSandbox}
            />
          );
        }
        const curPickerSeat = dl.buzzOrder[dl.currentPickerIdx];
        return (
          <div className={`w-full text-center font-bold px-3 py-2 rounded-xl border ${
            dl.phase === "picking" && curPickerSeat === seatId
              ? "border-amber-400/70 bg-amber-500/20 text-amber-200 text-xs sm:text-sm animate-pulse"
              : "border-white/10 bg-slate-900/60 text-slate-300 text-xs sm:text-sm"
          }`}>
            {dl.phase === "picking"
              ? curPickerSeat === seatId
                ? "👆 Chạm vào 1 lá thăm ở bảng phía trên để chọn!"
                : `⏳ Đang chờ ${curPickerSeat != null ? seatName(state, curPickerSeat) : "..."} chọn lá thăm...`
              : "🎉 Đã hoàn tất mở lá thăm!"}
          </div>
        );
      }
      const alreadyBuzzed = cp.buzzedThisQuestion.includes(seatId);
      const canBuzz = mine && cp.phase === "question" && cp.buzzOpen && !alreadyBuzzed && cp.buzzedSeat == null;

      return (
        <CircularBuzzer3D
          enabled={canBuzz}
          onPress={triggerBuzz}
          label={!mine ? "NGOÀI NHÓM CHP" : alreadyBuzzed ? "ĐÃ BẤM CÂU NÀY" : "BẤM CHUÔNG"}
          subLabel={
            cp.buzzedSeat != null
              ? `🔔 ${seatName(state, cp.buzzedSeat)} đã bấm chuông`
              : canBuzz
              ? "Nhấn Space hoặc bấm nút ngay!"
              : "Nhấn Space hoặc chạm nút để bấm chuông"
          }
          isClassic={isClassic}
          isSandbox={isSandbox}
        />
      );
    }

    default:
      return null;
  }
}


const KhoiDongBuzzControl = memo(function KhoiDongBuzzControl({
  state,
  seatId,
  serverNow,
  optimisticBuzzPending,
  triggerBuzz,
  isClassic,
  isSandbox,
}: {
  state: OlympiaState;
  seatId: number;
  serverNow: () => number;
  optimisticBuzzPending: boolean;
  triggerBuzz: () => void;
  isClassic?: boolean;
  isSandbox?: boolean;
}) {
  const kd = state.khoiDong!;
  const [, setUnlockTick] = useState(0);

  useEffect(() => {
    const unlockAt = kd.buzzUnlockAt;
    if (!unlockAt) return;
    let cancelled = false;
    let timerId: ReturnType<typeof setTimeout> | null = null;

    const scheduleNext = () => {
      if (cancelled) return;
      const remainingMs = Math.max(0, unlockAt - serverNow());
      if (remainingMs <= 0) return;
      const modMs = remainingMs % 1000;
      const waitMs = (modMs === 0 ? Math.min(1000, remainingMs) : modMs) + 15;
      timerId = setTimeout(() => {
        if (cancelled) return;
        setUnlockTick((t) => t + 1);
        scheduleNext();
      }, waitMs);
    };

    scheduleNext();
    return () => {
      cancelled = true;
      if (timerId !== null) clearTimeout(timerId);
    };
  }, [kd.buzzUnlockAt, serverNow]);

  const now = serverNow();
  const curSeg = kd.segments[kd.segIdx];
  const isGlobalTimeUp = Boolean(
    curSeg?.globalMs &&
      kd.globalTimer &&
      (kd.globalTimer.remainingMs <= 0 ||
        (kd.globalTimer.startedAt != null && now - kd.globalTimer.startedAt >= kd.globalTimer.remainingMs))
  );
  const locked = kd.lockedSeats.includes(seatId);
  const unlockRemainingMs = kd.buzzUnlockAt ? Math.max(0, kd.buzzUnlockAt - now) : 0;
  const canBuzz =
    kd.phase === "question" &&
    !isGlobalTimeUp &&
    !locked &&
    kd.buzzedSeat == null &&
    (kd.buzzOpen || Boolean(kd.buzzUnlockAt && now >= kd.buzzUnlockAt));
  const isCountingDownUnlock = kd.phase === "question" && !isGlobalTimeUp && unlockRemainingMs > 0 && !canBuzz;

  const label =
    isGlobalTimeUp
      ? "HẾT GIỜ LƯỢT THI"
      : kd.buzzedSeat === seatId || (optimisticBuzzPending && kd.buzzedSeat == null)
      ? "ĐÃ BẤM CHUÔNG"
      : locked
      ? "ĐÃ KHÓA CÂU NÀY"
      : isCountingDownUnlock
      ? formatBuzzerUnlockCountdownLabel(unlockRemainingMs)
      : "BẤM CHUÔNG";

  const subLabel =
    kd.buzzedSeat != null
      ? `🔔 ${seatName(state, kd.buzzedSeat)} giành quyền`
      : canBuzz
      ? "Nhấn Space hoặc bấm nút ngay!"
      : "Nhấn Space hoặc chạm nút để bấm chuông";

  return (
    <CircularBuzzer3D
      enabled={canBuzz}
      onPress={() => {
        if (canBuzz) {
          triggerBuzz();
        }
      }}
      label={label}
      subLabel={subLabel}
      isClassic={isClassic}
      isSandbox={isSandbox}
    />
  );
});

function CircularBuzzer3D({
  enabled,
  onPress,
  label,
  subLabel,
  isClassic,
  isSandbox,
}: {
  enabled: boolean;
  onPress: () => void;
  label: string;
  subLabel?: string;
  isClassic?: boolean;
  isSandbox?: boolean;
}) {
  const lastFiredRef = useRef<number>(0);
  const [pressedLocal, setPressedLocal] = useState(false);

  const fireOnce = () => {
    if (!enabled) return;
    const now = performance.now();
    if (now - lastFiredRef.current < 90) return;
    lastFiredRef.current = now;
    setPressedLocal(true);
    setTimeout(() => setPressedLocal(false), 300);

    // Smooth visual feedback + trigger without synthetic audio delay or audio context hitches
    onPress();
  };

  if (isSandbox) {
    return (
      <div className="relative flex items-center justify-center gap-2.5 w-full max-w-sm mx-auto select-none py-0.5">
        <div className="relative flex items-center justify-center w-12 h-12 shrink-0">
          <button
            type="button"
            disabled={!enabled}
            onPointerDown={(e) => {
              if (!enabled) return;
              e.preventDefault();
              fireOnce();
            }}
            onClick={(e) => e.preventDefault()}
            className={`w-full h-full rounded-full font-black uppercase tracking-wider flex flex-col items-center justify-center gap-0.5 transition-transform duration-75 cursor-pointer shrink-0 ${
              pressedLocal ? "scale-90 brightness-125" : "active:scale-95"
            } ${
              enabled
                ? isClassic
                  ? "border-2 border-[#d4af37] shadow-[0_0_0_1px_#78350f,0_4px_12px_rgba(0,0,0,0.9),0_0_15px_rgba(212,175,55,0.6)] bg-[radial-gradient(circle_at_35%_30%,#f87171_0%,#dc2626_50%,#7f1d1d_100%)] text-white animate-pulse"
                  : "border-2 border-amber-300 bg-gradient-to-b from-red-500 via-red-600 to-rose-800 text-white shadow-[0_0_15px_rgba(239,68,68,0.75)] animate-pulse"
                : isClassic
                ? "border-2 border-[#78350f]/60 bg-gradient-to-b from-[#2a2d33] via-[#1e2025] to-[#141518] text-amber-200/40 cursor-not-allowed opacity-75 shadow-inner"
                : "border-2 border-slate-700 bg-slate-800/90 text-slate-400 cursor-not-allowed opacity-70 shadow-inner"
            }`}
          >
            <span className="text-base drop-shadow">🔔</span>
          </button>
        </div>
        <div className="flex-1 min-w-0 flex flex-col justify-center text-left">
          <span className={`text-xs font-black uppercase truncate ${
            enabled
              ? isClassic ? "text-[#fef08a]" : "text-amber-300"
              : isClassic ? "text-amber-200/50" : "text-slate-400"
          }`}>
            {label}
          </span>
          <span className={`text-[10px] truncate ${
            enabled
              ? isClassic ? "text-amber-200/80" : "text-slate-300"
              : isClassic ? "text-amber-200/40" : "text-slate-500"
          }`}>
            {subLabel || " "}
          </span>
        </div>
      </div>
    );
  }

  return (
    <div className="relative flex flex-col items-center justify-center w-full max-w-sm mx-auto select-none py-0.5">
      {/* ── Fixed Button Container: perfectly centered at all times ── */}
      <div className="relative flex items-center justify-center w-20 h-20 sm:w-24 sm:h-24 md:w-28 md:h-28 shrink-0">
        <button
          type="button"
          disabled={!enabled}
          onPointerDown={(e) => {
            if (!enabled) return;
            e.preventDefault();
            fireOnce();
          }}
          onClick={(e) => e.preventDefault()}
          className={`w-full h-full rounded-full font-black text-[11px] sm:text-xs md:text-sm uppercase tracking-wider flex flex-col items-center justify-center gap-0.5 sm:gap-1 transition-transform duration-75 cursor-pointer shrink-0 ${
            pressedLocal ? "scale-90 brightness-125" : "active:scale-95"
          } ${
            enabled
              ? isClassic
                ? "border-4 border-[#d4af37] shadow-[0_0_0_2px_#78350f,0_8px_24px_rgba(0,0,0,0.9),0_0_25px_rgba(212,175,55,0.6),inset_0_4px_10px_rgba(255,255,255,0.4)] bg-[radial-gradient(circle_at_35%_30%,#f87171_0%,#dc2626_50%,#7f1d1d_100%)] text-white animate-pulse"
                : "border-3 sm:border-4 border-amber-300 bg-gradient-to-b from-red-500 via-red-600 to-rose-800 text-white shadow-[0_0_25px_rgba(239,68,68,0.75),inset_0_4px_10px_rgba(255,255,255,0.4)] animate-pulse"
              : isClassic
              ? "border-4 border-[#78350f]/60 bg-gradient-to-b from-[#2a2d33] via-[#1e2025] to-[#141518] text-amber-200/40 cursor-not-allowed opacity-75 shadow-inner"
              : "border-3 sm:border-4 border-slate-700 bg-slate-800/90 text-slate-400 cursor-not-allowed opacity-70 shadow-inner"
          }`}
        >
          <span className="text-lg sm:text-xl drop-shadow">🔔</span>
          <span className={`px-1 text-center leading-tight text-[10px] sm:text-xs font-black break-words max-w-[110px] ${
            isClassic ? "text-amber-100 drop-shadow-[0_1px_3px_rgba(0,0,0,0.9)]" : ""
          }`}>
            {label}
          </span>
        </button>
      </div>

      {/* ── Fixed Bottom SubLabel: constant height so button never shifts ── */}
      <div className="h-4 sm:h-5 mt-1 flex items-center justify-center text-center px-2 w-full overflow-hidden">
        <span
          className={`text-[10px] sm:text-xs font-semibold leading-tight text-center max-w-[340px] truncate ${
            enabled ? (isClassic ? "text-amber-200" : "text-amber-300") : isClassic ? "text-amber-200/50" : "text-slate-400"
          }`}
        >
          {subLabel || " "}
        </span>
      </div>
    </div>
  );
}

function VeDichSyncedVideoPanel({
  url,
  videoModal,
  videoDurationSec,
  serverNow,
  mediaFrameClass,
  isSandbox,
  onZoom,
}: {
  url: string;
  videoModal?: { open: boolean; playing: boolean; playedOnce?: boolean; startedAt?: number | null } | null;
  videoDurationSec?: number;
  serverNow: () => number;
  mediaFrameClass: string;
  isSandbox?: boolean;
  onZoom?: () => void;
}) {
  const [unmutedOnPad, setUnmutedOnPad] = useState(!isSandbox);

  if (videoModal?.open) {
    const durMs = Math.round((videoDurationSec ?? 32) * 1000);
    return (
      <div className="space-y-1.5 w-full">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-sky-500/20 border border-sky-400/50 text-sky-200 text-[11px] font-bold">
            <span>🎬 Đang phát đồng bộ với Màn hình chính (Display)</span>
          </span>
          <button
            type="button"
            onClick={() => setUnmutedOnPad((prev) => !prev)}
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-slate-800/90 hover:bg-slate-700 border border-white/20 text-[11px] font-bold text-amber-200 cursor-pointer transition"
          >
            {unmutedOnPad ? "🔊 Đang bật tiếng" : "🔇 Bật tiếng tại đây"}
          </button>
        </div>
        <SyncedQuestionVideo
          url={url}
          muted={!unmutedOnPad}
          timer={{
            totalMs: durMs,
            remainingMs: durMs,
            startedAt: videoModal.startedAt ?? null,
          }}
          clueLimitSec={videoDurationSec}
          serverNow={serverNow}
          className={mediaFrameClass}
          onZoom={onZoom}
        />
      </div>
    );
  }
  if (videoModal?.playedOnce) {
    return (
      <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-slate-900/80 border border-sky-400/35 text-sky-200 text-xs font-bold">
        <span>🎬 Đã phát xong video câu hỏi Về Đích</span>
      </div>
    );
  }
  return (
    <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-slate-900/80 border border-cyan-400/30 text-cyan-200/85 text-xs font-bold">
      <span>🎬 Video câu hỏi Về Đích sẽ tự động phát trên Màn hình chính & máy thí sinh</span>
    </div>
  );
}

function SyncedQuestionVideo({
  url,
  timer,
  serverNow,
  clueLimitSec,
  muted = true,
  className = "",
  onZoom,
}: {
  url: string;
  timer?: { startedAt: number | null; remainingMs: number; totalMs: number } | null;
  serverNow: () => number;
  clueLimitSec?: number;
  muted?: boolean;
  className?: string;
  onZoom?: () => void;
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    v.muted = Boolean(muted);
  }, [muted]);

  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    const capSec = (sec: number) =>
      clueLimitSec && clueLimitSec > 0 ? Math.min(sec, Math.max(0, clueLimitSec - 0.08)) : sec;
    if (!timer || timer.startedAt == null) {
      v.pause();
      if (timer && timer.remainingMs < timer.totalMs) {
        const pausedElapsed = capSec(Math.max(0, (timer.totalMs - timer.remainingMs) / 1000));
        if (Math.abs(v.currentTime - pausedElapsed) > 0.25) {
          v.currentTime = pausedElapsed;
        }
      } else {
        v.currentTime = 0;
      }
      return;
    }

    const syncPlayback = () => {
      const rawElapsed = Math.max(0, (timer.totalMs - timer.remainingMs + Math.max(0, serverNow() - timer.startedAt!)) / 1000);
      const elapsedSec = capSec(rawElapsed);
      if (clueLimitSec && clueLimitSec > 0 && rawElapsed >= clueLimitSec - 0.08) {
        if (Math.abs(v.currentTime - elapsedSec) > 0.2) {
          try { v.currentTime = elapsedSec; } catch {}
        }
        if (!v.paused) v.pause();
        return;
      }
      if (Math.abs(v.currentTime - elapsedSec) > 0.35) {
        try {
          v.currentTime = elapsedSec;
        } catch {
          // Ignore seek errors before metadata is loaded
        }
      }
      if (v.paused) {
        void v.play().catch(() => {
          if (!v.muted) {
            v.muted = true;
            void v.play().catch(() => {});
          }
        });
      }
    };

    syncPlayback();
    const id = setInterval(syncPlayback, 250);
    return () => clearInterval(id);
  }, [timer?.startedAt, timer?.remainingMs, timer?.totalMs, serverNow, url, clueLimitSec, muted]);

  const hasCountdownStarted = Boolean(
    timer &&
      (timer.startedAt != null ||
        (timer.totalMs > 0 && timer.remainingMs < timer.totalMs - 100))
  );
  const canZoom = Boolean(hasCountdownStarted && onZoom);

  return (
    <div
      role={canZoom ? "button" : undefined}
      tabIndex={canZoom ? 0 : undefined}
      onClick={canZoom ? onZoom : undefined}
      onKeyDown={
        canZoom
          ? (e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                onZoom?.();
              }
            }
          : undefined
      }
      title={canZoom ? "Bấm để phóng to video" : undefined}
      className={`relative w-full h-full flex items-center justify-center bg-slate-950 rounded-lg overflow-hidden group ${
        !hasCountdownStarted ? "min-h-[96px]" : ""
      } ${canZoom ? "cursor-zoom-in focus:outline-none focus:ring-2 focus:ring-cyan-400/60" : ""}`}
    >
      {!hasCountdownStarted && (
        <div className="absolute inset-0 z-10 flex flex-col items-center justify-center bg-gradient-to-br from-[#040e24] via-[#020712] to-[#01040a] text-cyan-300/80 text-[11px] font-bold tracking-wide select-none">
          <span>🎬 Video sẽ hiển thị khi bắt đầu tính giờ</span>
        </div>
      )}
      <video
        ref={videoRef}
        src={url}
        muted={muted}
        playsInline
        controls={false}
        preload="auto"
        className={`pointer-events-none select-none object-contain transition-opacity duration-200 ${
          hasCountdownStarted ? "opacity-100" : "opacity-0"
        } ${className}`}
      />
      {canZoom && (
        <span className="absolute bottom-1.5 right-1.5 z-20 px-1.5 py-0.5 rounded-md bg-black/75 border border-white/25 text-[10px] font-bold text-white/90 opacity-85 group-hover:opacity-100 pointer-events-none">
          🔍 Phóng to
        </span>
      )}
    </div>
  );
}

const SyncedTangTocVideo = SyncedQuestionVideo;

function HorizontalAnswerBar({
  enabled,
  emit,
  event = "answer",
  placeholder,
  resetKey,
  serverSubmittedText,
  isClassic,
  isSandbox,
}: {
  enabled: boolean;
  emit: Emit;
  event?: string;
  placeholder?: string;
  resetKey?: string | number;
  serverSubmittedText?: string;
  isClassic?: boolean;
  isSandbox?: boolean;
}) {
  const [text, setText] = useState("");
  const [lastSubmitted, setLastSubmitted] = useState<string | null>(null);
  const [msg, setMsg] = useState("");

  useEffect(() => {
    setText("");
    setLastSubmitted(null);
    setMsg("");
  }, [resetKey]);

  const send = async () => {
    if (!enabled || !text.trim()) return;
    const submittedText = text.trim();
    setText("");
    const r = await emit(event, { text: submittedText });
    if (r.ok) {
      setLastSubmitted(submittedText);
      setMsg("✔ Đã ghi nhận");
    } else {
      setText(submittedText);
      setMsg(r.error || "Lỗi khi gửi");
    }
  };

  const displaySubmitted = serverSubmittedText || lastSubmitted;

  return (
    <div className={`w-full ${isSandbox ? "space-y-1" : "space-y-2"} select-text`}>
      <div className={`flex items-stretch ${isSandbox ? "gap-1.5 h-8 sm:h-8.5" : "gap-2 h-12 sm:h-14"} w-full`}>
        <input
          type="text"
          value={text}
          disabled={!enabled}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.repeat && enabled) {
              e.preventDefault();
              send();
            }
          }}
          placeholder={placeholder ?? "Nhập đáp án…"}
          className={`flex-1 min-w-0 ${isSandbox ? "rounded-lg px-2.5 text-xs sm:text-sm" : "rounded-xl px-4 text-base sm:text-xl"} font-bold text-white outline-none disabled:opacity-50 select-text transition-all ${
            isClassic
              ? "bg-[#121418] border-2 border-[#d4af37]/60 placeholder:text-amber-200/40 focus:border-[#d4af37] focus:ring-2 focus:ring-[#d4af37]/40 shadow-inner"
              : "bg-slate-900 border-2 border-white/25 placeholder:text-slate-500 focus:border-cyan-400"
          }`}
          autoComplete="off"
          spellCheck="false"
        />
        <button
          type="button"
          disabled={!enabled || !text.trim()}
          onClick={send}
          className={`${
            isSandbox ? "px-3 rounded-lg text-xs" : "px-5 sm:px-7 rounded-xl text-sm sm:text-base"
          } active:scale-95 transition text-white font-black uppercase tracking-wider disabled:opacity-40 cursor-pointer shrink-0 shadow-lg ${
            isClassic
              ? "bg-gradient-to-b from-[#d97706] via-[#b45309] to-[#78350f] border border-[#fef08a] hover:brightness-110"
              : "bg-gradient-to-r from-red-600 to-amber-500 hover:from-red-500 hover:to-amber-400"
          }`}
        >
          GỬI
        </button>
      </div>

      <div className={`flex items-center justify-between gap-1.5 ${isSandbox ? "text-[10px] min-h-[14px]" : "text-xs sm:text-sm min-h-[20px]"}`}>
        {displaySubmitted ? (
          <div
            className={`font-bold rounded-lg ${isSandbox ? "py-0.2 px-1.5 text-[9.5px]" : "py-0.5 px-2.5"} truncate ${
              isClassic
                ? "text-amber-200 bg-[#1e2025] border border-[#d4af37]/60 shadow"
                : "text-emerald-300 bg-emerald-950/50 border border-emerald-500/40"
            }`}
          >
            Đáp án đã gửi: <span className="text-white font-black uppercase">{displaySubmitted}</span>
          </div>
        ) : (
          <div className={`${isSandbox ? "text-[9.5px]" : "text-xs"} ${isClassic ? "text-amber-200/40" : "text-slate-500"}`}>
            Chưa gửi đáp án ở lượt này
          </div>
        )}
        {msg && <span className={isClassic ? "text-[#fbbf24] font-bold shrink-0" : "text-amber-300 font-bold shrink-0"}>{msg}</span>}
      </div>
    </div>
  );
}

function PackagePicker({
  options,
  count,
  selectionMode,
  presetPackages,
  emit,
  isClassic,
  isSandbox,
}: {
  options: number[];
  count: number;
  selectionMode?: "presetPackages" | "customPoints";
  presetPackages?: Record<string, number[]>;
  emit: Emit;
  isClassic?: boolean;
  isSandbox?: boolean;
}) {
  const [pts, setPts] = useState<number[]>(Array(count).fill(options[0] ?? 20));
  const [msg, setMsg] = useState("");

  useEffect(() => {
    setPts(Array(count).fill(options[0] ?? 20));
  }, [count, options]);

  if (selectionMode === "presetPackages" && presetPackages) {
    return (
      <div
        className={`${isSandbox ? "space-y-1.5 p-2" : "space-y-3 p-3"} rounded-xl max-w-md w-full transition-all ${
          isClassic
            ? "bg-gradient-to-b from-[#24272c] to-[#181a1d] border-2 border-[#d4af37]/60 shadow-xl"
            : "bg-white/5"
        }`}
      >
        <div className={`text-center font-bold ${isSandbox ? "text-xs" : "text-sm"} ${isClassic ? "text-[#fbbf24]" : "text-amber-300"}`}>
          Chọn gói câu hỏi cố định ({count} câu)
        </div>
        <div className="grid grid-cols-3 gap-2">
          {Object.entries(presetPackages).map(([pkgKey, pkgPoints]) => (
            <button
              key={pkgKey}
              type="button"
              className={`rounded-xl font-black ${
                isSandbox ? "text-xs py-1 px-1" : "text-base py-2.5 px-2"
              } cursor-pointer transition active:scale-95 ${
                isClassic
                  ? "bg-gradient-to-b from-[#d97706] via-[#b45309] to-[#78350f] border border-[#fef08a] text-white hover:brightness-110 shadow"
                  : "bg-emerald-500 hover:bg-emerald-400 text-slate-950"
              }`}
              onClick={async () => {
                const r = await emit("pick", { points: pkgPoints });
                setMsg(r.ok ? `Đã chọn Gói ${pkgKey}đ` : r.error || "Lỗi");
              }}
            >
              Gói {pkgKey}đ
              <div className="text-[10px] font-semibold opacity-80">({pkgPoints.join("-")})</div>
            </button>
          ))}
        </div>
        {msg && <div className={`text-center text-xs font-bold ${isClassic ? "text-amber-200" : "text-emerald-300"}`}>{msg}</div>}
      </div>
    );
  }

  return (
    <div
      className={`${isSandbox ? "space-y-1.5 p-2" : "space-y-2.5 p-3"} rounded-xl max-w-md w-full transition-all ${
        isClassic
          ? "bg-gradient-to-b from-[#24272c] to-[#181a1d] border-2 border-[#d4af37]/60 shadow-xl"
          : "bg-white/5 border border-white/10"
      }`}
    >
      <div className={`text-center ${isSandbox ? "text-xs" : "text-sm"} font-bold ${isClassic ? "text-amber-200" : "text-amber-300"}`}>
        Chọn mức điểm cho {count} câu hỏi Về Đích ({options.map((o) => `${o}đ`).join(" / ")})
      </div>
      <div className="flex justify-center gap-2">
        {pts.map((p, i) => (
          <select
            key={i}
            value={p}
            className={`rounded-lg ${
              isSandbox ? "px-2 py-1 text-sm font-black" : "px-3 py-2 text-lg font-black"
            } ${
              isClassic
                ? "bg-[#121418] border-2 border-[#d4af37]/70 text-amber-300 focus:outline-none focus:ring-2 focus:ring-[#d4af37]/40"
                : "bg-slate-900 border border-white/25 text-amber-300"
            }`}
            onChange={(e) => setPts(pts.map((x, j) => (j === i ? Number(e.target.value) : x)))}
          >
            {options.map((o) => (
              <option key={o} value={o}>
                Câu {i + 1}: {o}đ
              </option>
            ))}
          </select>
        ))}
      </div>
      <button
        type="button"
        className={`w-full rounded-xl font-black ${
          isSandbox ? "text-xs py-1.5" : "text-base py-2.5"
        } cursor-pointer transition active:scale-95 ${
          isClassic
            ? "bg-gradient-to-b from-[#d97706] via-[#b45309] to-[#78350f] border border-[#fef08a] text-white hover:brightness-110 shadow-lg"
            : "bg-emerald-500 hover:bg-emerald-400 text-slate-950"
        }`}
        onClick={async () => {
          const r = await emit("pick", { points: pts });
          setMsg(r.ok ? "✔ Đã xác nhận gói câu hỏi" : r.error || "Lỗi");
        }}
      >
        ✔ XÁC NHẬN GÓI ({pts.reduce((a, b) => a + b, 0)}Đ)
      </button>
      {msg && <div className={`text-center text-xs font-bold ${isClassic ? "text-amber-200" : "text-emerald-300"}`}>{msg}</div>}
    </div>
  );
}
