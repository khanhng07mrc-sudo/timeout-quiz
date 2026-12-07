"use client";

import React, { useEffect, useState, useRef, useMemo, useLayoutEffect, useCallback } from "react";
import TangTocVideoPoolModal from "./TangTocVideoPoolModal";
import { TANG_TOC_VIDEO_POOL, uses40sTangTocQ4 } from "@/lib/olympia/tangtoc-video-pool";
import { RULESETS, RULESET_YEAR_BUTTONS, cnvPointsFor, resolveEffectiveVeDichRules } from "@/lib/olympia/rulesets";
import { ROUND_LABELS, ROUND_ORDER, canStartScoreSummary, seatToStudioCamera, type OlympiaState, type RoundId, type Seat, type O22Quarter, type TimerState } from "@/lib/olympia/types";
import { normalizeAnswer, cleanVcnvWord, getVcnvUnit, parseVcnvAnswer, isPostMatchSummaryContext } from "@/lib/olympia/engine";
import { useOlympiaAudio, useOlympiaSocket, useCountdown } from "./hooks";
import { BoundedText } from "./Vtv3BroadcastGraphics";
import OlympiaTranscriptModal from "./OlympiaTranscriptModal";
import OlympiaAudioManagerDrawer from "./OlympiaAudioManagerDrawer";
import OlympiaRulesWikipediaModal from "./OlympiaRulesWikipediaModal";
import OlympiaMatchReportModal from "./OlympiaMatchReportModal";
import { TtsManagerModal } from "./TtsManagerModal";
import RoomQRCodeModal from "@/components/room/RoomQRCodeModal";
import QRCode from "qrcode";
import ScaledDisplayFrame from "./ScaledDisplayFrame";
import { MediaView, SEAT_COLORS, Timer, activeSeats, seatName } from "./ui";
import {
  isTtsEnabled,
  setTtsEnabled,
  speakTTS,
  cancelTTS,
  speakHostStealCall,
  cancelDramaticStealCall,
  playTestMCVoices,
  unlockOlympiaTTS,
} from "@/lib/olympia/tts";

type Call = (type: string, extra?: Record<string, unknown>) => Promise<{ ok: boolean; error?: string }>;
type SN = () => number;


export const ActiveTimerBadge = React.memo(function ActiveTimerBadge({
  timer,
  activeTimer,
  serverNow,
  className = "",
}: {
  timer?: TimerState | null | undefined;
  activeTimer?: TimerState | null | undefined;
  serverNow: () => number;
  className?: string;
}) {
  const targetTimer = timer !== undefined ? timer : activeTimer;
  const ms = useCountdown(targetTimer, serverNow);
  const text = targetTimer
    ? (targetTimer.startedAt != null || targetTimer.remainingMs > 0
        ? `${Math.ceil(ms / 1000)}s`
        : "0s")
    : "--";
  return <span className={className}>{text}</span>;
});

function BoundedName({ name }: { name: string }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const textRef = useRef<HTMLSpanElement>(null);
  const [scaleX, setScaleX] = useState<number>(1);

  useLayoutEffect(() => {
    const el = containerRef.current;
    const txt = textRef.current;
    if (!el || !txt) return;
    const update = () => {
      const cW = Math.max(0, el.clientWidth - 2);
      const sW = txt.scrollWidth;
      if (sW > cW && cW > 0) {
        setScaleX(Math.max(0.45, cW / sW));
      } else {
        setScaleX(1);
      }
    };
    update();
    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      ro = new ResizeObserver(update);
      ro.observe(el);
    }
    window.addEventListener("resize", update);
    return () => {
      ro?.disconnect();
      window.removeEventListener("resize", update);
    };
  }, [name]);

  return (
    <div ref={containerRef} className="w-full overflow-hidden flex items-center min-w-0">
      <span
        ref={textRef}
        style={{
          display: "inline-block",
          whiteSpace: "nowrap",
          transformOrigin: "left center",
          transform: scaleX < 1 ? `scaleX(${scaleX})` : "none",
        }}
      >
        {name}
      </span>
    </div>
  );
}

export const HostConsole = React.memo(function HostConsole({
  code,
  hostKey,
  isSandbox: isSandboxProp,
}: {
  code: string;
  hostKey: string;
  isSandbox?: boolean;
}) {
  const { state, join, connected, emit, serverNow } = useOlympiaSocket({ code, role: "host", hostKey });
  const [err, setErr] = useState("");
  // Auto-enabled by default so Host Console plays all game sounds like the real desktop software
  const [audioOn, setAudioOn] = useState(true);
  const [ttsActive, setTtsActive] = useState<boolean>(() => isTtsEnabled());
  const [rightSidebarOpen, setRightSidebarOpen] = useState(false);
  const [expandedCameraMixer, setExpandedCameraMixer] = useState(false);
  const [o22Quarter, setO22Quarter] = useState<O22Quarter>(1);
  const [showRulesetConfigModal, setShowRulesetConfigModal] = useState(false);

  useEffect(() => {
    if (state?.o22Quarter && state.o22Quarter !== o22Quarter) {
      setO22Quarter(state.o22Quarter);
    }
  }, [state?.o22Quarter]);
  const [showTranscript, setShowTranscript] = useState(false);
  const [showAudioDrawer, setShowAudioDrawer] = useState(false);
  const [showRules, setShowRules] = useState(false);
  const [showReport, setShowReport] = useState(false);
  const [showTtsManager, setShowTtsManager] = useState(false);
  const [showMiniDisplay, setShowMiniDisplay] = useState(false);
  const [showScoreModal, setShowScoreModal] = useState(false);
  const [manualSeat, setManualSeat] = useState<number>(0);
  const [manualDelta, setManualDelta] = useState<number>(10);
  const [showQrModal, setShowQrModal] = useState(false);
  const [kickCandidate, setKickCandidate] = useState<Seat | null>(null);
  const [editingSeatId, setEditingSeatId] = useState<number | null>(null);
  const [copiedLink, setCopiedLink] = useState(false);
  const [copiedPin, setCopiedPin] = useState(false);
  const [deleteLoading, setDeleteLoading] = useState(false);
  const [lobbyQrDataUrl, setLobbyQrDataUrl] = useState<string>("");
  const [swapSourceSeat, setSwapSourceSeat] = useState<number | null>(null);
  const [startBlockModal, setStartBlockModal] = useState(false);
  const [startWarningStep, setStartWarningStep] = useState<0 | 1 | 2>(0);
  const [showAuxCams, setShowAuxCams] = useState(false);

  const handleStartMatch = () => {
    if (!state) return;
    const approvedCount = state.seats.filter(
      (s) => s.name && s.approved !== false && (s.playerKey || (state as any).teams)
    ).length;
    const numSeats = state.seatCount || 4;

    if (approvedCount <= 1) {
      setStartBlockModal(true);
      return;
    }

    if (approvedCount < numSeats) {
      setStartWarningStep(1);
      return;
    }

    call("game:start");
  };

  const isSandbox =
    Boolean(isSandboxProp) ||
    Boolean((state as any)?.isSandbox) ||
    code.startsWith("sb_") ||
    (typeof window !== "undefined" && window.location.pathname.includes("/sandbox"));
  const isSandboxMode = isSandbox;

  const handleDeleteRoom = async () => {
    if (
      !confirm(
        `Xác nhận gỡ bỏ hoàn toàn phòng "${code}"?\n\nTất cả dữ liệu và kết nối của phòng này sẽ bị xóa khỏi hệ thống.`
      )
    ) {
      return;
    }
    setDeleteLoading(true);
    try {
      const headers: Record<string, string> = {};
      if (hostKey) headers["x-host-key"] = hostKey;
      const adminPass = typeof window !== "undefined" ? localStorage.getItem("admin_password") || "" : "";
      if (adminPass) headers["x-admin-password"] = adminPass;

      const res = await fetch(`/api/rooms/${code}`, {
        method: "DELETE",
        headers,
      });
      if (res.ok) {
        alert(`Đã gỡ phòng ${code} thành công.`);
        window.location.href = "/admin/rooms";
      } else {
        const data = await res.json().catch(() => ({}));
        alert(`Lỗi khi gỡ phòng: ${data.error || res.statusText}`);
      }
    } catch (err: any) {
      alert(`Lỗi kết nối khi gỡ phòng: ${err.message}`);
    } finally {
      setDeleteLoading(false);
    }
  };

  const joinUrl = typeof window !== "undefined" ? `${window.location.origin}/olympia/play/${code}` : "";

  useEffect(() => {
    if (!code) return;
    const origin = typeof window !== "undefined" ? window.location.origin : "https://quizorra.app";
    QRCode.toDataURL(`${origin}/olympia/play/${code}`, {
      width: 240,
      margin: 2,
      color: { dark: "#080a16", light: "#ffffff" },
      errorCorrectionLevel: "M",
    })
      .then(setLobbyQrDataUrl)
      .catch(() => {});
  }, [code]);

  const effectiveAudioSeason =
    (state?.rulesetId && RULESETS[state.rulesetId]?.audioSeason) ||
    join?.audioSeason ||
    "O26";

  // HostConsole: Audio is strictly played by Display only
  useOlympiaAudio(state, effectiveAudioSeason, false);

  const call: Call = async (type: string, extra: Record<string, unknown> = {}) => {
    const r = await emit("action", { type, ...extra });
    setErr(r.ok ? "" : r.error || "Lỗi");
    return r;
  };

  const dispatch = async (action: { type: string; [key: string]: unknown }) => {
    const { type, ...extra } = action;
    return call(type, extra);
  };

  const [activeSpeaker, setActiveSpeaker] = useState<"khanh_vy" | "ngoc_huy" | null>(null);
  const [ttsPaused, setTtsPaused] = useState(false);
  const effectiveShowSubject = Boolean(state?.showSubject ?? state?.khoiDong?.showSubject);
  const [ttsVolume, setTtsVolume] = useState<number>(() => {
    if (typeof window !== "undefined") {
      const v = window.localStorage?.getItem("olympia_tts_volume");
      if (v != null) {
        const parsed = parseFloat(v);
        if (Number.isFinite(parsed)) return Math.max(0, Math.min(100, Math.round(parsed * 100)));
      }
    }
    return 100;
  });

  // Track live MC speaking indicator from window events and iframe messages
  useEffect(() => {
    const handleSpeakerEvent = (e: Event) => {
      const speaker = (e as CustomEvent).detail?.speaker ?? null;
      setActiveSpeaker(speaker);
    };
    const handleWindowMessage = (e: MessageEvent) => {
      if (e.data?.type === "OLYMPIA_TTS_SPEAKER") {
        setActiveSpeaker(e.data.speaker ?? null);
      }
    };
    window.addEventListener("olympia:tts-speaker", handleSpeakerEvent);
    window.addEventListener("message", handleWindowMessage);
    return () => {
      window.removeEventListener("olympia:tts-speaker", handleSpeakerEvent);
      window.removeEventListener("message", handleWindowMessage);
    };
  }, []);

  // Dual Dispatcher for TTS commands: Socket + window.postMessage
  const dispatchTtsCommand = useCallback(
    (command: "pause" | "resume" | "skip" | "advance" | "stop" | "reread_question" | "set_volume", extra: Record<string, unknown> = {}) => {
      // 1. Socket emit to remote display
      call("tts:command", { command, action: command === "skip" ? "stop" : command === "pause" || command === "resume" ? "custom" : command, ...extra });
      // 2. PostMessage to local iframe displays (PiP and Sandbox)
      if (typeof window !== "undefined") {
        try {
          const typeMap: Record<string, string> = {
            pause: "TTS_PAUSE",
            resume: "TTS_RESUME",
            skip: "TTS_SKIP",
            advance: "TTS_ADVANCE",
            stop: "TTS_STOP",
            reread_question: "TTS_REPLAY",
            set_volume: "TTS_VOLUME",
          };
          const msg = { type: typeMap[command] || "TTS_COMMAND", command, ...extra };
          window.postMessage(msg, "*");
          document.querySelectorAll("iframe").forEach((frame) => {
            frame.contentWindow?.postMessage(msg, "*");
          });
        } catch {}
      }
    },
    [call]
  );

  // Keyboard Shortcuts matching the reference application:
  // T: Play/Pause | Enter: Đúng | Bksp: Sai | W: Nền chờ | R: Lật đáp án | C: Toggle chuông | S: Ngôi sao | B: Bảng điểm | N: Câu tiếp
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName?.toLowerCase();
      if (tag === "input" || tag === "textarea" || tag === "select") return;
      if ((e.target as HTMLElement)?.isContentEditable) return;
      // Enter/Space on a focused button must only activate that button, never a host shortcut
      if ((tag === "button" || tag === "a") && (e.key === "Enter" || e.code === "Space")) return;

      const isIntro =
        state?.stage === "playing" &&
        (Boolean(state.introTimer) ||
          Boolean(state.entranceState?.active) ||
          Boolean(state.introStandby) ||
          Boolean(state.banner));
      const notInGame = state?.stage !== "playing" || isIntro;

      // When in lobby or intro stage, lock all game actions and scoring hotkeys!
      if (notInGame) {
        if ((e.key === "b" || e.key === "B") && state?.stage === "finished") {
          e.preventDefault();
          if (state.summaryState?.active) call("summary:stop");
          else if (canStartScoreSummary(state)) call("summary:start");
        } else if (e.key === "f" || e.key === "F") {
          e.preventDefault();
          if (!document.fullscreenElement) document.documentElement.requestFullscreen().catch(() => {});
          else document.exitFullscreen().catch(() => {});
        } else if (e.key === "h" || e.key === "H") {
          e.preventDefault();
          call("studio:toggle");
        }
        return; // Strictly suppress Space, Enter, Backspace, W, R, G, C, S, B, N
      }

      if (e.key === "t" || e.key === "T") {
        e.preventDefault();
        if (state?.currentRound === "khoiDong") {
          if (!state.khoiDong?.started || !state.khoiDong?.questionRevealed) return;
          call("kd:timer");
        }
        else if (state?.currentRound === "vcnv") call("vcnv:timer");
        else if (state?.currentRound === "tangToc") call("tt:timer");
        else if (state?.currentRound === "veDich") call("vd:timer");
        else if (state?.currentRound === "cauHoiPhu") call("chp:timer");
      } else if (e.key === "Enter") {
        e.preventDefault();
        if (state?.currentRound === "khoiDong") {
          if (!state.khoiDong?.started || !state.khoiDong?.questionRevealed) return;
          call("kd:correct");
        }
        else if (state?.currentRound === "vcnv") call("vcnv:correct");
        else if (state?.currentRound === "tangToc") call("tt:grade");
        else if (state?.currentRound === "veDich") {
          const vd = state.veDich;
          const timerStarted = Boolean(vd?.timer && (vd.timer.startedAt != null || vd.timer.remainingMs < vd.timer.totalMs || vd.practiceTimerActive));
          if (!timerStarted) return;
          call("vd:correct", { requireTimer: true });
        }
        else if (state?.currentRound === "cauHoiPhu") call("chp:correct");
      } else if (e.key === "Backspace") {
        e.preventDefault();
        if (state?.currentRound === "khoiDong") {
          const kd = state.khoiDong;
          if (!kd?.started || !kd?.questionRevealed) return;
          const seg = kd.segments[kd.segIdx];
          const isSolo = seg?.kind === "solo";
          const now = serverNow ? serverNow() : Date.now();
          if (!isSolo && kd.buzzedSeat == null && kd.noBuzzWrongUnlockAt && now < kd.noBuzzWrongUnlockAt) {
            return;
          }
          call("kd:wrong");
        }
        else if (state?.currentRound === "vcnv") call("vcnv:wrong");
        else if (state?.currentRound === "veDich") {
          const vd = state.veDich;
          const timerStarted = Boolean(vd?.timer && (vd.timer.startedAt != null || vd.timer.remainingMs < vd.timer.totalMs || vd.practiceTimerActive));
          if (vd?.phase === "thinking" && !timerStarted) return;
          call("vd:openSteal", { requireTimer: true });
        }
        else if (state?.currentRound === "cauHoiPhu") call("chp:wrong");
      } else if (e.key === "w" || e.key === "W") {
        e.preventDefault();
        if (state?.currentRound === "vcnv") call("vcnv:waitingAnswer");
        else if (state?.currentRound === "tangToc") call("tt:blank");
        else call("bgm:waiting");
      } else if (e.key === "r" || e.key === "R") {
        e.preventDefault();
        if (state?.currentRound === "vcnv") call("vcnv:reveal");
        else if (state?.currentRound === "tangToc") {
          const tt = state.tangToc;
          if (tt && (tt.phase === "ranking" || tt.phase === "graded")) {
            if (tt.viewMode === "question") call("tt:viewRanking");
            else call("tt:viewQuestion");
          } else {
            call("tt:reveal");
          }
        }
      } else if (e.key === "h" || e.key === "H") {
        e.preventDefault();
        call("display:toggleOverlay");
      } else if (e.key === "g" || e.key === "G") {
        e.preventDefault();
        if (state?.currentRound === "tangToc") call("tt:grade");
      } else if (e.key === "c" || e.key === "C") {
        e.preventDefault();
        if (state?.currentRound === "khoiDong") call("kd:buzzer");
        else if (state?.currentRound === "vcnv") call("vcnv:clearBells");
        else if (state?.currentRound === "veDich") call("vd:openSteal");
        else if (state?.currentRound === "cauHoiPhu") call("chp:buzzer");
      } else if (e.key === "s" || e.key === "S") {
        e.preventDefault();
        if (state?.currentRound === "veDich") call("vd:hopeStar");
      } else if (e.key === "b" || e.key === "B") {
        e.preventDefault();
        if (state?.summaryState?.active) {
          call("summary:stop");
        } else if (canStartScoreSummary(state)) {
          call("summary:start");
        }
      } else if (e.key === "n" || e.key === "N") {
        e.preventDefault();
        if (state?.currentRound === "khoiDong") {
          const kd = state.khoiDong;
          if (!kd?.started) return;
          const now = serverNow ? serverNow() : Date.now();
          if (kd.startCooldownUntil && now < kd.startCooldownUntil) return;
          call("kd:next");
        }
        else if (state?.currentRound === "tangToc") call("tt:next");
        else if (state?.currentRound === "veDich") {
          const vd = state.veDich;
          if (vd?.phase === "seatDone") call("vd:nextSeat");
          else if (vd?.phase === "packageReady" || vd?.phase === "result") call("vd:startQuestion");
        }
        else if (state?.currentRound === "cauHoiPhu") call("chp:openNext");
      } else if (e.key === "f" || e.key === "F") {
        e.preventDefault();
        if (!document.fullscreenElement) document.documentElement.requestFullscreen().catch(() => {});
        else document.exitFullscreen().catch(() => {});
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [state, serverNow]);

  // Tick every 100ms when Host "Sai" button lock countdown is active in shared Khởi Động
  const [, setWrongLockTick] = useState(0);
  useEffect(() => {
    const unlockAt = state?.khoiDong?.noBuzzWrongUnlockAt;
    if (!unlockAt) return;
    const now = serverNow ? serverNow() : Date.now();
    if (now >= unlockAt) return;
    const interval = setInterval(() => {
      setWrongLockTick((t) => t + 1);
      const cur = serverNow ? serverNow() : Date.now();
      if (cur >= unlockAt) clearInterval(interval);
    }, 100);
    return () => clearInterval(interval);
  }, [state?.khoiDong?.noBuzzWrongUnlockAt, serverNow]);

  // Calculate current timer countdown for right-hand status widget with live useCountdown
  const activeTimer = useMemo(() => {
    if (!state || state.stage !== "playing" || Boolean(state.introTimer) || Boolean(state.entranceState?.active) || Boolean(state.introStandby)) return null;
    const curRound = state.currentRound;
    if (curRound === "khoiDong") {
      if (!state.khoiDong?.started || !state.khoiDong?.questionRevealed) return null;
      return state.khoiDong?.globalTimer || state.khoiDong?.timer || null;
    } else if (curRound === "vcnv") {
      return state.vcnv?.timer || null;
    } else if (curRound === "tangToc") {
      return state.tangToc?.timer || null;
    } else if (curRound === "veDich") {
      return (state.veDich?.steal?.open ? state.veDich.steal.timer : state.veDich?.timer) || null;
    } else if (curRound === "cauHoiPhu") {
      return state.cauHoiPhu?.timer || null;
    }
    return null;
  }, [state]);

  // Timer countdown isolated to <ActiveTimerBadge /> leaf component to maintain 60fps and 0ms latency
  const activeTimerSeconds = activeTimer ? "active" : "--";

  if (join && !join.ok) {
    return (
      <div className="fixed inset-0 w-full h-full min-h-screen bg-gradient-to-b from-[#0a0c1a] via-[#101226] to-[#060712] p-8 text-rose-300 text-lg flex items-center justify-center">
        Không thể vào bàn điều khiển: {join.error}
      </div>
    );
  }
  if (!state) {
    return (
      <div className="fixed inset-0 w-full h-full min-h-screen bg-gradient-to-b from-[#0a0c1a] via-[#101226] to-[#060712] p-8 text-sky-200 flex items-center justify-center font-bold text-lg">
        Đang kết nối bàn điều khiển…
      </div>
    );
  }

  const seats = activeSeats(state);
  const curRound = state.currentRound;
  const summaryAllowed = canStartScoreSummary(state);
  const isIntroStage =
    state.stage === "playing" &&
    (Boolean(state.introTimer) || Boolean(state.entranceState?.active) || Boolean(state.introStandby));
  const curRoundName = isIntroStage
    ? "CHÀO ĐẦU & GIỚI THIỆU"
    : curRound
      ? ROUND_LABELS[curRound]
      : "CHỜ BẮT ĐẦU";



  const buzzerActive =
    curRound === "khoiDong"
      ? state.khoiDong?.buzzOpen
      : curRound === "veDich"
        ? state.veDich?.steal?.open
        : curRound === "cauHoiPhu"
          ? state.cauHoiPhu?.buzzOpen
          : false;

  const buzzedNameText =
    curRound === "khoiDong" && state.khoiDong?.buzzedSeat != null
      ? seatName(state, state.khoiDong.buzzedSeat)
      : curRound === "vcnv" && (state.vcnv?.bells?.length ?? 0) > 0
        ? seatName(state, state.vcnv!.bells[0].seat)
        : curRound === "veDich" && state.veDich?.steal?.buzzedSeat != null
          ? seatName(state, state.veDich.steal.buzzedSeat)
          : curRound === "cauHoiPhu" && state.cauHoiPhu?.buzzedSeat != null
            ? seatName(state, state.cauHoiPhu.buzzedSeat)
            : "--";

  return (
    <div className="w-full h-full min-h-full flex-1 bg-gradient-to-b from-[#0a0c1a] via-[#101226] to-[#060712] text-slate-100 flex flex-col font-sans select-none overflow-hidden">
      {/* ── TOP HEADER BAR (CLEAN, NO OVERLAPPING) ── */}
      <header className={`border-b border-violet-500/15 bg-black/30 backdrop-blur-sm px-2 sm:px-2.5 flex items-center justify-between shrink-0 gap-1.5 ${
        isSandboxMode ? "min-h-8 py-0.5 flex-wrap gap-x-1.5 gap-y-0.5" : "min-h-10 py-1 flex-wrap gap-x-2 gap-y-1"
      }`}>
        {/* Left: Branding & Current Round */}
        <div className="flex items-center gap-1.5 min-w-0 shrink-0">
          <span className="text-transparent bg-clip-text bg-gradient-to-r from-amber-400 to-red-400 text-xs sm:text-sm font-black tracking-wide flex items-center gap-1 whitespace-nowrap">
            <span>🏔️</span>
            <span className={isSandboxMode ? "hidden xl:inline" : ""}>ĐƯỜNG LÊN ĐỈNH OLYMPIA</span>
          </span>
          <span className="px-1.5 py-0.2 rounded-full bg-violet-500/20 border border-violet-400/30 text-violet-200 text-[10px] sm:text-[11px] font-bold uppercase whitespace-nowrap">
            {curRoundName}
          </span>
          <button
            type="button"
            onClick={() => setShowRulesetConfigModal(true)}
            title="Cài đặt Mùa thi & Quý O22 toàn cuộc thi"
            className="px-2 py-0.5 rounded-full bg-amber-500/20 hover:bg-amber-500/35 border border-amber-400/45 text-amber-200 text-[10px] sm:text-[11px] font-black whitespace-nowrap cursor-pointer transition flex items-center gap-1"
          >
            <span>⚖️</span>
            <span>
              {state.rulesetId === "O22"
                ? `O22 · ${(state.o22Quarter ?? o22Quarter) === 3 ? "Q3-CKN" : `Q${state.o22Quarter ?? o22Quarter}`}`
                : state.rulesetId}
            </span>
          </button>
        </div>

        {/* Right: Theme Switcher, Buzzer Test, Audio Manager, Mute, Toggle Sidebar, Connection, PIN & QR */}
        <div className="flex items-center gap-1 sm:gap-1.5 min-w-0 flex-1 flex-wrap justify-end">
          {/* Smart TTS Toggle & Test Button (Always Visible) */}
          <button
            type="button"
            onClick={() => {
              unlockOlympiaTTS();
              const next = !ttsActive;
              setTtsActive(next);
              setTtsEnabled(next);
              if (typeof window !== "undefined") {
                try {
                  window.postMessage({ type: "SET_TTS", enabled: next }, "*");
                  document.querySelectorAll("iframe").forEach((frame) => {
                    frame.contentWindow?.postMessage({ type: "SET_TTS", enabled: next }, "*");
                  });
                } catch {}
              }
              if (next) {
                speakTTS("Đã bật giọng đọc MC tự động");
              } else {
                cancelTTS();
              }
            }}
            className={`rounded font-black cursor-pointer border shrink-0 transition flex items-center gap-1 text-[10px] sm:text-xs ${
              isSandboxMode ? "px-1.5 py-0.5" : "px-2 py-1"
            } ${
              ttsActive
                ? "bg-cyan-600/30 border-cyan-400 text-cyan-200 shadow-[0_0_10px_rgba(6,182,212,0.4)]"
                : "bg-white/5 border-white/10 text-slate-400 hover:bg-white/10"
            }`}
            title="Bật/Tắt chế độ đọc câu hỏi tự động (TTS tiếng Việt)"
          >
            <span>🎙️</span>
            <span>{ttsActive ? "TTS: BẬT" : "TTS: TẮT"}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              unlockOlympiaTTS();
              playTestMCVoices();
            }}
            className={`rounded font-black cursor-pointer border border-amber-400/50 bg-amber-500/20 text-amber-200 hover:bg-amber-500/30 shrink-0 transition flex items-center gap-1 text-[10px] sm:text-xs ${
              isSandboxMode ? "px-1.5 py-0.5" : "px-2 py-1"
            }`}
            title="Nghe thử giọng đọc luân phiên 2 MC (Khánh Vy & Ngọc Huy)"
          >
            <span>📢</span>
            <span>Thử 2 MC</span>
          </button>

          {/* Dedicated Visual TTS Script Manager Modal Trigger */}
          <button
            type="button"
            onClick={() => setShowTtsManager(true)}
            className={`rounded font-black cursor-pointer border border-purple-400/50 bg-purple-600/25 text-purple-200 hover:bg-purple-600/40 shrink-0 transition flex items-center gap-1 text-[10px] sm:text-xs shadow-sm ${
              isSandboxMode ? "px-1.5 py-0.5" : "px-2 py-1"
            }`}
            title="Mở bảng Quản lý kịch bản & Mô hình giọng nói TTS (TTS Manager)"
          >
            <span>🎛️</span>
            <span>TTS MANAGER</span>
          </button>

          {/* Dual-Theme Broadcast Switcher */}
          <button
            type="button"
            onClick={() =>
              call("theme:set", {
                themeMode: state.themeMode === "o26_classic" ? "v3_arrow" : "o26_classic",
              })
            }
            className={`rounded-lg font-black text-[10px] sm:text-[11px] border shadow cursor-pointer flex items-center gap-1 shrink-0 transition ${
              isSandboxMode ? "px-1.5 py-0.5" : "px-2 py-1"
            } ${
              state.themeMode === "o26_classic"
                ? "bg-amber-500/25 border-amber-400 text-amber-200"
                : "bg-red-600/30 border-red-400 text-red-100"
            }`}
            title="Chuyển đổi giao diện đồ họa Màn chiếu (Mũi Tên V3 vs O26 Cổ Điển VTV3)"
          >
            <span>🎨</span>
            <span>{state.themeMode === "o26_classic" ? (isSandboxMode ? "O26 Cổ Điển" : "Theme: O26 Cổ Điển") : (isSandboxMode ? "Mũi Tên V3" : "Theme: Mũi Tên V3")}</span>
          </button>

          {/* Global Undo Button (works across ALL rounds: KD, VCNV, TT, VD, CHP) */}
          <button
            type="button"
            onClick={() => call("system:undo")}
            className={`rounded-lg font-black text-[10px] sm:text-[11px] border shadow cursor-pointer flex items-center gap-1 shrink-0 transition bg-sky-500/15 hover:bg-sky-500/30 border-sky-400/40 text-sky-200 ${
              isSandboxMode ? "px-1.5 py-0.5" : "px-2 py-1"
            }`}
            title="Hoàn tác thao tác gần nhất (hỗ trợ mọi vòng thi, kể cả chấm CNV)"
          >
            <span>↩️</span>
            <span>Hoàn tác</span>
          </button>

          {/* Buzzer Test Mode Toggle */}
          <button
            type="button"
            onClick={() => call("bell:toggleTest")}
            className={`rounded-lg font-black text-[10px] sm:text-[11px] border shadow cursor-pointer flex items-center gap-1 shrink-0 transition ${
              isSandboxMode ? "px-1.5 py-0.5" : "px-2 py-1"
            } ${
              state.bellTestMode
                ? "bg-amber-400 text-slate-950 border-amber-200 animate-pulse"
                : "bg-white/10 hover:bg-white/20 border-white/20 text-amber-300"
            }`}
            title="Bật/Tắt chế độ cho thí sinh bấm thử chuông mà không khóa quyền thi đấu"
          >
            <span>🔔</span>
            <span>Test Chuông</span>
          </button>

          {state.bellTestMode && (
            <button
              type="button"
              onClick={() => call("bell:clearTest")}
              className={`rounded-lg bg-rose-600/40 hover:bg-rose-600/60 border border-rose-400 text-white font-bold text-[10px] sm:text-[11px] cursor-pointer shrink-0 ${
                isSandboxMode ? "px-1.5 py-0.5" : "px-2 py-1"
              }`}
              title="Xóa danh sách test chuông để thử lại"
            >
              🧹 Reset
            </button>
          )}

          {!isSandboxMode && (
            <>
              <button
                type="button"
                onClick={() => setShowQrModal(true)}
                className="px-2 py-1 rounded-lg bg-gradient-to-r from-cyan-600 to-blue-600 hover:from-cyan-500 hover:to-blue-500 text-white font-black text-[11px] shadow cursor-pointer flex items-center gap-1 shrink-0"
                title="Mở Mã QR để thí sinh quét tham gia trận đấu"
              >
                <span>📱</span>
                <span className="hidden sm:inline">Mã QR</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  const url = typeof window !== "undefined" ? `${window.location.origin}/olympia/play/${code}` : "";
                  if (url && navigator?.clipboard?.writeText) {
                    navigator.clipboard.writeText(url);
                    setCopiedLink(true);
                    setTimeout(() => setCopiedLink(false), 2000);
                  }
                }}
                className="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/20 border border-white/20 text-white font-bold text-xs shadow cursor-pointer flex items-center gap-1 shrink-0"
                title="Sao chép link thí sinh"
              >
                <span>📋</span>
                <span>{copiedLink ? "✓ Đã chép link!" : "Copy link"}</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  if (navigator?.clipboard?.writeText) {
                    navigator.clipboard.writeText(code);
                    setCopiedPin(true);
                    setTimeout(() => setCopiedPin(false), 2000);
                  }
                }}
                className="px-2.5 py-1 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/40 text-amber-300 font-mono font-black text-xs cursor-pointer flex items-center gap-1.5 shrink-0"
                title="Nhấp để chép mã PIN phòng"
              >
                <span className={connected ? "text-emerald-400 font-bold" : "text-rose-400 font-bold"}>
                  {connected ? "🟢" : "🔴"}
                </span>
                <span>PIN: {code}</span>
                {copiedPin && <span className="text-[10px] text-emerald-400 font-sans font-bold">✓ Đã chép!</span>}
              </button>
            </>
          )}

          {/* In-Game Match Settings: CHP Question Limit Toggle (Accessible at all times during match) */}
          <div
            className="flex items-center gap-1 px-1.5 py-0.5 rounded-lg bg-amber-950/40 border border-amber-400/35 text-[10px] sm:text-xs shrink-0"
            title="Cài đặt giới hạn số câu hỏi phụ: 3 câu chuẩn VTV3 hoặc Không giới hạn (bấm để chuyển đổi)"
          >
            <span className="font-bold text-amber-300 hidden sm:inline">❓ CHP:</span>
            <button
              type="button"
              onClick={() => {
                const nextLimit = state.chpQuestionLimit === "unlimited" ? 3 : "unlimited";
                dispatch({ type: "system:setChpLimit", limit: nextLimit });
              }}
              className={`px-1.5 py-0.5 rounded font-black cursor-pointer transition ${
                state.chpQuestionLimit === "unlimited"
                  ? "bg-cyan-500/30 text-cyan-200 border border-cyan-400/50 hover:bg-cyan-500/40"
                  : "bg-amber-500/30 text-amber-200 border border-amber-400/50 hover:bg-amber-500/40"
              }`}
            >
              {state.chpQuestionLimit === "unlimited" ? "∞ Vô hạn" : "3 câu"}
            </button>
          </div>

          <button
            type="button"
            onClick={() => setShowAudioDrawer(true)}
            className={`rounded-lg bg-gradient-to-r from-red-600 via-rose-600 to-amber-600 hover:from-red-500 hover:to-amber-500 text-white font-black text-[10px] sm:text-xs shadow cursor-pointer flex items-center gap-1 shrink-0 ${
              isSandboxMode ? "px-2 py-0.5" : "px-2.5 py-1"
            }`}
            title="Mở Audio Manager quản lý và nghe thử âm thanh"
          >
            <span>🎵 AUDIO</span>
            <span className="px-1 py-0.1 rounded-full bg-black/40 text-[9px] sm:text-[10px] text-yellow-300">22</span>
          </button>

          <button
            type="button"
            onClick={() => setAudioOn((v) => !v)}
            className={`rounded text-[10px] sm:text-xs font-bold cursor-pointer border shrink-0 ${
              isSandboxMode ? "px-1.5 py-0.5" : "px-2 py-1"
            } ${
              audioOn ? "bg-emerald-600/30 border-emerald-400 text-emerald-200" : "bg-white/5 border-white/10 text-slate-400"
            }`}
            title="Bật/Tắt âm thanh bàn điều khiển"
          >
            {audioOn ? "🔊" : "🔈"}
          </button>

          {!isSandboxMode && typeof window !== "undefined" && !window.location.pathname.includes("/sandbox") && (
            <a
              href={`/admin/sandbox?code=${code}`}
              className="px-2.5 py-1 rounded-lg bg-cyan-600/30 hover:bg-cyan-600/50 border border-cyan-400/50 text-cyan-200 text-xs font-bold transition flex items-center gap-1.5 shadow shrink-0"
              title="Quay lại giao diện Sandbox Studio đầy đủ 3 màn hình"
            >
              <span>🧪</span>
              <span className="hidden sm:inline">Sandbox Studio</span>
              <span>↗</span>
            </a>
          )}

          <button
            type="button"
            onClick={() => setRightSidebarOpen((v) => !v)}
            className={`rounded text-[10px] sm:text-xs font-bold border transition flex items-center gap-1 cursor-pointer shrink-0 ${
              isSandboxMode ? "px-1.5 py-0.5" : "px-2 py-1"
            } ${
              rightSidebarOpen
                ? "bg-purple-600/30 border-purple-400 text-purple-200 shadow"
                : "bg-white/5 border-white/10 text-slate-300 hover:bg-white/10"
            }`}
            title="Ẩn/Hiện cột Phím tắt & Trạng thái"
          >
            <span>⌨️</span>
            <span className="hidden lg:inline">{rightSidebarOpen ? "Thu gọn cột" : "Phím tắt"}</span>
          </button>

          {/* Gỡ phòng / Xóa phòng khi ở phòng thật */}
          {!isSandboxMode && (
            <button
              type="button"
              onClick={handleDeleteRoom}
              disabled={deleteLoading}
              className="px-2.5 py-1 rounded-lg bg-rose-600/20 hover:bg-rose-600/40 border border-rose-500/50 text-rose-300 hover:text-white font-bold text-xs shadow cursor-pointer flex items-center gap-1 shrink-0 transition"
              title="Xóa/Gỡ hoàn toàn phòng này khỏi hệ thống"
            >
              <span>🗑️</span>
              <span>{deleteLoading ? "Đang gỡ..." : "Gỡ phòng"}</span>
            </button>
          )}
        </div>
      </header>

      {/* Floating 16:9 Picture-in-Picture (PiP) Display Preview */}
      {showMiniDisplay && (
        <div className="fixed bottom-16 right-4 z-40 w-[320px] sm:w-[384px] rounded-xl bg-slate-950/95 border-2 border-cyan-400/60 shadow-[0_12px_40px_rgba(0,0,0,0.9)] overflow-hidden flex flex-col">
          <div className="flex items-center justify-between text-[11px] px-2.5 py-1.5 bg-slate-900 border-b border-cyan-500/30 text-cyan-300 font-bold">
            <span className="">📺 PiP Màn hình Chiếu (16:9)</span>
            <div className="flex items-center gap-2 shrink-0">
              <a
                href={`/olympia/display/${code}`}
                target="_blank"
                rel="noreferrer"
                className="text-sky-400 hover:underline"
              >
                Mở tab riêng ↗
              </a>
              <button
                type="button"
                onClick={() => setShowMiniDisplay(false)}
                className="text-slate-400 hover:text-white px-1 cursor-pointer"
                title="Đóng cửa sổ xem trước"
              >
                ✕
              </button>
            </div>
          </div>
          <div className="relative w-[320px] h-[180px] sm:w-[384px] sm:h-[216px] bg-black overflow-hidden">
            <ScaledDisplayFrame
              src={`/olympia/display/${code}?mute=1`}
              title="Mini Display"
            />
          </div>
        </div>
      )}

      {err && <div className="bg-rose-500/20 border-b border-rose-500/50 px-3 py-1.5 text-rose-200 text-xs">⚠️ {err}</div>}

      {/* Bell Test Mode Live Log Banner */}
      {state.bellTestMode && (
        <div className="bg-amber-500/20 border-b border-amber-400/50 px-3 py-1.5 flex items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="font-black text-amber-300 uppercase">🔔 CHẾ ĐỘ THỬ CHUÔNG ĐANG BẬT:</span>
            {state.bellTestLogs && state.bellTestLogs.length > 0 ? (
              state.bellTestLogs.map((log) => (
                <span
                  key={log.seat}
                  className="px-2 py-0.5 rounded bg-amber-400 text-slate-950 font-black text-[11px]"
                >
                  Lượt {log.order}: {seatName(state, log.seat)}
                </span>
              ))
            ) : (
              <span className="text-slate-300 italic">Đang chờ thí sinh bấm thử chuông…</span>
            )}
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => call("bell:clearTest")}
              className="px-2 py-0.5 rounded bg-white/15 hover:bg-white/25 text-white font-bold text-[11px] cursor-pointer"
            >
              🧹 Xóa thử lại
            </button>
            <button
              type="button"
              onClick={() => call("bell:toggleTest")}
              className="px-2 py-0.5 rounded bg-rose-600 hover:bg-rose-500 text-white font-black text-[11px] cursor-pointer"
            >
              ✕ Tắt chế độ thử
            </button>
          </div>
        </div>
      )}

      {/* ── DEDICATED HOST AUDIO & MANUAL TTS CONTROL BAR ── */}
      <div className={`border-b border-violet-500/20 bg-slate-950/80 backdrop-blur-md px-2 sm:px-3 py-1 flex items-center justify-between gap-2 shrink-0 z-20 flex-wrap ${
        isSandbox ? "text-[10px]" : "text-xs"
      }`}>
        {/* Left: Live MC Speaking Indicator Badge */}
        <div className="flex items-center gap-1.5 shrink-0">
          <span className="font-bold text-slate-400 uppercase text-[10px] hidden sm:inline">MC:</span>
          {activeSpeaker === "khanh_vy" ? (
            <span className="flex items-center gap-1 px-2 py-0.5 rounded-full bg-rose-500/20 border border-rose-400/80 text-rose-200 font-bold animate-pulse shadow-[0_0_8px_rgba(244,63,94,0.4)]">
              <span>🎤</span>
              <span>Khánh Vy (Nữ) đang nói</span>
              <span className="w-1.5 h-1.5 rounded-full bg-rose-400 animate-ping" />
            </span>
          ) : activeSpeaker === "ngoc_huy" ? (
            <span className="flex items-center gap-1 px-2 py-0.5 rounded-full bg-sky-500/20 border border-sky-400/80 text-sky-200 font-bold animate-pulse shadow-[0_0_8px_rgba(56,189,248,0.4)]">
              <span>🎤</span>
              <span>Ngọc Huy (Nam) đang nói</span>
              <span className="w-1.5 h-1.5 rounded-full bg-sky-400 animate-ping" />
            </span>
          ) : (
            <span className="flex items-center gap-1 px-2 py-0.5 rounded-full bg-slate-800/60 border border-slate-700/60 text-slate-400 font-medium">
              <span>🔇</span>
              <span>Đang im lặng</span>
            </span>
          )}
        </div>

        {/* Center: Playback Control Buttons */}
        <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
          {!ttsPaused ? (
            <button
              type="button"
              onClick={() => {
                setTtsPaused(true);
                dispatchTtsCommand("pause");
              }}
              disabled={!ttsActive}
              className={`rounded px-2 py-0.5 font-bold cursor-pointer border transition flex items-center gap-1 ${
                ttsActive
                  ? "bg-amber-500/20 border-amber-400/60 text-amber-200 hover:bg-amber-500/35"
                  : "bg-white/5 border-white/10 text-slate-500 cursor-not-allowed"
              }`}
              title="Tạm dừng giọng đọc MC hiện tại"
            >
              <span>⏸️</span>
              <span>Tạm dừng</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => {
                setTtsPaused(false);
                dispatchTtsCommand("resume");
              }}
              disabled={!ttsActive}
              className="rounded px-2 py-0.5 font-bold cursor-pointer border border-emerald-400/80 bg-emerald-500/30 text-emerald-200 hover:bg-emerald-500/45 transition flex items-center gap-1 animate-pulse shadow-[0_0_8px_rgba(16,185,129,0.4)]"
              title="Tiếp tục giọng đọc MC"
            >
              <span>▶️</span>
              <span>Tiếp tục</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              setTtsPaused(false);
              dispatchTtsCommand("advance");
            }}
            disabled={!ttsActive}
            className={`rounded px-2 py-0.5 font-bold cursor-pointer border transition flex items-center gap-1 ${
              ttsActive
                ? "bg-sky-500/20 border-sky-400/50 text-sky-200 hover:bg-sky-500/30"
                : "bg-white/5 border-white/10 text-slate-500 cursor-not-allowed"
            }`}
            title="Chuyển tiếp sang lời thoại MC kế tiếp (kết thúc câu hiện tại và đọc ngay lời tiếp theo)"
          >
            <span>⏭️</span>
            <span>Chuyển tiếp</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setTtsPaused(false);
              dispatchTtsCommand("reread_question");
            }}
            disabled={!ttsActive}
            className={`rounded px-2 py-0.5 font-bold cursor-pointer border transition flex items-center gap-1 ${
              ttsActive
                ? "bg-purple-600/25 border-purple-400/50 text-purple-200 hover:bg-purple-600/40"
                : "bg-white/5 border-white/10 text-slate-500 cursor-not-allowed"
            }`}
            title="MC đọc lại nội dung câu hỏi hiện tại"
          >
            <span>🔄</span>
            <span>Đọc lại</span>
          </button>
        </div>

        {/* Right: TTS Volume Slider */}
        <div className="flex items-center gap-1.5 shrink-0">
          <span className="text-slate-400 text-xs">🔊</span>
          <input
            type="range"
            min="0"
            max="100"
            value={ttsVolume}
            onChange={(e) => {
              const val = Number(e.target.value);
              setTtsVolume(val);
              dispatchTtsCommand("set_volume", { volume: val / 100 });
            }}
            className="w-16 sm:w-24 h-1.5 bg-slate-700 rounded-lg appearance-none cursor-pointer accent-cyan-400"
            title={`Âm lượng TTS: ${ttsVolume}%`}
          />
          <span className="font-mono text-[10px] text-cyan-300 w-7 text-right">{ttsVolume}%</span>
        </div>
      </div>

      {/* ── MAIN 3-COLUMN WORKSPACE ── */}
      <div className="flex-1 flex overflow-hidden min-h-0">
        {/* 1. LEFT SIDEBAR: Rounds & Tools (Compact) */}
        <aside className="w-28 sm:w-32 bg-black/25 border-r border-violet-500/15 p-1.5 flex flex-col justify-between shrink-0">
          <div className="space-y-1">
            <RoundTabButton
              id="khoiDong"
              label="Khởi Động"
              icon="⭐"
              active={!isIntroStage && curRound === "khoiDong"}
              done={state.roundStatus.khoiDong === "done"}
              onClick={() => call("round:force", { round: "khoiDong" })}
            />
            <RoundTabButton
              id="vcnv"
              label="VCNV"
              icon="🧩"
              active={curRound === "vcnv"}
              done={state.roundStatus.vcnv === "done"}
              onClick={() => call("round:force", { round: "vcnv" })}
            />
            <RoundTabButton
              id="tangToc"
              label="Tăng Tốc"
              icon="⚡"
              active={curRound === "tangToc"}
              done={state.roundStatus.tangToc === "done"}
              onClick={() => call("round:force", { round: "tangToc" })}
            />
            <RoundTabButton
              id="veDich"
              label="Về Đích"
              icon="🏁"
              active={curRound === "veDich"}
              done={state.roundStatus.veDich === "done"}
              onClick={() => call("round:force", { round: "veDich" })}
            />
            <RoundTabButton
              id="cauHoiPhu"
              label="Câu Hỏi Phụ"
              icon="❓"
              active={curRound === "cauHoiPhu"}
              done={state.roundStatus.cauHoiPhu === "done"}
              onClick={() => call("round:force", { round: "cauHoiPhu" })}
            />
          </div>

          <div className="pt-1.5 border-t border-white/10 space-y-1">
            {/* Entrance Sequence Toggle / Step / Skip Controls (Manual Trigger by Host/MC) */}
            {isIntroStage && (
              <>
                {state.entranceState?.active ? (
                  <div className="space-y-1 bg-amber-950/40 border border-amber-400/40 rounded p-1">
                    <div className="flex items-center justify-between text-[10px] font-bold text-amber-200 px-0.5">
                      <span>TS {(state.entranceState.currentSeatIdx ?? 0) + 1}/{state.seats.length || 4}</span>
                      <span className="text-[9px] text-amber-300">
                        {(() => {
                          const g = state.entranceState.seatGestures?.[state.entranceState.currentSeatIdx ?? 0];
                          if (g === "fist_pump") return "✊ Quyết tâm";
                          if (g === "hand_on_heart_bow") return "🙇 Cúi chào";
                          if (g === "wave_double") return "🙌 Vẫy 2 tay";
                          if (g === "heart_pose") return "🫶 Bắn tim";
                          return "👋 Vẫy tay";
                        })()}
                      </span>
                    </div>
                    <div className="text-[10px] text-amber-300/80 text-center py-0.5 bg-black/30 rounded border border-white/5 font-semibold">
                      <span>🎬 Đang chào sân khấu</span>
                    </div>
                  </div>
                ) : !state.entranceCompleted ? (
                  <button
                    type="button"
                    onClick={() => call("entrance:start")}
                    className="w-full text-left px-1.5 py-1 rounded text-[10px] sm:text-[11px] font-bold text-sky-300 bg-sky-950/40 border border-sky-500/30 hover:bg-sky-500/20 flex items-center gap-1 cursor-pointer "
                    title="Bắt đầu hoạt cảnh từng thí sinh bước từ cổng vòm xuống bục"
                  >
                    <span>👥</span>
                    <span className="">Chào sân TS</span>
                  </button>
                ) : null}

                <button
                  type="button"
                  onClick={() => call("intro:start")}
                  className="w-full text-left px-1.5 py-1 rounded text-[10px] sm:text-[11px] font-bold text-amber-300 bg-amber-950/40 border border-amber-500/30 hover:bg-amber-500/20 flex items-center gap-1 cursor-pointer "
                  title="Kích hoạt lại hoạt cảnh mở đầu 12s của 2 MC Khánh Vy & Ngọc Huy"
                >
                  <span>🎬</span>
                  <span className="">Hoạt cảnh MC (12s)</span>
                </button>
              </>
            )}

            <button
              type="button"
              onClick={() => call("scoreboard:toggle")}
              className="w-full text-left px-1.5 py-1 rounded text-[10px] sm:text-[11px] font-bold text-slate-300 hover:bg-white/10 flex items-center gap-1 cursor-pointer "
              title="Bật/Tắt Bảng Điểm Tĩnh"
            >
              <span>📊</span>
              <span className="">Bảng điểm</span>
            </button>
            <button
              type="button"
              onClick={() => {
                if (!document.fullscreenElement) document.documentElement.requestFullscreen().catch(() => {});
                else document.exitFullscreen().catch(() => {});
              }}
              className="w-full text-left px-1.5 py-1 rounded text-[10px] sm:text-[11px] font-bold text-slate-300 hover:bg-white/10 flex items-center gap-1 cursor-pointer "
              title="Phóng to toàn màn hình trình duyệt (F11 / Phím F)"
            >
              <span>⛶</span>
              <span className="">F11 Trình duyệt</span>
            </button>
            <button
              type="button"
              onClick={() => setShowMiniDisplay((v) => !v)}
              className="w-full text-left px-1.5 py-1 rounded text-[10px] sm:text-[11px] font-bold text-slate-300 hover:bg-white/10 flex items-center gap-1 cursor-pointer "
              title="Bật PIP xem trước Màn chiếu"
            >
              <span>👁️</span>
              <span className="">Chiếu</span>
            </button>
            <button
              type="button"
              onClick={() => setShowReport(true)}
              className="w-full text-left px-1.5 py-1 rounded text-[10px] sm:text-[11px] font-bold text-slate-300 hover:bg-white/10 flex items-center gap-1 cursor-pointer "
              title="Cài đặt & Xuất kết quả"
            >
              <span>⚙️</span>
              <span className="">Cài đặt</span>
            </button>
            <div
              className="w-full px-1 py-1 rounded bg-amber-950/35 border border-amber-500/25 flex flex-col gap-0.5"
              title="Đồng bộ giới hạn số câu hỏi phụ (3 câu chuẩn VTV3 vs Không giới hạn)"
            >
              <span className="text-[9px] font-bold text-amber-300/90 ">❓ Giới hạn CHP</span>
              <div className="grid grid-cols-2 gap-0.5">
                <button
                  type="button"
                  onClick={() => call("system:setChpLimit", { limit: 3 })}
                  className={`py-0.5 rounded text-[9px] font-black transition cursor-pointer ${
                    (state.chpQuestionLimit ?? 3) === 3
                      ? "bg-amber-500 text-slate-950 shadow-sm"
                      : "bg-slate-900/70 text-slate-400 hover:text-white"
                  }`}
                >
                  3 câu
                </button>
                <button
                  type="button"
                  onClick={() => call("system:setChpLimit", { limit: "unlimited" })}
                  className={`py-0.5 rounded text-[9px] font-black transition cursor-pointer ${
                    state.chpQuestionLimit === "unlimited"
                      ? "bg-amber-500 text-slate-950 shadow-sm"
                      : "bg-slate-900/70 text-slate-400 hover:text-white"
                  }`}
                >
                  ∞ Vô hạn
                </button>
              </div>
            </div>
            {/* Setting Kiểu Tổng kết điểm: Kiểu mới O27 vs Đồ họa truyền thống */}
            <div
              className="w-full px-1 py-1 rounded bg-purple-950/35 border border-purple-500/25 flex flex-col gap-0.5"
              title="Chế độ Tổng kết điểm: Kiểu mới O27 (quay cận cảnh từng thí sinh từ thấp đến cao) hoặc Đồ họa truyền thống (Bảng điểm 2D toàn màn)"
            >
              <span className="text-[9px] font-bold text-purple-300/90 ">🏆 Kiểu Tổng Kết</span>
              <div className="grid grid-cols-2 gap-0.5">
                <button
                  type="button"
                  onClick={() => call("summary:setMode", { mode: "cinematic_o27" })}
                  className={`py-0.5 rounded text-[9px] font-black transition cursor-pointer ${
                    (state.summaryMode ?? "cinematic_o27") === "cinematic_o27"
                      ? "bg-purple-600 text-white shadow-sm"
                      : "bg-slate-900/70 text-slate-400 hover:text-white"
                  }`}
                >
                  🎥 O27
                </button>
                <button
                  type="button"
                  onClick={() => call("summary:setMode", { mode: "graphic" })}
                  className={`py-0.5 rounded text-[9px] font-black transition cursor-pointer ${
                    state.summaryMode === "graphic"
                      ? "bg-purple-600 text-white shadow-sm"
                      : "bg-slate-900/70 text-slate-400 hover:text-white"
                  }`}
                >
                  📊 Đồ họa
                </button>
              </div>
            </div>
            {/* Setting BGM Khởi Động: Tự động vs Thủ công (O23 - O27) */}
            {["O23", "O24", "O25", "O26", "O27"].includes(state.rulesetId) && (
              <div
                className="w-full px-1 py-1 rounded bg-sky-950/35 border border-sky-500/25 flex flex-col gap-0.5"
                title="Chế độ nhạc nền Khởi động (O23-O27): Tự động theo câu hỏi hoặc Host chọn thủ công 1, 2, 3"
              >
                <span className="text-[9px] font-bold text-sky-300/90 ">🎵 BGM Khởi Động</span>
                <div className="grid grid-cols-2 gap-0.5">
                  <button
                    type="button"
                    onClick={() => {
                      call("system:setKdBgmMode", { mode: "auto" });
                      call("kd:setBgmMode", { mode: "auto" });
                    }}
                    className={`py-0.5 rounded text-[9px] font-black transition cursor-pointer ${
                      state.khoiDong?.bgmMode !== "manual"
                        ? "bg-sky-500 text-slate-950 shadow-sm"
                        : "bg-slate-900/70 text-slate-400 hover:text-white"
                    }`}
                  >
                    Tự động
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      call("system:setKdBgmMode", { mode: "manual" });
                      call("kd:setBgmMode", { mode: "manual" });
                    }}
                    className={`py-0.5 rounded text-[9px] font-black transition cursor-pointer ${
                      state.khoiDong?.bgmMode === "manual"
                        ? "bg-sky-500 text-slate-950 shadow-sm"
                        : "bg-slate-900/70 text-slate-400 hover:text-white"
                    }`}
                  >
                    Thủ công
                  </button>
                </div>
              </div>
            )}
          </div>
        </aside>

        {/* 2. CENTER STAGE: Unified Responsive Smooth-Scroll Container for All Viewports */}
        <main className="flex-1 p-1.5 sm:p-2 flex flex-col min-h-0 overflow-y-auto pr-1 scrollbar-thin space-y-2">
          {/* UPPER DECK: Question, Answer, Media & Utilities */}
          <div className="space-y-1.5 shrink-0">
            {/* Round & Question Indicator Bar */}
            <div className="flex items-center justify-between text-xs px-1">
              <div className="flex items-center gap-2">
                <span className="font-bold text-slate-300">
                  {isIntroStage
                    ? "Mở màn trận đấu"
                    : curRound === "khoiDong" && state.khoiDong
                    ? (() => {
                        const kdSeg = state.khoiDong.segments[state.khoiDong.segIdx];
                        const isUnlimited = (kdSeg?.questions ?? 0) >= 50 || Boolean(kdSeg?.globalMs && (kdSeg?.questions ?? 0) >= 30);
                        const qNum = state.khoiDong.questionRevealed ? Math.max(1, state.khoiDong.qIdx + 1) : 0;
                        return `Câu ${qNum}${isUnlimited ? "" : `/${kdSeg?.questions ?? 6}`}`;
                      })()
                    : curRound === "vcnv" && state.vcnv
                      ? `Hàng ${state.vcnv.openedCount}/4`
                      : curRound === "tangToc" && state.tangToc
                        ? `Câu ${Math.max(0, state.tangToc.qIdx + 1)}/4`
                        : curRound === "veDich" && state.veDich
                          ? (() => {
                              const vdCurSeat = state.veDich.order?.[state.veDich.turnIdx];
                              const vdPkgLen = vdCurSeat != null ? state.veDich.packages?.[vdCurSeat]?.length : 0;
                              const fallbackTotal =
                                state.rulesetId === "O13" || state.rulesetId === "O14"
                                  ? 4
                                  : state.rulesetId === "O22" && (state.o22Quarter ?? 1) === 1
                                  ? 2
                                  : 3;
                              const vdTotal = vdPkgLen || fallbackTotal;
                              return `Câu ${Math.max(0, state.veDich.qIdx + 1)}/${vdTotal}`;
                            })()
                          : curRound === "cauHoiPhu" && state.cauHoiPhu
                            ? state.cauHoiPhu.phase === "drawLots"
                              ? "Bốc thăm may mắn"
                              : state.chpQuestionLimit === "unlimited"
                              ? `Câu ${Math.max(0, state.cauHoiPhu.qIdx + 1)}`
                              : `Câu ${Math.min(3, Math.max(0, state.cauHoiPhu.qIdx + 1))}/3`
                            : "Vòng đấu"}
                </span>
                <span className="px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-300 font-bold border border-amber-400/30 text-[11px]">
                  {curRound === "khoiDong"
                    ? "10đ"
                    : curRound === "vcnv"
                      ? "10đ/hàng"
                      : curRound === "tangToc"
                        ? "10..40đ"
                        : curRound === "veDich" && state.veDich?.current
                          ? `${state.veDich.current.points}đ`
                          : "10đ"}
                </span>
                {(curRound === "khoiDong" || curRound === "vcnv" || curRound === "tangToc" || curRound === "veDich") && (
                  <button
                    type="button"
                    onClick={() => {
                      const nextLimit = state.chpQuestionLimit === "unlimited" ? 3 : "unlimited";
                      dispatch({ type: "system:setChpLimit", limit: nextLimit });
                    }}
                    className={`px-2 py-0.5 rounded-full text-[11px] font-bold border transition cursor-pointer flex items-center gap-1 ${
                      state.chpQuestionLimit === "unlimited"
                        ? "bg-cyan-950/40 border-cyan-400/40 text-cyan-300 hover:bg-cyan-900/40"
                        : "bg-amber-950/40 border-amber-400/40 text-amber-300 hover:bg-amber-900/40"
                    }`}
                    title="Cài đặt số câu hỏi phụ (Bấm để chuyển đổi giữa 3 câu và Không giới hạn)"
                  >
                    <span>CHP:</span>
                    <span className="font-black">{state.chpQuestionLimit === "unlimited" ? "∞" : "3"}</span>
                  </button>
                )}
              </div>
              <div className="text-xl font-black font-mono text-amber-300 drop-shadow-[0_0_8px_rgba(251,191,36,0.6)]">
                <ActiveTimerBadge timer={activeTimer} serverNow={serverNow} />
              </div>
            </div>

            {/* 1. Question Card Box (Flexible dynamic height to show full question, strictly top-left aligned) */}
            <div className="rounded-xl border border-violet-500/25 bg-gradient-to-b from-[#1a0d3f]/90 to-[#0f0728]/95 p-3 shadow-md backdrop-blur-sm text-left">
              <div className="text-xs md:text-sm font-semibold leading-relaxed min-h-[56px] max-h-[240px] overflow-y-auto pr-1 select-text break-words whitespace-pre-wrap text-left">
                {getQuestionText(state) || (
                  <div className="flex items-center gap-2 text-slate-400 italic text-xs py-1">
                    <span className="text-amber-400 font-bold not-italic">🎬</span>
                    <span>
                      {isIntroStage || state.stage !== "playing"
                        ? "Trận đấu đang ở phần Chào đầu & Giới thiệu thí sinh. Nội dung câu hỏi sẽ hiển thị khi chính thức bắt đầu thi."
                        : curRound === "khoiDong" && !state.khoiDong?.started
                        ? "Vòng Khởi Động: Nhấn [▶ BẮT ĐẦU] để khởi động lượt thi."
                        : curRound === "khoiDong" && !state.khoiDong?.questionRevealed
                        ? "Đang mở đồ hoạ (3.5s)... Nhấn [CÂU TIẾP] khi hết đếm lùi để mở câu 1."
                        : "(Trống)"}
                    </span>
                  </div>
                )}
              </div>
            </div>

            {/* 2. Separate Answer, Subject & Explanation Card Box */}
            <div className="rounded-xl border border-emerald-500/35 bg-gradient-to-r from-emerald-950/45 via-[#0b1f1a]/70 to-purple-950/35 p-2 flex flex-col gap-1.5 shadow-md backdrop-blur-sm">
              {/* Green box: ĐÁP ÁN */}
              {(() => {
                const { primary, alternates } = getStructuredAnswers(state);
                return (
                  <div className="rounded-lg bg-emerald-900/50 border border-emerald-400/40 px-2.5 py-1.5 text-xs text-emerald-200 flex flex-col gap-1 shadow-inner">
                    <div className="flex items-start gap-2">
                      <span className="font-black text-emerald-400 shrink-0 text-[11px] uppercase tracking-wider">ĐÁP ÁN:</span>
                      <span className="font-bold text-xs tracking-wide text-emerald-100 select-text">{primary || "--"}</span>
                    </div>
                    {alternates.length > 0 && (
                      <div className="pl-3.5 border-l-2 border-emerald-400/40 space-y-0.5 mt-0.5">
                        <div className="text-[10px] font-bold text-emerald-400/80 uppercase tracking-wide">
                          Đáp án chấp nhận:
                        </div>
                        {alternates.map((alt, i) => (
                          <div key={i} className="text-xs text-emerald-200 font-semibold select-text flex items-center gap-1.5">
                            <span className="text-emerald-400 text-[10px] shrink-0">•</span>
                            <span>{alt}</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })()}

              {/* Cyan / Sky box: LĨNH VỰC (if available) */}
              {getSubjectText(state) && (
                <div className="rounded-lg bg-sky-950/40 border border-sky-400/35 px-2.5 py-1 text-xs text-sky-200 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 overflow-hidden">
                    <span className="font-black text-sky-400 shrink-0 text-[11px] uppercase tracking-wider">LĨNH VỰC:</span>
                    <span className="font-semibold text-sky-100 text-[11px] select-text ">{getSubjectText(state)}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => call("system:toggleSubject")}
                    title="Bật/tắt hiển thị lĩnh vực câu hỏi trên màn hình đồ hoạ phát sóng"
                    className={`px-2 py-0.5 rounded text-[10px] font-bold border transition cursor-pointer flex items-center gap-1 shrink-0 ${
                      effectiveShowSubject
                        ? "bg-amber-400 text-slate-950 border-amber-300 shadow-sm font-black"
                        : "bg-white/5 border-white/10 text-slate-400 hover:text-slate-200 hover:bg-white/10"
                    }`}
                  >
                    <span>📚 Đồ hoạ:</span>
                    <span>{effectiveShowSubject ? "HIỆN" : "ẨN"}</span>
                  </button>
                </div>
              )}

              {/* Purple box: GIẢI THÍCH */}
              {getExplanationText(state) && (
                <div className="rounded-lg bg-purple-950/40 border border-purple-400/30 px-2.5 py-1 text-xs text-purple-200 flex items-center gap-2">
                  <span className="font-black text-purple-400 shrink-0 text-[11px] uppercase tracking-wider">GIẢI THÍCH:</span>
                  <span className="text-slate-300 text-[11px] select-text">{getExplanationText(state)}</span>
                </div>
              )}
            </div>

            {/* Dedicated Manual Video Control for KD, VCNV, VD, CHP */}
            {(() => {
              const curMedia = getCurrentQuestionMedia(state);
              if (!curMedia || !curMedia.isVideo || state.currentRound === "tangToc") return null;
              const isMediaOpen = Boolean(state.manualMediaState?.isOpen);
              const isMediaPlaying = Boolean(state.manualMediaState?.isPlaying);

              return (
                <div className="rounded-xl border-2 border-cyan-400/50 bg-gradient-to-r from-[#041430]/90 to-[#020b1c]/95 p-3 flex flex-wrap items-center justify-between gap-3 shadow-lg animate-fade-in">
                  <div className="flex items-center gap-2.5">
                    <div className="w-9 h-9 rounded-lg bg-cyan-500/20 border border-cyan-400/40 flex items-center justify-center text-lg">
                      🎬
                    </div>
                    <div>
                      <div className="text-xs font-black text-cyan-300 uppercase tracking-wider flex items-center gap-1.5">
                        <span>VIDEO CÂU HỎI (ĐIỀU KHIỂN THỦ CÔNG)</span>
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-cyan-400/10 text-cyan-200 border border-cyan-400/20 font-bold">
                          Độc lập
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-400 font-medium mt-0.5">
                        {isMediaOpen
                          ? isMediaPlaying
                            ? "🟢 Đang phát trên màn hình chiếu"
                            : "⏸ Đang tạm dừng trên màn hình chiếu"
                          : "⚪ Video chưa mở lên màn hình chiếu"}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    {!isMediaOpen ? (
                      <button
                        type="button"
                        onClick={() => call("media:open")}
                        className="px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-black text-xs flex items-center gap-1.5 shadow-[0_0_12px_rgba(16,185,129,0.35)] cursor-pointer transition"
                      >
                        <span>👁 MỞ & PHÁT VIDEO</span>
                      </button>
                    ) : (
                      <>
                        {isMediaPlaying ? (
                          <button
                            type="button"
                            onClick={() => call("media:pause")}
                            className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-500 text-white font-bold text-xs flex items-center gap-1 cursor-pointer transition shadow"
                          >
                            <span>⏸ TẠM DỪNG</span>
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => call("media:play")}
                            className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs flex items-center gap-1 cursor-pointer transition shadow"
                          >
                            <span>▶ PHÁT TIẾP</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => call("media:close")}
                          className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white font-bold text-xs flex items-center gap-1 cursor-pointer transition shadow"
                        >
                          <span>✕ ĐÓNG VIDEO</span>
                        </button>
                      </>
                    )}
                  </div>
                </div>
              );
            })()}

            {/* Utility Bar: NỀN CHỜ (W), BẢNG ĐIỂM (B), TRƯỜNG QUAY 3D (H) & CHẾ ĐỘ HIỂN THỊ (flex-wrap, zero text clipping) */}
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => call("bgm:waiting")}
                className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-black uppercase tracking-wide flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer transition ${
                  state.waitingBgm
                    ? "bg-amber-500/30 border-amber-400 text-amber-200 shadow-[0_0_15px_rgba(245,158,11,0.3)] animate-pulse"
                    : "bg-violet-500/10 border-violet-500/20 text-violet-300 hover:bg-violet-500/20"
                }`}
              >
                <span>🎵</span>
                <span>NỀN CHỜ (W)</span>
              </button>
              <button
                type="button"
                disabled={!state.summaryState?.active && !summaryAllowed}
                onClick={() => {
                  if (state.summaryState?.active) {
                    call("summary:stop");
                  } else if (summaryAllowed) {
                    call("summary:start");
                  }
                }}
                className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-black uppercase tracking-wide flex items-center justify-center gap-1.5 whitespace-nowrap transition ${
                  state.summaryState?.active
                    ? "bg-amber-500/30 border-amber-400 text-amber-200 shadow-[0_0_15px_rgba(251,191,36,0.3)] animate-pulse cursor-pointer"
                    : summaryAllowed
                    ? "bg-violet-500/15 border-violet-400/35 text-violet-200 hover:bg-violet-500/25 cursor-pointer"
                    : "bg-slate-900/60 border-white/10 text-slate-500 opacity-45 cursor-not-allowed"
                }`}
                title={
                  state.summaryState?.active
                    ? "Dừng tổng kết điểm và quay lại toàn cảnh (Phím B)"
                    : summaryAllowed
                    ? "Tổng kết điểm số các thí sinh từ thấp đến cao sau khi kết thúc phần thi (Phím B)"
                    : "Chỉ mở Tổng kết điểm (Phím B) sau khi kết thúc hoàn toàn một phần thi"
                }
              >
                <span>🏆</span>
                <span>{state.summaryState?.active ? "DỪNG TỔNG KẾT (B)" : "TỔNG KẾT ĐIỂM (B)"}</span>
              </button>
              {(isPostMatchSummaryContext(state) || state.awardsState?.active) && (
                <button
                  type="button"
                  onClick={() => {
                    if (state.awardsState?.active) {
                      call("awards:stop");
                    } else {
                      call("awards:start");
                    }
                  }}
                  className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-black uppercase tracking-wide flex items-center justify-center gap-1.5 whitespace-nowrap transition ${
                    state.awardsState?.active
                      ? "bg-amber-500/35 border-amber-300 text-amber-100 shadow-[0_0_15px_rgba(251,191,36,0.4)] ring-1 ring-amber-400 animate-pulse cursor-pointer"
                      : "bg-amber-500/15 border-amber-400/40 text-amber-200 hover:bg-amber-500/25 cursor-pointer"
                  }`}
                  title={state.awardsState?.active ? "Kết thúc Lễ Trao Giải" : "Mở Lễ Trao Giải Thưởng với Bục Vinh Quang 3D"}
                >
                  <span>🥇</span>
                  <span>{state.awardsState?.active ? "DỪNG TRAO GIẢI" : "TRAO GIẢI THƯỞNG"}</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => call("studio:toggle")}
                className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-black uppercase tracking-wide flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer transition ${
                  state.showStageGraphics
                    ? "bg-cyan-500/35 border-cyan-300 text-cyan-100 shadow-[0_0_15px_rgba(34,211,238,0.4)] ring-1 ring-cyan-400"
                    : "bg-cyan-500/10 border-cyan-500/20 text-cyan-300 hover:bg-cyan-500/20"
                }`}
                title="Bật/Tắt chế độ toàn cảnh trường quay 3D & Cổng lục giác (Phím H)"
              >
                <span>💎</span>
                <span>{state.showStageGraphics ? "TRƯỜNG QUAY 3D: BẬT" : "TRƯỜNG QUAY 3D (H)"}</span>
              </button>
              {!state.summaryState?.active && !state.awardsState?.active && (
                <button
                  type="button"
                  onClick={() => call("display:overlayMode")}
                  className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-black uppercase tracking-wide flex items-center justify-center gap-1 whitespace-nowrap transition cursor-pointer ${
                    state.overlayMode === "FULLSCREEN"
                      ? "bg-purple-600/30 text-purple-200 border-purple-400 shadow-[0_0_10px_rgba(168,85,247,0.3)]"
                      : "bg-emerald-600/25 text-emerald-200 border-emerald-400/60 shadow-[0_0_10px_rgba(16,185,129,0.3)]"
                  }`}
                  title="Chuyển chế độ hiển thị: 1/3 Dưới đè lên 3D hoặc Toàn Màn Hình"
                >
                  <span>{state.overlayMode === "FULLSCREEN" ? "🔲" : "📺"}</span>
                  <span>{state.overlayMode === "FULLSCREEN" ? "Toàn Màn" : "1/3 Dưới"}</span>
                </button>
              )}
              {(() => {
                const isGraphicsOnAir =
                  state.graphicsOnAir !== undefined
                    ? Boolean(state.graphicsOnAir)
                    : !Boolean(state.manualHideOverlay);
                const sourceTag = state.graphicsSource === "manual" ? "Thủ công" : "Tự động";
                return (
                  <button
                    type="button"
                    onClick={() => call("display:toggleOverlay")}
                    className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-black uppercase tracking-wide flex items-center justify-center gap-1.5 whitespace-nowrap transition cursor-pointer ${
                      isGraphicsOnAir
                        ? "bg-emerald-600/35 text-emerald-100 border-emerald-400 shadow-[0_0_12px_rgba(16,185,129,0.4)] hover:bg-emerald-600/45"
                        : "bg-rose-600/35 text-rose-100 border-rose-400 shadow-[0_0_12px_rgba(244,63,94,0.35)] hover:bg-rose-600/45"
                    }`}
                    title={`Bộ phát sóng Đồ hoạ Hợp nhất (Phím H) — Trạng thái: ${isGraphicsOnAir ? "ĐANG PHÁT" : "ĐANG TẮT"} (${sourceTag}). Tự động đổi màu theo hệ thống & cho phép gạt thủ công không restart animation.`}
                  >
                    <span
                      className={`w-2 h-2 rounded-full shrink-0 ${
                        isGraphicsOnAir ? "bg-emerald-400 animate-pulse" : "bg-rose-400"
                      }`}
                    />
                    <span>
                      {isGraphicsOnAir ? `Đồ hoạ: BẬT · ${sourceTag} (H)` : `Đồ hoạ: TẮT · ${sourceTag} (H)`}
                    </span>
                  </button>
                );
              })()}
            </div>

            {/* Summary Controls Toolbar when Summary is active */}
            {state.summaryState?.active && (
              <div className="rounded-xl border border-amber-500/60 bg-gradient-to-r from-amber-950/80 via-slate-950/95 to-amber-950/80 p-2.5 shadow-xl flex flex-col gap-2 backdrop-blur-md animate-fade-in">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-500/20 pb-1.5">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-amber-400 font-black text-xs uppercase tracking-wider flex items-center gap-1">
                      <span>🏆</span> {state.summaryState.isPostMatch ? "TỔNG KẾT CUỐI TRẬN (1→X):" : "TỔNG KẾT ĐIỂM:"}
                    </span>
                    {state.summaryState.isPostMatch ? (
                      state.summaryState.focusTarget === "mc" || state.summaryState.currentIndex === -1 ? (
                        <span className="text-[11px] font-bold text-amber-200 bg-amber-500/25 px-2 py-0.5 rounded border border-amber-400/40">
                          🎤 Đang ở Cam MC (C3) — MC dẫn mở lời
                        </span>
                      ) : (
                        <span className="text-[11px] font-bold text-amber-200 bg-amber-500/20 px-2 py-0.5 rounded border border-amber-500/30">
                          Thí sinh {state.summaryState.currentIndex + 1}/{state.summaryState.orderedSeats.length}
                          {state.seats[state.summaryState.orderedSeats[state.summaryState.currentIndex]] && (
                            <span className="ml-1 text-white font-black">
                              (TS{state.summaryState.orderedSeats[state.summaryState.currentIndex] + 1}: {state.seats[state.summaryState.orderedSeats[state.summaryState.currentIndex]].name} - Hạng {state.summaryState.seatRanks?.[state.summaryState.orderedSeats[state.summaryState.currentIndex]] ?? (state.summaryState.currentIndex + 1)} - {state.seats[state.summaryState.orderedSeats[state.summaryState.currentIndex]].score}đ)
                            </span>
                          )}
                        </span>
                      )
                    ) : (
                      <span className="text-[11px] font-bold text-amber-200 bg-amber-500/20 px-2 py-0.5 rounded border border-amber-500/30">
                        Thí sinh {state.summaryState.currentIndex + 1}/{state.summaryState.orderedSeats.length}
                        {state.seats[state.summaryState.orderedSeats[state.summaryState.currentIndex]] && (
                          <span className="ml-1 text-white font-black">
                            ({state.seats[state.summaryState.orderedSeats[state.summaryState.currentIndex]].name} - {state.seats[state.summaryState.orderedSeats[state.summaryState.currentIndex]].score}đ)
                          </span>
                        )}
                      </span>
                    )}
                    <span className="text-[10px] text-slate-400 font-mono">
                      {state.summaryState.isAuto ? "⏱ Tự động 3.5s" : "✋ Thủ công (Host bấm từng người)"}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 flex-wrap">
                    {state.summaryState.isPostMatch && (
                      <button
                        type="button"
                        onClick={() => call("awards:start")}
                        className="px-2.5 py-1 rounded bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-black border border-amber-300 shadow-[0_0_10px_rgba(251,191,36,0.5)] cursor-pointer transition flex items-center gap-1"
                      >
                        <span>🥇</span>
                        <span>MỞ TRAO GIẢI THƯỞNG</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => call("summary:stop")}
                      className="px-2.5 py-1 rounded bg-rose-600 hover:bg-rose-500 text-xs font-black text-white shadow cursor-pointer"
                      title="Kết thúc tổng kết điểm và quay về toàn cảnh CAM 10"
                    >
                      🏁 Về toàn cảnh
                    </button>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    {state.summaryState.isPostMatch && (
                      <button
                        type="button"
                        onClick={() => call("summary:focusMc")}
                        className={`px-2.5 py-1 rounded text-xs font-black border transition cursor-pointer flex items-center gap-1 ${
                          state.summaryState.focusTarget === "mc" || state.summaryState.currentIndex === -1
                            ? "bg-amber-400 text-slate-950 border-amber-300 shadow-[0_0_12px_rgba(251,191,36,0.6)] ring-2 ring-amber-300"
                            : "bg-slate-800/80 hover:bg-slate-700 text-amber-200 border-amber-500/40"
                        }`}
                        title="Chuyển sang Cam MC (CAM 3) để MC dẫn lời"
                      >
                        <span>🎤</span>
                        <span>Cam MC (C3)</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => call("summary:prev")}
                      className="px-2 py-1 rounded bg-white/10 hover:bg-white/20 text-xs font-bold text-white border border-white/20 cursor-pointer"
                      title="Thí sinh trước"
                    >
                      ◀ Trước
                    </button>
                    <button
                      type="button"
                      onClick={() => call("summary:next")}
                      className="px-2.5 py-1 rounded bg-amber-500/40 hover:bg-amber-500/60 text-xs font-black text-amber-100 border border-amber-400/60 cursor-pointer shadow"
                      title="Thí sinh tiếp theo"
                    >
                      ▶ Tiếp
                    </button>

                    {/* Direct clickable contestant buttons in post-match summary */}
                    {state.summaryState.isPostMatch && state.summaryState.orderedSeats.map((seatId, idx) => {
                      const seat = state.seats[seatId];
                      if (!seat) return null;
                      const rank = state.summaryState?.seatRanks?.[seatId] ?? (idx + 1);
                      const isCurrent = state.summaryState?.currentIndex === idx && state.summaryState?.focusTarget === "contestant";
                      return (
                        <button
                          key={seatId}
                          type="button"
                          onClick={() => call("summary:focusSeat", { seatId })}
                          className={`px-2 py-1 rounded text-xs font-bold border transition cursor-pointer flex items-center gap-1 ${
                            isCurrent
                              ? "bg-amber-400 text-slate-950 border-amber-300 font-black shadow-[0_0_12px_rgba(251,191,36,0.6)] ring-2 ring-amber-300"
                              : "bg-slate-800/80 hover:bg-slate-700/80 text-amber-200 border-amber-500/30"
                          }`}
                          title={`Chuyển góc quay zoom 0.75x->1.25x vào ${seat.name || `TS${seatId + 1}`}`}
                        >
                          <span>TS{seatId + 1}</span>
                          <span className="text-[10px] opacity-80">(#{rank} - {seat.score}đ)</span>
                        </button>
                      );
                    })}
                  </div>

                  <div className="flex items-center gap-1.5 flex-wrap">
                    {!state.summaryState.isPostMatch && (
                      <button
                        type="button"
                        onClick={() => call("summary:toggleAuto")}
                        className={`px-2 py-1 rounded text-xs font-bold border transition cursor-pointer ${
                          state.summaryState.isAuto
                            ? "bg-amber-600/40 text-amber-200 border-amber-500/60"
                            : "bg-emerald-600/40 text-emerald-200 border-emerald-500/60"
                        }`}
                        title="Tạm dừng / Bật tự động chuyển thí sinh sau 3.5s"
                      >
                        {state.summaryState.isAuto ? "⏸ Tạm dừng" : "▶ Tiếp tục"}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => call("summary:setMode", { mode: (state.summaryState?.mode || state.summaryMode) === "cinematic_o27" ? "graphic" : "cinematic_o27" })}
                      className="px-2 py-1 rounded bg-amber-600/30 hover:bg-amber-600/50 text-amber-200 text-xs font-bold border border-amber-500/40 cursor-pointer transition"
                      title="Chuyển đổi kiểu tổng kết: Cận cảnh 3D kiểu mới O27 hoặc Bảng đồ họa 2D"
                    >
                      {(state.summaryState?.mode || state.summaryMode) === "cinematic_o27" ? "🎥 Kiểu mới O27" : "📊 Đồ họa 2D"}
                    </button>
                    <button
                      type="button"
                      onClick={() => call("summary:toggleFullscreen")}
                      className="px-2 py-1 rounded bg-purple-600/40 hover:bg-purple-600/60 text-purple-200 text-xs font-bold border border-purple-500/50 cursor-pointer"
                      title="Chuyển chế độ Toàn Màn / 1/3 Dưới"
                    >
                      {state.summaryState.isFullscreen ? "📺 1/3 Dưới" : "⛶ Toàn màn"}
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* Awards Controls Toolbar when Awards Ceremony is active */}
            {state.awardsState?.active && (
              <div className="rounded-xl border border-amber-400/80 bg-gradient-to-r from-amber-950/90 via-slate-950/95 to-amber-950/90 p-3 shadow-2xl flex flex-col gap-2 backdrop-blur-md animate-fade-in">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-500/30 pb-2">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-amber-300 font-black text-sm uppercase tracking-wider flex items-center gap-1.5">
                      <span>🥇</span> LỄ TRAO GIẢI THƯỞNG — BỤC VINH QUANG 3D
                    </span>
                    {state.awardsState.activeTier && (
                      <span className="text-xs font-black px-2 py-0.5 rounded bg-amber-500/30 text-amber-200 border border-amber-400/50 uppercase">
                        Đang gọi: {state.awardsState.activeTier === "first" ? "Quán quân Giải Nhất" : state.awardsState.activeTier === "second" ? "Giải Nhì" : "Đồng Giải Ba"}
                      </span>
                    )}
                    {state.awardsState.laurelCrowned && (
                      <span className="text-xs font-black px-2 py-0.5 rounded bg-emerald-500/30 text-emerald-200 border border-emerald-400/50 flex items-center gap-1">
                        <span>👑</span> Đã Trao Vòng Nguyệt Quế & Pháo Giấy
                      </span>
                    )}
                    {state.awardsState.concluded && (
                      <span className="text-xs font-black px-2 py-0.5 rounded bg-amber-500/30 text-amber-200 border border-amber-400/50 flex items-center gap-1">
                        <span>🏁</span> Đã Kết Thúc Trận — Giữ Hiện Trường & Nhạc Kết
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => call("awards:stop")}
                    className={`px-2.5 py-1 rounded text-xs font-black text-white shadow cursor-pointer ${
                      state.awardsState.concluded
                        ? "bg-emerald-600 hover:bg-emerald-500"
                        : "bg-rose-600 hover:bg-rose-500"
                    }`}
                  >
                    {state.awardsState.concluded ? "🎵 Phát Lại Nhạc Kết Trận" : "🏁 Kết thúc Trao Giải (Giữ Hiện Trường)"}
                  </button>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-xs font-bold text-slate-300">Gọi giải:</span>
                    <button
                      type="button"
                      onClick={() => call("awards:callTier", { tier: "third" })}
                      className={`px-3 py-1.5 rounded-lg text-xs font-black uppercase tracking-wider border transition cursor-pointer flex items-center gap-1.5 ${
                        state.awardsState.revealedTiers.includes("third")
                          ? "bg-blue-600/50 text-blue-100 border-blue-400 shadow-[0_0_10px_rgba(59,130,246,0.4)]"
                          : "bg-blue-900/30 text-blue-200 border-blue-500/40 hover:bg-blue-800/40"
                      }`}
                    >
                      <span>🥉</span>
                      <span>1. GỌI GIẢI BA</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => call("awards:callTier", { tier: "second" })}
                      className={`px-3 py-1.5 rounded-lg text-xs font-black uppercase tracking-wider border transition cursor-pointer flex items-center gap-1.5 ${
                        state.awardsState.revealedTiers.includes("second")
                          ? "bg-cyan-600/50 text-cyan-100 border-cyan-400 shadow-[0_0_10px_rgba(6,182,212,0.4)]"
                          : "bg-cyan-900/30 text-cyan-200 border-cyan-500/40 hover:bg-cyan-800/40"
                      }`}
                    >
                      <span>🥈</span>
                      <span>2. GỌI GIẢI NHÌ</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => call("awards:callTier", { tier: "first" })}
                      className={`px-3.5 py-1.5 rounded-lg text-xs font-black uppercase tracking-wider border transition cursor-pointer flex items-center gap-1.5 ${
                        state.awardsState.revealedTiers.includes("first")
                          ? "bg-amber-500 text-slate-950 border-amber-300 shadow-[0_0_15px_rgba(251,191,36,0.6)] ring-2 ring-amber-300"
                          : "bg-amber-600/40 text-amber-100 border-amber-400 hover:bg-amber-500/50 shadow"
                      }`}
                    >
                      <span>🥇</span>
                      <span>3. GỌI QUÁN QUÂN & TRAO VÒNG NGUYỆT QUẾ</span>
                    </button>
                  </div>
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="text-xs font-bold text-slate-400">Góc quay:</span>
                    <button
                      type="button"
                      onClick={() => call("awards:setCamera", { mode: "auto" })}
                      className={`px-2 py-1 rounded text-xs font-bold border transition cursor-pointer ${
                        state.awardsState.cameraMode === "auto"
                          ? "bg-amber-500 text-slate-950 border-amber-400 font-black shadow"
                          : "bg-slate-800/80 text-slate-300 border-white/20 hover:bg-slate-700"
                      }`}
                    >
                      🤖 Tự động
                    </button>
                    <button
                      type="button"
                      onClick={() => call("awards:setCamera", { mode: "mc" })}
                      className={`px-2 py-1 rounded text-xs font-bold border transition cursor-pointer ${
                        state.awardsState.cameraMode === "mc"
                          ? "bg-amber-500 text-slate-950 border-amber-400 font-black shadow"
                          : "bg-slate-800/80 text-slate-300 border-white/20 hover:bg-slate-700"
                      }`}
                    >
                      📹 Zoom Out Bục
                    </button>
                    <button
                      type="button"
                      onClick={() => call("awards:setCamera", { mode: "podium_wide" })}
                      className={`px-2 py-1 rounded text-xs font-bold border transition cursor-pointer ${
                        state.awardsState.cameraMode === "podium_wide"
                          ? "bg-amber-500 text-slate-950 border-amber-400 font-black shadow"
                          : "bg-slate-800/80 text-slate-300 border-white/20 hover:bg-slate-700"
                      }`}
                    >
                      🏟️ Toàn cảnh Bục
                    </button>
                    <button
                      type="button"
                      onClick={() => call("awards:setCamera", { mode: "podium_close" })}
                      className={`px-2 py-1 rounded text-xs font-bold border transition cursor-pointer ${
                        state.awardsState.cameraMode === "podium_close"
                          ? "bg-amber-500 text-slate-950 border-amber-400 font-black shadow"
                          : "bg-slate-800/80 text-slate-300 border-white/20 hover:bg-slate-700"
                      }`}
                    >
                      🎥 Cận Bục
                    </button>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-amber-500/20">
                  <span className="text-[11px] font-bold text-slate-400 mr-1">Gọi từng thí sinh lên bục:</span>
                  {(["third", "second", "first"] as const).flatMap((tierKey) =>
                    (state.awardsState?.tiers[tierKey] ?? []).map((sid) => {
                      const called = state.awardsState?.seatWalkStartedAt?.[sid] != null;
                      const tierBadge = tierKey === "first" ? "🥇" : tierKey === "second" ? "🥈" : "🥉";
                      const sName = state.seats[sid]?.name || `TS ${sid + 1}`;
                      return (
                        <button
                          key={`aw-seat-${sid}`}
                          type="button"
                          onClick={() => call("awards:callSeat", { seatId: sid })}
                          className={`px-2 py-0.5 rounded text-[11px] font-bold border transition cursor-pointer flex items-center gap-1 ${
                            called
                              ? "bg-emerald-600/35 text-emerald-100 border-emerald-400/60"
                              : "bg-slate-800/80 text-slate-200 border-white/15 hover:bg-slate-700"
                          }`}
                        >
                          <span>{tierBadge}</span>
                          <span>{sName}</span>
                          {called && <span className="text-emerald-300">✓</span>}
                        </button>
                      );
                    })
                  )}
                </div>
              </div>
            )}

          </div>

          {/* LOWER DECK: Action Deck (Collapsible 3D Camera Director + Pinned Action Controls) */}
          <div className="pt-1.5 border-t border-violet-500/20 bg-[#090d1e]/95 space-y-1.5">
            {/* ── BÀN ĐẠO DIỄN HÌNH ẢNH TRƯỜNG QUAY 3D & MÀN HÌNH PHẢI (COLLAPSIBLE VISION MIXER) ── */}
            {!expandedCameraMixer ? (
              <div className="rounded-lg border border-cyan-500/25 bg-[#090d1e]/95 px-2 py-1 shadow-md flex items-center justify-between text-[11px] font-bold">
                <div className="flex items-center gap-1.5 min-w-0">
                  <span className="text-xs">🎥</span>
                  <span className="uppercase tracking-wider font-black text-cyan-300 text-[10px]">ĐẠO DIỄN 3D:</span>
                  <span className="text-[10px] px-1.5 py-0.2 rounded font-mono bg-cyan-950/80 text-cyan-300 border border-cyan-700/50 ">
                    {state.studioCameraManual
                      ? `Góc C${state.studioCamera ?? 1}${state.studioCamera === 16 ? " (Màn TS)" : ""}`
                      : state.summaryState?.active
                        ? "Tổng kết"
                        : "🤖 TỰ ĐỘNG"}
                  </span>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => call("studio:camera:auto")}
                    className={`px-1.5 py-0.5 rounded text-[10px] font-black border transition cursor-pointer ${
                      !state.studioCameraManual
                        ? "bg-amber-400 text-slate-950 border-amber-300 shadow-[0_0_8px_#f59e0b]"
                        : "bg-white/5 text-slate-300 border-white/15 hover:bg-white/10"
                    }`}
                    title="Tự động theo diễn biến"
                  >
                    🤖 TỰ ĐỘNG
                  </button>
                  {[
                    { id: 1, short: "C1" },
                    { id: 2, short: "C2" },
                    { id: 5, short: "C5" },
                    { id: 10, short: "C10" },
                  ].map((c) => {
                    const isPinned = state.studioCameraManual && (state.studioCamera ?? 1) === c.id;
                    return (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => call("studio:camera", { cam: c.id })}
                        className={`px-1.5 py-0.5 rounded text-[9.5px] font-bold border cursor-pointer ${
                          isPinned
                            ? "bg-amber-400 text-slate-950 border-amber-300 font-black"
                            : "bg-white/5 hover:bg-white/10 text-slate-300 border-white/10"
                        }`}
                        title={`Góc ${c.short}`}
                      >
                        {c.short}
                      </button>
                    );
                  })}
                  <button
                    type="button"
                    onClick={() => setExpandedCameraMixer(true)}
                    className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-cyan-500/20 text-cyan-200 border border-cyan-400 hover:bg-cyan-500/30 transition cursor-pointer ml-0.5"
                    title="Mở rộng đầy đủ 11 camera và màn hình phải"
                  >
                    Mở rộng ▼
                  </button>
                </div>
              </div>
            ) : (() => {
              const currentEffectiveCam = state.studioCameraManual
                ? (state.studioCamera ?? 1)
                : (state.summaryState?.active
                    ? (state.summaryState.isFullscreen ? 10 : seatToStudioCamera(state.summaryState.orderedSeats[state.summaryState.currentIndex] ?? 0))
                    : 1);
              const currentPtz = state.studioCameraPtz?.[currentEffectiveCam];
              const isCurrentCamPtzActive = Boolean(
                currentPtz && (
                  Math.abs((currentPtz.zoom ?? 1) - 1) > 0.02 ||
                  Math.abs(currentPtz.yaw ?? 0) > 0.02 ||
                  Math.abs(currentPtz.pitch ?? 0) > 0.02 ||
                  Math.abs(currentPtz.panX ?? 0) > 0.02 ||
                  Math.abs(currentPtz.panY ?? 0) > 0.02
                )
              );
              return (
              <div className="rounded-xl border border-cyan-500/30 bg-[#090d1e]/95 p-2 shadow-xl flex flex-col gap-1.5 backdrop-blur-md">
                <div className="flex items-center justify-between text-[11px] font-bold">
                  <div className="flex items-center gap-1.5 text-cyan-300">
                    <span className="text-xs">🎥</span>
                    <span className="uppercase tracking-wider font-black text-white">ĐẠO DIỄN TRƯỜNG QUAY 3D</span>
                    <span className="text-[10px] px-1.5 py-0.2 rounded font-mono bg-cyan-950/80 text-cyan-300 border border-cyan-700/50">
                      {state.studioCameraManual
                        ? `Góc C${state.studioCamera ?? 1}${state.studioCamera === 16 ? " (Màn hình TS)" : ""}`
                        : state.summaryState?.active
                          ? state.summaryState.isFullscreen
                            ? "Tổng kết Toàn cảnh (C10)"
                            : `Tổng kết TS ${(state.summaryState.orderedSeats[state.summaryState.currentIndex] ?? 0) + 1} (C${seatToStudioCamera(state.summaryState.orderedSeats[state.summaryState.currentIndex] ?? 0)})`
                          : "Tự động theo vòng"}
                    </span>
                  </div>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => setShowAuxCams((prev) => !prev)}
                      className={`px-2 py-0.5 rounded text-[10px] font-bold border transition cursor-pointer ${
                        showAuxCams || (state.studioCameraManual && [9, 11, 12, 13, 14].includes(state.studioCamera ?? -1))
                          ? "bg-cyan-500/20 text-cyan-200 border-cyan-400"
                          : "bg-white/5 text-slate-400 border-white/10 hover:text-slate-200"
                      }`}
                      title="Bật/tắt hàng góc quay phụ kỹ thuật"
                    >
                      {showAuxCams ? "Góc phụ ▲" : "Góc phụ ▼"}
                    </button>
                    <button
                      type="button"
                      onClick={() => call("studio:camera:sceneSync")}
                      className={`px-2 py-0.5 rounded text-[10px] font-bold border transition cursor-pointer ${
                        state.studioCameraSceneSync !== false
                          ? "bg-emerald-500/20 text-emerald-200 border-emerald-400"
                          : "bg-white/5 text-slate-400 border-white/10 hover:text-slate-200"
                      }`}
                      title="Gắn cứng bật/tắt đồ hoạ bàn trộn (0ms) theo từng góc cảnh quay (C1/C2/C4/C9 tự ẩn ĐH, C3/C5-8/C10/C15-17 tự hiện)"
                    >
                      {state.studioCameraSceneSync !== false ? "🔗 ĐH gắn cảnh" : "ĐH độc lập"}
                    </button>
                    <button
                      type="button"
                      onClick={() => call("studio:camera:auto")}
                      className={`px-2 py-0.5 rounded text-[10px] font-black border transition cursor-pointer ${
                        !state.studioCameraManual
                          ? "bg-amber-400 text-slate-950 border-amber-300 shadow-[0_0_8px_#f59e0b]"
                          : "bg-white/5 text-slate-300 border-white/15 hover:bg-white/10"
                      }`}
                      title="Kích hoạt tự động chuyển góc quay thông minh theo diễn biến thi đấu"
                    >
                      🤖 TỰ ĐỘNG
                    </button>
                    {/* Nút Đặt lại góc máy (Tự động mờ khi ở vị trí mặc định, sáng rõ khi có xoay/zoom) */}
                    <button
                      type="button"
                      disabled={!isCurrentCamPtzActive}
                      onClick={(e) => call("studio:camera:reset", e.shiftKey ? { all: true } : { cam: currentEffectiveCam })}
                      className={`px-2 py-0.5 rounded text-[10px] font-black border transition flex items-center gap-1 ${
                        isCurrentCamPtzActive
                          ? "bg-amber-400 text-slate-950 border-amber-300 shadow-[0_0_8px_#f59e0b] cursor-pointer animate-pulse"
                          : "bg-white/5 text-slate-500 border-white/5 opacity-35 cursor-not-allowed"
                      }`}
                      title={
                        isCurrentCamPtzActive
                          ? `Đặt lại góc máy C${currentEffectiveCam} về chuẩn (Shift+Click để đặt lại tất cả máy)`
                          : `Máy C${currentEffectiveCam} đang ở góc chuẩn mặc định`
                      }
                    >
                      <span>↺</span>
                      <span>Đặt lại góc</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setExpandedCameraMixer(false)}
                      className="px-2 py-0.5 rounded text-[10px] font-bold bg-cyan-500/20 text-cyan-200 border border-cyan-400 hover:bg-cyan-500/30 transition cursor-pointer ml-1"
                      title="Thu gọn"
                    >
                      Thu gọn ▲
                    </button>
                  </div>
                </div>

                {/* Core Camera Presets Selector */}
                <div className="grid grid-cols-4 sm:grid-cols-6 md:grid-cols-11 gap-1">
                  {[
                    { id: 1, label: "CAM 1: Toàn Cảnh Sân Khấu (FOV 36°)", short: "Toàn Cảnh" },
                    { id: 2, label: "CAM 2: Màn LED & Cổng Lục Giác", short: "Màn LED" },
                    { id: 3, label: "CAM 3: Bục MC Dẫn Chương Trình", short: "Bục MC" },
                    { id: 4, label: "CAM 4: Bục Danh Dự Vòng Nguyệt Quế", short: "V.Quế" },
                    { id: 5, label: "CAM 5: Cận Cảnh TS 1", short: "TS 1" },
                    { id: 6, label: "CAM 6: Cận Cảnh TS 2", short: "TS 2" },
                    { id: 7, label: "CAM 7: Cận Cảnh TS 3", short: "TS 3" },
                    { id: 8, label: "CAM 8: Cận Cảnh TS 4", short: "TS 4" },
                    ...(seats.length > 4
                      ? seats.slice(4).map((s, idx) => ({
                          id: 25 + idx,
                          label: `CAM ${25 + idx}: Cận Cảnh TS ${5 + idx} (${s.name || `TS ${5 + idx}`})`,
                          short: `TS ${5 + idx}`,
                        }))
                      : []),
                    { id: 10, label: "CAM 10: Toàn Cảnh Bục Thí Sinh", short: "Bục TS" },
                    { id: 16, label: "CAM 16: Màn Hình Máy Tính Thí Sinh (Over-the-shoulder)", short: "Màn TS" },
                    { id: 15, label: "CAM 15: Cận Bục Về Đích", short: "Về Đích" },
                  ].map((c) => {
                    const isPinned = state.studioCameraManual && (state.studioCamera ?? 1) === c.id;
                    const summaryTargetCam =
                      state.summaryState?.active && !state.studioCameraManual
                        ? state.summaryState.isFullscreen
                          ? 10
                          : seatToStudioCamera(state.summaryState.orderedSeats[state.summaryState.currentIndex] ?? 0)
                        : null;
                    const isAutoSummaryCam = summaryTargetCam === c.id;
                    return (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => call("studio:camera", { cam: c.id })}
                        title={c.label}
                        className={`py-1 px-0.5 rounded text-[10px] font-bold transition flex flex-col items-center justify-center cursor-pointer border ${
                          isPinned
                            ? "bg-amber-400 text-slate-950 border-amber-300 shadow-[0_0_8px_#f59e0b] font-black"
                            : isAutoSummaryCam
                              ? "bg-cyan-500/25 text-cyan-100 border-cyan-400 shadow-[0_0_8px_rgba(34,211,238,0.45)] font-black"
                              : c.id === 16
                                ? "bg-sky-950/60 hover:bg-sky-900/80 text-sky-200 border-sky-600/40"
                                : "bg-white/5 hover:bg-white/15 text-slate-300 border-white/10 hover:border-cyan-400/40"
                        }`}
                      >
                        <span className="text-[9px] opacity-75 font-mono">C{c.id}</span>
                        <span className="max-w-full text-[10px] leading-tight">{c.short}</span>
                      </button>
                    );
                  })}
                </div>

                {/* Auxiliary / Fixed Scripted Cameras (Collapsible Drawer) */}
                {(showAuxCams || (state.studioCameraManual && [9, 11, 12, 13, 14].includes(state.studioCamera ?? -1))) && (
                  <div className="pt-1 border-t border-cyan-500/20 grid grid-cols-5 gap-1">
                    {[
                      { id: 9, label: "CAM 9: Cẩu Quay Jib Toàn Khán Đài", short: "Cẩu Jib" },
                      { id: 11, label: "CAM 11: Cận Cảnh Cửa Trái Chào Sân", short: "Cửa Trái" },
                      { id: 12, label: "CAM 12: Cận Cảnh Cửa Phải Chào Sân", short: "Cửa Phải" },
                      { id: 13, label: "CAM 13: Bục Giữa Tạo Dáng", short: "Bục Giữa" },
                      { id: 14, label: "CAM 14: Góc Thấp Khởi Động", short: "Góc Thấp" },
                    ].map((c) => {
                      const isPinned = state.studioCameraManual && (state.studioCamera ?? 1) === c.id;
                      return (
                        <button
                          key={c.id}
                          type="button"
                          onClick={() => call("studio:camera", { cam: c.id })}
                          title={c.label}
                          className={`py-0.5 px-0.5 rounded text-[9px] font-semibold transition flex flex-col items-center justify-center cursor-pointer border ${
                            isPinned
                              ? "bg-amber-400 text-slate-950 border-amber-300 shadow-[0_0_8px_#f59e0b] font-black"
                              : "bg-white/5 hover:bg-white/10 text-slate-400 border-white/10 hover:text-slate-200"
                          }`}
                        >
                          <span className="text-[8px] opacity-70 font-mono">C{c.id}</span>
                          <span className="max-w-full leading-tight">{c.short}</span>
                        </button>
                      );
                    })}
                  </div>
                )}

                {/* Right LED Screen Mode Selector */}
                <div className="flex flex-wrap items-center justify-between gap-1.5 pt-1 border-t border-cyan-500/20 text-[11px]">
                  <span className="text-cyan-300 font-bold flex items-center gap-1">
                    <span>🖥️</span>
                    <span>Màn hình phải (Right Screen):</span>
                  </span>
                  <div className="flex flex-wrap items-center gap-1">
                    {[
                      { id: "auto", label: "Tự động" },
                      { id: "roundTitle", label: "Tên phần thi" },
                      { id: "logo", label: "Logo Olympia" },
                      { id: "question", label: "Câu hỏi" },
                      { id: "scoreboard", label: "Bảng điểm" },
                      { id: "roundGraphics", label: "Đồ hoạ phần thi" },
                      { id: "camera", label: "Camera" },
                    ].map((m) => {
                      const active = (state.rightScreenMode || "auto") === m.id;
                      return (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => call("rightScreen:setMode", { mode: m.id })}
                          className={`px-1.5 py-0.5 rounded text-[10px] font-bold border transition cursor-pointer ${
                            active
                              ? "bg-cyan-500 text-slate-950 border-cyan-300 shadow-[0_0_8px_rgba(0,240,255,0.6)] font-black"
                              : "bg-white/5 text-slate-300 border-white/10 hover:bg-white/10"
                          }`}
                        >
                          {m.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            );
          })()}

            {/* ROUND-SPECIFIC CONTROL DECK */}
            <div className="rounded-xl border border-violet-500/15 bg-gradient-to-b from-[#1a0d3f]/60 to-[#0f0728]/80 p-2 sm:p-2.5 shadow-xl backdrop-blur-sm">
              {isIntroStage && (
                <div className="py-5 px-4 max-w-3xl mx-auto space-y-4 text-center animate-fade-in">
                  <div className="inline-flex items-center gap-2 px-4 py-1.5 rounded-full bg-amber-500/20 border border-amber-400/50 text-amber-300 text-xs sm:text-sm font-black uppercase tracking-wider">
                    <span>🎬</span>
                    <span>ĐANG Ở PHẦN KHAI MẠC &amp; GIỚI THIỆU TRẬN ĐẤU</span>
                  </div>
                  <p className="text-xs sm:text-sm text-slate-300 max-w-xl mx-auto">
                    Hệ thống đang phát hoạt cảnh mở đầu trên màn hình chiếu. Bạn có thể bấm giới thiệu từng thí sinh hoặc chủ động bấm vào vòng <b>Khởi Động</b> khi MC đã dẫn xong.
                  </p>
                  <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
                    {state.entranceState?.active ? (
                      <>
                        {(() => {
                          const curIdx = state.entranceState.currentSeatIdx ?? 0;
                          const totalSeats = state.seats.length || 4;
                          const isLastSeat = curIdx >= totalSeats - 1;

                          if (!isLastSeat) {
                            return (
                              <button
                                type="button"
                                onClick={() => call("entrance:next")}
                                className="px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-black text-xs sm:text-sm shadow-lg cursor-pointer transition flex items-center gap-1.5"
                              >
                                <span>⏭️</span>
                                <span>Thí sinh tiếp theo ({curIdx + 2}/{totalSeats})</span>
                              </button>
                            );
                          } else {
                            return (
                              <div className="px-4 py-2 rounded-xl bg-emerald-950/60 border border-emerald-400/50 text-emerald-200 text-xs sm:text-sm font-black flex items-center gap-2 shadow-inner">
                                <span>✅</span>
                                <span>Đã giới thiệu xong toàn bộ ({totalSeats}/{totalSeats}) thí sinh</span>
                              </div>
                            );
                          }
                        })()}
                        <button
                          type="button"
                          onClick={() => call("entrance:skip")}
                          className="px-4 py-2.5 rounded-xl bg-rose-600/80 hover:bg-rose-500 text-white font-bold text-xs sm:text-sm shadow cursor-pointer transition flex items-center gap-1.5"
                        >
                          <span>⏹</span>
                          <span>Kết thúc màn chào thí sinh</span>
                        </button>
                      </>
                    ) : state.entranceCompleted ? (
                      <div className="px-4 py-2 rounded-xl bg-emerald-950/60 border border-emerald-400/50 text-emerald-200 text-xs sm:text-sm font-black flex items-center gap-2 shadow-inner">
                        <span>✅</span>
                        <span>Đã giới thiệu xong ({state.seats.length || 4}/{state.seats.length || 4}) thí sinh — Sẵn sàng vào thi</span>
                      </div>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() => call("entrance:start")}
                          className="px-5 py-2.5 rounded-xl bg-sky-600 hover:bg-sky-500 text-white font-black text-xs sm:text-sm shadow-lg cursor-pointer transition flex items-center gap-2"
                        >
                          <span>👥</span>
                          <span>Chào &amp; Giới thiệu Thí sinh</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => call("intro:start")}
                          className="px-5 py-2.5 rounded-xl bg-amber-600 hover:bg-amber-500 text-white font-black text-xs sm:text-sm shadow-lg cursor-pointer transition flex items-center gap-2"
                          title="Kích hoạt lại hoạt cảnh mở đầu 12s của 2 MC Khánh Vy & Ngọc Huy"
                        >
                          <span>🎬</span>
                          <span>Hoạt cảnh MC (12s)</span>
                        </button>
                      </>
                    )}

                    <button
                      type="button"
                      onClick={() => call("round:force", { round: "khoiDong" })}
                      className="px-6 py-2.5 rounded-xl bg-gradient-to-r from-amber-500 via-orange-500 to-red-600 hover:from-amber-400 hover:to-red-500 text-white font-black text-xs sm:text-sm shadow-xl cursor-pointer transition flex items-center gap-2"
                    >
                      <span>⭐</span>
                      <span>Vào Vòng KHỞI ĐỘNG</span>
                    </button>
                  </div>
                </div>
              )}
              {/* Round Intro Active Indicator & Skip Button */}
              {Boolean(state.banner) && (
                <div className="bg-gradient-to-r from-amber-950/80 via-orange-950/80 to-amber-950/80 border-2 border-amber-400/60 rounded-2xl p-3 shadow-[0_0_25px_rgba(251,191,36,0.25)] flex items-center justify-between gap-3 animate-fade-in mb-3">
                  <div className="flex items-center gap-2.5">
                    <span className="text-xl animate-pulse">🎬</span>
                    <div>
                      <div className="text-xs font-black uppercase text-amber-300 tracking-wider">
                        Đang phát Intro 3D: {state.banner}
                      </div>
                      <div className="text-[10px] text-amber-200/70 font-mono">
                        Video WebM 7.66s &amp; section_intro.mp3 đang phát trên màn hình chiếu
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => call("banner:skip")}
                    className="px-4 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-black text-xs shadow-lg transition cursor-pointer flex items-center gap-1.5 shrink-0"
                    title="Bỏ qua video intro và vào ngay phần thi"
                  >
                    <span>Bỏ qua Intro</span>
                    <span>⏭</span>
                  </button>
                </div>
              )}

              {!isIntroStage && curRound === "khoiDong" && (
                <KhoiDongDeck
                  state={state}
                  call={call}
                  serverNow={serverNow}
                />
              )}
              {curRound === "vcnv" && <VcnvDeck state={state} call={call} seats={seats} />}
              {curRound === "tangToc" && <TangTocDeck state={state} call={call} />}
              {curRound === "veDich" && (
                <VeDichDeck
                  state={state}
                  call={call}
                />
              )}
              {curRound === "cauHoiPhu" && <CauHoiPhuDeck state={state} call={call} seats={seats} />}
              {!curRound && (
                <div className="py-4 px-3 max-w-4xl mx-auto space-y-4 animate-fade-in">
                  {/* Top Join & QR Banner */}
                  <div className="p-4 sm:p-5 rounded-2xl bg-gradient-to-br from-violet-950/60 via-slate-900/80 to-blue-950/60 border border-violet-500/30 shadow-2xl backdrop-blur-md flex flex-col md:flex-row items-center justify-between gap-4">
                    {/* Left Info */}
                    <div className="space-y-2 text-center md:text-left flex-1 min-w-0">
                      <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-violet-500/20 border border-violet-400/40 text-violet-300 text-xs font-bold uppercase tracking-wider">
                        <span>🏔️</span>
                        <span>Sảnh Chờ Thi Đấu Olympia</span>
                      </div>
                      <div className="space-y-1">
                        <div className="text-xs text-slate-400 uppercase font-bold tracking-wider">Mã PIN Tham Gia Phòng:</div>
                        <div className="flex items-center justify-center md:justify-start gap-2">
                          <span
                            onClick={() => {
                              if (navigator?.clipboard?.writeText) {
                                navigator.clipboard.writeText(code);
                                setCopiedPin(true);
                                setTimeout(() => setCopiedPin(false), 2000);
                              }
                            }}
                            className="font-mono text-3xl sm:text-4xl font-black text-transparent bg-clip-text bg-gradient-to-r from-amber-300 via-yellow-400 to-amber-200 tracking-widest cursor-pointer hover:scale-105 transition"
                            title="Nhấp để sao chép mã PIN"
                          >
                            {code}
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              if (navigator?.clipboard?.writeText) {
                                navigator.clipboard.writeText(code);
                                setCopiedPin(true);
                                setTimeout(() => setCopiedPin(false), 2000);
                              }
                            }}
                            className="px-2 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-xs text-amber-300 font-bold border border-amber-400/30 cursor-pointer"
                          >
                            {copiedPin ? "✓ Đã chép PIN!" : "📋 Chép PIN"}
                          </button>
                        </div>
                      </div>
                      <div className="text-xs text-slate-300 flex items-center justify-center md:justify-start gap-2 flex-wrap">
                        <span className="text-slate-400">Link thí sinh:</span>
                        <code className="text-cyan-300 font-mono text-[11px] bg-black/40 px-2 py-0.5 rounded border border-cyan-500/30 max-w-[260px] sm:max-w-xs">
                          {typeof window !== "undefined" ? `${window.location.origin}/olympia/play/${code}` : `/olympia/play/${code}`}
                        </code>
                        <button
                          type="button"
                          onClick={() => {
                            const url = typeof window !== "undefined" ? `${window.location.origin}/olympia/play/${code}` : "";
                            if (url && navigator?.clipboard?.writeText) {
                              navigator.clipboard.writeText(url);
                              setCopiedLink(true);
                              setTimeout(() => setCopiedLink(false), 2000);
                            }
                          }}
                          className="px-2 py-0.5 rounded bg-cyan-500/20 hover:bg-cyan-500/30 text-cyan-300 text-[11px] font-bold border border-cyan-400/40 cursor-pointer"
                        >
                          {copiedLink ? "✓ Đã chép link!" : "📋 Chép Link"}
                        </button>
                      </div>
                      <div className="pt-1 flex items-center justify-center md:justify-start gap-2 flex-wrap">
                        <button
                          type="button"
                          onClick={() => setShowQrModal(true)}
                          className="px-3 py-1.5 rounded-xl bg-gradient-to-r from-cyan-600 to-blue-600 hover:from-cyan-500 hover:to-blue-500 text-white font-black text-xs shadow-lg shadow-cyan-900/40 flex items-center gap-1.5 cursor-pointer transition active:scale-95"
                        >
                          <span>📱</span>
                          <span>Phóng to Mã QR Toàn Màn Hình</span>
                        </button>

                        {/* Setting Câu hỏi phụ: 3 câu vs Không giới hạn (độc lập mùa thi) */}
                        <div
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-xl bg-amber-950/50 border border-amber-400/35"
                          title="Cài đặt số câu tối đa cho vòng Câu hỏi phụ (độc lập với mùa thi; không giới hạn áp dụng từ O27)"
                        >
                          <span className="text-[11px] font-bold text-amber-300 mr-0.5">❓ CHP:</span>
                          <button
                            type="button"
                            onClick={() => call("system:setChpLimit", { limit: 3 })}
                            className={`px-2 py-0.5 rounded-lg text-[11px] font-black transition cursor-pointer ${
                              state.chpQuestionLimit !== "unlimited"
                                ? "bg-amber-400 text-slate-950 shadow"
                                : "bg-white/5 text-slate-300 hover:bg-white/10"
                            }`}
                          >
                            3 câu
                          </button>
                          <button
                            type="button"
                            onClick={() => call("system:setChpLimit", { limit: "unlimited" })}
                            className={`px-2 py-0.5 rounded-lg text-[11px] font-black transition cursor-pointer ${
                              state.chpQuestionLimit === "unlimited"
                                ? "bg-cyan-400 text-slate-950 shadow"
                                : "bg-white/5 text-slate-300 hover:bg-white/10"
                            }`}
                          >
                            ∞ Không giới hạn
                          </button>
                        </div>

                        {state.rulesetId === "O22" && (
                          <div
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-xl bg-amber-950/50 border border-amber-400/45"
                            title="Chọn Quý / Luật Olympia 22 áp dụng cho toàn cuộc thi (Khởi Động + Về Đích)"
                          >
                            <span className="text-[11px] font-bold text-amber-300 mr-0.5">⚡ Quý O22:</span>
                            {([
                              { q: 1 as O22Quarter, label: "Q1 (30s · 20/40đ)" },
                              { q: 2 as O22Quarter, label: "Q2 (60s · 20/30đ)" },
                              { q: 3 as O22Quarter, label: "Q3-CKN (-5đ)" },
                            ]).map((opt) => (
                              <button
                                key={opt.q}
                                type="button"
                                onClick={() => {
                                  setO22Quarter(opt.q);
                                  call("system:setO22Quarter", { quarter: opt.q });
                                }}
                                className={`px-2 py-0.5 rounded-lg text-[11px] font-black transition cursor-pointer ${
                                  (state.o22Quarter ?? o22Quarter) === opt.q
                                    ? "bg-amber-400 text-slate-950 shadow"
                                    : "bg-white/5 text-slate-300 hover:bg-white/10"
                                }`}
                              >
                                {opt.label}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Right: QR Code Preview */}
                    {lobbyQrDataUrl && (
                      <div
                        onClick={() => setShowQrModal(true)}
                        className="p-2.5 bg-white rounded-2xl shadow-xl cursor-pointer hover:scale-105 transition shrink-0 group relative"
                        title="Nhấp để phóng to toàn màn hình"
                      >
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={lobbyQrDataUrl}
                          alt={`QR ${code}`}
                          className="w-28 h-28 sm:w-32 sm:h-32 rounded-lg block"
                        />
                        <div className="absolute inset-0 bg-black/60 rounded-2xl opacity-0 group-hover:opacity-100 transition flex items-center justify-center text-white text-xs font-bold">
                          🔍 Phóng to
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Contestant List & Kick Guidance */}
                  <div className="space-y-2">
                    <div className="flex items-center justify-between text-xs font-bold text-slate-300 px-1">
                      <span className="flex items-center gap-2">
                        <span>👥 DANH SÁCH THÍ SINH VÀO PHÒNG:</span>
                        <span className="px-2 py-0.5 rounded-full bg-cyan-500/20 text-cyan-300 border border-cyan-500/30">
                          {state.seats.filter((s) => s.name && s.approved !== false).length}/{state.seats.length} Đã duyệt
                        </span>
                      </span>
                      <span className="text-[11px] text-cyan-300 font-semibold">
                        * Duyệt thí sinh và hoán đổi vị trí trước khi bắt đầu
                      </span>
                    </div>

                    {/* Pending Join Requests Alert */}
                    {state.joinRequests && state.joinRequests.length > 0 && (
                      <div className="p-3.5 rounded-2xl bg-amber-500/15 border border-amber-400/50 shadow-xl space-y-2.5 animate-fade-in">
                        <div className="flex items-center justify-between text-xs font-black text-amber-300 uppercase tracking-wider">
                          <span className="flex items-center gap-1.5">
                            <span className="animate-pulse">⏳</span>
                            <span>Yêu cầu tham gia chờ Host phê duyệt ({state.joinRequests.length})</span>
                          </span>
                          <span className="text-[10px] text-amber-200/80 font-normal">Chỉ thí sinh được duyệt mới được tham gia thi đấu</span>
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          {state.joinRequests.map((req) => (
                            <div
                              key={req.id}
                              className="p-2.5 rounded-xl bg-slate-900/95 border border-amber-400/40 flex items-center justify-between gap-2 shadow-md"
                            >
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5">
                                  <span className="w-5 h-5 rounded-md text-[10px] font-black bg-cyan-500/20 text-cyan-300 border border-cyan-400/30 flex items-center justify-center shrink-0">
                                    {req.seatId + 1}
                                  </span>
                                  <span className="font-bold text-xs text-white ">{req.name}</span>
                                </div>
                                {req.school && <div className="text-[10px] text-slate-400 mt-0.5">{req.school}</div>}
                              </div>
                              <div className="flex items-center gap-1.5 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => call("seat:approve", { requestId: req.id, seatId: req.seatId })}
                                  className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs shadow transition active:scale-95 cursor-pointer"
                                  title="Phê duyệt thí sinh vào vị trí này"
                                >
                                  ✓ Duyệt
                                </button>
                                <button
                                  type="button"
                                  onClick={() => call("seat:reject", { requestId: req.id, seatId: req.seatId })}
                                  className="px-2.5 py-1 rounded-lg bg-rose-600/80 hover:bg-rose-600 text-white font-bold text-xs shadow transition active:scale-95 cursor-pointer"
                                  title="Từ chối yêu cầu tham gia"
                                >
                                  ✕ Từ chối
                                </button>
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* Swap mode indicator */}
                    {swapSourceSeat !== null && (
                      <div className="p-2 rounded-xl bg-amber-500/20 border border-amber-400 text-amber-200 text-xs font-bold flex items-center justify-between animate-pulse">
                        <span>⇄ Đang chọn hoán đổi với ghế #{swapSourceSeat + 1}. Nhấp vào ghế thứ hai để hoàn tất!</span>
                        <button
                          type="button"
                          onClick={() => setSwapSourceSeat(null)}
                          className="px-2 py-0.5 rounded bg-black/40 hover:bg-black/60 text-white text-[10px] border border-white/20"
                        >
                          Hủy bỏ
                        </button>
                      </div>
                    )}

                    <div className="flex flex-col gap-1 w-full">
                      {state.seats.map((s, idx) => {
                        const isPending = Boolean(s.name && s.approved === false);
                        const isApproved = Boolean(s.name && s.approved !== false);
                        const isSwapSelected = swapSourceSeat === s.id;

                        return (
                          <div
                            key={s.id}
                            className={`w-full rounded-lg sm:rounded-xl border px-2 sm:px-2.5 py-1 transition flex items-center justify-between gap-1.5 sm:gap-2 relative overflow-hidden shadow-sm min-h-[32px] sm:min-h-[36px] ${
                              isSwapSelected
                                ? "bg-amber-500/20 border-amber-400 ring-2 ring-amber-400/50 shadow-xl"
                                : isApproved
                                ? "bg-slate-900/90 border-cyan-500/35 shadow-md shadow-cyan-950/30"
                                : isPending
                                ? "bg-amber-950/40 border-amber-500/50 border-dashed"
                                : "bg-white/[0.02] border-white/10 border-dashed"
                            }`}
                            style={{
                              borderLeft: `4px solid ${SEAT_COLORS[idx % SEAT_COLORS.length] || "#00e5ff"}`
                            }}
                          >
                            {/* Left: Compact Seat Number Badge & Candidate details (Horizontally condensed, no ellipsis) */}
                            <div className="flex items-center gap-1.5 sm:gap-2 min-w-0 flex-1 overflow-hidden">
                              <div
                                className="w-5 h-5 sm:w-5.5 sm:h-5.5 rounded-md font-black text-[10px] sm:text-[11px] shrink-0 flex items-center justify-center shadow-sm select-none"
                                style={{
                                  backgroundColor: `${SEAT_COLORS[idx % SEAT_COLORS.length] || "#00e5ff"}22`,
                                  border: `1.5px solid ${SEAT_COLORS[idx % SEAT_COLORS.length] || "#00e5ff"}`,
                                  color: SEAT_COLORS[idx % SEAT_COLORS.length] || "#ffffff",
                                }}
                                title={`Ghế ${idx + 1}`}
                              >
                                {idx + 1}
                              </div>

                              {s.name ? (
                                <div className="min-w-0 flex-1 flex items-center gap-1.5 sm:gap-2 overflow-hidden">
                                  <span
                                    className="font-black text-xs sm:text-[13px] text-white tracking-tighter whitespace-nowrap overflow-hidden inline-block shrink-0"
                                    style={{
                                      fontStretch: "condensed",
                                      letterSpacing: "-0.035em",
                                      transform: "scaleX(0.96)",
                                      transformOrigin: "left center",
                                    }}
                                    title={s.name}
                                  >
                                    {s.name}
                                  </span>
                                  {s.school && (
                                    <span
                                      className="text-[10px] sm:text-[10.5px] text-slate-400 whitespace-nowrap overflow-hidden inline-block opacity-80 shrink min-w-0"
                                      style={{
                                        fontStretch: "condensed",
                                        letterSpacing: "-0.025em",
                                      }}
                                      title={s.school}
                                    >
                                      • {s.school}
                                    </span>
                                  )}
                                </div>
                              ) : (
                                <span className="text-[11px] sm:text-xs text-slate-500 italic whitespace-nowrap overflow-hidden">
                                  ⚪ Ghế trống — Chờ thí sinh vào phòng
                                </span>
                              )}
                            </div>

                            {/* Middle & Right: Status Badges & Action Buttons */}
                            <div className="flex items-center justify-end gap-1.5 shrink-0">
                              {s.name ? (
                                <>
                                  <div className="flex items-center gap-1.5 shrink-0">
                                    <span className={`text-[9.5px] sm:text-[10px] font-mono shrink-0 ${s.connected ? "text-emerald-400 font-bold" : "text-slate-500"}`}>
                                      {s.connected ? "🟢 Online" : "🔴 Offline"}
                                    </span>
                                    {isApproved && (
                                      <span className="text-[9px] sm:text-[9.5px] px-1.5 py-0.2 rounded bg-emerald-500/20 text-emerald-300 font-bold border border-emerald-400/30 whitespace-nowrap">
                                        ✓ ĐÃ DUYỆT
                                      </span>
                                    )}
                                    {isPending && (
                                      <span className="text-[9px] sm:text-[9.5px] px-1.5 py-0.2 rounded bg-amber-500/20 text-amber-300 font-bold border border-amber-400/30 whitespace-nowrap">
                                        ⏳ CHỜ DUYỆT
                                      </span>
                                    )}
                                  </div>

                                  <div className="flex items-center gap-1 shrink-0">
                                    {s.name && (() => {
                                      const effG = s.gender ?? (s.id % 2 === 0 ? "female" : "male");
                                      return (
                                        <button
                                          type="button"
                                          onClick={() => call("seat:setGender", { seat: s.id, gender: effG === "female" ? "male" : "female" })}
                                          className={`py-0.5 px-1.5 rounded-md text-[10px] font-bold border transition cursor-pointer whitespace-nowrap ${
                                            effG === "female"
                                              ? "bg-pink-500/20 border-pink-400/40 text-pink-200 hover:bg-pink-500/35"
                                              : "bg-sky-500/20 border-sky-400/40 text-sky-200 hover:bg-sky-500/35"
                                          }`}
                                          title="Đổi mẫu nhân vật 3D (Nam / Nữ)"
                                        >
                                          {effG === "female" ? "♀ Nữ" : "♂ Nam"}
                                        </button>
                                      );
                                    })()}
                                    <button
                                      type="button"
                                      onClick={() => {
                                        if (swapSourceSeat === null) {
                                          setSwapSourceSeat(s.id);
                                        } else if (swapSourceSeat === s.id) {
                                          setSwapSourceSeat(null);
                                        } else {
                                          call("seat:swap", { seatA: swapSourceSeat, seatB: s.id });
                                          setSwapSourceSeat(null);
                                        }
                                      }}
                                      className={`py-0.5 px-1.5 sm:px-2 rounded-md text-[10.5px] sm:text-[11px] font-bold border transition cursor-pointer text-center whitespace-nowrap ${
                                        isSwapSelected
                                          ? "bg-amber-500 text-slate-950 border-amber-400 font-black animate-pulse"
                                          : "bg-white/5 hover:bg-white/15 text-cyan-300 border-white/15"
                                      }`}
                                      title="Đổi vị trí thí sinh này với vị trí khác"
                                    >
                                      {isSwapSelected ? "Đang chọn..." : "⇄ Đổi"}
                                    </button>
                                    {isPending && (
                                      <button
                                        type="button"
                                        onClick={() => call("seat:approve", { seatId: s.id })}
                                        className="px-2 py-0.5 rounded-md text-[10.5px] sm:text-[11px] font-bold bg-emerald-600 hover:bg-emerald-500 text-white shadow transition cursor-pointer whitespace-nowrap"
                                        title="Duyệt thí sinh này"
                                      >
                                        ✓ Duyệt
                                      </button>
                                    )}
                                    <button
                                      type="button"
                                      onClick={() => setKickCandidate(s)}
                                      className="px-1.5 py-0.5 rounded-md text-[11px] sm:text-xs font-bold bg-rose-500/10 hover:bg-rose-500/25 text-rose-300 border border-rose-500/30 transition cursor-pointer"
                                      title="Hủy thí sinh khỏi vị trí này"
                                    >
                                      ✕
                                    </button>
                                  </div>
                                </>
                              ) : (
                                <div className="flex items-center gap-2">
                                  {swapSourceSeat !== null ? (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        call("seat:swap", { seatA: swapSourceSeat, seatB: s.id });
                                        setSwapSourceSeat(null);
                                      }}
                                      className="py-0.5 px-2.5 rounded-lg bg-amber-500/20 hover:bg-amber-500/40 border border-amber-400/60 text-amber-200 font-bold text-xs transition cursor-pointer text-center animate-pulse"
                                    >
                                      Chuyển tới đây ➔
                                    </button>
                                  ) : (
                                    <span className="text-[10px] sm:text-[11px] text-slate-500">Chờ người tham gia</span>
                                  )}
                                </div>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* Start Match CTA */}
                  <div className="pt-2 text-center">
                    <button
                      type="button"
                      onClick={handleStartMatch}
                      className="px-8 py-3 rounded-2xl bg-gradient-to-r from-amber-500 via-red-500 to-violet-600 hover:from-amber-400 hover:to-violet-500 text-white font-black text-sm shadow-xl shadow-amber-500/30 cursor-pointer animate-pulse transition transform hover:scale-105 active:scale-95"
                    >
                      ▶ BẮT ĐẦU TRẬN ĐẤU OLYMPIA
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </main>

        {/* 3. RIGHT SIDEBAR: Hotkeys & State Dashboard (Collapsible) */}
        {rightSidebarOpen && (
          <aside className="w-44 bg-black/20 border-l border-violet-500/15 p-2 flex flex-col justify-between shrink-0 space-y-2 animate-fade-in">
            {/* Box 1: Phím Tắt */}
            <div className="space-y-1">
              <div className="text-[11px] font-bold text-slate-400 uppercase tracking-wider flex items-center justify-between">
                <span className="flex items-center gap-1">
                  <span>⌨️</span>
                  <span>Phím Tắt</span>
                </span>
                <button
                  type="button"
                  onClick={() => setRightSidebarOpen(false)}
                  className="text-slate-400 hover:text-white"
                  title="Thu gọn"
                >
                  ✕
                </button>
              </div>
              <div className="bg-violet-900/20 rounded-lg p-1.5 border border-violet-500/10 space-y-0.5 text-[10px]">
                <HotkeyRow keyName="T" desc="Play/Pause" color="text-purple-400" />
                <HotkeyRow keyName="Enter" desc="Đúng ✔" color="text-emerald-400" />
                <HotkeyRow keyName="Bksp" desc="Sai ✘" color="text-rose-400" />
                <HotkeyRow keyName="W" desc="Nền chờ" color="text-amber-400" />
                <HotkeyRow keyName="R" desc="Lật đáp án" color="text-sky-400" />
                <HotkeyRow keyName="C" desc="Toggle chuông" color="text-yellow-400" />
                <HotkeyRow keyName="S" desc="Ngôi sao Hy vọng" color="text-yellow-300" />
                <HotkeyRow keyName="B" desc="Bảng điểm" color="text-sky-300" />
                <HotkeyRow keyName="N" desc="Câu tiếp" color="text-cyan-300" />
              </div>
            </div>

            {/* Box 2: Trạng Thái */}
            <div className="space-y-1">
              <div className="text-[11px] font-bold text-slate-400 uppercase tracking-wider flex items-center gap-1">
                <span>📶</span>
                <span>Trạng Thái</span>
              </div>
              <div className="bg-violet-900/20 rounded-lg p-2 border border-violet-500/10 space-y-1 text-[11px]">
                <div className="flex justify-between">
                  <span className="text-slate-400">Round:</span>
                  <b className="text-sky-300 ">{curRound || "lobby"}</b>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-400">Timer:</span>
                  <b className="font-mono text-cyan-300"><ActiveTimerBadge timer={activeTimer} serverNow={serverNow} /></b>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-400">Buzzer:</span>
                  <b className={buzzerActive ? "text-emerald-400" : "text-slate-400"}>
                    {buzzerActive ? "🔔 Mở" : "🔒 Khóa"}
                  </b>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-400">Buzzed:</span>
                  <b className="text-yellow-300 ">{buzzedNameText}</b>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-400">Clients:</span>
                  <b className="text-slate-200">{seats.length}</b>
                </div>

                <button
                  type="button"
                  onClick={() => setShowScoreModal(true)}
                  className="w-full mt-1.5 py-1 rounded bg-white/10 hover:bg-white/20 text-[11px] font-bold text-amber-300 border border-amber-400/20 cursor-pointer flex items-center justify-center gap-1"
                >
                  <span>✏</span>
                  <span>Chỉnh Điểm</span>
                </button>
              </div>
            </div>
          </aside>
        )}
      </div>

      {/* ── BOTTOM BAR: CONTESTANT CARDS RESPONSIVE (2 ROWS x 4 COLUMNS / MIN 160PX) ── */}
      <footer className="border-t border-violet-500/15 bg-black/25 px-2 py-1 shrink-0 max-h-[135px] overflow-y-auto">
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-1">
          {state.seats.map((s, idx) => {
            const isEditing = editingSeatId === s.id;
            return (
              <div
                key={s.id}
                className="min-w-0 rounded-lg border border-cyan-500/25 bg-slate-900/95 px-1.5 py-1 flex flex-col justify-between gap-1 relative overflow-hidden shadow"
                style={{ borderLeft: `3.5px solid ${SEAT_COLORS[idx % SEAT_COLORS.length] || "#00e5ff"}` }}
              >
                {/* DÒNG TRÊN: Tên thí sinh (nếu tên dài thu nhỏ chiều ngang, giữ nguyên chiều dọc) */}
                <div className="w-full flex items-center justify-between gap-1 min-w-0">
                  {s.name ? (
                    isEditing ? (
                      <input
                        type="text"
                        defaultValue={s.name}
                        autoFocus
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            const val = (e.target as HTMLInputElement).value.trim();
                            if (val && val !== s.name) call("seat:rename", { seat: s.id, name: val, school: s.school });
                            setEditingSeatId(null);
                          } else if (e.key === "Escape") {
                            setEditingSeatId(null);
                          }
                        }}
                        onBlur={(e) => {
                          const val = e.target.value.trim();
                          if (val && val !== s.name) call("seat:rename", { seat: s.id, name: val, school: s.school });
                          setEditingSeatId(null);
                        }}
                        className="text-xs font-black text-slate-100 bg-black/50 border border-cyan-400 rounded px-1 py-0.5 focus:outline-none w-full"
                      />
                    ) : (
                      <div className="flex items-center gap-0.5 min-w-0 flex-1 group/name">
                        <button
                          type="button"
                          onClick={() => setKickCandidate(s)}
                          className="text-[11px] font-black text-slate-100 hover:text-rose-300 hover:bg-rose-500/20 px-0.5 py-0.5 rounded transition flex items-center gap-1 text-left cursor-pointer group-hover/name:border group-hover/name:border-rose-500/30 flex-1 min-w-0 overflow-hidden"
                          title="Nhấp vào tên để kick thí sinh khỏi phòng"
                        >
                          <span className={s.connected ? "text-emerald-400 text-[9px] shrink-0" : "text-slate-500 text-[9px] shrink-0"}>●</span>
                          <BoundedName name={s.name} />
                          <span className="hidden group-hover/name:inline text-[10px] text-rose-400 transition shrink-0">🚫</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingSeatId(s.id)}
                          className="text-[9px] text-slate-500 hover:text-amber-300 opacity-50 hover:opacity-100 transition shrink-0 p-0.5"
                          title="Đổi tên"
                        >
                          ✏️
                        </button>
                        {(() => {
                          const effG = s.gender ?? (s.id % 2 === 0 ? "female" : "male");
                          return (
                            <button
                              type="button"
                              onClick={() => call("seat:setGender", { seat: s.id, gender: effG === "female" ? "male" : "female" })}
                              className={`text-[9px] font-black px-1 py-0.5 rounded border transition shrink-0 cursor-pointer leading-none ${
                                effG === "female"
                                  ? "bg-pink-500/20 border-pink-400/50 text-pink-200 hover:bg-pink-500/35"
                                  : "bg-sky-500/20 border-sky-400/50 text-sky-200 hover:bg-sky-500/35"
                              }`}
                              title="Chuyển giới tính mẫu 3D (Nam/Nữ)"
                            >
                              {effG === "female" ? "♀Nữ" : "♂Nam"}
                            </button>
                          );
                        })()}
                      </div>
                    )
                  ) : (
                    <div className="text-xs font-semibold text-slate-500 italic flex items-center gap-1">
                      <span>Ghế {idx + 1} (Trống)</span>
                      <button
                        type="button"
                        onClick={() => setEditingSeatId(s.id)}
                        className="text-[10px] text-cyan-400 hover:underline not-italic cursor-pointer"
                      >
                        + gán tên
                      </button>
                    </div>
                  )}
                </div>

                {/* DÒNG DƯỚI: Ô gõ điểm, nút cộng, trừ rộng rãi, dễ bấm */}
                <div className="w-full flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => call("score:adjust", { seat: s.id, delta: -10 })}
                    className="w-9 h-6 sm:w-10 sm:h-6.5 rounded bg-rose-500/25 border border-rose-500/40 hover:bg-rose-500/40 text-rose-300 text-xs sm:text-sm font-black cursor-pointer flex items-center justify-center transition shrink-0"
                    title="Trừ 10 điểm"
                  >
                    -
                  </button>
                  <input
                    type="number"
                    defaultValue={s.score}
                    key={`host_score_${s.id}_${s.score}`}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        (e.target as HTMLInputElement).blur();
                      }
                    }}
                    onBlur={(e) => {
                      const val = parseInt(e.target.value, 10);
                      if (!isNaN(val) && val !== s.score) {
                        call("score:set", { seat: s.id, score: val });
                      }
                    }}
                    className="flex-1 min-w-[45px] h-6 sm:h-6.5 px-1.5 rounded bg-black/60 border border-amber-400/40 text-amber-300 text-center text-xs sm:text-sm font-black leading-tight focus:outline-none focus:border-amber-400 shadow-inner"
                    title="Gõ điểm trực tiếp (Enter để lưu)"
                  />
                  <button
                    type="button"
                    onClick={() => call("score:adjust", { seat: s.id, delta: 10 })}
                    className="w-9 h-6 sm:w-10 sm:h-6.5 rounded bg-emerald-500/25 border border-emerald-500/40 hover:bg-emerald-500/40 text-emerald-300 text-xs sm:text-sm font-black cursor-pointer flex items-center justify-center transition shrink-0"
                    title="Cộng 10 điểm"
                  >
                    +
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </footer>

      {/* Manual Score Adjust Modal */}
      {showScoreModal && (
        <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4">
          <div className="rounded-2xl border border-white/20 bg-slate-900 p-5 w-full max-w-md space-y-4">
            <h3 className="text-base font-bold text-amber-300">✏ Chỉnh Điểm Thí Sinh</h3>
            <div className="space-y-2">
              <label className="text-xs text-slate-400">Chọn Thí sinh:</label>
              <select
                className="w-full rounded-lg bg-black/50 border border-white/20 p-2 text-sm text-white"
                value={manualSeat}
                onChange={(e) => setManualSeat(Number(e.target.value))}
              >
                {seats.map((s) => (
                  <option key={s.id} value={s.id}>{s.name} ({s.score}đ)</option>
                ))}
              </select>
            </div>
            <div className="space-y-2">
              <label className="text-xs text-slate-400">Số điểm thay đổi (+ hoặc -):</label>
              <input
                type="number"
                step="5"
                className="w-full rounded-lg bg-black/50 border border-white/20 p-2 text-sm text-white font-mono"
                value={manualDelta}
                onChange={(e) => setManualDelta(Number(e.target.value))}
              />
            </div>
            <div className="flex gap-2 justify-end pt-2">
              <button
                type="button"
                onClick={() => setShowScoreModal(false)}
                className="px-3 py-1.5 rounded-lg bg-white/10 text-slate-300 text-xs font-bold"
              >
                Hủy
              </button>
              <button
                type="button"
                onClick={async () => {
                  await call("score:adjust", { seat: manualSeat, delta: manualDelta });
                  setShowScoreModal(false);
                }}
                className="px-4 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-black text-xs font-black"
              >
                Cập nhật điểm
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modals */}
      <OlympiaAudioManagerDrawer
        open={showAudioDrawer}
        onClose={() => setShowAudioDrawer(false)}
        audioSeason={effectiveAudioSeason as any}
        autoAudioMode={audioOn}
        onToggleAutoAudioMode={(v) => setAudioOn(v)}
      />
      <OlympiaTranscriptModal open={showTranscript} onClose={() => setShowTranscript(false)} state={state} />
      <OlympiaRulesWikipediaModal open={showRules} onClose={() => setShowRules(false)} initialSeason={state.rulesetId} />
      <OlympiaMatchReportModal open={showReport} onClose={() => setShowReport(false)} state={state} />
      {showRulesetConfigModal && (
        <div
          className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setShowRulesetConfigModal(false)}
        >
          <div
            className="w-full max-w-lg rounded-2xl border border-amber-400/50 bg-slate-900 p-5 space-y-4 shadow-2xl text-xs"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-white/10 pb-2.5">
              <div>
                <h3 className="text-sm font-black text-amber-300 uppercase">⚖️ Cài đặt Bộ Luật &amp; Quý Toàn Cuộc Thi</h3>
                <p className="text-[11px] text-slate-400">Áp dụng đồng bộ cho cả Khởi Động, VCNV, Tăng Tốc và Về Đích</p>
              </div>
              <button
                type="button"
                onClick={() => setShowRulesetConfigModal(false)}
                className="w-7 h-7 rounded-full bg-white/10 hover:bg-white/20 text-slate-300 font-bold cursor-pointer"
              >
                ✕
              </button>
            </div>
            <div className="space-y-2">
              <div className="font-bold text-sky-300">Mùa thi Olympia:</div>
              <div className="grid grid-cols-5 sm:grid-cols-9 gap-1.5">
                {RULESET_YEAR_BUTTONS.map((btnItem) => {
                  const active = state.rulesetId === btnItem.id;
                  return (
                    <button
                      key={btnItem.id}
                      type="button"
                      title={btnItem.fullTitle}
                      onClick={() => call("system:setRuleset", { ruleset: btnItem.id, rulesetId: btnItem.id })}
                      className={`py-1.5 rounded-lg border font-black text-xs transition cursor-pointer ${
                        active
                          ? "border-amber-400 bg-amber-400 text-slate-950 shadow"
                          : "border-white/15 bg-white/5 text-slate-200 hover:bg-white/10"
                      }`}
                    >
                      {btnItem.numberLabel}
                    </button>
                  );
                })}
              </div>
            </div>
            {state.rulesetId === "O22" && (
              <div className="rounded-xl border border-amber-500/40 bg-amber-950/35 p-3 space-y-2">
                <div className="font-black text-amber-300 uppercase text-[11px]">⚡ Chọn Quý / Luật Olympia 22 (toàn cuộc thi):</div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  {([
                    { q: 1 as O22Quarter, title: "Quý 1", desc: "KĐ 30-60-90s · Sai khóa câu sau · VĐ 2 câu (20/40đ)" },
                    { q: 2 as O22Quarter, title: "Quý 2", desc: "KĐ 60-60-90s · Sai khóa câu sau · VĐ 3 câu (20/30đ)" },
                    { q: 3 as O22Quarter, title: "Quý 3 – CKN", desc: "KĐ 60-60-90s · Sai -5đ · VĐ 3 câu (20/30đ)" },
                  ]).map((opt) => {
                    const activeQ = (state.o22Quarter ?? o22Quarter) === opt.q;
                    return (
                      <button
                        key={opt.q}
                        type="button"
                        onClick={() => {
                          setO22Quarter(opt.q);
                          call("system:setO22Quarter", { quarter: opt.q });
                        }}
                        className={`p-2.5 rounded-xl border text-left transition cursor-pointer ${
                          activeQ
                            ? "border-amber-400 bg-amber-400/25 text-amber-200 ring-1 ring-amber-400"
                            : "border-white/10 bg-white/5 text-slate-300 hover:bg-white/10"
                        }`}
                      >
                        <div className="font-black text-xs text-amber-300">{opt.title}</div>
                        <div className="text-[10px] opacity-85 mt-0.5 leading-snug">{opt.desc}</div>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
            <div className="p-3 rounded-xl bg-slate-900/70 border border-white/10 space-y-2">
              <div className="font-bold text-xs text-cyan-300 uppercase tracking-wide">
                Video câu hỏi Tăng Tốc trên máy thí sinh
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => call("system:setTangTocVideoOnPlayer", { enabled: false })}
                  className={`p-2.5 rounded-xl border text-left transition cursor-pointer ${
                    !state.tangTocVideoOnPlayer
                      ? "border-cyan-400 bg-cyan-500/20 text-cyan-100 ring-1 ring-cyan-400"
                      : "border-white/10 bg-white/5 text-slate-300 hover:bg-white/10"
                  }`}
                >
                  <div className="font-black text-xs text-cyan-300">Tắt video trên máy thí sinh (Khuyên dùng Sandbox)</div>
                  <div className="text-[10px] opacity-85 mt-0.5 leading-snug">Chỉ xem video trực tiếp trên màn hình Display</div>
                </button>
                <button
                  type="button"
                  onClick={() => call("system:setTangTocVideoOnPlayer", { enabled: true })}
                  className={`p-2.5 rounded-xl border text-left transition cursor-pointer ${
                    state.tangTocVideoOnPlayer
                      ? "border-cyan-400 bg-cyan-500/20 text-cyan-100 ring-1 ring-cyan-400"
                      : "border-white/10 bg-white/5 text-slate-300 hover:bg-white/10"
                  }`}
                >
                  <div className="font-black text-xs text-cyan-300">Phát song song với Display</div>
                  <div className="text-[10px] opacity-85 mt-0.5 leading-snug">Đồng bộ theo đồng hồ Display (không chạy trước / không độc lập)</div>
                </button>
              </div>
            </div>
            <div className="flex justify-end pt-1">
              <button
                type="button"
                onClick={() => setShowRulesetConfigModal(false)}
                className="px-4 py-1.5 rounded-lg bg-amber-400 hover:bg-amber-300 text-slate-950 font-black cursor-pointer"
              >
                Đóng
              </button>
            </div>
          </div>
        </div>
      )}
      <TtsManagerModal
        isOpen={showTtsManager}
        onClose={() => setShowTtsManager(false)}
        currentScripts={state.customTtsScripts}
        onSave={(updated) => call("tts:updateScripts", { scripts: updated })}
        onReset={() => call("tts:resetScripts")}
      />

      {/* QR Code Modal */}
      <RoomQRCodeModal
        isOpen={showQrModal}
        onClose={() => setShowQrModal(false)}
        roomCode={code}
        roomTitle="Đường lên đỉnh Olympia"
        customJoinUrl={joinUrl}
      />

      {/* Kick Contestant Confirmation Modal */}
      {kickCandidate && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4 animate-fade-in select-none">
          <div className="rounded-2xl border border-rose-500/40 bg-slate-900 p-5 w-full max-w-sm space-y-4 shadow-2xl shadow-rose-950/60 animate-scale-up text-center">
            <div className="w-14 h-14 rounded-full bg-rose-500/20 border-2 border-rose-500/50 flex items-center justify-center text-2xl mx-auto text-rose-400">
              🚫
            </div>
            <div className="space-y-1.5">
              <h3 className="text-base font-black text-white">Xác nhận Kick Thí Sinh</h3>
              <p className="text-xs text-slate-300">
                Bạn có chắc chắn muốn mời thí sinh{" "}
                <b className="text-rose-400 font-bold">{kickCandidate.name}</b> (Ghế {kickCandidate.id + 1}) ra khỏi phòng thi?
              </p>
              <p className="text-[11px] text-slate-400">
                Ghế này sẽ được giải phóng ngay lập tức để thí sinh khác có thể vào thay thế.
              </p>
            </div>
            <div className="flex gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setKickCandidate(null)}
                className="flex-1 py-2 px-3 rounded-xl bg-white/10 hover:bg-white/20 text-slate-300 font-bold text-xs transition cursor-pointer"
              >
                Hủy bỏ
              </button>
              <button
                type="button"
                onClick={async () => {
                  const target = kickCandidate;
                  setKickCandidate(null);
                  if (target) {
                    await call("seat:kick", { seat: target.id });
                  }
                }}
                className="flex-1 py-2 px-3 rounded-xl bg-gradient-to-r from-rose-600 to-red-600 hover:from-rose-500 hover:to-red-500 text-white font-black text-xs shadow-lg shadow-rose-900/50 transition cursor-pointer"
              >
                🚫 Xác nhận Kick
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Start Game Block Modal (<= 1 Contestant) */}
      {startBlockModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md animate-fade-in">
          <div className="w-full max-w-md rounded-3xl bg-slate-900 border-2 border-rose-500/60 p-6 sm:p-8 space-y-5 shadow-2xl text-center">
            <div className="w-16 h-16 rounded-full bg-rose-500/20 border-2 border-rose-500 flex items-center justify-center text-3xl mx-auto">
              🚫
            </div>
            <div className="space-y-2">
              <h3 className="text-xl font-black text-rose-400 uppercase tracking-wide">
                KHÔNG THỂ BẮT ĐẦU TRẬN ĐẤU
              </h3>
              <p className="text-sm text-slate-300 leading-relaxed">
                Hiện tại chỉ có{" "}
                <b className="text-rose-300 font-bold">
                  {state.seats.filter((s) => s.name && s.approved !== false).length}
                </b>{" "}
                thí sinh tham gia trong phòng thi.
              </p>
              <p className="text-xs text-slate-400">
                Cần tối thiểu <b>2 thí sinh</b> đã được phê duyệt để có thể bắt đầu cuộc thi!
              </p>
            </div>
            <button
              type="button"
              onClick={() => setStartBlockModal(false)}
              className="w-full py-3 rounded-xl bg-slate-800 hover:bg-slate-700 text-white font-bold text-sm border border-white/20 transition cursor-pointer"
            >
              Đã hiểu
            </button>
          </div>
        </div>
      )}

      {/* Start Game Warning Step 1 */}
      {startWarningStep === 1 && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md animate-fade-in">
          <div className="w-full max-w-md rounded-3xl bg-slate-900 border-2 border-amber-400/60 p-6 sm:p-8 space-y-5 shadow-2xl text-center">
            <div className="w-16 h-16 rounded-full bg-amber-400/20 border-2 border-amber-400 flex items-center justify-center text-3xl mx-auto animate-pulse">
              ⚠️
            </div>
            <div className="space-y-2">
              <h3 className="text-xl font-black text-amber-300 uppercase tracking-wide">
                CẢNH BÁO SỐ LƯỢNG THÍ SINH
              </h3>
              <p className="text-sm text-slate-300 leading-relaxed">
                Phòng thi được cài đặt cho <b>{state.seatCount || 4} thí sinh</b>, nhưng hiện chỉ có{" "}
                <b className="text-amber-300 font-bold">
                  {state.seats.filter((s) => s.name && s.approved !== false).length} thí sinh
                </b>{" "}
                đã được phê duyệt vào vị trí.
              </p>
              <p className="text-xs text-amber-200/80 font-medium">
                Bạn có muốn bắt đầu trận đấu ngay bây giờ không?
              </p>
            </div>
            <div className="grid grid-cols-2 gap-3 pt-2">
              <button
                type="button"
                onClick={() => setStartWarningStep(0)}
                className="py-2.5 rounded-xl bg-white/10 hover:bg-white/20 text-white font-bold text-sm border border-white/20 transition cursor-pointer"
              >
                Hủy bỏ
              </button>
              <button
                type="button"
                onClick={() => setStartWarningStep(2)}
                className="py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-black text-sm shadow-lg shadow-amber-500/30 transition cursor-pointer"
              >
                Có, tiếp tục ➔
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Start Game Final Confirmation Step 2 */}
      {startWarningStep === 2 && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/85 backdrop-blur-md animate-fade-in">
          <div className="w-full max-w-md rounded-3xl bg-slate-900 border-2 border-red-500/80 p-6 sm:p-8 space-y-5 shadow-2xl text-center">
            <div className="w-16 h-16 rounded-full bg-red-500/20 border-2 border-red-500 flex items-center justify-center text-3xl mx-auto">
              🔔
            </div>
            <div className="space-y-2">
              <h3 className="text-xl font-black text-red-400 uppercase tracking-wide">
                XÁC NHẬN LẦN CUỐI
              </h3>
              <p className="text-sm text-slate-300 leading-relaxed">
                Xác nhận lần cuối: Bắt đầu trận đấu với{" "}
                <b className="text-white font-black">
                  {state.seats.filter((s) => s.name && s.approved !== false).length} thí sinh
                </b>
                ?
              </p>
              <p className="text-xs text-red-300/90 font-medium p-3 rounded-xl bg-red-500/10 border border-red-500/30">
                Các vị trí còn lại sẽ để trống trong suốt trận đấu và không thể bổ sung thêm người chơi sau khi bắt đầu.
              </p>
            </div>
            <div className="grid grid-cols-2 gap-3 pt-2">
              <button
                type="button"
                onClick={() => setStartWarningStep(1)}
                className="py-2.5 rounded-xl bg-white/10 hover:bg-white/20 text-white font-bold text-sm border border-white/20 transition cursor-pointer"
              >
                ← Quay lại
              </button>
              <button
                type="button"
                onClick={() => {
                  setStartWarningStep(0);
                  call("game:start");
                }}
                className="py-2.5 rounded-xl bg-gradient-to-r from-red-600 to-rose-600 hover:from-red-500 hover:to-rose-500 text-white font-black text-sm shadow-xl shadow-red-600/40 transition cursor-pointer"
              >
                🚀 XÁC NHẬN BẮT ĐẦU
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
});

// ───────────────────────────────────────────────────────────
// KHỞI ĐỘNG DECK (Image 1 reference)
// ───────────────────────────────────────────────────────────
function KhoiDongDeck({
  state,
  call,
  serverNow,
}: {
  state: OlympiaState;
  call: Call;
  serverNow: () => number;
}) {
  const kd = state.khoiDong!;
  const effectiveShowSubject = Boolean(state?.showSubject ?? state?.khoiDong?.showSubject);
  const seg = kd.segments[kd.segIdx];
  const isSolo = seg.kind === "solo";

  // Real-time local countdown interval for button cooldowns
  const [, setCdTick] = useState(0);
  useEffect(() => {
    if (!state.khoiDong?.startCooldownUntil) return;
    const interval = setInterval(() => {
      setCdTick((c) => c + 1);
    }, 200);
    return () => clearInterval(interval);
  }, [state.khoiDong?.startCooldownUntil]);

  return (
    <div className="space-y-2">
      {/* Row 1: Segment & Contestant Selectors */}
      <div className="flex items-center justify-between gap-1.5 flex-wrap bg-black/30 p-1.5 rounded-xl border border-white/5">
        {/* Toggle Lượt Riêng / Lượt Chung - CHỈ HIỂN THỊ Ở O24, O25, O26, O27 */}
        {["O24", "O25", "O26", "O27"].includes(state.rulesetId) && (
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => call("kd:selectSegment", { kind: "solo", seatId: 0 })}
              className={`px-2.5 py-1 rounded-lg text-xs font-bold border transition cursor-pointer ${
                isSolo ? "bg-purple-600/30 border-purple-400 text-purple-200 shadow" : "bg-white/5 border-white/10 text-slate-400 hover:bg-white/10"
              }`}
            >
              📍 Lượt Riêng
            </button>
            <button
              type="button"
              onClick={() => call("kd:selectSegment", { kind: "shared" })}
              className={`px-2.5 py-1 rounded-lg text-xs font-bold border transition cursor-pointer ${
                !isSolo ? "bg-cyan-600/30 border-cyan-400 text-cyan-200 shadow" : "bg-white/5 border-white/10 text-slate-400 hover:bg-white/10"
              }`}
            >
              👥 Lượt Chung
            </button>
          </div>
        )}

        {/* Contestant TS1..TSN Buttons (for solo rulesets) OR General Turn Buttons (Lượt 1/2/3 for O22 & O23) */}
        <div className="flex items-center gap-1 flex-wrap">
          {kd.segments.some((s) => s.kind === "solo")
            ? state.seats.map((_, sId) => {
                const isCur = isSolo && seg.seat === sId;
                return (
                  <button
                    key={sId}
                    type="button"
                    onClick={() => call("kd:selectSegment", { seatId: sId })}
                    className={`px-2.5 py-1 rounded-lg text-xs font-black border transition cursor-pointer ${
                      isCur
                        ? "bg-sky-500 text-slate-950 border-sky-400 shadow-md"
                        : "bg-white/5 border-white/10 text-slate-300 hover:bg-white/10"
                    }`}
                  >
                    TS{sId + 1}
                  </button>
                );
              })
            : kd.segments.map((turnSeg, idx) => {
                const isCur = kd.segIdx === idx;
                const turnLabel = turnSeg.globalMs
                  ? `Lượt ${idx + 1} (${Math.round(turnSeg.globalMs / 1000)}s)`
                  : `Lượt ${idx + 1} (${turnSeg.questions}c)`;
                return (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => call("kd:selectSegment", { segIdx: idx })}
                    className={`px-2.5 py-1 rounded-lg text-xs font-black border transition cursor-pointer ${
                      isCur
                        ? "bg-sky-500 text-slate-950 border-sky-400 shadow-md"
                        : "bg-white/5 border-white/10 text-slate-300 hover:bg-white/10"
                    }`}
                  >
                    {turnLabel}
                  </button>
                );
              })}
        </div>

        {/* Question Counter Badge & Subject Toggle */}
        <div className="flex items-center gap-1.5 flex-wrap">
          <span className="px-2.5 py-1 rounded-lg bg-sky-500/20 text-sky-300 font-bold border border-sky-400/30 text-xs">
            {(() => {
              const isUnlimited = (seg?.questions ?? 0) >= 50 || Boolean(seg?.globalMs && (seg?.questions ?? 0) >= 30);
              const qNum = kd.questionRevealed ? Math.max(1, kd.qIdx + 1) : 0;
              return `Câu ${qNum}${isUnlimited ? "" : `/${seg?.questions ?? 6}`}`;
            })()}
          </span>

          <button
            type="button"
            onClick={() => call("system:toggleSubject")}
            title="Bật/tắt hiển thị lĩnh vực câu hỏi trên màn hình đồ hoạ phát sóng"
            className={`px-2.5 py-1 rounded-lg text-xs font-bold border transition cursor-pointer flex items-center gap-1.5 ${
              effectiveShowSubject
                ? "bg-amber-400 text-slate-950 border-amber-300 shadow-md font-black"
                : "bg-white/5 border-white/10 text-slate-400 hover:text-slate-200 hover:bg-white/10"
            }`}
          >
            <span>📚 Lĩnh vực:</span>
            <span>{effectiveShowSubject ? "HIỆN" : "ẨN"}</span>
          </button>
        </div>
      </div>

      {/* Row 2: Main Action Buttons */}
      {(() => {
        const inCooldown = state.khoiDong?.startCooldownUntil != null && serverNow() < state.khoiDong.startCooldownUntil;
        const cdSec = inCooldown ? Math.ceil((state.khoiDong!.startCooldownUntil! - serverNow()) / 1000) : 0;
        const isTimeUp = Boolean(seg.globalMs && kd.globalTimer && kd.globalTimer.remainingMs <= 0);
        const isLastQ = kd.qIdx >= (seg.questions || 6) - 1;
        const canFinishTurn = kd.started && kd.phase !== "intro" && kd.phase !== "segmentDone" && (isTimeUp || isLastQ);
        const isKdInGameDisabled = !kd.started || !kd.questionRevealed;

        return (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-1.5">
            {/* ▶ BẮT ĐẦU */}
            {(() => {
              const seg = kd.segments[kd.segIdx];
              const isBannerActive = Boolean(state.banner);
              const isTurnLocked = kd.started && kd.phase !== "segmentDone" && kd.phase !== "intro";
              const isLocked = isBannerActive || isTurnLocked;
              return (
                <button
                  type="button"
                  onClick={() => call("kd:start")}
                  disabled={isLocked}
                  className={`py-2.5 rounded-xl text-xs font-black shadow flex items-center justify-center gap-1.5 uppercase tracking-wider transition ${
                    isLocked
                      ? "bg-slate-800 text-slate-500 cursor-not-allowed border border-white/5 opacity-60"
                      : "bg-gradient-to-r from-cyan-600 to-blue-600 hover:from-cyan-500 hover:to-blue-500 text-white cursor-pointer shadow-cyan-600/20"
                  }`}
                  title={
                    isBannerActive
                      ? "Đang phát video giới thiệu phần thi, vui lòng chờ kết thúc hoặc bấm Bỏ qua Intro trước khi bắt đầu"
                      : isTurnLocked
                      ? "Lượt thi đang diễn ra, còn câu hỏi chưa thi xong"
                      : "Bắt đầu lượt thi"
                  }
                >
                  <span>▶</span>
                  <span>BẮT ĐẦU</span>
                </button>
              );
            })()}

            {/* ⏭ CÂU TIẾP hoặc ⏹ KẾT THÚC LƯỢT */}
            {canFinishTurn ? (
              <button
                type="button"
                onClick={() => call("kd:finishTurn")}
                disabled={inCooldown}
                className="py-2.5 rounded-xl bg-gradient-to-r from-amber-500 via-rose-500 to-red-600 hover:from-amber-400 hover:to-red-500 text-white text-xs font-black shadow-lg shadow-rose-500/25 flex items-center justify-center gap-1.5 cursor-pointer uppercase tracking-wider animate-pulse border border-amber-300/30"
                title="Hết thời gian hoặc đã đến câu cuối, nhấn để kết thúc lượt thi và phát âm thanh kết thúc"
              >
                <span>⏹</span>
                <span>KẾT THÚC LƯỢT</span>
              </button>
            ) : (
              <div className="flex items-stretch gap-1.5">
                <button
                  type="button"
                  onClick={() => call("kd:next")}
                  disabled={!kd.started || inCooldown}
                  className={`flex-1 py-2.5 rounded-xl text-xs font-black shadow-lg flex items-center justify-center gap-1.5 uppercase tracking-wider transition ${
                    !kd.started
                      ? "bg-slate-800 text-slate-500 cursor-not-allowed border border-white/5 opacity-40 pointer-events-none"
                      : inCooldown
                      ? "bg-gradient-to-r from-sky-500 to-teal-400 text-slate-950 opacity-50 cursor-not-allowed"
                      : "bg-gradient-to-r from-sky-500 to-teal-400 hover:from-sky-400 hover:to-teal-300 text-slate-950 shadow-sky-500/20 cursor-pointer"
                  }`}
                >
                  <span>{inCooldown ? `CÂU TIẾP (${cdSec}s)` : (!kd.questionRevealed ? "CÂU TIẾP (MỞ CÂU 1)" : "CÂU TIẾP")}</span>
                  <span>⏭</span>
                </button>
                {kd.started && kd.phase === "result" && (
                  <button
                    type="button"
                    onClick={() => call("kd:returnToStage")}
                    disabled={inCooldown}
                    className="px-2.5 py-2.5 rounded-xl bg-amber-500/20 hover:bg-amber-500/35 border border-amber-400/45 text-amber-200 text-[11px] font-black shadow flex items-center justify-center gap-1 cursor-pointer uppercase tracking-wide shrink-0"
                    title="Chuyển cảnh từ cam MC về cam toàn cảnh / thí sinh mà không đổi câu hỏi"
                  >
                    <span>🎥</span>
                    <span>Về cam</span>
                  </button>
                )}
              </div>
            )}

            {/* ⏱ TÍNH GIỜ (T) */}
            <button
              type="button"
              onClick={() => call("kd:timer")}
              disabled={isKdInGameDisabled}
              className={`py-2.5 rounded-xl text-xs font-black shadow-lg flex items-center justify-center gap-1.5 uppercase tracking-wider transition ${
                isKdInGameDisabled
                  ? "bg-purple-950/40 text-purple-600/40 border border-purple-900/20 cursor-not-allowed pointer-events-none opacity-40"
                  : "bg-purple-700 hover:bg-purple-600 text-white cursor-pointer shadow-purple-600/20"
              }`}
            >
              <span>⏱</span>
              <span>TÍNH GIỜ (T)</span>
            </button>
          </div>
        );
      })()}



      {/* Row 3: Evaluation: Đúng (Enter) | Sai (Bksp) | Ô TRỐNG */}
      {(() => {
        const seg = kd.segments[kd.segIdx];
        const isSolo = seg?.kind === "solo";
        const now = serverNow ? serverNow() : Date.now();
        const wrongUnlockRemMs = (!isSolo && kd.buzzedSeat == null && kd.noBuzzWrongUnlockAt)
          ? Math.max(0, kd.noBuzzWrongUnlockAt - now)
          : 0;
        const isWrongLocked = wrongUnlockRemMs > 0;
        const isWrongDisabled = !kd.started || !kd.questionRevealed || isWrongLocked;

        return (
          <div className="grid grid-cols-3 gap-1.5">
            <button
              type="button"
              onClick={() => call("kd:correct")}
              disabled={!kd.started || !kd.questionRevealed}
              className={`py-2 rounded-xl text-xs font-black shadow flex items-center justify-center gap-1 transition ${
                !kd.started || !kd.questionRevealed
                  ? "bg-emerald-950/40 text-emerald-600/40 border border-emerald-900/20 cursor-not-allowed pointer-events-none opacity-40"
                  : "bg-emerald-600 hover:bg-emerald-500 text-white cursor-pointer"
              }`}
            >
              <span>✔</span>
              <span>ĐÚNG (Enter) [+10đ]</span>
            </button>
            <button
              type="button"
              onClick={() => call("kd:wrong")}
              disabled={isWrongDisabled}
              title={isWrongLocked ? `Khóa chấm sai trong ${(wrongUnlockRemMs / 1000).toFixed(1)}s đầu khi chưa có thí sinh bấm chuông` : "Chấm sai cho thí sinh"}
              className={`py-2 rounded-xl text-xs font-black shadow flex items-center justify-center gap-1 transition ${
                isWrongDisabled
                  ? "bg-rose-950/40 text-rose-600/40 border border-rose-900/20 cursor-not-allowed pointer-events-none opacity-40"
                  : "bg-rose-600 hover:bg-rose-500 text-white cursor-pointer"
              }`}
            >
              <span>✘</span>
              <span>SAI (Bksp)</span>
              {isWrongLocked && (
                <span className="text-[10px] px-1 py-0.2 rounded bg-black/40 text-amber-300 font-mono font-bold animate-pulse">
                  {(wrongUnlockRemMs / 1000).toFixed(1)}s
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={() => call("kd:blank")}
              disabled={!kd.started || !kd.questionRevealed}
              className={`py-2 rounded-xl text-xs font-bold shadow flex items-center justify-center gap-1 transition ${
                !kd.started || !kd.questionRevealed
                  ? "bg-slate-900/40 text-slate-600 border border-white/5 cursor-not-allowed pointer-events-none opacity-40"
                  : "bg-slate-700 hover:bg-slate-600 text-slate-200 cursor-pointer"
              }`}
            >
              <span>■</span>
              <span>Ô TRỐNG</span>
            </button>
          </div>
        );
      })()}

      {/* Row 4: Auxiliary: Toggle Chuông (chỉ hiện khi có bấm chuông), Đổi BGM, Dừng BGM */}
      {(() => {
        const isO13to21 = ["O13", "O14", "O15", "O16", "O17", "O18", "O19", "O20", "O21"].includes(state.rulesetId);
        const hasBuzzerInKd = !isSolo && !isO13to21;
        return (
          <div className={`grid ${hasBuzzerInKd ? "grid-cols-3" : "grid-cols-2"} gap-1.5 pt-0.5`}>
            {hasBuzzerInKd && (
              <button
                type="button"
                onClick={() => call("kd:buzzer")}
                className={`py-1.5 rounded-lg font-black text-xs border shadow flex items-center justify-center gap-1.5 cursor-pointer uppercase transition ${
                  kd.buzzOpen
                    ? "bg-amber-500 border-amber-400 text-black shadow-amber-500/20"
                    : "bg-white/5 border-amber-400/30 text-amber-300 hover:bg-white/10"
                }`}
              >
                <span>🔔</span>
                <span>Chuông (C): {kd.buzzOpen ? "MỞ" : "KHÓA"}</span>
              </button>
            )}
            {["O23", "O24", "O25", "O26", "O27"].includes(state.rulesetId) ? (
              <div className="col-span-2 sm:col-span-3 flex flex-col gap-1.5 p-2 rounded-xl bg-slate-900/60 border border-white/10">
                <div className="flex items-center justify-between gap-1 text-[11px]">
                  <span className="font-bold text-sky-300 flex items-center gap-1">
                    <span>🎵</span>
                    <span>BGM Khởi Động:</span>
                    <span className="text-white font-black">
                      {kd.bgmMode === "manual" ? "Thủ công" : "Tự động"}
                    </span>
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      call("kd:setBgmMode", { mode: kd.bgmMode === "manual" ? "auto" : "manual" })
                    }
                    className="px-2 py-0.5 rounded text-[10px] font-bold bg-sky-500/20 text-sky-200 border border-sky-400/40 hover:bg-sky-500/30 transition cursor-pointer"
                  >
                    Đổi: {kd.bgmMode === "manual" ? "Sang Tự động" : "Sang Thủ công"}
                  </button>
                </div>
                {kd.bgmMode === "manual" ? (
                  <div className="flex flex-col gap-1">
                    <div className="grid grid-cols-3 gap-1">
                      <button
                        type="button"
                        disabled={Boolean(kd.bgm3UsedInTurn)}
                        onClick={() => call("kd:selectBgmTrack", { track: 1 })}
                        className={`py-1.5 px-1 rounded-lg text-xs font-black border transition cursor-pointer flex flex-col items-center justify-center ${
                          kd.currentBgmTrack === "kd_bgm_1"
                            ? "bg-amber-400 text-slate-950 border-amber-300 shadow"
                            : kd.bgm3UsedInTurn
                            ? "bg-slate-800/40 text-slate-600 border-slate-700/40 cursor-not-allowed opacity-50"
                            : "bg-white/10 hover:bg-white/15 text-slate-200 border-white/10"
                        }`}
                        title={
                          kd.bgm3UsedInTurn
                            ? "Đã chọn Nhạc 3 thì không thể kích hoạt lại Nhạc 1 hoặc 2 trong cùng lượt!"
                            : "Bật Nhạc 1 (Đầu lượt)"
                        }
                      >
                        <span>Nhạc 1</span>
                        {kd.bgm3UsedInTurn && <span className="text-[9px]">🔒 Khóa</span>}
                      </button>
                      <button
                        type="button"
                        disabled={Boolean(kd.bgm3UsedInTurn)}
                        onClick={() => call("kd:selectBgmTrack", { track: 2 })}
                        className={`py-1.5 px-1 rounded-lg text-xs font-black border transition cursor-pointer flex flex-col items-center justify-center ${
                          kd.currentBgmTrack === "kd_bgm_2"
                            ? "bg-amber-400 text-slate-950 border-amber-300 shadow"
                            : kd.bgm3UsedInTurn
                            ? "bg-slate-800/40 text-slate-600 border-slate-700/40 cursor-not-allowed opacity-50"
                            : "bg-white/10 hover:bg-white/15 text-slate-200 border-white/10"
                        }`}
                        title={
                          kd.bgm3UsedInTurn
                            ? "Đã chọn Nhạc 3 thì không thể kích hoạt lại Nhạc 1 hoặc 2 trong cùng lượt!"
                            : "Bật Nhạc 2 (Giữa lượt)"
                        }
                      >
                        <span>Nhạc 2</span>
                        {kd.bgm3UsedInTurn && <span className="text-[9px]">🔒 Khóa</span>}
                      </button>
                      <button
                        type="button"
                        onClick={() => call("kd:selectBgmTrack", { track: 3 })}
                        className={`py-1.5 px-1 rounded-lg text-xs font-black border transition cursor-pointer flex flex-col items-center justify-center ${
                          kd.currentBgmTrack === "kd_bgm_3"
                            ? "bg-amber-400 text-slate-950 border-amber-300 shadow"
                            : "bg-white/10 hover:bg-white/15 text-slate-200 border-white/10"
                        }`}
                        title="Bật Nhạc 3 (Câu cuối - sau khi chọn sẽ khóa Nhạc 1 & 2 trong lượt này)"
                      >
                        <span>Nhạc 3</span>
                        <span className="text-[9px] opacity-80">(Chốt lượt)</span>
                      </button>
                    </div>
                    {kd.bgm3UsedInTurn && (
                      <div className="text-[10px] text-amber-300/90 font-medium italic text-center">
                        🔒 Đã kích hoạt Nhạc 3: Khóa Nhạc 1 & 2 trong cùng lượt thi
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="flex items-center justify-between gap-1 text-[10px] text-slate-300 bg-black/40 px-2 py-1 rounded-lg">
                    <span>
                      Track hiện tại:{" "}
                      <span className="font-bold text-amber-300">
                        {kd.currentBgmTrack
                          ? kd.currentBgmTrack === "kd_bgm_3"
                            ? "Nhạc 3 (Câu cuối)"
                            : kd.currentBgmTrack === "kd_bgm_2"
                            ? "Nhạc 2 (Giữa lượt)"
                            : "Nhạc 1 (Đầu lượt)"
                          : "Tự động kích hoạt khi mở câu 1"}
                      </span>
                    </span>
                  </div>
                )}
                <button
                  type="button"
                  onClick={() => call("audio:stop_bgm")}
                  className="py-1 rounded-lg bg-rose-600/30 hover:bg-rose-600/40 text-rose-200 text-xs font-bold border border-rose-500/30 cursor-pointer flex items-center justify-center gap-1"
                >
                  <span>⏹</span>
                  <span>Dừng nhạc nền</span>
                </button>
              </div>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => call("kd:cycle_bgm")}
                  className="py-1.5 rounded-lg bg-white/10 hover:bg-white/15 text-slate-200 text-xs font-bold border border-white/10 cursor-pointer flex items-center justify-center gap-1"
                >
                  <span>🎵</span>
                  <span>Đổi nhạc nền</span>
                </button>
                <button
                  type="button"
                  onClick={() => call("audio:stop_bgm")}
                  className="py-1.5 rounded-lg bg-rose-600/30 hover:bg-rose-600/40 text-rose-200 text-xs font-bold border border-rose-500/30 cursor-pointer flex items-center justify-center gap-1"
                >
                  <span>⏹</span>
                  <span>Dừng nhạc nền</span>
                </button>
              </>
            )}
          </div>
        );
      })()}
    </div>
  );
}

// ───────────────────────────────────────────────────────────
// VƯỢT CHƯỚNG NGẠI VẬT DECK (Image 2 reference)
// ───────────────────────────────────────────────────────────
function VcnvDeck({ state, call, seats }: { state: OlympiaState; call: Call; seats: Seat[] }) {
  const v = state.vcnv!;
  const [selectedCnvSeat, setSelectedCnvSeat] = useState<number | null>(v.bells?.[0]?.seat ?? null);
  const [showClearBellsModal, setShowClearBellsModal] = useState(false);

  // Strictly sync selectedCnvSeat with active v.bells: only contestants with an active CNV bell can be selected
  useEffect(() => {
    if (!v.bells || v.bells.length === 0) {
      setSelectedCnvSeat(null);
    } else if (selectedCnvSeat == null || !v.bells.some((b) => b.seat === selectedCnvSeat)) {
      setSelectedCnvSeat(v.bells[0].seat);
    }
  }, [v.bells, selectedCnvSeat]);

  const activeCnvSeat =
    selectedCnvSeat != null && v.bells?.some((b) => b.seat === selectedCnvSeat)
      ? selectedCnvSeat
      : (v.bells?.[0]?.seat ?? null);

  const kwLen = v.keywordLength ?? (v.keyword ? v.keyword.replace(/\s+/g, "").length : 0);

  return (
    <div className="space-y-2.5">
      {/* Banner status: Phase & Số lượng chữ cái */}
      <div className="flex items-center justify-between text-xs text-slate-300 px-1 border-b border-white/10 pb-1.5 flex-wrap gap-2">
        <span>
          Phase:{" "}
          <b className="text-cyan-300">
            {v.phase === "grid" ? "Lưới từ khóa" : v.phase === "question" ? "Câu hỏi hàng ngang" : "Lật đáp án"}
          </b>
          {" · "}Hàng chọn:{" "}
          <b className="text-yellow-300">
            {v.currentRow >= 0 ? (v.currentRow === 4 ? "Trung tâm" : `Hàng ${v.currentRow + 1}`) : "—"}
          </b>
        </span>
        <span className="text-amber-300 font-bold">
          Từ khóa CNV: <b className="text-white">{v.keyword || "—"}</b> ({kwLen} {getVcnvUnit(v.keyword || "")})
        </span>
      </div>

      {/* LIVE CONTESTANT ANSWERS & PER-SEAT VCNV LOCK MONITOR */}
      <div className="rounded-xl bg-black/45 border border-cyan-500/30 p-2 space-y-1.5">
        <div className="flex items-center justify-between text-[11px]">
          <span className="font-black text-cyan-300 uppercase tracking-wider flex items-center gap-1.5">
            <span>📋</span>
            <span>ĐÁP ÁN HÀNG NGANG TRỰC TIẾP & QUYỀN CHƠI VCNV</span>
          </span>
          {v.eliminatedSeats.length > 0 && (
            <button
              type="button"
              onClick={() => call("vcnv:unlockAllSeats")}
              className="px-2 py-0.5 rounded bg-emerald-600/30 hover:bg-emerald-600/50 border border-emerald-400/50 text-emerald-200 font-bold text-[10px] cursor-pointer"
              title="Mở khóa quyền chơi VCNV cho tất cả thí sinh"
            >
              🔓 Mở khóa tất cả ({v.eliminatedSeats.length} đang khóa)
            </button>
          )}
        </div>
        <div className="flex flex-col gap-1.5">
          {seats.map((s) => {
            const ans = v.answers?.[s.id];
            const isLocked = v.eliminatedSeats.includes(s.id);
            const bellIdx = v.bells?.findIndex((b) => b.seat === s.id) ?? -1;
            const hasBell = bellIdx >= 0;

            return (
              <div
                key={s.id}
                className={`rounded-lg px-2.5 py-1.5 border flex items-center justify-between gap-2 transition ${
                  hasBell
                    ? "bg-amber-950/60 border-amber-400 shadow-[0_0_10px_rgba(245,158,11,0.3)]"
                    : isLocked
                    ? "bg-rose-950/35 border-rose-500/40"
                    : "bg-slate-900/90 border-white/10"
                }`}
              >
                {/* 1. Contestant Badge & Name (never clipped) */}
                <div className="min-w-[115px] shrink-0 flex items-center gap-1.5">
                  <span className="px-1.5 py-0.5 rounded bg-cyan-500/20 border border-cyan-400/35 text-cyan-200 font-mono font-black text-[10px] shrink-0">
                    TS{s.id + 1}
                  </span>
                  <span
                    className="font-bold text-xs text-slate-100 whitespace-nowrap"
                    title={s.name || `Ghế ${s.id + 1}`}
                  >
                    {s.name || `Ghế ${s.id + 1}`}
                  </span>
                </div>

                {/* 2. Dedicated Wide Answer Box (separated from Time so text is large & easy to read) */}
                <div className="flex-1 min-w-0 rounded-md bg-black/55 border border-white/10 px-2.5 py-1 min-h-[30px] flex flex-wrap items-center gap-x-2 gap-y-0.5">
                  {ans?.text ? (
                    <span
                      className="font-black text-xs sm:text-sm text-amber-300 uppercase tracking-wide select-text break-words"
                      title={ans.text}
                    >
                      {ans.text}
                    </span>
                  ) : (
                    <span className="text-[11px] text-slate-500 italic">Chưa gửi đáp án</span>
                  )}
                  {ans?.previousText && (
                    <span className="text-[10px] text-slate-400 break-words">
                      (Trước: {ans.previousText})
                    </span>
                  )}
                </div>

                {/* 3. Dedicated Separate Time Pill Column */}
                <div className="w-[52px] shrink-0 flex items-center justify-center">
                  {ans?.text ? (
                    <span className="w-full text-center px-1.5 py-0.5 rounded bg-cyan-950/80 border border-cyan-500/30 text-[10.5px] font-mono font-bold text-cyan-300 whitespace-nowrap">
                      {((ans.ms ?? 0) / 1000).toFixed(2)}s
                    </span>
                  ) : null}
                </div>

                {/* 4. Conditional CNV Bell Badge (only shown when contestant actually rang CNV bell, zero empty '—' column) */}
                {hasBell && (
                  <span
                    className="px-1.5 py-0.5 rounded-md text-[10px] sm:text-[10.5px] font-black text-amber-200 bg-amber-500/30 border border-amber-400 shadow-sm whitespace-nowrap animate-pulse shrink-0"
                    title={`Thí sinh bấm chuông CNV thứ tự #${bellIdx + 1} (Đã tự dừng)`}
                  >
                    🔔 {bellIdx + 1}
                  </span>
                )}

                {/* 5. Lock / Unlock Action */}
                <button
                  type="button"
                  onClick={() => call("vcnv:toggleLockSeat", { seat: s.id })}
                  className={`px-2 py-1 rounded-md text-[11px] font-black border cursor-pointer shrink-0 whitespace-nowrap transition ${
                    isLocked
                      ? "bg-rose-600 hover:bg-emerald-600 text-white border-rose-300 shadow-sm"
                      : "bg-emerald-950/80 hover:bg-rose-900/60 text-emerald-300 border-emerald-500/40"
                  }`}
                  title={isLocked ? "Nhấn để MỞ LẠI quyền chơi VCNV cho thí sinh này" : "Nhấn để khóa quyền chơi VCNV"}
                >
                  {isLocked ? "🔒 Mở lại" : "🟢 Đang chơi"}
                </button>
              </div>
            );
          })}
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        {/* Left: Mở Các Hàng Ngang & Hàng 1..4, Trung Tâm */}
        <div className="space-y-1.5">
          <button
            type="button"
            onClick={() => call("vcnv:showGrid")}
            className={`w-full py-1.5 rounded-lg text-white text-xs font-black shadow flex items-center justify-center gap-1 cursor-pointer transition ${
              !v.gridRevealed
                ? "bg-amber-600 hover:bg-amber-500 ring-2 ring-amber-300/80 animate-pulse"
                : "bg-cyan-600 hover:bg-cyan-500"
            }`}
          >
            <span>{v.gridRevealed ? "✓" : "⭐"}</span>
            <span>{v.gridRevealed ? "Đã Mở Các Hàng Ngang" : "Mở Các Hàng Ngang (Lên đồ họa)"}</span>
          </button>
          <div className="px-1.5 py-1 rounded-lg bg-white/5 border border-white/10">
            <div className="flex items-center justify-between text-[10px] text-slate-400 mb-1">
              <span>Người chọn hàng ngang (Lượt {v.selectorTurnCount ?? 1}):</span>
              <span className="text-cyan-300 font-bold">
                {v.selectorSeat != null ? (state.seats[v.selectorSeat]?.name || `TS ${v.selectorSeat + 1}`) : "Tự động"}
              </span>
            </div>
            <div className="flex flex-wrap gap-1">
              {activeSeats(state).map((s) => {
                const isSel = v.selectorSeat === s.id;
                const isElim = v.eliminatedSeats.includes(s.id);
                return (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => call("vcnv:setSelectorSeat", { seat: s.id })}
                    title={`Đặt ${s.name} chọn hàng ngang`}
                    className={`px-1.5 py-0.5 rounded text-[10px] font-bold border transition cursor-pointer ${
                      isSel
                        ? "bg-cyan-500/30 border-cyan-400 text-cyan-200"
                        : isElim
                        ? "bg-rose-950/30 border-rose-500/20 text-rose-400/60"
                        : "bg-white/5 border-white/10 text-slate-400 hover:bg-white/10"
                    }`}
                  >
                    TS{s.id + 1}
                  </button>
                );
              })}
            </div>
          </div>
          {[0, 1, 2, 3].map((rIdx) => {
            const rowAns = v.rows[rIdx]?.answer || "";
            const lc = v.rows[rIdx]?.letterCount || cleanVcnvWord(rowAns).length || "?";
            const unit = getVcnvUnit(rowAns);
            return (
              <button
                key={rIdx}
                type="button"
                onClick={() => call("vcnv:selectRow", { row: rIdx })}
                className={`w-full text-left px-2.5 py-1.5 rounded-lg text-xs font-bold border transition flex items-center justify-between cursor-pointer ${
                  v.currentRow === rIdx
                    ? "bg-yellow-400/20 border-yellow-400 text-yellow-200"
                    : v.rows[rIdx]?.opened
                    ? "bg-white/5 border-white/10 text-slate-500"
                    : "bg-white/5 border-white/10 text-slate-300 hover:bg-white/10"
                }`}
              >
                <span className="shrink-0 whitespace-nowrap">
                  Hàng {rIdx + 1} ({lc} {unit}) {v.rows[rIdx]?.opened ? "✓" : ""}
                </span>
                <div className="min-w-0 flex-1 overflow-hidden ml-2">
                  <BoundedText text={rowAns} className="text-[10px] text-amber-300/80" align="right" />
                </div>
              </button>
            );
          })}
          {(() => {
            const centerAns = v.centerQuestion?.a || v.keyword || "";
            const centerLen = cleanVcnvWord(centerAns).length || "?";
            const centerUnit = getVcnvUnit(centerAns);
            const all4RowsSelected =
              v.rows.length >= 4 &&
              v.rows.slice(0, 4).every((r) => r.opened || r.wrong || (r as any).used);
            const isCenterDisabled = !all4RowsSelected || (v.centerOpened && v.currentRow !== 4);
            return (
              <button
                type="button"
                disabled={isCenterDisabled}
                onClick={() => call("vcnv:selectRow", { row: 4 })}
                className={`w-full text-left px-2.5 py-1.5 rounded-lg text-xs font-bold border transition flex items-center justify-between ${
                  isCenterDisabled
                    ? "bg-white/5 border-white/5 text-slate-600 opacity-40 cursor-not-allowed"
                    : "cursor-pointer " +
                      (v.currentRow === 4
                        ? "bg-yellow-400/20 border-yellow-400 text-yellow-200"
                        : v.centerOpened
                        ? "bg-white/5 border-white/10 text-slate-500"
                        : "bg-amber-500/10 border-amber-400/30 text-amber-300 hover:bg-amber-500/20")
                }`}
                title={!all4RowsSelected ? "Cần mở đủ 4 hàng ngang trước khi chọn ô trung tâm" : undefined}
              >
                <span className="shrink-0 whitespace-nowrap">
                  Trung Tâm ({centerLen} {centerUnit}) {v.centerOpened ? "✓" : ""}
                </span>
                <div className="min-w-0 flex-1 overflow-hidden ml-2">
                  <BoundedText text={centerAns} className="text-[10px] text-amber-300/80" align="right" />
                </div>
              </button>
            );
          })()}
        </div>

        {/* Center: In-Question flow controls */}
        <div className="space-y-2">
          <button
            type="button"
            onClick={() => call("vcnv:openQuestion")}
            className="w-full py-1.5 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-black shadow cursor-pointer"
          >
            Mở Câu Hỏi
          </button>

          <button
            type="button"
            onClick={() => {
              const timer = state.vcnv?.timer;
              const isRunning = Boolean(
                timer &&
                timer.startedAt != null &&
                Date.now() - timer.startedAt < timer.remainingMs
              );
              if (isRunning) {
                if (window.confirm("Thời gian 15s đang chạy! Bạn có chắc chắn muốn đếm lại từ đầu?")) {
                  call("vcnv:timer");
                }
              } else {
                call("vcnv:timer");
              }
            }}
            className="w-full py-2 rounded-xl bg-purple-700 hover:bg-purple-600 text-white text-xs font-black shadow cursor-pointer uppercase tracking-wider"
          >
            ⏳ Đếm 15s (T)
          </button>

          <div className="grid grid-cols-4 gap-1">
            <button
              type="button"
              onClick={() => call("vcnv:waitingAnswer")}
              className="py-1 rounded bg-white/10 hover:bg-white/15 text-[11px] font-bold text-slate-300 cursor-pointer"
            >
              Nền chờ ĐA
            </button>
            <button
              type="button"
              onClick={() => call("vcnv:reveal")}
              className="py-1 rounded bg-cyan-600 hover:bg-cyan-500 text-[11px] font-black text-white cursor-pointer"
            >
              👁 Hiện ĐA (R)
            </button>
            <button
              type="button"
              onClick={() => call("vcnv:revealCorrect")}
              className={`py-1 rounded text-[11px] font-black cursor-pointer ${
                state.vcnv?.revealedCorrectAnswer
                  ? "bg-emerald-600 text-white"
                  : "bg-amber-600 hover:bg-amber-500 text-white"
              }`}
            >
              ⭐ {state.vcnv?.revealedCorrectAnswer ? "Đã hiện" : "Hiện Đ/A đúng"}
            </button>
            <button
              type="button"
              onClick={() => call("vcnv:hideAnswer")}
              className="py-1 rounded bg-white/5 hover:bg-white/10 text-[11px] text-slate-400 cursor-pointer"
            >
              ○ Ẩn
            </button>
          </div>

          <div className="grid grid-cols-3 gap-1">
            <button
              type="button"
              onClick={() => call("vcnv:correct")}
              className="py-1.5 rounded bg-emerald-600 hover:bg-emerald-500 text-[11px] font-black text-white cursor-pointer"
            >
              ✔ Cộng điểm HN
            </button>
            <button
              type="button"
              onClick={() => call("vcnv:wrong")}
              className="py-1.5 rounded bg-rose-600 hover:bg-rose-500 text-[11px] font-black text-white cursor-pointer"
            >
              ✘ Sai / Không ĐA
            </button>
            <button
              type="button"
              onClick={() => call("vcnv:blank")}
              className="py-1.5 rounded bg-slate-700 hover:bg-slate-600 text-[11px] font-bold text-slate-300 cursor-pointer"
            >
              ■ Ô TRỐNG
            </button>
          </div>

          <div className="grid grid-cols-2 gap-1.5 pt-1 border-t border-white/10">
            <button
              type="button"
              onClick={() => call("vcnv:revealTile")}
              className="py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-bold cursor-pointer"
            >
              🧩 Lật mở miếng ghép
            </button>
            <button
              type="button"
              onClick={() => call("vcnv:revealRowText")}
              className="py-1.5 rounded-lg bg-teal-600 hover:bg-teal-500 text-white text-xs font-bold cursor-pointer"
            >
              Tiết lộ đáp án HN
            </button>
          </div>
        </div>

        {/* Bottom full-width: Chướng Ngại Vật bell & CNV grading */}
        <div className="md:col-span-2 space-y-2 border-t border-white/10 pt-3">
          <div className="flex items-center justify-between gap-2 text-[11px] px-1 py-1 border-b border-amber-500/20">
            <span className="font-black text-amber-300 uppercase tracking-wider flex items-center gap-1.5 whitespace-nowrap">
              <span>🔔</span>
              <span>TÍN HIỆU CHUÔNG CNV ({v.bells?.length || 0})</span>
            </span>
            <span className="text-[10px] text-slate-400 font-medium whitespace-nowrap">
              Bấm trước ➜ sau
            </span>
          </div>

          <div className="space-y-1.5">
            {v.bells && v.bells.length > 0 ? (
              <div className="space-y-1.5 max-h-48 overflow-y-auto pr-0.5">
                {v.bells.map((b, idx) => {
                  const s = state.seats[b.seat];
                  const isSelected = activeCnvSeat === b.seat;
                  const isAfterWrong = Boolean(
                    (v as any).lastJudgedWrongAt && b.atMs && b.atMs > (v as any).lastJudgedWrongAt
                  );
                  const wasJudgedWrong = Boolean((b as any).judgedWrong);
                  const timeStr = b.atMs ? `${((b.atMs % 60000) / 1000).toFixed(2)}s` : `${idx + 1}`;

                  return (
                    <div
                      key={`${b.seat}-${idx}`}
                      onClick={() => setSelectedCnvSeat(b.seat)}
                      className={`flex flex-wrap sm:flex-nowrap items-center justify-between gap-2 px-2.5 py-2 rounded-lg border cursor-pointer transition select-none ${
                        isSelected
                          ? "bg-amber-500/35 border-amber-300 text-amber-100 ring-2 ring-amber-400 shadow-[0_0_12px_rgba(245,158,11,0.4)]"
                          : "bg-slate-900/80 border-white/10 hover:bg-slate-800 text-slate-200"
                      }`}
                    >
                      <div className="flex items-center gap-2 min-w-0 flex-1">
                        <span className="w-5 h-5 rounded-full bg-amber-500/20 text-amber-300 font-black text-xs flex items-center justify-center shrink-0">
                          #{idx + 1}
                        </span>
                        <span className="font-black text-xs whitespace-nowrap ">
                          TS{b.seat + 1} · {s?.name || `Ghế ${b.seat + 1}`}
                        </span>
                        <span className="text-[10px] text-slate-400 font-mono whitespace-nowrap shrink-0">
                          ({timeStr})
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {wasJudgedWrong && (
                          <span className="px-1.5 py-0.5 rounded bg-rose-500/20 border border-rose-500/40 text-rose-300 font-bold text-[10px] whitespace-nowrap">
                            Đã chấm Sai
                          </span>
                        )}
                        {isAfterWrong && (
                          <span className="px-1.5 py-0.5 rounded bg-amber-500/20 border border-amber-400/50 text-amber-200 font-bold text-[10px] animate-pulse whitespace-nowrap">
                            ⚠️ Bấm sau
                          </span>
                        )}
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            if (window.confirm(`Bạn có chắc muốn tắt riêng tín hiệu chuông và LOẠI quyền chơi VCNV của ${s?.name || `TS${b.seat + 1}`}?`)) {
                              call("vcnv:dismissBell", { seat: b.seat });
                            }
                          }}
                          className="px-2 py-0.5 rounded bg-white/10 hover:bg-rose-600 text-slate-300 hover:text-white text-[10px] font-bold whitespace-nowrap"
                          title="Tắt riêng tín hiệu này và loại TS này"
                        >
                          ✕ Tắt
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="p-2.5 rounded-lg bg-white/5 border border-white/10 text-slate-500 text-xs italic text-center">
                Chưa có thí sinh nào bấm chuông CNV
              </div>
            )}
          </div>

          <div className="grid grid-cols-2 gap-1.5 pt-1">
            <button
              type="button"
              disabled={activeCnvSeat == null}
              onClick={() => {
                if (activeCnvSeat == null) return;
                call("vcnv:correctCNV", { seat: activeCnvSeat });
              }}
              className={`py-2 px-2 rounded-lg text-white text-xs font-black shadow transition whitespace-nowrap ${
                activeCnvSeat != null
                  ? "bg-emerald-600 hover:bg-emerald-500 cursor-pointer"
                  : "bg-emerald-950/40 text-slate-500 border border-white/10 opacity-50 cursor-not-allowed"
              }`}
              title="Chấm Đúng cho thí sinh bấm chuông (chỉ người bấm được tính đúng)"
            >
              ✔ Chấm ĐÚNG
            </button>
            <button
              type="button"
              disabled={!v.bells || v.bells.length === 0}
              onClick={() => {
                const pendingBells = (v.bells || []).filter((b) => !(b as any).judgedWrong);
                if (pendingBells.length === 0) {
                  call("vcnv:wrongCNV", {});
                  return;
                }
                const names = pendingBells
                  .map((b) => state.seats[b.seat]?.name || `TS${b.seat + 1}`)
                  .join(", ");
                const msg =
                  pendingBells.length > 1
                    ? `Bạn có chắc muốn chấm SAI TẤT CẢ ${pendingBells.length} thí sinh đang có tín hiệu chuông CNV (${names}) không?`
                    : `Bạn có chắc muốn chấm SAI tất cả tín hiệu chuông CNV hiện tại (${names}) không?`;
                if (window.confirm(msg)) {
                  call("vcnv:wrongCNV", {});
                }
              }}
              className={`py-2 px-2 rounded-lg text-white text-xs font-black shadow transition whitespace-nowrap ${
                v.bells && v.bells.length > 0
                  ? "bg-rose-600 hover:bg-rose-500 cursor-pointer"
                  : "bg-rose-950/40 text-slate-500 border border-white/10 opacity-50 cursor-not-allowed"
              }`}
              title="Chấm Sai TẤT CẢ các thí sinh đang có tín hiệu chuông CNV"
            >
              ✘ Chấm SAI
            </button>
          </div>

          {(() => {
            const hasJudged = Boolean(v.lastJudgedWrongAt || v.bells?.some((b) => b.judgedWrong));
            const hasUnjudgedAfterWrong = Boolean(
              v.lastJudgedWrongAt && v.bells?.some((b) => b.atMs && b.atMs > (v.lastJudgedWrongAt || 0) && !b.judgedWrong)
            );

            return (
              <>
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    disabled={!v.bells || v.bells.length === 0}
                    onClick={() => setShowClearBellsModal(true)}
                    className={`py-1.5 px-2 rounded-lg text-xs font-bold transition whitespace-nowrap ${
                      v.bells && v.bells.length > 0
                        ? "bg-rose-900/40 hover:bg-rose-800/60 text-rose-200 border border-rose-500/40 cursor-pointer"
                        : "bg-white/5 text-slate-600 opacity-50 cursor-not-allowed"
                    }`}
                    title={hasJudged ? "Tắt tín hiệu chuông và chốt loại quyền chơi VCNV" : "Chưa thể tắt: Chưa chốt Đúng hay Sai cho thí sinh có chuông!"}
                  >
                    🔕 Tắt tín hiệu chuông ({v.bells?.length || 0})
                  </button>
                  <button
                    type="button"
                    onClick={() => call("vcnv:revealAll")}
                    className="py-1.5 px-2 rounded-lg bg-white/10 hover:bg-white/15 text-slate-300 text-xs font-bold border border-white/10 cursor-pointer whitespace-nowrap"
                  >
                    Mở Toàn Bộ CNV
                  </button>
                </div>

                {/* Modal Cảnh báo Tắt Tín Hiệu Chuông VCNV */}
                {showClearBellsModal && (
                  <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/80 backdrop-blur-sm p-4">
                    <div className="w-full max-w-md rounded-2xl bg-[#0b1528] border-2 border-rose-500/80 shadow-[0_0_30px_rgba(244,63,94,0.4)] p-5 space-y-4 text-white animate-fade-in">
                      <div className="flex items-center gap-3 text-rose-400">
                        <span className="text-3xl">⚠️</span>
                        <h3 className="text-lg font-black uppercase tracking-wide">CẢNH BÁO TẮT TÍN HIỆU CHUÔNG</h3>
                      </div>
                      <p className="text-sm text-slate-300 leading-relaxed">
                        Hành động này sẽ <b>TẮT toàn bộ tín hiệu chuông</b> và <b>CHÍNH THỨC LOẠI quyền chơi VCNV</b> của các thí sinh sau:
                      </p>
                      <div className="rounded-lg bg-black/50 border border-white/10 p-3 space-y-1.5 max-h-48 overflow-y-auto">
                        {v.bells?.map((b, idx) => {
                          const s = state.seats[b.seat];
                          const isAfterWrong = Boolean(
                            v.lastJudgedWrongAt && b.atMs && b.atMs > v.lastJudgedWrongAt
                          );
                          return (
                            <div key={b.seat} className="flex items-center justify-between text-xs py-1 border-b border-white/5">
                              <span className="font-bold text-amber-200">
                                #{idx + 1}: TS{b.seat + 1} - {s?.name || `Ghế ${b.seat + 1}`}
                              </span>
                              {isAfterWrong ? (
                                <span className="text-[10px] text-rose-400 font-bold bg-rose-500/20 px-1.5 py-0.5 rounded">
                                  ⚠️ Bấm sau lần Sai!
                                </span>
                              ) : (
                                <span className="text-[10px] text-slate-400">Sẽ bị loại</span>
                              )}
                            </div>
                          );
                        })}
                      </div>

                      {!hasJudged && (
                        <div className="rounded-lg bg-amber-500/20 border border-amber-400/50 p-3 text-amber-200 text-xs font-bold leading-relaxed">
                          ⛔ <b>CHƯA THỂ TẮT CHUÔNG:</b> Bạn chưa chốt Đúng hay Sai cho bất kỳ thí sinh nào có chuông. Vui lòng bấm <b>✘ Chấm SAI</b> (hoặc ✔ Chấm ĐÚNG) trước khi tắt chuông!
                        </div>
                      )}

                      {hasJudged && hasUnjudgedAfterWrong && (
                        <div className="rounded-lg bg-rose-500/25 border border-rose-400/60 p-3 text-rose-200 text-xs font-bold leading-relaxed animate-pulse">
                          ⚠️ <b>CẢNH BÁO TẮT NHẦM:</b> Có thí sinh bấm chuông SAU thời điểm bạn vừa nhấn Chấm Sai gần nhất. Vui lòng kiểm tra kỹ trước khi xác nhận loại!
                        </div>
                      )}

                      <div className="text-xs text-amber-300/90 font-medium bg-amber-500/10 border border-amber-500/20 rounded p-2.5">
                        💡 MC/Host chỉ tắt tín hiệu chuông sau khi các thí sinh bấm chuông đã trả lời sai và bạn muốn tiếp tục lật mở các hàng ngang khác.
                      </div>
                      <div className="flex items-center justify-end gap-2 pt-2">
                        <button
                          type="button"
                          onClick={() => setShowClearBellsModal(false)}
                          className="px-4 py-2 rounded-lg bg-white/10 hover:bg-white/20 text-slate-200 text-xs font-bold cursor-pointer"
                        >
                          Hủy bỏ
                        </button>
                        <button
                          type="button"
                          disabled={!hasJudged}
                          onClick={() => {
                            call("vcnv:clearBells", { force: true });
                            setShowClearBellsModal(false);
                          }}
                          className={`px-4 py-2 rounded-lg text-xs font-black shadow transition ${
                            hasJudged
                              ? "bg-rose-600 hover:bg-rose-500 text-white cursor-pointer"
                              : "bg-rose-950/40 text-slate-500 border border-white/10 opacity-50 cursor-not-allowed"
                          }`}
                        >
                          Xác nhận Tắt & Loại thí sinh
                        </button>
                      </div>
                    </div>
                  </div>
                )}
              </>
            );
          })()}
        </div>
      </div>
    </div>
  );
}

// ───────────────────────────────────────────────────────────
// TĂNG TỐC DECK (Image 3 reference)
// ───────────────────────────────────────────────────────────
function TangTocDeck({ state, call }: { state: OlympiaState; call: Call }) {
  const tt = state.tangToc!;
  const seats = activeSeats(state);
  const [extraCorrectSeats, setExtraCorrectSeats] = useState<Record<number, boolean>>({});
  const [videoStatus, setVideoStatus] = useState<{ ready: boolean; progress: number; playing?: boolean } | null>(null);
  const [showVideoPoolModal, setShowVideoPoolModal] = useState(false);

  useEffect(() => {
    setExtraCorrectSeats({});
    setVideoStatus(null);
  }, [tt.qIdx]);

  useEffect(() => {
    if (typeof window === "undefined" || typeof BroadcastChannel === "undefined") return;
    const ch = new BroadcastChannel("quizorra_olympia_video_status");
    ch.onmessage = (e: MessageEvent) => {
      const d = e.data;
      if (!d) return;
      setVideoStatus({
        ready: Boolean(d.ready),
        progress: Number(d.progress ?? 0),
        playing: Boolean(d.playing),
      });
    };
    return () => ch.close();
  }, []);

  const isExactMatch = (ans: string | undefined): boolean => {
    if (!ans || !tt.correctAnswer) return false;
    const normUser = normalizeAnswer(ans);
    const userNoSpace = normUser.replace(/\s+/g, "");
    const userNoHyphen = normUser.replace(/[-]/g, "");
    const targetCandidates = new Set<string>();
    tt.correctAnswer
      .split(/[/|()]/)
      .map((s) => normalizeAnswer(s))
      .filter(Boolean)
      .forEach((s) => {
        targetCandidates.add(s);
        targetCandidates.add(s.replace(/\s+/g, ""));
        targetCandidates.add(s.replace(/[-]/g, ""));
      });
    return (
      targetCandidates.has(normUser) ||
      targetCandidates.has(userNoSpace) ||
      targetCandidates.has(userNoHyphen)
    );
  };

  return (
    <div className="space-y-2.5">
      {/* LIVE CONTESTANT SUBMISSIONS MONITOR */}
      <div className="rounded-xl bg-black/45 border border-cyan-500/30 p-2 space-y-1.5">
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
          <span className="font-black text-cyan-300 uppercase tracking-wider flex items-center gap-1.5">
            <span>⚡</span>
            <span>ĐÁP ÁN & THỜI GIAN TĂNG TỐC TRỰC TIẾP CỦA THÍ SINH</span>
          </span>
          <div className="flex items-center gap-2">
            {videoStatus && (
              <span
                className={`px-2 py-0.5 rounded-full border text-[10px] font-black whitespace-nowrap ${
                  videoStatus.ready
                    ? "bg-emerald-500/20 border-emerald-400/50 text-emerald-300"
                    : "bg-amber-500/20 border-amber-400/50 text-amber-300 animate-pulse"
                }`}
              >
                {videoStatus.ready
                  ? videoStatus.playing
                    ? "🎬 Video: Đang phát"
                    : "🎬 Video: ✓ Sẵn sàng"
                  : `🎬 Video: Đang tải ${videoStatus.progress}%`}
              </span>
            )}
            <span className="text-slate-400 text-[10px]">
              Đã gửi: {Object.keys(tt.submissions || {}).length}/{seats.length} thí sinh
            </span>
          </div>
        </div>
        <div className="flex flex-col gap-1.5">
          {seats.map((s) => {
            const sub = tt.submissions?.[s.id];
            const rankEntry = tt.ranking?.find((r) => r.seat === s.id);
            const exact = isExactMatch(sub?.answer);
            const isChecked = exact || Boolean(extraCorrectSeats[s.id]);

            return (
              <div
                key={s.id}
                className={`rounded-lg px-2.5 py-1.5 border flex items-center justify-between gap-2 transition ${
                  (rankEntry?.points ?? 0) > 0
                    ? "bg-emerald-950/60 border-emerald-400"
                    : rankEntry && (rankEntry.points ?? 0) === 0 && tt.phase === "graded"
                    ? "bg-rose-950/40 border-rose-500/40"
                    : sub?.answer
                    ? "bg-slate-900 border-cyan-500/40"
                    : "bg-slate-900/70 border-white/10"
                }`}
              >
                {/* Contestant Checkbox & Badge & Name */}
                <div className="w-40 sm:w-56 shrink-0 flex items-center gap-2 min-w-0">
                  {sub?.answer ? (
                    <label
                      className="flex items-center gap-1 cursor-pointer"
                      title={
                        exact
                          ? "Khớp hoàn toàn đáp án đề bài (Khóa)"
                          : "Đánh dấu chấm đúng cho thí sinh này"
                      }
                    >
                      <input
                        type="checkbox"
                        checked={isChecked}
                        disabled={exact || tt.phase === "graded"}
                        onChange={(e) =>
                          setExtraCorrectSeats((prev) => ({
                            ...prev,
                            [s.id]: e.target.checked,
                          }))
                        }
                        className="w-4 h-4 rounded text-emerald-500 bg-slate-900 border-white/20 focus:ring-emerald-400 cursor-pointer disabled:cursor-not-allowed"
                      />
                      {exact ? (
                        <span className="text-[10px] text-emerald-400 font-bold" title="Khớp đề (Khóa)">
                          🔒
                        </span>
                      ) : null}
                    </label>
                  ) : null}
                  <span className="px-1.5 py-0.5 rounded bg-cyan-500/20 border border-cyan-400/35 text-cyan-200 font-mono font-black text-[10px] shrink-0">
                    TS{s.id + 1}
                  </span>
                  <span
                    className="font-bold text-xs text-slate-100 whitespace-nowrap"
                    title={s.name || `Ghế ${s.id + 1}`}
                  >
                    {s.name || `Ghế ${s.id + 1}`}
                  </span>
                </div>

                {/* Live Answer + Edited History */}
                <div className="flex-1 min-w-0 rounded-md bg-black/55 border border-white/10 px-2.5 py-1 min-h-[30px] flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0 flex-wrap">
                    {sub?.answer ? (
                      <span
                        className="font-black text-xs sm:text-[13px] text-white uppercase tracking-wide break-words select-text"
                        title={sub.answer}
                      >
                        {sub.answer}
                      </span>
                    ) : (
                      <span className="text-[11px] text-slate-500 italic">Chưa gửi đáp án</span>
                    )}
                    {sub?.previousAnswer && (
                      <span className="text-[10px] text-slate-400 break-words">
                        (Trước đó: {sub.previousAnswer} · {((sub.previousMs || 0) / 1000).toFixed(2)}s)
                      </span>
                    )}
                  </div>
                </div>

                {/* Submission Timestamp & Graded Points */}
                <div className="flex items-center gap-1.5 shrink-0">
                  {sub ? (
                    <span className="px-2 py-0.5 rounded-md bg-amber-500/20 border border-amber-400/40 text-amber-300 font-mono font-black text-[11px] whitespace-nowrap">
                      {(sub.ms / 1000).toFixed(2)}s
                    </span>
                  ) : (
                    <span className="px-2 py-0.5 rounded-md bg-white/5 border border-white/10 text-slate-500 font-mono text-[10px] whitespace-nowrap">
                      --
                    </span>
                  )}
                  {(rankEntry?.points ?? 0) > 0 ? (
                    <span className="px-2 py-0.5 rounded-md bg-emerald-500/25 border border-emerald-400/50 text-[11px] font-black text-emerald-300 whitespace-nowrap">
                      +{rankEntry!.points}đ
                    </span>
                  ) : rankEntry && tt.phase === "graded" ? (
                    <span className="px-2 py-0.5 rounded-md bg-rose-500/20 border border-rose-400/40 text-[10px] font-bold text-rose-300 whitespace-nowrap">
                      0đ
                    </span>
                  ) : null}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-3 items-center">
        {/* Left: Chọn Câu Tăng Tốc (1 / 2 / 3 / 4) */}
        <div className="space-y-1.5">
          <div className="text-xs font-bold text-slate-400 uppercase">CHỌN CÂU HỎI</div>
          <div className="grid grid-cols-4 gap-1.5">
            {[0, 1, 2, 3].map((idx) => {
              const isCur = tt.qIdx === idx;
              return (
                <button
                  key={idx}
                  type="button"
                  onClick={() => call("tt:selectQuestion", { qIdx: idx })}
                  className={`py-2.5 rounded-lg text-sm font-black border transition cursor-pointer flex items-center justify-center ${
                    isCur
                      ? "bg-cyan-600/35 border-cyan-400 text-cyan-100 shadow-[0_0_12px_rgba(34,211,238,0.3)]"
                      : "bg-white/5 border-white/10 text-slate-300 hover:bg-white/10"
                  }`}
                >
                  {idx + 1}
                </button>
              );
            })}
          </div>
        </div>

        {/* Center: Controls */}
        <div className="space-y-2 flex flex-col items-center">
          <div className="w-full grid grid-cols-2 gap-1.5">
            <button
              type="button"
              onClick={() => call("tt:show")}
              className="py-2 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-black shadow flex items-center justify-center gap-1.5 cursor-pointer uppercase tracking-wider"
              title="Hiện câu hỏi lên màn hình"
            >
              <span>▶</span>
              <span>{tt.phase === "ranking" || tt.phase === "graded" ? "Xem lại Câu Hỏi" : "Hiện Câu Hỏi"}</span>
            </button>

            <button
              type="button"
              onClick={() => call("tt:toggleAnswerImage")}
              className={`py-2 rounded-xl text-xs font-bold border shadow flex items-center justify-center gap-1.5 cursor-pointer ${
                tt.showAnswerImage
                  ? "bg-amber-400 text-slate-950 border-amber-300 font-black animate-pulse"
                  : "bg-slate-800 hover:bg-slate-700 text-amber-300 border-amber-400/40"
              }`}
              title="Chuyển đổi hiển thị giữa ảnh câu hỏi và ảnh đáp án"
            >
              <span>🖼️</span>
              <span>{tt.showAnswerImage ? "Ẩn Ảnh ĐA" : "Ảnh Đáp Án"}</span>
            </button>
          </div>

          <button
            type="button"
            onClick={() => {
              if (
                window.confirm(
                  "Bạn có chắc chắn muốn ĐỔI CÂU DỰ PHÒNG thay thế cho câu Tăng Tốc này? (Dùng khi gặp sự cố kỹ thuật lộ đáp án)"
                )
              ) {
                call("tt:swapBackup");
              }
            }}
            className="w-full py-1.5 rounded-xl bg-amber-600/20 hover:bg-amber-600/30 text-amber-300 text-xs font-bold border border-amber-500/40 shadow flex items-center justify-center gap-1.5 cursor-pointer"
            title="Tráo câu hỏi dự phòng khẩn cấp khi hệ thống gặp lỗi"
          >
            <span>🔄</span>
            <span>Đổi câu dự phòng (Khẩn cấp)</span>
          </button>

          <div className="w-full grid grid-cols-2 gap-1.5">
            <button
              type="button"
              onClick={() => setShowVideoPoolModal(true)}
              className="py-1.5 rounded-xl bg-cyan-500/20 hover:bg-cyan-500/30 text-cyan-200 text-[11px] font-black border border-cyan-400/40 shadow flex items-center justify-center gap-1 cursor-pointer"
              title="Mở Kho Câu Hỏi Video Tăng Tốc (10 chủ đề × bản 30s & 40s)"
            >
              <span>🎬</span>
              <span>Kho Video Q4 ({uses40sTangTocQ4(state.rulesetId) ? "40s" : "30s"})</span>
            </button>
            <button
              type="button"
              onClick={() => {
                const curPoolId = tt.questions[3]?.videoPoolId;
                const candidates = TANG_TOC_VIDEO_POOL.filter((e) => e.id !== curPoolId);
                const pick = candidates[Math.floor(Math.random() * candidates.length)] || TANG_TOC_VIDEO_POOL[0];
                if (pick) call("tt:pickVideoPool", { videoPoolId: pick.id });
              }}
              className="py-1.5 rounded-xl bg-indigo-500/20 hover:bg-indigo-500/30 text-indigo-200 text-[11px] font-black border border-indigo-400/40 shadow flex items-center justify-center gap-1 cursor-pointer"
              title="Đổi ngẫu nhiên một video mới từ Kho Video cho Câu 4"
            >
              <span>🎲</span>
              <span>Random Video Q4</span>
            </button>
          </div>

          <TangTocVideoPoolModal
            open={showVideoPoolModal}
            onClose={() => setShowVideoPoolModal(false)}
            rulesetId={state.rulesetId}
            activeVideoPoolId={tt.questions[3]?.videoPoolId}
            onSelectEntry={(entry) => call("tt:pickVideoPool", { videoPoolId: entry.id })}
          />

          <button
            type="button"
            onClick={() => {
              const timer = state.tangToc?.timer;
              const isRunning = Boolean(
                timer &&
                timer.startedAt != null &&
                Date.now() - timer.startedAt < timer.remainingMs
              );
              if (isRunning) {
                if (window.confirm("Thời gian Tăng tốc đang chạy! Bạn có chắc chắn muốn đếm lại từ đầu?")) {
                  call("tt:timer");
                }
              } else {
                call("tt:timer");
              }
            }}
            className="w-full py-2.5 rounded-xl bg-purple-700 hover:bg-purple-600 text-white text-sm font-black shadow-lg shadow-purple-600/20 flex items-center justify-center gap-1.5 cursor-pointer uppercase tracking-wider"
          >
            <span>Bắt đầu đếm giờ (T)</span>
          </button>

          {/* 3-Step Independent Reveal & Grade Controls */}
          <div className="w-full grid grid-cols-3 gap-1.5">
            <button
              type="button"
              onClick={() => {
                if (tt.phase === "ranking" || tt.phase === "graded") {
                  call(tt.viewMode === "question" ? "tt:viewRanking" : "tt:viewQuestion");
                } else {
                  call("tt:reveal");
                }
              }}
              className="py-2 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white text-[11px] font-black shadow cursor-pointer flex items-center justify-center gap-1"
              title="Bước 1: Hiện bảng đáp án hoặc chuyển đổi xem lại câu hỏi"
            >
              <span>{tt.phase === "ranking" || tt.phase === "graded" ? (tt.viewMode === "question" ? "👁" : "❓") : "👁"}</span>
              <span className="">
                {tt.phase === "ranking" || tt.phase === "graded"
                  ? tt.viewMode === "question"
                    ? "Bảng ĐA (R)"
                    : "Xem lại Câu"
                  : "Hiện ĐA TS (R)"}
              </span>
            </button>
            <button
              type="button"
              onClick={() => call("tt:revealCorrect")}
              className={`py-2 rounded-lg text-[11px] font-black shadow cursor-pointer flex items-center justify-center gap-1 ${
                state.tangToc?.revealedCorrectAnswer
                  ? "bg-amber-400 text-slate-950 font-black"
                  : "bg-amber-600 hover:bg-amber-500 text-white"
              }`}
              title="Bước 2: Hiện đáp án đúng của chương trình (làm tối các đáp án sai)"
            >
              <span>⭐</span>
              <span>{state.tangToc?.revealedCorrectAnswer ? "Đã hiện ĐA" : "Hiện ĐA Đúng"}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                const allCorrectSeats = seats
                  .filter((s) => {
                    const sub = tt.submissions?.[s.id];
                    return isExactMatch(sub?.answer) || Boolean(extraCorrectSeats[s.id]);
                  })
                  .map((s) => s.id);
                call("tt:grade", { correctSeats: allCorrectSeats });
              }}
              className="py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-black shadow cursor-pointer flex items-center justify-center gap-1"
              title="Bước 3: Chấm điểm tự động (+40/+30/+20/+10) cho các thí sinh được tick"
            >
              <span>✔</span>
              <span>Chấm Điểm (Enter)</span>
            </button>
          </div>

          <button
            type="button"
            onClick={() => call("tt:next")}
            className="w-full py-2 rounded-xl bg-gradient-to-r from-sky-600 to-cyan-500 hover:from-sky-500 hover:to-cyan-400 text-white text-xs font-black shadow flex items-center justify-center gap-1.5 cursor-pointer uppercase tracking-wider"
          >
            <span>Câu tiếp</span>
            <span>⏭</span>
          </button>
        </div>

        {/* Right: Nền chờ đáp án & Tạm ẩn đồ hoạ & Dừng nhạc nền */}
        <div className="space-y-1.5">
          <button
            type="button"
            onClick={() => call("tt:blank")}
            className={`w-full py-2 rounded-xl text-xs font-bold border transition cursor-pointer flex items-center justify-center gap-1.5 ${
              tt.showWaitingBg
                ? "bg-amber-500/30 border-amber-400 text-amber-200 shadow-[0_0_12px_rgba(245,158,11,0.35)] font-black"
                : "bg-white/10 hover:bg-white/15 text-slate-200 border-white/10"
            }`}
            title="Bật/Tắt nền chờ trống (Xanh công nghệ V3 hoặc Xám theme cổ điển) mà không ảnh hưởng trạng thái câu hỏi"
          >
            <span>🖼️</span>
            <span>{tt.showWaitingBg ? "Nền chờ: ĐANG BẬT (W)" : "Nền chờ trống (W)"}</span>
          </button>
          <button
            type="button"
            onClick={() => call("tt:toggleHideOverlay")}
            className={`w-full py-2 rounded-xl text-xs font-bold border transition cursor-pointer flex items-center justify-center gap-1.5 ${
              tt.hideOverlay
                ? "bg-purple-600/40 border-purple-400 text-purple-200 shadow-[0_0_12px_rgba(168,85,247,0.35)] font-black"
                : "bg-white/10 hover:bg-white/15 text-slate-200 border-white/10"
            }`}
            title="Tạm ẩn đồ hoạ 2D câu hỏi/đáp án để khoe toàn cảnh trường quay 3D, MC và bục thí sinh (timer và đáp án vẫn chạy ngầm)"
          >
            <span>{tt.hideOverlay ? "🙈" : "👁️"}</span>
            <span>{tt.hideOverlay ? "Đồ hoạ: ĐANG ẨN (H)" : "Tạm ẩn đồ hoạ (H)"}</span>
          </button>
          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              onClick={() => call("tt:blankSpace")}
              className="py-1.5 rounded-xl bg-slate-700 hover:bg-slate-600 text-slate-200 text-xs font-bold cursor-pointer flex items-center justify-center gap-1"
              title="Phát âm hiệu Ô trống (6_NhacKhac/blank_space) cho câu hỏi điền khuyết"
            >
              <span>■</span>
              <span>Ô Trống</span>
            </button>
            <button
              type="button"
              onClick={() => call("audio:stop_bgm")}
              className="py-1.5 rounded-xl bg-rose-600/30 hover:bg-rose-600/40 text-rose-200 text-xs font-bold border border-rose-500/30 cursor-pointer flex items-center justify-center gap-1"
            >
              <span>🔇</span>
              <span>Dừng nhạc nền</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

// ───────────────────────────────────────────────────────────
// VỀ ĐÍCH DECK (Image 4 reference)
// ───────────────────────────────────────────────────────────
function VeDichDeck({
  state,
  call,
}: {
  state: OlympiaState;
  call: Call;
}) {
  const vd = state.veDich!;
  const effectiveShowSubject = Boolean(state?.showSubject ?? state?.khoiDong?.showSubject);
  const isO22 = state.rulesetId === "O22";
  const o22Quarter = (state.o22Quarter ?? 1) as O22Quarter;
  const rs = resolveEffectiveVeDichRules(state.rulesetId, o22Quarter);
  const isTwoQuestionTurn = rs.questionsPerSeat === 2;
  const isPresetPackageMode = rs.selectionMode === "presetPackages" && Boolean(rs.presetPackages);
  const presetEntries = useMemo(
    () => (isPresetPackageMode && rs.presetPackages ? Object.entries(rs.presetPackages) : []),
    [isPresetPackageMode, rs.presetPackages]
  );
  const allowedPointOptions = rs.pointOptions;

  const [selectedPresetKey, setSelectedPresetKey] = useState<string>("60");
  const [pkgQ1, setPkgQ1] = useState<number>(allowedPointOptions[0] ?? 20);
  const [pkgQ2, setPkgQ2] = useState<number>(isTwoQuestionTurn ? (allowedPointOptions[1] ?? 40) : allowedPointOptions[0] ?? 20);
  const [pkgQ3, setPkgQ3] = useState<number>(allowedPointOptions[0] ?? 20);
  const [customThoaiText, setCustomThoaiText] = useState<string>("");
  const [thoaiRole, setThoaiRole] = useState<"auto" | "ngoc_huy" | "khanh_vy">("auto");
  const [dramaticCountdown, setDramaticCountdown] = useState<number | null>(null);
  const lastStealBuzzedRef = useRef<number | null>(null);
  const stealerSeat = vd.steal?.buzzedSeat ?? null;
  const stealerName = stealerSeat != null ? seatName(state, stealerSeat) : "";
  const ownerSeat = vd.order[vd.turnIdx];
  const ownerName = seatName(state, ownerSeat);
  const ownerScore = state.seats[ownerSeat]?.score ?? 0;

  useEffect(() => {
    if (vd.phase !== "stealing" || stealerSeat == null) {
      lastStealBuzzedRef.current = null;
      setDramaticCountdown(null);
      cancelDramaticStealCall();
      return;
    }

    lastStealBuzzedRef.current = stealerSeat;
    setDramaticCountdown(2.5);

    const startTime = Date.now();
    const interval = setInterval(() => {
      const elapsed = (Date.now() - startTime) / 1000;
      const remaining = Math.max(0, 2.5 - elapsed);
      setDramaticCountdown(remaining);
      if (remaining <= 0) {
        clearInterval(interval);
      }
    }, 100);

    return () => {
      clearInterval(interval);
      cancelDramaticStealCall();
    };
  }, [stealerSeat, vd.phase, stealerName]);

  useEffect(() => {
    const opts = rs.pointOptions;
    if (!opts.includes(pkgQ1)) setPkgQ1(opts[0] ?? 20);
    if (!opts.includes(pkgQ2)) setPkgQ2(isTwoQuestionTurn ? (opts[1] ?? 40) : opts[0] ?? 20);
    if (!opts.includes(pkgQ3)) setPkgQ3(opts[opts.length - 1] ?? opts[0] ?? 30);
  }, [isTwoQuestionTurn, state.rulesetId, state.o22Quarter, rs.pointOptions, pkgQ1, pkgQ2, pkgQ3]);

  return (
    <div className="space-y-2.5">
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        {/* Left: Khởi tạo lượt thi, Lên sân khấu/Trở về, Mở chọn gói đồ họa, Xác nhận gói */}
        <div className="space-y-1.5">
          <div className="text-xs font-bold text-slate-400 uppercase">Khởi tạo lượt thi</div>
          <div className="flex items-center gap-1 flex-wrap">
            <span className="text-[10px] text-slate-400 font-bold">Thí sinh:</span>
            {vd.order.map((id) => {
              const isCur = id === vd.order[vd.turnIdx];
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => call("vd:setSeat", { seat: id })}
                  className={`px-2 py-0.5 rounded text-xs font-black border transition cursor-pointer ${
                    isCur
                      ? "bg-amber-400 text-slate-950 border-amber-300 shadow font-black"
                      : "bg-white/5 border-white/10 text-slate-300 hover:bg-white/10"
                  }`}
                  title={`Chọn ${seatName(state, id)} lên sân khấu`}
                >
                  TS{id + 1}
                </button>
              );
            })}
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              onClick={() => call("vd:onStage")}
              className={`py-1.5 rounded-lg text-white text-xs font-bold shadow cursor-pointer transition ${
                vd.phase === "idle" && !vd.onStage
                  ? "bg-cyan-600 hover:bg-cyan-500 font-black animate-pulse border border-cyan-300"
                  : vd.onStage
                  ? "bg-emerald-700/80 text-emerald-200 border border-emerald-500/40"
                  : "bg-cyan-600 hover:bg-cyan-500"
              }`}
            >
              {vd.onStage ? "✓ Đã lên sân khấu" : "Lên sân khấu"}
            </button>
            <button
              type="button"
              onClick={() => call("vd:finishTurn")}
              className="py-1.5 rounded-lg bg-slate-700 hover:bg-slate-600 text-slate-300 text-xs font-bold shadow cursor-pointer"
            >
              Trở về vị trí
            </button>
            <button
              type="button"
              onClick={() => call("system:toggleSubject")}
              title="Bật/tắt hiển thị lĩnh vực câu hỏi trên màn hình đồ hoạ phát sóng"
              className={`py-1.5 px-2.5 rounded-lg text-xs font-bold border transition cursor-pointer flex items-center justify-center gap-1 ${
                effectiveShowSubject
                  ? "bg-amber-400 text-slate-950 border-amber-300 shadow-md font-black"
                  : "bg-white/5 border-white/10 text-slate-400 hover:text-slate-200 hover:bg-white/10"
              }`}
            >
              <span>📚 Lĩnh vực:</span>
              <span>{effectiveShowSubject ? "HIỆN" : "ẨN"}</span>
            </button>
          </div>

          {/* Mở bảng chọn gói đồ họa: Hiển thị khi thí sinh đã lên sân khấu hoặc đang chọn gói */}
          {(vd.onStage || vd.phase === "choosing") && (
            <button
              type="button"
              onClick={() => call("vd:showPackageGraphic")}
              className={`w-full py-1.5 rounded-lg text-white text-xs font-black shadow cursor-pointer transition ${
                vd.phase === "idle" && vd.onStage
                  ? "bg-cyan-600 hover:bg-cyan-500 border border-cyan-300 animate-pulse"
                  : vd.phase === "choosing"
                  ? "bg-emerald-700/80 text-emerald-200 border border-emerald-500/40"
                  : "bg-cyan-600 hover:bg-cyan-500"
              }`}
            >
              {vd.phase === "choosing" ? "✓ Đang mở bảng chọn gói" : "🎨 Mở bảng chọn gói đồ họa"}
            </button>
          )}

          {/* Gói Câu Hỏi: Preset 40/60/80 for O13–O19 (O13–O14: 4 câu, O15–O19: 3 câu), or per-question dropdowns for O20+ */}
          <div className="space-y-1.5 bg-[#162032] p-2 rounded-lg border border-white/5">
            <div className="flex items-center justify-between text-[11px] font-bold text-amber-300">
              <span>GÓI CÂU HỎI ({state.rulesetId})</span>
              <span className="text-[10px] text-amber-400 font-normal">
                {isPresetPackageMode
                  ? `Gói cố định (${rs.questionsPerSeat} câu)`
                  : `Mức điểm: ${allowedPointOptions.map((p) => `${p}đ`).join(" / ")}`}
              </span>
            </div>
            {isPresetPackageMode && rs.presetPackages ? (
              <>
                <div className="grid grid-cols-3 gap-1.5">
                  {presetEntries.map(([key, pts]) => {
                    const isSelected = selectedPresetKey === key;
                    return (
                      <button
                        key={key}
                        type="button"
                        onClick={() => setSelectedPresetKey(key)}
                        className={`py-1.5 px-1 rounded-lg border text-center transition cursor-pointer ${
                          isSelected
                            ? "bg-amber-500/25 border-amber-400 text-amber-200 shadow-[0_0_10px_rgba(251,191,36,0.25)]"
                            : "bg-black/35 border-white/15 text-slate-300 hover:bg-white/10"
                        }`}
                      >
                        <div className="text-sm font-black leading-tight">{key}đ</div>
                        <div className="text-[9px] text-slate-300/90 font-semibold mt-0.5 tracking-tight">
                          {pts.join("-")}
                        </div>
                      </button>
                    );
                  })}
                </div>
                <button
                  type="button"
                  onClick={() => {
                    const activeKey = rs.presetPackages?.[selectedPresetKey]
                      ? selectedPresetKey
                      : presetEntries[0]?.[0] ?? "60";
                    const pts = rs.presetPackages?.[activeKey] ?? [10, 20, 30];
                    call("vd:confirmPackage", { points: pts });
                  }}
                  className="w-full mt-1 py-1.5 rounded-lg bg-teal-600 hover:bg-teal-500 text-white text-xs font-black shadow cursor-pointer"
                >
                  ✔ Xác nhận gói{" "}
                  {rs.presetPackages[selectedPresetKey]
                    ? `${selectedPresetKey}đ (${rs.presetPackages[selectedPresetKey].length} câu)`
                    : ""}
                </button>
              </>
            ) : (
              <>
                {isTwoQuestionTurn ? (
                  <div className="grid grid-cols-2 gap-1.5">
                    <div>
                      <span className="text-[10px] text-slate-400">Câu 1</span>
                      <select
                        value={pkgQ1}
                        onChange={(e) => setPkgQ1(Number(e.target.value))}
                        className="w-full bg-black/40 border border-white/20 rounded p-1 text-xs text-white"
                      >
                        {allowedPointOptions.map((pt) => (
                          <option key={pt} value={pt}>
                            {pt}đ
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <span className="text-[10px] text-slate-400">Câu 2</span>
                      <select
                        value={pkgQ2}
                        onChange={(e) => setPkgQ2(Number(e.target.value))}
                        className="w-full bg-black/40 border border-white/20 rounded p-1 text-xs text-white"
                      >
                        {allowedPointOptions.map((pt) => (
                          <option key={pt} value={pt}>
                            {pt}đ
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                ) : (
                  <div className="grid grid-cols-3 gap-1">
                    <div>
                      <span className="text-[10px] text-slate-400">Câu 1</span>
                      <select
                        value={pkgQ1}
                        onChange={(e) => setPkgQ1(Number(e.target.value))}
                        className="w-full bg-black/40 border border-white/20 rounded p-1 text-xs text-white"
                      >
                        {allowedPointOptions.map((pt) => (
                          <option key={pt} value={pt}>
                            {pt}đ
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <span className="text-[10px] text-slate-400">Câu 2</span>
                      <select
                        value={pkgQ2}
                        onChange={(e) => setPkgQ2(Number(e.target.value))}
                        className="w-full bg-black/40 border border-white/20 rounded p-1 text-xs text-white"
                      >
                        {allowedPointOptions.map((pt) => (
                          <option key={pt} value={pt}>
                            {pt}đ
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <span className="text-[10px] text-slate-400">Câu 3</span>
                      <select
                        value={pkgQ3}
                        onChange={(e) => setPkgQ3(Number(e.target.value))}
                        className="w-full bg-black/40 border border-white/20 rounded p-1 text-xs text-white"
                      >
                        {allowedPointOptions.map((pt) => (
                          <option key={pt} value={pt}>
                            {pt}đ
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                )}

                {/* ✔ Xác nhận gói */}
                <button
                  type="button"
                  onClick={() =>
                    call("vd:confirmPackage", {
                      points: isTwoQuestionTurn ? [pkgQ1, pkgQ2] : [pkgQ1, pkgQ2, pkgQ3],
                    })
                  }
                  className="w-full mt-1.5 py-1.5 rounded-lg bg-teal-600 hover:bg-teal-500 text-white text-xs font-black shadow cursor-pointer"
                >
                  ✔ Xác nhận gói ({isTwoQuestionTurn ? `${pkgQ1 + pkgQ2}đ` : `${pkgQ1 + pkgQ2 + pkgQ3}đ`})
                </button>
              </>
            )}
          </div>
        </div>

        {/* Center: Star of hope, Timer, Evaluation, Câu tiếp */}
        <div className="space-y-2 flex flex-col items-center">
          {/* Hope Star Yes / No Controls (per-question convenience before revealing question) */}
          <div className="w-full grid grid-cols-2 gap-1.5">
            <button
              type="button"
              onClick={() => call("vd:hopeStar")}
              className={`py-2 rounded-xl text-[11px] font-black border shadow flex items-center justify-center gap-1 cursor-pointer uppercase transition ${
                vd.hopeStarActive
                  ? "bg-yellow-400 border-yellow-300 text-black shadow-yellow-400/30 animate-pulse"
                  : "bg-amber-500/10 border-amber-400/30 text-amber-300 hover:bg-amber-500/20"
              }`}
              title="Bật/Tắt Ngôi Sao Hy Vọng cho câu tiếp theo (Phím S)"
            >
              <span>⭐</span>
              <span>Chọn NSHV (S)</span>
            </button>
            <button
              type="button"
              onClick={() => call("vd:declineHopeStar")}
              className="py-2 rounded-xl text-[11px] font-bold border shadow flex items-center justify-center gap-1 cursor-pointer uppercase transition bg-slate-700/70 hover:bg-slate-600 border-white/15 text-slate-200"
              title="Xác nhận không chọn Ngôi Sao Hy Vọng (không tự nhảy câu)"
            >
              <span>🚫</span>
              <span>Không NSHV</span>
            </button>
          </div>

          {/* Return Camera to Main Contestant + Restore Graphics WITHOUT advancing question */}
          <button
            type="button"
            onClick={() => call("vd:focusOwnerWithGraphics")}
            className="w-full py-1.5 rounded-xl bg-sky-600/20 hover:bg-sky-600/35 border border-sky-400/40 text-sky-200 text-[11px] font-bold shadow flex items-center justify-center gap-1.5 cursor-pointer transition"
            title="Chuyển camera về thí sinh chính & hiện lại đồ họa mà không đổi sang câu hỏi mới"
          >
            <span>🎥</span>
            <span>Về TS chính &amp; Hiện đồ hoạ</span>
          </button>

          {vd.current?.q?.media && vd.current.q.mediaType === "video" && (
            <div className="w-full mb-2 p-2 rounded-xl bg-sky-950/50 border border-sky-500/40 flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => call("vd:playVideo")}
                className="flex-1 py-2 px-2.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-black uppercase cursor-pointer"
              >
                🎬 {vd.videoModal?.open ? "Phát lại Video" : "Phát Video Câu Hỏi"}
              </button>
              {vd.videoModal?.open && (
                <button
                  type="button"
                  onClick={() => call("vd:closeVideo")}
                  className="py-2 px-3 rounded-lg bg-rose-700 hover:bg-rose-600 text-white text-xs font-bold uppercase cursor-pointer"
                >
                  ✕ Đóng
                </button>
              )}
              <label className="flex items-center gap-1 text-[11px] text-sky-200 cursor-pointer select-none px-1">
                <input
                  type="checkbox"
                  checked={vd.videoModal?.autoClose !== false}
                  onChange={(e) => call("vd:toggleAutoCloseVideo", { enabled: e.target.checked })}
                />
                Tự đóng
              </label>
            </div>
          )}
          <div className="w-full grid grid-cols-2 gap-1.5">
            <button
              type="button"
              onClick={() => call("vd:timer")}
              className="py-2.5 rounded-xl bg-purple-700 hover:bg-purple-600 text-white text-xs font-black shadow uppercase cursor-pointer"
            >
              Tính Giờ Thi (T)
            </button>
            <button
              type="button"
              onClick={() => call("vd:practiceTimer")}
              className={`py-2.5 rounded-xl text-xs font-bold shadow uppercase cursor-pointer border transition ${
                vd.practiceTimerActive
                  ? "bg-amber-600 hover:bg-amber-500 text-white border-amber-300 ring-2 ring-amber-400/50"
                  : "bg-slate-700 hover:bg-slate-600 text-slate-300 border-transparent"
              }`}
            >
              Tính Giờ Thực Hành
            </button>
          </div>

          {(() => {
            const vdTimerStarted = Boolean(
              vd.timer && (vd.timer.startedAt != null || vd.timer.remainingMs < vd.timer.totalMs || vd.practiceTimerActive)
            );
            const canGradeNow = vd.phase === "thinking" && vdTimerStarted;
            const canOpenStealNow =
              (vd.phase === "thinking" && vdTimerStarted) ||
              vd.phase === "stealing" ||
              (vd.phase === "result" && vd.lastVerdict === "wrong");
            return (
              <div className="w-full space-y-1.5">
                <div className="w-full grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={!canGradeNow}
                    onClick={() => call("vd:correct", { requireTimer: true })}
                    className={`py-2 rounded-xl text-white text-xs font-black shadow uppercase tracking-wider flex items-center justify-center gap-1 transition ${
                      canGradeNow
                        ? "bg-emerald-600 hover:bg-emerald-500 cursor-pointer"
                        : "bg-slate-800/70 text-slate-400 border border-white/10 cursor-not-allowed opacity-60"
                    }`}
                    title={canGradeNow ? "Chấm Đúng (Enter)" : "Vui lòng bấm Tính Giờ trước khi chấm Đúng/Sai"}
                  >
                    <span>✔</span>
                    <span>ĐÚNG (Enter)</span>
                  </button>
                  <button
                    type="button"
                    disabled={!canOpenStealNow}
                    onClick={() => call("vd:openSteal", { requireTimer: true })}
                    className={`py-2 rounded-xl text-white text-xs font-black shadow uppercase tracking-wider flex items-center justify-center gap-1 transition ${
                      canOpenStealNow
                        ? "bg-gradient-to-r from-rose-600 to-amber-600 hover:from-rose-500 hover:to-amber-500 cursor-pointer"
                        : "bg-slate-800/70 text-slate-400 border border-white/10 cursor-not-allowed opacity-60"
                    }`}
                    title={
                      canOpenStealNow
                        ? "Trả lời sai & Mở quyền cướp điểm 5s cho các thí sinh còn lại"
                        : "Vui lòng bấm Tính Giờ trước khi chấm Sai & Mở cướp 5s"
                    }
                  >
                    <span>✘</span>
                    <span>SAI & MỞ CƯỚP 5S (Bksp)</span>
                  </button>
                </div>
                {vd.lastGradeUndo && (vd.phase === "result" || vd.phase === "stealing") && (
                  <button
                    type="button"
                    onClick={() => call("vd:undoGrade")}
                    className="w-full py-1.5 rounded-xl bg-amber-500/20 hover:bg-amber-500/35 border border-amber-400/60 text-amber-200 text-xs font-black uppercase tracking-wider cursor-pointer flex items-center justify-center gap-1.5 transition"
                    title="Hoàn tác thao tác chấm Đúng/Sai vừa rồi và quay lại trạng thái đang thi câu này"
                  >
                    <span>↩</span>
                    <span>Quay lại / Hoàn tác chấm câu này</span>
                  </button>
                )}
              </div>
            );
          })()}

          {/* Bảng Thoại MC Về Đích Linh Hoạt */}
          <div className="w-full rounded-xl bg-violet-950/35 border border-fuchsia-400/30 p-2 space-y-1.5">
            <div className="flex items-center justify-between gap-1">
              <span className="text-[10px] font-black text-fuchsia-300 uppercase tracking-wider">📢 Bảng Thoại Về Đích</span>
              <select
                value={thoaiRole}
                onChange={(e) => setThoaiRole(e.target.value as any)}
                className="bg-black/50 border border-fuchsia-500/30 rounded px-1.5 py-0.5 text-[10px] text-fuchsia-200 font-bold"
                title="Chọn giọng MC phát thoại"
              >
                <option value="auto">MC Tự động</option>
                <option value="ngoc_huy">Ngọc Huy</option>
                <option value="khanh_vy">Khánh Vy</option>
              </select>
            </div>
            <div className="grid grid-cols-2 gap-1">
              <button
                type="button"
                onClick={() => {
                  const nextPts = vd.current?.points ?? vd.packages[ownerSeat]?.[Math.max(0, vd.qIdx + 1)]?.points ?? 20;
                  call("tts:command", {
                    action: "custom",
                    round: "veDich",
                    ...(thoaiRole !== "auto" ? { role: thoaiRole } : { role: "khanh_vy" }),
                    text: `Với câu hỏi ${nextPts} điểm này, bạn ${ownerName} có muốn lựa chọn Ngôi sao hy vọng không?`,
                  });
                }}
                className="py-1.5 px-2 rounded-lg bg-amber-500/20 hover:bg-amber-500/35 border border-amber-400/40 text-amber-200 text-[11px] font-bold leading-tight text-center cursor-pointer break-words"
                title="MC hỏi thí sinh có muốn đặt Ngôi sao hy vọng không"
              >
                ⭐ Hỏi chọn Sao?
              </button>
              <button
                type="button"
                onClick={() => {
                  const nextPts = vd.current?.points ?? vd.packages[ownerSeat]?.[Math.max(0, vd.qIdx + 1)]?.points ?? 20;
                  call("tts:command", {
                    action: "custom",
                    round: "veDich",
                    ...(thoaiRole !== "auto" ? { role: thoaiRole } : { role: "ngoc_huy" }),
                    text: `Không chọn Ngôi sao hy vọng. Mời bạn ${ownerName} lắng nghe câu hỏi ${nextPts} điểm!`,
                  });
                }}
                className="py-1.5 px-2 rounded-lg bg-slate-700/60 hover:bg-slate-600/80 border border-white/15 text-slate-200 text-[11px] font-bold leading-tight text-center cursor-pointer break-words"
                title="Báo không chọn Ngôi sao hy vọng và dẫn vào câu hỏi"
              >
                🚫 Không chọn Sao
              </button>
              <button
                type="button"
                onClick={() => {
                  call("tts:command", {
                    action: "ve_dich_steal_call",
                    round: "veDich",
                    ...(thoaiRole !== "auto" ? { role: thoaiRole } : {}),
                  });
                }}
                className="py-1.5 px-2 rounded-lg bg-gradient-to-r from-violet-600 to-fuchsia-600 hover:from-violet-500 hover:to-fuchsia-500 text-white text-[11px] font-black leading-tight text-center cursor-pointer break-words"
                title="Phát khẩu lệnh MC: Mời các bạn còn lại giành quyền trả lời!"
              >
                📢 Mời cướp điểm
              </button>
              <button
                type="button"
                onClick={() =>
                  call("tts:command", {
                    action: "custom",
                    round: "veDich",
                    ...(thoaiRole !== "auto" ? { role: thoaiRole } : { role: "khanh_vy" }),
                    text: `Bạn ${ownerName} hiện đang có ${ownerScore} điểm, hãy giữ sự bình tĩnh và tự tin nhất nhé!`,
                  })
                }
                className="py-1.5 px-2 rounded-lg bg-cyan-600/30 hover:bg-cyan-600/45 border border-cyan-400/40 text-cyan-200 text-[11px] font-bold leading-tight text-center cursor-pointer break-words"
                title="Lời dẫn đệm / cổ vũ tinh thần thí sinh đang thi"
              >
                💬 Cổ vũ / Đệm
              </button>
              <button
                type="button"
                onClick={() =>
                  call("tts:command", {
                    action: "custom",
                    round: "veDich",
                    ...(thoaiRole !== "auto" ? { role: thoaiRole } : { role: "ngoc_huy" }),
                    text: `Bạn ${ownerName} đã hoàn thành phần thi Về Đích với số điểm ${ownerScore} điểm. Xin mời bạn trở về vị trí!`,
                  })
                }
                className="col-span-2 py-1.5 px-2 rounded-lg bg-emerald-700/35 hover:bg-emerald-700/55 border border-emerald-400/35 text-emerald-200 text-[11px] font-bold leading-tight text-center cursor-pointer break-words"
                title="MC tổng kết điểm lượt Về Đích của thí sinh và mời về vị trí"
              >
                🏁 Chốt lượt & Mời về vị trí ({ownerScore}đ)
              </button>
            </div>
            <div className="flex items-center gap-1">
              <input
                type="text"
                value={customThoaiText}
                onChange={(e) => setCustomThoaiText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && customThoaiText.trim()) {
                    e.preventDefault();
                    call("tts:command", {
                      action: "custom",
                      round: "veDich",
                      ...(thoaiRole !== "auto" ? { role: thoaiRole } : {}),
                      text: customThoaiText.trim(),
                    });
                    setCustomThoaiText("");
                  }
                }}
                placeholder="Nhập câu thoại tuỳ chỉnh cho MC..."
                className="flex-1 min-w-0 bg-black/50 border border-white/15 rounded-lg px-2 py-1 text-[11px] text-white placeholder-slate-500"
              />
              <button
                type="button"
                onClick={() => {
                  if (!customThoaiText.trim()) return;
                  call("tts:command", {
                    action: "custom",
                    round: "veDich",
                    ...(thoaiRole !== "auto" ? { role: thoaiRole } : {}),
                    text: customThoaiText.trim(),
                  });
                  setCustomThoaiText("");
                }}
                className="px-2.5 py-1 rounded-lg bg-fuchsia-600 hover:bg-fuchsia-500 text-white text-[11px] font-black cursor-pointer shrink-0"
              >
                Phát
              </button>
            </div>
          </div>

          {vd.phase === "seatDone" ? (
            <button
              type="button"
              onClick={() => call("vd:nextSeat")}
              className="w-full py-2 rounded-xl text-white text-xs font-black shadow uppercase cursor-pointer transition bg-gradient-to-r from-amber-600 to-yellow-500 hover:from-amber-500 hover:to-yellow-400 animate-pulse border border-yellow-400 flex items-center justify-center gap-1.5"
            >
              <span>▶ Sẵn sàng thí sinh tiếp theo</span>
              <span>⏭</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => call("vd:startQuestion")}
              className={`w-full py-2 rounded-xl text-white text-xs font-black shadow uppercase cursor-pointer transition ${
                vd.phase === "packageReady"
                  ? "bg-gradient-to-r from-emerald-600 to-teal-500 hover:from-emerald-500 hover:to-teal-400 animate-pulse border border-emerald-400"
                  : "bg-gradient-to-r from-sky-600 to-cyan-500 hover:from-sky-500 hover:to-cyan-400"
              }`}
            >
              <span>{vd.phase === "packageReady" ? "▶ Bắt đầu Câu 1 (N)" : "Câu tiếp"}</span>
              <span>⏭</span>
            </button>
          )}
        </div>

        {/* Right / Steal Controls */}
        <div className="space-y-2 flex flex-col justify-between">
          <div className="w-full">
            <button
              type="button"
              onClick={() => call("vd:closeSteal")}
              className="w-full py-2.5 rounded-xl bg-white/10 hover:bg-white/20 border border-white/15 text-slate-200 font-bold text-xs cursor-pointer flex items-center justify-center gap-1.5"
              title="Đóng thời gian cướp điểm và hiện đáp án"
            >
              <span>⏹</span>
              <span>Đóng Cướp / Hiện ĐA</span>
            </button>
          </div>

          {vd.steal?.buzzedSeat != null && (
            <div className="bg-yellow-400/10 border border-yellow-400/30 p-2 rounded-lg text-center space-y-1.5">
              {dramaticCountdown !== null && dramaticCountdown > 0 ? (
                <div className="bg-amber-500/20 border border-amber-400/40 p-1.5 rounded text-amber-200 text-xs font-bold animate-pulse flex items-center justify-center gap-1">
                  <span>⏳</span>
                  <span>Đang giữ nhịp kịch tính ({dramaticCountdown.toFixed(1)}s)...</span>
                </div>
              ) : null}
              <span className="text-xs text-yellow-300 font-bold">Thí sinh cướp điểm:</span>
              <div className="text-sm font-black text-white">{seatName(state, vd.steal.buzzedSeat)}</div>
              <div className="grid grid-cols-2 gap-1">
                <button
                  type="button"
                  onClick={() => call("vd:correctSteal")}
                  className="py-1 rounded bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold cursor-pointer"
                >
                  ✔ Cướp Đúng
                </button>
                <button
                  type="button"
                  onClick={() => call("vd:wrongSteal")}
                  className="py-1 rounded bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold cursor-pointer"
                >
                  ✘ Cướp Sai
                </button>
              </div>
            </div>
          )}

          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              onClick={() => call("vd:blank")}
              className="py-2 rounded-xl bg-slate-700 hover:bg-slate-600 text-slate-300 text-xs font-bold cursor-pointer"
            >
              ■ Ô Trống
            </button>
            <button
              type="button"
              onClick={() => call("audio:stop_bgm")}
              className="py-2 rounded-xl bg-rose-600/30 hover:bg-rose-600/40 text-rose-200 text-xs font-bold border border-rose-500/30 cursor-pointer"
            >
              Dừng nhạc nền
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

// ───────────────────────────────────────────────────────────
// CÂU HỎI PHỤ DECK (Image 5 reference)
// ───────────────────────────────────────────────────────────
function CauHoiPhuDeck({ state, call, seats }: { state: OlympiaState; call: Call; seats: Seat[] }) {
  const cp = state.cauHoiPhu!;
  const effectiveShowSubject = Boolean(state?.showSubject ?? state?.khoiDong?.showSubject);
  const [selectedSeats, setSelectedSeats] = useState<number[]>(cp.tied ?? []);
  const [confirmedToast, setConfirmedToast] = useState<string | null>(null);

  useEffect(() => {
    if (Array.isArray(cp.tied)) {
      setSelectedSeats(cp.tied);
    }
  }, [cp.tied]);

  const maxTopScore = seats.length > 0 ? Math.max(...seats.map((s) => s.score)) : 0;
  const autoTiedSeats = seats.filter((s) => s.score === maxTopScore).map((s) => s.id);
  const nextQNum = cp.qIdx + 2;
  const chpLimitLabel = state.chpQuestionLimit === "unlimited" ? "∞" : "3";
  const timerRunningNow = Boolean(cp.timer?.startedAt != null);
  const isWaitingConfirm = !cp.seatsConfirmed && cp.qIdx < 0;

  const toggleSeatAndSync = (seatId: number) => {
    const next = selectedSeats.includes(seatId)
      ? selectedSeats.filter((x) => x !== seatId)
      : [...selectedSeats, seatId].sort((a, b) => a - b);
    setSelectedSeats(next);
  };

  const confirmSeats = (targetSeats: number[] = selectedSeats) => {
    if (targetSeats.length === 0) return;
    call("chp:selectSeats", { seats: targetSeats });
    const names = targetSeats
      .map((id) => seats.find((s) => s.id === id)?.name || `TS${id + 1}`)
      .join(", ");
    setConfirmedToast(`Chọn thí sinh dự thi thành công: ${names}`);
    setTimeout(() => setConfirmedToast(null), 4500);
  };

  return (
    <div className="space-y-2.5">
      {confirmedToast && (
        <div className="rounded-xl border border-emerald-400/70 bg-emerald-500/20 px-3 py-2 text-xs font-black text-emerald-100 flex items-center justify-between shadow-lg animate-fade-in">
          <span>✅ {confirmedToast}</span>
          <span className="text-[11px] font-bold text-emerald-300">Chỉ còn {selectedSeats.length} thí sinh trên đồ hoạ</span>
        </div>
      )}

      {!confirmedToast && cp.seatsConfirmed && cp.tied.length > 0 && cp.winner == null && (
        <div className="rounded-xl border border-cyan-400/40 bg-cyan-950/35 px-3 py-1.5 text-[11px] font-bold text-cyan-200 flex flex-wrap items-center justify-between gap-2">
          <span>
            ✅ Đã chốt thí sinh Câu hỏi phụ ({cp.tied.length}):{" "}
            <b className="text-white">
              {cp.tied.map((id) => seats.find((s) => s.id === id)?.name || `TS${id + 1}`).join(" · ")}
            </b>
          </span>
          <span className="text-[10px] text-cyan-300/80">Thanh tên chỉ hiện tên thí sinh dự thi (không hiện điểm)</span>
        </div>
      )}

      {cp.winner != null && (
        <div className="rounded-xl border border-emerald-400/60 bg-emerald-500/15 px-3 py-2 text-xs font-black text-emerald-200 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span>🏆 Vô địch: {seats.find((s) => s.id === cp.winner)?.name || `Thí sinh ${cp.winner + 1}`}</span>
            {cp.phase === "result" && (
              <span className="text-emerald-300/90">✔ Đáp án: {cp.questions[cp.qIdx]?.a ?? "—"}</span>
            )}
          </div>
          <button
            type="button"
            onClick={() => call("chp:finish")}
            className="px-2.5 py-1 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-[11px] font-black cursor-pointer"
          >
            🏁 Hoàn tất Câu hỏi phụ
          </button>
        </div>
      )}

      {cp.buzzedSeat != null && cp.phase === "question" && (
        <div className="rounded-xl border-2 border-amber-400 bg-amber-500/20 px-3 py-2 flex items-center justify-between gap-2 animate-pulse">
          <span className="text-xs font-black text-amber-200">
            🔔 {seats.find((s) => s.id === cp.buzzedSeat)?.name || `TS ${cp.buzzedSeat + 1}`} ĐÃ BẤM CHUÔNG GIÀNH QUYỀN TRẢ LỜI!
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => call("chp:correct")}
              className="px-3 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-black cursor-pointer"
            >
              ✔ ĐÚNG (Enter)
            </button>
            <button
              type="button"
              onClick={() => call("chp:wrong")}
              className="px-3 py-1 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-black cursor-pointer"
            >
              ✘ SAI (Bksp)
            </button>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-3 gap-3 items-start">
        {/* Left: CHỌN THÍ SINH DỰ THI */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-1">
            <div className="text-xs font-black text-slate-300 uppercase tracking-wider">1. THÍ SINH DỰ THI</div>
            <div className="flex items-center gap-1.5">
              {autoTiedSeats.length >= 2 && (
                <button
                  type="button"
                  onClick={() => {
                    setSelectedSeats(autoTiedSeats);
                    confirmSeats(autoTiedSeats);
                  }}
                  className="text-[10px] font-black text-amber-300 hover:underline cursor-pointer"
                >
                  Đồng hạng ({autoTiedSeats.length})
                </button>
              )}
              <button
                type="button"
                onClick={() => setSelectedSeats(seats.map((s) => s.id))}
                className="text-[10px] text-cyan-400 hover:underline cursor-pointer"
              >
                Tất cả
              </button>
              <span className="text-slate-600">|</span>
              <button
                type="button"
                onClick={() => setSelectedSeats([])}
                className="text-[10px] text-slate-400 hover:underline cursor-pointer"
              >
                Bỏ chọn
              </button>
            </div>
          </div>
          <div className="max-h-40 overflow-y-auto space-y-1 pr-1 custom-scrollbar">
            {seats.map((s) => {
              const checked = selectedSeats.includes(s.id);
              const isElim = cp.buzzedThisQuestion?.includes(s.id) && cp.buzzedSeat !== s.id;
              const contestantName = s.name || `Thí sinh ${s.id + 1}`;
              return (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => toggleSeatAndSync(s.id)}
                  className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border text-xs font-bold cursor-pointer transition select-none text-left ${
                    cp.buzzedSeat === s.id
                      ? "bg-red-500/25 border-red-400 text-white"
                      : checked
                      ? "bg-sky-500/20 border-sky-400 text-sky-100 shadow-sm"
                      : "bg-white/5 border-white/10 text-slate-400 hover:bg-white/10"
                  }`}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="text-xs">{checked ? "☑" : "☐"}</span>
                    <span className="px-1.5 py-0.5 rounded text-[10px] font-black bg-white/10 text-slate-300 shrink-0">
                      TS{s.id + 1}
                    </span>
                    <span className="text-white font-medium truncate">{contestantName}</span>
                    {isElim && <span className="text-[10px] text-rose-300">(Đã bấm)</span>}
                  </div>
                  <span className="text-amber-300 font-mono text-[11px] shrink-0 font-bold">
                    {s.score}đ
                  </span>
                </button>
              );
            })}
          </div>
          <button
            type="button"
            disabled={selectedSeats.length === 0}
            onClick={() => confirmSeats(selectedSeats)}
            className={`w-full py-1.5 rounded-lg text-white text-xs font-black shadow transition cursor-pointer disabled:opacity-40 ${
              isWaitingConfirm
                ? "bg-emerald-600 hover:bg-emerald-500 ring-2 ring-emerald-300 animate-pulse"
                : "bg-teal-600 hover:bg-teal-500"
            }`}
          >
            ✔ Chọn thí sinh dự thi ({selectedSeats.length})
          </button>
        </div>

        {/* Center: Luồng bấm 1-chạm (Mở câu -> Chạy giờ & Chuông -> Chấm) */}
        <div className="space-y-2 flex flex-col items-center">
          {state.chpQuestionLimit !== "unlimited" &&
          cp.winner == null &&
          cp.qIdx >= 2 &&
          (cp.phase === "result" || cp.phase === "done") &&
          !cp.drawLots ? (
            <button
              type="button"
              onClick={() => call("chp:drawStart")}
              className="w-full py-2.5 rounded-xl bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-400 hover:to-orange-400 text-slate-950 text-xs font-black shadow-lg uppercase tracking-wider flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <span>🎲</span>
              <span>Bốc thăm may mắn (Hết 3 câu)</span>
            </button>
          ) : (
            <button
              type="button"
              disabled={cp.phase === "drawLots" || cp.winner != null}
              onClick={() => {
                if (!cp.seatsConfirmed && selectedSeats.length > 0 && cp.qIdx < 0) {
                  confirmSeats(selectedSeats);
                }
                call("chp:openNext");
              }}
              className="w-full py-2.5 rounded-xl bg-gradient-to-r from-sky-600 to-cyan-500 hover:from-sky-500 hover:to-cyan-400 disabled:opacity-40 text-white text-xs font-black shadow-lg uppercase tracking-wider flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <span>▶</span>
              <span>
                {state.chpQuestionLimit === "unlimited"
                  ? cp.phase === "idle" && cp.qIdx >= 0
                    ? `Hiện Câu ${cp.qIdx + 1}`
                    : cp.qIdx < 0
                    ? "Mở Câu 1 (N)"
                    : `Mở Câu ${nextQNum} (N)`
                  : cp.phase === "idle" && cp.qIdx >= 0
                  ? `Hiện Câu ${cp.qIdx + 1}/${chpLimitLabel}`
                  : cp.qIdx < 0
                  ? `Mở Câu 1/${chpLimitLabel} (N)`
                  : `Mở Câu ${nextQNum}/${chpLimitLabel} (N)`}
              </span>
            </button>
          )}

          <button
            type="button"
            disabled={cp.phase !== "question"}
            onClick={() => call("chp:timer")}
            className={`w-full py-2.5 rounded-xl text-white text-sm font-black shadow uppercase tracking-wider cursor-pointer disabled:opacity-40 ${
              timerRunningNow
                ? "bg-amber-600 hover:bg-amber-500"
                : "bg-purple-700 hover:bg-purple-600"
            }`}
          >
            {timerRunningNow ? "⏸ Tạm dừng đồng hồ (T)" : "⏱ Chạy 15s & Mở Chuông (T)"}
          </button>

          <div className="w-full grid grid-cols-3 gap-1.5">
            <button
              type="button"
              disabled={cp.buzzedSeat == null}
              onClick={() => call("chp:correct")}
              className="py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white text-xs font-black shadow cursor-pointer"
            >
              ✔ ĐÚNG (Enter)
            </button>
            <button
              type="button"
              disabled={cp.buzzedSeat == null}
              onClick={() => call("chp:wrong")}
              className="py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 disabled:opacity-40 text-white text-xs font-black shadow cursor-pointer"
            >
              ✘ SAI (Bksp)
            </button>
            <button
              type="button"
              onClick={() => call("chp:blank")}
              className="py-1.5 rounded-lg bg-slate-700 hover:bg-slate-600 text-slate-300 text-xs font-bold shadow cursor-pointer"
            >
              ■ Ô TRỐNG
            </button>
          </div>

          <button
            type="button"
            onClick={() => call("system:toggleSubject")}
            title="Bật/tắt hiển thị lĩnh vực câu hỏi trên màn hình đồ hoạ phát sóng"
            className={`w-full py-1.5 rounded-xl text-xs font-bold border transition cursor-pointer flex items-center justify-center gap-1.5 ${
              effectiveShowSubject
                ? "bg-amber-400 text-slate-950 border-amber-300 shadow-md font-black"
                : "bg-white/5 border-white/10 text-slate-400 hover:text-slate-200 hover:bg-white/10"
            }`}
          >
            <span>📚 Lĩnh vực trên đồ hoạ:</span>
            <span>{effectiveShowSubject ? "HIỆN" : "ẨN"}</span>
          </button>
        </div>

        {/* Right: Giới hạn Câu hỏi phụ, Mở chuông thủ công & Dừng nhạc */}
        <div className="space-y-2">
          <div className="rounded-xl border border-amber-400/30 bg-amber-950/30 p-2 space-y-1.5">
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-bold text-amber-300">Giới hạn Câu hỏi phụ</span>
              <span className="font-black text-white">
                {state.chpQuestionLimit === "unlimited" ? "♾️ Không giới hạn" : "🔒 Tối đa 3 câu"}
              </span>
            </div>
            <div className="grid grid-cols-2 gap-1">
              <button
                type="button"
                onClick={() => call("system:setChpLimit", { limit: 3 })}
                className={`py-1 px-2 rounded-lg text-[11px] font-black border cursor-pointer transition ${
                  state.chpQuestionLimit !== "unlimited"
                    ? "bg-amber-400 text-slate-950 border-amber-300 shadow"
                    : "bg-white/5 text-slate-300 border-white/10 hover:bg-white/10"
                }`}
              >
                3 câu
              </button>
              <button
                type="button"
                onClick={() => call("system:setChpLimit", { limit: "unlimited" })}
                className={`py-1 px-2 rounded-lg text-[11px] font-black border cursor-pointer transition ${
                  state.chpQuestionLimit === "unlimited"
                    ? "bg-cyan-400 text-slate-950 border-cyan-300 shadow"
                    : "bg-white/5 text-slate-300 border-white/10 hover:bg-white/10"
                }`}
              >
                ∞ Không giới hạn
              </button>
            </div>
            {cp.winner == null && state.chpQuestionLimit !== "unlimited" && (cp.phase === "done" || (cp.phase === "result" && cp.qIdx + 1 >= 3)) && !cp.drawLots && (
              <div className="space-y-1.5 bg-black/35 rounded-lg p-2 border border-amber-400/30">
                <div className="text-[11px] text-amber-200">
                  Đã hết 3 câu hỏi phụ mà chưa phân định thắng thua — sẵn sàng bốc thăm may mắn (O26 trở về trước).
                </div>
                <button
                  type="button"
                  onClick={() => call("chp:drawStart")}
                  className="w-full py-1.5 rounded-lg bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-400 hover:to-orange-400 text-slate-950 text-xs font-black shadow cursor-pointer"
                >
                  🎲 Bắt đầu Bốc thăm (Hết 3 câu)
                </button>
              </div>
            )}
            {cp.phase === "drawLots" && cp.drawLots && (
              <div className="space-y-1.5 bg-amber-950/50 rounded-lg p-2 border border-amber-400/45">
                <div className="text-[11px] font-black text-amber-200">
                  🎲 Bốc thăm: {cp.drawLots.phase === "waitingBell" ? (cp.drawLots.bellOpen ? `Đang bấm chuông (${cp.drawLots.buzzOrder.length}/${cp.tied.length})` : "Chờ nhấn Bắt đầu") : cp.drawLots.phase === "picking" ? `Đang chọn lá (${cp.drawLots.currentPickerIdx}/${cp.drawLots.buzzOrder.length})` : "Đã lật mở"}
                </div>
                {cp.drawLots.phase === "waitingBell" && !cp.drawLots.bellOpen && (
                  <button
                    type="button"
                    onClick={() => call("chp:drawOpenBell")}
                    className="w-full py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-black cursor-pointer"
                  >
                    ▶ Bắt đầu bấm chuông bốc thăm
                  </button>
                )}
                {cp.drawLots.phase === "waitingBell" && cp.drawLots.bellOpen && (
                  <button
                    type="button"
                    onClick={() => call("chp:drawFillOrder")}
                    className="w-full py-1 rounded-lg bg-slate-700 hover:bg-slate-600 text-white text-[11px] font-bold cursor-pointer"
                  >
                    ⏩ Chốt nhanh thứ tự bốc thăm
                  </button>
                )}
                {cp.drawLots.phase === "picking" && cp.drawLots.cards.some((c) => c.pickedBySeat == null) && (
                  <button
                    type="button"
                    onClick={() => call("chp:drawPick")}
                    className="w-full py-1 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white text-[11px] font-bold cursor-pointer"
                  >
                    ✋ Chọn giùm lá thăm tiếp theo
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => call("chp:drawReveal")}
                  className="w-full py-1.5 rounded-lg bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-black cursor-pointer"
                >
                  ✨ Mở toàn bộ lá thăm
                </button>
              </div>
            )}
            {cp.phase === "done" && cp.winner == null && state.chpQuestionLimit === "unlimited" && (
              <div className="text-[11px] text-amber-200 bg-black/30 rounded-lg px-2 py-1 border border-amber-400/20">
                Đã kết thúc vòng Câu hỏi phụ.
              </div>
            )}
          </div>
          <button
            type="button"
            onClick={() => call("chp:buzzer")}
            className={`w-full py-2 rounded-xl text-xs font-black shadow flex items-center justify-center gap-1.5 cursor-pointer uppercase ${
              cp.buzzOpen
                ? "bg-emerald-500 hover:bg-emerald-400 text-slate-950"
                : "bg-amber-500 hover:bg-amber-400 text-black"
            }`}
          >
            <span>🔔</span>
            <span>{cp.buzzOpen ? "Chuông: ĐANG MỞ (C)" : "Mở Chuông Thủ Công (C)"}</span>
          </button>
          <button
            type="button"
            onClick={() => call("audio:stop_bgm")}
            className="w-full py-2 rounded-xl bg-rose-600/30 hover:bg-rose-600/40 text-rose-200 text-xs font-bold border border-rose-500/30 cursor-pointer"
          >
            Dừng Nhạc Khẩn Cấp
          </button>
        </div>
      </div>
    </div>
  );
}

// ───────────────────────────────────────────────────────────
// Sub-components & Helpers
// ───────────────────────────────────────────────────────────
function RoundTabButton({
  id,
  label,
  icon,
  active,
  done,
  onClick,
}: {
  id: RoundId;
  label: string;
  icon: string;
  active: boolean;
  done: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`w-full p-2 rounded-xl text-left text-xs font-bold border flex items-center justify-between transition cursor-pointer ${
        active
          ? "bg-cyan-600/20 border-cyan-400 text-cyan-200 shadow-[0_0_12px_rgba(34,211,238,0.2)]"
          : "bg-white/5 border-white/10 text-slate-400 hover:bg-white/10 hover:text-slate-200"
      }`}
    >
      <div className="flex items-center gap-1.5 ">
        <span>{icon}</span>
        <span className="">{label}</span>
      </div>
      {done && <span className="text-[10px] text-emerald-400">✓</span>}
    </button>
  );
}

function HotkeyRow({ keyName, desc, color }: { keyName: string; desc: string; color: string }) {
  return (
    <div className="flex items-center justify-between py-0.5">
      <span className={`font-mono font-bold px-1 rounded bg-black/40 border border-white/10 text-[10px] ${color}`}>
        {keyName}
      </span>
      <span className="text-slate-400 text-[10px]">{desc}</span>
    </div>
  );
}

function isQuestionRevealedToHost(st: OlympiaState): boolean {
  if (st.stage !== "playing" || Boolean(st.introTimer) || Boolean(st.entranceState?.active) || Boolean(st.introStandby)) {
    return false;
  }
  if (st.currentRound === "khoiDong") {
    return Boolean(st.khoiDong?.started && st.khoiDong?.questionRevealed);
  }
  if (st.currentRound === "vcnv") {
    return Boolean(st.vcnv?.currentRow != null && st.vcnv.currentRow >= 0);
  }
  if (st.currentRound === "tangToc") {
    return Boolean(st.tangToc && st.tangToc.qIdx >= 0);
  }
  if (st.currentRound === "veDich") {
    return Boolean(st.veDich?.current);
  }
  if (st.currentRound === "cauHoiPhu") {
    return Boolean(st.cauHoiPhu && st.cauHoiPhu.qIdx >= 0 && st.cauHoiPhu.phase !== "idle");
  }
  return false;
}

function getQuestionText(st: OlympiaState): string {
  if (!isQuestionRevealedToHost(st)) return "";
  if (st.currentRound === "khoiDong") {
    return st.khoiDong?.current?.q || "";
  }
  if (st.currentRound === "vcnv") {
    if (st.vcnv?.currentRow === 4) return st.vcnv.centerQuestion?.q || "Câu hỏi ô trung tâm";
    if (st.vcnv?.currentRow != null && st.vcnv.currentRow >= 0) return st.vcnv.rows[st.vcnv.currentRow]?.hint || "";
    return "";
  }
  if (st.currentRound === "tangToc") {
    if (st.tangToc && st.tangToc.qIdx >= 0) return st.tangToc.questions[st.tangToc.qIdx]?.q || `Câu hỏi Tăng Tốc số ${st.tangToc.qIdx + 1}`;
    return "";
  }
  if (st.currentRound === "veDich") return st.veDich?.current?.q?.q || "";
  if (st.currentRound === "cauHoiPhu") {
    if (st.cauHoiPhu && st.cauHoiPhu.qIdx >= 0) return st.cauHoiPhu.questions[st.cauHoiPhu.qIdx]?.q || "";
    return "";
  }
  return "";
}

function getAnswerText(st: OlympiaState): string {
  if (!isQuestionRevealedToHost(st)) return "";
  if (st.currentRound === "khoiDong") {
    return st.khoiDong?.current?.a || "";
  }
  if (st.currentRound === "vcnv") {
    if (st.vcnv?.currentRow === 4) return st.vcnv.centerQuestion?.a || st.vcnv.keyword;
    if (st.vcnv?.currentRow != null && st.vcnv.currentRow >= 0) return st.vcnv.rows[st.vcnv.currentRow]?.answer || "";
    return "";
  }
  if (st.currentRound === "tangToc") {
    if (st.tangToc && st.tangToc.qIdx >= 0) return st.tangToc.questions[st.tangToc.qIdx]?.answer || "";
    return "";
  }
  if (st.currentRound === "veDich") return st.veDich?.current?.q?.a || "";
  if (st.currentRound === "cauHoiPhu") {
    if (st.cauHoiPhu && st.cauHoiPhu.qIdx >= 0) return st.cauHoiPhu.questions[st.cauHoiPhu.qIdx]?.a || "";
    return "";
  }
  return "";
}

function getStructuredAnswers(st: OlympiaState): { primary: string; alternates: string[] } {
  if (!isQuestionRevealedToHost(st)) return { primary: "", alternates: [] };

  if (st.currentRound === "vcnv") {
    let rawAns = "";
    let existingAccepted: string[] = [];
    if (st.vcnv?.currentRow === 4) {
      rawAns = st.vcnv.centerQuestion?.a || st.vcnv.keyword || "";
    } else if (st.vcnv?.currentRow != null && st.vcnv.currentRow >= 0) {
      const row = st.vcnv.rows[st.vcnv.currentRow];
      rawAns = row?.answer || "";
      if (Array.isArray(row?.acceptedAnswers)) {
        existingAccepted = row.acceptedAnswers;
      }
    }
    const parsed = parseVcnvAnswer(rawAns);
    const primary = parsed.primary || rawAns;
    const alts = Array.from(new Set([...(parsed.acceptedAnswers || []), ...existingAccepted])).filter(
      (a) => a && a.trim().toLowerCase() !== primary.trim().toLowerCase()
    );
    return { primary, alternates: alts };
  }

  if (st.currentRound === "tangToc") {
    if (!st.tangToc || st.tangToc.qIdx < 0) return { primary: "", alternates: [] };
    const curQ = st.tangToc.questions[st.tangToc.qIdx];
    const rawAns = curQ?.answer || "";
    const alternates: string[] = [];
    if (Array.isArray(curQ?.acceptedAnswers)) {
      alternates.push(...curQ.acceptedAnswers);
    }
    const trimmed = rawAns.trim();
    let primary = trimmed;
    const parenMatch = trimmed.match(/^([^()]+)\s*\(([^()]+)\)\s*$/);
    if (parenMatch) {
      primary = parenMatch[1].trim();
      let note = parenMatch[2].trim();
      note = note.replace(/^(chấp nhận cả|chấp nhận|hoặc|đáp án khác|đồng nghĩa)[:\s]*/i, "");
      const parts = note.split(/\s*(?:hoặc|hay|,|;|\/|\|)\s*/i);
      for (const p of parts) {
        const c = p.trim();
        if (c) alternates.push(c);
      }
    } else if (trimmed.includes("/") || trimmed.includes("|")) {
      const parts = trimmed.split(/\s*(?:\/|\|)\s*/);
      primary = parts[0].trim();
      for (let i = 1; i < parts.length; i++) {
        const c = parts[i].trim();
        if (c) alternates.push(c);
      }
    }
    const uniqueAlts = Array.from(new Set(alternates)).filter(
      (a) => a && a.trim().toLowerCase() !== primary.trim().toLowerCase()
    );
    return { primary, alternates: uniqueAlts };
  }

  return { primary: getAnswerText(st), alternates: [] };
}

function getSubjectText(st: OlympiaState): string {
  if (!isQuestionRevealedToHost(st)) return "";
  if (st.currentRound === "khoiDong") return st.khoiDong?.current?.subject || "";
  if (st.currentRound === "veDich") return st.veDich?.current?.q?.subject || "";
  return "";
}

function getExplanationText(st: OlympiaState): string {
  if (!isQuestionRevealedToHost(st)) return "";
  let exp = "";
  if (st.currentRound === "khoiDong") {
    const cur = st.khoiDong?.current as any;
    exp = cur?.explanation || cur?.hint || "";
  } else if (st.currentRound === "vcnv") {
    const curIdx = st.vcnv?.currentRow;
    if (curIdx === 4) {
      exp = (st.vcnv?.centerQuestion as any)?.explanation || (st.vcnv?.centerQuestion as any)?.hint || "";
    } else if (curIdx != null && curIdx >= 0) {
      exp = (st.vcnv?.rows[curIdx] as any)?.explanation || (st.vcnv?.rows[curIdx] as any)?.hint || "";
    }
  } else if (st.currentRound === "tangToc") {
    if (st.tangToc && st.tangToc.qIdx >= 0) {
      const q = st.tangToc.questions[st.tangToc.qIdx] as any;
      exp = q?.explanation || q?.hint || "";
    }
  } else if (st.currentRound === "veDich") {
    const cur = st.veDich?.current?.q as any;
    exp = cur?.explanation || cur?.hint || "";
  } else if (st.currentRound === "cauHoiPhu") {
    if (st.cauHoiPhu && st.cauHoiPhu.qIdx >= 0) {
      const q = st.cauHoiPhu.questions[st.cauHoiPhu.qIdx] as any;
      exp = q?.explanation || q?.hint || "";
    }
  }
  return exp.trim();
}

export function getCurrentQuestionMedia(st: OlympiaState | null): { url?: string; isVideo: boolean } | null {
  if (!st) return null;
  let url: string | undefined;
  let type: string | undefined;

  if (st.currentRound === "khoiDong" && st.khoiDong?.current) {
    url = st.khoiDong.current.media;
    type = st.khoiDong.current.mediaType;
  } else if (st.currentRound === "veDich" && st.veDich?.current?.q) {
    url = st.veDich.current.q.media;
    type = st.veDich.current.q.type;
  } else if (st.currentRound === "cauHoiPhu" && st.cauHoiPhu && st.cauHoiPhu.qIdx >= 0) {
    const q = st.cauHoiPhu.questions[st.cauHoiPhu.qIdx];
    url = q?.media;
    type = q?.mediaType;
  } else if (st.currentRound === "vcnv" && st.vcnv) {
    const r = st.vcnv.currentRow;
    if (r === 4 && st.vcnv.centerQuestion) {
      url = st.vcnv.centerQuestion.media;
      type = st.vcnv.centerQuestion.mediaType;
    } else if (r >= 0 && r < 4) {
      url = st.vcnv.rows[r]?.media;
      type = st.vcnv.rows[r]?.mediaType;
    }
  }

  if (!url) return null;
  const isVideo = type === "video" || /\.(mp4|webm|mov|ogg|m4v|ogv|mpeg)$/i.test(url);
  return { url, isVideo };
}

export default HostConsole;
