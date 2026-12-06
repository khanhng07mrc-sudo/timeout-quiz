"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useParams } from "next/navigation";
import { io, Socket } from "socket.io-client";
import type {
  ServerToClientEvents,
  ClientToServerEvents,
  RoomState,
  QuestionState,
  GameEndPayload,
  AnswerRevealPayload,
  PowerupUsedPayload,
  BloomLevel,
  GamePreparePayload,
  GameIntermissionPayload,
} from "@/types";
import { CARD_METADATA, BLOOM_METADATA, getBloomLevelFromPoints } from "@/types";
import PowerupIcon from "@/components/ui/PowerupIcon";
import { soundManager } from "@/lib/sound-manager";
import TournamentBracket from "@/components/modes/TournamentBracket";
import GridCaroBoard from "@/components/modes/GridCaroBoard";
import DiceRaceTrack from "@/components/modes/DiceRaceTrack";
import WagerPanel from "@/components/modes/WagerPanel";
import MysteryQuestBoard from "@/components/modes/MysteryQuestBoard";
import MagicWheelBoard from "@/components/modes/MagicWheelBoard";
import { formatRoomTitle } from "@/lib/game-engine/game-modes-meta";
import TieBreakerOverlay from "@/components/modes/TieBreakerOverlay";
import type { TieBreakerState } from "@/types";
import GameModeRulesModal from "@/components/ui/GameModeRulesModal";
import GameModeRulesCard from "@/components/ui/GameModeRulesCard";
import GameModeIcon from "@/components/ui/GameModeIcon";
import SystemIcon from "@/components/ui/SystemIcon";
import StealPrepCountdown from "@/components/ui/StealPrepCountdown";
import {
  syncClockWithServer,
  calculateAuthoritativeTimer,
  calibrateClockFromPacket,
  getServerClockOffset,
} from "@/lib/clock-sync";
import { ContinuousTimerBar, ContinuousTimerRing } from "@/components/ui/ContinuousTimerBar";
import DualTabTransition from "@/components/ui/DualTabTransition";
import RoomQRCodeModal from "@/components/room/RoomQRCodeModal";
import FloatingLegalButton from "@/components/ui/FloatingLegalButton";
import GlobalSettingsModal from "@/components/ui/GlobalSettingsModal";
import QRCode from "qrcode";

export default function DisplayPage() {
  const { code } = useParams<{ code: string }>();
  const socketRef = useRef<Socket<ServerToClientEvents, ClientToServerEvents> | null>(null);

  const [roomState, setRoomState] = useState<RoomState | null>(null);
  const roomStateRef = useRef<RoomState | null>(null);
  useEffect(() => {
    roomStateRef.current = roomState;
  }, [roomState]);
  const [currentQuestion, setCurrentQuestion] = useState<QuestionState | null>(null);
  const [revealPayload, setRevealPayload] = useState<AnswerRevealPayload | null>(null);
  const [gameEnd, setGameEnd] = useState<GameEndPayload | null>(null);
  const [tieBreaker, setTieBreaker] = useState<TieBreakerState | null>(null);
  const [timer, setTimer] = useState<{ remaining: number; total: number; endsAt?: number } | null>(null);
  const [buzzed, setBuzzed] = useState<{ playerName: string } | null>(null);
  const [lastPowerup, setLastPowerup] = useState<PowerupUsedPayload | null>(null);
  const [isStealOpen, setIsStealOpen] = useState(false);
  const [showQRModal, setShowQRModal] = useState(false);
  const [showGlobalSettingsModal, setShowGlobalSettingsModal] = useState(false);
  const [displayQrUrl, setDisplayQrUrl] = useState<string>("");
  const [stealBuzzed, setStealBuzzed] = useState<{ teamName: string; playerName: string } | null>(null);

  const [matchStarting, setMatchStarting] = useState<{ seconds: number; endsAt?: number; total?: number } | null>(null);
  const matchStartingRef = useRef(false);
  useEffect(() => {
    if (!code) return;
    const origin = typeof window !== "undefined" ? window.location.origin : "https://quizorra.app";
    const joinUrl = `${origin}/play?pin=${code}`;
    QRCode.toDataURL(joinUrl, { width: 120, margin: 1 })
      .then((url) => setDisplayQrUrl(url))
      .catch((err) => console.error(err));
  }, [code]);

  useEffect(() => {
    matchStartingRef.current = Boolean(matchStarting);
  }, [matchStarting]);
  const [questionPrepare, setQuestionPrepare] = useState<GamePreparePayload | null>(null);
  const [intermission, setIntermission] = useState<GameIntermissionPayload | null>(null);
  const [displayModeTab, setDisplayModeTab] = useState<"QUESTION" | "BOARD">("QUESTION");
  const [soundMuted, setSoundMuted] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [isSandbox, setIsSandbox] = useState(false);
  const [audioUnlocked, setAudioUnlocked] = useState(false);

  useEffect(() => {
    setMounted(true);
    if (typeof window !== "undefined") {
      const isIframe = window.self !== window.top;
      const urlParams = new URLSearchParams(window.location.search);
      const isSb = isIframe || urlParams.get("sandbox") === "1";
      setIsSandbox(isSb);
      if (isSb) {
        setAudioUnlocked(true);
      }
    }
  }, []);
  const [showRulesModal, setShowRulesModal] = useState(false);
  const [stealPrepCountdown, setStealPrepCountdown] = useState<{ teamName: string; seconds: number } | null>(null);
  const [eliminationNotice, setEliminationNotice] = useState<{
    round: number;
    eliminatedTeamName: string;
    survivingTeamsCount: number;
    isGameOver: boolean;
  } | null>(null);
  const [revivalNotice, setRevivalNotice] = useState<{
    round: number;
    revivedTeamName: string;
    revivedScore: number;
    eliminatedAtStage?: number;
    revivedTeams?: { id: string; name: string; score: number; eliminatedAtStage?: number }[];
  } | null>(null);
  const [liveCheer, setLiveCheer] = useState<{
    matchId: string;
    targetTeamId: string;
    countA: number;
    countB: number;
    percentA: number;
    percentB: number;
  } | null>(null);
  const [floatingEmojis, setFloatingEmojis] = useState<
    Array<{ id: number; emoji: string; left: number }>
  >([]);
  const [oracleScores, setOracleScores] = useState<Record<string, number> | null>(null);
  const [fontSizeLevel, setFontSizeLevel] = useState<"normal" | "large" | "xlarge">("large");
  const [showSidebar, setShowSidebar] = useState(true);
  const [highContrast, setHighContrast] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const lastRevealKeyRef = useRef<string | null>(null);

  const toggleFullscreen = () => {
    if (typeof document === "undefined") return;
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen().then(() => setIsFullscreen(true)).catch(() => {});
    } else {
      document.exitFullscreen().then(() => setIsFullscreen(false)).catch(() => {});
    }
  };

  const triggerFloatingCheer = useCallback((emoji: string, _targetTeamId: string) => {
    const id = Date.now() + Math.random();
    const left = Math.floor(Math.random() * 70) + 15;
    setFloatingEmojis((prev) => [...prev.slice(-15), { id, emoji, left }]);
    setTimeout(() => {
      setFloatingEmojis((prev) => prev.filter((item) => item.id !== id));
    }, 2500);
  }, []);

  // Authoritative ticker for match warmup countdown (5s)
  const lastMatchTickRef = useRef<number | null>(null);
  useEffect(() => {
    if (!matchStarting) {
      lastMatchTickRef.current = null;
      return;
    }
    const endsAt = matchStarting.endsAt || (Date.now() + getServerClockOffset() + matchStarting.seconds * 1000);
    const total = matchStarting.total || 5;

    // Immediate tick for current second
    const initRem = Math.max(0, Math.min(total, Math.ceil((endsAt - (Date.now() + getServerClockOffset())) / 1000)));
    if (initRem > 0 && lastMatchTickRef.current !== initRem) {
      lastMatchTickRef.current = initRem;
      soundManager.playCountdownTick(initRem);
    }

    const interval = setInterval(() => {
      const now = Date.now() + getServerClockOffset();
      const rawRem = Math.max(0, Math.ceil((endsAt - now) / 1000));
      const remaining = Math.min(total, rawRem);

      if (lastMatchTickRef.current !== remaining && remaining > 0) {
        lastMatchTickRef.current = remaining;
        soundManager.playCountdownTick(remaining);
      }

      setMatchStarting((prev) => {
        if (!prev) return null;
        const safeSeconds = Math.min(prev.seconds, remaining);
        if (prev.seconds === safeSeconds) return prev;
        return { ...prev, seconds: safeSeconds };
      });

      if (remaining <= 0) {
        setMatchStarting(null);
        matchStartingRef.current = false;
        clearInterval(interval);
      }
    }, 50);

    return () => clearInterval(interval);
  }, [matchStarting?.endsAt]);

  // Authoritative ticker for question preparation countdown (3s)
  const lastPrepareTickRef = useRef<number | null>(null);
  useEffect(() => {
    if (!questionPrepare) {
      lastPrepareTickRef.current = null;
      return;
    }
    const endsAt = questionPrepare.endsAt || (Date.now() + getServerClockOffset() + questionPrepare.seconds * 1000);
    const total = questionPrepare.total || 3;

    // Immediate tick for current second
    const initRem = Math.max(0, Math.min(total, Math.ceil((endsAt - (Date.now() + getServerClockOffset())) / 1000)));
    if (initRem > 0 && lastPrepareTickRef.current !== initRem) {
      lastPrepareTickRef.current = initRem;
      soundManager.playCountdownTick(initRem);
    }

    const interval = setInterval(() => {
      const now = Date.now() + getServerClockOffset();
      const rawRem = Math.max(0, Math.ceil((endsAt - now) / 1000));
      const remaining = Math.min(total, rawRem);

      if (lastPrepareTickRef.current !== remaining && remaining > 0) {
        lastPrepareTickRef.current = remaining;
        soundManager.playCountdownTick(remaining);
      }

      setQuestionPrepare((prev) => {
        if (!prev) return null;
        const safeSeconds = Math.min(prev.seconds, remaining);
        if (prev.seconds === safeSeconds) return prev;
        return { ...prev, seconds: safeSeconds };
      });

      if (remaining <= 0) {
        setQuestionPrepare(null);
        clearInterval(interval);
      }
    }, 50);

    return () => clearInterval(interval);
  }, [questionPrepare?.endsAt]);

  // Authoritative local countdown ticker for 0s lag across screens
  useEffect(() => {
    if (!timer?.endsAt) return;
    const interval = setInterval(() => {
      const auth = calculateAuthoritativeTimer(timer.endsAt, timer.total, timer.remaining);
      setTimer((prev) => {
        if (!prev) return null;
        const safeRemaining = Math.min(prev.remaining, auth.remaining);
        if (prev.remaining === safeRemaining) return prev;
        return { ...prev, remaining: safeRemaining };
      });
    }, 100);
    return () => clearInterval(interval);
  }, [timer?.endsAt, timer?.total]);

  // Immediately recalibrate timer when switching back to this tab (prevent sleeping tab lag)
  useEffect(() => {
    const onVisibility = () => {
      if (typeof document !== "undefined" && document.visibilityState === "visible") {
        if (timer?.endsAt) {
          const auth = calculateAuthoritativeTimer(timer.endsAt, timer.total, timer.remaining);
          setTimer((prev) => (prev ? { ...prev, remaining: auth.remaining } : null));
        }
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, [timer?.endsAt, timer?.total, timer?.remaining]);

  useEffect(() => {
    // Default sound ON on Display
    soundManager.setMuted(false);
    soundManager.setVolume(0.8);

    const handlePostMessage = (e: MessageEvent) => {
      if (e.data?.type === "UNLOCK_AUDIO") {
        handleUnlockAudio();
        return;
      }
      if (e.data?.type === "TOGGLE_MAGIC_WHEEL_INTRO") {
        soundManager.toggleMagicWheelIntro();
        return;
      }
      if (e.data?.type === "OFFLINE_TIMER_TICK" && e.data.payload) {
        setTimer(e.data.payload);
        return;
      }
      if (e.data?.type === "OFFLINE_SYNC" && e.data.payload) {
        const p = e.data.payload;
        if (p.roomState !== undefined) {
          setRoomState(p.roomState);
          if (p.roomState?.status === "LOBBY") {
            if (!matchStartingRef.current) {
              soundManager.playLobbyMusic(p.roomState?.mode);
            }
          } else if (p.roomState?.status === "GAME_OVER" || p.roomState?.status === "FINISHED") {
            soundManager.stopMusic(0, true);
          }
          if (p.roomState?.wagerState) {
            const ws = p.roomState.wagerState;
            if (ws.phase === "WAGER_PERIOD") {
              soundManager.playBiddingSuspense();
            } else if (ws.phase === "QUESTION_PERIOD" && !ws.questionReady) {
              soundManager.stopQuestionMusic(0);
            }
          }
        }
        if (p.currentQuestion !== undefined) {
          setCurrentQuestion(p.currentQuestion);
          if (p.currentQuestion) {
            setDisplayModeTab("QUESTION");
            const isTimerRunning = Boolean(
              p.currentQuestion.timerStarted &&
              !p.currentQuestion.timerPending &&
              !p.currentQuestion.bouncebackSelectPhase &&
              p.currentQuestion.endsAt &&
              p.currentQuestion.endsAt > Date.now()
            );
            const activeMode = p.roomState?.mode || roomState?.mode;
            const isMysteryBoardPhase = activeMode === "MYSTERY_QUEST" && (p.roomState?.mysteryQuestState?.phase !== "QUESTION_ACTIVE");
            if (isTimerRunning && activeMode !== "BUZZ" && activeMode !== "MAGIC_WHEEL" && !isMysteryBoardPhase) {
              soundManager.playQuestionMusic(p.currentQuestion.timeLimit, p.currentQuestion.question?.id);
            }
          } else {
            setDisplayModeTab("BOARD");
            const isPlaying = (p.roomState?.status || roomState?.status) === "PLAYING";
            if (isPlaying) {
              soundManager.stopQuestionMusic(0);
            }
          }
        }
        if (p.revealPayload !== undefined) {
          setRevealPayload(p.revealPayload);
          if (p.revealPayload) {
            const payloadKey = p.revealPayload.questionId || (p.revealPayload.correctAnswer ? JSON.stringify(p.revealPayload.correctAnswer) : "revealed");
            if (lastRevealKeyRef.current !== payloadKey) {
              lastRevealKeyRef.current = payloadKey;
              soundManager.stopQuestionMusic(600, true);
              if (p.revealPayload.answers?.some((a: any) => a.isCorrect)) {
                soundManager.playCorrect();
              } else {
                soundManager.playWrong();
              }
            }
          } else {
            lastRevealKeyRef.current = null;
          }
        }
        if (p.timer !== undefined) {
          if (p.timer === null) {
            setTimer(null);
          } else {
            setTimer((prev) => {
              if (!prev || !p.timer) return p.timer;
              if (prev.endsAt !== p.timer.endsAt) return p.timer;
              if (p.timer.remaining === 0 && prev.remaining !== 0) return { ...prev, remaining: 0 };
              return prev;
            });
          }
          const isPlaying = (p.roomState?.status || roomState?.status) === "PLAYING";
          if (p.timer?.remaining === 0 && isPlaying) {
            soundManager.stopQuestionMusic(600, true);
          }
        }
        if (p.buzzed !== undefined) setBuzzed(p.buzzed);
        if (p.lastPowerup !== undefined) setLastPowerup(p.lastPowerup);
        if (p.matchStarting !== undefined) {
          if (p.matchStarting === null) {
            setMatchStarting(null);
          } else {
            setMatchStarting((prev) => {
              const stableEndsAt = prev?.endsAt || p.matchStarting.endsAt || (Date.now() + getServerClockOffset() + p.matchStarting.seconds * 1000);
              const safeSeconds = prev ? Math.min(prev.seconds, p.matchStarting.seconds) : p.matchStarting.seconds;
              if (prev && prev.endsAt === stableEndsAt && prev.seconds === safeSeconds) return prev;
              return { ...p.matchStarting, seconds: safeSeconds, endsAt: stableEndsAt, total: p.matchStarting.total || prev?.total || 5 };
            });
          }
        }
        if (p.questionPrepare !== undefined) {
          if (p.questionPrepare === null) {
            setQuestionPrepare(null);
          } else {
            setQuestionPrepare((prev) => {
              const stableEndsAt = prev?.endsAt || p.questionPrepare.endsAt || (Date.now() + getServerClockOffset() + p.questionPrepare.seconds * 1000);
              const safeSeconds = prev ? Math.min(prev.seconds, p.questionPrepare.seconds) : p.questionPrepare.seconds;
              if (prev && prev.endsAt === stableEndsAt && prev.seconds === safeSeconds) return prev;
              return { ...p.questionPrepare, seconds: safeSeconds, endsAt: stableEndsAt, total: p.questionPrepare.total || prev?.total || 3 };
            });
          }
        }
        if (p.intermission !== undefined) setIntermission(p.intermission);
        if (p.isStealOpen !== undefined) setIsStealOpen(p.isStealOpen);
        if (p.stealBuzzed !== undefined) setStealBuzzed(p.stealBuzzed);
        if (p.eliminationNotice !== undefined) setEliminationNotice(p.eliminationNotice);
        if (p.liveCheer !== undefined) {
          setLiveCheer(p.liveCheer);
          triggerFloatingCheer(p.liveCheer.emoji, p.liveCheer.targetTeamId);
        }
        if (p.oracleScores !== undefined) {
          setOracleScores(p.oracleScores);
        }
        if (p.revivalNotice !== undefined) {
          setRevivalNotice(p.revivalNotice);
          if (p.revivalNotice) {
            soundManager.playCorrect();
            setTimeout(() => setRevivalNotice(null), 7000);
          }
        }
        if (p.gameEnd !== undefined) {
          setGameEnd(p.gameEnd);
        }
        if (p.mysteryQuestState !== undefined) {
          setRoomState((prev) => (prev ? { ...prev, mysteryQuestState: p.mysteryQuestState } : prev));
          if (p.mysteryQuestState.phase !== "QUESTION_ACTIVE") {
            setCurrentQuestion(null);
            setRevealPayload(null);
            setTimer(null);
            setDisplayModeTab("BOARD");
          }
        }
        if (p.magicWheelState !== undefined) {
          setRoomState((prev) => (prev ? { ...prev, magicWheelState: p.magicWheelState } : prev));
          if (!p.currentQuestion) {
            setCurrentQuestion(null);
            setRevealPayload(null);
            setTimer(null);
            setDisplayModeTab("BOARD");
          }
        }
      }
    };
    window.addEventListener("message", handlePostMessage);

    let sandboxChannel: BroadcastChannel | null = null;
    if (typeof window !== "undefined") {
      const isSandbox = new URLSearchParams(window.location.search).get("sandbox") === "1";
      if (isSandbox || code.startsWith("OFFLINE")) {
        try {
          sandboxChannel = new BroadcastChannel(`quizorra_sandbox_${code}`);
          sandboxChannel.onmessage = (e) => {
            handlePostMessage({ data: e.data } as MessageEvent);
          };
          // Immediately request current authoritative state from sandbox master
          sandboxChannel.postMessage({ type: "REQUEST_CURRENT_STATE" });
        } catch (err) {
          console.warn("[Display] BroadcastChannel init error:", err);
        }
        try {
          window.parent?.postMessage({ type: "REQUEST_CURRENT_STATE" }, "*");
        } catch {}
      }
    }

    if (code.startsWith("OFFLINE")) {
      return () => {
        window.removeEventListener("message", handlePostMessage);
        try { sandboxChannel?.close(); } catch {}
        soundManager.stopMusic();
      };
    }

    const socket: Socket<ServerToClientEvents, ClientToServerEvents> = io({
      transports: ["websocket", "polling"],
    });
    socketRef.current = socket;

    socket.on("connect", () => {
      syncClockWithServer(socket);
      socket.emit("display:join", code);
    });

    socket.on("room:state", (state) => {
      if (state.mode === "OLYMPIA" && typeof window !== "undefined") {
        window.location.replace(`/olympia/display/${code}`);
        return;
      }
      roomStateRef.current = state;
      setRoomState(state);
      const customBgm = (state.config as any)?.bgmTrack;
      if (customBgm) {
        soundManager.setRoomPreferredBgm(customBgm);
      }
      if (state.status === "LOBBY") {
        if (!matchStartingRef.current) {
          soundManager.playLobbyMusic(state.mode);
        }
      } else if (state.status === "FINISHED" || state.status === "PAUSED") {
        soundManager.stopMusic(0, true);
      }
    });

    socket.on("game:starting", (p) => {
      matchStartingRef.current = true;
      const incomingEndsAt = p.endsAt || (Date.now() + getServerClockOffset() + p.seconds * 1000);
      const total = p.total || p.seconds || 5;
      setMatchStarting((prev) => {
        const stableEndsAt = prev?.endsAt || incomingEndsAt;
        const safeSeconds = prev && prev.endsAt === stableEndsAt ? Math.min(prev.seconds, p.seconds) : p.seconds;
        return { seconds: safeSeconds, endsAt: stableEndsAt, total };
      });
      setQuestionPrepare(null);
      setIntermission(null);
      setCurrentQuestion(null);
      setRevealPayload(null);
      soundManager.stopMusic(0, true);
    });

    socket.on("game:prepare", (p) => {
      matchStartingRef.current = false;
      setMatchStarting(null);
      const incomingEndsAt = p.endsAt || (Date.now() + getServerClockOffset() + p.seconds * 1000);
      const total = p.total || p.seconds || 3;
      setQuestionPrepare((prev) => {
        const stableEndsAt = prev?.endsAt || incomingEndsAt;
        const safeSeconds = prev && prev.endsAt === stableEndsAt ? Math.min(prev.seconds, p.seconds) : p.seconds;
        return { ...p, seconds: safeSeconds, endsAt: stableEndsAt, total };
      });
      setIntermission(null);
      setCurrentQuestion(null);
      setRevealPayload(null);
      soundManager.stopMusic(0, true);
    });

    socket.on("game:prepare:clear", () => {
      matchStartingRef.current = false;
      setMatchStarting(null);
      setQuestionPrepare(null);
    });

    socket.on("game:intermission", (p) => {
      setIntermission(p);
      setMatchStarting(null);
      setQuestionPrepare(null);
      setCurrentQuestion(null);
      setRevealPayload(null);
      setTimer(null);
      soundManager.stopMusic(300);
    });

    socket.on("game:question", (q) => {
      soundManager.stopQuestionMusic(0);
      setMatchStarting(null);
      setQuestionPrepare(null);
      setIntermission(null);
      setCurrentQuestion(q);
      setRevealPayload(null);
      setIsStealOpen(Boolean(q.isStealPhase));
      if (q.stealBuzzedTeamId) {
        setStealBuzzed((prev) =>
          prev && prev.teamName === (q.stealBuzzedTeamName || prev.teamName)
            ? prev
            : {
                teamName: q.stealBuzzedTeamName || "Đội cướp",
                playerName: "",
              }
        );
      } else {
        setStealBuzzed(null);
      }
      setDisplayModeTab("QUESTION");
      const isTimerRunning = Boolean(
        q.timerStarted &&
        !q.timerPending &&
        !q.bouncebackSelectPhase &&
        !(q.stealBuzzedTeamId && !q.stealAnsweringActive) &&
        q.endsAt &&
        q.endsAt > Date.now()
      );
      if (isTimerRunning) {
        const auth = calculateAuthoritativeTimer(q.endsAt!, q.timeLimit, q.timeLimit);
        setTimer({ remaining: auth.remaining, total: q.timeLimit, endsAt: q.endsAt });
        if (roomStateRef.current?.mode !== "BUZZ" && roomStateRef.current?.mode !== "MAGIC_WHEEL") {
          soundManager.playQuestionMusic(q.timeLimit, q.question?.id);
        }
      } else {
        setTimer(null);
        if (!q || roomStateRef.current?.mode === "BUZZ") {
          soundManager.stopQuestionMusic(0, true);
        }
      }
    });

    socket.on("game:timer:started", (payload) => {
      const tLimit = payload?.timeLimit ?? 30;
      setCurrentQuestion((prev) =>
        prev
          ? {
              ...prev,
              timerPending: false,
              timerStarted: true,
              startedAt: Date.now(),
              endsAt: payload?.endsAt,
              timeLimit: tLimit,
            }
          : prev
      );
      if (payload?.endsAt) {
        const auth = calculateAuthoritativeTimer(payload.endsAt, tLimit, tLimit);
        setTimer({ remaining: auth.remaining, total: tLimit, endsAt: payload.endsAt });
      }
      if (roomStateRef.current?.mode !== "BUZZ" && roomStateRef.current?.mode !== "MAGIC_WHEEL") {
        soundManager.playQuestionMusic(tLimit, payload?.questionId);
      }
    });

    socket.on("game:timer", (t) => {
      calibrateClockFromPacket(t.serverTime);
      setTimer((prev) => {
        const effectiveEndsAt = t.endsAt || prev?.endsAt;
        if (effectiveEndsAt) {
          const auth = calculateAuthoritativeTimer(effectiveEndsAt, t.total, t.remaining);
          return { remaining: auth.remaining, total: t.total, endsAt: effectiveEndsAt };
        }
        return { remaining: t.remaining, total: t.total, endsAt: t.endsAt };
      });
    });
    socket.on("game:timer:expired", () => {
      setTimer((prev) => (prev ? { ...prev, remaining: 0, endsAt: undefined } : { remaining: 0, total: 30 }));
    });
    socket.on("game:buzz", (p) => {
      setBuzzed({ playerName: p.teamName ?? p.playerName });
      soundManager.stopQuestionMusic(0, true);
      soundManager.playBuzz();
    });
    socket.on("game:buzz:answering", (p) => {
      setBuzzed({ playerName: p.teamName });
      setCurrentQuestion((prev) =>
        prev
          ? {
              ...prev,
              buzzAttemptNumber: p?.attemptNumber ?? prev.buzzAttemptNumber,
              buzzMaxAttempts: p?.maxAttempts ?? prev.buzzMaxAttempts,
              buzzMultiplier: p?.multiplier ?? prev.buzzMultiplier,
            }
          : prev
      );
      const tLimit = p.timeLimit ?? 5;
      const endsAt = Date.now() + tLimit * 1000;
      setTimer({ remaining: tLimit, total: tLimit, endsAt });
      soundManager.stopQuestionMusic(); // Theo luật mới: Phần trả lời không phát âm thêm
    });
    socket.on("game:buzz:wrong_attempt", (p) => {
      soundManager.playWrong();
      setBuzzed(null);
      setCurrentQuestion((prev) =>
        prev
          ? {
              ...prev,
              buzzDisqualifiedTeamIds: p?.disqualifiedTeamIds ?? prev.buzzDisqualifiedTeamIds,
              buzzMaxAttempts: p?.maxAttempts ?? prev.buzzMaxAttempts,
              buzzedTeamId: undefined,
              buzzedTeamName: undefined,
              buzzedBy: undefined,
              buzzAnsweringActive: false,
            }
          : prev
      );
    });
    socket.on("game:bounceback:open_steal", () => {
      setIsStealOpen(true);
      setStealBuzzed(null);
      soundManager.playOlympia5s();
    });
    socket.on("game:bounceback:steal_buzzed", (p) => {
      setIsStealOpen(false);
      setStealBuzzed({ teamName: p.teamName, playerName: p.playerName });
      soundManager.playBuzz();
      // Show prep countdown if server sent prepSeconds
      if (p.prepSeconds && p.prepSeconds > 0) {
        setStealPrepCountdown({ teamName: p.teamName, seconds: p.prepSeconds });
      }
      // Nhạc 5s bấm chuông tiếp tục chạy tới hết file như yêu cầu
    });
    socket.on("game:bounceback:steal_answering", (p) => {
      setStealPrepCountdown(null);
      const tLimit = p.timeLimit ?? 5;
      const endsAt = Date.now() + tLimit * 1000;
      setTimer({ remaining: tLimit, total: tLimit, endsAt });
      if (tLimit <= 5) {
        soundManager.playOlympia5s();
      } else {
        soundManager.playQuestionMusic(tLimit);
      }
    });
    socket.on("game:bounceback:points_selected", (payload) => {
      const ptsTimeLimit = payload.timeLimit ?? (payload.points === 10 ? 15 : payload.points === 20 ? 20 : 30);
      setCurrentQuestion((prev) =>
        prev
          ? {
              ...prev,
              bouncebackSelectPhase: false,
              selectedPointLevel: payload.points,
              timeLimit: ptsTimeLimit,
              timerPending: true,
              timerStarted: false,
              question: {
                ...prev.question,
                points: payload.points,
                timeLimit: ptsTimeLimit,
              },
            }
          : prev
      );
    });
    socket.on("game:early_completed", () => {
      soundManager.stopQuestionMusic(600, true);
      setTimer((prev) => (prev ? { ...prev, remaining: 0, endsAt: undefined } : { remaining: 0, total: 30 }));
    });
    socket.on("game:elimination:round", (payload) => {
      setEliminationNotice({
        round: payload.round ?? 1,
        eliminatedTeamName: payload.eliminatedTeamName,
        survivingTeamsCount: payload.survivingTeamsCount ?? 0,
        isGameOver: payload.isGameOver ?? false,
      });
      soundManager.playWrong();
      setTimeout(() => setEliminationNotice(null), 8000);
    });
    socket.on("game:buzz:closed", () => {
      setIsStealOpen(false);
    });
    socket.on("game:answer:reveal", (payload) => {
      setRevealPayload(payload);
      setIsStealOpen(false);
      if (payload) {
        const payloadKey = payload.questionId || (payload.correctAnswer ? JSON.stringify(payload.correctAnswer) : "revealed");
        if (lastRevealKeyRef.current !== payloadKey) {
          lastRevealKeyRef.current = payloadKey;
          soundManager.stopQuestionMusic(600, true);
          if (payload.answers?.some((a) => a.isCorrect)) {
            soundManager.playCorrect();
          } else {
            soundManager.playWrong();
          }
        }
      }
    });

    socket.on("game:question:clear", () => {
      lastRevealKeyRef.current = null;
      setCurrentQuestion(null);
      setRevealPayload(null);
      setTimer(null);
      setBuzzed(null);
      setStealBuzzed(null);
      setIsStealOpen(false);
      setDisplayModeTab("BOARD");
      soundManager.stopQuestionMusic();
    });
    socket.on("game:wager:bailout_granted", () => {
      soundManager.playCorrect();
    });

    socket.on("game:grid:update", (gridCaroState) => {
      setRoomState((prev) => (prev ? { ...prev, gridCaroState } : prev));
    });
    socket.on("game:dice:update", (diceRaceState) => {
      setRoomState((prev) => (prev ? { ...prev, diceRaceState } : prev));
    });
    socket.on("game:wager:update", (wagerState) => {
      setRoomState((prev) => (prev ? { ...prev, wagerState } : prev));
      if (wagerState.phase === "WAGER_PERIOD") {
        soundManager.playBiddingSuspense();
      } else if (wagerState.phase === "QUESTION_PERIOD" && !wagerState.questionReady) {
        soundManager.stopMusic(300);
      }
    });
    socket.on("game:tournament:update", (tournamentState) => {
      setRoomState((prev) => (prev ? { ...prev, tournamentState } : prev));
    });
    socket.on("game:magic_wheel:update", (magicWheelState) => {
      if (!matchStartingRef.current) {
        setMatchStarting(null);
      }
      setQuestionPrepare(null);
      setRoomState((prev) => (prev ? { ...prev, magicWheelState } : prev));
      if (magicWheelState.phase !== "ROUND_RECAP") {
        setDisplayModeTab("BOARD");
      }
    });
    socket.on("game:magic_wheel:spin_started", () => {
      soundManager.playWheelSpin();
    });
    socket.on("game:magic_wheel:letter_guessed", () => {
      // Dedicated VTV3 highlight.mp3 + letter_open.mp3 / wrong.mp3 are handled inside MagicWheelBoard
    });
    socket.on("game:magic_wheel:puzzle_solved", () => {
      // Dedicated VTV3 solve_win.mp3 / wrong.mp3 are handled inside MagicWheelBoard
    });
    socket.on("game:mystery:update", (mysteryQuestState) => {
      setRoomState((prev) => (prev ? { ...prev, mysteryQuestState } : prev));
      if (mysteryQuestState.phase !== "QUESTION_ACTIVE") {
        setCurrentQuestion(null);
        setRevealPayload(null);
        setTimer(null);
        setDisplayModeTab("BOARD");
      }
    });
    socket.on("game:mystery:card_flipped", (payload) => {
      if (payload.audioTrigger === "CORRECT") {
        soundManager.playCorrect();
      } else if (payload.audioTrigger === "WRONG") {
        soundManager.playWrong();
      }
    });
    socket.on("game:mystery:cashed_out", () => {
      soundManager.playCorrect();
    });
    socket.on("game:mystery:steal_open", () => {
      soundManager.playBuzz();
    });
    socket.on("game:mystery:steal_buzzed", () => {
      soundManager.playBuzz();
    });
    socket.on("tournament:cheer:broadcast", (payload) => {
      setLiveCheer(payload);
      triggerFloatingCheer(payload.emoji, payload.targetTeamId);
      soundManager.playBuzz();
    });
    socket.on("tournament:oracle:update", ({ oracleScores }) => {
      setOracleScores(oracleScores);
      setRoomState((prev) => {
        if (!prev || !prev.tournamentState) return prev;
        return {
          ...prev,
          tournamentState: {
            ...prev.tournamentState,
            oracleScores,
          },
        };
      });
    });
    socket.on("elimination:revival", (payload) => {
      setRevivalNotice(payload);
      soundManager.playCorrect();
      setTimeout(() => {
        setRevivalNotice(null);
      }, 7000);
    });
    socket.on("game:grid:caro:celebrate", () => {
      soundManager.playCorrect();
    });
    socket.on("game:dice:rolled", () => {
      soundManager.playBuzz();
    });
    socket.on("game:buzz:unlocked", (payload) => {
      setBuzzed(null);
      setCurrentQuestion((prev) => (prev ? {
        ...prev,
        buzzUnlocked: true,
        buzzWindowActive: true,
        buzzAttemptNumber: payload?.attemptNumber ?? prev.buzzAttemptNumber,
        buzzMaxAttempts: payload?.maxAttempts ?? prev.buzzMaxAttempts,
        buzzMultiplier: payload?.multiplier ?? prev.buzzMultiplier,
        buzzedTeamId: undefined,
        buzzedTeamName: undefined,
        buzzedBy: undefined,
        buzzAnsweringActive: false,
      } : prev));
      if (payload?.endsAt) {
        setTimer({ remaining: payload.remainingSeconds || 5, total: 5, endsAt: payload.endsAt });
      }
      soundManager.playOlympia5s();
    });
    socket.on("game:buzz:locked", () => {
      setCurrentQuestion((prev) => (prev ? { ...prev, buzzUnlocked: false } : prev));
    });
    socket.on("game:buzz:closed", () => {
      setCurrentQuestion((prev) => (prev ? { ...prev, buzzUnlocked: false, buzzWindowActive: false } : prev));
    });
    socket.on("game:powerup:used", (p) => {
      setLastPowerup(p);
      soundManager.playPowerup();
      setTimeout(() => setLastPowerup(null), 4000);
    });
    socket.on("game:tie_breaker:state", (tbState) => {
      setTieBreaker(tbState);
    });
    socket.on("game:ended", (payload) => {
      soundManager.stopMusic(0, true);
      setTieBreaker(null);
      setGameEnd(payload);
    });
    socket.on("game:paused", () => {
      soundManager.stopMusic();
      setRoomState((s) => s ? { ...s, status: "PAUSED" } : s);
    });
    socket.on("game:resumed", () => {
      setRoomState((s) => s ? { ...s, status: "PLAYING" } : s);
      const isTimerRunning = Boolean(
        currentQuestion?.timerStarted &&
        !currentQuestion?.timerPending &&
        currentQuestion?.endsAt &&
        currentQuestion?.endsAt > Date.now()
      );
      if (isTimerRunning && roomState?.mode !== "BUZZ") {
        soundManager.playQuestionMusic(currentQuestion?.timeLimit, currentQuestion?.question?.id);
      }
    });
    socket.on("game:score:update", (scores) => {
      setRoomState((prev) => {
        if (!prev) return prev;
        const teams = prev.teams.map((t) => {
          const u = scores.find((s) => s.teamId === t.id);
          return u ? { ...t, score: u.score } : t;
        });
        const players = prev.players.map((p) => {
          const u = scores.find((s) => s.playerId === p.id);
          return u ? { ...p, score: u.score } : p;
        });
        return { ...prev, teams, players };
      });
    });

    return () => {
      window.removeEventListener("message", handlePostMessage);
      try { sandboxChannel?.close(); } catch {}
      soundManager.stopMusic();
      socket.disconnect();
    };
  }, [code]);

  const handleUnlockAudio = useCallback(() => {
    if (audioUnlocked) return;
    soundManager.unlockAudio();
    soundManager.setMuted(false);
    setAudioUnlocked(true);
    setSoundMuted(false);
    if (!matchStarting && !questionPrepare) {
      if (!currentQuestion && roomState?.status === "LOBBY") {
        soundManager.playLobbyMusic(roomState?.mode);
      } else if (
        currentQuestion &&
        !revealPayload &&
        currentQuestion.timerStarted &&
        !currentQuestion.timerPending &&
        currentQuestion.endsAt &&
        currentQuestion.endsAt > Date.now() &&
        roomState?.mode !== "BUZZ" &&
        roomState?.mode !== "MAGIC_WHEEL"
      ) {
        soundManager.playQuestionMusic(currentQuestion?.timeLimit, currentQuestion?.question?.id);
      }
    }
  }, [audioUnlocked, currentQuestion, matchStarting, questionPrepare, revealPayload, roomState?.mode, roomState?.status]);

  useEffect(() => {
    if (audioUnlocked) return;
    const onUserInteraction = () => {
      handleUnlockAudio();
    };
    window.addEventListener("click", onUserInteraction);
    window.addEventListener("pointerdown", onUserInteraction);
    window.addEventListener("keydown", onUserInteraction);
    return () => {
      window.removeEventListener("click", onUserInteraction);
      window.removeEventListener("pointerdown", onUserInteraction);
      window.removeEventListener("keydown", onUserInteraction);
    };
  }, [audioUnlocked, handleUnlockAudio]);

  const toggleSound = () => {
    const next = !soundMuted;
    setSoundMuted(next);
    soundManager.setMuted(next);
    if (!next) {
      handleUnlockAudio();
    }
  };

  if (tieBreaker) {
    return <TieBreakerOverlay role="DISPLAY" tieBreaker={tieBreaker} />;
  }

  // ── Leaderboard (game end) ──────────────────────────────────────────────────
  if (gameEnd) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center p-8 bg-gradient-to-br from-purple-900 to-cyan-900">
        <h1 className="text-6xl font-black mb-2 text-white inline-flex items-center gap-4">
          <SystemIcon name="trophy" className="w-14 h-14 text-amber-400 shrink-0" />
          <span>Kết quả</span>
        </h1>
        <p className="text-xl text-white/70 mb-12">Game kết thúc!</p>
        <div className="w-full max-w-2xl space-y-4">
          {gameEnd.leaderboard.slice(0, 10).map((entry) => (
            <div
              key={entry.rank}
              className={`flex items-center gap-6 p-6 rounded-2xl glass ${
                entry.rank === 1 ? "border-yellow-400 border-2 glow-cyan" : ""
              }`}
            >
              <span className="text-4xl font-black w-12">
                {entry.rank === 1 ? "🥇" : entry.rank === 2 ? "🥈" : entry.rank === 3 ? "🥉" : `#${entry.rank}`}
              </span>
              <div className="flex-1">
                <p className="text-2xl font-bold">{entry.name}</p>
                <p className="text-muted-foreground">{entry.correctAnswers}/{entry.totalAnswers} câu đúng</p>
              </div>
              <span className="text-3xl font-black text-cyan-400">{entry.score.toLocaleString()} pts</span>
            </div>
          ))}
        </div>
      </div>
    );
  }

  // ── Match Warmup Countdown (5s) ──────────────────────────────────────────
  if (matchStarting) {
    return (
      <div
        className="min-h-screen flex flex-col items-center justify-center p-8 bg-gradient-to-br from-purple-950 via-[#0f0f1a] to-cyan-950 relative overflow-hidden cursor-pointer"
        onClick={handleUnlockAudio}
      >
        {/* Floating Sound Toggle */}
        <div className="absolute top-6 right-6 z-20">
          <button
            onClick={(e) => { e.stopPropagation(); toggleSound(); }}
            className="px-4 py-2 rounded-xl glass border border-white/20 text-sm font-bold flex items-center gap-2 hover:bg-white/10 transition"
          >
            {soundMuted ? "🔇 Đã tắt âm" : "🔊 Âm thanh: BẬT"}
          </button>
        </div>

        {mounted && !audioUnlocked && !isSandbox && (
          <div
            onClick={handleUnlockAudio}
            className="fixed top-4 left-1/2 -translate-x-1/2 z-50 px-6 py-2.5 rounded-full bg-gradient-to-r from-purple-600 to-cyan-600 text-white text-xs sm:text-sm font-bold shadow-xl border border-white/30 cursor-pointer flex items-center gap-2 animate-bounce"
          >
            <span>🔊</span>
            <span>Nhấp chuột bất kỳ đâu để bật âm thanh hội trường</span>
          </div>
        )}

        {roomState?.mode === "DICE_RACE" && roomState?.diceRaceState ? (
          <div className="w-full max-w-6xl space-y-4 animate-slide-up z-10">
            <div className="flex items-center justify-between p-3.5 sm:p-4 rounded-2xl glass border border-amber-500/40 bg-amber-500/10 shadow-xl">
              <div className="flex items-center gap-3">
                <span className="text-3xl animate-bounce">🏁</span>
                <div className="text-left">
                  <h2 className="text-xl sm:text-2xl font-black text-amber-300">
                    ĐUA CỜ BẮT ĐẦU!
                  </h2>
                  <p className="text-xs sm:text-sm text-amber-200/90">
                    Chuẩn bị xuất phát...
                  </p>
                </div>
              </div>
              <div className="inline-flex items-center justify-center w-14 h-14 rounded-2xl bg-gradient-to-br from-amber-500 to-orange-500 text-black font-black text-2xl shadow-xl border-2 border-amber-300 shrink-0">
                {matchStarting.seconds}s
              </div>
            </div>
            <DiceRaceTrack diceState={roomState.diceRaceState} isDisplay={true} mode="full" />
          </div>
        ) : (
          <div className="text-center z-10 max-w-2xl space-y-6 animate-slide-up">
            <div className="inline-flex items-center gap-2 px-5 py-2 rounded-full bg-purple-500/20 text-purple-300 border border-purple-500/30 text-sm font-bold uppercase tracking-widest">
              ⚡ Chuẩn bị
            </div>
            <h1 className="text-5xl sm:text-7xl font-black bg-gradient-to-r from-purple-400 via-pink-400 to-cyan-400 bg-clip-text text-transparent">
              {roomState?.name ?? "Quizorra"}
            </h1>
            <p className="text-xl text-white/70">
              Các đội hãy sẵn sàng!
            </p>
            <div className="py-6 flex flex-col items-center justify-center">
              <div className="relative flex items-center justify-center">
                <ContinuousTimerRing
                  endsAt={matchStarting.endsAt}
                  total={matchStarting.total || 5}
                  radius={36}
                  strokeWidth={5}
                  color="#c084fc"
                  remainingText=""
                />
                <div className="absolute inset-0 flex items-center justify-center">
                  <span className="text-white text-4xl sm:text-5xl font-black drop-shadow-2xl font-mono">
                    {matchStarting.seconds}
                  </span>
                </div>
              </div>
              <div className="w-64 max-w-xs mt-6">
                <ContinuousTimerBar
                  endsAt={matchStarting.endsAt}
                  total={matchStarting.total || 5}
                  color="#c084fc"
                  heightClassName="h-3"
                />
              </div>
            </div>
            <p className="text-sm text-cyan-300 font-mono tracking-wider animate-pulse">
              Bắt đầu sau tiếng chuông...
            </p>
          </div>
        )}
      </div>
    );
  }

  // ── Intermission Screen (Leaderboard / Mode Standings Between Questions) ────
  if (intermission) {
    const isCaro = roomState?.mode === "GRID_CARO" && roomState.gridCaroState;
    const isDice = roomState?.mode === "DICE_RACE" && roomState.diceRaceState;
    const isWager = roomState?.mode === "WAGER" && roomState.wagerState;
    const isTour = roomState?.mode === "TOURNAMENT" && roomState.tournamentState;
    const isMystery = roomState?.mode === "MYSTERY_QUEST" && roomState.mysteryQuestState;
    const isMagicWheel = roomState?.mode === "MAGIC_WHEEL" && roomState.magicWheelState;

    const participants = [...(roomState?.teamMode === "TEAM" ? roomState.teams : roomState?.players ?? [])]
      .sort((a: any, b: any) => (b.score ?? 0) - (a.score ?? 0));
    const top1 = participants[0];
    const top2 = participants[1];
    const top3 = participants[2];
    const rest = participants.slice(3);

    return (
      <div
        className="min-h-screen flex flex-col justify-between p-4 sm:p-8 bg-gradient-to-br from-[#0c0d18] via-[#121429] to-[#0c1a2e] relative overflow-hidden cursor-pointer"
        onClick={handleUnlockAudio}
      >
        {/* Floating Sound Toggle */}
        <div className="absolute top-6 right-6 z-20">
          <button
            onClick={(e) => { e.stopPropagation(); toggleSound(); }}
            className="px-4 py-2 rounded-xl glass border border-white/20 text-sm font-bold flex items-center gap-2 hover:bg-white/10 transition"
          >
            {soundMuted ? "🔇 Đã tắt âm" : "🔊 Âm thanh: BẬT"}
          </button>
        </div>

        {mounted && !audioUnlocked && !isSandbox && (
          <div
            onClick={handleUnlockAudio}
            className="fixed top-4 left-1/2 -translate-x-1/2 z-50 px-6 py-2.5 rounded-full bg-gradient-to-r from-purple-600 to-cyan-600 text-white text-xs sm:text-sm font-bold shadow-xl border border-white/30 cursor-pointer flex items-center gap-2 animate-bounce"
          >
            <span>🔊</span>
            <span>Nhấp chuột bất kỳ đâu để bật âm thanh hội trường</span>
          </div>
        )}

        {/* Mode Specific Standings */}
        {isCaro ? (
          <div className="w-full max-w-5xl mx-auto flex-1 flex flex-col justify-center animate-slide-up">
            <div className="text-center mb-4">
              <span className="px-4 py-1.5 rounded-full text-xs font-black uppercase tracking-wider bg-purple-500/20 text-purple-300 border border-purple-500/30">
                Bàn cờ Caro & Lượt thi đấu
              </span>
              <h2 className="text-3xl sm:text-4xl font-black text-white mt-2">Cục diện bàn cờ Caro</h2>
              <p className="text-sm text-cyan-300 mt-1 font-semibold">
                Chuẩn bị bước vào Câu hỏi #{intermission.nextQuestionIndex + 1} / {intermission.totalQuestions}
              </p>
            </div>
            <GridCaroBoard gridState={roomState.gridCaroState!} isDisplay={true} />
          </div>
        ) : isDice ? (
          <div className="w-full max-w-5xl mx-auto flex-1 flex flex-col justify-center animate-slide-up">
            <div className="text-center mb-4">
              <span className="px-4 py-1.5 rounded-full text-xs font-black uppercase tracking-wider bg-indigo-500/20 text-indigo-300 border border-indigo-500/30">
                Đường đua xúc xắc & Vị trí các đội
              </span>
              <h2 className="text-3xl sm:text-4xl font-black text-white mt-2">Đường đua xí ngầu</h2>
              <p className="text-sm text-cyan-300 mt-1 font-semibold">
                Chuẩn bị bước vào Câu hỏi #{intermission.nextQuestionIndex + 1} / {intermission.totalQuestions}
              </p>
            </div>
            <DiceRaceTrack diceState={roomState.diceRaceState!} isDisplay={true} />
          </div>
        ) : isWager ? (
          <div className="w-full max-w-5xl mx-auto flex-1 flex flex-col justify-center animate-slide-up">
            <div className="text-center mb-4">
              <span className="px-4 py-1.5 rounded-full text-xs font-black uppercase tracking-wider bg-amber-500/20 text-amber-300 border border-amber-500/30">
                Bảng điểm & Điểm cược các đội
              </span>
              <h2 className="text-3xl sm:text-4xl font-black text-white mt-2">Tổng kết điểm cược</h2>
              <p className="text-sm text-cyan-300 mt-1 font-semibold">
                Chuẩn bị bước vào Câu hỏi #{intermission.nextQuestionIndex + 1} / {intermission.totalQuestions}
              </p>
            </div>
            <WagerPanel
              wagerState={roomState.wagerState!}
              isDisplay={true}
              teams={roomState.teams}
              positiveTeamsCount={roomState.teams.filter((t) => t.score > 0).length}
            />
          </div>
        ) : isTour ? (
          <div className="w-full max-w-5xl mx-auto flex-1 flex flex-col justify-center animate-slide-up">
            <div className="text-center mb-4">
              <span className="px-4 py-1.5 rounded-full text-xs font-black uppercase tracking-wider bg-purple-500/20 text-purple-300 border border-purple-500/30">
                Nhánh thi đấu đối kháng 1v1
              </span>
              <h2 className="text-3xl sm:text-4xl font-black text-white mt-2">CÂY ĐẤU LOẠI TRỰC TIẾP</h2>
              <p className="text-sm text-cyan-300 mt-1 font-semibold">
                Chuẩn bị bước vào Câu hỏi #{intermission.nextQuestionIndex + 1} / {intermission.totalQuestions}
              </p>
            </div>
            <TournamentBracket tournamentState={roomState.tournamentState!} isDisplay={true} />
          </div>
        ) : isMystery && roomState.mysteryQuestState?.phase !== "QUESTION_ACTIVE" ? (
          <div className="w-full max-w-6xl mx-auto flex-1 flex flex-col justify-start md:justify-center overflow-y-auto animate-slide-up">
            <MysteryQuestBoard mysteryState={roomState.mysteryQuestState!} isDisplay={true} teams={roomState.teams} />
          </div>
        ) : isMagicWheel ? (
          <div className="w-full h-full flex-1 flex flex-col justify-center overflow-hidden animate-slide-up">
            <MagicWheelBoard
              wheelState={roomState.magicWheelState!}
              isDisplay={true}
              teams={roomState.teams}
              onLuckyPick={(index) => {
                if (isSandbox) {
                  window.parent.postMessage({ type: "MAGIC_WHEEL_LUCKY_PICK", index }, "*");
                } else {
                  socketRef.current?.emit("magic_wheel:lucky_pick", { index });
                }
              }}
            />
          </div>
        ) : (
          /* Grand Leaderboard Intermission for BUZZ, CLASSIC, OLYMPIA, ELIMINATION, etc. */
          <div className="w-full max-w-5xl mx-auto flex-1 flex flex-col justify-center items-center py-4 space-y-6 animate-slide-up">
            <div className="text-center space-y-2">
              <div className="inline-flex items-center gap-2 px-5 py-1.5 rounded-full bg-gradient-to-r from-purple-500/20 via-pink-500/20 to-cyan-500/20 border border-purple-500/40 text-cyan-300 font-black text-xs uppercase tracking-widest shadow-lg">
                <span>📊</span>
                <span>Bảng xếp hạng tổng hợp giữa các câu thi</span>
              </div>
              <h2 className="text-4xl sm:text-6xl font-black bg-gradient-to-r from-purple-400 via-pink-300 to-cyan-400 bg-clip-text text-transparent">
                Cục diện điểm số
              </h2>
              <p className="text-sm sm:text-base text-slate-300">
                Sẵn sàng cho Câu hỏi #{intermission.nextQuestionIndex + 1} / {intermission.totalQuestions}
              </p>
            </div>

            {/* Top 3 Podium */}
            <div className="grid grid-cols-3 gap-3 sm:gap-6 w-full max-w-3xl items-end pt-6">
              {/* Rank 2 (Silver) */}
              {top2 ? (
                <div className="flex flex-col items-center animate-slide-up">
                  <div className="w-16 h-16 sm:w-20 sm:h-20 rounded-full border-4 border-slate-300 shadow-xl flex items-center justify-center text-2xl font-black mb-2" style={{ background: (top2 as any)?.color || "#94a3b8" }}>
                    {top2.name.charAt(0).toUpperCase()}
                  </div>
                  <p className="font-black text-sm sm:text-lg text-white truncate max-w-[110px] sm:max-w-[150px]">{top2.name}</p>
                  <p className="text-cyan-300 font-mono font-black text-base sm:text-2xl mt-0.5">{top2.score?.toLocaleString() || 0} pts</p>
                  <div className="w-full h-32 sm:h-40 glass rounded-t-2xl border-t-4 border-slate-300 bg-slate-500/20 flex flex-col items-center justify-center mt-2 shadow-xl">
                    <span className="text-3xl sm:text-4xl">🥈</span>
                    <span className="text-xs font-black uppercase text-slate-300 mt-1">HẠNG 2</span>
                  </div>
                </div>
              ) : <div />}

              {/* Rank 1 (Gold) */}
              {top1 ? (
                <div className="flex flex-col items-center animate-bounce-in relative">
                  <span className="text-3xl sm:text-4xl absolute -top-10 animate-bounce">👑</span>
                  <div className="w-20 h-20 sm:w-24 sm:h-24 rounded-full border-4 border-yellow-400 shadow-2xl flex items-center justify-center text-3xl font-black mb-2 ring-4 ring-yellow-400/40 glow-purple" style={{ background: (top1 as any)?.color || "#eab308" }}>
                    {top1.name.charAt(0).toUpperCase()}
                  </div>
                  <p className="font-black text-base sm:text-xl text-yellow-300 truncate max-w-[130px] sm:max-w-[180px]">{top1.name}</p>
                  <p className="text-yellow-400 font-mono font-black text-xl sm:text-3xl mt-0.5">{top1.score?.toLocaleString() || 0} pts</p>
                  <div className="w-full h-44 sm:h-52 glass rounded-t-2xl border-t-4 border-yellow-400 bg-yellow-500/20 flex flex-col items-center justify-center mt-2 shadow-2xl ring-2 ring-yellow-400/30">
                    <span className="text-4xl sm:text-5xl">🥇</span>
                    <span className="text-sm font-black uppercase text-yellow-300 mt-1">QUÁN QUÂN</span>
                  </div>
                </div>
              ) : <div />}

              {/* Rank 3 (Bronze) */}
              {top3 ? (
                <div className="flex flex-col items-center animate-slide-up">
                  <div className="w-14 h-14 sm:w-18 sm:h-18 rounded-full border-4 border-amber-600 shadow-xl flex items-center justify-center text-xl font-black mb-2" style={{ background: (top3 as any)?.color || "#d97706" }}>
                    {top3.name.charAt(0).toUpperCase()}
                  </div>
                  <p className="font-black text-xs sm:text-base text-white truncate max-w-[100px] sm:max-w-[140px]">{top3.name}</p>
                  <p className="text-cyan-300 font-mono font-black text-sm sm:text-xl mt-0.5">{top3.score?.toLocaleString() || 0} pts</p>
                  <div className="w-full h-24 sm:h-32 glass rounded-t-2xl border-t-4 border-amber-600 bg-amber-600/20 flex flex-col items-center justify-center mt-2 shadow-xl">
                    <span className="text-2xl sm:text-3xl">🥉</span>
                    <span className="text-xs font-black uppercase text-amber-400 mt-1">HẠNG 3</span>
                  </div>
                </div>
              ) : <div />}
            </div>

            {/* Remaining teams list (Rank 4+) */}
            {rest.length > 0 && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 w-full max-w-2xl pt-2">
                {rest.map((p: any, idx: number) => (
                  <div
                    key={p.id}
                    className="flex items-center justify-between p-3 rounded-xl glass border border-white/10"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="w-7 h-7 rounded-lg bg-white/10 flex items-center justify-center text-xs font-black text-slate-300 shrink-0">
                        #{idx + 4}
                      </span>
                      <div className="w-3.5 h-3.5 rounded-full shrink-0" style={{ background: p.color || "#6366f1" }} />
                      <span className="font-bold text-sm text-white truncate">{p.name}</span>
                    </div>
                    <span className="font-mono font-bold text-sm text-cyan-300 shrink-0">{p.score?.toLocaleString() || 0} pts</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Footer announcement */}
        <div className="text-center py-3 border-t border-white/10">
          <p className="text-xs sm:text-sm text-cyan-300/80 font-medium animate-pulse inline-flex items-center gap-2">
            <span>⚡</span>
            <span>Quản trò đang kiểm tra điểm số · Chuẩn bị bước vào câu hỏi tiếp theo!</span>
          </p>
        </div>
      </div>
    );
  }

  // ── Lobby ──────────────────────────────────────────────────────────────────
  if (!currentQuestion && (!roomState || roomState.status === "LOBBY")) {
    const isTeamMode = roomState?.teamMode === "TEAM";
    const { mainTitle, badgeText } = formatRoomTitle(roomState?.name, roomState?.mode);

    return (
      <div className="h-screen max-h-screen overflow-hidden flex flex-col p-3 sm:p-5 max-w-7xl mx-auto w-full relative" onClick={handleUnlockAudio}>
        {/* Top Navigation & Status Bar - Sleek & Compact */}
        <div className="w-full flex items-center justify-between gap-3 mb-3 z-20 pb-2.5 border-b border-white/10 shrink-0">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="px-3 py-1 rounded-full text-xs font-black uppercase tracking-wider bg-purple-500/20 text-purple-300 border border-purple-500/30 whitespace-nowrap">
              {isTeamMode ? "Đấu Đội" : "Cá Nhân"}
            </span>
            <span className="px-3 py-1 rounded-full text-xs font-bold bg-cyan-500/15 text-cyan-300 border border-cyan-500/30 whitespace-nowrap">
              [{roomState?.mode}]
            </span>
            <button
              type="button"
              onClick={(e) => { e.stopPropagation(); setShowRulesModal(true); }}
              className="px-3 py-1 rounded-full glass border border-white/20 text-xs font-bold flex items-center gap-1.5 text-cyan-300 hover:text-white hover:bg-white/10 transition whitespace-nowrap cursor-pointer shadow-sm"
            >
              <span>📖</span>
              <span>Thể lệ vắn tắt</span>
            </button>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={(e) => { e.stopPropagation(); toggleSound(); }}
              className="px-3 py-1 rounded-full glass border border-white/20 text-xs font-bold flex items-center gap-1.5 hover:bg-white/10 transition whitespace-nowrap cursor-pointer"
            >
              {soundMuted ? "🔇 Đã tắt âm" : "🔊 Nhạc nền: BẬT"}
            </button>
          </div>
        </div>

        {mounted && !audioUnlocked && !isSandbox && (
          <div
            onClick={handleUnlockAudio}
            className="fixed top-3 left-1/2 -translate-x-1/2 z-50 px-5 py-2 rounded-full bg-gradient-to-r from-purple-600 to-cyan-600 text-white text-xs font-bold shadow-xl border border-white/30 cursor-pointer flex items-center gap-2 animate-bounce text-center max-w-[90vw]"
          >
            <span>🔊</span>
            <span>Nhấp chuột bất kỳ đâu để bật nhạc nền và âm thanh hội trường</span>
          </div>
        )}

        {/* Responsive Two-Column Main Body */}
        <div className="grid grid-cols-1 md:grid-cols-12 gap-3 sm:gap-4 flex-1 min-h-0 w-full min-w-0 max-w-full items-stretch overflow-y-auto md:overflow-hidden">
          {/* Left Column: Room identity, Large PIN, Link & Rules Trigger */}
          <div className="md:col-span-5 flex flex-col justify-between glass rounded-3xl p-3.5 sm:p-5 border border-white/10 shadow-2xl overflow-hidden bg-gradient-to-b from-[#15172b]/95 to-[#0e1022]/95 min-h-0 min-w-0 max-w-full">
            {/* Header info */}
            <div>
              <div className="inline-block max-w-full px-3 py-0.5 rounded-full text-[11px] font-mono font-bold tracking-wider bg-purple-500/20 text-cyan-300 border border-cyan-400/30 mb-2 shadow-[0_0_10px_rgba(6,182,212,0.3)] truncate">
                {badgeText}
              </div>
              <h1 className="text-xl sm:text-3xl md:text-2xl lg:text-4xl font-black bg-gradient-to-r from-purple-300 via-pink-300 to-cyan-300 bg-clip-text text-transparent tracking-tight leading-tight break-words">
                {mainTitle}
              </h1>
            </div>

            {/* Compact PIN Box & QR Code */}
            <div className="my-auto py-1.5 sm:py-2 text-center min-w-0 max-w-full space-y-1.5">
              <p className="text-xs text-slate-400 font-semibold uppercase tracking-wider">Mã phòng tham gia</p>
              <div className="flex items-center justify-center gap-2.5">
                <div className="px-3 sm:px-4 py-1.5 sm:py-2 rounded-2xl glass border-2 border-purple-500/50 glow-purple shadow-xl bg-black/40 max-w-[240px] sm:max-w-[280px]">
                  <p className="text-2xl xs:text-3xl sm:text-4xl lg:text-4xl font-black font-mono tracking-wider text-cyan-300 truncate tabular-nums">{code}</p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowQRModal(true)}
                  className="p-1 sm:p-1.5 rounded-2xl glass border border-cyan-500/40 hover:border-cyan-400 bg-white/5 hover:bg-white/10 transition shadow-lg group flex flex-col items-center cursor-pointer shrink-0"
                  title="Bấm để phóng to mã QR cho cả khán phòng quét"
                >
                  <div className="w-10 h-10 sm:w-11 sm:h-11 bg-white p-1 rounded-xl flex items-center justify-center overflow-hidden">
                    {displayQrUrl ? (
                      /* eslint-disable-next-line @next/next/no-img-element */
                      <img src={displayQrUrl} alt="QR Code" className="w-full h-full block" />
                    ) : (
                      <span className="text-[10px] text-slate-800 font-mono">QR</span>
                    )}
                  </div>
                  <span className="text-[9px] text-cyan-300 font-bold mt-0.5 group-hover:text-white flex items-center gap-0.5">
                    <span>⛶ Phóng to</span>
                  </span>
                </button>
              </div>
              <p className="text-slate-300 mt-0.5 text-xs sm:text-sm truncate">
                Quét mã QR hoặc truy cập <span className="text-white font-bold font-mono bg-white/10 px-2 py-0.5 rounded">/play?pin={code}</span>
              </p>
            </div>

            {/* Quick Rules Footer Callout */}
            <div className="p-3 sm:p-3.5 rounded-2xl bg-white/5 border border-white/10 flex flex-wrap sm:flex-nowrap items-center justify-between gap-2.5 min-w-0">
              <div className="min-w-0 flex-1">
                <div className="text-xs font-bold text-amber-300 flex items-center gap-1.5 leading-snug">
                  <span className="shrink-0">⚡</span>
                  <span className="whitespace-normal sm:truncate">
                    {roomState?.mode === "MAGIC_WHEEL" ? "Magic Wheel" : "Đấu Trường Quiz"}
                  </span>
                </div>
                <div className="text-[11px] text-slate-400 truncate">
                  {roomState?.mode === "MAGIC_WHEEL"
                    ? (roomState.magicWheelState?.edition === "ENGLISH" ? "🇺🇸 Bản Tiếng Anh" : "🇻🇳 Bản Tiếng Việt")
                    : "Sẵn sàng khởi tranh theo thời gian thực"}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowRulesModal(true)}
                className="px-2.5 py-1.5 sm:px-3 sm:py-1.5 rounded-xl bg-purple-600/30 hover:bg-purple-600/50 border border-purple-500/40 text-purple-200 text-[11px] sm:text-xs font-bold whitespace-nowrap transition cursor-pointer shrink-0"
              >
                Xem thể lệ →
              </button>
            </div>

            {/* Bottom-Left Controls Dock (Vùng đỏ: Cài đặt & Pháp lý trong sảnh) */}
            <div className="flex items-center justify-between pt-1 shrink-0">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setShowGlobalSettingsModal(true)}
                  className="group flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#12162a]/90 hover:bg-[#1c2242] border border-purple-500/30 hover:border-purple-400 text-xs text-slate-300 hover:text-white shadow-lg backdrop-blur-md transition-all active:scale-95 cursor-pointer"
                  title="Cài đặt hệ thống (Âm thanh, Toàn màn hình)"
                >
                  <span className="w-3.5 h-3.5 rounded-full bg-purple-500/20 text-purple-400 flex items-center justify-center shrink-0">
                    <svg className="w-2.5 h-2.5 group-hover:rotate-45 transition-transform" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z" />
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                    </svg>
                  </span>
                  <span className="font-semibold text-[11px] text-slate-300 group-hover:text-purple-200">
                    Cài đặt
                  </span>
                </button>
                <FloatingLegalButton />
              </div>
              <span className="text-[10px] text-slate-500 font-mono">Quizorra Live</span>
            </div>
          </div>

          {/* Right Column: Teams / Participants (adaptive, internal scroll if > 6 teams) */}
          <div className="md:col-span-7 flex flex-col glass rounded-3xl p-3.5 sm:p-5 border border-white/10 shadow-2xl min-h-0 bg-[#121324]/90 overflow-hidden min-w-0 max-w-full">
            {/* Right Column Header */}
            <div className="flex items-center justify-between border-b border-white/10 pb-3 mb-3 shrink-0">
              <div className="flex items-center gap-2">
                <h3 className="font-black text-base sm:text-lg text-white flex items-center gap-2">
                  <span>🛡️</span>
                  <span>{isTeamMode ? `Danh Sách Đội (${roomState?.teams?.length || 0})` : `Thí Sinh (${roomState?.players?.length || 0})`}</span>
                </h3>
              </div>
              <span className="text-xs text-slate-400 font-medium">Chờ chủ phòng bắt đầu...</span>
            </div>

            {/* Internal Scrollable Content */}
            <div className="flex-1 min-h-0 overflow-y-auto pr-1 scrollbar-thin">
              {isTeamMode ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {(roomState?.teams || []).map((t) => {
                    const members = (roomState?.players || []).filter((pl) => pl.teamId === t.id);
                    return (
                      <div
                        key={t.id}
                        className="glass rounded-2xl p-3 sm:p-4 border-2 flex flex-col justify-between transition-all hover:scale-[1.01] min-w-0"
                        style={{ borderColor: t.color }}
                      >
                        <div>
                          <div className="flex items-center gap-3 mb-2.5">
                            <div
                              className="w-10 h-10 rounded-full flex items-center justify-center text-lg font-black text-white shadow shrink-0"
                              style={{ background: t.color }}
                            >
                              {t.name.charAt(0).toUpperCase()}
                            </div>
                            <div className="min-w-0 flex-1">
                              <p className="font-bold text-base truncate text-white">{t.name}</p>
                              <p className="text-[11px] text-muted-foreground">{members.length} thành viên</p>
                            </div>
                          </div>

                          <div className="flex flex-wrap gap-1.5 min-h-[30px]">
                            {members.length > 0 ? (
                              members.map((m) => (
                                <span
                                  key={m.id}
                                  className="px-2 py-0.5 rounded-md text-[11px] font-medium bg-white/10 text-slate-200 border border-white/10 truncate max-w-[140px]"
                                >
                                  {m.name}
                                </span>
                              ))
                            ) : (
                              <span className="text-[11px] text-slate-400 italic">Chờ thành viên vào đội...</span>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
                  {(roomState?.players ?? []).map((p) => (
                    <div key={p.id} className="glass rounded-xl p-3 text-center border border-white/10">
                      <div
                        className="w-10 h-10 rounded-full mx-auto mb-1.5 flex items-center justify-center text-base font-bold text-white shadow"
                        style={{ background: "#6366f1" }}
                      >
                        {p.name.charAt(0).toUpperCase()}
                      </div>
                      <p className="text-xs font-semibold truncate text-white">{p.name}</p>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Unassigned warning strip if any */}
            {isTeamMode && (() => {
              const unassigned = (roomState?.players || []).filter((pl) => !pl.teamId);
              if (unassigned.length === 0) return null;
              return (
                <div className="mt-3 p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-center text-xs text-amber-300 shrink-0">
                  ⚠️ <strong>Chưa chọn đội ({unassigned.length}):</strong> {unassigned.map((pl) => pl.name).join(", ")}
                </div>
              );
            })()}
          </div>
        </div>

        {/* Rules Modal in Lobby */}
        <GameModeRulesModal
          mode={roomState?.mode}
          isOpen={showRulesModal}
          onClose={() => setShowRulesModal(false)}
        />
        <RoomQRCodeModal
          isOpen={showQRModal}
          onClose={() => setShowQRModal(false)}
          roomCode={code}
          roomTitle={(roomState as any)?.title || (roomState as any)?.name || mainTitle || "Phòng Thi Đấu"}
        />
      </div>
    );
  }

  // ── Active Game ────────────────────────────────────────────────────────────
  if (!roomState) return null;

  const getDisplayEntryEffectiveScore = (entry: any) => {
    const base = entry?.score || 0;
    if (
      roomState.mode === "MAGIC_WHEEL" &&
      roomState.teamMode === "TEAM" &&
      roomState.magicWheelState?.phase !== "ROUND_RECAP"
    ) {
      return base + (roomState.magicWheelState?.roundScores?.[entry.id] || 0);
    }
    return base;
  };

  const sortedTeams = [...(roomState.teamMode === "TEAM" ? roomState.teams : roomState.players)]
    .sort((a: any, b: any) => getDisplayEntryEffectiveScore(b) - getDisplayEntryEffectiveScore(a))
    .slice(0, 10);

  const timerAuth = timer
    ? calculateAuthoritativeTimer(timer.endsAt, timer.total, timer.remaining)
    : null;
  const timerDisplayRemaining = timerAuth ? timerAuth.remaining : (timer?.remaining ?? 0);
  const timerPercent = timerAuth ? timerAuth.percent : (timer ? (timer.remaining / timer.total) * 100 : 100);
  const timerColor = timerPercent > 50 ? "#06b6d4" : timerPercent > 25 ? "#f59e0b" : "#ef4444";

  const bloom: BloomLevel = currentQuestion
    ? (currentQuestion.bloomLevel ?? getBloomLevelFromPoints(currentQuestion.question.points))
    : "REMEMBER";
  const bloomMeta = BLOOM_METADATA[bloom];

  const isMysteryNonQuestion = Boolean(
    roomState?.mode === "MYSTERY_QUEST" &&
    roomState.mysteryQuestState &&
    roomState.mysteryQuestState.phase !== "QUESTION_ACTIVE"
  );
  const isMagicWheelMode = Boolean(roomState?.mode === "MAGIC_WHEEL");
  const showQuestion = Boolean(
    currentQuestion &&
    displayModeTab !== "BOARD" &&
    !isMysteryNonQuestion &&
    !isMagicWheelMode
  );

  const effectiveShowSidebar = showSidebar && !isMagicWheelMode;
  const layoutGridClass = effectiveShowSidebar
    ? "min-[500px]:grid min-[500px]:grid-cols-[1fr_190px] sm:grid-cols-[1fr_220px] md:grid-cols-[1fr_250px] lg:grid-cols-[1fr_280px] xl:grid-cols-[1fr_320px]"
    : "flex flex-col";

  const questionFontClass =
    fontSizeLevel === "xlarge"
      ? "text-2xl sm:text-4xl lg:text-5xl"
      : fontSizeLevel === "large"
      ? "text-xl sm:text-3xl lg:text-4xl"
      : "text-lg sm:text-2xl lg:text-3xl";

  const optionFontClass =
    fontSizeLevel === "xlarge"
      ? "text-lg sm:text-xl lg:text-2xl p-4 sm:p-5"
      : fontSizeLevel === "large"
      ? "text-base sm:text-lg lg:text-xl p-3.5 sm:p-4"
      : "text-sm sm:text-base p-2.5 sm:p-3.5";

  return (
    <div
      className={`h-screen max-h-[100dvh] overflow-hidden flex flex-col ${layoutGridClass} ${isMagicWheelMode ? "p-0 gap-0" : "gap-2 p-2"} relative animate-loaded-reveal select-none ${
        highContrast ? "contrast-125 bg-black" : ""
      }`}
      onClick={handleUnlockAudio}
    >
      {mounted && !audioUnlocked && !isSandbox && (
        <div
          onClick={handleUnlockAudio}
          className="fixed top-4 left-1/2 -translate-x-1/2 z-50 px-4 py-2 sm:px-6 sm:py-2.5 rounded-full bg-gradient-to-r from-purple-600 to-cyan-600 text-white text-xs sm:text-sm font-bold shadow-xl border border-white/30 cursor-pointer flex items-center justify-center gap-2 animate-bounce max-w-[90vw] text-center"
        >
          <span>🔊</span>
          <span>Nhấp chuột bất kỳ đâu để bật âm thanh hội trường</span>
        </div>
      )}

      {/* Elimination Notice Popup */}
      {eliminationNotice && (
        <div className="fixed top-1/3 left-1/2 -translate-x-1/2 -translate-y-1/2 z-50 glass bg-red-950/95 border-2 border-red-500 rounded-3xl p-8 max-w-xl w-[90vw] text-center shadow-2xl animate-bounce-in">
          <span className="text-6xl mb-3 block">💀</span>
          <h2 className="text-3xl font-black text-red-400">Vòng loại #{eliminationNotice.round}</h2>
          <p className="text-xl text-white mt-2">
            Đội <span className="font-black text-yellow-400">{eliminationNotice.eliminatedTeamName}</span> đã bị loại!
          </p>
          <p className="text-sm text-red-200/90 mt-2">
            {eliminationNotice.isGameOver
              ? "Chỉ còn 1 đội sống sót — Trận đấu kết thúc!"
              : `Còn lại ${eliminationNotice.survivingTeamsCount} đội tiếp tục sinh tồn.`}
          </p>
        </div>
      )}

      {/* Ghost Revival Celebration Modal */}
      {revivalNotice && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-md p-4 animate-fade-in">
          <div className="glass bg-gradient-to-br from-purple-950/95 via-indigo-950/95 to-purple-950/95 border-4 border-yellow-400 rounded-3xl p-6 sm:p-10 max-w-lg w-full text-center shadow-[0_0_60px_rgba(234,179,8,0.5)] animate-bounce-in space-y-4">
            <span className="text-7xl block animate-bounce">✨👻✨</span>
            <div className="space-y-1">
              <span className="px-4 py-1 rounded-full bg-yellow-400 text-black font-black text-xs uppercase tracking-widest">
                Đặc cách hồi sinh (Chặng #{revivalNotice.round})
              </span>
              <h2 className="text-3xl sm:text-4xl font-black text-yellow-300 pt-2">
                Hồi sinh thành công!
              </h2>
            </div>
            <p className="text-xl sm:text-2xl font-bold text-white">
              Đội <span className="text-cyan-300 font-black">{revivalNotice.revivedTeamName}</span>
              {revivalNotice.eliminatedAtStage && (!revivalNotice.revivedTeams || revivalNotice.revivedTeams.length <= 1) ? (
                <span className="text-purple-300 font-medium text-base sm:text-lg block mt-1">
                  (Kiên cường từ Chặng {revivalNotice.eliminatedAtStage} — Ưu tiên đội bị loại sớm)
                </span>
              ) : null}
            </p>
            {revivalNotice.revivedTeams && revivalNotice.revivedTeams.length > 1 && (
              <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                {revivalNotice.revivedTeams.map((team) => (
                  <span
                    key={team.id}
                    className="px-3 py-1.5 rounded-xl bg-purple-500/30 border border-purple-400/50 text-white font-bold text-sm flex items-center gap-1.5"
                  >
                    <span>✨</span>
                    <strong className="text-cyan-300">{team.name}</strong>
                    {team.eliminatedAtStage ? (
                      <span className="text-xs text-purple-200/80">(từ Chặng {team.eliminatedAtStage})</span>
                    ) : null}
                  </span>
                ))}
              </div>
            )}
            <p className="text-sm text-purple-200/90 bg-purple-500/20 p-3 rounded-xl border border-purple-400/30">
              Nhờ thành tích bóng ma xuất sắc nhất, {revivalNotice.revivedTeams && revivalNotice.revivedTeams.length > 1 ? "các đội" : "đội"} được hồi sinh với số điểm{" "}
              <strong className="text-yellow-300 font-mono text-base">{revivalNotice.revivedScore}đ</strong>!
            </p>
          </div>
        </div>
      )}

      {/* Floating Cheers Animation */}
      {floatingEmojis.map((item) => (
        <div
          key={item.id}
          style={{
            left: `${item.left}%`,
            bottom: "12%",
            animation: "floatUp 2.2s cubic-bezier(0.2, 0.8, 0.2, 1) forwards",
          }}
          className="fixed z-50 text-4xl sm:text-5xl pointer-events-none drop-shadow-2xl select-none"
        >
          {item.emoji}
        </div>
      ))}

      {/* Main content area */}
      <div className={`flex flex-col ${isMagicWheelMode ? "gap-0" : "gap-2"} min-w-0 min-h-0 flex-1 overflow-y-auto lg:overflow-hidden justify-between`}>
        {/* Powerup notification */}
        {lastPowerup && (
          <div className="glass rounded-xl p-4 flex items-center gap-3 animate-bounce-in border border-purple-500/50 shadow-xl">
            <PowerupIcon type={lastPowerup.type} className="w-12 h-12 shrink-0 drop-shadow" />
            <div>
              <div className="flex items-center gap-2">
                <p className="font-bold text-lg">{lastPowerup.usedByName} dùng thẻ!</p>
                {CARD_METADATA[lastPowerup.type]?.scope === "GLOBAL" && (
                  <span className="px-2 py-0.5 rounded text-[11px] font-bold bg-purple-500/25 text-purple-300 border border-purple-500/40">
                    🌐 Thẻ Dùng Chung
                  </span>
                )}
              </div>
              <p className="text-muted-foreground">{lastPowerup.effect}</p>
            </div>
          </div>
        )}

        {/* Bounceback Steal notifications */}
        {isStealOpen && (
          <div className="bg-gradient-to-r from-amber-500 to-yellow-500 text-black rounded-xl p-4 text-center font-black text-2xl animate-bounce shadow-xl">
            ⚡ MỞ CHUÔNG CƯỚP LƯỢT (5s) — CÁC ĐỘI HÃY BẤM CHUÔNG!
          </div>
        )}

        {stealBuzzed && (
          <div className="bg-gradient-to-r from-red-600 via-rose-600 to-blue-600 text-white border-4 border-white/80 rounded-2xl p-5 text-center font-black animate-bounce-in shadow-2xl flex items-center justify-center gap-4">
            <span className="text-4xl animate-pulse">🚨</span>
            <div>
              <div className="text-xs uppercase tracking-widest text-yellow-300 font-bold mb-1">
                {currentQuestion?.stealAnsweringActive ? "⏱️ ĐANG TRẢ LỜI CƯỚP ĐIỂM (ĐỘI BẤM CHUÔNG)" : "✨ GIÀNH QUYỀN TRẢ LỜI — ĐANG CHUẨN BỊ"}
              </div>
              <div className="text-3xl text-white font-black drop-shadow">ĐỘI {stealBuzzed.teamName.toUpperCase()}</div>
              {stealBuzzed.playerName && <div className="text-sm text-rose-100 font-medium mt-0.5">Thí sinh: {stealBuzzed.playerName}</div>}
            </div>
            <span className="text-4xl animate-pulse">⚡</span>
          </div>
        )}

        {/* Buzz notification */}
        {buzzed && (
          <div className="bg-gradient-to-r from-red-600 via-rose-600 to-blue-600 text-white border-4 border-white/80 rounded-2xl p-4 text-center font-black text-2xl animate-bounce-in shadow-2xl">
            🚨 {roomState?.teamMode === "INDIVIDUAL" ? "NGƯỜI CHƠI BẤM CHUÔNG" : "ĐỘI BẤM CHUÔNG"}: {buzzed.playerName.toUpperCase()} {currentQuestion?.buzzAnsweringActive ? "ĐANG TRẢ LỜI!" : "ĐÃ BẤM CHUÔNG (ĐANG CHUẨN BỊ)"}
            {currentQuestion?.buzzAttemptNumber ? ` (LƯỢT ${currentQuestion.buzzAttemptNumber}/${currentQuestion.buzzMaxAttempts || 3})` : ""}
          </div>
        )}

        {/* DICE_RACE: Mini-Track HUD if Question view */}
        {showQuestion && roomState.mode === "DICE_RACE" && roomState.diceRaceState && (
          <div className="w-full shrink-0 animate-slide-up">
            <DiceRaceTrack
              diceState={roomState.diceRaceState}
              isDisplay={true}
              mode="mini"
              onToggleView={() => setDisplayModeTab("BOARD")}
            />
          </div>
        )}

        {/* Question vs Board / Fallback view with seamless DualTabTransition */}
        <DualTabTransition
          tabKey={currentQuestion && showQuestion ? "QUESTION" : "BOARD"}
          className="flex-1 min-h-0 flex flex-col justify-between"
        >
          {currentQuestion && showQuestion ? (
            <div className="flex-1 min-h-0 glass rounded-2xl p-3 sm:p-4 flex flex-col justify-between overflow-y-auto lg:overflow-hidden h-full">
            {currentQuestion.bouncebackSelectPhase ? (
              <div className="py-8 sm:py-16 px-4 text-center flex flex-col items-center justify-center space-y-6 sm:space-y-8 animate-slide-up flex-1">
                <div className="inline-flex items-center gap-2 px-6 py-2.5 rounded-full bg-gradient-to-r from-blue-600/30 via-indigo-600/30 to-purple-600/30 border border-indigo-400/50 text-indigo-300 font-black text-sm sm:text-base uppercase tracking-widest shadow-xl">
                  <span>🎯</span>
                  <span>Phần thi Về đích — Chọn gói câu hỏi</span>
                </div>

                <div className="space-y-2 max-w-2xl">
                  <h2 className="text-3xl sm:text-5xl font-black bg-gradient-to-r from-blue-400 via-indigo-300 to-purple-400 bg-clip-text text-transparent">
                    LƯỢT THI CỦA ĐỘI {currentQuestion.primaryTeamName?.toUpperCase() || "THÍ SINH"}
                  </h2>
                  <p className="text-base sm:text-xl text-slate-300">
                    Đội đang lựa chọn mức điểm trên màn hình thiết bị...
                  </p>
                </div>

                {/* 3 Point Pack Cards Display */}
                <div className="grid grid-cols-3 gap-2 sm:gap-4 w-full max-w-3xl pt-1">
                  <div className="glass rounded-2xl p-3 sm:p-5 border-2 border-blue-500/40 bg-blue-950/40 flex flex-col items-center justify-center space-y-1.5 shadow-xl hover:border-blue-400 transition">
                    <span className="text-4xl sm:text-5xl font-mono font-black text-blue-400">10</span>
                    <span className="text-sm sm:text-lg font-black text-white">ĐIỂM</span>
                    <span className="text-[10px] sm:text-xs font-semibold text-blue-200/90 bg-blue-500/20 px-2.5 py-0.5 rounded-full border border-blue-400/30">
                      ⏱️ 15s
                    </span>
                    <span className="text-[10px] text-slate-400">Độ khó cơ bản</span>
                  </div>

                  <div className="glass rounded-2xl p-3 sm:p-5 border-2 border-indigo-500/50 bg-indigo-950/50 flex flex-col items-center justify-center space-y-1.5 shadow-2xl hover:border-indigo-400 transition ring-2 ring-indigo-500/30">
                    <span className="text-4xl sm:text-5xl font-mono font-black text-indigo-300">20</span>
                    <span className="text-sm sm:text-lg font-black text-white">ĐIỂM</span>
                    <span className="text-[10px] sm:text-xs font-semibold text-indigo-200/90 bg-indigo-500/20 px-2.5 py-0.5 rounded-full border border-indigo-400/30">
                      ⏱️ 20s
                    </span>
                    <span className="text-[10px] text-slate-400">Độ khó trung bình</span>
                  </div>

                  <div className="glass rounded-2xl p-3 sm:p-5 border-2 border-purple-500/50 bg-purple-950/40 flex flex-col items-center justify-center space-y-1.5 shadow-xl hover:border-purple-400 transition">
                    <span className="text-4xl sm:text-5xl font-mono font-black text-purple-400">30</span>
                    <span className="text-sm sm:text-lg font-black text-white">ĐIỂM</span>
                    <span className="text-[10px] sm:text-xs font-semibold text-purple-200/90 bg-purple-500/20 px-2.5 py-0.5 rounded-full border border-purple-400/30">
                      ⏱️ 30s
                    </span>
                    <span className="text-[10px] text-slate-400">Độ khó nâng cao</span>
                  </div>
                </div>

                <div className="flex items-center justify-center gap-2 text-xs sm:text-sm text-indigo-300/80 font-mono animate-pulse pt-2">
                  <span className="w-2.5 h-2.5 rounded-full bg-indigo-400 animate-ping inline-block" />
                  <span>Nội dung câu hỏi và đồng hồ đếm ngược sẽ kích hoạt ngay khi chốt gói điểm</span>
                </div>
              </div>
            ) : (
              <div>

              {/* ── QUESTION HEADER: 2-TIER SPACIOUS DESIGN ── */}
              <div className="mb-3 sm:mb-4 space-y-2.5">
                {/* ── TẦNG 1: ĐỒNG HỒ, SỐ CÂU & ĐỘ KHÓ BLOOM ── */}
                <div className="flex flex-wrap items-center justify-between gap-2.5 sm:gap-4">
                  {/* Cụm trái: Đồng hồ / Trạng thái chờ MC + Số câu + Độ khó */}
                  <div className="flex flex-wrap items-center gap-2.5 sm:gap-3">
                    {timer && (
                      <ContinuousTimerRing
                        endsAt={timer.endsAt || (Date.now() + timer.remaining * 1000)}
                        total={timer.total}
                        radius={20}
                        strokeWidth={4}
                        color={timerColor}
                        remainingText={timerDisplayRemaining}
                      />
                    )}
                    {currentQuestion.timerPending && !timer && !currentQuestion.bouncebackSelectPhase && (
                      <div className="px-3.5 py-1.5 rounded-xl bg-amber-500/20 border border-amber-500/40 text-amber-300 font-bold text-xs sm:text-sm flex items-center gap-2 animate-pulse shrink-0">
                        <span>⏱️</span>
                        <span>Chờ MC / Admin bấm Bắt đầu tính giờ...</span>
                      </div>
                    )}
                    {timer && timerDisplayRemaining === 0 && !revealPayload && (
                      <div className="px-3.5 py-1.5 rounded-xl bg-amber-500/20 border border-amber-500/40 text-amber-300 font-bold text-xs sm:text-sm flex items-center gap-2 animate-pulse shrink-0">
                        <span>⏱️</span>
                        <span>Hết thời gian! Chờ Quản trò công bố kết quả...</span>
                      </div>
                    )}

                    {/* Huy hiệu Câu X / Y */}
                    <div className="px-3 py-1 rounded-xl bg-white/10 border border-white/20 text-white font-black text-xs sm:text-sm flex items-center gap-1.5 shadow-sm">
                      <span>Câu {roomState.currentQuestionIndex + 1} / {roomState.totalQuestions}</span>
                      {roomState.wagerState?.totalRounds ? (
                        <span className="opacity-75 font-normal text-xs">
                          (Vòng {(roomState.wagerState.roundIndex ?? 0) + 1}/{roomState.wagerState.totalRounds})
                        </span>
                      ) : null}
                    </div>

                    {/* Huy hiệu Độ khó Bloom */}
                    <span
                      className="px-3 py-1 rounded-xl text-xs sm:text-sm font-black border flex items-center gap-1.5 shadow-sm whitespace-nowrap"
                      style={{ color: bloomMeta.color, borderColor: `${bloomMeta.color}60`, background: bloomMeta.bg }}
                    >
                      <span>{bloomMeta.emoji}</span>
                      <span>{bloomMeta.labelVi}</span>
                      <span className="opacity-80">({currentQuestion.question.points}đ)</span>
                    </span>

                    {/* Huy hiệu Streak (Khắc phục lỗi in số 0 rác) */}
                    {Boolean(currentQuestion.streakCount && currentQuestion.streakCount >= 2) && (
                      <span className="px-2.5 py-1 rounded-xl text-xs font-black bg-gradient-to-r from-amber-500/20 to-orange-500/20 border border-amber-500/50 text-amber-300 animate-pulse whitespace-nowrap">
                        🔥 Streak x{currentQuestion.streakCount} (+{currentQuestion.streakCount === 2 ? 10 : currentQuestion.streakCount === 3 ? 20 : currentQuestion.streakCount === 4 ? 30 : 50}%)
                      </span>
                    )}

                    {/* Huy hiệu Câu hỏi Điểm Vàng */}
                    {currentQuestion.isGoldQuestion && (
                      <span className="px-3 py-1 rounded-xl text-xs font-black border-2 border-yellow-400 bg-gradient-to-r from-amber-500/30 to-yellow-500/30 text-yellow-300 shadow-[0_0_15px_rgba(234,179,8,0.5)] flex items-center gap-1.5 animate-pulse whitespace-nowrap">
                        <span>⭐</span>
                        <span>Câu hỏi Điểm Vàng (x2 điểm)</span>
                      </span>
                    )}

                    {/* Trần cược Wager */}
                    {roomState.wagerState?.maxBetCap ? (
                      <span className="px-2.5 py-1 rounded-xl text-xs font-bold border border-emerald-500/40 bg-emerald-500/20 text-emerald-300 shadow-sm">
                        🛡️ Trần cược: {roomState.wagerState.maxBetCap}đ ({roomState.wagerState.wagerMultiplierCap ?? 2.5}x)
                      </span>
                    ) : null}
                  </div>

                  {/* Cụm phải: Bộ điều khiển trình chiếu & Chuyển chế độ xem */}
                  <div className="flex items-center gap-1.5 ml-auto flex-wrap shrink-0">
                    {/* Chuyển đổi cỡ chữ */}
                    <div className="flex items-center bg-black/60 p-0.5 rounded-xl border border-white/20 shadow">
                      <button
                        type="button"
                        title="Cỡ chữ tiêu chuẩn"
                        onClick={(e) => {
                          e.stopPropagation();
                          setFontSizeLevel("normal");
                        }}
                        className={`px-2 py-1 rounded-lg text-xs font-bold transition cursor-pointer ${
                          fontSizeLevel === "normal" ? "bg-purple-600 text-white shadow" : "text-slate-300 hover:text-white"
                        }`}
                      >
                        A
                      </button>
                      <button
                        type="button"
                        title="Cỡ chữ lớn (Hội trường)"
                        onClick={(e) => {
                          e.stopPropagation();
                          setFontSizeLevel("large");
                        }}
                        className={`px-2 py-1 rounded-lg text-xs font-bold transition cursor-pointer ${
                          fontSizeLevel === "large" ? "bg-purple-600 text-white shadow" : "text-slate-300 hover:text-white"
                        }`}
                      >
                        A+
                      </button>
                      <button
                        type="button"
                        title="Cỡ chữ cực lớn (Phòng rộng)"
                        onClick={(e) => {
                          e.stopPropagation();
                          setFontSizeLevel("xlarge");
                        }}
                        className={`px-2 py-1 rounded-lg text-xs font-bold transition cursor-pointer ${
                          fontSizeLevel === "xlarge" ? "bg-purple-600 text-white shadow" : "text-slate-300 hover:text-white"
                        }`}
                      >
                        A++
                      </button>
                    </div>

                    {/* Nút Tương phản cao */}
                    <button
                      type="button"
                      title={highContrast ? "Tắt tương phản cao" : "Bật tương phản cao"}
                      onClick={() => setHighContrast(!highContrast)}
                      className={`p-1.5 rounded-xl border text-xs font-bold transition cursor-pointer shadow flex items-center gap-1 ${
                        highContrast
                          ? "bg-amber-400 text-black border-amber-300"
                          : "bg-black/60 text-slate-300 border-white/20 hover:text-white hover:bg-white/10"
                      }`}
                    >
                      <span>🌓</span>
                    </button>

                    {/* Nút Toàn màn hình F11 */}
                    <button
                      type="button"
                      title={isFullscreen ? "Thoát toàn màn hình" : "Toàn màn hình máy chiếu"}
                      onClick={toggleFullscreen}
                      className="p-1.5 rounded-xl bg-black/60 border border-white/20 text-slate-300 hover:text-white hover:bg-white/10 text-xs font-bold transition cursor-pointer shadow flex items-center gap-1"
                    >
                      <span>{isFullscreen ? "🗗" : "⛶"}</span>
                    </button>

                    {/* Nút Ẩn/Hiện Bảng điểm bên phải để nới rộng màn hình */}
                    <button
                      type="button"
                      title={showSidebar ? "Thu gọn bảng điểm để rộng màn chiếu" : "Mở lại bảng điểm"}
                      onClick={() => setShowSidebar(!showSidebar)}
                      className={`px-2.5 py-1 rounded-xl border text-xs font-bold transition cursor-pointer shadow flex items-center gap-1 ${
                        !showSidebar
                          ? "bg-purple-600 text-white border-purple-400 shadow-lg animate-pulse"
                          : "bg-black/60 text-slate-300 border-white/20 hover:text-white hover:bg-white/10"
                      }`}
                    >
                      <span>📊</span>
                      <span>{showSidebar ? "Thu gọn" : "Hiện BXH"}</span>
                    </button>

                    {/* Nút chuyển chế độ xem bảng đấu / bàn cờ */}
                    {(roomState.mode === "DICE_RACE" || roomState.mode === "GRID_CARO" || roomState.mode === "TOURNAMENT") && (
                      <div className="flex items-center gap-1 bg-black/60 p-0.5 rounded-xl border border-white/20 shadow">
                        <button
                          type="button"
                          onClick={() => setDisplayModeTab("QUESTION")}
                          className={`px-2.5 py-1 rounded-lg text-xs font-black transition flex items-center gap-1 cursor-pointer ${
                            displayModeTab === "QUESTION" ? "bg-purple-600 text-white shadow" : "text-slate-300 hover:text-white"
                          }`}
                        >
                          <span>📖</span>
                          <span>{revealPayload ? "Đáp án" : "Câu hỏi"}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setDisplayModeTab("BOARD")}
                          className={`px-2.5 py-1 rounded-lg text-xs font-black transition flex items-center gap-1 cursor-pointer ${
                            displayModeTab === "BOARD" ? "bg-purple-600 text-white shadow" : "text-slate-300 hover:text-white hover:bg-white/10"
                          }`}
                        >
                          <span>🗺️</span>
                          <span>{roomState.mode === "TOURNAMENT" ? "Nhánh đấu" : roomState.mode === "GRID_CARO" ? "Bảng Caro" : "Bàn cờ"}</span>
                        </button>
                      </div>
                    )}
                  </div>
                </div>

                {/* ── TẦNG 2: BANNER THÔNG TIN CHẾ ĐỘ RỘNG RÃI TOÀN MÀN HÌNH ── */}
                {roomState.mode === "MYSTERY_QUEST" && (
                  <div className="w-full p-2.5 sm:p-3 rounded-2xl bg-gradient-to-r from-purple-950/90 via-slate-900/90 to-purple-950/90 border-2 border-purple-500/40 shadow-xl flex flex-wrap items-center justify-between gap-2.5 animate-slide-up">
                    <div className="flex items-center gap-2.5 text-sm sm:text-base font-bold text-white flex-wrap">
                      <GameModeIcon mode="MYSTERY_QUEST" className="w-5 h-5 shrink-0 text-purple-400" />
                      <span className="uppercase text-xs tracking-wider text-purple-300 font-extrabold">Lượt thi đấu:</span>
                      <span
                        className="font-black px-3 py-1 rounded-xl text-white shadow-md text-sm sm:text-base"
                        style={{ background: roomState.mysteryQuestState?.currentTurnTeamColor || "#a855f7" }}
                      >
                        {roomState.mysteryQuestState?.currentTurnTeamName || currentQuestion.primaryTeamName || "..."}
                      </span>
                      <span className="text-amber-300 font-mono font-black bg-amber-500/20 px-2.5 py-1 rounded-xl border border-amber-500/40 text-xs sm:text-sm">
                        💰 Hũ tích lũy: {(roomState.mysteryQuestState?.potPoints || 0)}đ
                      </span>
                    </div>
                    <div className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-amber-500/20 text-amber-300 font-bold border border-amber-500/40 text-xs sm:text-sm shadow-sm">
                      <span>🗝️</span>
                      <span>Trả lời đúng để mở khóa bản đồ lật thẻ may mắn!</span>
                    </div>
                  </div>
                )}

                {roomState.mode === "BOUNCEBACK" && (
                  <div className="w-full p-2.5 sm:p-3 rounded-2xl bg-gradient-to-r from-blue-950/90 via-slate-900/90 to-blue-950/90 border-2 border-blue-500/40 shadow-xl flex flex-wrap items-center justify-between gap-2.5 animate-slide-up">
                    <div className="flex items-center gap-2 text-sm sm:text-base font-bold text-white">
                      <span className="text-blue-400 text-lg">🎯</span>
                      <span className="uppercase text-xs tracking-wider text-blue-300 font-extrabold">Đội trả lời chính:</span>
                      <span className="font-black px-3 py-1 rounded-xl bg-blue-600 text-white shadow-md">
                        {currentQuestion.primaryTeamName ?? "..."}
                      </span>
                    </div>
                    {(stealBuzzed || currentQuestion.stealBuzzedTeamName) && (
                      <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-gradient-to-r from-red-600 via-rose-600 to-blue-600 text-white font-black shadow-lg border-2 border-white/60 animate-pulse text-xs sm:text-sm">
                        <span>🚨</span>
                        <span className="uppercase text-xs tracking-wider text-red-100 font-bold">Đội cướp chuông:</span>
                        <span>{currentQuestion.stealBuzzedTeamName || stealBuzzed?.teamName}</span>
                      </div>
                    )}
                  </div>
                )}

                {roomState.mode === "BUZZ" && (buzzed || currentQuestion.buzzedTeamName) && (
                  <div className="w-full p-2.5 sm:p-3 rounded-2xl bg-gradient-to-r from-red-950/90 via-slate-900/90 to-red-950/90 border-2 border-red-500/40 shadow-xl flex flex-wrap items-center justify-between gap-2.5 animate-slide-up">
                    <div className="inline-flex items-center gap-2 text-sm sm:text-base font-bold text-white flex-wrap">
                      <span className="text-red-400 text-lg">🚨</span>
                      <span className="uppercase text-xs tracking-wider text-red-300 font-extrabold">
                        {roomState.teamMode === "INDIVIDUAL" ? "Người chơi bấm chuông:" : "Đội bấm chuông:"}
                      </span>
                      <span className="font-black px-3 py-1 rounded-xl bg-gradient-to-r from-red-600 via-rose-600 to-blue-600 text-white shadow-md">
                        {currentQuestion.buzzedTeamName || buzzed?.playerName}
                      </span>
                    </div>
                  </div>
                )}

                {roomState.mode === "TOURNAMENT" && (
                  <div className="w-full p-2.5 sm:p-3 rounded-2xl bg-gradient-to-r from-yellow-950/90 via-slate-900/90 to-yellow-950/90 border-2 border-yellow-500/40 shadow-xl space-y-2 animate-slide-up">
                    <div className="flex items-center gap-2 text-sm sm:text-base font-bold text-white">
                      <span className="text-yellow-400 text-lg">🏆</span>
                      <span className="uppercase text-xs tracking-wider text-yellow-300 font-extrabold">Đối đầu 1v1:</span>
                      <span className="font-black px-3 py-1 rounded-xl bg-yellow-600 text-white shadow-md">
                        {currentQuestion.primaryTeamName ?? "..."}
                      </span>
                    </div>

                    {/* Live Fan Support Meter */}
                    {(() => {
                      const match = roomState.tournamentState?.matches.find(
                        (m) => m.id === (currentQuestion.tournamentMatchId || roomState.tournamentState?.currentMatchId)
                      );
                      const countA = (liveCheer && match && liveCheer.matchId === match.id) ? liveCheer.countA : (match?.cheers?.countA || 0);
                      const countB = (liveCheer && match && liveCheer.matchId === match.id) ? liveCheer.countB : (match?.cheers?.countB || 0);
                      const total = countA + countB;
                      const pctA = total > 0 ? Math.round((countA / total) * 100) : 50;
                      const pctB = 100 - pctA;

                      return (
                        <div className="p-2.5 rounded-xl bg-black/50 border border-white/10 shadow-lg space-y-1.5 w-full">
                          <div className="flex items-center justify-between text-xs font-bold px-1">
                            <span className="text-cyan-300 flex items-center gap-1.5 truncate max-w-[40%]">
                              <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ background: match?.team1Color || "#06b6d4" }} />
                              <span className="truncate">{match?.team1Name || "Đội 1"}: <strong>{pctA}%</strong> ({countA})</span>
                            </span>
                            <span className="text-muted-foreground uppercase tracking-widest text-[10px] font-black flex items-center gap-1 shrink-0">
                              <span>🔥</span> FAN SUPPORT METER <span>🔥</span>
                            </span>
                            <span className="text-pink-300 flex items-center gap-1.5 truncate max-w-[40%] justify-end">
                              <span className="truncate">{match?.team2Name || "Đội 2"}: <strong>{pctB}%</strong> ({countB})</span>
                              <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ background: match?.team2Color || "#ec4899" }} />
                            </span>
                          </div>
                          <div className="h-3 w-full bg-slate-800 rounded-full overflow-hidden flex border border-white/20">
                            <div
                              className="h-full bg-gradient-to-r from-cyan-500 to-blue-600 transition-all duration-500"
                              style={{ width: `${pctA}%` }}
                            />
                            <div
                              className="h-full bg-gradient-to-r from-rose-500 to-pink-500 transition-all duration-500"
                              style={{ width: `${pctB}%` }}
                            />
                          </div>
                        </div>
                      );
                    })()}
                  </div>
                )}

                {roomState.mode === "GRID_CARO" && (
                  <div className="w-full p-2.5 sm:p-3 rounded-2xl bg-gradient-to-r from-purple-950/90 via-slate-900/90 to-purple-950/90 border-2 border-purple-500/40 shadow-xl flex items-center gap-2 animate-slide-up text-white font-bold text-sm sm:text-base">
                    <GameModeIcon mode="GRID_CARO" className="w-5 h-5 shrink-0 text-purple-400" />
                    <span className="uppercase text-xs tracking-wider text-purple-300 font-extrabold">Bàn cờ Caro:</span>
                    <span>Ô số #{currentQuestion.gridCellId ?? "?"} — Lượt của <strong className="text-purple-300">{currentQuestion.primaryTeamName ?? "..."}</strong></span>
                  </div>
                )}

                {roomState.mode === "DICE_RACE" && (
                  <div className="w-full p-2.5 sm:p-3 rounded-2xl bg-gradient-to-r from-indigo-950/90 via-slate-900/90 to-indigo-950/90 border-2 border-indigo-500/40 shadow-xl flex items-center gap-2 animate-slide-up text-white font-bold text-sm sm:text-base">
                    <GameModeIcon mode="DICE_RACE" className="w-5 h-5 shrink-0 text-indigo-400" />
                    <span className="uppercase text-xs tracking-wider text-indigo-300 font-extrabold">Đường đua Xúc Xắc:</span>
                    <span>{currentQuestion.diceRollValue ?? "?"} nút — Lượt của <strong className="text-indigo-300">{currentQuestion.primaryTeamName ?? "..."}</strong></span>
                  </div>
                )}

                {roomState.mode === "WAGER" && (
                  <div className="w-full p-2.5 sm:p-3 rounded-2xl bg-gradient-to-r from-amber-950/90 via-slate-900/90 to-amber-950/90 border-2 border-amber-500/40 shadow-xl flex flex-wrap items-center justify-between gap-2.5 animate-slide-up">
                    <div className="flex items-center gap-2 text-sm sm:text-base font-bold text-white">
                      <span>👑</span>
                      <span className="uppercase text-xs tracking-wider text-amber-300 font-extrabold">Đội cược điểm:</span>
                      <span className="font-black px-3 py-1 rounded-xl bg-amber-600 text-white shadow-md">
                        {currentQuestion.primaryTeamName || "Đang xác định"}
                      </span>
                      <span className="text-amber-300 font-mono font-black ml-1 bg-amber-500/20 px-2 py-0.5 rounded-lg border border-amber-500/40">
                        {roomState.wagerState?.currentHighestWager || 10}đ cược
                      </span>
                    </div>
                    <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl bg-emerald-500/20 text-emerald-300 font-bold border border-emerald-500/40 text-xs">
                      <span>🎯</span>
                      <span>Đội khác đúng nhận +{Math.max(5, Math.floor((currentQuestion.question?.points || 10) / 2))}đ</span>
                    </div>
                  </div>
                )}

                {roomState.config.answerMethod === "MC" && (
                  <div className="w-full p-2 rounded-xl bg-yellow-500/10 border border-yellow-500/30 text-yellow-300 text-xs sm:text-sm font-semibold flex items-center gap-2">
                    <SystemIcon name="mc" className="w-4 h-4 shrink-0 text-yellow-300" />
                    <span>Chế độ trả lời miệng qua MC / Ban giám khảo chấm điểm</span>
                  </div>
                )}
              </div>

              {/* Question content */}
              <h2 className={`font-black mb-3 sm:mb-5 leading-snug drop-shadow-md ${questionFontClass}`}>
                {currentQuestion.question.content}
              </h2>

              {currentQuestion.question.mediaUrl && (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={currentQuestion.question.mediaUrl} alt="Question media" className="max-h-52 sm:max-h-72 rounded-2xl mb-4 sm:mb-5 mx-auto border-2 border-white/20 shadow-2xl" />
              )}

              {/* DẠNG 1: GHÉP NỐI (MATCHING) - Hiển thị 2 Cột Trực Quan A & B */}
              {currentQuestion.question.type === "MATCHING" ? (
                <div className="space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-4">
                    {/* Cột A */}
                    <div className="flex flex-col gap-2">
                      <span className="text-xs sm:text-sm font-black text-amber-300 uppercase tracking-wider px-1">
                        Cột A: Mục câu hỏi
                      </span>
                      {(((currentQuestion.question as any).pairs && (currentQuestion.question as any).pairs.length > 0)
                        ? (currentQuestion.question as any).pairs.map((p: any, idx: number) => ({ id: p.id || `L_${idx}`, text: p.left }))
                        : (currentQuestion.question.options || []).map((o, idx) => ({ id: `L_${idx}`, text: o.text.split(" - ")[0] || o.text }))
                      ).map((item: { id: string; text: string }, idx: number) => (
                        <div
                          key={item.id}
                          className={`rounded-2xl border-2 font-semibold flex items-center gap-3 shadow-lg ${optionFontClass} ${
                            revealPayload ? "border-amber-400/80 bg-amber-500/15 text-amber-100" : "border-amber-500/40 bg-amber-950/30 text-white"
                          }`}
                        >
                          <span className="w-8 h-8 rounded-full bg-amber-500/30 text-amber-300 font-black flex items-center justify-center shrink-0 text-sm sm:text-base border border-amber-400/40">
                            {idx + 1}
                          </span>
                          <span className="leading-snug">{item.text}</span>
                        </div>
                      ))}
                    </div>

                    {/* Cột B */}
                    <div className="flex flex-col gap-2">
                      <span className="text-xs sm:text-sm font-black text-cyan-300 uppercase tracking-wider px-1">
                        Cột B: Đáp án tương ứng
                      </span>
                      {(((currentQuestion.question as any).pairs && (currentQuestion.question as any).pairs.length > 0)
                        ? (currentQuestion.question as any).pairs.map((p: any, idx: number) => ({
                            id: p.id || `R_${idx}`,
                            text: p.right,
                            label: String.fromCharCode(65 + idx),
                          }))
                        : (currentQuestion.question.options || []).map((o, idx) => ({
                            id: o.id,
                            label: String.fromCharCode(65 + idx),
                            text: o.text.split(" - ")[1] || o.text,
                          }))
                      ).map((opt: { id: string; label: string; text: string }) => (
                        <div
                          key={opt.id}
                          className={`rounded-2xl border-2 font-semibold flex items-center gap-3 shadow-lg ${optionFontClass} ${
                            revealPayload ? "border-cyan-400/80 bg-cyan-500/15 text-cyan-100" : "border-cyan-500/40 bg-cyan-950/30 text-white"
                          }`}
                        >
                          <span className="w-8 h-8 rounded-full bg-cyan-500/30 text-cyan-300 font-black flex items-center justify-center shrink-0 text-sm sm:text-base border border-cyan-400/40">
                            {opt.label}
                          </span>
                          <span className="leading-snug">{opt.text}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              ) : currentQuestion.question.type === "DRAG_DROP" ? (
                /* DẠNG 2: SẮP XẾP QUY TRÌNH / THỨ TỰ (DRAG_DROP) */
                <div className="space-y-2.5">
                  <span className="text-xs sm:text-sm font-black text-purple-300 uppercase tracking-wider px-1">
                    Các bước quy trình cần sắp xếp:
                  </span>
                  <div className="grid grid-cols-1 gap-2.5 sm:gap-3">
                    {(currentQuestion.question.options || []).map((opt, i) => (
                      <div
                        key={opt.id}
                        className={`rounded-2xl border-2 font-semibold flex items-center gap-3 shadow-lg ${optionFontClass} ${
                          revealPayload ? "border-purple-400/60 bg-purple-950/40" : "border-purple-500/30 bg-purple-950/25 text-white"
                        }`}
                      >
                        <span className="w-8 h-8 rounded-full bg-purple-600/40 text-purple-200 font-black flex items-center justify-center shrink-0 text-sm sm:text-base border border-purple-400/50">
                          {i + 1}
                        </span>
                        <span className="leading-snug">{opt.text}</span>
                      </div>
                    ))}
                  </div>
                </div>
              ) : currentQuestion.question.type === "FILL_BLANK" || currentQuestion.question.type === "ESSAY" ? (
                /* DẠNG 3: ĐIỀN KHUYẾT / TỰ LUẬN */
                <div className="p-4 sm:p-6 rounded-2xl border-2 border-indigo-500/40 bg-indigo-950/20 text-center space-y-2">
                  <span className="text-2xl sm:text-3xl">✍️</span>
                  <p className="text-base sm:text-xl font-bold text-indigo-200">
                    {currentQuestion.question.type === "FILL_BLANK" ? "Câu hỏi Điền từ vào chỗ trống" : "Câu hỏi Tự luận"}
                  </p>
                  <p className="text-xs sm:text-sm text-muted-foreground">
                    Thí sinh / các đội nhập trực tiếp đáp án trên thiết bị. Đáp án chuẩn sẽ hiển thị ngay khi quản trò công bố.
                  </p>
                </div>
              ) : currentQuestion.question.options ? (
                /* DẠNG 4: TRẮC NGHIỆM ĐƠN / NHIỀU PHƯƠNG ÁN (MC, MC_MULTI) */
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 sm:gap-4">
                  {currentQuestion.question.options.map((opt, i) => {
                    const labels = ["A", "B", "C", "D", "E", "F"];
                    const isRevealed = revealPayload?.correctAnswer.includes(opt.id);
                    return (
                      <div
                        key={opt.id}
                        className={`rounded-2xl border-2 transition-all font-semibold shadow-lg flex items-center ${optionFontClass} ${
                          revealPayload
                            ? isRevealed
                              ? "border-green-400 bg-green-500/25 text-green-200 ring-4 ring-green-500/50 animate-glow-celebrate scale-[1.02]"
                              : "border-border opacity-35"
                            : "border-white/15 glass hover:border-white/30 text-white"
                        }`}
                      >
                        <span className="w-8 h-8 rounded-full bg-purple-600/40 text-purple-200 font-black mr-3 flex items-center justify-center shrink-0 text-sm sm:text-base border border-purple-400/40">
                          {labels[i]}
                        </span>
                        <span className="leading-snug">{opt.text}</span>
                      </div>
                    );
                  })}
                </div>
              ) : null}

              {/* Prominent Correct Answer Banner on Reveal */}
              {revealPayload && (
                <div className="mt-3 p-3 sm:p-4 rounded-xl bg-gradient-to-r from-emerald-500/20 via-green-500/20 to-teal-500/20 border-2 border-emerald-500 shadow-xl animate-slide-up space-y-1.5">
                  <div className="flex items-center gap-2">
                    <span className="text-xl sm:text-2xl">✅</span>
                    <span className="text-xs sm:text-sm font-black uppercase tracking-wider text-emerald-300">
                      Đáp án chính xác
                    </span>
                  </div>
                  <p className="text-lg sm:text-2xl font-black text-white leading-relaxed">
                    {revealPayload.correctAnswerText ||
                      (Array.isArray(revealPayload.correctAnswer)
                        ? revealPayload.correctAnswer.join(", ")
                        : revealPayload.correctAnswer)}
                  </p>
                  {(revealPayload.explanation || currentQuestion.question.hint) && (
                    <div className="pt-2 border-t border-emerald-500/30 text-xs sm:text-sm text-emerald-200/90 flex items-start gap-1.5">
                      <span className="font-bold shrink-0">💡 Giải thích:</span>
                      <span className="leading-relaxed">
                        {revealPayload.explanation || currentQuestion.question.hint}
                      </span>
                    </div>
                  )}
                </div>
              )}
            </div>
            )}

            {/* Rarity & Team Results on Reveal */}
            {revealPayload && (
              <div className="mt-6 space-y-3 animate-slide-up">
                {revealPayload.rarityBonusPercent !== undefined && revealPayload.rarityBonusPercent > 0 && (
                  <div className="p-4 rounded-xl bg-gradient-to-r from-purple-500/20 via-pink-500/20 to-amber-500/20 border border-purple-500/40 text-center animate-bounce-in">
                    <p className="font-black text-amber-300 text-lg">
                      🌟 CÂU HỎI PHÂN HÓA CAO (Tỷ lệ đúng toàn phòng: {Math.round((revealPayload.roomAccuracy ?? 0) * 100)}%)
                    </p>
                    <p className="text-sm text-purple-200/90 mt-1">
                      Các đội đúng được cộng thưởng thêm <strong>+{revealPayload.rarityBonusPercent}%</strong> điểm theo độ khó thực nghiệm &amp; độ phân loại!
                    </p>
                  </div>
                )}

                {revealPayload.teamSummaries && revealPayload.teamSummaries.length > 0 && (
                  <div className="p-4 rounded-2xl glass border border-purple-500/40">
                    <h3 className="font-bold text-base mb-3 text-cyan-400 flex items-center gap-2">
                      <span>📊</span> Điểm đồng đội câu này:
                    </h3>
                    <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
                      {revealPayload.teamSummaries.map((ts) => {
                        const isGhostTeam = roomState.mode === "ELIMINATION" && (ts.isEliminated || (ts.pointsAwarded === 0 && ts.correctMembers > 0));
                        return (
                          <div key={ts.teamId} className="p-3 rounded-xl bg-card border border-border flex flex-col justify-between gap-1.5">
                            <div className="flex items-center justify-between">
                              <div className="flex items-center gap-2 min-w-0">
                                <div className="w-4 h-4 rounded-full shrink-0" style={{ background: ts.teamColor }} />
                                <span className="font-bold truncate text-base">{ts.teamName}</span>
                                {isGhostTeam && (
                                  <span className="text-[10px] px-1.5 py-0.5 rounded bg-zinc-800 text-zinc-400 border border-zinc-700 font-sans">
                                    Bóng ma
                                  </span>
                                )}
                              </div>
                              <div className="text-right shrink-0">
                                <p className="text-xs text-muted-foreground">{ts.correctMembers}/{ts.totalOnlineMembers} đúng</p>
                                <p className={`font-mono font-bold text-lg ${ts.pointsAwarded >= 0 ? "text-green-400" : "text-red-400"}`}>
                                  {roomState.mode === "DICE_RACE"
                                    ? (ts.correctMembers > 0 ? "✓ Đúng" : "✗ Sai")
                                    : isGhostTeam
                                    ? (ts.correctMembers > 0 ? "✓ Hồi sinh +1" : "✗ 0đ")
                                    : `${ts.pointsAwarded >= 0 ? `+${ts.pointsAwarded.toLocaleString()}` : ts.pointsAwarded.toLocaleString()} pts`}
                                </p>
                              </div>
                            </div>
                            {(roomState.mode === "CLASSIC" || roomState.mode === "ELIMINATION") && !isGhostTeam && ts.pointsAwarded > 0 && (
                              <div className="flex items-center gap-2 text-xs text-muted-foreground pt-1 border-t border-border/50 flex-wrap">
                                <span className="text-zinc-400">Sàn: {(ts.basePoints ?? 500).toLocaleString()}</span>
                                {(ts.speedPoints ?? 0) > 0 && (
                                  <span className="text-blue-400 font-semibold">⚡+{(ts.speedPoints ?? 0).toLocaleString()}</span>
                                )}
                                {(ts.streakPoints ?? 0) > 0 && (
                                  <span className="text-amber-400 font-semibold">🔥+{(ts.streakPoints ?? 0).toLocaleString()}</span>
                                )}
                                {(ts.rarityPoints ?? 0) > 0 && (
                                  <span className="text-purple-400 font-semibold">🌟+{(ts.rarityPoints ?? 0).toLocaleString()}</span>
                                )}
                                {ts.avgTimeSpent !== undefined && ts.avgTimeSpent > 0 && (
                                  <span className="text-zinc-500 font-mono">({(ts.avgTimeSpent / 1000).toFixed(2)}s)</span>
                                )}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* DICE_RACE Advance to board banner & action */}
                {roomState.mode === "DICE_RACE" && (
                  <div className="p-4 rounded-2xl bg-gradient-to-r from-amber-500/25 via-yellow-500/20 to-orange-500/25 border-2 border-amber-500/60 flex flex-wrap items-center justify-between gap-3 shadow-xl animate-bounce-in">
                    <div className="flex items-center gap-3">
                      <span className="text-3xl">🎲</span>
                      <div>
                        <p className="font-black text-base sm:text-lg text-amber-200">
                          Đã công bố đáp án! Lượt gieo xúc xắc tiếp theo: <strong className="text-yellow-300 underline">{roomState.diceRaceState?.currentTurnTeamName || "Thí sinh"}</strong>
                        </p>
                        <p className="text-xs text-amber-300/80 mt-0.5">
                          MC / Admin bấm &quot;Về bàn cờ&quot; trên điều khiển hoặc bấm nút bên phải để chuyển màn chiếu sang Bàn Cờ Đường Đua.
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setDisplayModeTab("BOARD");
                        socketRef.current?.emit("admin:dice:advance_to_board");
                      }}
                      className="px-4 py-2.5 rounded-xl bg-gradient-to-r from-amber-400 via-orange-400 to-yellow-400 hover:from-amber-300 hover:to-yellow-300 text-black font-black text-sm shadow-xl transition active:scale-95 flex items-center gap-2 whitespace-nowrap cursor-pointer animate-pulse"
                    >
                      <span>🗺️</span>
                      <span>Chuyển qua bàn cờ ngay</span>
                    </button>
                  </div>
                )}
              </div>
            )}
            {revealPayload && roomState.mode === "WAGER" && roomState.wagerState && (
              <div className="mt-4">
                <WagerPanel
                  wagerState={roomState.wagerState}
                  isDisplay={true}
                  teams={roomState.teams}
                  positiveTeamsCount={roomState.teams.filter((t) => t.score > 0).length}
                  onGrantBailout={(teamId) => {
                    if (typeof window !== "undefined" && window.self !== window.top) {
                      window.parent.postMessage({ type: "WAGER_GRANT_BAILOUT", teamId }, "*");
                    }
                    socketRef.current?.emit("admin:wager:grant_bailout" as any, { teamId });
                  }}
                  onSetBailoutLimit={(limit) => {
                    if (typeof window !== "undefined" && window.self !== window.top) {
                      window.parent.postMessage({ type: "WAGER_SET_BAILOUT_LIMIT", limit }, "*");
                    }
                    socketRef.current?.emit("admin:wager:set_bailout_limit" as any, { limit });
                  }}
                />
              </div>
            )}
          </div>
        ) : (
          <div className="flex-1 min-h-0 flex flex-col items-stretch justify-start p-2 overflow-y-auto w-full tab-content-enter">
            {/* If user switched to Board view while question is active, show Return button */}
            {currentQuestion && displayModeTab === "BOARD" && (
              <div className="w-full flex justify-end pb-1 shrink-0">
                <button
                  type="button"
                  onClick={() => setDisplayModeTab("QUESTION")}
                  className="px-3.5 py-1.5 rounded-xl bg-gradient-to-r from-purple-600 to-indigo-600 hover:from-purple-500 hover:to-indigo-500 text-white font-black text-xs shadow-lg border border-white/20 hover:scale-105 active:scale-95 transition flex items-center gap-1.5 cursor-pointer"
                >
                  <span>📖</span>
                  <span>Quay lại xem Câu hỏi</span>
                </button>
              </div>
            )}

            {roomState.mode === "TOURNAMENT" && roomState.tournamentState ? (
              <div className="w-full">
                <TournamentBracket tournamentState={roomState.tournamentState} isDisplay={true} />
              </div>
            ) : roomState.mode === "GRID_CARO" && roomState.gridCaroState ? (
              <div className="w-full flex-1 min-h-0 flex flex-col">
                <GridCaroBoard gridState={roomState.gridCaroState} isDisplay={true} />
              </div>
            ) : roomState.mode === "DICE_RACE" && roomState.diceRaceState ? (
              <div className="w-full">
                <DiceRaceTrack diceState={roomState.diceRaceState} isDisplay={true} />
              </div>
            ) : roomState.mode === "WAGER" && roomState.wagerState ? (
              <div className="w-full">
                <WagerPanel
                  wagerState={roomState.wagerState}
                  isDisplay={true}
                  teams={roomState.teams}
                  positiveTeamsCount={roomState.teams.filter((t) => t.score > 0).length}
                  onGrantBailout={(teamId) => {
                    if (typeof window !== "undefined" && window.self !== window.top) {
                      window.parent.postMessage({ type: "WAGER_GRANT_BAILOUT", teamId }, "*");
                    }
                    socketRef.current?.emit("admin:wager:grant_bailout" as any, { teamId });
                  }}
                  onSetBailoutLimit={(limit) => {
                    if (typeof window !== "undefined" && window.self !== window.top) {
                      window.parent.postMessage({ type: "WAGER_SET_BAILOUT_LIMIT", limit }, "*");
                    }
                    socketRef.current?.emit("admin:wager:set_bailout_limit" as any, { limit });
                  }}
                />
              </div>
            ) : roomState.mode === "MYSTERY_QUEST" && roomState.mysteryQuestState && roomState.mysteryQuestState.phase !== "QUESTION_ACTIVE" ? (
              <div className="w-full max-w-6xl my-auto">
                <MysteryQuestBoard
                  mysteryState={roomState.mysteryQuestState}
                  isDisplay={true}
                  teams={roomState.teams}
                />
              </div>
            ) : roomState.mode === "MAGIC_WHEEL" && roomState.magicWheelState ? (
              <div className="w-full h-full flex flex-col justify-center overflow-hidden my-auto">
                <MagicWheelBoard
                  wheelState={roomState.magicWheelState}
                  isDisplay={true}
                  teams={roomState.teams}
                  onLuckyPick={(index) => {
                    if (isSandbox) {
                      window.parent.postMessage({ type: "MAGIC_WHEEL_LUCKY_PICK", index }, "*");
                    } else {
                      socketRef.current?.emit("magic_wheel:lucky_pick", { index });
                    }
                  }}
                />
              </div>
            ) : (
              <div className="flex flex-col items-center justify-center p-6 space-y-4 text-center">
                <div className="w-16 h-16 rounded-full bg-purple-500/20 flex items-center justify-center text-3xl animate-pulse">
                  📊
                </div>
                <div>
                  <h3 className="text-2xl font-black text-white">Bảng xếp hạng thời gian thực</h3>
                  <p className="text-sm text-cyan-300 mt-1">Đang chờ câu hỏi tiếp theo từ Quản trò...</p>
                </div>
              </div>
            )}
          </div>
        )}
        </DualTabTransition>
      </div>

      {/* Leaderboard sidebar (Hidden in Magic Wheel mode to eliminate duplicate scoreboard) */}
      {effectiveShowSidebar && (
        <div className="glass rounded-2xl p-2 sm:p-2.5 flex flex-col gap-1.5 min-h-0 overflow-hidden h-full max-h-full shrink-0 max-[499px]:h-auto max-[499px]:max-h-36 tab-content-enter">
        <div className="flex items-center justify-between pb-1 border-b border-white/10 shrink-0">
          <h3 className="text-sm font-bold inline-flex items-center gap-1.5 text-white">
            <SystemIcon name="trophy" className="w-4 h-4 text-amber-400 shrink-0" />
            <span>Bảng điểm</span>
          </h3>
          <div className="flex items-center gap-1">
            <button
              onClick={(e) => { e.stopPropagation(); setShowRulesModal(true); }}
              className="px-2 py-0.5 rounded-lg text-[11px] font-bold glass border border-white/20 text-cyan-300 hover:text-white hover:bg-white/10 transition flex items-center gap-1"
            >
              <span>📖</span>
              <span>Luật</span>
            </button>
            <button
              onClick={(e) => { e.stopPropagation(); toggleSound(); }}
              className="px-2 py-0.5 rounded-lg text-[11px] font-bold glass border border-white/20 hover:bg-white/10 transition"
            >
              {soundMuted ? "🔇 Tắt" : "🔊 Bật"}
            </button>
          </div>
        </div>
        <div className="flex-1 overflow-y-auto space-y-1 pr-0.5 min-h-0">
          {sortedTeams.map((entry: any, i) => {
            const mwRoundScore =
              roomState.mode === "MAGIC_WHEEL" &&
              roomState.teamMode === "TEAM" &&
              roomState.magicWheelState?.phase !== "ROUND_RECAP"
                ? roomState.magicWheelState?.roundScores?.[entry.id] || 0
                : 0;
            return (
              <div key={entry.id} className="flex items-center gap-2 p-2 rounded-lg text-xs" style={{ background: `${entry.color ?? "#6366f1"}20` }}>
                <span className="text-sm font-black w-6 text-center shrink-0">{i === 0 ? "🥇" : i === 1 ? "🥈" : i === 2 ? "🥉" : `${i + 1}`}</span>
                <div className="flex-1 min-w-0">
                  <p className="font-semibold truncate">{entry.name}</p>
                </div>
                <span className="font-bold font-mono text-cyan-400 shrink-0">
                  {((entry.score || 0) + (mwRoundScore || 0)).toLocaleString()}đ
                </span>
              </div>
            );
          })}
        </div>
      </div>
      )}

      {/* Rules Modal */}
      <GameModeRulesModal
        mode={roomState?.mode}
        isOpen={showRulesModal}
        onClose={() => setShowRulesModal(false)}
      />

      <GlobalSettingsModal
        isOpen={showGlobalSettingsModal}
        onClose={() => setShowGlobalSettingsModal(false)}
      />

      {/* Steal Prep Countdown overlay */}
      {stealPrepCountdown && (
        <StealPrepCountdown
          teamName={stealPrepCountdown.teamName}
          initialSeconds={stealPrepCountdown.seconds}
          onComplete={() => setStealPrepCountdown(null)}
        />
      )}

      <style jsx global>{`
        @keyframes floatUp {
          0% {
            transform: translateY(0) scale(0.8) rotate(0deg);
            opacity: 1;
          }
          50% {
            transform: translateY(-160px) scale(1.3) rotate(-8deg);
            opacity: 0.95;
          }
          100% {
            transform: translateY(-340px) scale(1.6) rotate(8deg);
            opacity: 0;
          }
        }
      `}</style>
    </div>
  );
}
