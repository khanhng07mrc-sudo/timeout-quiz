"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Socket } from "socket.io-client";
import type { OlympiaState, O22Quarter } from "@/lib/olympia/types";
import {
  buildSeatIntelCacheKey,
  fetchBotIntelBatchForSeats,
  fetchBotIntelForSeat,
  getCachedBotIntel,
  isBotLlmUnavailable,
  prefetchBotIntel,
  type BlindBotIntelRequest,
  type BlindBotIntelResult,
  type CachedBotIntel,
} from "@/lib/olympia/bot-intel-client";
import {
  buildOccludedVcnvImageDataUrl,
  extractProgressiveMediaContext,
  inferMediaKindFromUrl,
} from "@/lib/olympia/media-perception";
import {
  computeBotReadingDelayMs,
  getSeatAcademicProfile,
  mapDomainToMacro,
} from "@/lib/olympia/bot-cognitive-tiering";
import { inferMatchTierFromBotTiers, judgeContestantAnswer } from "@/lib/olympia/judge-client";
import {
  BOT_MOOD_META,
  BOT_PLAYSTYLE_LIST,
  BOT_PLAYSTYLE_META,
  BOT_TIER_ORDER,
  allocateAntiClusterTypedTime,
  applyTierToProfile,
  buildContestantMcFollowUpReply,
  buildDynamicCnvMcFollowUp,
  buildRealisticCnvReasoning,
  buildVeDichPackageSpeech,
  chooseBotVeDichPackage,
  classifyQuestionDomain,
  collectAnswerPool,
  computeCorrectProbability,
  createBotProfile,
  createInitialMentalState,
  estimateQuestionDifficulty,
  evaluateBotMentalState,
  evaluateOralConfidenceAndTiming,
  evaluateVcnvKeywordLengthMismatch,
  extractQuestionTraits,
  formatNaturalSpokenAnswer,
  generateBlindContestantGuess,
  generatePlausibleWrongAnswer,
  getRulesetSkipProbabilityFactor,
  isBlindAnswerCorrect,
  planBlindBotBuzzDecision,
  planBlindTypedContestantAnswer,
  planBotCnvBell,
  planBotTypedAnswer,
  planRapidKhoiDongTiming,
  rerollAdaptiveBotStrategy,
  sampleImagePatchDetails,
  shouldBotUseHopeStar,
  updateMentalAfterResult,
  type BotMentalState,
  type BotMood,
  type BotPlaystyleId,
  type BotTierId,
  type ContestantVoicePersonaId,
  type OlympiaBotProfile,
  type PriorWrongCnvAttempt,
} from "@/lib/olympia/bot-engine";
import { cleanVcnvWord, normalizeAnswer } from "@/lib/olympia/engine";
import { RULESETS, cnvPointsFor } from "@/lib/olympia/rulesets";
import {
  buildContextualMcBanter,
  buildVcnvBellStakesAnalysis,
  buildVeDichFormatFiller,
  buildVeDichMcFollowUpQuestion,
  buildVeDichPreVerdictReveal,
  buildVeDichUrgencyCountdown,
  formatFullOlympiaAnswer,
  smoothStopOlympiaTTS,
} from "@/lib/olympia/tts";
import {
  isCrowdAudioEnabled,
  playCrowdReaction,
  setCrowdAudioEnabled,
} from "@/lib/olympia/crowd-audio";
import { estimateReadingMs, planNextAutoHostAction } from "@/lib/olympia/bot-autohost";

const STORAGE_KEY = "quizorra_olympia_sandbox_bots_v2";

export interface BotSpeechAnnouncement {
  id: string;
  seatId: number;
  seatName: string;
  roundLabel: string;
  spokenAnswer: string;
  correctAnswer: string;
  isCorrect: boolean;
  mood: BotMood;
  autoGraded: boolean;
  correctAction?: { type: string; payload?: Record<string, unknown> };
  wrongAction?: { type: string; payload?: Record<string, unknown> };
  timestamp: number;
}

export type BotRoomPreset = "vs_3_bots" | "4_bots_host" | "random_mix" | "all_off";

interface PersistedBotConfig {
  masterEnabled: boolean;
  autoJudgeAndStrategy: boolean;
  autoHostEnabled: boolean;
  profiles: OlympiaBotProfile[];
}

function defaultProfiles(seatCount: number): OlympiaBotProfile[] {
  return Array.from({ length: Math.max(4, seatCount) }, (_, i) =>
    createBotProfile(i, undefined, false)
  );
}

function loadPersistedConfig(seatCount: number): PersistedBotConfig {
  if (typeof window === "undefined") {
    return {
      masterEnabled: false,
      autoJudgeAndStrategy: true,
      autoHostEnabled: true,
      profiles: defaultProfiles(seatCount),
    };
  }
  try {
    const raw =
      localStorage.getItem(STORAGE_KEY) ||
      localStorage.getItem("quizorra_olympia_sandbox_bots_v1");
    if (!raw) {
      return {
        masterEnabled: false,
        autoJudgeAndStrategy: true,
        autoHostEnabled: true,
        profiles: defaultProfiles(seatCount),
      };
    }
    const parsed = JSON.parse(raw) as Partial<PersistedBotConfig>;
    const base = defaultProfiles(seatCount);
    const merged = base.map((def, idx) => {
      const saved = parsed.profiles?.[idx];
      if (!saved) return def;
      return {
        ...def,
        ...saved,
        seatId: idx,
        playstyle:
          saved.playstyle && BOT_PLAYSTYLE_META[saved.playstyle as BotPlaystyleId]
            ? (saved.playstyle as BotPlaystyleId)
            : def.playstyle,
        composure:
          typeof saved.composure === "number" ? saved.composure : def.composure,
      };
    });
    return {
      masterEnabled: Boolean(parsed.masterEnabled),
      autoJudgeAndStrategy:
        parsed.autoJudgeAndStrategy !== undefined
          ? Boolean(parsed.autoJudgeAndStrategy)
          : true,
      autoHostEnabled:
        parsed.autoHostEnabled !== undefined ? Boolean(parsed.autoHostEnabled) : true,
      profiles: merged,
    };
  } catch {
    return {
      masterEnabled: false,
      autoJudgeAndStrategy: true,
      autoHostEnabled: true,
      profiles: defaultProfiles(seatCount),
    };
  }
}

export function useOlympiaSandboxBots(opts: {
  active: boolean;
  code: string;
  olympiaState: OlympiaState | null;
  olympiaSocketRef: React.MutableRefObject<Socket | null>;
  olympiaSocketVersion: number;
  sendOlympiaAction: (type: string, payload?: Record<string, unknown>) => void;
  addLog: (msg: string) => void;
}) {
  const {
    active,
    code,
    olympiaState,
    olympiaSocketRef,
    olympiaSocketVersion,
    sendOlympiaAction,
    addLog,
  } = opts;
  const seatCount = olympiaState?.seats?.length ?? 4;

  const [botsMasterEnabled, setBotsMasterEnabled] = useState<boolean>(false);
  const [autoJudgeAndStrategy, setAutoJudgeAndStrategy] = useState<boolean>(true);
  const [autoHostEnabled, setAutoHostEnabled] = useState<boolean>(true);
  const [crowdAudioEnabled, setCrowdAudioEnabledState] = useState<boolean>(() =>
    isCrowdAudioEnabled()
  );
  const setCrowdAudioEnabledPref = useCallback((next: boolean) => {
    setCrowdAudioEnabledState(next);
    setCrowdAudioEnabled(next);
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("olympia:crowd-audio-pref", { detail: { enabled: next } }));
    }
  }, []);
  useEffect(() => {
    if (typeof window === "undefined") return;
    const onPref = (e: Event) => {
      const en = (e as CustomEvent<{ enabled?: boolean }>).detail?.enabled;
      if (typeof en === "boolean") setCrowdAudioEnabledState(en);
    };
    window.addEventListener("olympia:crowd-audio-pref", onPref);
    return () => window.removeEventListener("olympia:crowd-audio-pref", onPref);
  }, []);
  const [autoHostStatus, setAutoHostStatus] = useState<string>("");
  const [waitingForHuman, setWaitingForHuman] = useState<boolean>(false);
  const [profiles, setProfiles] = useState<OlympiaBotProfile[]>(() =>
    defaultProfiles(4)
  );
  const [hydrated, setHydrated] = useState(false);

  const [mentalStates, setMentalStates] = useState<Record<number, BotMentalState>>(() => {
    const init: Record<number, BotMentalState> = {};
    for (let i = 0; i < 8; i++) init[i] = createInitialMentalState();
    return init;
  });
  const mentalStatesRef = useRef<Record<number, BotMentalState>>(mentalStates);
  mentalStatesRef.current = mentalStates;

  const [latestBotSpeech, setLatestBotSpeech] = useState<BotSpeechAnnouncement | null>(
    null
  );

  // Refs for zero-stale closures inside direct socket listener
  const activeRef = useRef(active);
  activeRef.current = active;
  const botsMasterEnabledRef = useRef(botsMasterEnabled);
  botsMasterEnabledRef.current = botsMasterEnabled;
  const autoJudgeRef = useRef(autoJudgeAndStrategy);
  autoJudgeRef.current = autoJudgeAndStrategy;
  const autoHostRef = useRef(autoHostEnabled);
  autoHostRef.current = autoHostEnabled;
  const profilesRef = useRef(profiles);
  profilesRef.current = profiles;
  const sendOlympiaActionRef = useRef(sendOlympiaAction);
  sendOlympiaActionRef.current = sendOlympiaAction;
  const addLogRef = useRef(addLog);
  addLogRef.current = addLog;
  const handledBlankCueIdsRef = useRef<Set<string>>(new Set());
  const liveStateRef = useRef<OlympiaState | null>(olympiaState);

  // Track live MC + Contestant TTS speaking states, pre-flight socket lock & continuous-silence debounce
  const isMcSpeakingRef = useRef<boolean>(false);
  const mcSpeakingSinceRef = useRef<number>(0);
  const expectedMcSpeechUntilRef = useRef<number>(0);
  const mcQuietSinceRef = useRef<number>(Date.now());
  const pendingMcStartUntilRef = useRef<number>(0);
  const isQuestionReadingRef = useRef<boolean>(false);
  const isContestantSpeakingRef = useRef<boolean>(false);
  const contestantSpeakingSinceRef = useRef<number>(0);
  const expectedContestantSpeechUntilRef = useRef<number>(0);
  const banterActiveUntilRef = useRef<number>(0);
  const dispatchedAutoHostRef = useRef<{ key: string; dispatchedAt: number; retries: number } | null>(null);
  const scheduledAutoHostAtRef = useRef<Map<string, number>>(new Map());
  const lastPhaseSigRef = useRef<string>("");
  const prevBotRoundRef = useRef<string | null>(null);
  const usedMatchGuessesRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (typeof window === "undefined") return;
    const applySpeaker = (speaker: unknown) => {
      const speaking = Boolean(speaker);
      if (speaking) {
        if (!isMcSpeakingRef.current) {
          mcSpeakingSinceRef.current = Date.now();
        }
        isMcSpeakingRef.current = true;
        pendingMcStartUntilRef.current = 0;
        mcQuietSinceRef.current = 0;
      } else {
        if (isMcSpeakingRef.current || mcQuietSinceRef.current === 0) {
          mcQuietSinceRef.current = Date.now();
        }
        isMcSpeakingRef.current = false;
        isQuestionReadingRef.current = false;
        mcSpeakingSinceRef.current = 0;
        expectedMcSpeechUntilRef.current = 0;
      }
    };
    const applyTtsLifecycle = (data: any) => {
      if (!data) return;
      const st = data.ttsState ?? data.state;
      const seg = data.segment ?? null;
      const durMs = typeof data.durationMs === "number" && data.durationMs > 0 ? data.durationMs : 0;
      if (st === "preparing") {
        pendingMcStartUntilRef.current = Math.max(pendingMcStartUntilRef.current, Date.now() + 5000);
        mcQuietSinceRef.current = 0;
        if (seg === "question") {
          isQuestionReadingRef.current = true;
        }
      } else if (st === "speaking") {
        const now = Date.now();
        if (!isMcSpeakingRef.current) {
          mcSpeakingSinceRef.current = now;
        }
        if (durMs > 0) {
          expectedMcSpeechUntilRef.current = Math.max(expectedMcSpeechUntilRef.current, now + durMs + 3500);
          if (banterActiveUntilRef.current > 0) {
            banterActiveUntilRef.current = Math.max(banterActiveUntilRef.current, now + durMs + 3500);
          }
        }
        isMcSpeakingRef.current = true;
        pendingMcStartUntilRef.current = 0;
        mcQuietSinceRef.current = 0;
        if (seg === "question") {
          isQuestionReadingRef.current = true;
        }
      } else if (st === "idle") {
        isQuestionReadingRef.current = false;
        if (isMcSpeakingRef.current || mcQuietSinceRef.current === 0) {
          mcQuietSinceRef.current = Date.now();
        }
        isMcSpeakingRef.current = false;
        mcSpeakingSinceRef.current = 0;
        expectedMcSpeechUntilRef.current = 0;
      }
    };
    const applyTtsBlankCue = (data: any) => {
      if (!data) return;
      const cueId = typeof data.cueId === "string" && data.cueId ? data.cueId : null;
      if (cueId) {
        if (handledBlankCueIdsRef.current.has(cueId)) return;
        if (handledBlankCueIdsRef.current.size >= 120) {
          const oldest = handledBlankCueIdsRef.current.values().next().value;
          if (oldest) handledBlankCueIdsRef.current.delete(oldest);
        }
        handledBlankCueIdsRef.current.add(cueId);
      }
      if (data.hasMoreAfter) {
        const now = Date.now();
        if (!isMcSpeakingRef.current) {
          mcSpeakingSinceRef.current = now;
        }
        isMcSpeakingRef.current = true;
        isQuestionReadingRef.current = true;
        mcQuietSinceRef.current = 0;
        expectedMcSpeechUntilRef.current = Math.max(expectedMcSpeechUntilRef.current, now + 3500);
      }
      if (!activeRef.current || !botsMasterEnabledRef.current || !autoHostRef.current) return;
      const st = liveStateRef.current;
      if (!st || st.stage !== "playing") return;
      const round = (typeof data.round === "string" && data.round) || st.currentRound;
      let blankAction: string | null = null;
      if (round === "khoiDong") blankAction = "kd:blank";
      else if (round === "vcnv") blankAction = "vcnv:blank";
      else if (round === "tangToc") blankAction = "tt:blankSpace";
      else if (round === "veDich") blankAction = "vd:blank";
      else if (round === "cauHoiPhu") blankAction = "chp:blank";

      if (blankAction) {
        sendOlympiaActionRef.current(blankAction);
        addLogRef.current?.("🔔 Auto-Host: Nhấn [■ Ô Trống] tại dấu ba chấm điền khuyết");
      }
    };
    const onSpeakerEvt = (e: Event) => {
      applySpeaker((e as CustomEvent).detail?.speaker ?? null);
    };
    const onTtsStateEvt = (e: Event) => {
      applyTtsLifecycle((e as CustomEvent).detail);
    };
    const onTtsBlankEvt = (e: Event) => {
      applyTtsBlankCue((e as CustomEvent).detail);
    };
    const onWinMsg = (e: MessageEvent) => {
      if (e.data?.type === "OLYMPIA_TTS_SPEAKER") {
        applySpeaker(e.data.speaker ?? null);
      } else if (e.data?.type === "OLYMPIA_TTS_STATE") {
        applyTtsLifecycle(e.data);
      } else if (e.data?.type === "OLYMPIA_TTS_BLANK") {
        applyTtsBlankCue(e.data);
      }
    };
    // Watchdog: never let speaking flags stay wedged forever if an iframe event was dropped
    const watchdog = setInterval(() => {
      const now = Date.now();
      const mcDeadline =
        expectedMcSpeechUntilRef.current > 0
          ? expectedMcSpeechUntilRef.current
          : mcSpeakingSinceRef.current + 18000;
      if (isMcSpeakingRef.current && mcSpeakingSinceRef.current > 0 && now > mcDeadline) {
        isMcSpeakingRef.current = false;
        isQuestionReadingRef.current = false;
        mcSpeakingSinceRef.current = 0;
        expectedMcSpeechUntilRef.current = 0;
        mcQuietSinceRef.current = now;
      }
      const contestantDeadline =
        expectedContestantSpeechUntilRef.current > 0
          ? expectedContestantSpeechUntilRef.current
          : contestantSpeakingSinceRef.current + 18000;
      if (
        isContestantSpeakingRef.current &&
        contestantSpeakingSinceRef.current > 0 &&
        now > contestantDeadline
      ) {
        isContestantSpeakingRef.current = false;
        contestantSpeakingSinceRef.current = 0;
        expectedContestantSpeechUntilRef.current = 0;
      }
      if (banterActiveUntilRef.current > 0 && now >= banterActiveUntilRef.current) {
        banterActiveUntilRef.current = 0;
      }
    }, 2000);
    let speakerCh: BroadcastChannel | null = null;
    try {
      if (typeof BroadcastChannel !== "undefined") {
        speakerCh = new BroadcastChannel("quizorra_olympia_tts_speaker");
        speakerCh.onmessage = (e) => {
          if (e.data && "speaker" in e.data) {
            applySpeaker(e.data.speaker ?? null);
          }
          if (e.data && "ttsState" in e.data) {
            applyTtsLifecycle(e.data);
          }
          if (e.data?.blankCue) {
            applyTtsBlankCue(e.data);
          }
        };
      }
    } catch {
      // ignore BroadcastChannel errors
    }
    window.addEventListener("olympia:tts-speaker", onSpeakerEvt);
    window.addEventListener("olympia:tts-state", onTtsStateEvt);
    window.addEventListener("olympia:tts-blank", onTtsBlankEvt);
    window.addEventListener("message", onWinMsg);
    return () => {
      clearInterval(watchdog);
      try {
        speakerCh?.close();
      } catch {}
      window.removeEventListener("olympia:tts-speaker", onSpeakerEvt);
      window.removeEventListener("olympia:tts-state", onTtsStateEvt);
      window.removeEventListener("olympia:tts-blank", onTtsBlankEvt);
      window.removeEventListener("message", onWinMsg);
    };
  }, []);

  // Hydrate persisted config once
  useEffect(() => {
    const loaded = loadPersistedConfig(seatCount);
    setBotsMasterEnabled(loaded.masterEnabled);
    setAutoJudgeAndStrategy(loaded.autoJudgeAndStrategy);
    setAutoHostEnabled(loaded.autoHostEnabled);
    setProfiles(loaded.profiles);
    setHydrated(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    setProfiles((prev) => {
      if (prev.length >= seatCount) return prev;
      const next = [...prev];
      for (let i = prev.length; i < seatCount; i++) {
        next.push(createBotProfile(i, undefined, false));
      }
      return next;
    });
  }, [seatCount]);

  useEffect(() => {
    if (!hydrated || typeof window === "undefined") return;
    try {
      const data: PersistedBotConfig = {
        masterEnabled: botsMasterEnabled,
        autoJudgeAndStrategy,
        autoHostEnabled,
        profiles,
      };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
    } catch {
      // ignore storage errors
    }
  }, [hydrated, botsMasterEnabled, autoJudgeAndStrategy, autoHostEnabled, profiles]);

  const emitBot = useCallback(
    (payload: {
      kind: "buzz" | "answer" | "pick" | "drawPick";
      seatId: number;
      text?: string;
      points?: number[];
      cardId?: number;
    }) => {
      const sock = olympiaSocketRef.current;
      if (!sock || !sock.connected) return;
      sock.emit("sandbox:bot", payload);
    },
    [olympiaSocketRef]
  );

  const emitOptionalMcLine = useCallback(
    (
      state: OlympiaState,
      text: string,
      round: string,
      role: "khanh_vy" | "ngoc_huy" = "ngoc_huy",
      queueAfterActive = true
    ) => {
      if (!state.ttsSettings?.enabled || !text.trim()) return;
      // Hold pre-flight lock while socket round-trip + HTTP TTS fetch prepares audio
      // so scheduleTtsAware cannot race ahead during the 500-1500ms silent fetch window.
      pendingMcStartUntilRef.current = Date.now() + 2600;
      mcQuietSinceRef.current = 0;
      sendOlympiaAction("tts:command", {
        action: "custom",
        round,
        role,
        text,
        meta: { queueAfterActive },
      });
    },
    [sendOlympiaAction]
  );

  // Track pending contestant speech-completion callbacks (`contestant_done` & `mc_pre_verdict_done` from DisplayScreen)
  const pendingSpeechDoneRef = useRef<Map<string, () => void>>(new Map());
  const pendingMcPreVerdictDoneRef = useRef<Map<string, (spokeOk: boolean) => void>>(new Map());
  useEffect(() => {
    if (typeof window === "undefined" || typeof BroadcastChannel === "undefined") return;
    const ch = new BroadcastChannel("quizorra_olympia_bot_speech");
    ch.onmessage = (e: MessageEvent) => {
      const d = e.data;
      if (d?.kind === "contestant_started") {
        isContestantSpeakingRef.current = true;
        contestantSpeakingSinceRef.current = Date.now();
        return;
      }
      if (d?.kind === "mc_pre_verdict_done" && typeof d.speechId === "string") {
        const cb = pendingMcPreVerdictDoneRef.current.get(d.speechId);
        if (cb) {
          pendingMcPreVerdictDoneRef.current.delete(d.speechId);
          cb(Boolean(d.spokeOk));
        }
        return;
      }
      if (d?.kind === "contestant_done" && typeof d.speechId === "string") {
        const cb = pendingSpeechDoneRef.current.get(d.speechId);
        if (cb) {
          pendingSpeechDoneRef.current.delete(d.speechId);
          if (pendingSpeechDoneRef.current.size === 0) {
            isContestantSpeakingRef.current = false;
            contestantSpeakingSinceRef.current = 0;
            expectedContestantSpeechUntilRef.current = 0;
          }
          cb();
        } else if (pendingSpeechDoneRef.current.size === 0) {
          isContestantSpeakingRef.current = false;
          contestantSpeakingSinceRef.current = 0;
        }
      }
    };
    return () => {
      pendingSpeechDoneRef.current.clear();
      pendingMcPreVerdictDoneRef.current.clear();
      isContestantSpeakingRef.current = false;
      contestantSpeakingSinceRef.current = 0;
      ch.close();
    };
  }, []);

  const speakMcPreVerdictAndWait = useCallback(
    (
      text: string,
      role: "khanh_vy" | "ngoc_huy",
      ttsEnabled: boolean,
      markAnnouncedKey: string | undefined,
      onDone: (completedBySpeech?: boolean) => void,
      maxWaitMs = 15000
    ) => {
      if (!ttsEnabled || !text.trim() || typeof window === "undefined" || typeof BroadcastChannel === "undefined") {
        onDone(false);
        return;
      }
      const speechId = `mc-pv-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      let finished = false;
      const finish = (completedBySpeech: boolean) => {
        if (finished) return;
        finished = true;
        pendingMcPreVerdictDoneRef.current.delete(speechId);
        onDone(completedBySpeech);
      };
      pendingMcPreVerdictDoneRef.current.set(speechId, (spokeOk: boolean) => finish(spokeOk));
      const startedAt = Date.now();
      pendingMcStartUntilRef.current = Math.max(pendingMcStartUntilRef.current, startedAt + 3200);
      mcQuietSinceRef.current = 0;
      try {
        const ch = new BroadcastChannel("quizorra_olympia_bot_speech");
        ch.postMessage({
          kind: "mc_pre_verdict",
          speechId,
          text,
          role,
          ttsEnabled: true,
          markAnnouncedKey,
          ts: startedAt,
        });
        ch.close();
      } catch {
        finish(false);
        return;
      }
      const hardCapMs = Math.max(26000, maxWaitMs + 14000);
      const checkSafetyFallback = () => {
        if (finished) return;
        const now = Date.now();
        const mcStillSpeaking =
          isMcSpeakingRef.current ||
          now < pendingMcStartUntilRef.current ||
          (expectedMcSpeechUntilRef.current > 0 && now < expectedMcSpeechUntilRef.current);
        if (mcStillSpeaking && now - startedAt < hardCapMs) {
          setTimeout(checkSafetyFallback, 300);
          return;
        }
        finish(false);
      };
      setTimeout(checkSafetyFallback, Math.max(3500, maxWaitMs));
    },
    []
  );

  const broadcastSubtitle = useCallback(
    (payload: {
      kind: "contestant" | "explanation";
      speechId?: string;
      seatId?: number;
      seatName?: string;
      gender?: "male" | "female";
      voicePersona?: string;
      confidence?: number;
      loudShout?: boolean;
      playAudio?: boolean;
      rapidFire?: boolean;
      chorus?: boolean;
      roundLabel: string;
      text: string;
      mood?: BotMood;
      ttsEnabled: boolean;
    }) => {
      if (typeof window === "undefined" || typeof BroadcastChannel === "undefined") return;
      try {
        const ch = new BroadcastChannel("quizorra_olympia_bot_speech");
        ch.postMessage({ ...payload, ts: Date.now() });
        ch.close();
      } catch {
        // ignore
      }
    },
    []
  );

  const speakContestantAnswer = useCallback(
    (
      state: OlympiaState,
      seatId: number,
      round: string,
      roundLabel: string,
      spokenAnswer: string,
      isCorrect: boolean,
      mood: BotMood,
      rapidFire = false,
      chorus = false,
      voiceOpts?: { confidence?: number; loudShout?: boolean }
    ): string => {
      const seat = state.seats[seatId];
      const seatName = seat?.name || `TS${seatId + 1}`;
      const ttsEnabled = Boolean(state.ttsSettings?.enabled);
      const isFemale =
        seat?.gender === "female" || (seat?.gender == null && seatId % 2 === 0);
      const botProfile = profilesRef.current.find((p) => p.seatId === seatId);
      const speechId = `sp-${seatId}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      if (ttsEnabled && Boolean(spokenAnswer.trim())) {
        isContestantSpeakingRef.current = true;
        contestantSpeakingSinceRef.current = Date.now();
        expectedContestantSpeechUntilRef.current = Math.max(
          expectedContestantSpeechUntilRef.current,
          Date.now() + estimateReadingMs(spokenAnswer, true) + 3500
        );
      }
      // Play contestant voice on DisplayScreen's shared Web Audio channel (distinct VoicePersona EQ + confidence loudness)
      // and broadcast `contestant_done` when `source.onended` finishes so MC NEVER interrupts!
      broadcastSubtitle({
        kind: "contestant",
        speechId,
        seatId,
        seatName,
        gender: isFemale ? "female" : "male",
        voicePersona: botProfile?.voicePersona ?? "auto",
        confidence: voiceOpts?.confidence,
        loudShout: voiceOpts?.loudShout,
        playAudio: ttsEnabled && Boolean(spokenAnswer.trim()),
        rapidFire,
        chorus,
        roundLabel,
        text: spokenAnswer,
        mood,
        ttsEnabled,
      });
      return speechId;
    },
    [broadcastSubtitle]
  );

  const skipOpeningCeremony = useCallback(() => {
    const firstRound = liveStateRef.current?.rounds?.[0] ?? "khoiDong";
    addLog("⏭ Bỏ qua lễ nghi mở màn — Vào thẳng Intro vòng 1!");
    sendOlympiaAction("round:force", { round: firstRound });
  }, [addLog, sendOlympiaAction]);

  const updateProfile = useCallback(
    (seatId: number, patch: Partial<OlympiaBotProfile>) => {
      setProfiles((prev) =>
        prev.map((p) => (p.seatId === seatId ? { ...p, ...patch } : p))
      );
    },
    []
  );

  const setSeatTier = useCallback((seatId: number, tier: BotTierId) => {
    setProfiles((prev) =>
      prev.map((p) => (p.seatId === seatId ? applyTierToProfile(p, tier) : p))
    );
  }, []);

  const applyRoomPreset = useCallback(
    (preset: BotRoomPreset) => {
      const count = Math.max(4, seatCount);
      if (preset === "all_off") {
        setBotsMasterEnabled(false);
        setAutoHostEnabled(false);
        setProfiles((prev) => prev.map((p) => ({ ...p, enabled: false })));
        setLatestBotSpeech(null);
        setAutoHostStatus("");
        setWaitingForHuman(false);
        addLog("🤖 Đã tắt toàn bộ Bot AI & Auto-Host (chuyển về điều khiển thủ công).");
        return;
      }
      if (preset === "vs_3_bots") {
        const tiers: BotTierId[] = ["tuan", "tuan", "thang", "chung_ket_nam", "quy", "thang", "tuan", "quy"];
        setBotsMasterEnabled(true);
        setAutoJudgeAndStrategy(true);
        setAutoHostEnabled(true);
        setProfiles((prev) =>
          Array.from({ length: Math.max(prev.length, count) }, (_, i) =>
            createBotProfile(i, tiers[i % tiers.length], i > 0 && i < count)
          )
        );
        addLog("🤖 Chế độ Đấu với 3 Bot: TS1 (Bạn) vs Bot AI (Auto-Host & Auto-Judge BẬT, tự dừng chờ lượt của Bạn).");
        return;
      }
      if (preset === "4_bots_host") {
        const tiers: BotTierId[] = ["tuan", "thang", "quy", "chung_ket_nam", "tuan", "thang", "quy", "chung_ket_nam"];
        setBotsMasterEnabled(true);
        setAutoJudgeAndStrategy(false);
        setAutoHostEnabled(false);
        setProfiles((prev) =>
          Array.from({ length: Math.max(prev.length, count) }, (_, i) =>
            createBotProfile(i, tiers[i % tiers.length], i < count)
          )
        );
        addLog("🤖 Chế độ 4 Bot tự đấu (Tập làm Host): Cả 4 ghế là Bot AI, Host tự điều hành & chấm tay.");
        return;
      }
      if (preset === "random_mix") {
        setBotsMasterEnabled(true);
        setProfiles((prev) =>
          prev.map((p, idx) => {
            if (!p.enabled && idx === 0) return p;
            const randTier =
              BOT_TIER_ORDER[Math.floor(Math.random() * BOT_TIER_ORDER.length)];
            const base = applyTierToProfile(p, randTier);
            const blended = rerollAdaptiveBotStrategy({
              ...base,
              enabled: idx < count ? (idx === 0 ? p.enabled : true) : false,
              knowledge: Math.min(98, Math.max(15, base.knowledge + Math.round((Math.random() - 0.5) * 14))),
              speed: Math.min(98, Math.max(15, base.speed + Math.round((Math.random() - 0.5) * 16))),
              boldness: Math.min(98, Math.max(15, base.boldness + Math.round((Math.random() - 0.5) * 18))),
              composure: Math.min(98, Math.max(15, base.composure + Math.round((Math.random() - 0.5) * 14))),
            });
            return blended;
          })
        );
        addLog("🎲 Đã trộn ngẫu nhiên chỉ số, chiến thuật thích nghi và thiên hướng thi đấu cho các Bot AI.");
      }
    },
    [seatCount, addLog]
  );

  // Timer management
  const timersRef = useRef<Set<ReturnType<typeof setTimeout>>>(new Set());
  const executedKeysRef = useRef<Set<string>>(new Set());
  const intendedBuzzAnswersRef = useRef<
    Map<string, { spokenAnswer: string; confidence: number; buzzAt: number }>
  >(new Map());
  const triedWrongCnvKeywordsRef = useRef<string[]>([]);
  const triedWrongCnvAttemptsRef = useRef<PriorWrongCnvAttempt[]>([]);
  const cnvBellAttemptCountRef = useRef<number>(0);
  const cnvSessionKeyRef = useRef<string>("");
  const pendingCnvBellPlansRef = useRef<
    Map<
      number,
      {
        seatId: number;
        botName: string;
        spokenKeyword: string;
        willBeCorrect: boolean;
        mood: BotMood;
        answerLine: string;
        reasoningLine: string;
        actualOpenedRows: number;
        actualPiecesCount: number;
        isEarlyBuzz: boolean;
      }
    >
  >(new Map());
  const interviewedCnvBellSeatsRef = useRef<Set<number>>(new Set());
  const cnvAnsweredSeatsRef = useRef<Set<number>>(new Set());
  const cnvExplainedSeatsRef = useRef<Set<number>>(new Set());
  const cnvWaveKeywordsRef = useRef<Map<number, { botName: string; keyword: string }>>(new Map());
  const cnvWaveStyleRef = useRef<"all_answers_first" | "per_contestant">("all_answers_first");
  const cnvInterviewActiveRef = useRef<boolean>(false);
  const vdOwnerWrongAnswersRef = useRef<Record<string, string[]>>({});
  const pendingVdHopeStarUntilRef = useRef<number>(0);
  const completedSummaryRoundsRef = useRef<Set<string>>(new Set());
  const prevSeatScoresRef = useRef<Record<number, number>>({});
  const ttExpOrderRef = useRef<Map<number, "before" | "after">>(new Map());
  const prevKdSegIdxRef = useRef<number | null>(null);
  const warnedNoLlmKeyRef = useRef<boolean>(false);

  /**
   * Bounded-knowledge offline simulator ONLY used when server explicitly reports `no_api_key`
   * (no GEMINI_API_KEY / OPENAI_API_KEY configured). Never runs when real LLM is available.
   */
  const computeOfflineNoKeyFallback = useCallback(
    (opts: {
      bot: OlympiaBotProfile;
      mentalEval: ReturnType<typeof evaluateBotMentalState>;
      domain: ReturnType<typeof classifyQuestionDomain>;
      questionText: string;
      officialAnswer: string;
      isO22?: boolean;
      isSkimmingRush?: boolean;
    }): { candidateAnswer: string | null; confidence: number; shouldPass: boolean } => {
      if (!warnedNoLlmKeyRef.current) {
        warnedNoLlmKeyRef.current = true;
        addLog(
          "⚠️ Máy chủ chưa cấu hình GEMINI_API_KEY / OPENAI_API_KEY — tạm bật bộ mô phỏng trí nhớ hữu hạn theo ban chuyên & cảm xúc (thêm GEMINI_API_KEY vào .env để chạy não AI thật 100%)."
        );
      }
      const academic = getSeatAcademicProfile(opts.bot.seatId, opts.bot.playstyle);
      const macro = mapDomainToMacro(opts.domain);
      const isWeakDomain = academic.weakDomains.includes(macro);
      const isStrongDomain = academic.strongDomains.includes(macro);
      const mood = opts.mentalEval.mental.mood;
      const tierBase =
        opts.bot.tier === "tap_su"
          ? 0.36
          : opts.bot.tier === "tuan"
          ? 0.54
          : opts.bot.tier === "thang"
          ? 0.65
          : opts.bot.tier === "quy"
          ? 0.72
          : 0.8;
      let recallP = tierBase + (opts.bot.knowledge - 60) * 0.004;
      if (isStrongDomain) recallP += 0.1;
      if (isWeakDomain) recallP -= 0.24;
      if (mood === "nervous") recallP -= 0.16;
      else if (mood === "clutch") recallP += 0.06;
      if (opts.isSkimmingRush) recallP -= 0.18;
      if (opts.isO22) recallP -= 0.08;
      recallP = Math.max(0.12, Math.min(0.86, recallP));
      const recalled = Math.random() < recallP;
      if (recalled && opts.officialAnswer.trim()) {
        return {
          candidateAnswer: opts.officialAnswer.trim(),
          confidence: Number(Math.max(0.56, Math.min(0.92, recallP + 0.12)).toFixed(2)),
          shouldPass: false,
        };
      }
      return {
        candidateAnswer: null,
        confidence: Number(Math.max(0.18, Math.min(0.45, recallP * 0.5)).toFixed(2)),
        shouldPass: true,
      };
    },
    [addLog]
  );

  const clearScheduledTimers = useCallback(() => {
    for (const t of timersRef.current) clearTimeout(t);
    timersRef.current.clear();
  }, []);

  const schedule = useCallback((fn: () => void, ms: number) => {
    const t = setTimeout(() => {
      timersRef.current.delete(t);
      fn();
    }, Math.max(50, ms));
    timersRef.current.add(t);
    return t;
  }, []);

  /**
   * Lag-free organic buzzer-spam race (Khởi Động Chung, Về Đích 5s Steal, Câu Hỏi Phụ):
   * Eager bots tap rhythmically at real human finger cadence (115–180ms, max 5–6 taps),
   * starting ~250ms before unlock when they finish reading early, and immediately aborting
   * the instant anyone wins the buzz or the phase changes (zero socket flood / zero lag).
   */
  const scheduleOrganicBuzzerSpam = useCallback(
    (opts: {
      startDelayMs: number;
      speed: number;
      mood: BotMood;
      maxTaps?: number;
      isStillOpen: () => boolean;
      onTap: () => void;
    }) => {
      const speedNorm = Math.max(0, Math.min(1, opts.speed / 100));
      const moodCadenceDelta =
        opts.mood === "hyped" ? -14 : opts.mood === "nervous" ? 22 : opts.mood === "clutch" ? -6 : 0;
      const baseCadenceMs = Math.max(
        115,
        Math.min(180, Math.round(168 - speedNorm * 46 + moodCadenceDelta))
      );
      const maxTaps = Math.max(1, Math.min(28, opts.maxTaps ?? 6));
      let tapCount = 0;

      const fireTap = () => {
        if (!activeRef.current || !botsMasterEnabledRef.current || !opts.isStillOpen()) return;
        opts.onTap();
        tapCount += 1;
        if (tapCount < maxTaps) {
          const jitter = Math.round((Math.random() - 0.5) * 28);
          const nextMs = Math.max(115, Math.min(185, baseCadenceMs + jitter));
          schedule(fireTap, nextMs);
        }
      };

      schedule(fireTap, Math.max(50, opts.startDelayMs));
    },
    [schedule]
  );

  /**
   * TTS-aware scheduler with pre-flight MC lock, contestant voice lock, and continuous-silence debounce:
   * Never interrupts an active contestant voice, an active MC voice, or an in-flight MC TTS socket/HTTP fetch.
   */
  const scheduleTtsAware = useCallback(
    (
      fn: () => void,
      baseDelayMs: number,
      ttsEnabled: boolean,
      maxWaitMs = 26000,
      minQuietMs = 950
    ) => {
      const scheduledRound = liveStateRef.current?.currentRound ?? null;
      const runIfSameRound = () => {
        if (!activeRef.current || !botsMasterEnabledRef.current) return;
        const live = liveStateRef.current;
        if ((live?.currentRound ?? null) !== scheduledRound || Boolean(live?.banner)) {
          return;
        }
        fn();
      };
      if (!ttsEnabled) {
        schedule(runIfSameRound, baseDelayMs);
        return;
      }
      const startEpoch = Date.now();
      const extraInitial = Math.min(450, Math.max(120, minQuietMs));
      const checkAndRun = () => {
        if (!activeRef.current || !botsMasterEnabledRef.current) return;
        const live = liveStateRef.current;
        if ((live?.currentRound ?? null) !== scheduledRound || Boolean(live?.banner)) {
          return;
        }
        const now = Date.now();
        const elapsed = now - startEpoch;
        const mcPending = now < pendingMcStartUntilRef.current;
        const banterPending = now < banterActiveUntilRef.current;
        // Self-heal: if no MC speech/pending lock is active but the "quiet since" marker was reset to 0
        // (e.g. a step armed the lock but MC never actually spoke, so no idle event ever re-stamped it),
        // start counting quiet time from now instead of waiting out the full maxWait (~24s).
        if (
          !isMcSpeakingRef.current &&
          !isQuestionReadingRef.current &&
          !mcPending &&
          !banterPending &&
          mcQuietSinceRef.current === 0
        ) {
          mcQuietSinceRef.current = now;
        }
        const contestantDeadline =
          expectedContestantSpeechUntilRef.current > 0
            ? expectedContestantSpeechUntilRef.current
            : contestantSpeakingSinceRef.current + 18000;
        const contestantBusy =
          isContestantSpeakingRef.current &&
          contestantSpeakingSinceRef.current > 0 &&
          now < contestantDeadline;
        const mcActivelyMeasured =
          isMcSpeakingRef.current &&
          expectedMcSpeechUntilRef.current > 0 &&
          now < expectedMcSpeechUntilRef.current;
        const quietDuration =
          !isMcSpeakingRef.current && !isQuestionReadingRef.current && !mcPending && !banterPending && mcQuietSinceRef.current > 0
            ? now - mcQuietSinceRef.current
            : 0;
        if (
          (isMcSpeakingRef.current || isQuestionReadingRef.current || mcPending || banterPending || contestantBusy || quietDuration < minQuietMs) &&
          (elapsed < maxWaitMs || mcActivelyMeasured || contestantBusy || banterPending)
        ) {
          schedule(checkAndRun, 150);
          return;
        }
        fn();
      };
      schedule(checkAndRun, baseDelayMs + extraInitial);
    },
    [schedule]
  );

  // Core imperative processor called on EVERY live socket "state" push + 600ms timer-expiry tick
  const processLiveState = useCallback(
    (s: OlympiaState | null) => {
      liveStateRef.current = s;
      if (
        !activeRef.current ||
        !botsMasterEnabledRef.current ||
        !s ||
        (s.stage !== "playing" && s.stage !== "lobby" && !s.awardsState?.active)
      ) {
        setAutoHostStatus("");
        setWaitingForHuman(false);
        return;
      }

      if (s.currentRound !== prevBotRoundRef.current) {
        prevBotRoundRef.current = s.currentRound;
        prevKdSegIdxRef.current = s.khoiDong?.segIdx ?? null;
        // Cancel ALL pending timers & transient speech/TTS locks from the previous round
        // so stale callbacks never leak into the new round after its intro starts!
        for (const t of timersRef.current) clearTimeout(t);
        timersRef.current.clear();
        isQuestionReadingRef.current = false;
        isMcSpeakingRef.current = false;
        isContestantSpeakingRef.current = false;
        contestantSpeakingSinceRef.current = 0;
        banterActiveUntilRef.current = 0;
        pendingMcStartUntilRef.current = 0;
        expectedMcSpeechUntilRef.current = 0;
        expectedContestantSpeechUntilRef.current = 0;
        pendingVdHopeStarUntilRef.current = 0;
        dispatchedAutoHostRef.current = null;
        setLatestBotSpeech(null);
      } else if (s.summaryState?.active || s.awardsState?.active) {
        setLatestBotSpeech(null);
      }
      if (s.currentRound === "khoiDong" && s.khoiDong) {
        if (prevKdSegIdxRef.current !== null && prevKdSegIdxRef.current !== s.khoiDong.segIdx) {
          // Clear any lingering TTS/banter/speech locks from the previous Khởi Động turn
          isQuestionReadingRef.current = false;
          isMcSpeakingRef.current = false;
          banterActiveUntilRef.current = 0;
          pendingMcStartUntilRef.current = 0;
          expectedMcSpeechUntilRef.current = 0;
        }
        prevKdSegIdxRef.current = s.khoiDong.segIdx;
      } else {
        prevKdSegIdxRef.current = null;
      }

      // 1. Update live psychology states from score deltas
      if (s.seats) {
        const prevScores = prevSeatScoresRef.current;
        const updates: Record<number, BotMentalState> = {};
        let hasUpdate = false;
        for (const seat of s.seats) {
          const oldScore = prevScores[seat.id];
          if (oldScore !== undefined && oldScore !== seat.score) {
            const curMental = mentalStatesRef.current[seat.id] ?? createInitialMentalState();
            updates[seat.id] = updateMentalAfterResult(curMental, seat.score > oldScore);
            hasUpdate = true;
          }
          prevScores[seat.id] = seat.score;
        }
        if (hasUpdate) {
          setMentalStates((prev) => ({ ...prev, ...updates }));
        }
      }

      const activeProfiles = profilesRef.current.filter(
        (p) => p.enabled && p.seatId < s.seats.length
      );
      const botSeatIds = new Set<number>(activeProfiles.map((p) => p.seatId));
      const ttsEnabled = Boolean(s.ttsSettings?.enabled);
      const autoJudge = autoJudgeRef.current;
      const autoHost = autoHostRef.current;

      const curPhaseSig = `${s.stage}:${s.currentRound}:${s.khoiDong?.phase}:${s.khoiDong?.qIdx}:${s.vcnv?.phase}:${s.vcnv?.currentRow}:${s.tangToc?.phase}:${s.tangToc?.qIdx}:${s.veDich?.phase}:${s.veDich?.turnIdx}:${s.veDich?.qIdx}:${s.cauHoiPhu?.phase}:${s.cauHoiPhu?.qIdx}`;
      if (curPhaseSig !== lastPhaseSigRef.current) {
        lastPhaseSigRef.current = curPhaseSig;
        if (s.stage === "playing") {
          // Proactively batch-warm independent PER-PODIUM blind LLM cache for upcoming questions
          // (strictly blind: NEVER includes cur.a or acceptedAnswers)
          const upcomingQuestions: Array<{
            questionText: string;
            subject?: string;
            round: string;
            points?: number;
            mediaUrl?: string | null;
            mediaKind?: "image" | "audio" | "video" | null;
            visualClueTexts?: string[];
          }> = [];
          if (s.currentRound === "khoiDong" && s.khoiDong) {
            const kdAny = s.khoiDong as {
              questions?: Array<{ q?: string; subject?: string; media?: string }>;
              current?: { q?: string; subject?: string; media?: string };
              qIdx?: number;
            };
            if (Array.isArray(kdAny.questions)) {
              const startIdx = Math.max(0, kdAny.qIdx ?? 0);
              for (const kq of kdAny.questions.slice(startIdx, startIdx + 1)) {
                if (kq?.q) {
                  upcomingQuestions.push({
                    questionText: kq.q,
                    subject: kq.subject,
                    round: "khoiDong",
                    mediaUrl: kq.media ?? null,
                    mediaKind: inferMediaKindFromUrl(kq.media),
                  });
                }
              }
            } else if (s.khoiDong.current?.q) {
              upcomingQuestions.push({
                questionText: s.khoiDong.current.q,
                subject: s.khoiDong.current.subject,
                round: "khoiDong",
                mediaUrl: s.khoiDong.current.media ?? null,
                mediaKind: inferMediaKindFromUrl(s.khoiDong.current.media),
              });
            }
          } else if (s.currentRound === "tangToc" && s.tangToc?.questions) {
            const curTtIdx = Math.max(0, s.tangToc.qIdx ?? 0);
            for (const tq of s.tangToc.questions.slice(curTtIdx, curTtIdx + 1)) {
              if (tq?.q) {
                const ttMediaCtx = extractProgressiveMediaContext({
                  media: tq.media,
                  media30s: (tq as any).media30s,
                  media40s: (tq as any).media40s,
                  videoPoolId: (tq as any).videoPoolId,
                  videoTranscript: (tq as any).videoTranscript,
                  clueImages: tq.clueImages,
                  revealFraction: 0.85,
                });
                upcomingQuestions.push({
                  questionText: tq.q,
                  subject: (tq as { subject?: string }).subject,
                  round: "tangToc",
                  mediaUrl: ttMediaCtx.mediaUrl,
                  mediaKind: ttMediaCtx.mediaKind,
                  visualClueTexts: ttMediaCtx.visualClueTexts,
                });
              }
            }
          } else if (s.currentRound === "veDich" && s.veDich) {
            const vdOwner = s.veDich.order?.[s.veDich.turnIdx];
            const pkg = vdOwner != null ? s.veDich.packages?.[vdOwner] : undefined;
            if (pkg) {
              for (const pq of pkg) {
                if (pq?.q?.q) {
                  upcomingQuestions.push({
                    questionText: pq.q.q,
                    subject: pq.q.subject,
                    round: "veDich",
                    points: pq.points,
                    mediaUrl: pq.q.media ?? null,
                    mediaKind: inferMediaKindFromUrl(pq.q.media),
                    visualClueTexts: pq.q.videoTranscript ? [pq.q.videoTranscript] : undefined,
                  });
                }
              }
            }
          } else if (s.currentRound === "vcnv" && s.vcnv?.rows) {
            for (const row of s.vcnv.rows) {
              if (row?.hint) {
                upcomingQuestions.push({
                  questionText: row.hint,
                  round: "vcnv",
                  mediaUrl: row.media ?? null,
                  mediaKind: inferMediaKindFromUrl(row.media),
                });
              }
            }
          } else if (s.currentRound === "cauHoiPhu" && s.cauHoiPhu?.questions) {
            const chpStart =
              s.cauHoiPhu.phase === "result"
                ? Math.max(0, (s.cauHoiPhu.qIdx ?? -1) + 1)
                : Math.max(0, s.cauHoiPhu.qIdx ?? 0);
            for (const cq of s.cauHoiPhu.questions.slice(chpStart, chpStart + 1)) {
              if (cq?.q) {
                upcomingQuestions.push({
                  questionText: cq.q,
                  subject: cq.subject,
                  round: "cauHoiPhu",
                  mediaUrl: cq.media ?? null,
                  mediaKind: inferMediaKindFromUrl(cq.media),
                  visualClueTexts: (cq as { videoTranscript?: string }).videoTranscript
                    ? [(cq as { videoTranscript?: string }).videoTranscript!]
                    : undefined,
                });
              }
            }
          }
          if (upcomingQuestions.length > 0 && activeProfiles.length > 0) {
            const seatRequests: BlindBotIntelRequest[] = [];
            const isO22Round = s.currentRound === "khoiDong" && s.rulesetId === "O22";
            const prefetchLeaderScore = Math.max(0, ...s.seats.map((st) => st.score));
            const prefetchProfiles =
              s.currentRound === "cauHoiPhu" && s.cauHoiPhu?.tied?.length
                ? activeProfiles.filter((bp) => s.cauHoiPhu!.tied.includes(bp.seatId))
                : activeProfiles;
            for (const qItem of upcomingQuestions.slice(0, 1)) {
              const qDomain = classifyQuestionDomain(qItem.subject ?? null, qItem.questionText);
              for (const bp of prefetchProfiles) {
                if (seatRequests.length >= 4) break;
                const bpSeatScore = s.seats.find((st) => st.id === bp.seatId)?.score ?? 0;
                const bpMental = evaluateBotMentalState(
                  bp,
                  mentalStatesRef.current[bp.seatId] ?? createInitialMentalState(),
                  {
                    round: qItem.round as "khoiDong" | "vcnv" | "tangToc" | "veDich" | "cauHoiPhu",
                    seatScore: bpSeatScore,
                    leaderScore: prefetchLeaderScore,
                  }
                );
                const readPreview = computeBotReadingDelayMs({
                  questionText: qItem.questionText,
                  speed: bp.speed,
                  boldness: bp.boldness,
                  composure: bp.composure,
                  playstyle: bp.playstyle,
                  mood: bpMental.mental.mood,
                  isRapidTimed: qItem.round === "khoiDong",
                  isO22: isO22Round,
                });
                seatRequests.push({
                  questionText: qItem.questionText,
                  visibleSubject: qItem.subject ?? undefined,
                  subject: qItem.subject ?? undefined,
                  round: qItem.round,
                  points: qItem.points,
                  seatId: bp.seatId,
                  tier: bp.tier,
                  playstyle: bp.playstyle,
                  knowledge: bp.knowledge,
                  boldness: bp.boldness,
                  composure: bp.composure,
                  mood: bpMental.mental.mood,
                  domain: qDomain,
                  isSkimmingRush: readPreview.isSkimmingRush,
                  ...(qItem.mediaUrl ? { mediaUrl: qItem.mediaUrl } : {}),
                  ...(qItem.mediaKind ? { mediaKind: qItem.mediaKind } : {}),
                  ...(qItem.visualClueTexts && qItem.visualClueTexts.length > 0
                    ? { visualClueTexts: qItem.visualClueTexts }
                    : {}),
                });
              }
              if (seatRequests.length >= 4) break;
            }
            if (seatRequests.length > 0) {
              void fetchBotIntelBatchForSeats(seatRequests, { useBatchEndpoint: true });
            }
          }
        }
        if (s.stage === "lobby") {
          usedMatchGuessesRef.current.clear();
          vdOwnerWrongAnswersRef.current = {};
          intendedBuzzAnswersRef.current.clear();
        }
        // Release any stale contestant speech locks when state enters a non-speaking phase
        const nonSpeakingPhase =
          (s.currentRound === "vcnv" && (s.vcnv?.phase === "grid" || s.vcnv?.phase === "selecting" || s.vcnv?.phase === "question")) ||
          (s.currentRound === "tangToc" && (s.tangToc?.phase === "idle" || s.tangToc?.phase === "question")) ||
          (s.currentRound === "veDich" && (s.veDich?.phase === "choosing" || s.veDich?.phase === "packageReady" || s.veDich?.phase === "idle")) ||
          (s.currentRound === "cauHoiPhu" && (s.cauHoiPhu?.phase === "idle" || (s.cauHoiPhu?.phase === "question" && s.cauHoiPhu?.buzzedSeat == null)));
        if (nonSpeakingPhase && pendingSpeechDoneRef.current.size > 0) {
          pendingSpeechDoneRef.current.clear();
          isContestantSpeakingRef.current = false;
          contestantSpeakingSinceRef.current = 0;
        }
      }

      // 2. Auto-Host Orchestrator (seat-aware + TTS-aware + deadlock watchdog + full-match summary/awards)
      if (autoHost) {
        const ahEval = planNextAutoHostAction(
          s,
          botSeatIds,
          Date.now(),
          completedSummaryRoundsRef.current
        );
        setAutoHostStatus(ahEval.statusLabel);
        setWaitingForHuman(ahEval.waitingForHuman);

        // Deadlock recovery watchdog: if a planned/dispatched Auto-Host step didn't advance state promptly
        // (and neither waiting for human nor active speech/banter), unlock key cleanly and re-schedule.
        // For Khởi Động inter-turn transitions (`ah:kd:nextSeg:`, `ah:kd:start:`, `ah:kd:reveal:`), also break stale TTS latches > 11s.
        const isKdInterTurnStep = Boolean(
          ahEval.step &&
            (ahEval.step.key.startsWith("ah:kd:nextSeg:") ||
              ahEval.step.key.startsWith("ah:kd:start:") ||
              ahEval.step.key.startsWith("ah:kd:reveal:"))
        );
        const scheduledAtForStep = ahEval.step
          ? (scheduledAutoHostAtRef.current.get(ahEval.step.key) ?? Date.now())
          : Date.now();
        const kdInterTurnHardStalled = Boolean(
          ahEval.step &&
            isKdInterTurnStep &&
            executedKeysRef.current.has(ahEval.step.key) &&
            Date.now() - scheduledAtForStep >= Math.max(11500, (ahEval.step.delayMs ?? 0) + 5500)
        );
        if (kdInterTurnHardStalled) {
          isMcSpeakingRef.current = false;
          isQuestionReadingRef.current = false;
          pendingMcStartUntilRef.current = 0;
          banterActiveUntilRef.current = 0;
        }
        if (
          ahEval.step &&
          executedKeysRef.current.has(ahEval.step.key) &&
          !ahEval.waitingForHuman &&
          (kdInterTurnHardStalled ||
            (!isMcSpeakingRef.current &&
              !isQuestionReadingRef.current &&
              !isContestantSpeakingRef.current &&
              Date.now() >= pendingMcStartUntilRef.current &&
              Date.now() >= banterActiveUntilRef.current)) &&
          !(ahEval.step.actionType === "vd:startQuestion" && Date.now() < pendingVdHopeStarUntilRef.current) &&
          ((dispatchedAutoHostRef.current?.key === ahEval.step.key &&
            Date.now() - dispatchedAutoHostRef.current.dispatchedAt >=
              (ahEval.step.actionType === "kd:timer" ||
              ahEval.step.actionType === "vcnv:timer" ||
              ahEval.step.actionType === "tt:timer" ||
              ahEval.step.actionType === "vd:timer" ||
              ahEval.step.actionType === "chp:timer"
                ? 6500
                : 2800)) ||
            kdInterTurnHardStalled ||
            (dispatchedAutoHostRef.current?.key !== ahEval.step.key &&
              (() => {
                const isTimerToggle =
                  ahEval.step.actionType === "vcnv:timer" ||
                  ahEval.step.actionType === "tt:timer" ||
                  ahEval.step.actionType === "vd:timer" ||
                  ahEval.step.actionType === "chp:timer" ||
                  ahEval.step.actionType === "kd:timer";
                const thresh = isTimerToggle
                  ? Math.max(12000, (ahEval.step.delayMs ?? 0) + 6000)
                  : Math.max(8500, (ahEval.step.delayMs ?? 0) + 5500);
                return Date.now() - scheduledAtForStep >= thresh;
              })()))
        ) {
          const prevRetries =
            dispatchedAutoHostRef.current?.key === ahEval.step.key
              ? dispatchedAutoHostRef.current.retries
              : 0;
          dispatchedAutoHostRef.current = {
            key: ahEval.step.key,
            dispatchedAt: Date.now(),
            retries: prevRetries + 1,
          };
          scheduledAutoHostAtRef.current.set(ahEval.step.key, Date.now());
          executedKeysRef.current.delete(ahEval.step.key);
          addLog(`🔄 Auto-Host gỡ kẹt & thử lại: ${ahEval.step.statusText}`);
        }

        if (
          ahEval.step &&
          ahEval.step.actionType === "vd:startQuestion" &&
          Date.now() < pendingVdHopeStarUntilRef.current
        ) {
          setAutoHostStatus("Đợi thí sinh xác nhận Ngôi sao hy vọng...");
        } else if (ahEval.step && !executedKeysRef.current.has(ahEval.step.key)) {
          const step = ahEval.step;
          if (s.summaryState?.active) {
            const activeSumKey = `${s.currentRound ?? "match"}:${s.roundIdx}`;
            completedSummaryRoundsRef.current.add(activeSumKey);
          }
          executedKeysRef.current.add(step.key);
          scheduledAutoHostAtRef.current.set(step.key, Date.now());
          if (dispatchedAutoHostRef.current?.key !== step.key) {
            dispatchedAutoHostRef.current = null;
          }

          // On O13-O22 timed clock (before turn-end/clock-0), allow smooth early screen advance for BOTH correct and wrong;
          // DisplayScreen queues next question behind active MC verdict speech (`queueAfterActive: true`) so voice never clips.
          const kdSeg = s.khoiDong?.segments?.[s.khoiDong.segIdx ?? 0];
          const kdIsTurnEnd = Boolean(
            s.khoiDong?.globalTimer &&
              (s.khoiDong.globalTimer.remainingMs <= 0 ||
                (s.khoiDong.globalTimer.startedAt != null &&
                  Date.now() - s.khoiDong.globalTimer.startedAt >= s.khoiDong.globalTimer.remainingMs) ||
                (kdSeg && s.khoiDong.qIdx >= (kdSeg.questions || 6) - 1))
          );
          const allowKdOverlap =
            step.key.startsWith("ah:kd:nextAfterResult:") &&
            Boolean(s.khoiDong?.globalTimer) &&
            !kdIsTurnEnd;
          // Timer-start steps MUST NEVER fire before MC finishes reading the question!
          const isTimerStartStep =
            step.actionType === "vcnv:timer" ||
            step.actionType === "tt:timer" ||
            step.actionType === "vd:timer" ||
            step.actionType === "chp:timer" ||
            step.actionType === "kd:timer";
          // Major broadcast transitions (Round Intro, Entrance, Summary, VCNV Close, Awards) MUST NEVER cut off MC's speech!
          const isMajorTransition =
            step.actionType === "round:force" ||
            step.actionType === "round:next" ||
            step.actionType === "summary:start" ||
            step.actionType === "vcnv:end" ||
            step.actionType === "vcnv:revealAll" ||
            step.actionType === "awards:start" ||
            step.actionType === "entrance:start";

          // Tăng Tốc Q4 (final question): dramatic VTV3 spoken buffer RIGHT AFTER timer expires
          // and BEFORE revealing contestant answers (`tt:reveal`)!
          const isTangTocFinalLeadIn =
            step.actionType === "tt:reveal" &&
            s.tangToc != null &&
            s.tangToc.questions.length > 0 &&
            s.tangToc.qIdx >= s.tangToc.questions.length - 1;

          // When TTS is enabled, pace Auto-Host flexibly by real MC TTS & Contestant speech durations
          // rather than stacking rigid multi-second static floors (while strictly honoring step.minDelayMs
          // for 3D camera/animation choreography floors such as kdIntroTimer or Về Đích walk-up).
          let effectiveDelayMs = isTimerStartStep
            ? Math.max(step.minDelayMs ?? 350, step.delayMs)
            : Math.max(
                step.minDelayMs ?? 350,
                Math.round(step.delayMs * (0.78 + Math.random() * 0.44))
              );
          if (isTimerStartStep && ttsEnabled) {
            effectiveDelayMs = Math.max(
              step.minDelayMs ?? 350,
              Math.min(effectiveDelayMs, step.actionType === "kd:timer" ? 450 : 650)
            );
          }
          if (isMajorTransition && ttsEnabled) {
            effectiveDelayMs = Math.max(
              step.minDelayMs ?? 350,
              Math.min(effectiveDelayMs, 1100)
            );
          }

          if (isTangTocFinalLeadIn && s.tangToc) {
            const q4LeadKey = `tt-q4-leadin:${s.tangToc.qIdx}`;
            if (!executedKeysRef.current.has(q4LeadKey)) {
              executedKeysRef.current.add(q4LeadKey);
              const ttCurQ = s.tangToc.questions[s.tangToc.qIdx];
              const targetNorm = normalizeAnswer(ttCurQ?.answer || "");
              const subs = Object.values(s.tangToc.submissions || {});
              const hasAnyCorrect = subs.some((sub) => {
                const txt = (sub as any)?.answer ?? (sub as any)?.text ?? "";
                return txt && targetNorm && normalizeAnswer(String(txt)) === targetNorm;
              });

              // NEVER spoil answer text or announce who got it right/wrong BEFORE tt:reveal!
              // When nobody got Q4 right, keep natural suspense padding concise (reduced length).
              const q4LeadIn = hasAnyCorrect
                ? "Câu hỏi Tăng Tốc cuối cùng đã khép lại! Số điểm ở câu thứ tư này hoàn toàn có thể xoay chuyển cục diện bảng xếp hạng. Hãy cùng theo dõi phần trả lời của các thí sinh ngay sau đây!"
                : "Câu hỏi Tăng Tốc cuối cùng đã hết giờ! Hãy cùng xem câu trả lời của các thí sinh ngay sau đây!";
              emitOptionalMcLine(s, q4LeadIn, "tangToc", "ngoc_huy", true);
              if (ttsEnabled) {
                pendingMcStartUntilRef.current = Date.now() + (hasAnyCorrect ? 3000 : 2000);
                mcQuietSinceRef.current = 0;
              }
              effectiveDelayMs = ttsEnabled
                ? Math.max(effectiveDelayMs, hasAnyCorrect ? 3600 : 2500)
                : hasAnyCorrect
                ? 2000
                : 1400;
            } else {
              effectiveDelayMs = ttsEnabled ? Math.max(effectiveDelayMs, 2500) : 1400;
            }
          }

          // MC lead-in before jumping straight to Câu Hỏi Phụ on 1st-place tie
          if (step.actionType === "round:force" && step.payload?.round === "cauHoiPhu") {
            const chpLeadKey = `chp-tie-leadin:${s.roundIdx}`;
            if (!executedKeysRef.current.has(chpLeadKey)) {
              executedKeysRef.current.add(chpLeadKey);
              const tieLine =
                "Kết thúc phần thi Về Đích, hiện đang có các thí sinh cùng đạt số điểm cao nhất! Ngay bây giờ, chúng ta sẽ bước vào phần thi Câu hỏi phụ để tìm ra chủ nhân của vòng nguyệt quế!";
              emitOptionalMcLine(s, tieLine, s.currentRound || "veDich", "khanh_vy", true);
              if (ttsEnabled) {
                pendingMcStartUntilRef.current = Date.now() + 3000;
                mcQuietSinceRef.current = 0;
              }
            }
          }

          // MC closing transition speech before Score Summary after Về Đích / Câu Hỏi Phụ
          if (
            step.actionType === "summary:start" &&
            (s.currentRound === "veDich" || s.currentRound === "cauHoiPhu")
          ) {
            const closeKey = `closing-speech:${s.currentRound}:${s.roundIdx}`;
            if (!executedKeysRef.current.has(closeKey)) {
              executedKeysRef.current.add(closeKey);
              const closeLine =
                s.currentRound === "cauHoiPhu"
                  ? "Phần thi Câu hỏi phụ đã khép lại và chúng ta đã xác định được thí sinh xuất sắc nhất! Sau đây xin mời quý vị cùng nhìn lại bảng tổng kết điểm chung cuộc."
                  : "Phần thi Về Đích đã chính thức khép lại! Ngay sau đây, chúng ta hãy cùng đến với phần tổng kết điểm chung cuộc của cả bốn thí sinh.";
              emitOptionalMcLine(s, closeLine, s.currentRound, "ngoc_huy", true);
              if (ttsEnabled) {
                pendingMcStartUntilRef.current = Date.now() + 3000;
                mcQuietSinceRef.current = 0;
              }
            }
          }

          // Tăng Tốc Q1-Q3 (not Q4!): normally explain answer BEFORE revealing/grading points (~78% prob),
          // or probabilistically grade first & explain after (~22% prob).
          let isTtPreGradeExplain = false;
          let ttPreExplainWaitMs = 0;
          if (
            step.actionType === "tt:grade" &&
            s.tangToc &&
            s.tangToc.qIdx >= 0 &&
            s.tangToc.qIdx < s.tangToc.questions.length - 1
          ) {
            const curQIdx = s.tangToc.qIdx;
            const curExpText = s.tangToc.questions[curQIdx]?.explanation?.trim() || "";
            if (curExpText) {
              let expOrder = ttExpOrderRef.current.get(curQIdx);
              if (!expOrder) {
                expOrder = Math.random() < 0.78 ? "before" : "after";
                ttExpOrderRef.current.set(curQIdx, expOrder);
              }
              const expKey = `tt-exp:${curQIdx}`;
              if (expOrder === "before" && !executedKeysRef.current.has(expKey)) {
                executedKeysRef.current.add(expKey);
                isTtPreGradeExplain = true;
                const readMs = estimateReadingMs(curExpText, ttsEnabled);
                ttPreExplainWaitMs = readMs;
                effectiveDelayMs = Math.max(effectiveDelayMs, readMs + 2400);
                scheduleTtsAware(
                  () => {
                    const stExp = liveStateRef.current;
                    if (!stExp || stExp.tangToc?.phase !== "ranking" || stExp.tangToc?.qIdx !== curQIdx) {
                      executedKeysRef.current.delete(expKey);
                      return;
                    }
                    addLog(`💡 Giải thích Tăng Tốc câu ${curQIdx + 1} (trước khi chấm): ${curExpText}`);
                    broadcastSubtitle({
                      kind: "explanation",
                      roundLabel: `Giải thích Tăng Tốc câu ${curQIdx + 1}`,
                      text: curExpText,
                      ttsEnabled: Boolean(stExp.ttsSettings?.enabled),
                    });
                    emitOptionalMcLine(
                      stExp,
                      `Giải thích đáp án: ${curExpText}`,
                      "tangToc",
                      "khanh_vy",
                      true
                    );
                    if (Boolean(stExp.ttsSettings?.enabled)) {
                      pendingMcStartUntilRef.current = Date.now() + 3000;
                      mcQuietSinceRef.current = 0;
                    }
                  },
                  1100,
                  ttsEnabled,
                  12000,
                  500
                );
              }
            }
          } else if (
            step.actionType === "tt:next" &&
            s.tangToc?.phase === "graded" &&
            ttExpOrderRef.current.get(s.tangToc.qIdx) === "before"
          ) {
            // Explanation already aired before grading; only wait cleanly for score award callout
            effectiveDelayMs = Math.min(effectiveDelayMs, ttsEnabled ? 3400 : 1800);
          }

          const isKdStrictTimeout =
            step.key.startsWith("ah:kd:soloTimeout:") ||
            step.key.startsWith("ah:kd:buzzTimeout:") ||
            step.key.startsWith("ah:kd:nobuzz:");
          const isChpStrictDeadline =
            step.key.startsWith("ah:chp:answerTimeout:") ||
            step.key.startsWith("ah:chp:botStallTimeout:") ||
            step.key.startsWith("ah:chp:drawFillOrder:") ||
            step.key.startsWith("ah:chp:drawPickFallback:");
          const isEventDrivenTtsStep =
            ttsEnabled &&
            !isKdStrictTimeout &&
            !isChpStrictDeadline &&
            !isTtPreGradeExplain &&
            !allowKdOverlap &&
            step.actionType !== "vd:closeVideo";
          const strictTimeoutDelayMs = isKdStrictTimeout
            ? isContestantSpeakingRef.current
              ? 650
              : 160
            : isEventDrivenTtsStep
            ? Math.max(
                step.minDelayMs ?? 0,
                Math.min(
                  effectiveDelayMs,
                  isTimerStartStep ? 550 : isMajorTransition ? 1100 : 750
                )
              )
            : effectiveDelayMs;

          scheduleTtsAware(
            () => {
              const latest = liveStateRef.current;
              if (
                !latest ||
                !autoHostRef.current ||
                !botsMasterEnabledRef.current ||
                (step.actionType === "vd:startQuestion" && Date.now() < pendingVdHopeStarUntilRef.current)
              ) {
                executedKeysRef.current.delete(step.key);
                return;
              }
              // Re-validate against latest live state so manual Host actions are never overridden!
              const recheck = planNextAutoHostAction(
                latest,
                botSeatIds,
                Date.now(),
                completedSummaryRoundsRef.current
              );
              if (!recheck.step || recheck.step.key !== step.key) {
                executedKeysRef.current.delete(step.key);
                return;
              }
              if (step.markSummaryRound) {
                completedSummaryRoundsRef.current.add(step.markSummaryRound);
              }
              addLog(`🎬 Auto-Host: ${step.statusText}`);
              dispatchedAutoHostRef.current = {
                key: step.key,
                dispatchedAt: Date.now(),
                retries: dispatchedAutoHostRef.current?.key === step.key ? dispatchedAutoHostRef.current.retries : 0,
              };
              if (
                step.actionType === "tt:reveal" ||
                step.actionType === "tt:grade" ||
                step.actionType === "vcnv:revealAll" ||
                step.actionType === "vcnv:end" ||
                step.actionType === "round:finish" ||
                step.actionType === "kd:next" ||
                step.actionType === "tt:next" ||
                step.actionType === "vd:closeSteal" ||
                step.actionType === "vd:finishTurn" ||
                step.actionType === "vd:nextSeat" ||
                (step.actionType === "tt:timer" && s.tangToc?.qIdx === 3)
              ) {
                // Hold Auto-Host until DisplayScreen emits "preparing"/"speaking" and finishes MC speech
                pendingMcStartUntilRef.current =
                  step.actionType === "kd:next" && step.key.startsWith("ah:kd:reveal:")
                    ? Date.now() + 1800
                    : Date.now() + 3000;
                mcQuietSinceRef.current = 0;
              }
              if (step.key.startsWith("ah:chp:answerTimeout:")) {
                const curChp = latest.cauHoiPhu;
                const remainingCount = curChp
                  ? curChp.tied.filter((sid) => !curChp.buzzedThisQuestion.includes(sid)).length
                  : 0;
                if (remainingCount > 0) {
                  emitOptionalMcLine(
                    latest,
                    "Đã quá 5 giây nhưng chưa có câu trả lời! Cơ hội nhường lại cho thí sinh còn lại!",
                    "cauHoiPhu",
                    "ngoc_huy",
                    true
                  );
                }
              }
              sendOlympiaAction(step.actionType, step.payload);
            },
            strictTimeoutDelayMs,
            allowKdOverlap || isKdStrictTimeout || isChpStrictDeadline ? false : ttsEnabled,
            step.actionType === "vcnv:clearBells"
              ? 4200
              : step.key.startsWith("ah:kd:nextSeg:") || step.key.startsWith("ah:kd:start:")
              ? 8000
              : step.key.startsWith("ah:kd:nextAfterResult:") && kdIsTurnEnd
              ? 24000
              : isTtPreGradeExplain
              ? Math.max(20000, ttPreExplainWaitMs + 7500)
              : isMajorTransition
              ? 36000
              : isTangTocFinalLeadIn
              ? 24000
              : 24000,
            step.actionType === "vcnv:clearBells"
              ? 350
              : step.key.startsWith("ah:kd:nextAfterResult:") && kdIsTurnEnd
              ? 1500
              : isMajorTransition
              ? s.currentRound === "vcnv" && step.actionType === "summary:start"
                ? 2200
                : 1650
              : isTimerStartStep
              ? 150
              : step.actionType === "tt:grade"
              ? 1500
              : 650
          );
        }
      } else {
        setAutoHostStatus("");
        setWaitingForHuman(false);
      }

      if (s.stage !== "playing" || activeProfiles.length === 0) return;

      const bySeat = new Map<number, OlympiaBotProfile>(
        activeProfiles.map((p) => [p.seatId, p])
      );
      const leaderScore = Math.max(0, ...s.seats.map((seat) => seat.score));
      const pool = collectAnswerPool(s);
      const getSeatName = (seatId: number) => s.seats[seatId]?.name || `TS${seatId + 1}`;
      const getSeatScore = (seatId: number) => s.seats[seatId]?.score ?? 0;

      const evalMental = (
        profile: OlympiaBotProfile,
        extra?: { isHopeStar?: boolean; isCauHoiPhu?: boolean; isStealAttempt?: boolean }
      ) => {
        const prev = mentalStatesRef.current[profile.seatId] ?? createInitialMentalState();
        const evaluated = evaluateBotMentalState(profile, prev, {
          round: s.currentRound,
          seatScore: getSeatScore(profile.seatId),
          leaderScore,
          ...extra,
        });
        if (evaluated.mental.mood !== prev.mood) {
          setMentalStates((curr) => ({ ...curr, [profile.seatId]: evaluated.mental }));
        }
        return evaluated;
      };

      const waitForContestantSpeechDone = (
        speechId: string,
        onDone: () => void,
        postBeatMs = 220,
        maxFallbackMs = 12000
      ) => {
        let fired = false;
        const trigger = () => {
          if (fired) return;
          fired = true;
          pendingSpeechDoneRef.current.delete(speechId);
          if (pendingSpeechDoneRef.current.size === 0) {
            isContestantSpeakingRef.current = false;
            contestantSpeakingSinceRef.current = 0;
            expectedContestantSpeechUntilRef.current = 0;
          }
          schedule(onDone, postBeatMs);
        };
        pendingSpeechDoneRef.current.set(speechId, trigger);
        schedule(trigger, maxFallbackMs);
      };

      const round = s.currentRound;
      const passedDomains = (s.transcript ?? [])
        .filter((e) => e.entryKind === "question" && (e.questionText || e.subject))
        .map((e) => classifyQuestionDomain(e.subject, e.questionText || ""))
        .slice(-16);

      const buildOpponentsFor = (
        mySeatId: number,
        isEligible: (seatId: number) => boolean
      ) =>
        Array.from({ length: s.seatCount || 4 }, (_, seatId) => seatId)
          .filter((seatId) => seatId !== mySeatId)
          .map((seatId) => {
            const prof = bySeat.get(seatId);
            return {
              seatId,
              score: getSeatScore(seatId),
              playstyle: prof?.playstyle,
              knowledge: prof?.knowledge,
              eligibleToAnswer: isEligible(seatId),
            };
          });

      const getVisibleSubject = (subj?: string | null): string | undefined => {
        if (!subj) return undefined;
        const shown =
          round === "khoiDong"
            ? Boolean(s.showSubject ?? s.khoiDong?.showSubject)
            : round === "veDich"
            ? Boolean(s.showSubject)
            : false;
        return shown ? subj : undefined;
      };
      const recordUsedMatchGuess = (guess?: string | null) => {
        const n = normalizeAnswer(String(guess ?? ""));
        if (!n) return;
        if (usedMatchGuessesRef.current.has(n)) return;
        if (usedMatchGuessesRef.current.size >= 500) {
          const oldest = usedMatchGuessesRef.current.values().next().value;
          if (oldest) usedMatchGuessesRef.current.delete(oldest);
        }
        usedMatchGuessesRef.current.add(n);
      };
      // Seed usedMatchGuessesRef with prior completed questions' answers from transcript & opened VCNV rows
      // so bots never repeat an earlier question's answer onto a new unrelated question.
      for (const entry of s.transcript ?? []) {
        if (entry.entryKind === "question" && entry.correctAnswer) {
          recordUsedMatchGuess(entry.correctAnswer);
        }
      }
      if (s.vcnv?.rows) {
        for (const r of s.vcnv.rows) {
          if (r.opened && r.answer) {
            recordUsedMatchGuess(r.answer);
          }
        }
      }
      const buildMatchLookahead = (mySeatId: number) => {
        const vdState = s.veDich;
        const vdOrder = vdState?.order ?? [];
        const totalTurns = vdOrder.length || s.seatCount || 4;
        const defaultVdPkgLen = s.rulesetId === "O13" || s.rulesetId === "O14" ? 4 : 3;
        const standings = Array.from({ length: s.seatCount || 4 }, (_, seatId) => {
          const prof = bySeat.get(seatId);
          let finishedVeDich = false;
          let remainingVeDichQuestions = defaultVdPkgLen;
          if (vdState) {
            const turnPos = vdOrder.indexOf(seatId);
            if (turnPos >= 0) {
              if (turnPos < vdState.turnIdx) {
                finishedVeDich = true;
                remainingVeDichQuestions = 0;
              } else if (turnPos === vdState.turnIdx) {
                const activePkgLen = vdState.packages?.[seatId]?.length || defaultVdPkgLen;
                if (vdState.phase === "seatDone") {
                  finishedVeDich = true;
                  remainingVeDichQuestions = 0;
                } else {
                  const answeredCount = Math.max(0, vdState.qIdx + (vdState.phase === "result" ? 1 : 0));
                  remainingVeDichQuestions = Math.max(0, activePkgLen - answeredCount);
                  if (remainingVeDichQuestions === 0) finishedVeDich = true;
                }
              } else {
                // Unrevealed future seats: strictly use ruleset default length, never peek hidden packages
                remainingVeDichQuestions = defaultVdPkgLen;
              }
            }
          }
          return {
            seatId,
            score: getSeatScore(seatId),
            knowledge: prof?.knowledge,
            remainingVeDichQuestions,
            hopeStarUsed: Boolean(vdState?.hopeStarUsed?.includes(seatId)),
            finishedVeDich,
          };
        });
        const myTurnPos = vdOrder.indexOf(mySeatId);
        const remainingTurnsAfterMe =
          myTurnPos >= 0 ? Math.max(0, totalTurns - 1 - myTurnPos) : undefined;
        const vcnvOpened = s.vcnv ? s.vcnv.rows.filter((r) => r.opened).length : 0;
        const vcnvRs = RULESETS[s.rulesetId] ?? RULESETS.O26;
        const curCnvPts = s.vcnv ? cnvPointsFor(vcnvRs, Math.max(0, vcnvOpened)) : undefined;
        const nextCnvPts = s.vcnv ? cnvPointsFor(vcnvRs, Math.min(4, vcnvOpened + 1)) : undefined;
        const kdCurSeg = s.khoiDong?.segments?.[s.khoiDong.segIdx];
        const remainingSharedQuestions =
          round === "khoiDong" && kdCurSeg && s.khoiDong
            ? Math.max(0, kdCurSeg.questions - Math.max(0, s.khoiDong.qIdx))
            : undefined;
        const selfStanding = standings.find((e) => e.seatId === mySeatId);
        return {
          round: s.currentRound,
          seatId: mySeatId,
          seatScore: getSeatScore(mySeatId),
          leaderScore,
          standings,
          rulesetId: s.rulesetId,
          o22Quarter: (s.o22Quarter ?? 1) as O22Quarter,
          remainingTurnsAfterMe,
          remainingOwnVeDichQuestions: selfStanding?.remainingVeDichQuestions,
          remainingSharedQuestions,
          vcnvCurrentCnvPoints: curCnvPts,
          vcnvNextCnvPoints: nextCnvPts,
          vcnvRemainingRows: s.vcnv ? Math.max(0, 4 - vcnvOpened) : undefined,
        };
      };

      // ── 3A. KHỞI ĐỘNG ─────────────────────────────────────────────────────
      if (round === "khoiDong" && s.khoiDong) {
        const kd = s.khoiDong;
        const seg = kd.segments[kd.segIdx];
        const cur = kd.current;

        if (kd.phase === "question" && kd.questionRevealed && cur && seg) {
          const domain = classifyQuestionDomain(getVisibleSubject(cur.subject), cur.q);

          if (seg.kind === "solo" && typeof seg.seat === "number") {
            const bot = bySeat.get(seg.seat);
            const key = `kd-solo:${kd.segIdx}:${kd.qIdx}:${cur.q}`;
            // In O23-O27 Solo with Auto-Host ON, wait until Auto-Host presses TÍNH GIỜ (kd:timer) after MC finishes reading
            const waitSoloTimerStart = !kd.globalTimer && autoHostRef.current && kd.timer?.startedAt == null;
            if (bot && !waitSoloTimerStart && !executedKeysRef.current.has(key)) {
              executedKeysRef.current.add(key);
              const mentalEval = evalMental(bot);
              const isRapidTimed = Boolean(kd.globalTimer); // O13-O21 60s personal clock
              const kdReading = computeBotReadingDelayMs({
                questionText: cur.q,
                speed: bot.speed,
                boldness: bot.boldness,
                composure: bot.composure,
                playstyle: bot.playstyle,
                mood: mentalEval.mental.mood,
                isRapidTimed,
                isO22: false,
              });
              const cachedNow = getCachedBotIntel(
                cur.q,
                "khoiDong",
                undefined,
                bot.seatId,
                bot.playstyle,
                bot.tier
              );
              const fetchStartAt = Date.now();
              void (async () => {
                let resolvedIntel: CachedBotIntel | null = cachedNow;
                if (!resolvedIntel && !isBotLlmUnavailable()) {
                  try {
                    const liveRes = await Promise.race([
                      fetchBotIntelForSeat({
                        questionText: cur.q,
                        visibleSubject: getVisibleSubject(cur.subject),
                        subject: cur.subject,
                        round: "khoiDong",
                        seatId: bot.seatId,
                        tier: bot.tier,
                        playstyle: bot.playstyle,
                        knowledge: bot.knowledge,
                        boldness: bot.boldness,
                        composure: bot.composure,
                        mood: mentalEval.mental.mood,
                        domain,
                        isSkimmingRush: kdReading.isSkimmingRush,
                        mediaUrl: cur.media ?? undefined,
                        mediaKind: inferMediaKindFromUrl(cur.media) ?? undefined,
                      }),
                      new Promise<null>((resolve) => setTimeout(() => resolve(null), 2800)),
                    ]);
                    if (liveRes && !liveRes.fallback) {
                      resolvedIntel = liveRes;
                    }
                  } catch {
                    // ignore timeout
                  }
                  if (!resolvedIntel) {
                    resolvedIntel = getCachedBotIntel(
                      cur.q,
                      "khoiDong",
                      undefined,
                      bot.seatId,
                      bot.playstyle,
                      bot.tier
                    );
                  }
                }
                const stAfterFetch = liveStateRef.current;
                if (!stAfterFetch?.khoiDong || stAfterFetch.khoiDong.phase !== "question" || stAfterFetch.khoiDong.qIdx !== kd.qIdx) {
                  return;
                }
                // Only use local bounded-memory fallback when LLM genuinely failed/timed out (resolvedIntel === null),
                // NEVER override a real Gemini response (even if Gemini legitimately chose shouldPass: true).
                const offlineSim =
                  !resolvedIntel
                    ? computeOfflineNoKeyFallback({
                        bot,
                        mentalEval,
                        domain,
                        questionText: cur.q,
                        officialAnswer: cur.a,
                        isO22: false,
                        isSkimmingRush: kdReading.isSkimmingRush,
                      })
                    : null;
                const kdDiff = estimateQuestionDifficulty({
                  questionText: cur.q,
                  round: "khoiDong",
                  overrideTier: resolvedIntel?.tier,
                });
                const effectiveCand =
                  resolvedIntel?.candidateAnswer && !resolvedIntel.shouldPass
                    ? resolvedIntel.candidateAnswer
                    : offlineSim?.candidateAnswer ?? null;
                const hasBlindCandidate = Boolean(effectiveCand);
                const blindConf =
                  resolvedIntel?.confidence ?? offlineSim?.confidence ?? (hasBlindCandidate ? 0.65 : 0.22);
                const cautiousNoIdea =
                  !hasBlindCandidate &&
                  kdDiff.tier !== "trivial" &&
                  kdDiff.tier !== "easy" &&
                  bot.boldness < 55 &&
                  mentalEval.mental.mood !== "hyped";
                const staySilentTimeout =
                  cautiousNoIdea && !isRapidTimed && Math.random() < 0.16;
                if (staySilentTimeout) return;
                const remainingClockMs =
                  kd.globalTimer?.startedAt != null
                    ? Math.max(0, kd.globalTimer.remainingMs - (Date.now() - kd.globalTimer.startedAt))
                    : kd.globalTimer?.remainingMs;
                const rapidPlan = isRapidTimed
                  ? planRapidKhoiDongTiming({
                      profile: bot,
                      mentalEval,
                      domain,
                      isCorrect: hasBlindCandidate,
                      rulesetId: s.rulesetId,
                      questionLength: cur.q?.length ?? 60,
                      remainingClockMs,
                    })
                  : null;
                const liveTimerRemMs =
                  !isRapidTimed && kd.timer?.startedAt != null
                    ? Math.max(0, kd.timer.remainingMs - (Date.now() - kd.timer.startedAt))
                    : !isRapidTimed
                    ? kd.timer?.remainingMs ?? 5000
                    : undefined;
                const oralEval = evaluateOralConfidenceAndTiming({
                  profile: bot,
                  mentalEval,
                  isCorrect: hasBlindCandidate,
                  prob: blindConf,
                  questionLength: cur.q?.length ?? 60,
                  round: "khoiDong",
                  rapidFire: isRapidTimed,
                  maxBudgetMs:
                    liveTimerRemMs != null
                      ? Math.max(350, Math.min(3500, liveTimerRemMs - 700))
                      : undefined,
                });
                const rulesetSkipRate = getRulesetSkipProbabilityFactor(s.rulesetId);
                const rawSpoken = hasBlindCandidate
                  ? effectiveCand!
                  : cautiousNoIdea || rapidPlan?.quickSkip
                  ? "Bỏ qua ạ!"
                  : generateBlindContestantGuess({
                      domain,
                      mode: "oral",
                      questionText: cur.q,
                      visibleSubject: getVisibleSubject(cur.subject),
                      pool,
                      rulesetId: s.rulesetId,
                      difficultyTier: kdDiff.tier,
                      aiDistractors: resolvedIntel?.wrongGuesses,
                      skipChance: isRapidTimed ? Math.min(0.65, rulesetSkipRate) : rulesetSkipRate,
                      allowSkip: Math.random() < (isRapidTimed ? Math.max(0.3, rulesetSkipRate) : rulesetSkipRate * 1.4),
                      forbiddenAnswers: Array.from(usedMatchGuessesRef.current),
                    });
                const spokeSkip = !rawSpoken.trim() || /(?:bỏ qua|nhường|em chịu)/i.test(rawSpoken);
                const spoken = formatNaturalSpokenAnswer({
                  rawAnswer: rawSpoken,
                  isCorrect: hasBlindCandidate,
                  mood: mentalEval.mental.mood,
                  rapidFire: true,
                  hesitant: !hasBlindCandidate || rapidPlan?.hesitant,
                  confidence: oralEval.confidence,
                  round: "khoiDong",
                });
                const elapsedFetchMs = Date.now() - fetchStartAt;
                const timerRunningNow = !isRapidTimed && kd.timer?.startedAt != null;
                const rawDelayMs = isRapidTimed
                  ? Math.max(420, Math.min(2600, kdReading.readingMs))
                  : Math.min(
                      Math.max(kdReading.readingMs, oralEval.onsetDelayMs),
                      timerRunningNow && liveTimerRemMs != null
                        ? Math.max(160, liveTimerRemMs - 750)
                        : 3500
                    );
                const delayMs = Math.max(120, rawDelayMs - elapsedFetchMs);
                const shouldWaitMc = timerRunningNow
                  ? false
                  : rapidPlan
                  ? rapidPlan.waitForMc && ttsEnabled
                  : ttsEnabled;
                const waitFallbackMs = isRapidTimed
                  ? 3200
                  : liveTimerRemMs != null
                  ? Math.max(2800, Math.min(4800, liveTimerRemMs - delayMs + 1600))
                  : 3600;

                const isO13GlobalTimeUp = (stCheck: OlympiaState | null): boolean => {
                  const gKd = stCheck?.khoiDong;
                  if (!stCheck || !gKd?.globalTimer) return false;
                  if (!/^O(1[3-9]|2[01])$/.test(stCheck.rulesetId)) return false;
                  const gt = gKd.globalTimer;
                  return gt.remainingMs <= 0 || (gt.startedAt != null && Date.now() - gt.startedAt >= gt.remainingMs);
                };

                const matchTierForJudge = inferMatchTierFromBotTiers(activeProfiles.map((p) => p.tier));
                scheduleTtsAware(
                  () => {
                    const latestState = liveStateRef.current;
                    const latestKd = latestState?.khoiDong;
                    if (!latestState || !latestKd || latestKd.phase !== "question" || latestKd.qIdx !== kd.qIdx) return;
                    smoothStopOlympiaTTS(15, 90, { onlySegments: ["question"] });
                    const answeredBeforeTimeout = !isO13GlobalTimeUp(latestState);
                    const quickLocalMatch =
                      answeredBeforeTimeout &&
                      !spokeSkip &&
                      isBlindAnswerCorrect(
                        rawSpoken,
                        cur.a,
                        (cur as { acceptedAnswers?: string[] }).acceptedAnswers
                      );
                    const moodMeta = BOT_MOOD_META[mentalEval.mental.mood];
                    addLog(
                      `🤖 ${getSeatName(bot.seatId)} [${moodMeta.icon} ${moodMeta.label}${oralEval.loudShout ? " 🔊Tự tin" : ""}] trả lời KĐ: "${spoken}"${
                        answeredBeforeTimeout ? "" : " ⏱️ (sau 60s)"
                      }`
                    );
                    const spId = speakContestantAnswer(
                      latestState,
                      bot.seatId,
                      "khoiDong",
                      "Khởi Động",
                      spoken,
                      quickLocalMatch,
                      mentalEval.mental.mood,
                      true,
                      false,
                      { confidence: oralEval.confidence, loudShout: oralEval.loudShout }
                    );
                    setLatestBotSpeech({
                      id: `${key}-${Date.now()}`,
                      seatId: bot.seatId,
                      seatName: getSeatName(bot.seatId),
                      roundLabel: "Khởi Động",
                      spokenAnswer: spoken,
                      correctAnswer: cur.a,
                      isCorrect: quickLocalMatch,
                      mood: mentalEval.mental.mood,
                      autoGraded: autoJudge,
                      correctAction: { type: "kd:correct" },
                      wrongAction: { type: "kd:wrong" },
                      timestamp: Date.now(),
                    });
                    if (autoJudgeRef.current) {
                      waitForContestantSpeechDone(
                        spId,
                        () => {
                          void (async () => {
                            const judgeRes = answeredBeforeTimeout
                              ? await judgeContestantAnswer({
                                  questionText: cur.q,
                                  officialAnswer: cur.a,
                                  acceptedAnswers: (cur as { acceptedAnswers?: string[] }).acceptedAnswers,
                                  contestantAnswer: rawSpoken,
                                  round: "khoiDong",
                                  matchTier: matchTierForJudge,
                                  enableSemanticAi: !isRapidTimed || (remainingClockMs ?? 60000) >= 1500,
                                })
                              : { isCorrect: false, reason: "Trả lời sau khi hết 60s", matchTier: matchTierForJudge, source: "fast_path" as const };
                            const stEnd = liveStateRef.current;
                            const checkKd = stEnd?.khoiDong;
                            if (!checkKd || checkKd.phase !== "question" || checkKd.qIdx !== kd.qIdx) return;
                            if (!judgeRes.isCorrect && rawSpoken.trim() && !spokeSkip) {
                              recordUsedMatchGuess(rawSpoken);
                            }
                            const judgeNote =
                              judgeRes.source === "ai_judge" ? ` (⚖️ Ban Cố Vấn ${judgeRes.matchTier}: ${judgeRes.reason})` : "";
                            addLog(`${judgeRes.isCorrect ? "✅" : "❌"} Chấm KĐ ${getSeatName(bot.seatId)}: ${judgeRes.isCorrect ? "ĐÚNG" : "SAI"}${judgeNote}`);
                            sendOlympiaAction(judgeRes.isCorrect ? "kd:correct" : "kd:wrong");
                          })();
                        },
                        isRapidTimed ? 60 : 180,
                        waitFallbackMs
                      );
                    }
                  },
                  delayMs,
                  shouldWaitMc,
                  5200,
                  isRapidTimed ? 120 : 280
                );
              })();
            }
          } else {
            // Shared / Turn Khởi Động
            if (kd.buzzedSeat == null) {
              const key = `kd-shared-buzz:${kd.segIdx}:${kd.qIdx}:${kd.buzzUnlockAt ?? 0}`;
              if (!executedKeysRef.current.has(key)) {
                executedKeysRef.current.add(key);
                const eligibleBots = activeProfiles.filter((b) => !kd.lockedSeats?.includes(b.seatId));
                const isO22Rapid = Boolean(kd.globalTimer);
                const batchStartAt = Date.now();
                void (async () => {
                  // Fetch independent per-seat blind LLM reasoning IN PARALLEL during the 2s/5s buzzer lock
                  const missingReqs: BlindBotIntelRequest[] = [];
                  for (const b of eligibleBots) {
                    const cached = getCachedBotIntel(cur.q, "khoiDong", undefined, b.seatId, b.playstyle, b.tier);
                    if (!cached && !isBotLlmUnavailable()) {
                      const bm = evalMental(b);
                      const rp = computeBotReadingDelayMs({
                        questionText: cur.q,
                        speed: b.speed,
                        boldness: b.boldness,
                        composure: b.composure,
                        playstyle: b.playstyle,
                        mood: bm.mental.mood,
                        isRapidTimed: true,
                        isO22: isO22Rapid,
                      });
                      missingReqs.push({
                        questionText: cur.q,
                        visibleSubject: getVisibleSubject(cur.subject) ?? undefined,
                        subject: cur.subject,
                        round: "khoiDong",
                        seatId: b.seatId,
                        tier: b.tier,
                        playstyle: b.playstyle,
                        knowledge: b.knowledge,
                        boldness: b.boldness,
                        composure: b.composure,
                        mood: bm.mental.mood,
                        domain,
                        isSkimmingRush: rp.isSkimmingRush,
                        mediaUrl: cur.media ?? undefined,
                        mediaKind: inferMediaKindFromUrl(cur.media) ?? undefined,
                      });
                    }
                  }
                  if (missingReqs.length > 0) {
                    const initialUnlockWaitMs = kd.buzzUnlockAt
                      ? Math.max(0, kd.buzzUnlockAt - Date.now())
                      : 0;
                    const batchRaceTimeoutMs = Math.max(2800, Math.min(3800, initialUnlockWaitMs + 700));
                    try {
                      await Promise.race([
                        fetchBotIntelBatchForSeats(missingReqs, { useBatchEndpoint: true }),
                        new Promise<null>((resolve) => setTimeout(() => resolve(null), batchRaceTimeoutMs)),
                      ]);
                    } catch {
                      // ignore timeout
                    }
                  }
                  const stNow = liveStateRef.current;
                  const kdNow = stNow?.khoiDong;
                  if (!kdNow || kdNow.phase !== "question" || kdNow.qIdx !== kd.qIdx || kdNow.buzzedSeat != null) {
                    return;
                  }
                  const waitUntilUnlockMs = kdNow.buzzUnlockAt
                    ? Math.max(0, kdNow.buzzUnlockAt - Date.now())
                    : 0;
                  const fetchElapsedMs = Date.now() - batchStartAt;

                  for (const bot of eligibleBots) {
                    const mentalEval = evalMental(bot);
                    const isOpponentDominating = leaderScore - getSeatScore(bot.seatId) >= 50;
                    const cachedBuzzIntel = getCachedBotIntel(
                      cur.q,
                      "khoiDong",
                      undefined,
                      bot.seatId,
                      bot.playstyle,
                      bot.tier
                    );
                    // Only fallback when LLM genuinely timed out/unavailable (cachedBuzzIntel === null),
                    // NEVER override an actual Gemini response.
                    const offlineSim =
                      !cachedBuzzIntel
                        ? computeOfflineNoKeyFallback({
                            bot,
                            mentalEval,
                            domain,
                            questionText: cur.q,
                            officialAnswer: cur.a,
                            isO22: isO22Rapid,
                          })
                        : null;
                    const decision = planBlindBotBuzzDecision({
                      profile: bot,
                      mentalEval,
                      questionText: cur.q,
                      domain,
                      maxWindowMs: 2800,
                      questionPoints: 10,
                      seatScore: getSeatScore(bot.seatId),
                      opponents: buildOpponentsFor(
                        bot.seatId,
                        (sid) => !kd.lockedSeats?.includes(sid)
                      ),
                      isOpponentDominating,
                      lookahead: buildMatchLookahead(bot.seatId),
                      rulesetId: s.rulesetId,
                      visibleSubject: getVisibleSubject(cur.subject),
                      aiCandidateAnswer: cachedBuzzIntel?.candidateAnswer ?? offlineSim?.candidateAnswer,
                      aiDistractors: cachedBuzzIntel?.wrongGuesses,
                      aiConfidence: cachedBuzzIntel?.confidence ?? offlineSim?.confidence,
                      aiShouldPass: cachedBuzzIntel ? cachedBuzzIntel.shouldPass : offlineSim?.shouldPass,
                      pool,
                    });
                    if (!decision.shouldBuzz) continue;

                    intendedBuzzAnswersRef.current.set(`kd-shared-ans:${kd.segIdx}:${kd.qIdx}:${bot.seatId}`, {
                      spokenAnswer: decision.spokenAnswer,
                      confidence: decision.confidence,
                      buzzAt: Date.now(),
                    });

                    const ttsBump = !isO22Rapid && ttsEnabled ? Math.round((1 - bot.speed / 100) * 350) : 0;
                    const remReadMs = Math.max(0, decision.readingMs + ttsBump - fetchElapsedMs);
                    const isEagerSpammer =
                      waitUntilUnlockMs > 0 &&
                      remReadMs <= waitUntilUnlockMs + 180 &&
                      (decision.confidence >= 0.62 || bot.boldness >= 75);
                    const spamStartMs = isEagerSpammer
                      ? Math.max(50, waitUntilUnlockMs - 340 + Math.round(Math.random() * 160))
                      : Math.max(waitUntilUnlockMs + 120, Math.max(80, decision.delayMs + ttsBump - fetchElapsedMs));
                    scheduleOrganicBuzzerSpam({
                      startDelayMs: spamStartMs,
                      speed: bot.speed,
                      mood: mentalEval.mental.mood,
                      maxTaps: isEagerSpammer ? 7 : 2,
                      isStillOpen: () => {
                        const latestKd = liveStateRef.current?.khoiDong;
                        return Boolean(
                          latestKd &&
                            latestKd.phase === "question" &&
                            latestKd.qIdx === kd.qIdx &&
                            latestKd.buzzedSeat == null
                        );
                      },
                      onTap: () => {
                        const recKey = `kd-shared-ans:${kd.segIdx}:${kd.qIdx}:${bot.seatId}`;
                        const rec = intendedBuzzAnswersRef.current.get(recKey);
                        if (rec) rec.buzzAt = Date.now();
                        emitBot({ kind: "buzz", seatId: bot.seatId });
                      },
                    });
                  }
                })();
              }
            } else {
              const bot = bySeat.get(kd.buzzedSeat);
              const key = `kd-shared-ans:${kd.segIdx}:${kd.qIdx}:${kd.buzzedSeat}`;
              if (bot && !executedKeysRef.current.has(key)) {
                executedKeysRef.current.add(key);
                prefetchBotIntel({
                  questionText: cur.q,
                  subject: cur.subject,
                  round: "khoiDong",
                  seatId: bot.seatId,
                  playstyle: bot.playstyle,
                });
                const cachedSharedIntel = getCachedBotIntel(
                  cur.q,
                  "khoiDong",
                  undefined,
                  bot.seatId,
                  bot.playstyle,
                  bot.tier
                );
                const mentalEval = evalMental(bot);
                const kdSharedDiff = estimateQuestionDifficulty({
                  questionText: cur.q,
                  round: "khoiDong",
                  overrideTier: cachedSharedIntel?.tier,
                });
                const intended = intendedBuzzAnswersRef.current.get(key);
                const isO22Rapid = Boolean(kd.globalTimer);
                const hasBlindCand = Boolean(
                  cachedSharedIntel?.candidateAnswer && !cachedSharedIntel.shouldPass
                );
                const blindConf = intended?.confidence ?? cachedSharedIntel?.confidence ?? (hasBlindCand ? 0.64 : 0.35);
                // 100% BLIND ANSWER: NEVER reads cur.a from Host Console!
                const rawSpoken =
                  intended && intended.spokenAnswer.trim()
                    ? intended.spokenAnswer
                    : hasBlindCand
                    ? cachedSharedIntel!.candidateAnswer!
                    : generateBlindContestantGuess({
                        domain,
                        mode: "oral",
                        questionText: cur.q,
                        visibleSubject: getVisibleSubject(cur.subject),
                        pool,
                        rulesetId: s.rulesetId,
                        difficultyTier: kdSharedDiff.tier,
                        aiDistractors: cachedSharedIntel?.wrongGuesses,
                        forceConcreteGuess: true,
                        allowSkip: false,
                        forbiddenAnswers: Array.from(usedMatchGuessesRef.current),
                      });
                const quickSharedMatch = isBlindAnswerCorrect(
                  rawSpoken,
                  cur.a,
                  (cur as { acceptedAnswers?: string[] }).acceptedAnswers
                );
                const kdHoldRemMs = kd.buzzHoldUntil
                  ? Math.max(0, kd.buzzHoldUntil - Date.now())
                  : 0;
                const elapsedSinceBuzz = intended ? Math.max(0, Date.now() - intended.buzzAt) : 0;
                const rem3sBudget = Math.max(600, 3000 - elapsedSinceBuzz);
                const oralEval = evaluateOralConfidenceAndTiming({
                  profile: bot,
                  mentalEval,
                  isCorrect: blindConf >= 0.55,
                  prob: blindConf,
                  questionLength: cur.q?.length ?? 60,
                  round: "khoiDong",
                  rapidFire: isO22Rapid,
                  maxBudgetMs: Math.min(isO22Rapid ? 1200 : 1600, Math.max(350, rem3sBudget - 950)),
                });
                const spoken = formatNaturalSpokenAnswer({
                  rawAnswer: rawSpoken,
                  isCorrect: blindConf >= 0.55,
                  mood: mentalEval.mental.mood,
                  rapidFire: true,
                  hesitant: blindConf < 0.48 && oralEval.tier === "hesitant",
                  confidence: oralEval.confidence,
                  round: "khoiDong",
                });
                const answerDelayMs = Math.min(
                  1850,
                  Math.max(
                    oralEval.onsetDelayMs,
                    kdHoldRemMs > 0 ? kdHoldRemMs + (isO22Rapid ? 120 : 180) : 0
                  )
                );
                const speechFallbackCapMs = Math.max(
                  2800,
                  Math.min(4800, rem3sBudget - answerDelayMs + 1600)
                );
                const matchTierForJudge = inferMatchTierFromBotTiers(activeProfiles.map((p) => p.tier));

                scheduleTtsAware(
                  () => {
                    const latestState = liveStateRef.current;
                    const latestKd = latestState?.khoiDong;
                    if (!latestState || !latestKd || latestKd.buzzedSeat !== bot.seatId || latestKd.qIdx !== kd.qIdx) return;
                    const moodMeta = BOT_MOOD_META[mentalEval.mental.mood];
                    addLog(
                      `🔔🤖 ${getSeatName(bot.seatId)} [${moodMeta.icon} ${moodMeta.label}${oralEval.loudShout ? " 🔊Tự tin" : ""}] bấm chuông & trả lời: "${spoken}"`
                    );
                    const spId = speakContestantAnswer(
                      latestState,
                      bot.seatId,
                      "khoiDong",
                      "Khởi Động Chung",
                      spoken,
                      quickSharedMatch,
                      mentalEval.mental.mood,
                      true,
                      false,
                      { confidence: oralEval.confidence, loudShout: oralEval.loudShout }
                    );
                    setLatestBotSpeech({
                      id: `${key}-${Date.now()}`,
                      seatId: bot.seatId,
                      seatName: getSeatName(bot.seatId),
                      roundLabel: "Khởi Động Chung",
                      spokenAnswer: spoken,
                      correctAnswer: cur.a,
                      isCorrect: quickSharedMatch,
                      mood: mentalEval.mental.mood,
                      autoGraded: autoJudgeRef.current,
                      correctAction: { type: "kd:correct" },
                      wrongAction: { type: "kd:wrong" },
                      timestamp: Date.now(),
                    });
                    if (autoJudgeRef.current) {
                      waitForContestantSpeechDone(
                        spId,
                        () => {
                          void (async () => {
                            const judgeRes = await judgeContestantAnswer({
                              questionText: cur.q,
                              officialAnswer: cur.a,
                              acceptedAnswers: (cur as { acceptedAnswers?: string[] }).acceptedAnswers,
                              contestantAnswer: rawSpoken,
                              round: "khoiDong",
                              matchTier: matchTierForJudge,
                              enableSemanticAi: true,
                            });
                            const checkKd = liveStateRef.current?.khoiDong;
                            if (!checkKd || checkKd.buzzedSeat !== bot.seatId || checkKd.qIdx !== kd.qIdx) return;
                            if (!judgeRes.isCorrect && rawSpoken.trim()) {
                              recordUsedMatchGuess(rawSpoken);
                            }
                            const judgeNote =
                              judgeRes.source === "ai_judge" ? ` (⚖️ Ban Cố Vấn ${judgeRes.matchTier}: ${judgeRes.reason})` : "";
                            addLog(`${judgeRes.isCorrect ? "✅" : "❌"} Chấm KĐ Chung ${getSeatName(bot.seatId)}: ${judgeRes.isCorrect ? "ĐÚNG" : "SAI"}${judgeNote}`);
                            sendOlympiaAction(judgeRes.isCorrect ? "kd:correct" : "kd:wrong");
                          })();
                        },
                        isO22Rapid ? 60 : 150,
                        speechFallbackCapMs
                      );
                    }
                  },
                  answerDelayMs,
                  false,
                  2600,
                  120
                );
              }
            }
          }
        }
      }

      // ── 3B. VƯỢT CHƯỚNG NGẠI VẬT ──────────────────────────────────────────
      if (round === "vcnv" && s.vcnv) {
        const v = s.vcnv;
        const hasVcnvBells = Boolean(v.bells && v.bells.length > 0);
        const hasPendingCnvBell = Boolean(
          v.bells?.some((b) => !(b as any).judgedWrong) || s.pendingCnvWin
        );

        // Bot auto-selects horizontal row when it's Bot's turn, tile reveal settled & no CNV bell is pending
        const hasUnflippedOpenedRow = v.rows.some((r, idx) => r.opened && !v.piecesRevealed[idx]);
        if (
          (autoJudge || autoHost) &&
          !hasVcnvBells &&
          !s.pendingCnvWin &&
          !hasUnflippedOpenedRow &&
          v.gridRevealed &&
          (v.phase === "selecting" || v.phase === "grid") &&
          v.currentRow < 0
        ) {
          const chooserSeat = v.selectorSeat ?? 0;
          const bot = bySeat.get(chooserSeat);
          const unopened = v.rows
            .map((r, i) => ({ r, i }))
            .filter(({ r }) => !r.opened && !r.wrong);
          const key = `vcnv-pick:${v.selectorSeat}:${unopened.map((u) => u.i).join(",")}:${v.lastJudgedWrongAt ?? 0}`;
          if (bot && unopened.length > 0 && !executedKeysRef.current.has(key)) {
            executedKeysRef.current.add(key);
            const chosen = unopened[Math.floor(Math.random() * unopened.length)].i;
            scheduleTtsAware(
              () => {
                const stPick = liveStateRef.current;
                const latestV = stPick?.vcnv;
                if (
                  !stPick ||
                  !latestV ||
                  latestV.currentRow >= 0 ||
                  (latestV.bells && latestV.bells.length > 0) ||
                  stPick.pendingCnvWin
                ) {
                  executedKeysRef.current.delete(key);
                  return;
                }
                const pickLine = `Dạ, em xin chọn hàng ngang số ${chosen + 1} ạ!`;
                addLog(`🎤🤖 ${getSeatName(bot.seatId)}: "${pickLine}"`);
                const spId = speakContestantAnswer(
                  stPick,
                  bot.seatId,
                  "vcnv",
                  "Chọn hàng ngang",
                  pickLine,
                  true,
                  "calm",
                  false
                );
                waitForContestantSpeechDone(
                  spId,
                  () => {
                    const checkSt = liveStateRef.current;
                    const checkV = checkSt?.vcnv;
                    if (
                      !checkSt ||
                      !checkV ||
                      checkV.currentRow >= 0 ||
                      (checkV.bells && checkV.bells.length > 0) ||
                      checkSt.pendingCnvWin
                    ) {
                      executedKeysRef.current.delete(key);
                      return;
                    }
                    sendOlympiaAction("vcnv:selectRow", { row: chosen });
                  },
                  220,
                  4200
                );
              },
              1400,
              ttsEnabled
            );
          }
        }

        // Row typing answers during 15s countdown (pause if a contestant has a pending CNV bell!)
        if (!hasPendingCnvBell && v.phase === "question" && v.currentRow >= 0 && v.timer?.startedAt) {
          const isCenter = v.currentRow === 4;
          const rowAnswer = isCenter
            ? v.centerQuestion?.a ?? v.keyword
            : v.rows[v.currentRow]?.answer ?? "";
          const rowQ = isCenter ? v.centerQuestion?.q : v.rows[v.currentRow]?.hint;
          const domain = classifyQuestionDomain(undefined, rowQ);
          const key = `vcnv-ans:${v.currentRow}`;

          if (rowAnswer && !executedKeysRef.current.has(key)) {
            executedKeysRef.current.add(key);
            const totalMs = v.timer.totalMs || 15000;
            const scheduledVcnvTimes: number[] = [];

            for (const bot of activeProfiles) {
              if (v.eliminatedSeats?.includes(bot.seatId)) continue;
              if (v.answers?.[bot.seatId]?.text) continue;
              const mentalEval = evalMental(bot);
              const plan = planBotTypedAnswer({
                profile: bot,
                mentalEval,
                mode: "vcnv",
                correctAnswer: rowAnswer,
                acceptedAnswers: isCenter
                  ? (v.centerQuestion as { acceptedAnswers?: string[] } | undefined)?.acceptedAnswers
                  : (v.rows[v.currentRow] as { acceptedAnswers?: string[] } | undefined)?.acceptedAnswers,
                vcnvTargetLength:
                  !isCenter && v.rows[v.currentRow]?.letterCount
                    ? v.rows[v.currentRow].letterCount
                    : cleanVcnvWord(rowAnswer).length,
                domain,
                timerMs: totalMs,
                questionText: rowQ,
                pool,
                forbiddenAnswers: Array.from(usedMatchGuessesRef.current),
              });
              if (!plan.shouldSubmit) continue;
              if (!plan.willBeCorrect && plan.initialText.trim()) {
                recordUsedMatchGuess(plan.initialText);
              }
              if (plan.revisedText && !plan.willBeCorrect) {
                recordUsedMatchGuess(plan.revisedText);
              }

              const submitMs = allocateAntiClusterTypedTime(
                plan.initialDelayMs,
                plan.initialText,
                Math.max(500, totalMs - 950),
                scheduledVcnvTimes
              );

              schedule(() => {
                const latestSt = liveStateRef.current;
                const latestV = latestSt?.vcnv;
                if (
                  !latestSt ||
                  !latestV ||
                  latestV.phase !== "question" ||
                  latestV.currentRow !== v.currentRow ||
                  latestSt.pendingCnvWin ||
                  latestV.bells?.some((b) => !(b as any).judgedWrong)
                ) {
                  return;
                }
                emitBot({ kind: "answer", seatId: bot.seatId, text: plan.initialText });
              }, submitMs);

              if (plan.revisedText && plan.revisedDelayMs) {
                const revisedSubmitMs = Math.min(
                  Math.max(500, totalMs - 1900),
                  Math.max(submitMs + 950, plan.revisedDelayMs)
                );
                if (revisedSubmitMs > submitMs + 400 && revisedSubmitMs <= totalMs - 1800) {
                  const vRevReason = plan.revisionReason;
                  schedule(() => {
                    const latestSt = liveStateRef.current;
                    const latestV = latestSt?.vcnv;
                    if (
                      !latestSt ||
                      !latestV ||
                      latestV.phase !== "question" ||
                      latestV.currentRow !== v.currentRow ||
                      latestSt.pendingCnvWin ||
                      latestV.bells?.some((b) => !(b as any).judgedWrong)
                    ) {
                      return;
                    }
                    const timerRem = latestV.timer?.startedAt
                      ? latestV.timer.remainingMs - (Date.now() - latestV.timer.startedAt)
                      : 0;
                    if (timerRem < 1800) return;
                    emitBot({ kind: "answer", seatId: bot.seatId, text: plan.revisedText });
                    addLog(
                      vRevReason === "misclick"
                        ? `🖱️🤖 ${getSeatName(bot.seatId)} sửa lỗi bấm nhầm hàng ngang VCNV.`
                        : `🤔🤖 ${getSeatName(bot.seatId)} phân vân đổi đáp án hàng ngang VCNV.`
                    );
                  }, revisedSubmitMs);

                  if (plan.secondRevisedText && plan.secondRevisedDelayMs) {
                    const secondVMs = Math.min(
                      Math.max(500, totalMs - 1850),
                      Math.max(revisedSubmitMs + 950, plan.secondRevisedDelayMs)
                    );
                    if (secondVMs > revisedSubmitMs + 400 && secondVMs <= totalMs - 1800) {
                      schedule(() => {
                        const latestSt = liveStateRef.current;
                        const latestV = latestSt?.vcnv;
                        if (
                          !latestSt ||
                          !latestV ||
                          latestV.phase !== "question" ||
                          latestV.currentRow !== v.currentRow ||
                          latestSt.pendingCnvWin ||
                          latestV.bells?.some((b) => !(b as any).judgedWrong)
                        ) {
                          return;
                        }
                        const timerRem = latestV.timer?.startedAt
                          ? latestV.timer.remainingMs - (Date.now() - latestV.timer.startedAt)
                          : 0;
                        if (timerRem < 1800) return;
                        emitBot({ kind: "answer", seatId: bot.seatId, text: plan.secondRevisedText });
                        addLog(`✏️🤖 ${getSeatName(bot.seatId)} chốt lại đáp án hàng ngang VCNV.`);
                      }, secondVMs);
                    }
                  }
                }
              }
            }
          }
        }

        // Strategic CNV Bell (pause if any CNV bell is currently pending/uncleared)
        const openedRowsCount = v.rows.filter((r) => r.opened).length;
        const openedRowTexts = v.rows.filter((r) => r.opened).map((r) => r.answer || "");
        const piecesRevealedCount = v.piecesRevealed.filter(Boolean).length;
        const activeRowQuestionText =
          v.phase === "question" && v.currentRow != null
            ? (v.currentRow === 4 ? v.centerQuestion?.q : v.rows[v.currentRow]?.hint) || ""
            : "";
        const runNextCnvBellInterview = () => {
          const stNow = liveStateRef.current;
          const vCur = stNow?.vcnv;
          if (!stNow || !vCur || vCur.phase === "done" || vCur.solvedBy != null || stNow.pendingCnvWin) {
            cnvInterviewActiveRef.current = false;
            return;
          }
          const pendingBells = (vCur.bells || []).filter((b) => !(b as any).judgedWrong);
          if (pendingBells.length === 0) {
            cnvInterviewActiveRef.current = false;
            cnvAnsweredSeatsRef.current.clear();
            cnvExplainedSeatsRef.current.clear();
            cnvWaveKeywordsRef.current.clear();
            return;
          }

          // Choose flexible VTV3 interview style at start of a multi-bell wave:
          // - "all_answers_first": ask every pending bell for their CNV keyword first, then explain one by one
          // - "per_contestant": ask keyword + explanation for each contestant in order
          if (cnvAnsweredSeatsRef.current.size === 0 && cnvExplainedSeatsRef.current.size === 0) {
            cnvWaveStyleRef.current =
              pendingBells.length >= 2 && Math.random() < 0.55
                ? "all_answers_first"
                : "per_contestant";
          }

          const shouldAutoGradeBell = autoJudgeRef.current && autoHostRef.current;
          const findEarlierMatchingBell = (seatId: number, spokenKw: string) => {
            const normKw = cleanVcnvWord(spokenKw);
            if (!normKw) return null;
            for (const [otherSeat, rec] of cnvWaveKeywordsRef.current.entries()) {
              if (otherSeat !== seatId && cleanVcnvWord(rec.keyword) === normKw) {
                return rec;
              }
            }
            return null;
          };

          const askContestantExplanation = (
            plan: NonNullable<ReturnType<typeof pendingCnvBellPlansRef.current.get>>,
            attemptNum: number,
            stFollow: OlympiaState
          ) => {
            cnvExplainedSeatsRef.current.add(plan.seatId);
            interviewedCnvBellSeatsRef.current.add(plan.seatId);
            const followTtsOn = Boolean(stFollow.ttsSettings?.enabled);
            const actualOpenedRows = (stFollow.vcnv?.rows || []).filter((r) => r.opened).length;
            const actualPiecesCount = (stFollow.vcnv?.piecesRevealed || []).filter(Boolean).length;
            const earlierMatch = findEarlierMatchingBell(plan.seatId, plan.spokenKeyword);

            if (earlierMatch) {
              const priorityNote = `Như vậy bạn ${plan.botName} có chung đáp án ${plan.spokenKeyword} với bạn ${earlierMatch.botName}, và quyền ưu tiên thuộc về bạn ${earlierMatch.botName} vì bấm chuông trước.`;
              const askBriefPerspective = Math.random() < 0.5;
              const line = askBriefPerspective
                ? `${priorityNote} Bạn ${plan.botName} có cùng hướng suy luận với bạn ${earlierMatch.botName} không?`
                : priorityNote;
              emitOptionalMcLine(stFollow, line, "vcnv", "ngoc_huy", false);
              if (followTtsOn) {
                pendingMcStartUntilRef.current = Date.now() + 2600;
                mcQuietSinceRef.current = 0;
              }
              scheduleTtsAware(
                () => {
                  const stReason = liveStateRef.current;
                  if (!stReason || !stReason.vcnv || stReason.vcnv.phase === "done" || stReason.vcnv.solvedBy != null) {
                    cnvInterviewActiveRef.current = false;
                    return;
                  }
                  if (!askBriefPerspective) {
                    runNextCnvBellInterview();
                    return;
                  }
                  const reasonTtsOn = Boolean(stReason.ttsSettings?.enabled);
                  const spReasonId = speakContestantAnswer(
                    stReason,
                    plan.seatId,
                    "vcnv",
                    "Giải thích CNV",
                    plan.reasoningLine,
                    plan.willBeCorrect,
                    plan.mood,
                    false
                  );
                  waitForContestantSpeechDone(
                    spReasonId,
                    () => runNextCnvBellInterview(),
                    320,
                    reasonTtsOn ? Math.max(12000, plan.reasoningLine.length * 85 + 4500) : 1300
                  );
                },
                320,
                followTtsOn,
                followTtsOn ? Math.max(12000, line.length * 95 + 4500) : 1500,
                550
              );
              return;
            }

            const followUpQuestion = buildDynamicCnvMcFollowUp({
              botName: plan.botName,
              spokenKeyword: plan.spokenKeyword,
              actualOpenedRows,
              actualPiecesCount,
              attemptNumber: attemptNum,
              prevWrongKeywords: triedWrongCnvKeywordsRef.current,
            });
            if (!followUpQuestion) {
              runNextCnvBellInterview();
              return;
            }
            emitOptionalMcLine(stFollow, followUpQuestion, "vcnv", "ngoc_huy", false);
            if (followTtsOn) {
              pendingMcStartUntilRef.current = Date.now() + 2600;
              mcQuietSinceRef.current = 0;
            }
            scheduleTtsAware(
              () => {
                const stReason = liveStateRef.current;
                if (!stReason || !stReason.vcnv || stReason.vcnv.phase === "done" || stReason.vcnv.solvedBy != null) {
                  cnvInterviewActiveRef.current = false;
                  return;
                }
                addLog(`💬🤖 ${plan.botName} giải thích CNV: "${plan.reasoningLine}"`);
                const reasonTtsOn = Boolean(stReason.ttsSettings?.enabled);
                const spReasonId = speakContestantAnswer(
                  stReason,
                  plan.seatId,
                  "vcnv",
                  "Giải thích CNV",
                  plan.reasoningLine,
                  plan.willBeCorrect,
                  plan.mood,
                  false
                );
                waitForContestantSpeechDone(
                  spReasonId,
                  () => runNextCnvBellInterview(),
                  320,
                  reasonTtsOn ? Math.max(12000, plan.reasoningLine.length * 85 + 4500) : 1300
                );
              },
              320,
              followTtsOn,
              followTtsOn ? Math.max(13000, followUpQuestion.length * 95 + 4500) : 1600,
              550
            );
          };

          // Phase 1 (or per-contestant): Next bell that hasn't stated their CNV keyword yet
          const nextUnansweredBell = pendingBells.find((b) => !cnvAnsweredSeatsRef.current.has(b.seat));
          const nextUnexplainedBell = pendingBells.find((b) => !cnvExplainedSeatsRef.current.has(b.seat));
          const useAllAnswersFirst = cnvWaveStyleRef.current === "all_answers_first";

          const shouldAskAnswerNow = Boolean(
            nextUnansweredBell &&
              (useAllAnswersFirst || !nextUnexplainedBell || nextUnansweredBell.seat === nextUnexplainedBell.seat)
          );

          if (shouldAskAnswerNow && nextUnansweredBell) {
            const plan = pendingCnvBellPlansRef.current.get(nextUnansweredBell.seat);
            if (!plan) {
              // Human contestant has a pending bell — pause for human Host/Player
              cnvInterviewActiveRef.current = false;
              return;
            }
            cnvInterviewActiveRef.current = true;
            cnvAnsweredSeatsRef.current.add(nextUnansweredBell.seat);
            cnvBellAttemptCountRef.current += 1;
            const attemptNum = cnvBellAttemptCountRef.current;

            const mcAskLine =
              attemptNum === 1
                ? pendingBells.length >= 2 && useAllAnswersFirst
                  ? `Chúng ta có ${pendingBells.length} tín hiệu chuông trả lời Chướng ngại vật! Trước tiên, xin hỏi đáp án của bạn ${plan.botName} là gì?`
                  : `Tín hiệu chuông trả lời Chướng ngại vật từ bạn ${plan.botName}! Câu trả lời của bạn là gì?`
                : `Còn bạn ${plan.botName}, tín hiệu chuông tiếp theo — câu trả lời Chướng ngại vật của bạn là gì?`;
            const latestTtsOn = Boolean(stNow.ttsSettings?.enabled);
            emitOptionalMcLine(stNow, mcAskLine, "vcnv", attemptNum % 2 === 1 ? "khanh_vy" : "ngoc_huy", false);
            if (latestTtsOn) {
              pendingMcStartUntilRef.current = Date.now() + 2600;
              mcQuietSinceRef.current = 0;
            }

            setLatestBotSpeech({
              id: `vcnv-bell-${plan.seatId}-${Date.now()}`,
              seatId: plan.seatId,
              seatName: plan.botName,
              roundLabel: "Chuông CNV",
              spokenAnswer: plan.spokenKeyword,
              correctAnswer: vCur.keyword.toUpperCase(),
              isCorrect: plan.willBeCorrect,
              mood: plan.mood,
              autoGraded: shouldAutoGradeBell,
              correctAction: { type: "vcnv:correctCNV", payload: { seat: plan.seatId } },
              wrongAction: { type: "vcnv:wrongCNV", payload: { seat: plan.seatId } },
              timestamp: Date.now(),
            });

            scheduleTtsAware(
              () => {
                const stAns = liveStateRef.current;
                if (!stAns || !stAns.vcnv || stAns.vcnv.phase === "done" || stAns.vcnv.solvedBy != null) {
                  cnvInterviewActiveRef.current = false;
                  return;
                }
                const earlierMatch = findEarlierMatchingBell(plan.seatId, plan.spokenKeyword);
                cnvWaveKeywordsRef.current.set(plan.seatId, {
                  botName: plan.botName,
                  keyword: plan.spokenKeyword,
                });
                const spokenAnswerLine = earlierMatch
                  ? `Em cũng có chung đáp án Chướng ngại vật là ${plan.spokenKeyword} ạ!`
                  : plan.answerLine;
                const ansTtsOn = Boolean(stAns.ttsSettings?.enabled);
                const spAnsId = speakContestantAnswer(
                  stAns,
                  plan.seatId,
                  "vcnv",
                  "Chuông CNV",
                  spokenAnswerLine,
                  plan.willBeCorrect,
                  plan.mood,
                  false
                );

                waitForContestantSpeechDone(
                  spAnsId,
                  () => {
                    const stFollow = liveStateRef.current;
                    if (!stFollow || !stFollow.vcnv || stFollow.vcnv.phase === "done" || stFollow.vcnv.solvedBy != null) {
                      cnvInterviewActiveRef.current = false;
                      return;
                    }
                    const lenCheck = evaluateVcnvKeywordLengthMismatch(
                      plan.spokenKeyword,
                      stFollow.vcnv.keyword || "",
                      stFollow.vcnv.keywordLength
                    );
                    if (lenCheck.isMismatch && !plan.willBeCorrect) {
                      // Letter/character/digit count mismatch: everyone knows it is wrong right away —
                      // MC asks if contestant counted total characters, contestant admits mistake, MC swiftly rejects!
                      cnvExplainedSeatsRef.current.add(plan.seatId);
                      interviewedCnvBellSeatsRef.current.add(plan.seatId);
                      const countPromptTtsOn = Boolean(stFollow.ttsSettings?.enabled);
                      const mcCountAsk = `Bạn ${plan.botName} đã đếm tổng số ${lenCheck.unitLabel} chưa ạ?`;
                      emitOptionalMcLine(stFollow, mcCountAsk, "vcnv", "ngoc_huy", false);
                      if (countPromptTtsOn) {
                        pendingMcStartUntilRef.current = Date.now() + 2400;
                        mcQuietSinceRef.current = 0;
                      }
                      scheduleTtsAware(
                        () => {
                          const stOops = liveStateRef.current;
                          if (!stOops || !stOops.vcnv || stOops.vcnv.phase === "done" || stOops.vcnv.solvedBy != null) {
                            cnvInterviewActiveRef.current = false;
                            return;
                          }
                          const oopsLine = "À chết, em sai rồi!";
                          addLog(`😅🤖 ${plan.botName}: "${oopsLine}" (sai số ${lenCheck.unitLabel}: ${lenCheck.spokenLength}/${lenCheck.expectedLength})`);
                          const spOopsId = speakContestantAnswer(
                            stOops,
                            plan.seatId,
                            "vcnv",
                            "Chuông CNV",
                            oopsLine,
                            false,
                            plan.mood,
                            false
                          );
                          const oopsTtsOn = Boolean(stOops.ttsSettings?.enabled);
                          waitForContestantSpeechDone(
                            spOopsId,
                            () => {
                              const stReject = liveStateRef.current;
                              if (!stReject || !stReject.vcnv || stReject.vcnv.phase === "done" || stReject.vcnv.solvedBy != null) {
                                cnvInterviewActiveRef.current = false;
                                return;
                              }
                              const rejectTtsOn = Boolean(stReject.ttsSettings?.enabled);
                              const mcSwiftReject = "Rất tiếc, từ khoá của em không chính xác.";
                              emitOptionalMcLine(stReject, mcSwiftReject, "vcnv", "khanh_vy", false);
                              if (rejectTtsOn) {
                                pendingMcStartUntilRef.current = Date.now() + 2200;
                                mcQuietSinceRef.current = 0;
                              }
                              scheduleTtsAware(
                                () => {
                                  runNextCnvBellInterview();
                                },
                                240,
                                rejectTtsOn,
                                rejectTtsOn ? Math.max(7000, mcSwiftReject.length * 95 + 3200) : 650,
                                380
                              );
                            },
                            240,
                            oopsTtsOn ? Math.max(6500, oopsLine.length * 95 + 3200) : 700
                          );
                        },
                        260,
                        countPromptTtsOn,
                        countPromptTtsOn ? Math.max(8000, mcCountAsk.length * 95 + 3400) : 800,
                        420
                      );
                      return;
                    }

                    if (useAllAnswersFirst) {
                      // Move to next contestant's keyword first; explanations follow in Pass 2!
                      runNextCnvBellInterview();
                    } else {
                      askContestantExplanation(plan, attemptNum, stFollow);
                    }
                  },
                  300,
                  ansTtsOn ? Math.max(9500, spokenAnswerLine.length * 95 + 4000) : 1300
                );
              },
              320,
              latestTtsOn,
              latestTtsOn ? Math.max(11000, mcAskLine.length * 95 + 4200) : 1300,
              500
            );
            return;
          }

          // Phase 2 (for all_answers_first): Ask explanations one by one after all keywords are collected
          if (nextUnexplainedBell) {
            const plan = pendingCnvBellPlansRef.current.get(nextUnexplainedBell.seat);
            if (!plan) {
              cnvInterviewActiveRef.current = false;
              return;
            }
            cnvInterviewActiveRef.current = true;
            askContestantExplanation(plan, cnvExplainedSeatsRef.current.size + 1, stNow);
            return;
          }

          // All pending bells have been interviewed!
          if (!shouldAutoGradeBell || pendingBells.some((b) => !pendingCnvBellPlansRef.current.has(b.seat))) {
            cnvInterviewActiveRef.current = false;
            return;
          }

          // Evaluate pending bells in chronological order: first matching keyword wins!
          const winnerBell = pendingBells.find((b) => {
            const p = pendingCnvBellPlansRef.current.get(b.seat);
            if (!p) return false;
            return cleanVcnvWord(p.spokenKeyword) === cleanVcnvWord(vCur.keyword) || p.willBeCorrect;
          });
          const allCountMismatches =
            !winnerBell &&
            pendingBells.every((b) => {
              const p = pendingCnvBellPlansRef.current.get(b.seat);
              if (!p) return false;
              return evaluateVcnvKeywordLengthMismatch(
                p.spokenKeyword,
                vCur.keyword || "",
                vCur.keywordLength
              ).isMismatch;
            });
          if (allCountMismatches) {
            // MC already quickly rejected due to letter/character count mismatch — resolve immediately with zero extra padding!
            schedule(() => {
              const checkV = liveStateRef.current?.vcnv;
              if (!checkV || checkV.phase === "done" || checkV.solvedBy != null) {
                cnvInterviewActiveRef.current = false;
                return;
              }
              const latestPending = (checkV.bells || []).filter((b) => !(b as any).judgedWrong);
              const openedCnt = (checkV.rows || []).filter((r) => r.opened).length;
              const piecesCnt = (checkV.piecesRevealed || []).filter(Boolean).length;
              for (const pb of latestPending) {
                const p = pendingCnvBellPlansRef.current.get(pb.seat);
                if (p?.spokenKeyword) {
                  triedWrongCnvKeywordsRef.current = [...triedWrongCnvKeywordsRef.current, p.spokenKeyword];
                  triedWrongCnvAttemptsRef.current = [
                    ...triedWrongCnvAttemptsRef.current,
                    {
                      seatName: p.botName,
                      keyword: p.spokenKeyword,
                      openedRowsCount: openedCnt,
                      piecesRevealedCount: piecesCnt,
                    },
                  ];
                }
                pendingCnvBellPlansRef.current.delete(pb.seat);
                interviewedCnvBellSeatsRef.current.delete(pb.seat);
              }
              cnvInterviewActiveRef.current = false;
              if (latestPending.length > 0) {
                sendOlympiaAction("vcnv:wrongCNV", { seat: latestPending[0].seat });
              }
            }, 220);
            return;
          }
          const validLengthBell = pendingBells.find((b) => {
            const p = pendingCnvBellPlansRef.current.get(b.seat);
            if (!p) return false;
            return !evaluateVcnvKeywordLengthMismatch(
              p.spokenKeyword,
              vCur.keyword || "",
              vCur.keywordLength
            ).isMismatch;
          });
          const leadPlan =
            (winnerBell ? pendingCnvBellPlansRef.current.get(winnerBell.seat) : undefined) ??
            (validLengthBell ? pendingCnvBellPlansRef.current.get(validLengthBell.seat) : undefined) ??
            pendingCnvBellPlansRef.current.get(pendingBells[0].seat);
          if (!leadPlan) {
            cnvInterviewActiveRef.current = false;
            return;
          }

          const suspenseTtsOn = Boolean(stNow.ttsSettings?.enabled);
          const openedRowsNow = (vCur.rows || []).filter((r) => r.opened).length;
          const cnvPtsNow =
            openedRowsNow <= 1 ? 60 : openedRowsNow === 2 ? 50 : openedRowsNow === 3 ? 40 : 20;
          const leadSeatScore = stNow.seats?.[leadPlan.seatId]?.score ?? 0;
          const maxStageScore = Math.max(0, ...(stNow.seats || []).map((seat) => seat.score ?? 0));
          const otherBellNames = pendingBells
            .filter((b) => b.seat !== leadPlan.seatId)
            .map((b) => pendingCnvBellPlansRef.current.get(b.seat)?.botName || stNow.seats?.[b.seat]?.name || "")
            .filter(Boolean);
          const matchingEarlierForLead =
            pendingBells.length >= 2 &&
            pendingBells.some(
              (b) =>
                b.seat !== leadPlan.seatId &&
                cleanVcnvWord(pendingCnvBellPlansRef.current.get(b.seat)?.spokenKeyword || "") ===
                  cleanVcnvWord(leadPlan.spokenKeyword)
            )
              ? null
              : null;
          const remainingActiveCount = Math.max(
            0,
            (stNow.seats || []).length - (vCur.eliminatedSeats?.length ?? 0) - 1
          );
          const suspenseLine = buildVcnvBellStakesAnalysis({
            botName: leadPlan.botName,
            spokenKeyword: leadPlan.spokenKeyword,
            currentScore: leadSeatScore,
            leaderScore: maxStageScore,
            cnvPoints: cnvPtsNow,
            totalPendingBells: pendingBells.length,
            otherBellNames,
            matchingEarlierName: matchingEarlierForLead,
            remainingActiveAfterWrong: remainingActiveCount,
            isEarlyBuzz: leadPlan.isEarlyBuzz,
            seed: leadPlan.seatId + openedRowsNow,
          });

          emitOptionalMcLine(stNow, suspenseLine, "vcnv", "khanh_vy", false);
          if (suspenseTtsOn) {
            pendingMcStartUntilRef.current = Date.now() + 2600;
            mcQuietSinceRef.current = 0;
          }

          scheduleTtsAware(
            () => {
              const checkV = liveStateRef.current?.vcnv;
              if (!checkV || checkV.phase === "done" || checkV.solvedBy != null) {
                cnvInterviewActiveRef.current = false;
                return;
              }
              const latestPending = (checkV.bells || []).filter((b) => !(b as any).judgedWrong);
              const latestWinner = latestPending.find((b) => {
                const p = pendingCnvBellPlansRef.current.get(b.seat);
                if (!p) return false;
                return cleanVcnvWord(p.spokenKeyword) === cleanVcnvWord(checkV.keyword) || p.willBeCorrect;
              });

              if (latestWinner) {
                pendingCnvBellPlansRef.current.clear();
                interviewedCnvBellSeatsRef.current.clear();
                cnvAnsweredSeatsRef.current.clear();
                cnvExplainedSeatsRef.current.clear();
                cnvWaveKeywordsRef.current.clear();
                cnvInterviewActiveRef.current = false;
                sendOlympiaAction("vcnv:correctCNV", { seat: latestWinner.seat });
              } else if (latestPending.length > 0) {
                const openedCnt = (checkV.rows || []).filter((r) => r.opened).length;
                const piecesCnt = (checkV.piecesRevealed || []).filter(Boolean).length;
                for (const pb of latestPending) {
                  const p = pendingCnvBellPlansRef.current.get(pb.seat);
                  if (p?.spokenKeyword) {
                    triedWrongCnvKeywordsRef.current = [...triedWrongCnvKeywordsRef.current, p.spokenKeyword];
                    triedWrongCnvAttemptsRef.current = [
                      ...triedWrongCnvAttemptsRef.current,
                      {
                        seatName: p.botName,
                        keyword: p.spokenKeyword,
                        openedRowsCount: openedCnt,
                        piecesRevealedCount: piecesCnt,
                      },
                    ];
                  }
                  pendingCnvBellPlansRef.current.delete(pb.seat);
                  interviewedCnvBellSeatsRef.current.delete(pb.seat);
                }
                cnvInterviewActiveRef.current = false;
                sendOlympiaAction("vcnv:wrongCNV", { seat: latestPending[0].seat });
              } else {
                cnvInterviewActiveRef.current = false;
              }
            },
            leadPlan.isEarlyBuzz ? 1200 : 850,
            suspenseTtsOn,
            suspenseTtsOn ? Math.max(15000, suspenseLine.length * 105 + 5000) : 1400,
            600
          );
        };

        // If a pending bot bell is waiting and interview loop isn't running yet, start it!
        const hasPendingBotToInterview = (v.bells || []).some(
          (b) =>
            !(b as any).judgedWrong &&
            pendingCnvBellPlansRef.current.has(b.seat) &&
            !interviewedCnvBellSeatsRef.current.has(b.seat)
        );
        if (hasPendingBotToInterview && !cnvInterviewActiveRef.current) {
          cnvInterviewActiveRef.current = true;
          schedule(() => runNextCnvBellInterview(), 900);
        }

        const hasSingleRowQuestion =
          v.phase === "question" && v.currentRow != null && activeRowQuestionText.trim().length > 0;
        if (
          !s.pendingCnvWin &&
          v.gridRevealed &&
          s.graphicsOnAir !== false &&
          v.solvedBy == null &&
          (v.phase === "question" || v.phase === "answers" || v.phase === "grid") &&
          v.keyword &&
          (openedRowsCount + piecesRevealedCount >= 1 || hasSingleRowQuestion)
        ) {
          const bellKey = `vcnv-bell:${openedRowsCount}:${piecesRevealedCount}:${v.currentRow}`;
          if (!executedKeysRef.current.has(bellKey)) {
            executedKeysRef.current.add(bellKey);
            const curVcnvSession = `${v.keyword || ""}:${v.mysteryImage || ""}`;
            if (cnvSessionKeyRef.current !== curVcnvSession) {
              cnvSessionKeyRef.current = curVcnvSession;
              triedWrongCnvKeywordsRef.current = [];
              triedWrongCnvAttemptsRef.current = [];
              cnvBellAttemptCountRef.current = 0;
              pendingCnvBellPlansRef.current.clear();
              interviewedCnvBellSeatsRef.current.clear();
              cnvInterviewActiveRef.current = false;
            }
            const allRowAnswers = (v.rows || [])
              .filter((r) => r.opened && r.answer)
              .map((r) => r.answer!);
            const piecesSnapshot = [...v.piecesRevealed];
            const hasRevealedPieces = piecesSnapshot.some(Boolean);
            const imgUrl = v.mysteryImage || (v as any).image || (v as any).imageUrl || null;
            const patchPromise = hasRevealedPieces
              ? Promise.all([
                  sampleImagePatchDetails(imgUrl, piecesSnapshot),
                  buildOccludedVcnvImageDataUrl(imgUrl, piecesSnapshot),
                ])
              : Promise.resolve([
                  { clarity: 0, cornerLabels: [] as string[], visualClues: [] as string[] },
                  null as string | null,
                ] as const);
            void patchPromise.then(([{ clarity: patchClarity, cornerLabels, visualClues }, occludedVcnvDataUrl]) => {
              if (occludedVcnvDataUrl && !isBotLlmUnavailable()) {
                // Fire background occluded visual perception warm-up (zero unrevealed piece leakage)
                void fetchBotIntelBatchForSeats(
                  activeProfiles.slice(0, 2).map((bp) => ({
                    questionText: activeRowQuestionText || "Quan sát các mảnh ghép hình ảnh để đoán Chướng ngại vật.",
                    round: "vcnv",
                    vcnvTargetLength: (v.keywordLength || cleanVcnvWord(v.keyword).length) || undefined,
                    seatId: bp.seatId,
                    tier: bp.tier,
                    playstyle: bp.playstyle,
                    knowledge: bp.knowledge,
                    inlineMediaDataUrl: occludedVcnvDataUrl,
                    mediaKind: "image" as const,
                    visualClueTexts: openedRowTexts.length > 0 ? [`Hàng ngang đã mở: ${openedRowTexts.join(", ")}`] : undefined,
                  })),
                  { useBatchEndpoint: true }
                ).catch(() => {});
              }
              const stAfterSample = liveStateRef.current;
              const vNow = stAfterSample?.vcnv;
              if (
                !stAfterSample ||
                !vNow ||
                vNow.phase === "done" ||
                vNow.solvedBy != null ||
                stAfterSample.pendingCnvWin
              ) {
                if (vNow && vNow.phase !== "done" && vNow.solvedBy == null) {
                  executedKeysRef.current.delete(bellKey);
                }
                return;
              }
              for (const bot of activeProfiles) {
                if (vNow.eliminatedSeats?.includes(bot.seatId)) continue;
                if (vNow.bells?.some((b) => b.seat === bot.seatId)) continue;
                if (pendingCnvBellPlansRef.current.has(bot.seatId)) continue;
                const mentalEval = evalMental(bot);
                const bellPlan = planBotCnvBell({
                  profile: bot,
                  mentalEval,
                  keyword: vNow.keyword,
                  keywordLength: vNow.keywordLength || cleanVcnvWord(vNow.keyword).length,
                  openedRowsCount,
                  piecesRevealedCount,
                  piecesRevealed: piecesSnapshot,
                  openedRowTexts,
                  activeRowQuestionText,
                  rowHints: (vNow.rows || []).filter((r) => r.opened && r.hint).map((r) => r.hint!),
                  seatScore: getSeatScore(bot.seatId),
                  leaderScore,
                  allRowAnswers,
                  excludedKeywords: triedWrongCnvKeywordsRef.current,
                  patchClarity,
                  lookahead: buildMatchLookahead(bot.seatId),
                });
                if (!bellPlan.shouldRing) continue;

                schedule(() => {
                  const latestSt = liveStateRef.current;
                  const latestV = latestSt?.vcnv;
                  if (
                    !latestSt ||
                    !latestV ||
                    latestV.phase === "done" ||
                    latestV.solvedBy != null ||
                    !latestV.gridRevealed ||
                    latestSt.graphicsOnAir === false ||
                    latestSt.pendingCnvWin ||
                    latestV.eliminatedSeats?.includes(bot.seatId) ||
                    latestV.bells?.some((b) => b.seat === bot.seatId)
                  ) {
                    return;
                  }
                  emitBot({ kind: "buzz", seatId: bot.seatId });
                  const moodMeta = BOT_MOOD_META[mentalEval.mental.mood];
                  const botName = getSeatName(bot.seatId);
                  const matchesProgramKeyword =
                    cleanVcnvWord(bellPlan.spokenKeyword) === cleanVcnvWord(latestV.keyword);
                  const finalWillBeCorrect = matchesProgramKeyword || bellPlan.willBeCorrect;
                  const liveOpenedRows = (latestV.rows || []).filter((r) => r.opened);
                  const liveOpenedRowTexts = liveOpenedRows.map((r) => r.answer || "");
                  const liveOpenedRowDetails = liveOpenedRows.map((r) => ({
                    answer: r.answer || "",
                    hint: r.hint,
                    explanation: r.explanation,
                  }));
                  const liveOpenedRowsCount = liveOpenedRowTexts.length;
                  const livePiecesCount = (latestV.piecesRevealed || []).filter(Boolean).length;
                  addLog(
                    `🚨🤖 ${botName} [${moodMeta.icon} ${moodMeta.label}] BẤM CHUÔNG CNV: "${bellPlan.spokenKeyword}"`
                  );

                  const humanPriorAttempts: PriorWrongCnvAttempt[] = (latestV.bells || [])
                    .filter((b) => Boolean((b as any).judgedWrong) && b.seat !== bot.seatId)
                    .map((b) => ({
                      seatName: getSeatName(b.seat),
                      keyword: "phương án trước đó",
                    }));
                  const mergedWrongAttempts: PriorWrongCnvAttempt[] =
                    triedWrongCnvAttemptsRef.current.length > 0
                      ? triedWrongCnvAttemptsRef.current
                      : humanPriorAttempts;
                  const reasoningLine = buildRealisticCnvReasoning({
                    spokenKeyword: bellPlan.spokenKeyword,
                    openedRowAnswers: liveOpenedRowTexts.length > 0 ? liveOpenedRowTexts : openedRowTexts,
                    openedRowDetails: liveOpenedRowDetails,
                    keywordLength: latestV.keywordLength || latestV.keyword.replace(/\s+/g, "").length,
                    piecesRevealedCount: livePiecesCount,
                    willBeCorrect: finalWillBeCorrect,
                    visualClues,
                    cornerLabels,
                    pieceDescriptions: latestV.pieceDescriptions,
                    piecesRevealed: latestV.piecesRevealed,
                    prevWrongAttempts: mergedWrongAttempts,
                  });

                  pendingCnvBellPlansRef.current.set(bot.seatId, {
                    seatId: bot.seatId,
                    botName,
                    spokenKeyword: bellPlan.spokenKeyword,
                    willBeCorrect: finalWillBeCorrect,
                    mood: mentalEval.mental.mood,
                    answerLine: `Dạ, câu trả lời của em là ${bellPlan.spokenKeyword} ạ!`,
                    reasoningLine,
                    actualOpenedRows: liveOpenedRowsCount,
                    actualPiecesCount: livePiecesCount,
                    isEarlyBuzz: liveOpenedRowsCount <= 2,
                  });

                  if (!cnvInterviewActiveRef.current) {
                    cnvInterviewActiveRef.current = true;
                    // Brief 950ms window so concurrent bells from other contestants land together before MC starts interviewing
                    schedule(() => runNextCnvBellInterview(), 950);
                  }
                }, bellPlan.delayMs);
              }
            });
          }
        }
      }

      // ── 3C. TĂNG TỐC ──────────────────────────────────────────────────────
      if (round === "tangToc" && s.tangToc) {
        const tt = s.tangToc;
        const ttCur = tt.qIdx >= 0 ? tt.questions?.[tt.qIdx] : undefined;

        // Narrate explanation after Tăng Tốc grading (TTS when ON, DisplayScreen subtitle when OFF)
        if (tt.phase === "graded" && ttCur?.explanation?.trim() && autoHost) {
          const expKey = `tt-exp:${tt.qIdx}`;
          if (!executedKeysRef.current.has(expKey)) {
            executedKeysRef.current.add(expKey);
            const explanationText = ttCur.explanation.trim();
            scheduleTtsAware(
              () => {
                const latestState = liveStateRef.current;
                if (!latestState || latestState.tangToc?.phase !== "graded") return;
                addLog(`💡 Giải thích Tăng Tốc câu ${tt.qIdx + 1}: ${explanationText}`);
                broadcastSubtitle({
                  kind: "explanation",
                  roundLabel: `Giải thích Tăng Tốc câu ${tt.qIdx + 1}`,
                  text: explanationText,
                  ttsEnabled: Boolean(latestState.ttsSettings?.enabled),
                });
                emitOptionalMcLine(
                  latestState,
                  `Giải thích đáp án: ${explanationText}`,
                  "tangToc",
                  "khanh_vy",
                  true
                );
                if (Boolean(latestState.ttsSettings?.enabled)) {
                  pendingMcStartUntilRef.current = Date.now() + 3000;
                  mcQuietSinceRef.current = 0;
                }
              },
              900,
              ttsEnabled,
              18000
            );
          }
        }
        if (tt.phase === "graded" && ttCur?.q && autoHost && ttsEnabled) {
          const banterKey = `tt-banter:${tt.qIdx}`;
          if (!executedKeysRef.current.has(banterKey)) {
            executedKeysRef.current.add(banterKey);
            const targetNorm = normalizeAnswer(ttCur.answer || "");
            const correctCnt = Object.values(tt.submissions || {}).filter((sub) => {
              const txt = (sub as any)?.answer ?? (sub as any)?.text ?? "";
              return txt && targetNorm && normalizeAnswer(String(txt)) === targetNorm;
            }).length;
            const banter =
              Math.random() < 0.22
                ? buildContextualMcBanter({
                    questionText: ttCur.q,
                    correctCount: correctCnt,
                    aiBanterHook: getCachedBotIntel(ttCur.q, "tangToc")?.banterHook,
                  })
                : null;
            if (banter) {
              const askWaitMs = estimateReadingMs(banter.askText, true) + 3000;
              const replyWaitMs = estimateReadingMs(banter.contestantReply, true) + 2500;
              const punchWaitMs = estimateReadingMs(banter.punchline, true) + 2500;
              banterActiveUntilRef.current = Date.now() + askWaitMs + replyWaitMs + punchWaitMs;
              scheduleTtsAware(
                () => {
                  const stB = liveStateRef.current;
                  if (!stB || stB.tangToc?.phase !== "graded" || stB.tangToc?.qIdx !== tt.qIdx) {
                    banterActiveUntilRef.current = 0;
                    return;
                  }
                  speakMcPreVerdictAndWait(
                    banter.askText,
                    banter.role,
                    true,
                    undefined,
                    () => {
                      const stB2 = liveStateRef.current;
                      if (!stB2 || stB2.tangToc?.phase !== "graded" || stB2.tangToc?.qIdx !== tt.qIdx) {
                        banterActiveUntilRef.current = 0;
                        return;
                      }
                      const replySeat = activeProfiles[Math.floor(Math.random() * activeProfiles.length)]?.seatId ?? 0;
                      const spBId = speakContestantAnswer(
                        stB2,
                        replySeat,
                        "tangToc",
                        "Giao lưu MC",
                        banter.contestantReply,
                        true,
                        "calm",
                        false,
                        banter.allSayNo
                      );
                      waitForContestantSpeechDone(
                        spBId,
                        () => {
                          const stB3 = liveStateRef.current;
                          if (!stB3 || stB3.tangToc?.phase !== "graded" || stB3.tangToc?.qIdx !== tt.qIdx) {
                            banterActiveUntilRef.current = 0;
                            return;
                          }
                          emitOptionalMcLine(stB3, banter.punchline, "tangToc", banter.role, true);
                          pendingMcStartUntilRef.current = Date.now() + 3000;
                          mcQuietSinceRef.current = 0;
                          banterActiveUntilRef.current = 0;
                        },
                        180,
                        replyWaitMs
                      );
                    },
                    askWaitMs
                  );
                },
                700,
                true,
                Math.max(12000, askWaitMs + 6000)
              );
            }
          }
        }
        if (tt.phase === "question" && ttCur && tt.timer?.startedAt) {
          const key = `tt-ans:${tt.qIdx}`;
          if (!executedKeysRef.current.has(key)) {
            executedKeysRef.current.add(key);
            const ttIdxSnapshot = tt.qIdx;
            const ttSubject = (ttCur as { subject?: string }).subject;
            const domain = classifyQuestionDomain(ttSubject ?? null, ttCur.q);
            const totalMs = tt.timer.totalMs || 30000;
            const uses40s = totalMs >= 38000;
            const hasVideoClue = Boolean(
              (ttCur as any).videoPoolId ||
                (ttCur as any).video ||
                (ttCur as any).videoUrl ||
                (ttCur as any).media30s ||
                (ttCur as any).media40s ||
                (ttCur.media && /\.(mp4|webm|mov|m4v)(\?|$)/i.test(ttCur.media))
            );
            const hasProgressiveVisual = Boolean(
              (ttCur.clueImages && ttCur.clueImages.length > 1) || hasVideoClue
            );
            const cachedTtAnalyst = getCachedBotIntel(ttCur.q, "tangToc");
            const ttDiff = estimateQuestionDifficulty({
              questionText: ttCur.q,
              correctAnswer: ttCur.answer,
              round: "tangToc",
              qIdx: tt.qIdx,
              hasVideo: hasVideoClue,
              overrideTier: cachedTtAnalyst?.tier,
            });
            const scheduledTangTocTimes: number[] = [];

            const executeTangTocCohort = async (
              cohortBots: typeof activeProfiles,
              revealFraction: number,
              checkpoint: "mid" | "late" | "full",
              elapsedFloorMs: number,
              allowLateRetry: boolean
            ) => {
              if (cohortBots.length === 0) return;
              const liveTtNow = liveStateRef.current?.tangToc;
              if (!liveTtNow || liveTtNow.phase !== "question" || liveTtNow.qIdx !== ttIdxSnapshot) return;

              const pendingBots = cohortBots.filter((b) => !liveTtNow.submissions?.[b.seatId]?.answer);
              if (pendingBots.length === 0) return;

              const mediaCtx = extractProgressiveMediaContext({
                media: ttCur.media,
                media30s: (ttCur as any).media30s,
                media40s: (ttCur as any).media40s,
                videoPoolId: (ttCur as any).videoPoolId,
                videoTranscript: (ttCur as any).videoTranscript,
                clueImages: ttCur.clueImages,
                revealFraction,
                uses40s,
              });

              const cohortReqs = pendingBots.map((bot) => {
                const mentalEval = evalMental(bot);
                const req: BlindBotIntelRequest = {
                  questionText: ttCur.q || "Quan sát hình ảnh/dữ kiện để trả lời câu hỏi Tăng Tốc.",
                  visibleSubject: getVisibleSubject(ttSubject) ?? undefined,
                  subject: ttSubject,
                  round: "tangToc",
                  seatId: bot.seatId,
                  tier: bot.tier,
                  playstyle: bot.playstyle,
                  knowledge: bot.knowledge,
                  boldness: bot.boldness,
                  composure: bot.composure,
                  mood: mentalEval.mental.mood,
                  domain,
                  forbiddenGuesses: Array.from(usedMatchGuessesRef.current).slice(-6),
                  clueCheckpoint: checkpoint,
                  ...(mediaCtx.mediaUrl ? { mediaUrl: mediaCtx.mediaUrl } : {}),
                  ...(mediaCtx.mediaKind ? { mediaKind: mediaCtx.mediaKind } : {}),
                  ...(mediaCtx.visualClueTexts.length > 0
                    ? { visualClueTexts: mediaCtx.visualClueTexts }
                    : {}),
                };
                return { bot, mentalEval, req, cacheKey: buildSeatIntelCacheKey(req) };
              });

              let batchResults: Record<string, BlindBotIntelResult> = {};
              if (!isBotLlmUnavailable()) {
                try {
                  batchResults =
                    (await Promise.race([
                      fetchBotIntelBatchForSeats(
                        cohortReqs.map((item) => item.req),
                        { useBatchEndpoint: true }
                      ),
                      new Promise<Record<string, BlindBotIntelResult>>((resolve) =>
                        setTimeout(() => resolve({}), 6500)
                      ),
                    ])) ?? {};
                } catch {
                  batchResults = {};
                }
              }

              const stAfterFetch = liveStateRef.current;
              const ttAfterFetch = stAfterFetch?.tangToc;
              if (!stAfterFetch || !ttAfterFetch || ttAfterFetch.phase !== "question" || ttAfterFetch.qIdx !== ttIdxSnapshot) {
                return;
              }
              const timerStarted = ttAfterFetch.timer?.startedAt ?? Date.now();
              const alreadyElapsed = Math.max(0, Date.now() - timerStarted);
              const lateRetryBots: typeof activeProfiles = [];

              for (const item of cohortReqs) {
                if (ttAfterFetch.submissions?.[item.bot.seatId]?.answer) continue;
                const intel = batchResults[item.cacheKey];
                const minClueMs = hasProgressiveVisual
                  ? Math.max(elapsedFloorMs, Math.round(totalMs * (checkpoint === "mid" ? 0.32 : 0.62)))
                  : 0;
                const plan = planBlindTypedContestantAnswer({
                  ctx: {
                    questionText: ttCur.q || "",
                    visibleSubject: getVisibleSubject(ttSubject) ?? undefined,
                    round: "tangToc",
                    persona: {
                      tier: item.bot.tier,
                      playstyle: item.bot.playstyle,
                      secondaryPlaystyle: item.bot.secondaryPlaystyle,
                      knowledge: item.bot.knowledge,
                      boldness: item.bot.boldness,
                      composure: item.bot.composure,
                    },
                    mood: item.mentalEval.mental.mood,
                    seatId: item.bot.seatId,
                    forbiddenAnswers: Array.from(usedMatchGuessesRef.current),
                  },
                  mentalEval: item.mentalEval,
                  timerMs: totalMs,
                  domain,
                  difficulty: ttDiff,
                  minClueDelayMs: minClueMs,
                  pool,
                  aiResult: intel && !intel.fallback ? intel : undefined,
                });

                if (plan.shouldPass || !plan.initialText.trim()) {
                  if (allowLateRetry && checkpoint === "mid" && totalMs >= 18000) {
                    lateRetryBots.push(item.bot);
                  }
                  continue;
                }

                const isRight = isBlindAnswerCorrect(
                  plan.initialText,
                  ttCur.answer,
                  (ttCur as { acceptedAnswers?: string[] }).acceptedAnswers
                );
                if (!isRight) {
                  recordUsedMatchGuess(plan.initialText);
                }

                const targetRelMs = Math.max(alreadyElapsed + 260, plan.initialDelayMs);
                const submitAtRelMs = allocateAntiClusterTypedTime(
                  targetRelMs,
                  plan.initialText,
                  Math.max(500, totalMs - 850),
                  scheduledTangTocTimes
                );
                const waitDelayMs = Math.max(120, submitAtRelMs - alreadyElapsed);

                schedule(() => {
                  const latestTt = liveStateRef.current?.tangToc;
                  if (!latestTt || latestTt.phase !== "question" || latestTt.qIdx !== ttIdxSnapshot) return;
                  if (latestTt.submissions?.[item.bot.seatId]?.answer) return;
                  emitBot({ kind: "answer", seatId: item.bot.seatId, text: plan.initialText });
                }, waitDelayMs);
              }

              if (lateRetryBots.length > 0 && stAfterFetch.tangToc?.phase === "question") {
                const retryTriggerRel = Math.round(totalMs * 0.56);
                const retryWait = Math.max(400, retryTriggerRel - alreadyElapsed);
                schedule(() => {
                  void executeTangTocCohort(lateRetryBots, 0.9, "late", retryTriggerRel, false);
                }, retryWait);
              }
            };

            const candidates = activeProfiles.filter((b) => !tt.submissions?.[b.seatId]?.answer);
            if (!hasProgressiveVisual) {
              // Static image / text Tăng Tốc: 1 grouped multimodal batch call for all 4 seats
              void executeTangTocCohort(candidates, 1.0, "full", 0, false);
            } else {
              // Progressive 30s/40s video/clues: 2 real-time checkpoints (50% mid clues vs 85% late clues)
              const earlyCohort = candidates.filter(
                (b) => b.playstyle === "toc_do" || b.playstyle === "but_pha" || b.speed >= 68
              );
              const lateCohort = candidates.filter((b) => !earlyCohort.includes(b));
              const midStartMs = Math.round(totalMs * 0.24);
              const lateStartMs = Math.round(totalMs * 0.50);
              if (earlyCohort.length > 0) {
                schedule(() => {
                  void executeTangTocCohort(earlyCohort, 0.5, "mid", midStartMs, true);
                }, midStartMs);
              }
              if (lateCohort.length > 0) {
                schedule(() => {
                  void executeTangTocCohort(lateCohort, 0.85, "late", lateStartMs, false);
                }, lateStartMs);
              }
            }
          }
        }
      }

      // Crowd reaction triggers for Auto-Host atmosphere (hô vang / vỗ tay / im lặng hồi hộp / ồ cười)
      if (crowdAudioEnabled) {
        if (round === "veDich" && s.veDich) {
          const vd = s.veDich;
          if (vd.phase === "result") {
            const cKey = `crowd-vd-res:${vd.turnIdx}:${vd.qIdx}:${vd.lastVerdict}`;
            if (!executedKeysRef.current.has(cKey)) {
              executedKeysRef.current.add(cKey);
              if (vd.lastVerdict === "stealCorrect" || (vd.hopeStarActive && vd.lastVerdict === "correct")) {
                playCrowdReaction("cheer", { eventKey: cKey });
              } else if (vd.lastVerdict === "correct") {
                playCrowdReaction("applause", { eventKey: cKey });
              } else if (vd.lastVerdict === "stealWrong" || (vd.lastVerdict === "wrong" && Math.random() < 0.45)) {
                playCrowdReaction("humorous_gasp", { eventKey: cKey });
              }
            }
          } else if (vd.phase === "stealing" && vd.steal?.open) {
            const sKey = `crowd-vd-steal:${vd.turnIdx}:${vd.qIdx}`;
            if (!executedKeysRef.current.has(sKey)) {
              executedKeysRef.current.add(sKey);
              playCrowdReaction("suspense_silence", { eventKey: sKey });
            }
          } else if (vd.phase === "seatDone") {
            const dKey = `crowd-vd-done:${vd.turnIdx}`;
            if (!executedKeysRef.current.has(dKey)) {
              executedKeysRef.current.add(dKey);
              playCrowdReaction("applause", { eventKey: dKey });
            }
          }
        } else if (round === "cauHoiPhu" && s.cauHoiPhu) {
          const cp = s.cauHoiPhu;
          if (cp.winner != null) {
            const wKey = `crowd-chp-win:${cp.winner}`;
            if (!executedKeysRef.current.has(wKey)) {
              executedKeysRef.current.add(wKey);
              playCrowdReaction("cheer", { eventKey: wKey });
            }
          } else if (cp.phase === "question" && cp.buzzOpen) {
            const spKey = `crowd-chp-susp:${cp.qIdx}:${(cp.buzzedThisQuestion || []).length}`;
            if (!executedKeysRef.current.has(spKey)) {
              executedKeysRef.current.add(spKey);
              playCrowdReaction("suspense_silence", { eventKey: spKey });
            }
          }
        } else if (round === "vcnv" && s.vcnv?.solvedBy != null) {
          const vKey = `crowd-vcnv-win:${s.vcnv.solvedBy}`;
          if (!executedKeysRef.current.has(vKey)) {
            executedKeysRef.current.add(vKey);
            playCrowdReaction("cheer", { eventKey: vKey });
          }
        }
      }

      // ── 3D. VỀ ĐÍCH ───────────────────────────────────────────────────────
      if (round === "veDich" && s.veDich) {
        const vd = s.veDich;
        const ownerSeat = vd.order[vd.turnIdx];
        const ownerBot = bySeat.get(ownerSeat);

        // Never interrupt question TTS with mid-question filler once vd.phase === "thinking" & question is on screen.

        // Urgency "3... 2... 1..." countdown when human stalls; if ownerBot stalls, let only Bot speak cleanly without overlapping MC voice
        if (autoHost && vd.phase === "thinking" && vd.timer?.startedAt != null && vd.current) {
          const remMs = Math.max(0, vd.timer.remainingMs - (Date.now() - vd.timer.startedAt));
          const spokenOwnerKey = `vd-spoke:${vd.turnIdx}:${vd.qIdx}`;
          if (remMs <= 3400 && remMs >= 1100 && !executedKeysRef.current.has(spokenOwnerKey)) {
            const cdKey = `vd-321:${vd.turnIdx}:${vd.qIdx}`;
            if (!executedKeysRef.current.has(cdKey)) {
              executedKeysRef.current.add(cdKey);
              if (ownerBot && (autoJudge || autoHost)) {
                executedKeysRef.current.add(spokenOwnerKey);
                const domain = classifyQuestionDomain(getVisibleSubject(vd.current.q.subject), vd.current.q.q);
                const rushAns = generateBlindContestantGuess({
                  domain,
                  mode: "oral",
                  questionText: vd.current.q.q,
                  visibleSubject: getVisibleSubject(vd.current.q.subject),
                  pool,
                  allowSkip: false,
                  forceConcreteGuess: true,
                  forbiddenAnswers: Array.from(usedMatchGuessesRef.current),
                });
                const rushCorrect = isBlindAnswerCorrect(
                  rushAns,
                  vd.current.q.a,
                  (vd.current.q as { acceptedAnswers?: string[] }).acceptedAnswers
                );
                if (!rushCorrect && rushAns.trim()) recordUsedMatchGuess(rushAns);
                const rushSpoken = formatNaturalSpokenAnswer({
                  rawAnswer: rushAns,
                  isCorrect: rushCorrect,
                  mood: "nervous",
                });
                const spIdRush = speakContestantAnswer(
                  s,
                  ownerSeat,
                  "veDich",
                  `Về Đích ${vd.current.points}đ`,
                  rushSpoken,
                  false,
                  "nervous"
                );
                waitForContestantSpeechDone(
                  spIdRush,
                  () => {
                    const fVd = liveStateRef.current?.veDich;
                    if (!fVd || fVd.phase !== "thinking" || fVd.qIdx !== vd.qIdx) return;
                    if (autoJudgeRef.current) sendOlympiaAction("vd:wrong");
                  },
                  220,
                  2600
                );
              } else if (!isMcSpeakingRef.current && !isContestantSpeakingRef.current) {
                const cdText = buildVeDichUrgencyCountdown(getSeatName(ownerSeat));
                addLog(`⏳ MC: "${cdText}"`);
                emitOptionalMcLine(s, cdText, "veDich", "ngoc_huy", true);
              }
            }
          }
        }

        // Bot picks Về Đích package
        if (vd.phase === "choosing" && ownerBot && (autoJudge || autoHost)) {
          const key = `vd-pkg:${vd.turnIdx}:${ownerSeat}`;
          if (!executedKeysRef.current.has(key)) {
            executedKeysRef.current.add(key);
            const mentalEval = evalMental(ownerBot);
            const otherScores = Array.from({ length: s.seatCount || 4 }, (_, idx) => idx)
              .filter((idx) => idx !== ownerSeat)
              .map((idx) => getSeatScore(idx));
            const runnerUpScore =
              otherScores.length > 0 ? Math.max(...otherScores) : getSeatScore(ownerSeat);
            const sortedAllScores = Array.from({ length: s.seatCount || 4 }, (_, idx) => getSeatScore(idx)).sort(
              (a, b) => b - a
            );
            const secondScore = sortedAllScores[1] ?? sortedAllScores[0] ?? leaderScore;
            const remainingTurnsAfterMe = Math.max(
              0,
              (vd.order?.length || s.seatCount || 4) - 1 - vd.turnIdx
            );
            const pts = chooseBotVeDichPackage({
              profile: ownerBot,
              mentalEval,
              rulesetId: s.rulesetId,
              o22Quarter: (s.o22Quarter ?? 1) as O22Quarter,
              seatScore: getSeatScore(ownerSeat),
              leaderScore,
              runnerUpScore,
              secondScore,
              remainingTurnsAfterMe,
              alreadyUsedHopeStar: Boolean(vd.hopeStarUsed?.includes(ownerSeat)),
              lookahead: buildMatchLookahead(ownerSeat),
            });
            scheduleTtsAware(
              () => {
                const stPkg = liveStateRef.current;
                const latestVd = stPkg?.veDich;
                if (!stPkg || !latestVd || latestVd.phase !== "choosing" || latestVd.turnIdx !== vd.turnIdx) return;
                const total = pts.reduce((a, b) => a + b, 0);
                const pkgSpeech = buildVeDichPackageSpeech(pts);
                addLog(`🎯🤖 ${getSeatName(ownerSeat)}: "${pkgSpeech}" (${total}đ)`);
                const spId = speakContestantAnswer(
                  stPkg,
                  ownerSeat,
                  "veDich",
                  "Chọn gói Về Đích",
                  pkgSpeech,
                  true,
                  mentalEval.mental.mood,
                  false
                );
                waitForContestantSpeechDone(
                  spId,
                  () => {
                    const checkVd = liveStateRef.current?.veDich;
                    if (!checkVd || checkVd.phase !== "choosing" || checkVd.turnIdx !== vd.turnIdx) return;
                    sendOlympiaAction("vd:confirmPackage", { points: pts });
                  },
                  240,
                  4500
                );
              },
              1500,
              ttsEnabled
            );
          }
        }

        // Bot Hope Star STRICTLY BEFORE next question is shown (packageReady or settled result — NEVER before steal or during thinking!)
        const isVdResultSettled =
          vd.phase === "result" && !(vd.lastVerdict === "wrong" && !vd.steal);
        if (
          (vd.phase === "packageReady" || isVdResultSettled) &&
          ownerBot &&
          (autoJudge || autoHost) &&
          !vd.hopeStarActive &&
          !vd.hopeStarUsed?.includes(ownerSeat)
        ) {
          const nextIdx = vd.phase === "packageReady" ? 0 : vd.qIdx + 1;
          const starTurnLockKey = `vd-star-turn:${vd.turnIdx}:${ownerSeat}`;
          const starKey = `vd-star:${vd.turnIdx}:${nextIdx}:${vd.phase}`;
          const nextQ = vd.packages?.[ownerSeat]?.[nextIdx];
          if (
            nextQ &&
            !executedKeysRef.current.has(starTurnLockKey) &&
            !executedKeysRef.current.has(starKey)
          ) {
            executedKeysRef.current.add(starKey);
            const mentalEval = evalMental(ownerBot, { isHopeStar: true });
            // Blind decision BEFORE next question is shown: bot must NOT peek at unrevealed nextQ question, answer, subject, or media!
            const domain = "hieu_biet_chung" as const;
            const totalQs = vd.packages?.[ownerSeat]?.length ?? 3;
            const otherScoresStar = Array.from({ length: s.seatCount || 4 }, (_, idx) => idx)
              .filter((idx) => idx !== ownerSeat)
              .map((idx) => getSeatScore(idx));
            const runnerUpScoreStar =
              otherScoresStar.length > 0 ? Math.max(...otherScoresStar) : getSeatScore(ownerSeat);
            const remainingTurnsAfterMe = Math.max(0, (vd.order?.length ?? 4) - 1 - vd.turnIdx);
            const starDiff = estimateQuestionDifficulty({
              questionText: "",
              correctAnswer: "",
              round: "veDich",
              points: nextQ.points,
            });
            const starTraits = extractQuestionTraits({
              questionText: "",
              correctAnswer: "",
              round: "veDich",
              points: nextQ.points,
              hasVisual: false,
            });
            const wantStar = shouldBotUseHopeStar({
              profile: ownerBot,
              mentalEval,
              qIdx: nextIdx,
              totalQuestions: totalQs,
              questionPoints: nextQ.points,
              domain,
              traits: starTraits,
              alreadyUsed: Boolean(vd.hopeStarUsed?.includes(ownerSeat)),
              seatScore: getSeatScore(ownerSeat),
              leaderScore,
              runnerUpScore: runnerUpScoreStar,
              remainingTurnsAfterMe,
              passedDomains,
              difficulty: starDiff,
              lookahead: buildMatchLookahead(ownerSeat),
            });
            if (wantStar) {
              executedKeysRef.current.add(starTurnLockKey);
              // Lock Auto-Host vd:startQuestion through MC wrap-up + contestant declaration + star activation!
              pendingVdHopeStarUntilRef.current = Date.now() + (ttsEnabled ? 26000 : 3500);
              const starScheduleDelayMs = vd.phase === "result" ? (ttsEnabled ? 2100 : 900) : (ttsEnabled ? 1500 : 650);
              scheduleTtsAware(
                () => {
                  const stStar = liveStateRef.current;
                  const latestVd = stStar?.veDich;
                  if (
                    !stStar ||
                    !latestVd ||
                    latestVd.turnIdx !== vd.turnIdx ||
                    latestVd.hopeStarActive ||
                    latestVd.hopeStarUsed?.includes(ownerSeat) ||
                    !(
                      latestVd.phase === "packageReady" ||
                      latestVd.phase === "result" ||
                      (latestVd.phase === "thinking" && latestVd.qIdx === nextIdx)
                    )
                  ) {
                    pendingVdHopeStarUntilRef.current = 0;
                    return;
                  }
                  pendingVdHopeStarUntilRef.current = Date.now() + (ttsEnabled ? 10000 : 2000);
                  // Sync Hope Star intent IMMEDIATELY with DisplayScreen so MC will never ask again if bot spoke before prompt
                  try {
                    if (typeof window !== "undefined" && typeof BroadcastChannel !== "undefined") {
                      const syncCh = new BroadcastChannel("quizorra_olympia_bot_speech");
                      syncCh.postMessage({
                        kind: "hope_star_declared",
                        turnIdx: vd.turnIdx,
                        seatId: ownerSeat,
                        qIdx: nextIdx,
                        ts: Date.now(),
                      });
                      syncCh.close();
                    }
                  } catch {
                    // ignore
                  }
                  const starSpeech = "Dạ, em xin chọn Ngôi sao hy vọng cho câu này ạ!";
                  addLog(`⭐🤖 ${getSeatName(ownerSeat)}: "${starSpeech}"`);
                  const spId = speakContestantAnswer(
                    stStar,
                    ownerSeat,
                    "veDich",
                    "Ngôi Sao Hy Vọng",
                    starSpeech,
                    true,
                    mentalEval.mental.mood,
                    false
                  );
                  // Activate Ngôi sao hy vọng after contestant finishes speaking — NEVER drop declared star even if phase moved to thinking!
                  waitForContestantSpeechDone(
                    spId,
                    () => {
                      const stAfterSpeech = liveStateRef.current;
                      const vdAfterSpeech = stAfterSpeech?.veDich;
                      if (
                        !stAfterSpeech ||
                        !vdAfterSpeech ||
                        vdAfterSpeech.turnIdx !== vd.turnIdx ||
                        vdAfterSpeech.hopeStarActive ||
                        vdAfterSpeech.hopeStarUsed?.includes(ownerSeat) ||
                        !(
                          vdAfterSpeech.phase === "packageReady" ||
                          vdAfterSpeech.phase === "result" ||
                          (vdAfterSpeech.phase === "thinking" && vdAfterSpeech.qIdx === nextIdx)
                        )
                      ) {
                        pendingVdHopeStarUntilRef.current = 0;
                        return;
                      }
                      sendOlympiaAction("vd:hopeStar");
                      const mcAckWaitMs = ttsEnabled ? 2400 : 380;
                      pendingVdHopeStarUntilRef.current = Date.now() + mcAckWaitMs;
                      schedule(() => {
                        pendingVdHopeStarUntilRef.current = 0;
                      }, mcAckWaitMs);
                    },
                    240,
                    4800
                  );
                },
                starScheduleDelayMs,
                ttsEnabled,
                26000,
                1100
              );
            } else if (
              !vd.hopeStarUsed?.includes(ownerSeat) &&
              (vd.qIdx < 0 || nextIdx >= totalQs - 1 || nextQ.points >= 30)
            ) {
              const noStarKey = `vd-nostar:${vd.turnIdx}:${ownerSeat}:${nextIdx}`;
              if (!executedKeysRef.current.has(noStarKey)) {
                executedKeysRef.current.add(noStarKey);
                pendingVdHopeStarUntilRef.current = Date.now() + (ttsEnabled ? 8500 : 800);
                scheduleTtsAware(
                  () => {
                    const stNoStar = liveStateRef.current;
                    const latestVd = stNoStar?.veDich;
                    if (
                      !stNoStar ||
                      !latestVd ||
                      latestVd.turnIdx !== vd.turnIdx ||
                      latestVd.qIdx !== vd.qIdx ||
                      latestVd.hopeStarActive ||
                      (latestVd.phase !== "packageReady" && latestVd.phase !== "result")
                    ) {
                      pendingVdHopeStarUntilRef.current = 0;
                      return;
                    }
                    const declinePhrases = ["Dạ em không ạ!", "Dạ em không chọn Ngôi sao hy vọng ạ!"];
                    const noStarSpeech = declinePhrases[Math.floor(Math.random() * declinePhrases.length)];
                    addLog(`🚫🤖 ${getSeatName(ownerSeat)}: "${noStarSpeech}"`);
                    const spId = speakContestantAnswer(
                      stNoStar,
                      ownerSeat,
                      "veDich",
                      "Ngôi Sao Hy Vọng",
                      noStarSpeech,
                      false,
                      mentalEval.mental.mood,
                      false
                    );
                    waitForContestantSpeechDone(
                      spId,
                      () => {
                        sendOlympiaAction("vd:declineHopeStar");
                        pendingVdHopeStarUntilRef.current = 0;
                      },
                      200,
                      3200
                    );
                  },
                  650,
                  ttsEnabled,
                  14000,
                  800
                );
              }
            }
          }
        }

        // Early parallel blind prefetch for ALL active seats (owner + stealers) as soon as Về Đích question opens
        if (vd.current?.q?.q && !isBotLlmUnavailable()) {
          const vdPrefetchKey = `vd-prefetch:${vd.turnIdx}:${vd.qIdx}`;
          if (!executedKeysRef.current.has(vdPrefetchKey)) {
            executedKeysRef.current.add(vdPrefetchKey);
            const curQObj = vd.current.q;
            const vdBlindQuestionText = curQObj.videoTranscript
              ? `${curQObj.answerLanguage === "en" ? "[Answer concisely in ENGLISH] " : ""}${curQObj.videoTranscript}`
              : curQObj.q;
            const vdDomainAll = classifyQuestionDomain(getVisibleSubject(curQObj.subject), vdBlindQuestionText);
            const vdPtsAll = vd.current.points;
            const vdBatchReqs: BlindBotIntelRequest[] = [];
            for (const b of activeProfiles) {
              const already = getCachedBotIntel(vdBlindQuestionText, "veDich", vdPtsAll, b.seatId, b.playstyle, b.tier);
              if (!already) {
                const bm = evalMental(b, {
                  isHopeStar: b.seatId === ownerSeat ? vd.hopeStarActive : false,
                  isStealAttempt: b.seatId !== ownerSeat,
                });
                vdBatchReqs.push({
                  questionText: vdBlindQuestionText,
                  visibleSubject: getVisibleSubject(curQObj.subject) ?? undefined,
                  subject: curQObj.subject,
                  round: "veDich",
                  points: vdPtsAll,
                  seatId: b.seatId,
                  tier: b.tier,
                  playstyle: b.playstyle,
                  knowledge: b.knowledge,
                  boldness: b.boldness,
                  composure: b.composure,
                  mood: bm.mental.mood,
                  domain: vdDomainAll,
                  mediaUrl: curQObj.media ?? undefined,
                  mediaKind: inferMediaKindFromUrl(curQObj.media) ?? undefined,
                  visualClueTexts: curQObj.videoTranscript ? [curQObj.videoTranscript] : undefined,
                });
              }
            }
            if (vdBatchReqs.length > 0) {
              void fetchBotIntelBatchForSeats(vdBatchReqs, { useBatchEndpoint: true });
            }
          }
        }

        // Owner Bot answering during thinking timer (final answer in thinking window counts!)
        if (vd.phase === "thinking" && vd.current && vd.timer?.startedAt && ownerBot) {
          const key = `vd-ans:${vd.turnIdx}:${vd.qIdx}`;
          if (!executedKeysRef.current.has(key)) {
            executedKeysRef.current.add(key);
            const pts = vd.current.points;
            const curVdQ = vd.current.q;
            const vdBlindQuestionText = curVdQ.videoTranscript
              ? `${curVdQ.answerLanguage === "en" ? "[Answer concisely in ENGLISH] " : ""}${curVdQ.videoTranscript}`
              : curVdQ.q;
            const vdFetchStartAt = Date.now();
            const mentalEval = evalMental(ownerBot, { isHopeStar: vd.hopeStarActive });
            const domain = classifyQuestionDomain(getVisibleSubject(curVdQ.subject), vdBlindQuestionText);
            const visibleVdSubject = getVisibleSubject(curVdQ.subject);
            const vdAnswer = curVdQ.a;
            const vdAccepted = (curVdQ as { acceptedAnswers?: string[] }).acceptedAnswers;
            const totalMs = vd.timer.totalMs || 15000;
            const speedNorm = ownerBot.speed / 100;

            void (async () => {
              let resolvedVdIntel: CachedBotIntel | null = getCachedBotIntel(
                vdBlindQuestionText,
                "veDich",
                pts,
                ownerBot.seatId,
                ownerBot.playstyle,
                ownerBot.tier
              );
              if (!resolvedVdIntel && !isBotLlmUnavailable()) {
                try {
                  const liveVd = await Promise.race([
                    fetchBotIntelForSeat({
                      questionText: vdBlindQuestionText,
                      visibleSubject: visibleVdSubject ?? undefined,
                      subject: curVdQ.subject,
                      round: "veDich",
                      points: pts,
                      seatId: ownerBot.seatId,
                      tier: ownerBot.tier,
                      playstyle: ownerBot.playstyle,
                      knowledge: ownerBot.knowledge,
                      boldness: ownerBot.boldness,
                      composure: ownerBot.composure,
                      mood: mentalEval.mental.mood,
                      domain,
                      mediaUrl: curVdQ.media ?? undefined,
                      mediaKind: inferMediaKindFromUrl(curVdQ.media) ?? undefined,
                      visualClueTexts: curVdQ.videoTranscript ? [curVdQ.videoTranscript] : undefined,
                    }),
                    new Promise<null>((resolve) => setTimeout(() => resolve(null), 4500)),
                  ]);
                  if (liveVd && !liveVd.fallback) {
                    resolvedVdIntel = liveVd;
                  }
                } catch {
                  // ignore timeout
                }
                if (!resolvedVdIntel) {
                  resolvedVdIntel = getCachedBotIntel(
                    vdBlindQuestionText,
                    "veDich",
                    pts,
                    ownerBot.seatId,
                    ownerBot.playstyle,
                    ownerBot.tier
                  );
                }
              }
              const stAfterVdFetch = liveStateRef.current;
              const vdAfterFetch = stAfterVdFetch?.veDich;
              if (!vdAfterFetch || vdAfterFetch.phase !== "thinking" || vdAfterFetch.qIdx !== vd.qIdx) {
                return;
              }
              const vdFetchElapsedMs = Date.now() - vdFetchStartAt;
              const offlineVdSim = !resolvedVdIntel
                ? computeOfflineNoKeyFallback({
                    bot: ownerBot,
                    mentalEval,
                    domain,
                    questionText: curVdQ.q,
                    officialAnswer: vdAnswer,
                    isO22: false,
                  })
                : null;
              const vdDiff = estimateQuestionDifficulty({
                questionText: curVdQ.q,
                round: "veDich",
                points: pts,
                overrideTier: resolvedVdIntel?.tier,
              });
              const effectiveVdCand =
                resolvedVdIntel?.candidateAnswer && !resolvedVdIntel.shouldPass
                  ? resolvedVdIntel.candidateAnswer
                  : offlineVdSim?.candidateAnswer ?? null;
              const hasVdBlindCandidate = Boolean(effectiveVdCand);
              const prob =
                resolvedVdIntel?.confidence ?? offlineVdSim?.confidence ?? (hasVdBlindCandidate ? 0.65 : 0.25);
              // 100% BLIND CONTESTANT ANSWER: NEVER reads vdAnswer (`cur.a`)!
              const rawFinal = hasVdBlindCandidate
                ? effectiveVdCand!
                : generateBlindContestantGuess({
                    domain,
                    mode: "oral",
                    questionText: curVdQ.q,
                    visibleSubject: visibleVdSubject,
                    pool,
                    veDichOwnerMode: true,
                    difficultyTier: vdDiff.tier,
                    aiDistractors: resolvedVdIntel?.wrongGuesses,
                    forbiddenAnswers: Array.from(usedMatchGuessesRef.current),
                  });
              let isCorrect = isBlindAnswerCorrect(rawFinal, vdAnswer, vdAccepted);
              const vdMatchTier = inferMatchTierFromBotTiers(activeProfiles.map((p) => p.tier));
              const vdJudgePromise = judgeContestantAnswer({
                questionText: curVdQ.q,
                officialAnswer: vdAnswer,
                acceptedAnswers: vdAccepted,
                contestantAnswer: rawFinal,
                round: "veDich",
                matchTier: vdMatchTier,
                enableSemanticAi: true,
              });
              if (!isCorrect && rawFinal.trim()) {
                recordUsedMatchGuess(rawFinal);
                const ownerWrongKey = `${vd.turnIdx}:${vd.qIdx}`;
                const prevWrong = vdOwnerWrongAnswersRef.current[ownerWrongKey] ?? [];
                vdOwnerWrongAnswersRef.current[ownerWrongKey] = [...prevWrong, rawFinal.trim()];
              }
              const didReviseAloud = false;
              const firstGuess = "";
            const hasSkipLikePhrase = (txt: string) =>
              !txt.trim() || /(?:bỏ qua|nhường|quên|không nhớ|em chịu)/i.test(txt);
            const canTwoStepRevise =
              didReviseAloud &&
              totalMs >= 12000 &&
              !hasSkipLikePhrase(firstGuess) &&
              !hasSkipLikePhrase(rawFinal);

            // Helper to schedule final grading strictly AFTER thinking timer fully expires
            const runVeDichPreVerdictDialogueAndGrade = (opts: {
              verdict: "correct" | "stealCorrect" | "stealWrong";
              actionType: "vd:correct" | "vd:correctSteal" | "vd:wrongSteal";
              actorSeat: number;
              mood: BotMood;
              confidence?: number;
              isStillValid: (stCheck: OlympiaState | null) => boolean;
            }) => {
              const stNow = liveStateRef.current;
              const curVd = stNow?.veDich;
              if (!stNow || !curVd || !opts.isStillValid(stNow)) return;
              const curTts = Boolean(stNow.ttsSettings?.enabled);
              if (!curTts) {
                sendOlympiaAction(opts.actionType);
                return;
              }
              const qObj = curVd.current?.q;
              const qPts = curVd.current?.points ?? 20;
              const ownerName = getSeatName(ownerSeat);
              const stealerName = opts.verdict === "correct" ? undefined : getSeatName(opts.actorSeat);
              const actorName = stealerName ?? ownerName;
              const isSteal = opts.verdict !== "correct";
              const askChance = opts.verdict === "stealWrong" ? 0.3 : 0.45;
              const shouldAsk = Math.random() < askChance;
              const announcedKey = `vd-${curVd.turnIdx}-${curVd.qIdx}-${opts.verdict}`;

              const playRevealAndCommit = (askedFollowUp: boolean) => {
                const stRev = liveStateRef.current;
                if (!stRev || !opts.isStillValid(stRev)) return;
                const reveal = buildVeDichPreVerdictReveal({
                  verdict: opts.verdict,
                  ownerName,
                  stealerName,
                  points: qPts,
                  hopeStarActive: Boolean(stRev.veDich?.hopeStarActive),
                  answer: qObj?.a,
                  explanation: (qObj as { explanation?: string } | undefined)?.explanation,
                  hint: (qObj as { hint?: string } | undefined)?.hint,
                  qIdx: curVd.qIdx,
                  askedFollowUp,
                });
                const revealWaitMs = Math.max(8500, estimateReadingMs(reveal.text, true) + 3200);
                speakMcPreVerdictAndWait(
                  reveal.text,
                  reveal.role,
                  true,
                  announcedKey,
                  () => {
                    const stCommit = liveStateRef.current;
                    if (!stCommit || !opts.isStillValid(stCommit)) return;
                    addLog(`${opts.verdict === "stealWrong" ? "❌" : "✅"} Chấm Về Đích ${actorName}: ${opts.verdict === "stealWrong" ? "Cướp SAI" : opts.verdict === "stealCorrect" ? "Cướp ĐÚNG" : "ĐÚNG"}`);
                    sendOlympiaAction(opts.actionType);
                  },
                  revealWaitMs
                );
              };

              const mcTtsOn = Boolean(liveStateRef.current?.ttsSettings?.enabled ?? true);
              if (!shouldAsk || !mcTtsOn) {
                playRevealAndCommit(false);
                return;
              }

              const mcAsk = buildVeDichMcFollowUpQuestion({
                actorName,
                points: qPts,
                hopeStarActive: Boolean(curVd.hopeStarActive),
                isSteal,
                qIdx: curVd.qIdx,
              });
              addLog(`🎙️ MC hỏi lại ${actorName}: "${mcAsk.text}"`);
              speakMcPreVerdictAndWait(
                mcAsk.text,
                mcAsk.role,
                mcTtsOn,
                undefined,
                (completedBySpeech) => {
                  const stReply = liveStateRef.current;
                  if (!stReply || !opts.isStillValid(stReply)) return;
                  if (!completedBySpeech) {
                    // MC follow-up timed out or did not play — skip awkward unprompted contestant reply
                    playRevealAndCommit(false);
                    return;
                  }
                  // Natural 480ms television breath on MC CAM 3 before contestant begins explaining
                  schedule(() => {
                    const stReply2 = liveStateRef.current;
                    if (!stReply2 || !opts.isStillValid(stReply2)) return;
                    const replyText = buildContestantMcFollowUpReply({
                      mood: opts.mood,
                      confidence: opts.confidence,
                      isCorrect: opts.verdict !== "stealWrong",
                      hopeStarActive: Boolean(stReply2.veDich?.hopeStarActive),
                      mcQuestionText: mcAsk.text,
                      questionText: qObj?.q,
                    });
                    addLog(`💬🤖 ${actorName} trả lời MC: "${replyText}"`);
                    const replySpId = speakContestantAnswer(
                      stReply2,
                      opts.actorSeat,
                      "veDich",
                      "Giải thích Về Đích",
                      replyText,
                      opts.verdict !== "stealWrong",
                      opts.mood,
                      false
                    );
                    waitForContestantSpeechDone(
                      replySpId,
                      () => playRevealAndCommit(true),
                      300,
                      Math.max(7000, replyText.length * 80 + 2800)
                    );
                  }, 480);
                },
                7500
              );
            };

            const scheduleFinalVdGrade = (spId: string, confidenceVal?: number) => {
              if (!autoJudgeRef.current) return;
              const waitStartLocalMs = Date.now();
              const commitGradeAfterTimer = () => {
                const checkVd = liveStateRef.current?.veDich;
                if (!checkVd || checkVd.phase !== "thinking" || checkVd.qIdx !== vd.qIdx) return;
                // Wait strictly until server-side vd.timer has fully reached 0 (immune to client/server clock skew)
                const timerStillRunning =
                  checkVd.timer?.startedAt != null || (checkVd.timer?.remainingMs ?? 0) > 0;
                const safetyCapMs = Math.max(12000, (checkVd.timer?.totalMs || totalMs || 15000) + 1800);
                if (timerStillRunning && Date.now() - waitStartLocalMs < safetyCapMs) {
                  schedule(commitGradeAfterTimer, 250);
                  return;
                }
                const vdTtsEnabledNow = Boolean(liveStateRef.current?.ttsSettings?.enabled);
                scheduleTtsAware(
                  () => {
                    void (async () => {
                      const judgeRes = await vdJudgePromise;
                      isCorrect = judgeRes.isCorrect;
                      const finalVd = liveStateRef.current?.veDich;
                      if (!finalVd || finalVd.phase !== "thinking" || finalVd.qIdx !== vd.qIdx) return;
                      if (judgeRes.source === "ai_judge") {
                        addLog(`⚖️ Ban Cố Vấn (${judgeRes.matchTier}): ${judgeRes.isCorrect ? "ĐÚNG" : "SAI"} — ${judgeRes.reason}`);
                      }
                      if (!judgeRes.isCorrect) {
                        sendOlympiaAction("vd:wrong");
                        return;
                      }
                      runVeDichPreVerdictDialogueAndGrade({
                        verdict: "correct",
                        actionType: "vd:correct",
                        actorSeat: ownerSeat,
                        mood: mentalEval.mental.mood,
                        confidence: confidenceVal,
                        isStillValid: (stCheck) =>
                          Boolean(stCheck?.veDich && stCheck.veDich.phase === "thinking" && stCheck.veDich.qIdx === vd.qIdx),
                      });
                    })();
                  },
                  280,
                  vdTtsEnabledNow,
                  12000,
                  450
                );
              };
              waitForContestantSpeechDone(
                spId,
                commitGradeAfterTimer,
                280,
                5500
              );
            };

            if (canTwoStepRevise) {
              // Two SEPARATE utterances at distinct timestamps during the thinking clock!
              // Only the FINAL answer spoken before timeout counts — crisp, zero filler prefix!
              const firstAtMs = Math.round(Math.min(totalMs * 0.35, 3200 + Math.random() * 2000));
              const secondAtMs = Math.round(
                Math.min(totalMs - 1800, firstAtMs + 3400 + Math.random() * 2200)
              );
              const firstSpoken = `${firstGuess.replace(/[.!?]+$/, "")} ạ!`;
              const secondSpoken = `${rawFinal.replace(/[.!?]+$/, "")} ạ!`;

              scheduleTtsAware(
                () => {
                  const st1 = liveStateRef.current;
                  const vd1 = st1?.veDich;
                  if (!st1 || !vd1 || vd1.phase !== "thinking" || vd1.qIdx !== vd.qIdx) return;
                  executedKeysRef.current.add(`vd-spoke:${vd.turnIdx}:${vd.qIdx}`);
                  const moodMeta = BOT_MOOD_META[mentalEval.mental.mood];
                  addLog(
                    `🎤🤖 ${getSeatName(ownerSeat)} [${moodMeta.icon} ${moodMeta.label}] nêu đáp án lần 1: "${firstSpoken}"`
                  );
                  speakContestantAnswer(
                    st1,
                    ownerSeat,
                    "veDich",
                    `Về Đích ${pts}đ${vd.hopeStarActive ? " ⭐" : ""}`,
                    firstSpoken,
                    false,
                    mentalEval.mental.mood
                  );
                  setLatestBotSpeech({
                    id: `${key}-1-${Date.now()}`,
                    seatId: ownerSeat,
                    seatName: getSeatName(ownerSeat),
                    roundLabel: `Về Đích ${pts}đ${vd.hopeStarActive ? " ⭐" : ""}`,
                    spokenAnswer: firstSpoken,
                    correctAnswer: vdAnswer,
                    isCorrect: false,
                    mood: mentalEval.mental.mood,
                    autoGraded: autoJudgeRef.current,
                    correctAction: { type: "vd:correct" },
                    wrongAction: { type: "vd:wrong" },
                    timestamp: Date.now(),
                  });
                },
                Math.max(1600, firstAtMs),
                ttsEnabled,
                6500
              );

              scheduleTtsAware(
                () => {
                  const st2 = liveStateRef.current;
                  const vd2 = st2?.veDich;
                  if (!st2 || !vd2 || vd2.phase !== "thinking" || vd2.qIdx !== vd.qIdx) return;
                  const moodMeta = BOT_MOOD_META[mentalEval.mental.mood];
                  addLog(
                    `🔄🤖 ${getSeatName(ownerSeat)} [${moodMeta.icon} ${moodMeta.label}] đổi sang đáp án cuối: "${secondSpoken}"`
                  );
                  const spId2 = speakContestantAnswer(
                    st2,
                    ownerSeat,
                    "veDich",
                    `Về Đích ${pts}đ${vd.hopeStarActive ? " ⭐" : ""}`,
                    secondSpoken,
                    isCorrect,
                    mentalEval.mental.mood
                  );
                  setLatestBotSpeech({
                    id: `${key}-2-${Date.now()}`,
                    seatId: ownerSeat,
                    seatName: getSeatName(ownerSeat),
                    roundLabel: `Về Đích ${pts}đ${vd.hopeStarActive ? " ⭐" : ""}`,
                    spokenAnswer: secondSpoken,
                    correctAnswer: vdAnswer,
                    isCorrect,
                    mood: mentalEval.mental.mood,
                    autoGraded: autoJudgeRef.current,
                    correctAction: { type: "vd:correct" },
                    wrongAction: { type: "vd:wrong" },
                    timestamp: Date.now(),
                  });
                  scheduleFinalVdGrade(spId2);
                },
                Math.max(firstAtMs + 2800, secondAtMs),
                ttsEnabled,
                6500
              );
            } else {
              const oralEval = evaluateOralConfidenceAndTiming({
                profile: ownerBot,
                mentalEval,
                isCorrect,
                prob,
                questionLength: curVdQ.q?.length ?? 80,
                round: "veDich",
                maxBudgetMs: Math.max(2200, totalMs - 2000),
              });
              const passPhrases = [
                "Dạ em chưa nhớ chính xác ạ!",
                "Dạ câu này em xin nhường quyền trả lời ạ!",
              ];
              const spoken =
                !rawFinal.trim() && !isCorrect
                  ? passPhrases[Math.floor(Math.random() * passPhrases.length)]
                  : formatNaturalSpokenAnswer({
                      rawAnswer: rawFinal,
                      isCorrect,
                      mood: mentalEval.mental.mood,
                      confidence: oralEval.confidence,
                      round: "veDich",
                    });
              const speakDelayMs = Math.max(
                450,
                Math.min(
                  totalMs - 2200,
                  Math.round(totalMs * (0.28 + (1 - speedNorm) * 0.34 + Math.random() * 0.14)) - vdFetchElapsedMs
                )
              );
              scheduleTtsAware(
                () => {
                  const st1 = liveStateRef.current;
                  const vd1 = st1?.veDich;
                  if (!st1 || !vd1 || vd1.phase !== "thinking" || vd1.qIdx !== vd.qIdx) return;
                  if (executedKeysRef.current.has(`vd-spoke:${vd.turnIdx}:${vd.qIdx}`)) return;
                  executedKeysRef.current.add(`vd-spoke:${vd.turnIdx}:${vd.qIdx}`);
                  const moodMeta = BOT_MOOD_META[mentalEval.mental.mood];
                  addLog(
                    `🎤🤖 ${getSeatName(ownerSeat)} [${moodMeta.icon} ${moodMeta.label}${oralEval.loudShout ? " 🔊Tự tin" : ""}] trả lời: "${spoken}"`
                  );
                  const spId = speakContestantAnswer(
                    st1,
                    ownerSeat,
                    "veDich",
                    `Về Đích ${pts}đ${vd.hopeStarActive ? " ⭐" : ""}`,
                    spoken,
                    isCorrect,
                    mentalEval.mental.mood,
                    false,
                    false,
                    { confidence: oralEval.confidence, loudShout: oralEval.loudShout }
                  );
                  setLatestBotSpeech({
                    id: `${key}-${Date.now()}`,
                    seatId: ownerSeat,
                    seatName: getSeatName(ownerSeat),
                    roundLabel: `Về Đích ${pts}đ${vd.hopeStarActive ? " ⭐" : ""}`,
                    spokenAnswer: spoken,
                    correctAnswer: vdAnswer,
                    isCorrect,
                    mood: mentalEval.mental.mood,
                    autoGraded: autoJudgeRef.current,
                    correctAction: { type: "vd:correct" },
                    wrongAction: { type: "vd:wrong" },
                    timestamp: Date.now(),
                  });
                  scheduleFinalVdGrade(spId, oralEval.confidence);
                },
                speakDelayMs,
                ttsEnabled,
                Math.max(4500, totalMs - 1500)
              );
            }
            })();
          }
        }

        // Pre-unlock Steal Buzzer Spam: the instant the main contestant answers WRONG (during `result`),
        // eager stealers start slamming their buzzer repeatedly (~300..650ms after wrong signal)
        // so the millisecond `vd:openSteal` activates `phase === "stealing"`, their live spam wins immediately!
        if (vd.phase === "result" && vd.lastVerdict === "wrong" && vd.current) {
          const preStealKey = `vd-pre-steal-buzz:${vd.turnIdx}:${vd.qIdx}`;
          if (!executedKeysRef.current.has(preStealKey)) {
            executedKeysRef.current.add(preStealKey);
            const curStealQ = vd.current.q;
            const pts = vd.current.points;
            const domain = classifyQuestionDomain(getVisibleSubject(curStealQ.subject), curStealQ.q);
            const preEligible = activeProfiles.filter((b) => b.seatId !== ownerSeat);
            for (const bot of preEligible) {
              const cachedPre = getCachedBotIntel(
                curStealQ.videoTranscript
                  ? `${curStealQ.answerLanguage === "en" ? "[Answer concisely in ENGLISH] " : ""}${curStealQ.videoTranscript}`
                  : curStealQ.q,
                "veDich",
                pts,
                bot.seatId,
                bot.playstyle,
                bot.tier
              );
              const mentalEval = evalMental(bot, { isStealAttempt: true });
              const isOpponentDominating = leaderScore - getSeatScore(bot.seatId) >= 50;
              const decision = planBlindBotBuzzDecision({
                profile: bot,
                mentalEval,
                questionText: curStealQ.q,
                domain,
                maxWindowMs: 4500,
                isSteal: true,
                questionPoints: pts,
                seatScore: getSeatScore(bot.seatId),
                opponents: buildOpponentsFor(bot.seatId, (sid) => sid !== ownerSeat),
                isOpponentDominating,
                lookahead: buildMatchLookahead(bot.seatId),
                rulesetId: s.rulesetId,
                visibleSubject: getVisibleSubject(curStealQ.subject),
                heardWrongAnswers: vdOwnerWrongAnswersRef.current[`${vd.turnIdx}:${vd.qIdx}`] ?? [],
                aiCandidateAnswer: cachedPre?.candidateAnswer,
                aiDistractors: cachedPre?.wrongGuesses,
                aiConfidence: cachedPre?.confidence,
                aiShouldPass: cachedPre?.shouldPass,
                pool,
              });
              const isCalcHeavy = /\d{2,}|[=+\-*/÷×%]|\btính\b|\btổng\b|\btích\b/i.test(curStealQ.q);
              const eagerPreSpam =
                decision.shouldBuzz &&
                !isCalcHeavy &&
                (decision.confidence >= 0.48 ||
                  bot.boldness >= 50 ||
                  bot.playstyle === "toc_do" ||
                  bot.playstyle === "but_pha");
              if (!eagerPreSpam) continue;

              executedKeysRef.current.add(`vd-steal-prestarted:${vd.turnIdx}:${vd.qIdx}:${bot.seatId}`);
              intendedBuzzAnswersRef.current.set(`vd-steal-ans:${vd.turnIdx}:${vd.qIdx}:${bot.seatId}`, {
                spokenAnswer: decision.spokenAnswer,
                confidence: decision.confidence,
                buzzAt: Date.now(),
              });
              const preStartMs = 280 + Math.round(Math.random() * 340);
              addLog(`⚡🤖 ${getSeatName(bot.seatId)} bấm chuông liên tục chờ mở quyền cướp điểm Về Đích!`);
              scheduleOrganicBuzzerSpam({
                startDelayMs: preStartMs,
                speed: bot.speed,
                mood: mentalEval.mental.mood,
                maxTaps: 24,
                isStillOpen: () => {
                  const latestVd = liveStateRef.current?.veDich;
                  if (!latestVd) return false;
                  if (latestVd.turnIdx !== vd.turnIdx || latestVd.qIdx !== vd.qIdx) return false;
                  if (latestVd.phase === "result" && latestVd.lastVerdict === "wrong") return true;
                  return latestVd.phase === "stealing" && latestVd.steal?.buzzedSeat == null;
                },
                onTap: () => {
                  const latestVd = liveStateRef.current?.veDich;
                  if (latestVd?.phase === "stealing" && latestVd.steal?.buzzedSeat == null) {
                    const rec = intendedBuzzAnswersRef.current.get(`vd-steal-ans:${vd.turnIdx}:${vd.qIdx}:${bot.seatId}`);
                    if (rec) rec.buzzAt = Date.now();
                    emitBot({ kind: "buzz", seatId: bot.seatId });
                  }
                },
              });
            }
          }
        }

        // Stealing window (5s)
        if (vd.phase === "stealing" && vd.current && vd.steal) {
          const domain = classifyQuestionDomain(getVisibleSubject(vd.current.q.subject), vd.current.q.q);
          const pts = vd.current.points;
          const vdAnswer = vd.current.q.a;
          const curStealQ = vd.current.q;
          const diffDelta = pts <= 10 ? 0.08 : pts === 20 ? 0 : pts === 30 ? -0.1 : -0.15;

          if (vd.steal.buzzedSeat == null) {
            const key = `vd-steal-buzz:${vd.turnIdx}:${vd.qIdx}`;
            if (!executedKeysRef.current.has(key)) {
              executedKeysRef.current.add(key);
              const stealEligible = activeProfiles.filter((b) => b.seatId !== ownerSeat);
              void (async () => {
                const missingStealers: BlindBotIntelRequest[] = [];
                for (const b of stealEligible) {
                  const already = getCachedBotIntel(curStealQ.q, "veDich", pts, b.seatId, b.playstyle, b.tier);
                  if (!already && !isBotLlmUnavailable()) {
                    const bm = evalMental(b, { isStealAttempt: true });
                    missingStealers.push({
                      questionText: curStealQ.q,
                      visibleSubject: getVisibleSubject(curStealQ.subject) ?? undefined,
                      subject: curStealQ.subject,
                      round: "veDich",
                      points: pts,
                      seatId: b.seatId,
                      tier: b.tier,
                      playstyle: b.playstyle,
                      knowledge: b.knowledge,
                      boldness: b.boldness,
                      composure: b.composure,
                      mood: bm.mental.mood,
                      domain,
                      mediaUrl: curStealQ.media ?? undefined,
                      mediaKind: inferMediaKindFromUrl(curStealQ.media) ?? undefined,
                      visualClueTexts: curStealQ.videoTranscript ? [curStealQ.videoTranscript] : undefined,
                    });
                  }
                }
                if (missingStealers.length > 0 && missingStealers.length === stealEligible.length) {
                  try {
                    await Promise.race([
                      fetchBotIntelBatchForSeats(missingStealers, { useBatchEndpoint: true }),
                      new Promise<null>((resolve) => setTimeout(() => resolve(null), 550)),
                    ]);
                  } catch {
                    // ignore timeout
                  }
                } else if (missingStealers.length > 0) {
                  // Never block already-warmed stealers on network I/O; warm missing seats concurrently
                  void fetchBotIntelBatchForSeats(missingStealers, { useBatchEndpoint: true }).catch(() => {});
                }
                const stStealNow = liveStateRef.current?.veDich;
                if (!stStealNow || stStealNow.phase !== "stealing" || stStealNow.steal?.buzzedSeat != null) {
                  return;
                }
                for (const bot of stealEligible) {
                  if (executedKeysRef.current.has(`vd-steal-prestarted:${vd.turnIdx}:${vd.qIdx}:${bot.seatId}`)) {
                    continue;
                  }
                  const mentalEval = evalMental(bot, { isStealAttempt: true });
                  const isOpponentDominating = leaderScore - getSeatScore(bot.seatId) >= 50;
                  const cachedStealIntel = getCachedBotIntel(
                    curStealQ.q,
                    "veDich",
                    pts,
                    bot.seatId,
                    bot.playstyle,
                    bot.tier
                  );
                  const offlineStealSim = !cachedStealIntel
                    ? computeOfflineNoKeyFallback({
                        bot,
                        mentalEval,
                        domain,
                        questionText: curStealQ.q,
                        officialAnswer: vdAnswer,
                        isO22: false,
                      })
                    : null;
                  const decision = planBlindBotBuzzDecision({
                    profile: bot,
                    mentalEval,
                    questionText: curStealQ.q,
                    domain,
                    maxWindowMs: 4500,
                    isSteal: true,
                    questionPoints: pts,
                    seatScore: getSeatScore(bot.seatId),
                    opponents: buildOpponentsFor(
                      bot.seatId,
                      (sid) => sid !== ownerSeat
                    ),
                    isOpponentDominating,
                    lookahead: buildMatchLookahead(bot.seatId),
                    rulesetId: s.rulesetId,
                    visibleSubject: getVisibleSubject(curStealQ.subject),
                    heardWrongAnswers: vdOwnerWrongAnswersRef.current[`${vd.turnIdx}:${vd.qIdx}`] ?? [],
                    aiCandidateAnswer: cachedStealIntel?.candidateAnswer ?? offlineStealSim?.candidateAnswer,
                    aiDistractors: cachedStealIntel?.wrongGuesses,
                    aiConfidence: cachedStealIntel?.confidence ?? offlineStealSim?.confidence,
                    aiShouldPass: cachedStealIntel ? cachedStealIntel.shouldPass : offlineStealSim?.shouldPass,
                    pool,
                  });
                  if (!decision.shouldBuzz) continue;
                  intendedBuzzAnswersRef.current.set(`vd-steal-ans:${vd.turnIdx}:${vd.qIdx}:${bot.seatId}`, {
                    spokenAnswer: decision.spokenAnswer,
                    confidence: decision.confidence,
                    buzzAt: Date.now(),
                  });
                  const isCalcHeavy = /\d{2,}|[=+\-*/÷×%]|\btính\b|\btổng\b|\btích\b/i.test(curStealQ.q);
                  const isEagerStealSpam =
                    !isCalcHeavy &&
                    (decision.confidence >= 0.50 ||
                      bot.boldness >= 52 ||
                      bot.playstyle === "toc_do" ||
                      bot.playstyle === "but_pha");
                  const eagerStealStartMs = isEagerStealSpam
                    ? Math.max(55, Math.min(320, Math.round(decision.delayMs)))
                    : Math.max(240, Math.min(820, decision.delayMs + Math.round(Math.random() * 220)));
                  scheduleOrganicBuzzerSpam({
                    startDelayMs: eagerStealStartMs,
                    speed: bot.speed,
                    mood: mentalEval.mental.mood,
                    maxTaps: isEagerStealSpam ? 7 : 4,
                    isStillOpen: () => {
                      const latestVd = liveStateRef.current?.veDich;
                      return Boolean(
                        latestVd &&
                          latestVd.phase === "stealing" &&
                          latestVd.steal?.buzzedSeat == null
                      );
                    },
                    onTap: () => {
                      const rec = intendedBuzzAnswersRef.current.get(`vd-steal-ans:${vd.turnIdx}:${vd.qIdx}:${bot.seatId}`);
                      if (rec) rec.buzzAt = Date.now();
                      emitBot({ kind: "buzz", seatId: bot.seatId });
                    },
                  });
                }
              })();
            }
          } else {
            const stealerBot = bySeat.get(vd.steal.buzzedSeat);
            const key = `vd-steal-ans:${vd.turnIdx}:${vd.qIdx}:${vd.steal.buzzedSeat}`;
            if (stealerBot && !executedKeysRef.current.has(key)) {
              executedKeysRef.current.add(key);
              const ownerWrongKey = `${vd.turnIdx}:${vd.qIdx}`;
              const ownerWrongGuesses = vdOwnerWrongAnswersRef.current[ownerWrongKey] ?? [];
              const mentalEval = evalMental(stealerBot, { isStealAttempt: true });
              const cachedStealAns = getCachedBotIntel(
                vd.current.q.q,
                "veDich",
                pts,
                stealerBot.seatId,
                stealerBot.playstyle,
                stealerBot.tier
              );
              const intendedSteal = intendedBuzzAnswersRef.current.get(key);
              const prob = intendedSteal?.confidence ?? cachedStealAns?.confidence ?? 0.52;
              const stealAccepted = (vd.current.q as { acceptedAnswers?: string[] }).acceptedAnswers;
              // 100% BLIND STEAL ANSWER: NEVER reads vdAnswer (`cur.a`)!
              const rawSteal =
                intendedSteal && intendedSteal.spokenAnswer.trim()
                  ? intendedSteal.spokenAnswer
                  : cachedStealAns?.candidateAnswer && !cachedStealAns.shouldPass
                  ? cachedStealAns.candidateAnswer
                  : generateBlindContestantGuess({
                      domain,
                      mode: "oral",
                      questionText: vd.current.q.q,
                      visibleSubject: getVisibleSubject(vd.current.q.subject),
                      pool,
                      allowSkip: false,
                      forceConcreteGuess: true,
                      aiDistractors: cachedStealAns?.wrongGuesses,
                      forbiddenAnswers: [...ownerWrongGuesses, ...Array.from(usedMatchGuessesRef.current)],
                    });
              let isCorrect = isBlindAnswerCorrect(rawSteal, vdAnswer, stealAccepted);
              const stealMatchTier = inferMatchTierFromBotTiers(activeProfiles.map((p) => p.tier));
              const stealJudgePromise = judgeContestantAnswer({
                questionText: vd.current.q.q,
                officialAnswer: vdAnswer,
                acceptedAnswers: stealAccepted,
                contestantAnswer: rawSteal,
                round: "veDich",
                matchTier: stealMatchTier,
                enableSemanticAi: true,
              });
              if (!isCorrect && rawSteal.trim()) {
                recordUsedMatchGuess(rawSteal);
              }
              const oralEval = evaluateOralConfidenceAndTiming({
                profile: stealerBot,
                mentalEval,
                isCorrect,
                prob,
                questionLength: curStealQ.q?.length ?? 80,
                round: "veDich",
                maxBudgetMs: 2800,
              });
              const spoken = formatNaturalSpokenAnswer({
                rawAnswer: rawSteal,
                isCorrect,
                mood: mentalEval.mental.mood,
                confidence: oralEval.confidence,
                round: "veDich",
              });
              const holdRemMs = vd.steal.buzzHoldUntil
                ? Math.max(0, vd.steal.buzzHoldUntil - Date.now())
                : 2400;
              scheduleTtsAware(
                () => {
                  const latestState = liveStateRef.current;
                  const latestVd = latestState?.veDich;
                  if (!latestState || !latestVd || latestVd.steal?.buzzedSeat !== stealerBot.seatId) return;
                  const moodMeta = BOT_MOOD_META[mentalEval.mental.mood];
                  addLog(
                    `⚡🤖 ${getSeatName(stealerBot.seatId)} [${moodMeta.icon} ${moodMeta.label}${oralEval.loudShout ? " 🔊Tự tin" : ""}] CƯỚP ĐIỂM trả lời: "${spoken}"`
                  );
                  const spId = speakContestantAnswer(
                    latestState,
                    stealerBot.seatId,
                    "veDich",
                    `Cướp điểm ${pts}đ`,
                    spoken,
                    isCorrect,
                    mentalEval.mental.mood,
                    false,
                    false,
                    { confidence: oralEval.confidence, loudShout: oralEval.loudShout }
                  );
                  setLatestBotSpeech({
                    id: `${key}-${Date.now()}`,
                    seatId: stealerBot.seatId,
                    seatName: getSeatName(stealerBot.seatId),
                    roundLabel: `Cướp điểm ${pts}đ`,
                    spokenAnswer: spoken,
                    correctAnswer: vdAnswer,
                    isCorrect,
                    mood: mentalEval.mental.mood,
                    autoGraded: autoJudgeRef.current,
                    correctAction: { type: "vd:correctSteal" },
                    wrongAction: { type: "vd:wrongSteal" },
                    timestamp: Date.now(),
                  });
                  if (autoJudgeRef.current) {
                    const stealTtsOn = Boolean(latestState.ttsSettings?.enabled);
                    waitForContestantSpeechDone(
                      spId,
                      () => {
                        void stealJudgePromise.then((stealJudgeRes) => {
                          isCorrect = stealJudgeRes.isCorrect;
                          const checkVd = liveStateRef.current?.veDich;
                          if (!checkVd || checkVd.steal?.buzzedSeat !== stealerBot.seatId) return;
                          if (stealJudgeRes.source === "ai_judge") {
                            addLog(`⚖️ Ban Cố Vấn (${stealJudgeRes.matchTier}): ${isCorrect ? "ĐÚNG" : "SAI"} — ${stealJudgeRes.reason}`);
                          }
                          if (!stealTtsOn) {
                            sendOlympiaAction(isCorrect ? "vd:correctSteal" : "vd:wrongSteal");
                            return;
                          }
                        const qObj = checkVd.current?.q;
                        const qPts = checkVd.current?.points ?? 20;
                        const ownerName = getSeatName(checkVd.order[checkVd.turnIdx]);
                        const stealerName = getSeatName(stealerBot.seatId);
                        const verdictKind = isCorrect ? "stealCorrect" : "stealWrong";
                        const actionType = isCorrect ? "vd:correctSteal" : "vd:wrongSteal";
                        const announcedKey = `vd-${checkVd.turnIdx}-${checkVd.qIdx}-${verdictKind}`;
                        const shouldAsk = Math.random() < (isCorrect ? 0.45 : 0.3);
                        const isValidSteal = (stC: OlympiaState | null) =>
                          Boolean(stC?.veDich && stC.veDich.steal?.buzzedSeat === stealerBot.seatId && stC.veDich.qIdx === vd.qIdx);

                        const playStealRevealAndCommit = (askedFollowUp: boolean) => {
                          const stRev = liveStateRef.current;
                          if (!isValidSteal(stRev)) return;
                          const reveal = buildVeDichPreVerdictReveal({
                            verdict: verdictKind,
                            ownerName,
                            stealerName,
                            points: qPts,
                            hopeStarActive: Boolean(stRev?.veDich?.hopeStarActive),
                            answer: qObj?.a,
                            explanation: (qObj as { explanation?: string } | undefined)?.explanation,
                            hint: (qObj as { hint?: string } | undefined)?.hint,
                            qIdx: checkVd.qIdx,
                            askedFollowUp,
                          });
                          speakMcPreVerdictAndWait(
                            reveal.text,
                            reveal.role,
                            true,
                            announcedKey,
                            () => {
                              if (!isValidSteal(liveStateRef.current)) return;
                              addLog(`${isCorrect ? "✅" : "❌"} Chấm Cướp điểm ${stealerName}: ${isCorrect ? "ĐÚNG" : "SAI"}`);
                              sendOlympiaAction(actionType);
                            },
                            Math.max(8500, estimateReadingMs(reveal.text, true) + 3200)
                          );
                        };

                        const mcTtsOnSteal = Boolean(liveStateRef.current?.ttsSettings?.enabled ?? true);
                        if (!shouldAsk || !mcTtsOnSteal) {
                          playStealRevealAndCommit(false);
                          return;
                        }

                        const mcAsk = buildVeDichMcFollowUpQuestion({
                          actorName: stealerName,
                          points: qPts,
                          isSteal: true,
                          qIdx: checkVd.qIdx,
                        });
                        addLog(`🎙️ MC hỏi lại ${stealerName}: "${mcAsk.text}"`);
                        speakMcPreVerdictAndWait(
                          mcAsk.text,
                          mcAsk.role,
                          mcTtsOnSteal,
                          undefined,
                          (completedBySpeech) => {
                            const stReply = liveStateRef.current;
                            if (!isValidSteal(stReply) || !stReply) return;
                            if (!completedBySpeech) {
                              playStealRevealAndCommit(false);
                              return;
                            }
                            const replyText = buildContestantMcFollowUpReply({
                              mood: mentalEval.mental.mood,
                              confidence: oralEval.confidence,
                              isCorrect,
                              mcQuestionText: mcAsk.text,
                              questionText: qObj?.q,
                            });
                            addLog(`💬🤖 ${stealerName} trả lời MC: "${replyText}"`);
                            const replySpId = speakContestantAnswer(
                              stReply,
                              stealerBot.seatId,
                              "veDich",
                              "Phản hồi MC",
                              replyText,
                              isCorrect,
                              mentalEval.mental.mood,
                              false
                            );
                            waitForContestantSpeechDone(
                              replySpId,
                              () => playStealRevealAndCommit(true),
                              240,
                              5500
                            );
                          },
                          7500
                        );
                        });
                      },
                      350,
                      stealTtsOn ? Math.max(8500, spoken.length * 95 + 4200) : 1400
                    );
                  }
                },
                Math.max(950, holdRemMs + 950),
                ttsEnabled,
                14000
              );
            }
          }
        }
      }

      // Về Đích explanation subtitle sync (TTS already explains with verdict via DisplayScreen.buildVeDichDetailedVerdict)
      if (
        round === "veDich" &&
        s.veDich?.phase === "result" &&
        s.veDich.current?.q?.explanation?.trim() &&
        !(s.veDich.lastVerdict === "wrong" && !s.veDich.steal) &&
        autoHost
      ) {
        const vd = s.veDich;
        const expKey = `vd-exp:${vd.turnIdx}:${vd.qIdx}`;
        if (!executedKeysRef.current.has(expKey)) {
          executedKeysRef.current.add(expKey);
          const expText = vd.current!.q.explanation!.trim();
          broadcastSubtitle({
            kind: "explanation",
            roundLabel: "Giải thích Về Đích",
            text: expText,
            ttsEnabled: Boolean(s.ttsSettings?.enabled),
          });
        }
      }

      // ── 3E. CÂU HỎI PHỤ ───────────────────────────────────────────────────
      if (round === "cauHoiPhu" && s.cauHoiPhu) {
        const chp = s.cauHoiPhu;
        // Pre-Q1 MC Rules Briefing -> "Các bạn đã sẵn sàng chưa?" -> Contestants unison chorus "Sẵn sàng ạ!"
        if (chp.phase === "idle" && chp.seatsConfirmed && chp.qIdx < 0 && autoHost && ttsEnabled) {
          const rulesKey = `chp-preopen-rules:${s.roundIdx}`;
          if (!executedKeysRef.current.has(rulesKey)) {
            executedKeysRef.current.add(rulesKey);
            const isUnlimitedChp = s.chpQuestionLimit === "unlimited";
            const rulesLine = isUnlimitedChp
              ? "Thưa quý vị và các bạn, ngay sau đây chúng ta sẽ bước vào phần thi Câu hỏi phụ để phân định ngôi vị dẫn đầu! Với thể lệ không giới hạn số câu hỏi, thí sinh bấm chuông nhanh nhất và trả lời đúng một câu hỏi trước sẽ giành Vòng nguyệt quế ngay lập tức. Các bạn thí sinh đã sẵn sàng chưa ạ?"
              : "Thưa quý vị và các bạn, ngay sau đây là phần thi Câu hỏi phụ! Thể lệ gồm tối đa 3 câu hỏi, thí sinh bấm chuông nhanh nhất và trả lời chính xác sẽ giành chiến thắng ngay lập tức. Nếu hết 3 câu vẫn chưa phân thắng thua, các bạn sẽ tiến hành bốc thăm may mắn. Các bạn đã sẵn sàng chưa ạ?";
            const askWaitMs = estimateReadingMs(rulesLine, true) + 3200;
            banterActiveUntilRef.current = Date.now() + askWaitMs + 3200;
            pendingMcStartUntilRef.current = Date.now() + askWaitMs + 3400;
            speakMcPreVerdictAndWait(
              rulesLine,
              "ngoc_huy",
              true,
              undefined,
              () => {
                const curSt = liveStateRef.current;
                if (!curSt || curSt.currentRound !== "cauHoiPhu" || (curSt.cauHoiPhu?.qIdx ?? -1) >= 0) {
                  banterActiveUntilRef.current = 0;
                  pendingMcStartUntilRef.current = 0;
                  return;
                }
                const tiedSeats = curSt.cauHoiPhu?.tied?.length ? curSt.cauHoiPhu.tied : [0];
                const leadSeat = tiedSeats[0] ?? 0;
                const spReadyId = speakContestantAnswer(
                  curSt,
                  leadSeat,
                  "cauHoiPhu",
                  "Sẵn sàng Câu Hỏi Phụ",
                  "Sẵn sàng ạ!",
                  true,
                  "hyped",
                  false,
                  true
                );
                waitForContestantSpeechDone(
                  spReadyId,
                  () => {
                    banterActiveUntilRef.current = 0;
                    pendingMcStartUntilRef.current = 0;
                  },
                  180,
                  2600
                );
              },
              askWaitMs
            );
          }
        }
        // Draw-Lots phase ("Bốc Thăm May Mắn" after 3 unresolved CHP questions under O26 & earlier)
        if (chp.phase === "drawLots" && chp.drawLots) {
          const dl = chp.drawLots;
          if (dl.phase === "waitingBell" && !dl.bellOpen) {
            const drawIntroKey = `chp-draw-intro:${dl.startedAt}`;
            if (!executedKeysRef.current.has(drawIntroKey)) {
              executedKeysRef.current.add(drawIntroKey);
              if (autoHost && ttsEnabled) {
                emitOptionalMcLine(
                  s,
                  "Sau 3 câu hỏi phụ vẫn chưa phân định được người chiến thắng! Xin mời các bạn thí sinh cùng hướng mắt về màn hình máy tính của mình để theo dõi các lá thăm may mắn. Kể từ thời điểm nhấn Bắt đầu, thứ tự bấm chuông sẽ quyết định thứ tự chọn thăm!",
                  "cauHoiPhu",
                  "ngoc_huy",
                  true
                );
              }
            }
          } else if (dl.phase === "waitingBell" && dl.bellOpen) {
            const drawBellKey = `chp-draw-bell:${dl.startedAt}`;
            if (!executedKeysRef.current.has(drawBellKey)) {
              executedKeysRef.current.add(drawBellKey);
              if (autoHost && ttsEnabled) {
                emitOptionalMcLine(
                  s,
                  "Bắt đầu! Xin mời các thí sinh nhấn chuông giành thứ tự bốc thăm!",
                  "cauHoiPhu",
                  "khanh_vy",
                  true
                );
              }
              for (const bot of activeProfiles) {
                if (!chp.tied?.includes(bot.seatId)) continue;
                if (dl.buzzOrder.includes(bot.seatId)) continue;
                const speedNorm = Math.max(0, Math.min(1, bot.speed / 100));
                const startBuzzMs = Math.round(90 + (1 - speedNorm) * 260 + Math.random() * 180);
                scheduleOrganicBuzzerSpam({
                  startDelayMs: startBuzzMs,
                  speed: bot.speed,
                  mood: evalMental(bot, { isCauHoiPhu: true }).mental.mood,
                  maxTaps: 6,
                  isStillOpen: () => {
                    const latestDl = liveStateRef.current?.cauHoiPhu?.drawLots;
                    return Boolean(
                      latestDl &&
                        latestDl.phase === "waitingBell" &&
                        latestDl.bellOpen &&
                        !latestDl.buzzOrder.includes(bot.seatId)
                    );
                  },
                  onTap: () => emitBot({ kind: "buzz", seatId: bot.seatId }),
                });
              }
            }
          } else if (dl.phase === "picking") {
            const curPickerSeat = dl.buzzOrder[dl.currentPickerIdx];
            const pickBot = curPickerSeat != null ? bySeat.get(curPickerSeat) : undefined;
            const pickKey = `chp-draw-pick:${dl.startedAt}:${dl.currentPickerIdx}:${curPickerSeat ?? "none"}`;
            if (pickBot && !executedKeysRef.current.has(pickKey)) {
              executedKeysRef.current.add(pickKey);
              const unpicked = dl.cards.filter((c) => c.pickedBySeat == null);
              if (unpicked.length > 0) {
                const chosenCard = unpicked[Math.floor(Math.random() * unpicked.length)];
                const delayPickMs = 700 + Math.round(Math.random() * 650);
                scheduleTtsAware(
                  () => {
                    const latestDl = liveStateRef.current?.cauHoiPhu?.drawLots;
                    if (
                      !latestDl ||
                      latestDl.phase !== "picking" ||
                      latestDl.buzzOrder[latestDl.currentPickerIdx] !== pickBot.seatId
                    ) {
                      return;
                    }
                    addLog(`🎲🤖 ${getSeatName(pickBot.seatId)} chọn Lá thăm #${chosenCard.id + 1}`);
                    speakContestantAnswer(
                      liveStateRef.current!,
                      pickBot.seatId,
                      "cauHoiPhu",
                      "Bốc Thăm CHP",
                      `Em xin chọn lá thăm số ${chosenCard.id + 1} ạ!`,
                      true,
                      "calm"
                    );
                    emitBot({ kind: "drawPick", seatId: pickBot.seatId, cardId: chosenCard.id });
                  },
                  delayPickMs,
                  ttsEnabled,
                  6000
                );
              }
            }
          }
        }
        if (chp.phase === "result" && chp.drawLots?.phase === "revealed" && chp.drawLots.winnerSeat != null) {
          const drawWinKey = `chp-draw-win:${chp.drawLots.startedAt}:${chp.drawLots.winnerSeat}`;
          if (!executedKeysRef.current.has(drawWinKey)) {
            executedKeysRef.current.add(drawWinKey);
            if (autoHost && ttsEnabled) {
              emitOptionalMcLine(
                s,
                `Xin chúc mừng bạn ${getSeatName(chp.drawLots.winnerSeat)} đã bốc trúng lá thăm 'Bạn là người chiến thắng!' và chính thức giành vòng nguyệt quế!`,
                "cauHoiPhu",
                "ngoc_huy",
                true
              );
            }
          }
        }
        const chpCur = chp.qIdx >= 0 ? chp.questions?.[chp.qIdx] : undefined;
        if (chp.phase === "question" && chpCur) {
          const domain = classifyQuestionDomain(getVisibleSubject(chpCur.subject), chpCur.q);
          const chpMediaKind = inferMediaKindFromUrl(chpCur.media) ?? undefined;
          const chpVisualClues = (chpCur as { videoTranscript?: string }).videoTranscript
            ? [(chpCur as { videoTranscript?: string }).videoTranscript!]
            : undefined;
          const leaderScoreChp = Math.max(0, ...s.seats.map((st) => st.score));

          // Proactively warm Gemini Multimodal intel for all tied bots as soon as Q opens (even before buzzOpen!)
          const chpWarmKey = `chp-warm:${chp.qIdx}`;
          if (!executedKeysRef.current.has(chpWarmKey)) {
            executedKeysRef.current.add(chpWarmKey);
            const missingReqs: BlindBotIntelRequest[] = [];
            for (const bot of activeProfiles) {
              if (!chp.tied?.includes(bot.seatId)) continue;
              const alreadyCached = getCachedBotIntel(
                chpCur.q,
                "cauHoiPhu",
                undefined,
                bot.seatId,
                bot.playstyle,
                bot.tier
              );
              if (alreadyCached) continue;
              const bpMental = evalMental(bot, { isCauHoiPhu: true });
              const readPreview = computeBotReadingDelayMs({
                questionText: chpCur.q,
                speed: bot.speed,
                boldness: bot.boldness,
                composure: bot.composure,
                playstyle: bot.playstyle,
                mood: bpMental.mental.mood,
                isRapidTimed: true,
                isO22: false,
              });
              missingReqs.push({
                questionText: chpCur.q,
                visibleSubject: getVisibleSubject(chpCur.subject) ?? undefined,
                subject: chpCur.subject ?? undefined,
                round: "cauHoiPhu",
                seatId: bot.seatId,
                tier: bot.tier,
                playstyle: bot.playstyle,
                knowledge: bot.knowledge,
                boldness: bot.boldness,
                composure: bot.composure,
                mood: bpMental.mental.mood,
                domain,
                isSkimmingRush: readPreview.isSkimmingRush,
                ...(chpCur.media ? { mediaUrl: chpCur.media } : {}),
                ...(chpMediaKind ? { mediaKind: chpMediaKind } : {}),
                ...(chpVisualClues ? { visualClueTexts: chpVisualClues } : {}),
              });
            }
            if (missingReqs.length > 0) {
              void fetchBotIntelBatchForSeats(missingReqs, { useBatchEndpoint: true }).catch(() => {});
            }
          }

          if (chp.buzzedSeat == null && chp.buzzOpen) {
            const buzzedLen = (chp.buzzedThisQuestion || []).length;
            const key = `chp-buzz:${chp.qIdx}:${buzzedLen}`;
            const tryPlanAndScheduleChpBuzz = (isRetryWarm: boolean) => {
              let scheduledAny = false;
              let missingCacheCount = 0;
              for (const bot of activeProfiles) {
                if (!chp.tied?.includes(bot.seatId)) continue;
                if (chp.buzzedThisQuestion?.includes(bot.seatId)) continue;
                const mentalEval = evalMental(bot, { isCauHoiPhu: true });
                const cachedChpIntel = getCachedBotIntel(
                  chpCur.q,
                  "cauHoiPhu",
                  undefined,
                  bot.seatId,
                  bot.playstyle,
                  bot.tier
                );
                if (!cachedChpIntel) missingCacheCount++;
                const decision = planBlindBotBuzzDecision({
                  profile: bot,
                  mentalEval,
                  questionText: chpCur.q,
                  domain,
                  maxWindowMs: 5000,
                  isCauHoiPhu: true,
                  questionPoints: 10,
                  seatScore: getSeatScore(bot.seatId),
                  opponents: buildOpponentsFor(
                    bot.seatId,
                    (sid) => Boolean(chp.tied?.includes(sid)) && !chp.buzzedThisQuestion?.includes(sid)
                  ),
                  rulesetId: s.rulesetId,
                  visibleSubject: getVisibleSubject(chpCur.subject),
                  aiCandidateAnswer: cachedChpIntel?.candidateAnswer,
                  aiDistractors: cachedChpIntel?.wrongGuesses,
                  aiConfidence: cachedChpIntel?.confidence,
                  aiShouldPass: cachedChpIntel?.shouldPass,
                  pool,
                });
                if (!decision.shouldBuzz) continue;
                scheduledAny = true;
                intendedBuzzAnswersRef.current.set(`chp-ans:${chp.qIdx}:${bot.seatId}`, {
                  spokenAnswer: decision.spokenAnswer,
                  confidence: decision.confidence,
                  buzzAt: Date.now(),
                });
                const isCalcHeavy = /\d{2,}|[=+\-*/÷×%]|\btính\b|\btổng\b|\btích\b/i.test(chpCur.q);
                const isEagerChpBuzz =
                  !isCalcHeavy &&
                  (decision.confidence >= 0.45 ||
                    bot.boldness >= 48 ||
                    bot.playstyle === "toc_do" ||
                    bot.playstyle === "but_pha");
                const startBuzzMs = isRetryWarm
                  ? 40 + Math.round(Math.random() * 140)
                  : isEagerChpBuzz
                  ? Math.max(45, Math.min(220, Math.round(decision.delayMs)))
                  : Math.max(150, Math.min(460, Math.round(decision.delayMs)));
                scheduleOrganicBuzzerSpam({
                  startDelayMs: startBuzzMs,
                  speed: bot.speed,
                  mood: mentalEval.mental.mood,
                  maxTaps: 8,
                  isStillOpen: () => {
                    const latestChp = liveStateRef.current?.cauHoiPhu;
                    return Boolean(
                      latestChp &&
                        latestChp.buzzOpen &&
                        latestChp.buzzedSeat == null &&
                        latestChp.qIdx === chp.qIdx &&
                        !latestChp.buzzedThisQuestion?.includes(bot.seatId)
                    );
                  },
                  onTap: () => {
                    const rec = intendedBuzzAnswersRef.current.get(`chp-ans:${chp.qIdx}:${bot.seatId}`);
                    if (rec) rec.buzzAt = Date.now();
                    emitBot({ kind: "buzz", seatId: bot.seatId });
                  },
                });
              }
              return { scheduledAny, missingCacheCount };
            };

            if (!executedKeysRef.current.has(key)) {
              executedKeysRef.current.add(key);
              const { scheduledAny, missingCacheCount } = tryPlanAndScheduleChpBuzz(false);
              // If Gemini batch had not settled when bell first opened, re-evaluate smoothly ~850ms later
              const rewarmKey = `chp-buzz-rewarm:${chp.qIdx}:${buzzedLen}`;
              if (!scheduledAny && missingCacheCount > 0 && !executedKeysRef.current.has(rewarmKey)) {
                executedKeysRef.current.add(rewarmKey);
                schedule(() => {
                  const latestChp = liveStateRef.current?.cauHoiPhu;
                  if (
                    !latestChp ||
                    latestChp.phase !== "question" ||
                    !latestChp.buzzOpen ||
                    latestChp.buzzedSeat != null ||
                    latestChp.qIdx !== chp.qIdx
                  ) {
                    return;
                  }
                  tryPlanAndScheduleChpBuzz(true);
                }, 850);
              }
            }

            // Final CHP question only: if < 6.2s remain on clock with nobody buzzing, boldest eligible bot takes a last-shot hypothesis
            const chpLimit = s.chpQuestionLimit === "unlimited" ? Infinity : 3;
            const isFinalChpQ = chp.qIdx + 1 >= chpLimit || chp.qIdx + 1 >= chp.questions.length;
            const chpRemMs =
              chp.timer?.startedAt != null
                ? Math.max(0, chp.timer.remainingMs - (Date.now() - chp.timer.startedAt))
                : chp.timer?.remainingMs ?? 15000;
            const lastShotKey = `chp-lastshot:${chp.qIdx}:${buzzedLen}`;
            if (isFinalChpQ && chpRemMs > 900 && chpRemMs <= 6200 && !executedKeysRef.current.has(lastShotKey)) {
              executedKeysRef.current.add(lastShotKey);
              const candidates = activeProfiles
                .filter((b) => Boolean(chp.tied?.includes(b.seatId)) && !chp.buzzedThisQuestion?.includes(b.seatId))
                .sort((a, b) => b.boldness - a.boldness);
              const gambleBot = candidates[0];
              if (gambleBot && gambleBot.boldness >= 45) {
                const cachedLast = getCachedBotIntel(
                  chpCur.q,
                  "cauHoiPhu",
                  undefined,
                  gambleBot.seatId,
                  gambleBot.playstyle,
                  gambleBot.tier
                );
                const fallbackShot =
                  cachedLast?.candidateAnswer ||
                  cachedLast?.wrongGuesses?.[0] ||
                  generateBlindContestantGuess({
                    domain,
                    mode: "oral",
                    questionText: chpCur.q,
                    visibleSubject: getVisibleSubject(chpCur.subject),
                    pool,
                    allowSkip: false,
                    forceConcreteGuess: true,
                    aiDistractors: cachedLast?.wrongGuesses,
                    forbiddenAnswers: Array.from(usedMatchGuessesRef.current),
                  });
                if (fallbackShot) {
                  intendedBuzzAnswersRef.current.set(`chp-ans:${chp.qIdx}:${gambleBot.seatId}`, {
                    spokenAnswer: fallbackShot,
                    confidence: cachedLast?.confidence ?? 0.35,
                    buzzAt: Date.now(),
                  });
                  scheduleOrganicBuzzerSpam({
                    startDelayMs: 90 + Math.round(Math.random() * 240),
                    speed: gambleBot.speed,
                    mood: evalMental(gambleBot, { isCauHoiPhu: true }).mental.mood,
                    maxTaps: 6,
                    isStillOpen: () => {
                      const lc = liveStateRef.current?.cauHoiPhu;
                      return Boolean(lc && lc.buzzOpen && lc.buzzedSeat == null && lc.qIdx === chp.qIdx);
                    },
                    onTap: () => emitBot({ kind: "buzz", seatId: gambleBot.seatId }),
                  });
                }
              }
            }
          } else if (chp.buzzedSeat != null) {
            const chpBot = bySeat.get(chp.buzzedSeat);
            const key = `chp-ans:${chp.qIdx}:${chp.buzzedSeat}`;
            if (chpBot && !executedKeysRef.current.has(key)) {
              executedKeysRef.current.add(key);
              void (async () => {
                const mentalEval = evalMental(chpBot, { isCauHoiPhu: true });
                let cachedChpAns = getCachedBotIntel(
                  chpCur.q,
                  "cauHoiPhu",
                  undefined,
                  chpBot.seatId,
                  chpBot.playstyle,
                  chpBot.tier
                );
                const intendedChp = intendedBuzzAnswersRef.current.get(key);
                if (!intendedChp?.spokenAnswer?.trim() && !cachedChpAns) {
                  const fetchedChp = await Promise.race<BlindBotIntelResult | null>([
                    fetchBotIntelForSeat({
                      questionText: chpCur.q,
                      visibleSubject: getVisibleSubject(chpCur.subject) ?? undefined,
                      subject: chpCur.subject ?? undefined,
                      round: "cauHoiPhu",
                      seatId: chpBot.seatId,
                      tier: chpBot.tier,
                      playstyle: chpBot.playstyle,
                      knowledge: chpBot.knowledge,
                      boldness: chpBot.boldness,
                      composure: chpBot.composure,
                      mood: mentalEval.mental.mood,
                      domain,
                      ...(chpCur.media ? { mediaUrl: chpCur.media } : {}),
                      ...(chpMediaKind ? { mediaKind: chpMediaKind } : {}),
                      ...(chpVisualClues ? { visualClueTexts: chpVisualClues } : {}),
                    }),
                    new Promise<null>((resolve) => setTimeout(() => resolve(null), 2100)),
                  ]);
                  if (fetchedChp) {
                    cachedChpAns = fetchedChp;
                  }
                }
                const checkActiveChp = liveStateRef.current?.cauHoiPhu;
                if (!checkActiveChp || checkActiveChp.buzzedSeat !== chpBot.seatId || checkActiveChp.qIdx !== chp.qIdx) {
                  return;
                }
                const prob = intendedChp?.confidence ?? cachedChpAns?.confidence ?? 0.58;
                const chpAccepted = (chpCur as { acceptedAnswers?: string[] }).acceptedAnswers;
                // 100% BLIND CHP ANSWER: prioritizes real Gemini Multimodal reasoning over random local fallback
                const rawChp =
                  intendedChp && intendedChp.spokenAnswer.trim()
                    ? intendedChp.spokenAnswer
                    : cachedChpAns?.candidateAnswer && !cachedChpAns.shouldPass
                    ? cachedChpAns.candidateAnswer
                    : cachedChpAns?.wrongGuesses?.[0] ||
                      generateBlindContestantGuess({
                        domain,
                        mode: "oral",
                        questionText: chpCur.q,
                        visibleSubject: getVisibleSubject(chpCur.subject),
                        pool,
                        allowSkip: false,
                        forceConcreteGuess: true,
                        aiDistractors: cachedChpAns?.wrongGuesses,
                        forbiddenAnswers: Array.from(usedMatchGuessesRef.current),
                      });
                let isCorrect = isBlindAnswerCorrect(rawChp, chpCur.a, chpAccepted);
                const chpMatchTier = inferMatchTierFromBotTiers(activeProfiles.map((p) => p.tier));
                const chpJudgePromise = judgeContestantAnswer({
                  questionText: chpCur.q,
                  officialAnswer: chpCur.a,
                  acceptedAnswers: chpAccepted,
                  contestantAnswer: rawChp,
                  round: "cauHoiPhu",
                  matchTier: chpMatchTier,
                  enableSemanticAi: true,
                });
                if (!isCorrect && rawChp.trim()) {
                  recordUsedMatchGuess(rawChp);
                }
                const oralEval = evaluateOralConfidenceAndTiming({
                  profile: chpBot,
                  mentalEval,
                  isCorrect,
                  prob,
                  questionLength: chpCur.q?.length ?? 70,
                  round: "cauHoiPhu",
                  maxBudgetMs: 2800,
                });
                const spoken = formatNaturalSpokenAnswer({
                  rawAnswer: rawChp,
                  isCorrect,
                  mood: mentalEval.mental.mood,
                  confidence: oralEval.confidence,
                  round: "cauHoiPhu",
                });
                const chpHoldRemMs = chp.buzzHoldUntil
                  ? Math.min(550, Math.max(0, chp.buzzHoldUntil - Date.now()))
                  : 420;
                scheduleTtsAware(
                  () => {
                    const latestChp = liveStateRef.current?.cauHoiPhu;
                    if (!latestChp || latestChp.buzzedSeat !== chpBot.seatId) return;
                    const moodMeta = BOT_MOOD_META[mentalEval.mental.mood];
                    addLog(
                      `🏆🤖 ${getSeatName(chpBot.seatId)} [${moodMeta.icon} ${moodMeta.label}${oralEval.loudShout ? " 🔊Tự tin" : ""}] CHP trả lời: "${spoken}"`
                    );
                    const spId = speakContestantAnswer(
                      liveStateRef.current!,
                      chpBot.seatId,
                      "cauHoiPhu",
                      "Câu Hỏi Phụ",
                      spoken,
                      isCorrect,
                      mentalEval.mental.mood,
                      false,
                      false,
                      { confidence: oralEval.confidence, loudShout: oralEval.loudShout }
                    );
                    setLatestBotSpeech({
                      id: `${key}-${Date.now()}`,
                      seatId: chpBot.seatId,
                      seatName: getSeatName(chpBot.seatId),
                      roundLabel: "Câu Hỏi Phụ",
                      spokenAnswer: spoken,
                      correctAnswer: chpCur.a,
                      isCorrect,
                      mood: mentalEval.mental.mood,
                      autoGraded: autoJudgeRef.current,
                      correctAction: { type: "chp:correct" },
                      wrongAction: { type: "chp:wrong" },
                      timestamp: Date.now(),
                    });
                    if (autoJudgeRef.current) {
                      const chpTtsOn = Boolean(liveStateRef.current?.ttsSettings?.enabled);
                      waitForContestantSpeechDone(
                        spId,
                        () => {
                          void (async () => {
                            const chpJudgeRes = await chpJudgePromise;
                            isCorrect = chpJudgeRes.isCorrect;
                            const checkChp = liveStateRef.current?.cauHoiPhu;
                            if (!checkChp || checkChp.buzzedSeat !== chpBot.seatId) return;
                            if (chpJudgeRes.source === "ai_judge") {
                              addLog(`⚖️ Ban Cố Vấn (${chpJudgeRes.matchTier}): ${isCorrect ? "ĐÚNG" : "SAI"} — ${chpJudgeRes.reason}`);
                            }
                            if (!chpTtsOn) {
                              sendOlympiaAction(isCorrect ? "chp:correct" : "chp:wrong");
                              return;
                            }
                            const chpActorName = getSeatName(chpBot.seatId);
                            const padLine = isCorrect
                              ? `Đó là câu trả lời của bạn ${chpActorName}... Hãy cùng xem đáp án!`
                              : `Bạn ${chpActorName} đã đưa ra câu trả lời rất nhanh... Liệu có chính xác không?`;
                            speakMcPreVerdictAndWait(
                              padLine,
                              "ngoc_huy",
                              true,
                              undefined,
                              () => {
                                const checkChp2 = liveStateRef.current?.cauHoiPhu;
                                if (!checkChp2 || checkChp2.buzzedSeat !== chpBot.seatId) return;
                                sendOlympiaAction(isCorrect ? "chp:correct" : "chp:wrong");
                              },
                              Math.max(5500, estimateReadingMs(padLine, true) + 2400)
                            );
                          })();
                        },
                        300,
                        chpTtsOn ? Math.max(7000, spoken.length * 95 + 3200) : 1200
                      );
                    }
                  },
                  Math.max(180, Math.min(480, chpHoldRemMs)),
                  ttsEnabled,
                  12000
                );
              })();
            }
          }
        }
      }
      // Câu Hỏi Phụ 15s timeout without buzz -> MC announces the answer before advancing
      if (
        round === "cauHoiPhu" &&
        s.cauHoiPhu?.phase === "question" &&
        s.cauHoiPhu.buzzedSeat == null &&
        s.cauHoiPhu.qIdx >= 0 &&
        s.cauHoiPhu.timer?.startedAt != null &&
        Date.now() - s.cauHoiPhu.timer.startedAt >= s.cauHoiPhu.timer.remainingMs &&
        autoHost
      ) {
        const chp = s.cauHoiPhu;
        const rawChpAns = chp.questions?.[chp.qIdx]?.a?.trim();
        const timeoutKey = `chp-timeout-ans:${chp.qIdx}`;
        if (rawChpAns && !executedKeysRef.current.has(timeoutKey)) {
          executedKeysRef.current.add(timeoutKey);
          const cleanChpAns = formatFullOlympiaAnswer(rawChpAns) || rawChpAns;
          const timeoutLine = `Đã hết 15 giây nhưng chưa có tín hiệu chuông nào! Đáp án của câu hỏi phụ này là: ${cleanChpAns}.`;
          emitOptionalMcLine(s, timeoutLine, "cauHoiPhu", "ngoc_huy", true);
          if (ttsEnabled) {
            pendingMcStartUntilRef.current = Date.now() + 3000;
            mcQuietSinceRef.current = 0;
          }
        }
      }
      // Câu Hỏi Phụ occasional light MC banter on result (comfortable pacing room)
      if (
        round === "cauHoiPhu" &&
        s.cauHoiPhu?.phase === "result" &&
        s.cauHoiPhu.qIdx >= 0 &&
        autoHost &&
        ttsEnabled
      ) {
        const chp = s.cauHoiPhu;
        const banterKey = `chp-banter:${chp.qIdx}`;
        if (!executedKeysRef.current.has(banterKey)) {
          executedKeysRef.current.add(banterKey);
          const chpQText = chp.questions?.[chp.qIdx]?.q || "";
          const banter =
            Math.random() < 0.32
              ? buildContextualMcBanter({
                  questionText: chpQText,
                  correctCount: chp.winner != null ? 1 : 0,
                  aiBanterHook: getCachedBotIntel(chpQText, "cauHoiPhu")?.banterHook,
                })
              : null;
          if (banter) {
            const askWaitMs = estimateReadingMs(banter.askText, true) + 3000;
            const replyWaitMs = estimateReadingMs(banter.contestantReply, true) + 2500;
            const punchWaitMs = estimateReadingMs(banter.punchline, true) + 2500;
            banterActiveUntilRef.current = Date.now() + askWaitMs + replyWaitMs + punchWaitMs;
            scheduleTtsAware(
              () => {
                const stB = liveStateRef.current;
                if (!stB || stB.cauHoiPhu?.phase !== "result" || stB.cauHoiPhu?.qIdx !== chp.qIdx) {
                  banterActiveUntilRef.current = 0;
                  return;
                }
                speakMcPreVerdictAndWait(
                  banter.askText,
                  banter.role,
                  true,
                  undefined,
                  () => {
                    const stB2 = liveStateRef.current;
                    if (!stB2 || stB2.cauHoiPhu?.phase !== "result" || stB2.cauHoiPhu?.qIdx !== chp.qIdx) {
                      banterActiveUntilRef.current = 0;
                      return;
                    }
                    const tiedSeats = stB2.cauHoiPhu.tied || [0];
                    const replySeat = tiedSeats[Math.floor(Math.random() * tiedSeats.length)] ?? 0;
                    const spBId = speakContestantAnswer(
                      stB2,
                      replySeat,
                      "cauHoiPhu",
                      "Giao lưu MC",
                      banter.contestantReply,
                      true,
                      "calm",
                      false,
                      banter.allSayNo
                    );
                    waitForContestantSpeechDone(
                      spBId,
                      () => {
                        const stB3 = liveStateRef.current;
                        if (!stB3 || stB3.cauHoiPhu?.phase !== "result" || stB3.cauHoiPhu?.qIdx !== chp.qIdx) {
                          banterActiveUntilRef.current = 0;
                          return;
                        }
                        emitOptionalMcLine(stB3, banter.punchline, "cauHoiPhu", banter.role, true);
                        pendingMcStartUntilRef.current = Date.now() + 3000;
                        mcQuietSinceRef.current = 0;
                        banterActiveUntilRef.current = 0;
                      },
                      180,
                      replyWaitMs
                    );
                  },
                  askWaitMs
                );
              },
              700,
              true,
              Math.max(12000, askWaitMs + 6000)
            );
          }
        }
      }
      // Câu Hỏi Phụ explanation narration on result
      if (
        round === "cauHoiPhu" &&
        s.cauHoiPhu?.phase === "result" &&
        s.cauHoiPhu.qIdx >= 0 &&
        s.cauHoiPhu.questions?.[s.cauHoiPhu.qIdx]?.explanation?.trim() &&
        autoHost
      ) {
        const chp = s.cauHoiPhu;
        const expText = chp.questions[chp.qIdx].explanation!.trim();
        const chpExpKey = `chp-exp:${chp.qIdx}`;
        if (!executedKeysRef.current.has(chpExpKey)) {
          executedKeysRef.current.add(chpExpKey);
          scheduleTtsAware(
            () => {
              const latestState = liveStateRef.current;
              if (!latestState || latestState.cauHoiPhu?.phase !== "result") return;
              addLog(`💡 Giải thích Câu hỏi phụ ${chp.qIdx + 1}: ${expText}`);
              broadcastSubtitle({
                kind: "explanation",
                roundLabel: "Giải thích Câu hỏi phụ",
                text: expText,
                ttsEnabled: Boolean(latestState.ttsSettings?.enabled),
              });
              emitOptionalMcLine(latestState, `Giải thích đáp án: ${expText}`, "cauHoiPhu", "ngoc_huy", true);
              if (Boolean(latestState.ttsSettings?.enabled)) {
                pendingMcStartUntilRef.current = Date.now() + 3000;
                mcQuietSinceRef.current = 0;
              }
            },
            700,
            ttsEnabled,
            16000
          );
        }
      }
    },
    [
      addLog,
      broadcastSubtitle,
      crowdAudioEnabled,
      emitBot,
      emitOptionalMcLine,
      schedule,
      scheduleTtsAware,
      sendOlympiaAction,
      speakContestantAnswer,
    ]
  );

  // Reset when room changes or master toggle turns off
  useEffect(() => {
    executedKeysRef.current.clear();
    ttExpOrderRef.current.clear();
    clearScheduledTimers();
    if (!botsMasterEnabled) {
      setLatestBotSpeech(null);
      setAutoHostStatus("");
      setWaitingForHuman(false);
    } else if (liveStateRef.current) {
      processLiveState(liveStateRef.current);
    }
  }, [code, botsMasterEnabled, autoHostEnabled, autoJudgeAndStrategy, clearScheduledTimers, processLiveState]);

  useEffect(() => {
    completedSummaryRoundsRef.current.clear();
  }, [code]);

  // Direct live subscription on olympiaSocketRef (bypasses throttled React olympiaState!)
  useEffect(() => {
    const sock = olympiaSocketRef.current;
    if (!active || !sock) return;
    const onLiveState = (s: OlympiaState) => {
      processLiveState(s);
    };
    sock.on("state", onLiveState);
    if (olympiaState) {
      processLiveState(olympiaState);
    }
    return () => {
      sock.off("state", onLiveState);
    };
  }, [active, olympiaSocketRef, olympiaSocketVersion, olympiaState, processLiveState]);

  // Lightweight 600ms expiry watcher when Auto-Host is ON so timer expiration triggers immediately
  useEffect(() => {
    if (!active || !botsMasterEnabled || !autoHostEnabled) return;
    const id = setInterval(() => {
      if (liveStateRef.current) {
        processLiveState(liveStateRef.current);
      }
    }, 600);
    return () => clearInterval(id);
  }, [active, botsMasterEnabled, autoHostEnabled, processLiveState]);

  // Auto-close Về Đích video modal immediately when DisplayScreen finishes playing the video
  // (listens to both same-window CustomEvent and cross-iframe postMessage from /olympia/display)
  useEffect(() => {
    if (typeof window === "undefined") return;
    const closeIfMatching = (detail?: { turnIdx?: number; qIdx?: number; autoClose?: boolean } | null) => {
      if (detail?.autoClose === false) return;
      const curVd = liveStateRef.current?.veDich;
      if (!curVd || !curVd.videoModal?.open) return;
      if (detail?.turnIdx != null && curVd.turnIdx !== detail.turnIdx) return;
      if (detail?.qIdx != null && curVd.qIdx !== detail.qIdx) return;
      sendOlympiaAction("vd:closeVideo");
    };
    const onVdVideoEnded = (ev: Event) => {
      closeIfMatching((ev as CustomEvent<{ turnIdx?: number; qIdx?: number; autoClose?: boolean }>).detail);
    };
    const onWindowMessage = (ev: MessageEvent) => {
      if (ev.data && typeof ev.data === "object" && ev.data.type === "OLYMPIA_VD_VIDEO_ENDED") {
        closeIfMatching(ev.data as { turnIdx?: number; qIdx?: number; autoClose?: boolean });
      }
    };
    window.addEventListener("olympia:vd-video-ended", onVdVideoEnded);
    window.addEventListener("message", onWindowMessage);
    return () => {
      window.removeEventListener("olympia:vd-video-ended", onVdVideoEnded);
      window.removeEventListener("message", onWindowMessage);
    };
  }, [sendOlympiaAction]);

  const enabledBotCount = useMemo(
    () =>
      botsMasterEnabled
        ? profiles.filter((p) => p.enabled && p.seatId < seatCount).length
        : 0,
    [botsMasterEnabled, profiles, seatCount]
  );

  return {
    botsMasterEnabled,
    setBotsMasterEnabled,
    autoJudgeAndStrategy,
    setAutoJudgeAndStrategy,
    autoHostEnabled,
    setAutoHostEnabled,
    crowdAudioEnabled,
    setCrowdAudioEnabled: setCrowdAudioEnabledPref,
    autoHostStatus,
    waitingForHuman,
    skipOpeningCeremony,
    profiles: profiles.slice(0, seatCount),
    enabledBotCount,
    mentalStates,
    latestBotSpeech,
    dismissBotSpeech: () => setLatestBotSpeech(null),
    updateProfile,
    setSeatTier,
    applyRoomPreset,
  };
}
