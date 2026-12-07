"use client";

import { useState, useRef, useEffect, useLayoutEffect, useCallback } from "react";
import dynamic from "next/dynamic";
import { ROUND_LABELS, type OlympiaState, type RulesetId, type AudioSeason } from "@/lib/olympia/types";
import { RULESETS } from "@/lib/olympia/rulesets";
import { parseVcnvAnswer, stripVcnvLetterCount, cleanVcnvWord } from "@/lib/olympia/engine";
import { useOlympiaAudio, useOlympiaSocket } from "./hooks";
import { ChpDrawLotsBoard } from "./ChpDrawLotsBoard";
import { CircularTimer, MediaView, ScoreStrip, SEAT_COLORS, Timer, activeSeats, seatName, resolveMediaUrl } from "./ui";
import { getCurrentQuestionMedia } from "./HostConsole";
import { useOlympiaCameraState } from "./studio/useOlympiaCamera";
import {
  computeZeroLagElapsedMs,
  Vtv3ChalkboardBackdrop,
  Vtv3ChalkboardQuestionFrame,
  ClassicUnifiedLowerThird,
  UnifiedOlympiaAnswerOverlay,
  Vtv3ClassicSingleAnswerBar,
  Vtv3ClassicSummaryGraphic,
  VcnvCountdownGraphic,
  VcnvAnswerRevealGraphic,
  TangTocQuestionGraphic,
  TangTocRankedAnswersGraphic,
  GlossyBlackDomeButton,
  BlueSquareNumberBadge,
  SummaryLowerThirdGraphic,
  EconovaLowerThirdV3,
  VeDichSlantedGridGraphic,
  V3SingleAnswerBar,
  Olympia22BackgroundBackdrop,
  BroadcastRoundIntroOverlay,
  AwardsCeremonyLowerThird,
} from "./Vtv3BroadcastGraphics";
import { preloadOlympiaIntroVideos } from "@/lib/olympia/assetCache";
import { playCrowdReaction } from "@/lib/olympia/crowd-audio";
import { getVcnvUnit } from "@/lib/olympia/engine";
import {
  isTtsEnabled,
  setTtsEnabled,
  speakTTS,
  speakOlympiaTTS,
  speakOlympiaTTSAsync,
  playContestantVoiceAsync,
  unlockOlympiaTTS,
  cancelTTS,
  cancelQuestionTTS,
  resetOlympiaTtsSession,
  speakSmartQuestion,
  prefetchOlympiaTtsAudio,
  smoothStopOlympiaTTS,
  speakOlympiaResult,
  speakRoundIntroTTS,
  formatFullOlympiaAnswer,
  summarizeOlympiaAnswer,
  handleBuzzerInterrupt,
  handleVcnvBellInterrupt,
  cancelVcnvBellInterrupt,
  evaluateVcnvQuestionReadState,
  resetQuestionReadProgress,
  hasPendingIntroOrBridgeSpeech,
  scheduleDramaticStealCall,
  cancelDramaticStealCall,
  speakCnvBells,
  buildVeDichDetailedVerdict,
  buildVeDichHopeStarPrompt,
  buildVeDichHopeStarActivatedCallout,
  buildVeDichMcEncouragementSegment,
  buildVeDichNoHopeStarPreQuestion,
  generateVeDichStealPrompt,
  pickHypeFiller,
  groupContestantAnswers,
  generateGroupedAnswerCommentary,
  generateTangTocTimeCallout,
  resolveTurnHosts,
  buildLobbyGreetingScript,
  buildOpeningDuoScript,
  buildContestantIntroStepSegment,
  buildPostIntroBreatherScript,
  buildKhoiDongTurnBridgeSegment,
  buildKhoiDongInterTurnScoreReadout,
  buildKhoiDongFinalScoreTransitionSegment,
  buildVcnvGridRevealBridgeSegments,
  buildVcnvRowBridgeSegment,
  buildTangTocBridgeSegment,
  buildTangTocFinalSuspenseSegment,
  buildGroupedScoreAwardAnnouncement,
  formatCnvVerdictSpoken,
  buildVeDichBridgeSegment,
  buildRoundCompleteBridgeSegment,
  speakDualMcScript,
  speakDualMcScriptAsync,
  setGlobalCustomTtsScripts,
  pauseOlympiaTTS,
  resumeOlympiaTTS,
  skipOlympiaTTS,
  advanceOlympiaTTS,
  setOlympiaTtsVolume,
  replayCurrentQuestionTTS,
  getTtsBaseRate,
  getSummaryTtsRateScale,
  buildScoreSummaryStepSegment,
  buildScoreSummaryCommentary,
  buildPostMatchMcOpeningSegment,
  buildPostMatchContestantSummarySegment,
  buildAwardTierScript,
} from "@/lib/olympia/tts";

const OlympiaStudio3DScene = dynamic(() => import("./OlympiaStudio3DScene"), {
  ssr: false,
  loading: () => (
    <div className="absolute inset-0 flex items-center justify-center bg-[#020510] text-amber-300 text-sm font-bold">
      Đang kết nối Trường quay 3D…
    </div>
  ),
});

function hasActiveRoundContent(state: OlympiaState): boolean {
  if (
    state.stage !== "playing" ||
    !state.currentRound ||
    state.summaryState?.active ||
    (state.roundStatus[state.currentRound] === "done" &&
      !(state.currentRound === "vcnv" && state.vcnv && (state.vcnv.phase === "done" || state.vcnv.solvedBy != null)))
  ) {
    return false;
  }

  switch (state.currentRound) {
    case "khoiDong": {
      const kd = state.khoiDong;
      if (!kd || !kd.started || kd.phase === "segmentDone" || kd.phase === "intro") return false;
      // Trong 3.5s đầu khi âm ready đang phát (kdIntroTimer đang chạy), đồ hoạ hạ 1/3 CHƯA HIỆN.
      // Hết 3.5s, kdIntroTimer biến mất và âm open_question phát, đồ hoạ mới bung mở ở trạng thái Câu 0/6 ruột trống.
      if (state.kdIntroTimer && (state.kdIntroTimer.remainingMs > 0 || state.kdIntroTimer.startedAt)) return false;
      return true;
    }
    case "vcnv": {
      const v = state.vcnv;
      if (!v) return false;
      return (
        v.phase === "grid" ||
        v.phase === "selecting" ||
        v.phase === "question" ||
        v.phase === "waitingAnswer" ||
        v.phase === "answers" ||
        v.phase === "done" ||
        Boolean(v.answersRevealed)
      );
    }
    case "tangToc": {
      const tt = state.tangToc;
      if (!tt) return false;
      return tt.phase === "question" || tt.phase === "ranking" || tt.phase === "graded";
    }
    case "veDich": {
      const vd = state.veDich;
      if (!vd || vd.phase === "seatDone" || vd.phase === "idle") return false;
      return (
        vd.phase === "choosing" ||
        vd.phase === "packageReady" ||
        vd.phase === "thinking" ||
        vd.phase === "stealing" ||
        vd.phase === "result"
      );
    }
    case "cauHoiPhu": {
      const chp = state.cauHoiPhu;
      if (!chp) return false;
      if (chp.phase === "drawLots") return false;
      return chp.phase === "question" || chp.phase === "result";
    }
    default:
      return false;
  }
}


function ContestantIntroChyron({ state }: { state: OlympiaState }) {
  if (!state.entranceState?.active) return null;
  const currentIdx = Math.min(
    Math.max(0, state.entranceState.currentSeatIdx ?? 0),
    Math.max(0, state.seats.length - 1)
  );
  const currentSeat = state.seats[currentIdx];
  if (!currentSeat) return null;

  const seatName = currentSeat.name || `Thí sinh ${currentIdx + 1}`;
  const seatSchool = currentSeat.school?.trim();
  const seatNumber = currentIdx + 1;
  const seatColor = SEAT_COLORS[currentIdx] || "#00f0ff";

  return (
    <div className="absolute bottom-6 left-0 right-0 z-40 flex justify-center px-4 pointer-events-none">
      <div className="w-full max-w-2xl rounded-2xl border border-white/20 shadow-[0_10px_35px_rgba(0,0,0,0.8)] backdrop-blur-xl bg-gradient-to-r from-slate-950/95 via-[#0b1636]/95 to-slate-950/95 overflow-hidden flex items-stretch">
        {/* Seat Number Tag */}
        <div
          className="w-16 sm:w-20 shrink-0 flex flex-col items-center justify-center font-black border-r border-white/10"
          style={{ background: `linear-gradient(135deg, ${seatColor}33, ${seatColor}11)` }}
        >
          <span className="text-[10px] sm:text-xs text-slate-300 uppercase tracking-widest">Vị trí</span>
          <span className="text-2xl sm:text-3xl font-black" style={{ color: seatColor }}>
            {seatNumber}
          </span>
        </div>

        {/* Contestant Name & School */}
        <div className="flex-1 py-3 px-4 sm:px-6 flex flex-col justify-center min-w-0">
          <div className="flex items-center gap-2">
            <span className="text-amber-400 text-sm sm:text-base">👑</span>
            <h3
              className="text-lg sm:text-2xl font-black tracking-wide truncate text-white"
              style={{
                textShadow: "0 2px 8px rgba(0,0,0,0.8)",
              }}
            >
              {seatName}
            </h3>
          </div>
          {seatSchool && (
            <div className="flex items-center gap-2 mt-0.5">
              <span className="text-cyan-300 font-bold text-xs sm:text-sm tracking-wide truncate flex items-center gap-1.5">
                <span>🏫</span>
                <span>{seatSchool}</span>
              </span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export default function DisplayScreen({ code }: { code: string }) {
  const { state, join, connected, emit, serverNow } = useOlympiaSocket({ code, role: "display" });
  const isExplicitMuteParam =
    typeof window !== "undefined" &&
    (new URLSearchParams(window.location.search).get("mute") === "1" ||
      new URLSearchParams(window.location.search).get("audio") === "0");
  const isSandboxParam =
    typeof window !== "undefined" &&
    (window.location.search.includes("sandbox=1") ||
      window.location.search.includes("preview=1") ||
      window.self !== window.top);
  const [audioOn, setAudioOn] = useState(!isExplicitMuteParam);
  const [rawTtsActive, setTtsActive] = useState<boolean>(() => !isExplicitMuteParam && isTtsEnabled());
  const displayTabIdRef = useRef<string>(
    `disp-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  );
  const [hasAudioLeadership, setHasAudioLeadership] = useState<boolean>(true);
  const ttsActive = rawTtsActive && hasAudioLeadership;
  const effectiveAudioOn = audioOn && hasAudioLeadership;
  const [audioUnlocked, setAudioUnlocked] = useState<boolean>(() => isExplicitMuteParam);
  const openingGreetingSpokenRef = useRef<boolean>(false);
  const openingDuoNeedsRecoveryRef = useRef<boolean>(false);
  const openingDuoInFlightRef = useRef<boolean>(false);
  const entranceSeatNeedsRecoveryRef = useRef<number | null>(null);
  const entranceSeatInFlightRef = useRef<number | null>(null);
  const roundIntroNeedsRecoveryRef = useRef<boolean>(false);
  const roundIntroInFlightRef = useRef<boolean>(false);
  const kdBridgeNeedsRecoveryRef = useRef<boolean>(false);
  const kdBridgeInFlightKeyRef = useRef<string | null>(null);
  const explicitStopSeqRef = useRef<number>(0);
  const lastQuestionRef = useRef<string>("");
  const prevCommandSeqRef = useRef<number>(-1);
  const handledTimeoutsRef = useRef<Set<string>>(new Set());
  const timeoutDelayTimerRef = useRef<NodeJS.Timeout | null>(null);
  const prevSpokenRoundRef = useRef<string | null>(null);
  const spokenBridgeKeysRef = useRef<Set<string>>(new Set());
  const lastSpokenEntranceSeatRef = useRef<number>(-1);
  const wasEntranceActiveRef = useRef<boolean>(false);
  const postIntroBreatherSpokenRef = useRef<boolean>(false);
  const prevKdTransitionRef = useRef<{
    round: string | null;
    bannerSeq: number;
    segIdx: number | null;
    phase: string | null;
    started: boolean;
  }>({
    round: null,
    bannerSeq: 0,
    segIdx: null,
    phase: null,
    started: false,
  });
  const audioUnlockedRef = useRef<boolean>(isExplicitMuteParam);
  const latestStateRef = useRef<OlympiaState | null>(null);
  const latestTtsActiveRef = useRef<boolean>(ttsActive);
  const latestSeasonRef = useRef<string>("O26");
  const prevStageRef = useRef<OlympiaState["stage"] | null>(null);
  const prevBannerSeqRef = useRef<number>(0);

  const urlRuleset =
    typeof window !== "undefined"
      ? (new URLSearchParams(window.location.search).get("ruleset") as RulesetId | null)
      : null;
  const urlSeason =
    typeof window !== "undefined"
      ? (urlRuleset && RULESETS[urlRuleset]?.audioSeason) ||
        (new URLSearchParams(window.location.search).get("season") as AudioSeason | null)
      : null;

  const effectiveAudioSeason =
    (state?.rulesetId && RULESETS[state.rulesetId]?.audioSeason) ||
    join?.audioSeason ||
    urlSeason ||
    "O26";
  const effectiveTtsSeason = state?.rulesetId || urlRuleset || effectiveAudioSeason;

  latestStateRef.current = state;
  latestTtsActiveRef.current = ttsActive;
  latestSeasonRef.current = effectiveAudioSeason;

  const speakEntranceSeatWithRecovery = useCallback(
    (
      seatIdx: number,
      seats: OlympiaState["seats"],
      season: string,
      isRecovery: boolean = false
    ) => {
      if (isExplicitMuteParam) return;
      const segment = buildContestantIntroStepSegment(seats, seatIdx);
      if (!segment) return;

      entranceSeatNeedsRecoveryRef.current = null;
      entranceSeatInFlightRef.current = seatIdx;
      void speakDualMcScriptAsync([segment], {
        season,
        preferServer: true,
        queueAfterActive: true,
      }).then((ok) => {
        if (entranceSeatInFlightRef.current === seatIdx) {
          entranceSeatInFlightRef.current = null;
        }
        if (!ok && !isRecovery) {
          const cur = latestStateRef.current;
          if (
            cur?.stage === "playing" &&
            cur.entranceState?.active &&
            (cur.entranceState.currentSeatIdx ?? 0) === seatIdx &&
            !cur.roundIntroDoneAt &&
            !cur.banner &&
            !cur.entranceCompleted &&
            latestTtsActiveRef.current &&
            !isExplicitMuteParam
          ) {
            if (audioUnlockedRef.current) {
              if (seatIdx === 0 && openingDuoNeedsRecoveryRef.current) {
                entranceSeatNeedsRecoveryRef.current = seatIdx;
              } else {
                speakEntranceSeatWithRecovery(seatIdx, cur.seats, latestSeasonRef.current, true);
              }
            } else {
              entranceSeatNeedsRecoveryRef.current = seatIdx;
            }
          }
        }
      });
    },
    [isExplicitMuteParam]
  );

  const triggerOpeningDuo = useCallback(
    (
      roomName: string | undefined,
      season: string,
      seatCount?: number,
      queueAfterActive: boolean = false,
      isRecovery: boolean = false
    ) => {
      if (isExplicitMuteParam) return;
      openingGreetingSpokenRef.current = true;
      openingDuoNeedsRecoveryRef.current = false;
      openingDuoInFlightRef.current = true;
      const script = buildOpeningDuoScript({ roomName, seatCount });
      void speakDualMcScriptAsync(script, {
        season,
        preferServer: true,
        queueAfterActive,
      }).then((ok) => {
        openingDuoInFlightRef.current = false;
        if (!ok && !isRecovery) {
          const cur = latestStateRef.current;
          if (
            cur?.stage === "playing" &&
            !cur.roundIntroDoneAt &&
            !cur.banner &&
            !cur.entranceCompleted &&
            (!cur.entranceState?.active || cur.entranceState.currentSeatIdx === 0) &&
            latestTtsActiveRef.current &&
            !isExplicitMuteParam
          ) {
            if (audioUnlockedRef.current && !openingDuoNeedsRecoveryRef.current) {
              openingDuoNeedsRecoveryRef.current = false;
              const shouldCancelQueuedEntrance =
                Boolean(cur.entranceState?.active) && entranceSeatInFlightRef.current === 0;
              triggerOpeningDuo(
                cur.name,
                latestSeasonRef.current,
                cur.seats?.length,
                shouldCancelQueuedEntrance ? false : Boolean(cur.entranceState?.active),
                true
              );
              const curSeatIdx = cur.entranceState?.active
                ? (cur.entranceState.currentSeatIdx ?? 0)
                : null;
              if (
                curSeatIdx !== null &&
                entranceSeatNeedsRecoveryRef.current === curSeatIdx &&
                entranceSeatInFlightRef.current !== curSeatIdx
              ) {
                entranceSeatNeedsRecoveryRef.current = null;
                speakEntranceSeatWithRecovery(curSeatIdx, cur.seats, latestSeasonRef.current, true);
              }
            } else {
              openingDuoNeedsRecoveryRef.current = true;
            }
          }
        }
      });
    },
    [isExplicitMuteParam, speakEntranceSeatWithRecovery]
  );

  const recoverBlockedOpeningDuo = useCallback(() => {
    if (isExplicitMuteParam) return;
    const cur = latestStateRef.current;
    if (!cur || cur.stage !== "playing" || !latestTtsActiveRef.current) return;
    if (cur.roundIntroDoneAt || cur.banner || cur.entranceCompleted) {
      return;
    }

    const entranceActive = Boolean(cur.entranceState?.active);
    const curSeatIdx = entranceActive ? (cur.entranceState?.currentSeatIdx ?? 0) : null;
    const canRecoverOpening =
      (!entranceActive || curSeatIdx === 0) &&
      (!openingGreetingSpokenRef.current ||
        (openingDuoNeedsRecoveryRef.current && !openingDuoInFlightRef.current));

    if (canRecoverOpening) {
      openingDuoNeedsRecoveryRef.current = false;
      const shouldCancelQueuedEntrance =
        entranceActive && entranceSeatInFlightRef.current === curSeatIdx;
      triggerOpeningDuo(
        cur.name,
        latestSeasonRef.current,
        cur.seats?.length,
        shouldCancelQueuedEntrance ? false : entranceActive,
        true
      );
    }

    if (
      entranceActive &&
      curSeatIdx !== null &&
      entranceSeatNeedsRecoveryRef.current === curSeatIdx &&
      entranceSeatInFlightRef.current !== curSeatIdx
    ) {
      entranceSeatNeedsRecoveryRef.current = null;
      speakEntranceSeatWithRecovery(curSeatIdx, cur.seats, latestSeasonRef.current, true);
    }
  }, [isExplicitMuteParam, speakEntranceSeatWithRecovery, triggerOpeningDuo]);

  const recoverBlockedRoundSpeech = useCallback(() => {
    if (isExplicitMuteParam) return;
    const cur = latestStateRef.current;
    if (!cur || cur.stage !== "playing" || !latestTtsActiveRef.current) return;
    if (cur.banner || !cur.roundIntroDoneAt || cur.introStandby || !cur.currentRound) {
      return;
    }

    const round = cur.currentRound;
    const expectedBannerSeq = cur.bannerSeq ?? 0;
    const isKdPreQ1 =
      round === "khoiDong" &&
      Boolean(cur.khoiDong) &&
      cur.khoiDong!.phase !== "segmentDone" &&
      !cur.khoiDong!.questionRevealed &&
      (cur.khoiDong!.qIdx ?? -1) < 0;

    if (roundIntroNeedsRecoveryRef.current && !roundIntroInFlightRef.current) {
      const canRecoverRoundIntro =
        round === "khoiDong" ? isKdPreQ1 : cur.roundStatus?.[round] !== "done";
      if (canRecoverRoundIntro) {
        roundIntroNeedsRecoveryRef.current = false;
        roundIntroInFlightRef.current = true;
        const stopSeq = explicitStopSeqRef.current;
        void speakRoundIntroTTS(round, {
          season: latestSeasonRef.current,
          rulesetId: cur.rulesetId,
          seatCount: activeSeats(cur).length,
          tangTocTimers: RULESETS[cur.rulesetId]?.tangToc?.timers,
          vars:
            round === "vcnv" && cur.vcnv
              ? {
                  soChuCai: cur.vcnv.keywordLength || undefined,
                  donViTuKhoa: getVcnvUnit(cur.vcnv.keyword || ""),
                }
              : undefined,
        }).then((ok) => {
          roundIntroInFlightRef.current = false;
          if (!ok && stopSeq === explicitStopSeqRef.current) {
            const latest = latestStateRef.current;
            if (
              latest?.stage === "playing" &&
              latest.currentRound === round &&
              (latest.bannerSeq ?? 0) === expectedBannerSeq &&
              !latest.banner &&
              Boolean(latest.roundIntroDoneAt) &&
              latestTtsActiveRef.current &&
              !isExplicitMuteParam &&
              (round !== "khoiDong" ||
                (latest.khoiDong &&
                  latest.khoiDong.phase !== "segmentDone" &&
                  !latest.khoiDong.questionRevealed &&
                  (latest.khoiDong.qIdx ?? -1) < 0))
            ) {
              roundIntroNeedsRecoveryRef.current = true;
            }
          }
        });
      }
    }

    if (kdBridgeNeedsRecoveryRef.current && isKdPreQ1 && cur.khoiDong) {
      const kd = cur.khoiDong;
      const segIdx = kd.segIdx ?? 0;
      const curSeg = kd.segments?.[segIdx];
      const key = curSeg ? `kd-seg-${segIdx}-${curSeg.kind}` : "";
      if (
        curSeg &&
        key &&
        !spokenBridgeKeysRef.current.has(key) &&
        kdBridgeInFlightKeyRef.current !== key
      ) {
        kdBridgeNeedsRecoveryRef.current = false;
        kdBridgeInFlightKeyRef.current = key;
        spokenBridgeKeysRef.current.add(key);
        const seatId = curSeg.kind === "solo" ? curSeg.seat : undefined;
        const name = seatId != null ? cur.seats[seatId]?.name : undefined;
        const seg = buildKhoiDongTurnBridgeSegment({
          segKind: curSeg.kind,
          segIdx,
          seatId,
          name,
          seatCount: cur.seats.length || 4,
        });
        const stopSeq = explicitStopSeqRef.current;
        void speakDualMcScriptAsync([seg], {
          season: latestSeasonRef.current,
          preferServer: true,
          queueAfterActive: true,
        }).then((ok) => {
          if (kdBridgeInFlightKeyRef.current === key) {
            kdBridgeInFlightKeyRef.current = null;
          }
          if (!ok && stopSeq === explicitStopSeqRef.current) {
            const latest = latestStateRef.current;
            if (
              latest?.stage === "playing" &&
              latest.currentRound === "khoiDong" &&
              (latest.bannerSeq ?? 0) === expectedBannerSeq &&
              !latest.banner &&
              Boolean(latest.roundIntroDoneAt) &&
              latest.khoiDong &&
              (latest.khoiDong.segIdx ?? 0) === segIdx &&
              latest.khoiDong.phase !== "segmentDone" &&
              !latest.khoiDong.questionRevealed &&
              (latest.khoiDong.qIdx ?? -1) < 0 &&
              latestTtsActiveRef.current &&
              !isExplicitMuteParam
            ) {
              spokenBridgeKeysRef.current.delete(key);
              kdBridgeNeedsRecoveryRef.current = true;
            }
          }
        });
      }
    }
  }, [isExplicitMuteParam]);

  useEffect(() => {
    if (!isExplicitMuteParam) {
      resetOlympiaTtsSession();
    }
    return () => {
      if (timeoutDelayTimerRef.current) {
        clearTimeout(timeoutDelayTimerRef.current);
        timeoutDelayTimerRef.current = null;
      }
      if (!isExplicitMuteParam) {
        cancelTTS();
      }
    };
  }, [isExplicitMuteParam]);

  useEffect(() => {
    const handleMessage = (e: MessageEvent) => {
      if (!e.data || typeof e.data !== "object") return;
      const type = e.data.type;
      if (type === "UNLOCK_AUDIO") {
        audioUnlockedRef.current = true;
        setAudioUnlocked(true);
        if (isExplicitMuteParam) return;
        setAudioOn(true);
        if (typeof (window as any).__OLYMPIA_UNLOCK_AUDIO__ === "function") {
          (window as any).__OLYMPIA_UNLOCK_AUDIO__();
        }
        unlockOlympiaTTS();
        recoverBlockedOpeningDuo();
        recoverBlockedRoundSpeech();
      } else if (type === "SET_TTS") {
        if (isExplicitMuteParam) return;
        setTtsActive(Boolean(e.data.enabled));
        setTtsEnabled(Boolean(e.data.enabled));
      } else if (type === "TTS_PAUSE") {
        if (isExplicitMuteParam) return;
        pauseOlympiaTTS();
      } else if (type === "TTS_RESUME") {
        if (isExplicitMuteParam) return;
        resumeOlympiaTTS();
      } else if (type === "TTS_ADVANCE") {
        if (isExplicitMuteParam) return;
        const advanced = advanceOlympiaTTS();
        if (!advanced && latestStateRef.current?.stage === "playing") {
          lastQuestionRef.current = "";
          replayCurrentQuestionTTS();
        }
      } else if (type === "TTS_SKIP") {
        if (isExplicitMuteParam) return;
        explicitStopSeqRef.current += 1;
        roundIntroNeedsRecoveryRef.current = false;
        roundIntroInFlightRef.current = false;
        kdBridgeNeedsRecoveryRef.current = false;
        kdBridgeInFlightKeyRef.current = null;
        skipOlympiaTTS();
      } else if (type === "TTS_STOP") {
        if (isExplicitMuteParam) return;
        explicitStopSeqRef.current += 1;
        roundIntroNeedsRecoveryRef.current = false;
        roundIntroInFlightRef.current = false;
        kdBridgeNeedsRecoveryRef.current = false;
        kdBridgeInFlightKeyRef.current = null;
        if (e.data.reset) {
          resetOlympiaTtsSession();
        } else {
          cancelTTS();
        }
      } else if (type === "TTS_VOLUME") {
        if (isExplicitMuteParam) return;
        if (typeof e.data.volume === "number") {
          setOlympiaTtsVolume(e.data.volume);
        }
      } else if (type === "TTS_REPLAY" || type === "TTS_REREAD") {
        if (isExplicitMuteParam) return;
        lastQuestionRef.current = "";
        replayCurrentQuestionTTS();
      } else if (type === "TTS_COMMAND") {
        if (isExplicitMuteParam) return;
        const cmd = e.data.command || e.data.action;
        if (cmd === "pause") pauseOlympiaTTS();
        else if (cmd === "resume") resumeOlympiaTTS();
        else if (cmd === "skip" || cmd === "stop") {
          explicitStopSeqRef.current += 1;
          roundIntroNeedsRecoveryRef.current = false;
          roundIntroInFlightRef.current = false;
          kdBridgeNeedsRecoveryRef.current = false;
          kdBridgeInFlightKeyRef.current = null;
          skipOlympiaTTS();
        } else if (cmd === "advance") {
          const advanced = advanceOlympiaTTS();
          if (!advanced && latestStateRef.current?.stage === "playing") {
            lastQuestionRef.current = "";
            replayCurrentQuestionTTS();
          }
        }
        else if (cmd === "set_volume" && typeof e.data.volume === "number") setOlympiaTtsVolume(e.data.volume);
        else if (cmd === "reread_question" || cmd === "replay") {
          lastQuestionRef.current = "";
          replayCurrentQuestionTTS();
        }
      }
    };
    const handleSpeakerEvent = (e: Event) => {
      const detail = (e as CustomEvent).detail;
      try {
        window.parent?.postMessage({ type: "OLYMPIA_TTS_SPEAKER", speaker: detail?.speaker }, "*");
      } catch {}
      try {
        if (typeof BroadcastChannel !== "undefined") {
          const ch = new BroadcastChannel("quizorra_olympia_tts_speaker");
          ch.postMessage({ speaker: detail?.speaker ?? null });
          ch.close();
        }
      } catch {}
    };
    const handleTtsStateEvent = (e: Event) => {
      const detail = (e as CustomEvent).detail;
      if (!detail) return;
      try {
        window.parent?.postMessage({ type: "OLYMPIA_TTS_STATE", ...detail }, "*");
      } catch {}
      try {
        if (typeof BroadcastChannel !== "undefined") {
          const ch = new BroadcastChannel("quizorra_olympia_tts_speaker");
          ch.postMessage({
            ttsState: detail.state,
            segment: detail.segment ?? null,
            round: detail.round,
            qIdx: detail.qIdx,
            rowIdx: detail.rowIdx,
            durationMs: typeof detail.durationMs === "number" ? detail.durationMs : undefined,
          });
          ch.close();
        }
      } catch {}
    };
    const handleTtsBlankEvent = (e: Event) => {
      const detail = (e as CustomEvent).detail;
      if (!detail) return;
      try {
        window.parent?.postMessage({ type: "OLYMPIA_TTS_BLANK", ...detail }, "*");
      } catch {}
      try {
        if (typeof BroadcastChannel !== "undefined") {
          const ch = new BroadcastChannel("quizorra_olympia_tts_speaker");
          ch.postMessage({
            blankCue: true,
            cueId: detail.cueId,
            blankIndex: detail.blankIndex ?? 0,
            hasMoreAfter: Boolean(detail.hasMoreAfter),
            round: detail.round,
            qIdx: detail.qIdx,
            rowIdx: detail.rowIdx,
          });
          ch.close();
        }
      } catch {}
    };
    const handleStorage = (e: StorageEvent) => {
      if (e.key === "olympia_tts_enabled") {
        setTtsActive(!isExplicitMuteParam && e.newValue !== "false" && e.newValue !== "0");
      }
    };
    window.addEventListener("message", handleMessage);
    window.addEventListener("olympia:tts-speaker", handleSpeakerEvent);
    window.addEventListener("olympia:tts-state", handleTtsStateEvent);
    window.addEventListener("olympia:tts-blank", handleTtsBlankEvent);
    window.addEventListener("storage", handleStorage);
    return () => {
      window.removeEventListener("message", handleMessage);
      window.removeEventListener("olympia:tts-speaker", handleSpeakerEvent);
      window.removeEventListener("olympia:tts-state", handleTtsStateEvent);
      window.removeEventListener("olympia:tts-blank", handleTtsBlankEvent);
      window.removeEventListener("storage", handleStorage);
    };
  }, [isExplicitMuteParam, recoverBlockedOpeningDuo, recoverBlockedRoundSpeech]);

  // Live Contestant Oral Answer / Explanation Subtitle (from Sandbox Bot AI BroadcastChannel)
  const [liveSpeechSubtitle, setLiveSpeechSubtitle] = useState<{
    kind: "contestant" | "explanation";
    seatName?: string;
    roundLabel: string;
    text: string;
    ts: number;
  } | null>(null);
  const liveSpeechTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const preVerdictAnnouncedKeyRef = useRef<string | null>(null);
  const declaredHopeStarRef = useRef<string | null>(null);
  const processedSpeechIdsRef = useRef<Set<string>>(new Set());
  const activeContestantVoicePromiseRef = useRef<Promise<void> | null>(null);

  useEffect(() => {
    if (typeof window === "undefined" || typeof BroadcastChannel === "undefined") return;
    const ch = new BroadcastChannel("quizorra_olympia_bot_speech");

    ch.onmessage = (e: MessageEvent) => {
      const d = e.data;
      if (!d || d.kind === "contestant_done" || d.kind === "mc_pre_verdict_done") return;
      if (d.kind === "hope_star_declared") {
        if (typeof d.turnIdx === "number" && typeof d.seatId === "number" && typeof d.qIdx === "number") {
          declaredHopeStarRef.current = `${d.turnIdx}-${d.seatId}-${d.qIdx}`;
        }
        return;
      }
      if (typeof d.speechId === "string" && d.speechId) {
        if (processedSpeechIdsRef.current.has(d.speechId)) return;
        processedSpeechIdsRef.current.add(d.speechId);
        if (processedSpeechIdsRef.current.size > 240) {
          const oldest = processedSpeechIdsRef.current.values().next().value;
          if (oldest) processedSpeechIdsRef.current.delete(oldest);
        }
      }
      if (d.kind === "mc_pre_verdict" && typeof d.text === "string" && d.text.trim()) {
        // Ignore in explicitly muted preview iframes so only the audible Display drives mc_pre_verdict_done
        if (isExplicitMuteParam) return;
        const speechId = typeof d.speechId === "string" ? d.speechId : undefined;
        let spokeOk = false;
        void (async () => {
          try {
            if (activeContestantVoicePromiseRef.current) {
              try {
                await Promise.race([
                  activeContestantVoicePromiseRef.current,
                  new Promise<void>((r) => setTimeout(r, 6500)),
                ]);
              } catch {}
            }
            if (d.ttsEnabled) {
              (window as any).__olympiaSpeakingSeat = null;
              spokeOk = await speakOlympiaTTSAsync(d.text.trim(), {
                role: d.role === "khanh_vy" ? "khanh_vy" : "ngoc_huy",
                segment: "result",
                round: "veDich",
                season: latestSeasonRef.current,
                queueAfterActive: true,
              });
            }
            if (spokeOk && typeof d.markAnnouncedKey === "string") {
              preVerdictAnnouncedKeyRef.current = d.markAnnouncedKey;
            }
          } finally {
            if (speechId) {
              try {
                ch.postMessage({ kind: "mc_pre_verdict_done", speechId, spokeOk, ts: Date.now() });
              } catch {
                // ignore
              }
            }
          }
        })();
        return;
      }
      if (typeof d.text !== "string" || !d.text.trim()) return;
      const isContestant = d.kind !== "explanation";
      if (isContestant && typeof d.seatId === "number") {
        (window as any).__olympiaSpeakingSeat = d.seatId;
      }
      setLiveSpeechSubtitle({
        kind: isContestant ? "contestant" : "explanation",
        seatName: d.seatName,
        roundLabel: d.roundLabel || "",
        text: d.text,
        ts: d.ts || Date.now(),
      });
      if (liveSpeechTimerRef.current) clearTimeout(liveSpeechTimerRef.current);
      liveSpeechTimerRef.current = setTimeout(() => {
        setLiveSpeechSubtitle(null);
        (window as any).__olympiaSpeakingSeat = null;
      }, !isContestant ? 5200 : 4800);

      // Shared Web Audio contestant player: boosted ~1.85x GainNode, 30% BGM ducking,
      // natural 1.04-1.15x rate, Web Speech fallback, and strict `contestant_done` handshake!
      if (isContestant && d.playAudio && d.ttsEnabled) {
        const speechId = typeof d.speechId === "string" ? d.speechId : undefined;
        if (speechId) {
          try {
            ch.postMessage({ kind: "contestant_started", speechId, ts: Date.now() });
          } catch {
            // ignore
          }
        }
        let voiceTask: Promise<void> | null = null;
        voiceTask = (async () => {
          try {
            const isContestantExplanation = Boolean(
              d.isExplanation || /giải thích/i.test(String(d.roundLabel || ""))
            );
            await playContestantVoiceAsync(d.text.trim(), {
              seatId: typeof d.seatId === "number" ? d.seatId : undefined,
              gender: d.gender === "female" ? "female" : "male",
              rapidFire: Boolean(d.rapidFire),
              isExplanation: isContestantExplanation,
              chorus: Boolean(d.chorus),
              voicePersona: d.voicePersona,
              mood: d.mood,
              confidence: typeof d.confidence === "number" ? d.confidence : undefined,
              loudShout: Boolean(d.loudShout),
            });
          } finally {
            if (activeContestantVoicePromiseRef.current === voiceTask) {
              activeContestantVoicePromiseRef.current = null;
              (window as any).__olympiaSpeakingSeat = null;
            }
            if (speechId) {
              try {
                ch.postMessage({ kind: "contestant_done", speechId, ts: Date.now() });
              } catch {
                // ignore
              }
            }
          }
        })();
        activeContestantVoicePromiseRef.current = voiceTask;
      } else if (isContestant && typeof d.speechId === "string") {
        const sid = d.speechId;
        setTimeout(() => {
          try {
            ch.postMessage({ kind: "contestant_done", speechId: sid, ts: Date.now() });
          } catch {
            // ignore
          }
        }, 650);
      }
    };
    return () => {
      if (liveSpeechTimerRef.current) clearTimeout(liveSpeechTimerRef.current);
      (window as any).__olympiaSpeakingSeat = null;
      ch.close();
    };
  }, []);

  useEffect(() => {
    (window as any).__OLYMPIA_CALL__ = (actionType: string, payload?: any) => {
      emit("action", { type: actionType, ...(payload || {}) });
    };
    return () => {
      if ((window as any).__OLYMPIA_CALL__) {
        delete (window as any).__OLYMPIA_CALL__;
      }
    };
  }, [emit]);

  useEffect(() => {
    const controller = new AbortController();
    let rafId: number | null = null;
    let timerId: ReturnType<typeof setTimeout> | null = null;
    let idleId: number | null = null;

    rafId = requestAnimationFrame(() => {
      rafId = null;
      if (controller.signal.aborted) return;
      timerId = setTimeout(() => {
        timerId = null;
        if (controller.signal.aborted) return;
        if (typeof (window as any).requestIdleCallback === "function") {
          idleId = (window as any).requestIdleCallback(
            () => {
              idleId = null;
              if (!controller.signal.aborted) {
                void preloadOlympiaIntroVideos({ signal: controller.signal });
              }
            },
            { timeout: 1000 }
          );
        } else {
          void preloadOlympiaIntroVideos({ signal: controller.signal });
        }
      }, 400);
    });

    return () => {
      controller.abort();
      if (rafId !== null) cancelAnimationFrame(rafId);
      if (timerId !== null) clearTimeout(timerId);
      if (idleId !== null && typeof (window as any).cancelIdleCallback === "function") {
        try {
          (window as any).cancelIdleCallback(idleId);
        } catch {}
      }
    };
  }, []);

  const handleUserUnlock = useCallback(() => {
    if (isExplicitMuteParam) return;
    audioUnlockedRef.current = true;
    setAudioUnlocked(true);
    if (typeof (window as any).__OLYMPIA_UNLOCK_AUDIO__ === "function") {
      (window as any).__OLYMPIA_UNLOCK_AUDIO__();
    }
    unlockOlympiaTTS();
    if (!audioOn) {
      setAudioOn(true);
    }
    recoverBlockedOpeningDuo();
    recoverBlockedRoundSpeech();
  }, [audioOn, isExplicitMuteParam, recoverBlockedOpeningDuo, recoverBlockedRoundSpeech]);

  useOlympiaAudio(state, effectiveAudioSeason, effectiveAudioOn);

  // Coordinate active unmuted DisplayScreen audio leadership per room so opening Sandbox + Full Tab 3D never double-speaks
  useEffect(() => {
    if (typeof window === "undefined" || !code || isExplicitMuteParam) {
      setHasAudioLeadership(!isExplicitMuteParam);
      return;
    }
    const tabId = displayTabIdRef.current;
    const storageKey = `olympia_audio_leader_${code}`;
    const channelName = `quizorra_olympia_audio_leader_${code}`;
    const LEASE_TTL_MS = 5500;
    let ch: BroadcastChannel | null = null;
    try {
      if (typeof BroadcastChannel !== "undefined") {
        ch = new BroadcastChannel(channelName);
      }
    } catch {}

    const readLeader = (): { tabId: string; isSandbox: boolean; ts: number } | null => {
      try {
        const raw = window.localStorage?.getItem(storageKey);
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed.tabId === "string" && typeof parsed.ts === "number") {
          return parsed;
        }
      } catch {}
      return null;
    };

    const writeLeader = (forceClaim = false) => {
      const now = Date.now();
      const cur = readLeader();
      const alive = Boolean(cur && now - cur.ts < LEASE_TTL_MS);
      if (alive && cur && cur.tabId !== tabId) {
        // Dedicated non-sandbox Display tab always takes precedence over Sandbox iframe preview
        if (isSandboxParam && !cur.isSandbox) {
          setHasAudioLeadership(false);
          cancelTTS();
          return;
        }
        if (!forceClaim && isSandboxParam === cur.isSandbox) {
          setHasAudioLeadership(false);
          cancelTTS();
          return;
        }
      }
      const next = { tabId, isSandbox: isSandboxParam, ts: now };
      try {
        window.localStorage?.setItem(storageKey, JSON.stringify(next));
      } catch {}
      setHasAudioLeadership(true);
      try {
        ch?.postMessage({ type: "CLAIM", ...next });
      } catch {}
    };

    const releaseLeader = () => {
      const cur = readLeader();
      if (cur?.tabId === tabId) {
        try {
          window.localStorage?.removeItem(storageKey);
        } catch {}
        try {
          ch?.postMessage({ type: "RELEASE", tabId });
        } catch {}
      }
    };

    writeLeader(!isSandboxParam);

    if (ch) {
      ch.onmessage = (ev) => {
        const d = ev.data;
        if (!d || d.tabId === tabId) return;
        if (d.type === "CLAIM") {
          if (isSandboxParam && !d.isSandbox) {
            setHasAudioLeadership(false);
            cancelTTS();
          } else if (!isSandboxParam && d.isSandbox) {
            writeLeader(true);
          } else {
            setHasAudioLeadership(false);
            cancelTTS();
          }
        } else if (d.type === "RELEASE") {
          writeLeader(!isSandboxParam);
        }
      };
    }

    const onFocus = () => {
      if (!isSandboxParam) {
        writeLeader(true);
      } else {
        writeLeader(false);
      }
    };
    const heartbeat = setInterval(() => {
      const cur = readLeader();
      const now = Date.now();
      if (cur?.tabId === tabId) {
        try {
          window.localStorage?.setItem(storageKey, JSON.stringify({ tabId, isSandbox: isSandboxParam, ts: now }));
        } catch {}
      } else if (!cur || now - cur.ts >= LEASE_TTL_MS) {
        writeLeader(!isSandboxParam);
      } else if (isSandboxParam && !cur.isSandbox) {
        setHasAudioLeadership(false);
      }
    }, 2000);

    window.addEventListener("focus", onFocus);
    window.addEventListener("pagehide", releaseLeader);
    window.addEventListener("beforeunload", releaseLeader);
    return () => {
      clearInterval(heartbeat);
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("pagehide", releaseLeader);
      window.removeEventListener("beforeunload", releaseLeader);
      releaseLeader();
      try {
        ch?.close();
      } catch {}
    };
  }, [code, isExplicitMuteParam, isSandboxParam]);

  // Auto-camera and question overlay visibility state
  const cameraState = useOlympiaCameraState(state, serverNow);

  // Camera Reset & Auto-Director Handler (R3)
  const handleResetCamera = useCallback(() => {
    emit("action", { type: "studio:camera:auto" });
    emit("action", { type: "studio:camera:reset", all: true });
  }, [emit]);

  // Studio 3D Pure View Toggle Handler (R1)
  const handleToggleStudio = useCallback(() => {
    emit("action", { type: "studio:toggle" });
  }, [emit]);

  // Global Keyboard Shortcuts 'R' for Camera Reset, 'H' for Studio 3D Toggle
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable)
      ) {
        return;
      }
      if (e.key === "r" || e.key === "R") {
        e.preventDefault();
        handleResetCamera();
      }
      if (e.key === "h" || e.key === "H") {
        e.preventDefault();
        handleToggleStudio();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [handleResetCamera, handleToggleStudio]);

  const isCameraManual = Boolean(state?.studioCameraManual);
  const isCameraPtzActive = Boolean(
    state?.studioCameraPtz && Object.keys(state.studioCameraPtz).length > 0
  );
  const isCameraOverridden = isCameraManual || isCameraPtzActive;

  // Reset all DisplayScreen TTS tracking refs and session state on lobby return (and replay bannerSeq)
  useEffect(() => {
    if (state?.stage === "lobby") {
      if (prevStageRef.current && prevStageRef.current !== "lobby" && !isExplicitMuteParam) {
        resetOlympiaTtsSession();
      }
      openingGreetingSpokenRef.current = false;
      openingDuoNeedsRecoveryRef.current = false;
      openingDuoInFlightRef.current = false;
      roundIntroNeedsRecoveryRef.current = false;
      roundIntroInFlightRef.current = false;
      kdBridgeNeedsRecoveryRef.current = false;
      kdBridgeInFlightKeyRef.current = null;
      prevSpokenRoundRef.current = null;
      prevBannerSeqRef.current = 0;
      lastQuestionRef.current = "";
      prevVerdictRef.current = null;
      prevRevealKeyRef.current = null;
      prevVcnvRowGradeSeqRef.current = 0;
      prevTtGradedKeyRef.current = null;
      prevTtRoundDoneRef.current = false;
      spokenTtRevealKeysRef.current.clear();
      spokenTtGradeKeysRef.current.clear();
      prevBuzzKeyRef.current = null;
      prevCommandSeqRef.current = -1;
      summarySpokenKeyRef.current = null;
      summaryPrefetchedKeyRef.current = null;
      prevCnvBellsLenRef.current = 0;
      cancelVcnvBellInterrupt();
      resetQuestionReadProgress();
      handledTimeoutsRef.current.clear();
      if (timeoutDelayTimerRef.current) {
        clearTimeout(timeoutDelayTimerRef.current);
        timeoutDelayTimerRef.current = null;
      }
      spokenBridgeKeysRef.current.clear();
      lastSpokenEntranceSeatRef.current = -1;
      entranceSeatNeedsRecoveryRef.current = null;
      entranceSeatInFlightRef.current = null;
      postIntroBreatherSpokenRef.current = false;
      wasEntranceActiveRef.current = false;
    } else if (
      state?.stage === "playing" &&
      state.bannerSeq &&
      state.bannerSeq !== prevBannerSeqRef.current
    ) {
      prevBannerSeqRef.current = state.bannerSeq;
      prevSpokenRoundRef.current = null;
      lastQuestionRef.current = "";
      roundIntroNeedsRecoveryRef.current = false;
      roundIntroInFlightRef.current = false;
      kdBridgeNeedsRecoveryRef.current = false;
      kdBridgeInFlightKeyRef.current = null;
      for (const k of Array.from(spokenBridgeKeysRef.current)) {
        if (k.startsWith("kd-seg-") || k.startsWith("round-done-")) {
          spokenBridgeKeysRef.current.delete(k);
        }
      }
      for (const k of Array.from(handledTimeoutsRef.current)) {
        if (k.startsWith("kd-finish-seg-")) {
          handledTimeoutsRef.current.delete(k);
        }
      }
      if (timeoutDelayTimerRef.current) {
        clearTimeout(timeoutDelayTimerRef.current);
        timeoutDelayTimerRef.current = null;
      }
    }
    prevStageRef.current = state?.stage ?? null;
  }, [state?.stage, state?.bannerSeq, state?.roundIntroDoneAt, isExplicitMuteParam]);

  // Subscription to state.ttsCommand from Host / engine (runs before round-intro/bridge/question effects)
  useEffect(() => {
    if (isExplicitMuteParam) return;
    if (!state?.ttsCommand || state.ttsCommand.seq === prevCommandSeqRef.current) return;
    prevCommandSeqRef.current = state.ttsCommand.seq;
    const cmd = state.ttsCommand;
    const action = cmd.action as string;

    switch (action) {
      case "pause":
        pauseOlympiaTTS();
        break;
      case "resume":
        resumeOlympiaTTS();
        break;
      case "stop":
      case "skip":
        if (cmd.meta?.reason === "kd:selectSegment") {
          // Switching Khởi Động segments: clear previous turn's speech cleanly without aborting the new segment bridge
          roundIntroNeedsRecoveryRef.current = false;
          roundIntroInFlightRef.current = false;
          kdBridgeNeedsRecoveryRef.current = false;
          kdBridgeInFlightKeyRef.current = null;
          smoothStopOlympiaTTS(30, 120);
          break;
        }
        explicitStopSeqRef.current += 1;
        roundIntroNeedsRecoveryRef.current = false;
        roundIntroInFlightRef.current = false;
        kdBridgeNeedsRecoveryRef.current = false;
        kdBridgeInFlightKeyRef.current = null;
        if (cmd.meta?.reason === "kd:finishTurn" || cmd.meta?.reason === "kd:turnDone") {
          // Maintain active score-summary / result TTS when Host finishes or advances turn
          cancelQuestionTTS();
        } else if (cmd.meta?.immediate) {
          cancelTTS();
        } else {
          skipOlympiaTTS();
        }
        break;
      case "set_volume":
        if (typeof (cmd as any).volume === "number") {
          setOlympiaTtsVolume((cmd as any).volume);
        } else if (typeof cmd.meta?.volume === "number") {
          setOlympiaTtsVolume(cmd.meta.volume as number);
        }
        break;
      case "reread_question":
        lastQuestionRef.current = "";
        replayCurrentQuestionTTS();
        break;
      case "advance": {
        const advanced = advanceOlympiaTTS();
        if (!advanced && state.stage === "playing") {
          lastQuestionRef.current = "";
          replayCurrentQuestionTTS();
        }
        break;
      }
      case "custom": {
        const customText = typeof cmd.text === "string" ? cmd.text.trim() : "";
        if (ttsActive && customText) {
          cancelVcnvBellInterrupt();
          speakOlympiaTTS(customText, {
            role: cmd.role || "khanh_vy",
            round: cmd.round || state.currentRound || undefined,
            segment: "breather",
            season: effectiveAudioSeason,
            queueAfterActive: Boolean(cmd.meta?.queueAfterActive),
          });
        }
        break;
      }
      case "ve_dich_steal_call": {
        if (ttsActive) {
          const line =
            (typeof cmd.text === "string" && cmd.text.trim()) ||
            generateVeDichStealPrompt();
          speakOlympiaTTS(line, {
            role: cmd.role || "ngoc_huy",
            round: "veDich",
            segment: "steal_callout",
            season: effectiveAudioSeason,
          });
        }
        break;
      }
      case "hype_filler": {
        if (ttsActive) {
          const line =
            (typeof cmd.text === "string" && cmd.text.trim()) ||
            pickHypeFiller("dramatic");
          speakOlympiaTTS(line, {
            role: cmd.role || "khanh_vy",
            round: cmd.round || state.currentRound || undefined,
            segment: "breather",
            season: effectiveAudioSeason,
          });
        }
        break;
      }
      case "explain_answer": {
        const expText = typeof cmd.text === "string" ? cmd.text.trim() : "";
        if (ttsActive && expText) {
          speakOlympiaTTS(expText, {
            role: cmd.role || "ngoc_huy",
            round: cmd.round || state.currentRound || undefined,
            segment: "result",
            season: effectiveAudioSeason,
            queueAfterActive: true,
          });
        }
        break;
      }
      case "cnv_result": {
        cancelVcnvBellInterrupt();
        const isCorrect = Boolean(cmd.meta?.isCorrect);
        const seatName = String(cmd.meta?.seatName || "");
        const seatNames = Array.isArray(cmd.meta?.seatNames)
          ? (cmd.meta!.seatNames as string[])
          : seatName
          ? [seatName]
          : [];
        const keyword = typeof cmd.meta?.keyword === "string" ? cmd.meta.keyword : undefined;
        const pointsAwarded =
          typeof cmd.meta?.pointsAwarded === "number" ? cmd.meta.pointsAwarded : undefined;
        const rowIdx = typeof cmd.meta?.rowIdx === "number" ? cmd.meta.rowIdx : state.vcnv?.currentRow;
        const vcnvHost = resolveTurnHosts("vcnv", typeof rowIdx === "number" && rowIdx >= 0 ? rowIdx : 0).readingHost;
        const spokenText = formatCnvVerdictSpoken(
          isCorrect,
          isCorrect ? seatName : seatNames,
          keyword,
          isCorrect ? pointsAwarded : undefined
        );

        // Determine BEFORE speaking verdict whether the VCNV question was interrupted early (<75%)
        const qState = !isCorrect
          ? evaluateVcnvQuestionReadState(typeof rowIdx === "number" && rowIdx >= 0 ? rowIdx : undefined, Date.now(), 0.75)
          : { finishedOrNearlyDone: true };
        const shouldResumeQuestion =
          !isCorrect &&
          cmd.meta?.vcnvPhase === "question" &&
          typeof cmd.meta?.rowQuestion === "string" &&
          cmd.meta.rowQuestion.trim().length > 0 &&
          !qState.finishedOrNearlyDone;

        if (ttsActive) {
          void speakOlympiaTTSAsync(spokenText, {
            role: vcnvHost,
            segment: isCorrect ? "cnv_congratulate" : "cnv_elimination",
            round: "vcnv",
            rowIdx: typeof rowIdx === "number" ? rowIdx : undefined,
            season: effectiveAudioSeason,
          }).finally(() => {
            if (isCorrect) {
              emit("action", { type: "tts:cnvRevealDone", seq: cmd.seq });
            } else if (shouldResumeQuestion) {
              const cleanPrompt = stripVcnvLetterCount(String(cmd.meta!.rowQuestion));
              if (cleanPrompt) {
                const fullReplay = `Quay lại câu hỏi vừa rồi: ${cleanPrompt}`;
                lastQuestionRef.current = cleanPrompt;
                speakOlympiaTTS(fullReplay, {
                  role: vcnvHost,
                  segment: "question",
                  round: "vcnv",
                  rowIdx: typeof rowIdx === "number" ? rowIdx : undefined,
                  season: effectiveAudioSeason,
                  queueAfterActive: true,
                });
              }
            }
          });
        } else if (isCorrect) {
          emit("action", { type: "tts:cnvRevealDone", seq: cmd.seq });
        }
        break;
      }
      case "final_awards": {
        if (!ttsActive || !state?.seats?.length) break;
        const tier = cmd.meta?.tier as "third" | "second" | "first" | undefined;
        if (tier && (tier === "third" || tier === "second" || tier === "first")) {
          const awScript = buildAwardTierScript(tier, state.seats, {
            tiers: state.awardsState?.tiers,
            roomName: state.name,
          });
          if (awScript.length > 0) {
            speakDualMcScript(awScript, {
              season: effectiveAudioSeason,
              preferServer: true,
            });
          }
        }
        break;
      }
    }
  }, [isExplicitMuteParam, state?.ttsCommand, state?.awardsState?.tiers, state?.name, ttsActive, state?.seats, effectiveAudioSeason, emit]);

  const summarySpokenKeyRef = useRef<string | null>(null);
  const summaryPrefetchedKeyRef = useRef<string | null>(null);

  // Vocalize Score Summary (both inter-round auto/manual and post-match TS1->TSX)
  // Speed & concise phrasing scale progressively as contestant count grows (2..8 seats).
  useEffect(() => {
    const sm = state?.summaryState;
    if (isExplicitMuteParam || !state || state.stage === "lobby" || !ttsActive || !sm?.active) {
      if (!sm?.active) {
        summarySpokenKeyRef.current = null;
        summaryPrefetchedKeyRef.current = null;
      }
      return;
    }

    const orderedSeats = sm.orderedSeats || [];
    const seatCount = orderedSeats.length || state.seats.length || 4;
    const summaryBaseRate = +Math.min(1.5, Math.max(0.75, getTtsBaseRate() * getSummaryTtsRateScale(seatCount))).toFixed(2);
    const prefetchKey = `${sm.startedAt}-${sm.isPostMatch ? 1 : 0}-${orderedSeats.join(",")}`;

    if (summaryPrefetchedKeyRef.current !== prefetchKey && orderedSeats.length > 0) {
      summaryPrefetchedKeyRef.current = prefetchKey;
      const sortedMaxScore = Math.max(...orderedSeats.map((id) => state.seats.find((s) => s.id === id)?.score ?? 0));
      orderedSeats.forEach((seatId, idx) => {
        const seatObj = state.seats.find((s) => s.id === seatId);
        if (!seatObj) return;
        const seg = sm.isPostMatch
          ? buildPostMatchContestantSummarySegment(state.seats, seatId, {
              stepIndex: idx,
              seatRanks: sm.seatRanks,
              totalSeats: seatCount,
            })
          : buildScoreSummaryStepSegment(seatObj, idx, seatCount, {
              isTiedTopWithPrev:
                idx > 0 &&
                seatObj.score === sortedMaxScore &&
                (state.seats.find((s) => s.id === orderedSeats[idx - 1])?.score ?? -1) === sortedMaxScore,
              totalSeats: seatCount,
            });
        if (seg?.text) {
          prefetchOlympiaTtsAudio(seg.text, {
            role: seg.role,
            season: effectiveAudioSeason,
            segment: sm.isPostMatch ? "post_match_summary" : "score_summary",
            baseRate: summaryBaseRate,
            seatId,
          });
        }
      });
    }

    const curIdx = sm.currentIndex ?? -1;
    const activeSeatId = curIdx >= 0 && curIdx < orderedSeats.length ? orderedSeats[curIdx] : null;
    const stepKey = `${sm.startedAt}-${sm.isPostMatch ? "post" : "inter"}-${sm.focusTarget}-${curIdx}-${activeSeatId ?? "mc"}`;
    if (summarySpokenKeyRef.current === stepKey) return;
    summarySpokenKeyRef.current = stepKey;

    if (sm.isPostMatch && (sm.focusTarget === "mc" || curIdx < 0)) {
      const opening = buildPostMatchMcOpeningSegment({
        roomName: state.name,
        seatCount,
      });
      if (opening.length > 0) {
        speakDualMcScript(opening, {
          season: effectiveAudioSeason,
          baseRate: summaryBaseRate,
          preferServer: true,
          queueAfterActive: true,
        });
      }
      return;
    }

    if (activeSeatId == null) return;
    const seatObj = state.seats.find((s) => s.id === activeSeatId);
    if (!seatObj) return;

    if (sm.isPostMatch) {
      const seg = buildPostMatchContestantSummarySegment(state.seats, activeSeatId, {
        stepIndex: curIdx,
        seatRanks: sm.seatRanks,
        totalSeats: seatCount,
      });
      if (seg) {
        speakDualMcScript([seg], {
          season: effectiveAudioSeason,
          baseRate: summaryBaseRate,
          preferServer: true,
          queueAfterActive: true,
        });
      }
      return;
    }

    const sortedMaxScore = Math.max(...orderedSeats.map((id) => state.seats.find((s) => s.id === id)?.score ?? 0));
    const prevSeatScore = curIdx > 0 ? (state.seats.find((s) => s.id === orderedSeats[curIdx - 1])?.score ?? -1) : -1;
    const stepSeg = buildScoreSummaryStepSegment(seatObj, curIdx, seatCount, {
      isTiedTopWithPrev: curIdx > 0 && seatObj.score === sortedMaxScore && prevSeatScore === sortedMaxScore,
      totalSeats: seatCount,
      pauseAfterMs: curIdx === seatCount - 1 ? 220 : 0,
    });
    const segments = [stepSeg];
    if (curIdx === seatCount - 1) {
      const nextRole = stepSeg.role === "khanh_vy" ? "ngoc_huy" : "khanh_vy";
      segments.push(
        ...buildScoreSummaryCommentary(state.seats, {
          startRole: nextRole,
        })
      );
    }
    speakDualMcScript(segments, {
      season: effectiveAudioSeason,
      baseRate: summaryBaseRate,
      preferServer: true,
      queueAfterActive: true,
    });
  }, [
    isExplicitMuteParam,
    state?.stage,
    state?.name,
    state?.seats,
    state?.summaryState?.active,
    state?.summaryState?.startedAt,
    state?.summaryState?.isPostMatch,
    state?.summaryState?.focusTarget,
    state?.summaryState?.currentIndex,
    state?.summaryState?.orderedSeats,
    state?.summaryState?.seatRanks,
    ttsActive,
    effectiveAudioSeason,
  ]);

  // Khởi Động state-transition TTS interrupt effect (runs before round-intro, bridge, and question effects)
  useEffect(() => {
    const curRound = state?.currentRound ?? null;
    const curBannerSeq = state?.bannerSeq ?? 0;
    const kd = curRound === "khoiDong" && state?.stage === "playing" ? state.khoiDong : null;
    const curSegIdx = kd ? (kd.segIdx ?? 0) : null;
    const curPhase = kd ? (kd.phase ?? null) : null;
    const curStarted = kd ? Boolean(kd.started) : false;

    const prev = prevKdTransitionRef.current;
    prevKdTransitionRef.current = {
      round: curRound,
      bannerSeq: curBannerSeq,
      segIdx: curSegIdx,
      phase: curPhase,
      started: curStarted,
    };

    if (prev.round === "khoiDong" && (curRound !== "khoiDong" || state?.stage !== "playing")) {
      if (timeoutDelayTimerRef.current) {
        clearTimeout(timeoutDelayTimerRef.current);
        timeoutDelayTimerRef.current = null;
      }
      roundIntroNeedsRecoveryRef.current = false;
      roundIntroInFlightRef.current = false;
      kdBridgeNeedsRecoveryRef.current = false;
      kdBridgeInFlightKeyRef.current = null;
      return;
    }

    if (!kd || isExplicitMuteParam) return;

    if (prev.bannerSeq !== curBannerSeq && curBannerSeq > 0) {
      if (timeoutDelayTimerRef.current) {
        clearTimeout(timeoutDelayTimerRef.current);
        timeoutDelayTimerRef.current = null;
      }
      if (prev.round === "khoiDong" && state?.banner) {
        explicitStopSeqRef.current += 1;
        cancelTTS();
      }
      return;
    }

    const segChanged = prev.round === "khoiDong" && prev.segIdx !== null && curSegIdx !== prev.segIdx;
    const sameSegReset =
      prev.round === "khoiDong" &&
      prev.segIdx === curSegIdx &&
      prev.started &&
      !curStarted &&
      curPhase === "intro";

    if (segChanged || sameSegReset) {
      if (timeoutDelayTimerRef.current) {
        clearTimeout(timeoutDelayTimerRef.current);
        timeoutDelayTimerRef.current = null;
      }
      explicitStopSeqRef.current += 1;
      roundIntroNeedsRecoveryRef.current = false;
      roundIntroInFlightRef.current = false;
      kdBridgeNeedsRecoveryRef.current = false;
      kdBridgeInFlightKeyRef.current = null;
      lastQuestionRef.current = "";
      if (sameSegReset && curSegIdx !== null) {
        for (const k of Array.from(spokenBridgeKeysRef.current)) {
          if (k.startsWith(`kd-seg-${curSegIdx}-`)) {
            spokenBridgeKeysRef.current.delete(k);
          }
        }
      }
      cancelTTS();
      return;
    }

    if (prev.round === "khoiDong" && prev.phase !== "segmentDone" && curPhase === "segmentDone") {
      explicitStopSeqRef.current += 1;
      roundIntroNeedsRecoveryRef.current = false;
      roundIntroInFlightRef.current = false;
      kdBridgeNeedsRecoveryRef.current = false;
      kdBridgeInFlightKeyRef.current = null;
      lastQuestionRef.current = "";
      // Preserve active result / inter-turn score readout when entering segmentDone; only interrupt unfinished question speech
      cancelQuestionTTS();
      return;
    }

    if (
      prev.round === "khoiDong" &&
      prev.phase !== "result" &&
      curPhase === "result" &&
      kd.lastVerdict == null
    ) {
      explicitStopSeqRef.current += 1;
      roundIntroNeedsRecoveryRef.current = false;
      roundIntroInFlightRef.current = false;
      kdBridgeNeedsRecoveryRef.current = false;
      kdBridgeInFlightKeyRef.current = null;
      lastQuestionRef.current = "";
      skipOlympiaTTS();
    }
  }, [
    isExplicitMuteParam,
    state?.stage,
    state?.currentRound,
    state?.banner,
    state?.bannerSeq,
    state?.khoiDong?.segIdx,
    state?.khoiDong?.phase,
    state?.khoiDong?.started,
    state?.khoiDong?.lastVerdict,
  ]);

  // Vocalize Opening Duo Greeting ONLY when match actually starts (stage === "playing")
  // In stage === "lobby", system remains 100% SILENT as required.
  useEffect(() => {
    if (
      isExplicitMuteParam ||
      !state ||
      !ttsActive ||
      state.stage !== "playing" ||
      openingGreetingSpokenRef.current ||
      state.banner ||
      state.roundIntroDoneAt ||
      state.entranceCompleted ||
      (state.entranceState?.active && (state.entranceState.currentSeatIdx ?? 0) > 0)
    ) {
      return;
    }
    triggerOpeningDuo(state.name, effectiveAudioSeason, state.seats?.length);
  }, [
    isExplicitMuteParam,
    state?.stage,
    state?.name,
    state?.seats?.length,
    state?.banner,
    state?.roundIntroDoneAt,
    state?.entranceCompleted,
    state?.entranceState?.active,
    state?.entranceState?.currentSeatIdx,
    ttsActive,
    effectiveAudioSeason,
    triggerOpeningDuo,
  ]);

  // Vocalize Contestant Intro as each contestant steps down during entrance
  useEffect(() => {
    if (!state || state.stage === "lobby") {
      wasEntranceActiveRef.current = false;
      postIntroBreatherSpokenRef.current = false;
      lastSpokenEntranceSeatRef.current = -1;
      entranceSeatNeedsRecoveryRef.current = null;
      entranceSeatInFlightRef.current = null;
      return;
    }
    if (!ttsActive || isExplicitMuteParam) {
      if (!state.entranceState?.active) lastSpokenEntranceSeatRef.current = -1;
      entranceSeatNeedsRecoveryRef.current = null;
      entranceSeatInFlightRef.current = null;
      wasEntranceActiveRef.current = Boolean(state.entranceState?.active);
      return;
    }
    if (state.entranceState?.active && !state.entranceCompleted) {
      wasEntranceActiveRef.current = true;
      const currentSeatIdx = state.entranceState.currentSeatIdx ?? 0;
      if (currentSeatIdx !== lastSpokenEntranceSeatRef.current) {
        lastSpokenEntranceSeatRef.current = currentSeatIdx;
        speakEntranceSeatWithRecovery(currentSeatIdx, state.seats, effectiveAudioSeason, false);
      }
      return;
    }

    lastSpokenEntranceSeatRef.current = -1;
    entranceSeatNeedsRecoveryRef.current = null;
    entranceSeatInFlightRef.current = null;
    // Post-Intro Breather: fire once right after contestant entrance ends while holding in introStandby
    const justFinishedEntrance = wasEntranceActiveRef.current || Boolean(state.entranceCompleted);
    wasEntranceActiveRef.current = false;
    if (
      justFinishedEntrance &&
      state.stage === "playing" &&
      state.introStandby &&
      !state.banner &&
      !postIntroBreatherSpokenRef.current
    ) {
      postIntroBreatherSpokenRef.current = true;
      const activeCount = state.seats.length || 4;
      const breatherScript = buildPostIntroBreatherScript({
        seatCount: activeCount,
        firstRound: state.currentRound || "khoiDong",
        lastContestantRole: (activeCount - 1) % 2 === 0 ? "khanh_vy" : "ngoc_huy",
      });
      speakDualMcScript(breatherScript, {
        season: effectiveAudioSeason,
        preferServer: true,
        queueAfterActive: true,
      });
    }
  }, [
    isExplicitMuteParam,
    state?.stage,
    state?.entranceState?.active,
    state?.entranceState?.currentSeatIdx,
    state?.entranceCompleted,
    state?.introStandby,
    state?.banner,
    state?.currentRound,
    state?.seats,
    ttsActive,
    effectiveAudioSeason,
    speakEntranceSeatWithRecovery,
  ]);

  // Vocalize round intro greeting ONLY after the round intro video/banner has finished 100%
  useEffect(() => {
    if (isExplicitMuteParam || !state || state.stage === "lobby") {
      prevSpokenRoundRef.current = null;
      roundIntroNeedsRecoveryRef.current = false;
      roundIntroInFlightRef.current = false;
      return;
    }
    if (!ttsActive || state.stage !== "playing" || !state.currentRound) return;
    // Round intro is active if banner is displaying OR roundIntroDoneAt has not been marked
    const isIntroActive = Boolean(state.banner || !state.roundIntroDoneAt);
    if (isIntroActive) {
      // Keep TTS silent while round intro video and fanfare is playing
      if (prevSpokenRoundRef.current === state.currentRound) {
        prevSpokenRoundRef.current = null;
      }
      roundIntroNeedsRecoveryRef.current = false;
      return;
    }
    if (state.currentRound !== prevSpokenRoundRef.current) {
      const expectedRound = state.currentRound;
      const expectedBannerSeq = state.bannerSeq ?? 0;
      const stopSeq = explicitStopSeqRef.current;
      prevSpokenRoundRef.current = expectedRound;
      roundIntroNeedsRecoveryRef.current = false;
      roundIntroInFlightRef.current = true;
      void speakRoundIntroTTS(expectedRound, {
        season: effectiveAudioSeason,
        rulesetId: state.rulesetId,
        seatCount: activeSeats(state).length,
        tangTocTimers: RULESETS[state.rulesetId]?.tangToc?.timers,
        vars:
          expectedRound === "vcnv" && state.vcnv
            ? {
                soChuCai: state.vcnv.keywordLength || undefined,
                donViTuKhoa: getVcnvUnit(state.vcnv.keyword || ""),
              }
            : undefined,
      }).then((ok) => {
        roundIntroInFlightRef.current = false;
        if (!ok && stopSeq === explicitStopSeqRef.current) {
          const cur = latestStateRef.current;
          if (
            cur?.stage === "playing" &&
            cur.currentRound === expectedRound &&
            (cur.bannerSeq ?? 0) === expectedBannerSeq &&
            !cur.banner &&
            Boolean(cur.roundIntroDoneAt) &&
            latestTtsActiveRef.current &&
            !isExplicitMuteParam &&
            (expectedRound !== "khoiDong" ||
              (cur.khoiDong &&
                cur.khoiDong.phase !== "segmentDone" &&
                !cur.khoiDong.questionRevealed &&
                (cur.khoiDong.qIdx ?? -1) < 0))
          ) {
            roundIntroNeedsRecoveryRef.current = true;
          }
        }
      });
    }
  }, [
    isExplicitMuteParam,
    state?.stage,
    state?.currentRound,
    state?.banner,
    state?.bannerSeq,
    state?.roundIntroDoneAt,
    state?.vcnv?.keywordLength,
    ttsActive,
    effectiveAudioSeason,
  ]);

  // Automated MC Bridging Lines ("lời nói đệm") across Khởi Động, VCNV, Tăng Tốc, Về Đích, and round completions
  useEffect(() => {
    if (!state || state.stage === "lobby") {
      spokenBridgeKeysRef.current.clear();
      kdBridgeNeedsRecoveryRef.current = false;
      kdBridgeInFlightKeyRef.current = null;
      return;
    }
    if (isExplicitMuteParam || !ttsActive || state.stage !== "playing" || !state.currentRound || state.banner || state.introStandby) {
      return;
    }
    if (!state.roundIntroDoneAt) return;

    const round = state.currentRound;
    const expectedBannerSeq = state.bannerSeq ?? 0;
    type BridgeSeg = ReturnType<typeof buildTangTocBridgeSegment>;
    const speakBridgeOnce = (
      key: string,
      seg: BridgeSeg | BridgeSeg[] | null,
      opts?: { trackKdRecovery?: boolean; expectedSegIdx?: number }
    ) => {
      if (!seg || spokenBridgeKeysRef.current.has(key)) return;
      const segList = Array.isArray(seg) ? seg : [seg];
      if (segList.length === 0) return;
      spokenBridgeKeysRef.current.add(key);
      const stopSeq = explicitStopSeqRef.current;
      if (opts?.trackKdRecovery) {
        kdBridgeNeedsRecoveryRef.current = false;
        kdBridgeInFlightKeyRef.current = key;
      }
      void speakDualMcScriptAsync(segList, {
        season: effectiveAudioSeason,
        preferServer: true,
        queueAfterActive: true,
      }).then((ok) => {
        if (opts?.trackKdRecovery && kdBridgeInFlightKeyRef.current === key) {
          kdBridgeInFlightKeyRef.current = null;
        }
        if (!ok && opts?.trackKdRecovery && stopSeq === explicitStopSeqRef.current) {
          const cur = latestStateRef.current;
          if (
            cur?.stage === "playing" &&
            cur.currentRound === "khoiDong" &&
            (cur.bannerSeq ?? 0) === expectedBannerSeq &&
            !cur.banner &&
            Boolean(cur.roundIntroDoneAt) &&
            cur.khoiDong &&
            (cur.khoiDong.segIdx ?? 0) === (opts.expectedSegIdx ?? 0) &&
            cur.khoiDong.phase !== "segmentDone" &&
            !cur.khoiDong.questionRevealed &&
            (cur.khoiDong.qIdx ?? -1) < 0 &&
            latestTtsActiveRef.current &&
            !isExplicitMuteParam
          ) {
            spokenBridgeKeysRef.current.delete(key);
            kdBridgeNeedsRecoveryRef.current = true;
            setTimeout(() => {
              if (stopSeq === explicitStopSeqRef.current) {
                recoverBlockedRoundSpeech();
              }
            }, 300);
          }
        }
      });
    };

    // 1. Round Completion bridge (when not handled by KĐ segmentDone or Tăng Tốc dedicated summary transition)
    if (state.roundStatus?.[round] === "done") {
      const skipForKdDone = round === "khoiDong" && state.khoiDong?.phase === "segmentDone";
      const skipForTtDone = round === "tangToc";
      if (!skipForKdDone && !skipForTtDone) {
        speakBridgeOnce(`round-done-${round}`, buildRoundCompleteBridgeSegment(round));
      }
      return;
    }

    // 2. Khởi Động turn bridging (entering segment >= 0 before Q1 revealed, chained after round_intro)
    if (round === "khoiDong" && state.khoiDong) {
      const kd = state.khoiDong;
      const segIdx = kd.segIdx ?? 0;
      const curSeg = kd.segments?.[segIdx];
      if (
        curSeg &&
        (!kd.started || (kd.qIdx < 0 && !kd.questionRevealed)) &&
        kd.phase !== "segmentDone" &&
        segIdx >= 0
      ) {
        const seatId = curSeg.kind === "solo" ? curSeg.seat : undefined;
        const name = seatId != null ? state.seats[seatId]?.name : undefined;
        speakBridgeOnce(
          `kd-seg-${segIdx}-${curSeg.kind}`,
          buildKhoiDongTurnBridgeSegment({
            segKind: curSeg.kind,
            segIdx,
            seatId,
            name,
            seatCount: state.seats.length || 4,
            rulesetId: state.rulesetId,
            globalMs: curSeg.globalMs,
            questions: curSeg.questions,
            totalSegments: kd.segments?.length,
          }),
          { trackKdRecovery: true, expectedSegIdx: segIdx }
        );
      }
    }

    // 3. VCNV grid reveal ("Mở Các Hàng Ngang"), row selecting & grid return bridging
    if (round === "vcnv" && state.vcnv) {
      const v = state.vcnv;
      const selectorSeat = v.selectorSeat;
      const selectorName =
        selectorSeat != null ? state.seats[selectorSeat]?.name : undefined;
      const completedRowCount = (v.rows || []).filter((r) => r.opened || r.wrong).length;
      const turnCount = Math.max(1, completedRowCount + 1);

      if (v.phase === "selecting" && v.currentRow >= 0) {
        const rowAns =
          v.currentRow === 4
            ? v.centerQuestion?.a
            : v.rows?.[v.currentRow]?.answer;
        const unit = getVcnvUnit(rowAns || "");
        const letterCount =
          v.currentRow < 4 && v.rows?.[v.currentRow]?.letterCount
            ? v.rows[v.currentRow].letterCount
            : rowAns
            ? parseVcnvAnswer(rowAns).primary.replace(/\s+/g, "").length
            : 0;
        speakBridgeOnce(
          `vcnv-select-${v.currentRow}`,
          buildVcnvRowBridgeSegment({
            mode: "selecting",
            rowIdx: v.currentRow,
            letterCount,
            unit,
            selectorName,
            selectorSeat,
            turnCount,
          })
        );
      } else if (v.phase === "grid" && v.currentRow < 0 && v.gridRevealed) {
        const openedCount = completedRowCount;
        if (openedCount === 0 && (v.gridRevealCount ?? 0) > 0) {
          speakBridgeOnce(
            "vcnv-grid-reveal",
            buildVcnvGridRevealBridgeSegments({
              selectorName,
              selectorSeat,
              turnCount,
            })
          );
        } else if (openedCount > 0 && openedCount < 4) {
          speakBridgeOnce(
            `vcnv-grid-after-${openedCount}`,
            buildVcnvRowBridgeSegment({
              mode: "grid_return",
              selectorName,
              selectorSeat,
              turnCount,
            })
          );
        }
      }
    }

    // 4. Tăng Tốc between questions (tt:next puts phase="idle", qIdx >= 0)
    if (round === "tangToc" && state.tangToc) {
      const tt = state.tangToc;
      if (tt.phase === "idle" && tt.qIdx >= 0) {
        const timeSec = Math.round((tt.timer?.totalMs || 30000) / 1000);
        const curTtQ = tt.questions?.[tt.qIdx];
        speakBridgeOnce(
          `tt-idle-${tt.qIdx}`,
          buildTangTocBridgeSegment({
            qIdx: tt.qIdx,
            totalQuestions: tt.questions?.length || 4,
            timeSec,
            questionType: (curTtQ as any)?.type,
          })
        );
      }
    }

    // 5. Về Đích pre-stage, on-stage, package choosing, package ready, and off-stage finishTurn bridging
    if (round === "veDich" && state.veDich) {
      const vd = state.veDich;
      const ownerSeat = vd.order?.[vd.turnIdx] ?? 0;
      const seatObj = state.seats[ownerSeat];
      const name = seatObj?.name;
      const score = seatObj?.score ?? 0;
      const totalTurns = vd.order?.length || state.seats.length || 4;
      const pkg = vd.packages?.[ownerSeat];

      if (vd.phase === "seatDone") {
        speakBridgeOnce(
          `vd-done-${vd.turnIdx}-${ownerSeat}`,
          buildVeDichBridgeSegment({
            kind: "seat_done",
            seatId: ownerSeat,
            name,
            score,
            turnIdx: vd.turnIdx,
            totalTurns,
            rulesetId: state.rulesetId,
            o22Quarter: state.o22Quarter,
          })
        );
      } else if (vd.phase === "packageReady" && vd.qIdx < 0) {
        const pkgPoints = (pkg || []).map((p) => p.points);
        const pkgKey = pkgPoints.join("-");
        const pkgBridgeKey = `vd-pkg-${vd.turnIdx}-${ownerSeat}-${pkgKey}`;
        const askStarKey = `vd-ask-star-${vd.turnIdx}-${ownerSeat}-0`;
        if (!spokenBridgeKeysRef.current.has(pkgBridgeKey)) {
          spokenBridgeKeysRef.current.add(pkgBridgeKey);
          const pkgSeg = buildVeDichBridgeSegment({
            kind: "package_ready",
            seatId: ownerSeat,
            name,
            score,
            turnIdx: vd.turnIdx,
            totalTurns,
            packagePoints: pkgPoints,
            rulesetId: state.rulesetId,
            o22Quarter: state.o22Quarter,
          });
          const segs: Parameters<typeof speakDualMcScriptAsync>[0] = [
            { ...pkgSeg, pauseAfterMs: 300 },
          ];
          const starDeclKey = `${vd.turnIdx}-${ownerSeat}-0`;
          const starAlreadyChosenOrDeclared = Boolean(
            vd.hopeStarUsed?.includes(ownerSeat) ||
            vd.hopeStarActive ||
            declaredHopeStarRef.current === starDeclKey
          );
          if (!starAlreadyChosenOrDeclared && !spokenBridgeKeysRef.current.has(askStarKey)) {
            if (Math.random() < 0.45) {
              segs.push({
                ...buildVeDichMcEncouragementSegment({
                  kind: "after_package",
                  ownerName: name || `Thí sinh ${ownerSeat + 1}`,
                  role: pkgSeg.role === "ngoc_huy" ? "khanh_vy" : "ngoc_huy",
                }),
                pauseAfterMs: 220,
              });
            }
            spokenBridgeKeysRef.current.add(askStarKey);
            const starPrompt = buildVeDichHopeStarPrompt({
              ownerName: name || `Thí sinh ${ownerSeat + 1}`,
              points: pkgPoints[0] ?? 20,
              qIdx: 0,
              role: pkgSeg.role === "ngoc_huy" ? "khanh_vy" : "ngoc_huy",
            });
            segs.push({
              role: starPrompt.role,
              kind: "breather",
              pauseAfterMs: 0,
              text: starPrompt.text,
            });
          } else if (Math.random() < 0.65) {
            segs.push(
              buildVeDichMcEncouragementSegment({
                kind: vd.hopeStarActive || declaredHopeStarRef.current === starDeclKey ? "after_star" : "after_package",
                ownerName: name || `Thí sinh ${ownerSeat + 1}`,
                role: pkgSeg.role === "ngoc_huy" ? "khanh_vy" : "ngoc_huy",
              })
            );
          }
          void speakDualMcScriptAsync(segs, {
            season: effectiveAudioSeason,
            preferServer: true,
            queueAfterActive: true,
          });
        }
      } else if (vd.phase === "choosing") {
        const seg = buildVeDichBridgeSegment({
          kind: "choosing",
          seatId: ownerSeat,
          name,
          score,
          turnIdx: vd.turnIdx,
          totalTurns,
          rulesetId: state.rulesetId,
          o22Quarter: state.o22Quarter,
        });
        const key = `vd-choose-${vd.turnIdx}-${ownerSeat}`;
        if (!spokenBridgeKeysRef.current.has(key)) {
          spokenBridgeKeysRef.current.add(key);
          void speakDualMcScriptAsync([seg], { season: effectiveAudioSeason, preferServer: true, queueAfterActive: true });
        }
      } else if (vd.onStage && vd.qIdx < 0) {
        const onStageKey = `vd-onstage-${vd.turnIdx}-${ownerSeat}`;
        if (!spokenBridgeKeysRef.current.has(onStageKey)) {
          spokenBridgeKeysRef.current.add(onStageKey);
          const seg = buildVeDichBridgeSegment({
            kind: "on_stage",
            seatId: ownerSeat,
            name,
            score,
            turnIdx: vd.turnIdx,
            totalTurns,
            rulesetId: state.rulesetId,
            o22Quarter: state.o22Quarter,
          });
          void speakDualMcScriptAsync([seg], { season: effectiveAudioSeason, preferServer: true, queueAfterActive: true });
        }
      } else if (vd.phase === "idle" && !vd.onStage && vd.qIdx < 0) {
        speakBridgeOnce(
          `vd-prestage-${vd.turnIdx}-${ownerSeat}`,
          buildVeDichBridgeSegment({
            kind: "pre_stage",
            seatId: ownerSeat,
            name,
            score,
            turnIdx: vd.turnIdx,
            totalTurns,
            rulesetId: state.rulesetId,
            o22Quarter: state.o22Quarter,
          })
        );
      }
    }
  }, [
    isExplicitMuteParam,
    state?.stage,
    state?.currentRound,
    state?.banner,
    state?.bannerSeq,
    state?.introStandby,
    state?.roundIntroDoneAt,
    state?.roundStatus,
    state?.seats,
    state?.khoiDong?.segIdx,
    state?.khoiDong?.started,
    state?.khoiDong?.phase,
    state?.khoiDong?.qIdx,
    state?.khoiDong?.questionRevealed,
    state?.vcnv?.phase,
    state?.vcnv?.currentRow,
    state?.vcnv?.rows,
    state?.vcnv?.gridRevealed,
    state?.vcnv?.gridRevealCount,
    state?.vcnv?.selectorSeat,
    state?.vcnv?.selectorTurnCount,
    state?.tangToc?.phase,
    state?.tangToc?.qIdx,
    state?.veDich?.phase,
    state?.veDich?.turnIdx,
    state?.veDich?.onStage,
    state?.veDich?.qIdx,
    state?.veDich?.packages,
    ttsActive,
    effectiveAudioSeason,
  ]);

  // Automated Vietnamese Smart TTS question reading with season speed calibration & role alternation
  useEffect(() => {
    if (!state || !ttsActive) return;
    let currentQ = "";
    let questionSeatId: number | undefined;

    if (
      state.currentRound === "khoiDong" &&
      state.khoiDong?.started &&
      state.khoiDong?.questionRevealed &&
      state.khoiDong.phase !== "intro" &&
      state.khoiDong.phase !== "result" &&
      state.khoiDong.phase !== "segmentDone" &&
      state.khoiDong.current?.q
    ) {
      currentQ = state.khoiDong.current.q;
      const curSeg = state.khoiDong.segments?.[state.khoiDong.segIdx];
      questionSeatId = curSeg?.kind === "solo" ? curSeg.seat : undefined;
    } else if (state.currentRound === "vcnv" && state.vcnv?.phase === "question") {
      const curIdx = state.vcnv.currentRow;
      const isCenter = curIdx === 4;
      const rawQ = isCenter ? (state.vcnv.centerQuestion?.q || "") : (state.vcnv.rows[curIdx]?.hint || "");
      const baseQ = stripVcnvLetterCount(rawQ);
      currentQ = baseQ || "";
    } else if (state.currentRound === "tangToc" && state.tangToc?.phase === "question") {
      const tt = state.tangToc;
      currentQ = tt.questions[tt.qIdx]?.q || "";
    } else if (
      state.currentRound === "veDich" &&
      state.veDich?.current?.q?.q &&
      state.veDich.phase === "thinking"
    ) {
      currentQ = state.veDich.current.q.q;
      questionSeatId = state.veDich.order[state.veDich.turnIdx];
    } else if (state.currentRound === "veDich" && state.veDich?.phase === "stealing") {
      // Never re-read the question during the 5s steal buzz window
      currentQ = "";
    } else if (state.currentRound === "cauHoiPhu" && state.cauHoiPhu?.phase === "question") {
      const cp = state.cauHoiPhu;
      currentQ = cp.questions[cp.qIdx]?.q || "";
    }

    if (currentQ && currentQ !== lastQuestionRef.current) {
      lastQuestionRef.current = currentQ;
      // Once the question is already displayed on screen, read it DIRECTLY across ALL rounds
      // (zero verbose Hope Star / point preambles after the question has appeared!)
      speakSmartQuestion(currentQ, {
        season: effectiveTtsSeason,
        round: state.currentRound || undefined,
        seatId: questionSeatId,
        segIdx: state.currentRound === "khoiDong" ? state.khoiDong?.segIdx : undefined,
        qIdx:
          state.currentRound === "khoiDong"
            ? state.khoiDong?.qIdx
            : state.currentRound === "tangToc"
            ? state.tangToc?.qIdx
            : state.currentRound === "veDich"
            ? state.veDich?.qIdx
            : state.currentRound === "cauHoiPhu"
            ? state.cauHoiPhu?.qIdx
            : undefined,
        rowIdx: state.currentRound === "vcnv" ? state.vcnv?.currentRow : undefined,
        queueAfterActive:
          state.currentRound === "khoiDong" ||
          state.currentRound === "tangToc"
            ? true
            : undefined,
      });
    } else if (!currentQ && lastQuestionRef.current) {
      lastQuestionRef.current = "";
      cancelQuestionTTS();
    }

    // Pre-warm upcoming questions and summarized answers across ALL rounds before host triggers verdict/reveal
    if (state.currentRound === "khoiDong" && state.khoiDong) {
      const seatId = state.khoiDong.segments?.[state.khoiDong.segIdx ?? 0]?.seat;
      if (state.khoiDong.current?.q && !state.khoiDong.questionRevealed) {
        prefetchOlympiaTtsAudio(state.khoiDong.current.q, {
          season: effectiveTtsSeason,
          round: "khoiDong",
          seatId,
          segIdx: state.khoiDong.segIdx,
        });
      }
      if (state.khoiDong.current?.a && state.khoiDong.questionRevealed) {
        const cleanAns = formatFullOlympiaAnswer(state.khoiDong.current.a);
        if (cleanAns) {
          const isRapidKdSeason = /^(?:O13-21|O1[3-9]|O2[0-2])$/i.test(String(effectiveTtsSeason || ""));
          prefetchOlympiaTtsAudio(
            isRapidKdSeason ? `Đáp án: ${cleanAns}` : cleanAns,
            {
              season: effectiveTtsSeason,
              round: "khoiDong",
              segment: "result",
              seatId,
              segIdx: state.khoiDong.segIdx,
              speedCategory: isRapidKdSeason ? "question" : undefined,
            }
          );
        }
      }
    } else if (state.currentRound === "vcnv" && state.vcnv) {
      const v = state.vcnv;
      const curRow = v.currentRow ?? -1;
      const rawPrompt = curRow === 4 ? v.centerQuestion?.q : (curRow >= 0 && curRow < 4 ? v.rows?.[curRow]?.hint : undefined);
      const cleanPrompt = rawPrompt ? stripVcnvLetterCount(rawPrompt) : "";
      if (cleanPrompt && v.phase === "selecting") {
        prefetchOlympiaTtsAudio(cleanPrompt, {
          season: effectiveTtsSeason,
          round: "vcnv",
          rowIdx: curRow,
        });
      }
      const rowAns = curRow === 4 ? v.centerQuestion?.a : v.rows?.[curRow]?.answer;
      if (rowAns && v.phase === "question") {
        const cleanAns = summarizeOlympiaAnswer(rowAns);
        if (cleanAns) {
          prefetchOlympiaTtsAudio(cleanAns, {
            season: effectiveTtsSeason,
            round: "vcnv",
            segment: "result",
            rowIdx: curRow,
          });
        }
      }
    } else if (state.currentRound === "tangToc" && state.tangToc) {
      const tt = state.tangToc;
      const qObj = tt.qIdx != null && tt.qIdx >= 0 ? tt.questions?.[tt.qIdx] : null;
      if (qObj?.q && tt.phase === "idle") {
        prefetchOlympiaTtsAudio(qObj.q, {
          season: effectiveTtsSeason,
          round: "tangToc",
        });
      }
      if (qObj?.answer && tt.phase === "question") {
        const cleanAns = summarizeOlympiaAnswer(qObj.answer);
        if (cleanAns) {
          prefetchOlympiaTtsAudio(cleanAns, {
            season: effectiveTtsSeason,
            round: "tangToc",
            segment: "result",
          });
        }
      }
    } else if (state.currentRound === "veDich" && state.veDich) {
      const vd = state.veDich;
      const owner = vd.order?.[vd.turnIdx];
      if (vd.current?.q?.q && vd.phase === "packageReady") {
        prefetchOlympiaTtsAudio(vd.current.q.q, {
          season: effectiveTtsSeason,
          round: "veDich",
          seatId: owner,
        });
      }
      if (vd.current?.q?.a && (vd.phase === "thinking" || vd.phase === "stealing")) {
        const cleanAns = summarizeOlympiaAnswer(vd.current.q.a);
        if (cleanAns) {
          prefetchOlympiaTtsAudio(cleanAns, {
            season: effectiveTtsSeason,
            round: "veDich",
            segment: "result",
            seatId: owner,
          });
        }
      }
    } else if (state.currentRound === "cauHoiPhu" && state.cauHoiPhu) {
      const cp = state.cauHoiPhu;
      const qObj = cp.qIdx != null && cp.qIdx >= 0 ? cp.questions?.[cp.qIdx] : null;
      if (qObj?.a && cp.phase === "question") {
        const cleanAns = summarizeOlympiaAnswer(qObj.a);
        if (cleanAns) {
          prefetchOlympiaTtsAudio(cleanAns, {
            season: effectiveTtsSeason,
            round: "cauHoiPhu",
            segment: "result",
          });
        }
      }
    }
  }, [
    ttsActive,
    effectiveAudioSeason,
    state?.currentRound,
    state?.khoiDong?.started,
    state?.khoiDong?.questionRevealed,
    state?.khoiDong?.phase,
    state?.khoiDong?.qIdx,
    state?.khoiDong?.current?.q,
    state?.khoiDong?.segIdx,
    state?.vcnv?.phase,
    state?.vcnv?.currentRow,
    state?.tangToc?.phase,
    state?.tangToc?.qIdx,
    state?.veDich?.phase,
    state?.veDich?.current?.q?.q,
    state?.veDich?.order,
    state?.veDich?.turnIdx,
    state?.cauHoiPhu?.phase,
    state?.cauHoiPhu?.qIdx,
  ]);

  // Replay question event listener
  useEffect(() => {
    const handleReplay = () => {
      lastQuestionRef.current = "";
      if (!state || !ttsActive) return;
      let currentQ = "";
      let questionSeatId: number | undefined;

      if (state.currentRound === "khoiDong" && state.khoiDong) {
        currentQ = state.khoiDong.current?.q || "";
        const segIdx = state.khoiDong.segIdx ?? 0;
        const curSeg = state.khoiDong.segments?.[segIdx];
        if (curSeg?.kind === "solo" && curSeg.seat != null) {
          questionSeatId = curSeg.seat;
        }
      } else if (state.currentRound === "vcnv" && state.vcnv) {
        const curIdx = state.vcnv.currentRow;
        const isCenter = curIdx === 4;
        const rawQ = isCenter ? (state.vcnv.centerQuestion?.q || "") : (state.vcnv.rows[curIdx]?.hint || "");
        currentQ = stripVcnvLetterCount(rawQ);
      } else if (state.currentRound === "tangToc" && state.tangToc) {
        currentQ = state.tangToc.questions[state.tangToc.qIdx]?.q || "";
      } else if (state.currentRound === "veDich" && state.veDich) {
        currentQ = state.veDich.current?.q?.q || "";
        const curSeat = state.veDich.order?.[state.veDich.turnIdx];
        if (curSeat != null) questionSeatId = curSeat;
      } else if (state.currentRound === "cauHoiPhu" && state.cauHoiPhu) {
        currentQ = state.cauHoiPhu.questions[state.cauHoiPhu.qIdx]?.q || "";
      }

      if (currentQ) {
        lastQuestionRef.current = currentQ;
        speakSmartQuestion(currentQ, {
          season: effectiveAudioSeason,
          round: state.currentRound || undefined,
          seatId: questionSeatId,
          segIdx: state.currentRound === "khoiDong" ? state.khoiDong?.segIdx : undefined,
          rowIdx: state.currentRound === "vcnv" ? state.vcnv?.currentRow : undefined,
          allowRepeat: true,
        });
      }
    };

    window.addEventListener("olympia:tts-replay", handleReplay);
    return () => window.removeEventListener("olympia:tts-replay", handleReplay);
  }, [state, ttsActive, effectiveAudioSeason]);

  // Automated Countdown Expiration Hook across all rounds

  useEffect(() => {
    if (!state || !ttsActive || state.stage !== "playing" || !state.currentRound) return;

    let timeoutKey: string | null = null;
    let speechText = "";
    let speechRole: "khanh_vy" | "ngoc_huy" = "ngoc_huy";
    let delayMs = 600;
    let followUpSegments: ReturnType<typeof buildTangTocFinalSuspenseSegment>[] = [];

    // 1. Khởi Động: Turn Finish or Segment Done
    if (state.currentRound === "khoiDong" && state.khoiDong) {
      const kd = state.khoiDong;
      const segIdx = kd.segIdx ?? 0;
      const curSeg = kd.segments?.[segIdx];
      const isSolo = curSeg?.kind === "solo";
      const isFinalKdTurn = segIdx + 1 >= (kd.segments?.length || 1);

      // 1a. O22 expired with NO buzzer on current question: wait for question TTS to finish, then announce answer + inter-turn scores
      if (
        kd.phase === "question" &&
        state.rulesetId === "O22" &&
        kd.questionRevealed &&
        kd.buzzedSeat == null &&
        kd.current?.a &&
        curSeg?.globalMs &&
        kd.globalTimer &&
        kd.globalTimer.remainingMs <= 0
      ) {
        const unbuzzedKey = `kd-o22-unbuzzed-timeout-${segIdx}-${kd.qIdx}`;
        if (!handledTimeoutsRef.current.has(unbuzzedKey)) {
          handledTimeoutsRef.current.add(unbuzzedKey);
          const ansText = formatFullOlympiaAnswer(kd.current.a);
          const segs: Parameters<typeof speakDualMcScriptAsync>[0] = [
            {
              role: "ngoc_huy",
              kind: "breather",
              pauseAfterMs: 250,
              text: ansText ? `Và đáp án là: ${ansText}.` : "Đã hết thời gian lượt thi!",
            },
          ];
          if (!isFinalKdTurn) {
            const scoreKey = `kd-turn-score-announced-${segIdx}`;
            if (!handledTimeoutsRef.current.has(scoreKey)) {
              handledTimeoutsRef.current.add(scoreKey);
              const scoreReadout = buildKhoiDongInterTurnScoreReadout(
                activeSeats(state).map((s) => ({
                  seatId: s.id,
                  name: s.name || `Thí sinh ${s.id + 1}`,
                  score: s.score ?? 0,
                }))
              );
              if (scoreReadout) {
                segs.push({
                  role: "khanh_vy",
                  kind: "round_transition",
                  pauseAfterMs: 0,
                  text: scoreReadout,
                });
              }
            }
          } else {
            segs.push(buildKhoiDongFinalScoreTransitionSegment());
          }
          void speakDualMcScriptAsync(segs, {
            season: effectiveAudioSeason,
            preferServer: true,
            queueAfterActive: true,
          });
        }
      } else if (kd.phase === "segmentDone") {
        // 1b. Explicit segmentDone (speaks inter-turn/final readout if not already announced right after last question verdict)
        timeoutKey = `kd-segdone-readout-${segIdx}`;
        const alreadyAnnounced = handledTimeoutsRef.current.has(`kd-turn-score-announced-${segIdx}`);
        if (!handledTimeoutsRef.current.has(timeoutKey) && (!alreadyAnnounced || isFinalKdTurn)) {
          speechRole = "ngoc_huy";
          delayMs = 1050; // wait for finish_turn fanfare & kd:finishTurn ttsStop to settle
          if (alreadyAnnounced && isFinalKdTurn) {
            const finalSeg = buildKhoiDongFinalScoreTransitionSegment();
            speechRole = finalSeg.role;
            speechText = finalSeg.text;
          } else if (isSolo && curSeg?.seat != null) {
            const contestantName = state.seats[curSeg.seat]?.name || `Thí sinh ${curSeg.seat + 1}`;
            const contestantScore = state.seats[curSeg.seat]?.score ?? 0;
            speechText = `Lượt Khởi Động của bạn ${contestantName} đã khép lại với ${contestantScore} điểm!`;
            handledTimeoutsRef.current.add(`kd-turn-score-announced-${segIdx}`);
            if (isFinalKdTurn) {
              followUpSegments = [buildKhoiDongFinalScoreTransitionSegment()];
            }
          } else if (!isFinalKdTurn && (state.rulesetId === "O22" || state.rulesetId === "O23")) {
            const scoreReadout = buildKhoiDongInterTurnScoreReadout(
              activeSeats(state).map((s) => ({
                seatId: s.id,
                name: s.name || `Thí sinh ${s.id + 1}`,
                score: s.score ?? 0,
              }))
            );
            speechText = scoreReadout || "Lượt thi Khởi Động vừa rồi đã kết thúc!";
            handledTimeoutsRef.current.add(`kd-turn-score-announced-${segIdx}`);
          } else {
            speechText = "Thời gian dành cho lượt thi Khởi Động vừa rồi đã kết thúc!";
            if (isFinalKdTurn) {
              followUpSegments = [buildKhoiDongFinalScoreTransitionSegment()];
            }
          }
        }
      }
    }

    // 2. VCNV: 15s Row Thinking Timer Expiration
    else if (state.currentRound === "vcnv" && state.vcnv) {
      const v = state.vcnv;
      if (v.phase === "question" && v.timer && v.timer.startedAt == null && v.timer.remainingMs <= 0) {
        timeoutKey = `vcnv-timeout-row-${v.currentRow}`;
        if (!handledTimeoutsRef.current.has(timeoutKey)) {
          speechRole = "khanh_vy";
          speechText = "Đã hết thời gian 15 giây suy nghĩ!";
          delayMs = 300;
        }
      }
    }

    // 3. Tăng Tốc: Question Thinking Timer Expiration (Q4 triggers dramatic suspense bridge after timer ends)
    else if (state.currentRound === "tangToc" && state.tangToc) {
      const tt = state.tangToc;
      if (tt.phase === "question" && tt.timer && tt.timer.startedAt == null && tt.timer.remainingMs <= 0) {
        timeoutKey = `tangtoc-timeout-q-${tt.qIdx}`;
        if (!handledTimeoutsRef.current.has(timeoutKey)) {
          speechRole = "ngoc_huy";
          speechText =
            tt.qIdx === 3
              ? "Đã hết thời gian suy nghĩ câu hỏi Tăng tốc cuối cùng!"
              : "Đã hết thời gian!";
          delayMs = 400;
        }
      }
    }

    // 4. Về Đích: Main Thinking Timer Expiration or Steal 5s Expiration
    else if (state.currentRound === "veDich" && state.veDich) {
      const vd = state.veDich;
      if (vd.phase === "thinking" && vd.timer && vd.timer.startedAt == null && vd.timer.remainingMs <= 0) {
        timeoutKey = `vedich-timeout-turn-${vd.turnIdx}-q-${vd.qIdx}`;
        if (!handledTimeoutsRef.current.has(timeoutKey)) {
          speechRole = "ngoc_huy";
          speechText = "Đã hết thời gian suy nghĩ!";
          delayMs = 300;
        }
      }
      // Note: Do NOT speak separate "Đã hết 5 giây giành quyền trả lời!" here,
      // because DisplayScreen's result announcement handler (noSteal) speaks it
      // followed directly by the full detailed answer and explanation.
    }

    // Execute speech if a new timeout is detected
    if (timeoutKey && speechText && !handledTimeoutsRef.current.has(timeoutKey)) {
      handledTimeoutsRef.current.add(timeoutKey);
      if (timeoutDelayTimerRef.current) clearTimeout(timeoutDelayTimerRef.current);
      const curFollowUps = followUpSegments;
      const isTangTocQ4 = state.currentRound === "tangToc" && state.tangToc?.qIdx === 3;
      timeoutDelayTimerRef.current = setTimeout(() => {
        timeoutDelayTimerRef.current = null;
        if (curFollowUps.length > 0) {
          void speakDualMcScriptAsync(
            [
              {
                role: speechRole,
                kind: "breather",
                pauseAfterMs: isTangTocQ4 ? 1200 : 250,
                text: speechText,
              },
              ...curFollowUps,
            ],
            {
              season: effectiveAudioSeason,
              preferServer: true,
              queueAfterActive: true,
            }
          );
        } else {
          speakOlympiaTTS(speechText, {
            role: speechRole,
            round: state.currentRound || undefined,
            season: effectiveAudioSeason,
            segment: "question",
            queueAfterActive: state.currentRound === "tangToc" ? true : undefined,
          });
        }
      }, delayMs);
    }
  }, [
    state?.currentRound,
    state?.stage,
    state?.khoiDong?.phase,
    state?.khoiDong?.segIdx,
    state?.khoiDong?.globalTimer?.remainingMs,
    state?.vcnv?.phase,
    state?.vcnv?.currentRow,
    state?.vcnv?.timer?.remainingMs,
    state?.vcnv?.timer?.startedAt,
    state?.tangToc?.phase,
    state?.tangToc?.qIdx,
    state?.tangToc?.timer?.remainingMs,
    state?.tangToc?.timer?.startedAt,
    state?.veDich?.phase,
    state?.veDich?.turnIdx,
    state?.veDich?.qIdx,
    state?.veDich?.timer?.remainingMs,
    state?.veDich?.timer?.startedAt,
    state?.veDich?.steal?.open,
    state?.veDich?.steal?.buzzedSeat,
    state?.veDich?.steal?.timer?.remainingMs,
    state?.veDich?.steal?.timer?.startedAt,
    ttsActive,
    effectiveAudioSeason,
    state?.seats,
  ]);

  // VCNV chronological CNV buzzer sequence announcement
  const prevCnvBellsLenRef = useRef<number>(0);
  useEffect(() => {
    if (!state || state.currentRound !== "vcnv") {
      prevCnvBellsLenRef.current = 0;
      return;
    }
    const bells = state.vcnv?.bells || [];
    if (bells.length > prevCnvBellsLenRef.current) {
      prevCnvBellsLenRef.current = bells.length;
      if (ttsActive) {
        const bellNames = bells.map(
          (b) => state.seats[b.seat]?.name || `Thí sinh ${b.seat + 1}`
        );
        handleVcnvBellInterrupt(bellNames, {
          season: effectiveAudioSeason,
          round: "vcnv",
          rowIdx: state.vcnv?.currentRow,
          interruptDelayMs: 450,
        });
      } else {
        smoothStopOlympiaTTS(30, 160, { onlySegments: ["question", "round_intro", "round_transition", "breather"] });
      }
    } else if (bells.length < prevCnvBellsLenRef.current) {
      prevCnvBellsLenRef.current = bells.length;
    }
  }, [
    state?.currentRound,
    state?.vcnv?.bells,
    state?.vcnv?.currentRow,
    state?.seats,
    ttsActive,
    effectiveAudioSeason,
  ]);

  // Cancel dramatic Về Đích steal call if stealing phase/round ends, TTS disables, or component unmounts
  useEffect(() => {
    if (
      !state ||
      !ttsActive ||
      state.currentRound !== "veDich" ||
      state.veDich?.phase !== "stealing" ||
      state.veDich?.steal?.buzzedSeat == null
    ) {
      cancelDramaticStealCall();
    }
  }, [
    ttsActive,
    state?.currentRound,
    state?.veDich?.phase,
    state?.veDich?.steal?.buzzedSeat,
  ]);

  useEffect(() => {
    return () => {
      cancelDramaticStealCall();
    };
  }, []);

  // Natural speech stop on contestant buzzer activation & reflex callout (Khởi Động, Về Đích, Câu Hỏi Phụ)
  const prevBuzzKeyRef = useRef<string | null>(null);
  useEffect(() => {
    if (!state) return;
    const buzzerSeat =
      state.currentRound === "khoiDong"
        ? state.khoiDong?.buzzedSeat
        : state.currentRound === "veDich" && state.veDich?.phase === "stealing"
        ? state.veDich?.steal?.buzzedSeat
        : state.currentRound === "cauHoiPhu"
        ? state.cauHoiPhu?.buzzedSeat
        : null;

    const currentBuzzKey = buzzerSeat != null ? `${state.currentRound}:${buzzerSeat}` : null;

    if (currentBuzzKey && currentBuzzKey !== prevBuzzKeyRef.current) {
      if (ttsActive && buzzerSeat != null) {
        const contestantName = state.seats[buzzerSeat]?.name || `Thí sinh ${buzzerSeat + 1}`;
        if (state.currentRound === "veDich") {
          // Wait for the server's random 2.0-3.0s wide-podium hold before host calls name;
          // keep any ongoing MC question speech alive until the co-host steps in.
          const holdDelayMs = state.veDich?.steal?.buzzHoldUntil
            ? Math.max(500, state.veDich.steal.buzzHoldUntil - serverNow())
            : 2500;
          scheduleDramaticStealCall(contestantName, {
            season: effectiveAudioSeason,
            dramaticDelayMs: holdDelayMs,
          });
        } else {
          let readingHost: "khanh_vy" | "ngoc_huy" = "khanh_vy";
          let coHost: "khanh_vy" | "ngoc_huy" = "ngoc_huy";

          if (state.currentRound === "khoiDong") {
            const hosts = resolveTurnHosts("khoiDong", state.khoiDong?.segIdx ?? 0);
            readingHost = hosts.readingHost;
            coHost = hosts.coHost;
          } else {
            readingHost = "ngoc_huy";
            coHost = "khanh_vy";
          }

          const isKdBuzz = state.currentRound === "khoiDong";
          const isRapidTimedKd = isKdBuzz && Boolean(state.khoiDong?.globalTimer);
          handleBuzzerInterrupt(contestantName, {
            readingHost,
            coHost,
            season: isKdBuzz ? effectiveTtsSeason : effectiveAudioSeason,
            round: state.currentRound || undefined,
            calloutStyle: isKdBuzz ? "concise" : "broadcast",
            reflexPauseMs: isKdBuzz ? (isRapidTimedKd ? 180 : 320) : 650,
            reflexStopMaxMs: isKdBuzz ? 220 : undefined,
          });
        }
      } else {
        smoothStopOlympiaTTS(30, 160, { onlySegments: ["question", "round_intro", "round_transition", "breather"] });
      }
    }
    prevBuzzKeyRef.current = currentBuzzKey;
  }, [
    state?.khoiDong?.buzzedSeat,
    state?.veDich?.phase,
    state?.veDich?.steal?.buzzedSeat,
    state?.cauHoiPhu?.buzzedSeat,
    ttsActive,
    effectiveAudioSeason,
    state?.currentRound,
    state?.khoiDong?.segIdx,
    state?.seats,
  ]);

  // Vocalize grouped answers and speed callouts when answers are revealed
  const prevRevealKeyRef = useRef<string | null>(null);
  const spokenVcnvRevealKeysRef = useRef<Set<string>>(new Set());
  const spokenTtRevealKeysRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (!state || !ttsActive) return;

    if (state.currentRound === "vcnv" && state.vcnv?.answersRevealed && state.vcnv.phase === "answers") {
      const rKey = `vcnv-reveal-${state.vcnv.currentRow}`;
      if (rKey !== prevRevealKeyRef.current && !spokenVcnvRevealKeysRef.current.has(rKey)) {
        prevRevealKeyRef.current = rKey;
        spokenVcnvRevealKeysRef.current.add(rKey);
        const targetAns = state.vcnv.currentRow === 4
          ? state.vcnv.centerQuestion?.a
          : state.vcnv.rows[state.vcnv.currentRow]?.answer;
        const elimSet = new Set(state.vcnv?.eliminatedSeats || []);
        const eligibleSeats = activeSeats(state).filter((s) => !elimSet.has(s.id));
        const subs = eligibleSeats.map((s) => ({
          seat: s.id,
          name: s.name || `Thí sinh ${s.id + 1}`,
          answer: state.vcnv?.answers?.[s.id]?.text || "",
          noAnswer: !state.vcnv?.answers?.[s.id]?.text,
        }));
        const groups = groupContestantAnswers(subs, targetAns);
        const commentary = generateGroupedAnswerCommentary(groups, {
          round: "vcnv",
          totalContestants: eligibleSeats.length || 4,
          variantSeed: state.vcnv.currentRow,
        });
        if (commentary) {
          const vcnvHost = resolveTurnHosts("vcnv", state.vcnv.currentRow).readingHost;
          speakOlympiaTTS(commentary, {
            round: "vcnv",
            role: vcnvHost,
            segment: "answers_summary",
            rowIdx: state.vcnv.currentRow,
            season: effectiveAudioSeason,
          });
        }
      }
    } else if (state.currentRound === "tangToc" && (state.tangToc?.phase === "ranking" || state.tangToc?.phase === "graded")) {
      const rKey = `tt-reveal-${state.tangToc.qIdx}`;
      if (rKey !== prevRevealKeyRef.current && !spokenTtRevealKeysRef.current.has(rKey)) {
        prevRevealKeyRef.current = rKey;
        spokenTtRevealKeysRef.current.add(rKey);
        const targetAns = state.tangToc.correctAnswer || state.tangToc.questions[state.tangToc.qIdx]?.answer;
        const ttActiveSeats = activeSeats(state);
        const subs = ttActiveSeats.map((s) => ({
          seat: s.id,
          name: s.name || `Thí sinh ${s.id + 1}`,
          answer: state.tangToc?.submissions?.[s.id]?.answer || "",
          ms: state.tangToc?.submissions?.[s.id]?.ms,
          noAnswer: !state.tangToc?.submissions?.[s.id]?.answer,
        }));
        const groups = groupContestantAnswers(subs, targetAns);
        const answerCommentary = generateGroupedAnswerCommentary(groups, {
          round: "tangToc",
          totalContestants: ttActiveSeats.length || 4,
          variantSeed: state.tangToc.qIdx,
        });
        const speedCommentary = generateTangTocTimeCallout(subs);
        const fullCommentary = [answerCommentary, speedCommentary].filter(Boolean).join(" ");
        if (fullCommentary) {
          speakOlympiaTTS(fullCommentary, {
            round: "tangToc",
            role: "ngoc_huy",
            segment: "answers_summary",
            season: effectiveAudioSeason,
            queueAfterActive: true,
          });
        }
      }
    }
  }, [
    state?.currentRound,
    state?.vcnv?.answersRevealed,
    state?.vcnv?.phase,
    state?.vcnv?.currentRow,
    state?.vcnv?.answers,
    state?.vcnv?.rows,
    state?.vcnv?.centerQuestion,
    state?.tangToc?.phase,
    state?.tangToc?.qIdx,
    state?.tangToc?.submissions,
    state?.tangToc?.questions,
    state?.tangToc?.correctAnswer,
    ttsActive,
    state?.seats,
  ]);

  // Announce Về Đích Ngôi sao hy vọng toggle immediately when selected before/between questions
  const prevVeDichHopeStarRef = useRef<string | null>(null);
  useEffect(() => {
    if (!state || state.currentRound !== "veDich" || !state.veDich) {
      prevVeDichHopeStarRef.current = null;
      return;
    }
    const vd = state.veDich;
    const owner = vd.order[vd.turnIdx];
    const starKey = vd.hopeStarActive ? `${vd.turnIdx}-${owner}-${vd.qIdx}` : null;
    if (starKey && starKey !== prevVeDichHopeStarRef.current) {
      prevVeDichHopeStarRef.current = starKey;
      if (ttsActive && vd.phase !== "thinking") {
        const ownerName = state.seats[owner]?.name || `Thí sinh ${owner + 1}`;
        const upcomingPts =
          vd.current?.points ??
          vd.packages[owner]?.[Math.max(0, vd.qIdx + 1)]?.points ??
          20;
        const callout = buildVeDichHopeStarActivatedCallout({
          ownerName,
          points: upcomingPts,
        });
        const encourageText =
          Math.random() < 0.55
            ? `${callout} ${buildVeDichMcEncouragementSegment({
                kind: "after_star",
                ownerName,
                role: "khanh_vy",
              }).text}`
            : callout;
        speakOlympiaTTS(encourageText, {
          role: "khanh_vy",
          round: "veDich",
          segment: "breather",
          season: effectiveAudioSeason,
          queueAfterActive: true,
        });
      }
    } else if (!vd.hopeStarActive) {
      prevVeDichHopeStarRef.current = null;
    }
  }, [
    ttsActive,
    state?.currentRound,
    state?.veDich?.hopeStarActive,
    state?.veDich?.turnIdx,
    state?.veDich?.qIdx,
    state?.veDich?.phase,
    state?.seats,
    effectiveAudioSeason,
  ]);

  // Vocalize result confirmation ("Chính xác!") or concise summarized answer + VCNV/Tăng Tốc grouped points
  const prevVerdictRef = useRef<string | null>(null);
  const spokenVerdictKeysRef = useRef<Set<string>>(new Set());
  const vdVerdictTimerRef = useRef<number | null>(null);
  useEffect(() => {
    return () => {
      if (vdVerdictTimerRef.current != null) {
        window.clearTimeout(vdVerdictTimerRef.current);
        vdVerdictTimerRef.current = null;
      }
    };
  }, []);
  const prevVcnvRowGradeSeqRef = useRef<number>(0);
  const prevTtGradedKeyRef = useRef<string | null>(null);
  const spokenTtGradeKeysRef = useRef<Set<string>>(new Set());
  const prevTtRoundDoneRef = useRef<boolean>(false);
  useEffect(() => {
    if (!state) {
      prevVcnvRowGradeSeqRef.current = 0;
      prevTtGradedKeyRef.current = null;
      prevTtRoundDoneRef.current = false;
      return;
    }
    if (!ttsActive) return;

    // VCNV row / center question grading grouped score callout
    if (state.currentRound === "vcnv" && state.vcnv?.lastRowGrade) {
      const g = state.vcnv.lastRowGrade;
      if (g.seq > prevVcnvRowGradeSeqRef.current) {
        prevVcnvRowGradeSeqRef.current = g.seq;
        const elimSet = new Set(state.vcnv.eliminatedSeats || []);
        const eligibleSeats = activeSeats(state).filter((s) => !elimSet.has(s.id));
        const entries = eligibleSeats.map((s) => ({
          seatId: s.id,
          name: s.name || `Thí sinh ${s.id + 1}`,
          points: g.awardedSeats.includes(s.id) ? g.pointsEach : 0,
        }));
        const scoreAnnouncement = buildGroupedScoreAwardAnnouncement(entries, {
          round: "vcnv",
          rowIdx: g.row,
        });
        const vcnvHosts = resolveTurnHosts("vcnv", g.row);
        if (scoreAnnouncement) {
          speakOlympiaTTS(scoreAnnouncement, {
            round: "vcnv",
            role: vcnvHosts.readingHost,
            segment: "result",
            rowIdx: g.row,
            season: effectiveAudioSeason,
            queueAfterActive: true,
          });
        }
        if (g.row === 4 && !state.vcnv.solvedBy && eligibleSeats.length > 0) {
          const final15sText =
            "Câu hỏi ở ô trung tâm đã hoàn thành. Các bạn thí sinh còn lại sẽ có 15 giây cuối cùng để đưa ra từ khóa cho Chướng ngại vật mà các bạn đang nghĩ tới. Thời gian bắt đầu!";
          speakOlympiaTTS(final15sText, {
            round: "vcnv",
            role: vcnvHosts.coHost,
            segment: "round_transition",
            rowIdx: 4,
            season: effectiveAudioSeason,
            queueAfterActive: true,
          });
        }
      }
    }

    if (state.currentRound === "tangToc" && state.roundStatus?.tangToc === "done") {
      if (!prevTtRoundDoneRef.current && !state.summaryState?.active) {
        prevTtRoundDoneRef.current = true;
        speakOlympiaTTS(
          "Như vậy bốn câu hỏi của phần thi Tăng tốc đã khép lại! Xin mời quý vị và các bạn thí sinh cùng đến với phần tổng kết điểm sau vòng thi Tăng tốc.",
          {
            round: "tangToc",
            role: "ngoc_huy",
            segment: "round_transition",
            season: effectiveAudioSeason,
            queueAfterActive: true,
          }
        );
      }
    } else {
      prevTtRoundDoneRef.current = false;
    }
    const ttLen = state.tangToc?.questions?.length ?? 4;
    if (
      state.currentRound === "tangToc" &&
      state.roundStatus?.tangToc !== "done" &&
      state.tangToc?.phase === "graded" &&
      (state.tangToc.qIdx ?? -1) >= 0 &&
      (state.tangToc.qIdx ?? 0) < ttLen
    ) {
      const tt = state.tangToc;
      const gKey = `tt-grade-${tt.qIdx}`;
      if (gKey !== prevTtGradedKeyRef.current && !spokenTtGradeKeysRef.current.has(gKey)) {
        prevTtGradedKeyRef.current = gKey;
        spokenTtGradeKeysRef.current.add(gKey);
        const rankMap = new Map<number, (typeof tt.ranking)[number]>();
        for (const r of tt.ranking || []) {
          rankMap.set(r.seat, r);
        }
        const entries = activeSeats(state).map((s) => {
          const item = rankMap.get(s.id);
          const pts = item && !item.wrong && !item.noAnswer ? (item.points ?? 0) : 0;
          return {
            seatId: s.id,
            name: s.name || `Thí sinh ${s.id + 1}`,
            points: pts,
            noAnswer: item?.noAnswer,
          };
        });
        const scoreAnnouncement = buildGroupedScoreAwardAnnouncement(entries, {
          round: "tangToc",
        });
        if (scoreAnnouncement) {
          const ttHost = resolveTurnHosts("tangToc", tt.qIdx).coHost;
          speakOlympiaTTS(scoreAnnouncement, {
            round: "tangToc",
            role: ttHost,
            segment: "result",
            qIdx: tt.qIdx,
            season: effectiveAudioSeason,
            queueAfterActive: true,
          });
        }
      }
    }

    // Khởi Động verdict
    if (state.currentRound === "khoiDong" && state.khoiDong?.lastVerdict) {
      const segIdx = state.khoiDong.segIdx ?? 0;
      const vKey = `kd-${segIdx}-${state.khoiDong.qIdx}-${state.khoiDong.lastVerdict}`;
      if (vKey !== prevVerdictRef.current && !spokenVerdictKeysRef.current.has(vKey)) {
        prevVerdictRef.current = vKey;
        spokenVerdictKeysRef.current.add(vKey);
        smoothStopOlympiaTTS(20, 160, { onlySegments: ["question", "round_intro", "round_transition", "breather"] });
        if (state.khoiDong.lastVerdict === "correct") {
          speakOlympiaResult(true, state.khoiDong.current?.a, {
            season: effectiveTtsSeason,
            round: "khoiDong",
            segIdx: state.khoiDong.segIdx,
          });
        } else if (state.khoiDong.lastVerdict === "wrong") {
          speakOlympiaResult(false, state.khoiDong.current?.a, {
            season: effectiveTtsSeason,
            round: "khoiDong",
            segIdx: state.khoiDong.segIdx,
          });
        }
        // Immediately announce score after last question's answer (for all non-final turns across all rulesets, without waiting for Kết thúc lượt)
        const kdState = state.khoiDong;
        const sIdx = kdState.segIdx ?? 0;
        const cSeg = kdState.segments?.[sIdx];
        const totalSegs = kdState.segments?.length ?? 1;
        const isLastQ = Boolean(
          cSeg &&
          ((cSeg.globalMs && kdState.globalTimer && kdState.globalTimer.remainingMs <= 0) ||
            (cSeg.questions > 0 && kdState.qIdx >= cSeg.questions - 1))
        );
        const scoreKey = `kd-turn-score-announced-${sIdx}`;
        if (sIdx < totalSegs - 1 && isLastQ && !handledTimeoutsRef.current.has(scoreKey)) {
          handledTimeoutsRef.current.add(scoreKey);
          let postScoreText = "";
          if (cSeg?.kind === "solo" && cSeg.seat != null) {
            const cName = state.seats[cSeg.seat]?.name || `Thí sinh ${cSeg.seat + 1}`;
            const cScore = state.seats[cSeg.seat]?.score ?? 0;
            postScoreText = `Bạn ${cName} đã hoàn thành lượt Khởi Động với ${cScore} điểm!`;
          } else {
            postScoreText = buildKhoiDongInterTurnScoreReadout(
              activeSeats(state).map((s) => ({
                seatId: s.id,
                name: s.name || `Thí sinh ${s.id + 1}`,
                score: s.score ?? 0,
              }))
            );
          }
          if (postScoreText) {
            void speakDualMcScriptAsync(
              [
                {
                  role: "khanh_vy",
                  kind: "round_transition",
                  pauseAfterMs: 0,
                  text: postScoreText,
                },
              ],
              {
                season: effectiveAudioSeason,
                preferServer: true,
                queueAfterActive: true,
              }
            );
          }
        }
      }
    }

    // Về Đích verdict (deep answer explanation for both correct/wrong + bridging to next question & Hope Star prompt)
    if (state.currentRound === "veDich" && state.veDich?.phase === "result" && state.veDich.lastVerdict) {
      const vd = state.veDich;
      const verdict = vd.lastVerdict;
      if (!verdict) return;
      const vKey = `vd-${vd.turnIdx}-${vd.qIdx}-${verdict}`;
      if (vKey !== prevVerdictRef.current && !spokenVerdictKeysRef.current.has(vKey)) {
        prevVerdictRef.current = vKey;
        spokenVerdictKeysRef.current.add(vKey);
        const crowdKey = `crowd-vd-res:${vd.turnIdx}:${vd.qIdx}:${verdict}`;
        if (verdict === "stealCorrect" || (vd.hopeStarActive && verdict === "correct")) {
          playCrowdReaction("cheer", { eventKey: crowdKey });
        } else if (verdict === "correct") {
          playCrowdReaction("applause", { eventKey: crowdKey });
        } else if (verdict === "stealWrong") {
          playCrowdReaction("humorous_gasp", { eventKey: crowdKey });
        }
        smoothStopOlympiaTTS(20, 160, { onlySegments: ["question", "round_intro", "round_transition", "breather"] });
        const ownerSeat = vd.order[vd.turnIdx];
        const ownerName = state.seats[ownerSeat]?.name || `Thí sinh ${ownerSeat + 1}`;
        const stealerSeat = vd.steal?.buzzedSeat;
        const stealerName = stealerSeat != null ? (state.seats[stealerSeat]?.name || `Thí sinh ${stealerSeat + 1}`) : undefined;
        const pkg = vd.packages[ownerSeat] || [];
        const hasMore = vd.qIdx + 1 < pkg.length;
        const detailed = buildVeDichDetailedVerdict({
          verdict,
          ownerName,
          stealerName,
          points: vd.current?.points ?? 20,
          hopeStarActive: Boolean(vd.hopeStarActive),
          answer: vd.current?.q?.a || vd.ttsAnswer,
          explanation: (vd.current?.q as any)?.explanation,
          hint: (vd.current?.q as any)?.hint,
          questionText: vd.current?.q?.q,
          ownerScoreAfter: state.seats[ownerSeat]?.score,
          stealerScoreAfter: stealerSeat != null ? state.seats[stealerSeat]?.score : undefined,
          hasMoreQuestions: hasMore,
          qIdx: vd.qIdx,
        });

        const nextQIdx = vd.qIdx + 1;
        const nextPts = pkg[nextQIdx]?.points ?? 20;
        const askNextStarKey = `vd-ask-star-${vd.turnIdx}-${ownerSeat}-${nextQIdx}`;
        const starDeclNextKey = `${vd.turnIdx}-${ownerSeat}-${nextQIdx}`;
        // Prompt Hope Star between questions only for high-value (>=30) or final question so MC isn't repetitive,
        // and NEVER ask if contestant already declared/used/activated Hope Star before being asked!
        const canPromptNextStar =
          vd.lastVerdict !== "wrong" &&
          hasMore &&
          !vd.hopeStarActive &&
          !vd.hopeStarUsed?.includes(ownerSeat) &&
          declaredHopeStarRef.current !== starDeclNextKey &&
          (nextQIdx >= pkg.length - 1 || nextPts >= 30) &&
          !spokenBridgeKeysRef.current.has(askNextStarKey);

        const suspenseDelayMs = verdict === "wrong" ? 1300 : 1150;
        const alreadyAnnouncedPreVerdict = preVerdictAnnouncedKeyRef.current === vKey;
        if (alreadyAnnouncedPreVerdict) {
          preVerdictAnnouncedKeyRef.current = null;
        }
        if (vdVerdictTimerRef.current != null) {
          window.clearTimeout(vdVerdictTimerRef.current);
        }
        vdVerdictTimerRef.current = window.setTimeout(() => {
          vdVerdictTimerRef.current = null;
          const liveVd = latestStateRef.current?.veDich;
          const liveStarAlreadyChosen = Boolean(
            liveVd?.hopeStarActive ||
            liveVd?.hopeStarUsed?.includes(ownerSeat) ||
            declaredHopeStarRef.current === starDeclNextKey
          );
          const shouldAskStarNow =
            canPromptNextStar &&
            !liveStarAlreadyChosen &&
            !spokenBridgeKeysRef.current.has(askNextStarKey);
          const bridgeRole = detailed.role === "ngoc_huy" ? "khanh_vy" : "ngoc_huy";

          if (alreadyAnnouncedPreVerdict) {
            if (shouldAskStarNow) {
              spokenBridgeKeysRef.current.add(askNextStarKey);
              const starPrompt = buildVeDichHopeStarPrompt({
                ownerName,
                points: nextPts,
                qIdx: nextQIdx,
                role: bridgeRole,
              });
              speakOlympiaTTS(starPrompt.text, {
                role: starPrompt.role,
                segment: "breather",
                round: "veDich",
                season: effectiveAudioSeason,
                queueAfterActive: true,
              });
            } else if (hasMore && verdict !== "wrong") {
              const nextBridgeText =
                Math.random() < 0.45
                  ? `Chúng ta cùng đến với câu hỏi tiếp theo trị giá ${nextPts} điểm trong gói câu hỏi của bạn ${ownerName}. ${
                      buildVeDichMcEncouragementSegment({
                        kind: liveStarAlreadyChosen ? "after_star" : "before_question",
                        ownerName,
                        role: bridgeRole,
                      }).text
                    }`
                  : `Chúng ta cùng đến với câu hỏi tiếp theo trị giá ${nextPts} điểm trong gói câu hỏi của bạn ${ownerName}.`;
              speakOlympiaTTS(nextBridgeText, {
                role: bridgeRole,
                segment: "round_transition",
                round: "veDich",
                season: effectiveAudioSeason,
                queueAfterActive: true,
              });
            }
            return;
          }
          if (shouldAskStarNow) {
            spokenBridgeKeysRef.current.add(askNextStarKey);
            const starPrompt = buildVeDichHopeStarPrompt({
              ownerName,
              points: nextPts,
              qIdx: nextQIdx,
              role: bridgeRole,
            });
            void speakDualMcScriptAsync(
              [
                { role: detailed.role, kind: "narration", pauseAfterMs: 100, text: detailed.text },
                { role: starPrompt.role, kind: "breather", pauseAfterMs: 0, text: starPrompt.text },
              ],
              { season: effectiveAudioSeason, preferServer: true, queueAfterActive: true }
            );
          } else if (hasMore && verdict !== "wrong" && Math.random() < 0.45) {
            const encourageSeg = buildVeDichMcEncouragementSegment({
              kind: liveStarAlreadyChosen ? "after_star" : "before_question",
              ownerName,
              role: bridgeRole,
            });
            void speakDualMcScriptAsync(
              [
                { role: detailed.role, kind: "narration", pauseAfterMs: 100, text: detailed.text },
                encourageSeg,
              ],
              { season: effectiveAudioSeason, preferServer: true, queueAfterActive: true }
            );
          } else {
            speakOlympiaTTS(detailed.text, {
              role: detailed.role,
              segment: "result",
              round: "veDich",
              season: effectiveAudioSeason,
              queueAfterActive: true,
            });
          }
        }, suspenseDelayMs);
      }
    }

    // Câu Hỏi Phụ verdict
    if (state.currentRound === "cauHoiPhu" && state.cauHoiPhu?.phase === "result") {
      const chp = state.cauHoiPhu;
      const chpWon = chp.winner != null;
      const chpAns = chp.questions?.[chp.qIdx]?.a || undefined;
      const allLockedOut =
        (chp.tied?.length ?? 0) > 0 &&
        chp.tied.every((sid) => (chp.buzzedThisQuestion || []).includes(sid));
      const vKey = `chp-${chp.qIdx}-${chp.buzzedSeat}-${chpWon ? "win" : allLockedOut ? "allmiss" : "miss"}`;
      if (vKey !== prevVerdictRef.current && !spokenVerdictKeysRef.current.has(vKey)) {
        prevVerdictRef.current = vKey;
        spokenVerdictKeysRef.current.add(vKey);
        if (chpWon && chp.winner != null) {
          playCrowdReaction("cheer", { eventKey: `crowd-chp-win:${chp.winner}` });
        }
        smoothStopOlympiaTTS(20, 160, { onlySegments: ["question", "round_intro", "round_transition", "breather"] });
        if (chpWon) {
          speakOlympiaResult(true, chpAns, { season: effectiveAudioSeason, round: "cauHoiPhu" });
        } else if (allLockedOut && chpAns) {
          const cleanChpAns = formatFullOlympiaAnswer(chpAns) || chpAns;
          speakOlympiaTTS(
            `Rất tiếc, chưa có thí sinh nào trả lời chính xác! Đáp án của câu hỏi này là: ${cleanChpAns}.`,
            {
              role: "ngoc_huy",
              segment: "result",
              round: "cauHoiPhu",
              season: effectiveAudioSeason,
              queueAfterActive: true,
            }
          );
        } else {
          speakOlympiaResult(false, undefined, { season: effectiveAudioSeason, round: "cauHoiPhu" });
        }
      }
    }
  }, [
    ttsActive,
    state?.currentRound,
    state?.khoiDong?.segIdx,
    state?.khoiDong?.lastVerdict,
    state?.khoiDong?.qIdx,
    state?.khoiDong?.current?.a,
    state?.veDich?.phase,
    state?.veDich?.lastVerdict,
    state?.veDich?.qIdx,
    state?.veDich?.current?.q?.a,
    state?.cauHoiPhu?.phase,
    state?.cauHoiPhu?.qIdx,
    state?.cauHoiPhu?.buzzedSeat,
    state?.vcnv?.lastRowGrade,
    state?.tangToc?.phase,
    state?.tangToc?.qIdx,
    state?.tangToc?.ranking,
    state?.seats,
    effectiveAudioSeason,
  ]);

  // Synchronize custom TTS scripts from authoritative room state
  useEffect(() => {
    setGlobalCustomTtsScripts(state?.customTtsScripts ?? null);
  }, [state?.customTtsScripts]);

  if (join && !join.ok) {
    return (
      <div className="fixed inset-0 w-full h-full flex items-center justify-center bg-black p-10 text-rose-300 text-2xl">
        {join.error}
      </div>
    );
  }

  if (!state) {
    return (
      <div className="fixed inset-0 w-full h-full flex items-center justify-center bg-gradient-to-b from-[#060814] via-[#0a0f24] to-[#03040a] text-violet-300 text-2xl font-bold">
        Đang kết nối…
      </div>
    );
  }

  const origin = typeof window !== "undefined" ? window.location.origin : "";
  const isVcnvReveal = state.currentRound === "vcnv" && Boolean(state.vcnv?.answersRevealed) && !state.summaryState?.active && !state.showStageGraphics;
  const isTangTocReveal =
    state.currentRound === "tangToc" &&
    (state.tangToc?.phase === "ranking" || state.tangToc?.phase === "graded");
  const isTangTocQuestion = state.currentRound === "tangToc" && state.tangToc?.phase === "question";
  const isVcnvFullscreen =
    state.currentRound === "vcnv" &&
    !state.summaryState?.active &&
    !state.showStageGraphics;

  const showFullscreen =
    isVcnvReveal ||
    isTangTocReveal ||
    isTangTocQuestion ||
    isVcnvFullscreen ||
    state.overlayMode === "FULLSCREEN";

  const isLowerThird = !showFullscreen;
  // Unified Broadcast Graphics Master Bus (DSK):
  // In automatic mode, lock DSK visibility 0ms directly to resolved camera transitions (`cameraState.isOverlayHidden`);
  // when Host manually toggles DSK (`graphicsSource === "manual"`), honor the manual override strictly.
  const isManualGraphicsOverride =
    state.graphicsSource === "manual" ||
    (state.graphicsSource === undefined && state.manualHideOverlay !== undefined);
  const effectiveGraphicsOnAir = isManualGraphicsOverride
    ? state.graphicsOnAir !== undefined
      ? Boolean(state.graphicsOnAir)
      : !Boolean(state.manualHideOverlay)
    : !cameraState.isOverlayHidden &&
      !(state.currentRound === "tangToc" && Boolean(state.tangToc?.hideOverlay)) &&
      !(Boolean(state.kdIntroTimer) && state.currentRound === "khoiDong");
  const isOverlayHidden = !effectiveGraphicsOnAir;
  const activeRoundContent = hasActiveRoundContent(state);
  const isVcnvUnrevealedStudio =
    state.currentRound === "vcnv" &&
    Boolean(state.vcnv) &&
    !state.vcnv?.gridRevealed &&
    (state.vcnv?.currentRow ?? -1) < 0 &&
    !state.vcnv?.answersRevealed &&
    (!state.vcnv?.bells || state.vcnv.bells.length === 0) &&
    !state.vcnv?.rows?.some((r) => r.opened || r.wrong);
  const isVcnvPureStudio = Boolean(state.showStageGraphics) || isVcnvUnrevealedStudio;
  const isVcnvQuadView =
    state.stage === "playing" &&
    !state.banner &&
    !isOverlayHidden &&
    !state.summaryState?.active &&
    activeRoundContent &&
    state.currentRound === "vcnv" &&
    Boolean(state.vcnv) &&
    !state.vcnv?.answersRevealed &&
    state.vcnv?.phase !== "waitingAnswer" &&
    !isVcnvPureStudio;

  const isSummaryGraphicFullscreen = Boolean(
    state.summaryState?.active && (state.summaryState.isFullscreen || state.overlayMode === "FULLSCREEN")
  );
  const is3DPaused = Boolean(
    Boolean(state.banner) ||
      isSummaryGraphicFullscreen ||
      (showFullscreen &&
        activeRoundContent &&
        state.stage === "playing" &&
        !isOverlayHidden &&
        !isVcnvQuadView &&
        !(state.currentRound === "vcnv" && isVcnvPureStudio))
  );

  return (
    <div
      onPointerDown={handleUserUnlock}
      onClick={handleUserUnlock}
      className="fixed inset-0 w-full h-full max-h-full overflow-hidden bg-gradient-to-b from-[#060818] via-[#090d24] to-[#040612] text-white flex flex-col select-none"
    >
      {/* ── 2. BROADCAST SCOREBOARD OVERLAY (Z-50) ── */}
      {state.showScoreboard && (
        <div className="absolute inset-0 z-50 bg-[#0d0820]/95 flex flex-col items-center justify-center p-6 animate-fade-in backdrop-blur-md pointer-events-auto">
          <h2
            className="text-3xl sm:text-4xl font-black mb-6 tracking-wider"
            style={{
              background: "linear-gradient(90deg,#f59e0b,#ef4444,#7c3aed)",
              WebkitBackgroundClip: "text",
              WebkitTextFillColor: "transparent",
            }}
          >
            BẢNG ĐIỂM HIỆN TẠI
          </h2>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 w-full max-w-4xl">
            {activeSeats(state).map((s) => (
              <div
                key={s.id}
                className="rounded-2xl border border-cyan-500/35 p-5 text-center flex flex-col items-center gap-2 bg-gradient-to-b from-[#091536]/90 to-slate-950/90 backdrop-blur shadow-[0_4px_24px_rgba(0,0,0,0.6)]"
              >
                <div className="w-9 h-9 rounded-full border-2 border-cyan-400 bg-cyan-500/20 flex items-center justify-center font-black text-sm text-cyan-300">
                  {s.id + 1}
                </div>
                <span className="text-base font-bold truncate max-w-full text-slate-100">{s.name}</span>
                {s.school && (
                  <span className="text-xs text-amber-300 font-medium truncate max-w-full bg-amber-400/10 px-2 py-0.5 rounded border border-amber-400/20">
                    {s.school}
                  </span>
                )}
                <span className="text-5xl font-black drop-shadow text-amber-300">
                  {s.score}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* ── 3. BROADCAST TOP HEADER BAR (Z-40) ── */}
      <div className="relative shrink-0 flex items-center justify-between px-3 py-1.5 border-b border-white/10 bg-black/40 backdrop-blur-md z-40 pointer-events-auto">
        <div className="flex items-center gap-2">
          <span className="text-lg">🏔️</span>
          <span
            className="text-sm sm:text-base font-black tracking-wide"
            style={{
              background: "linear-gradient(90deg,#fffbd0 0%, #ffd700 50%, #f59e0b 100%)",
              WebkitBackgroundClip: "text",
              WebkitTextFillColor: "transparent",
            }}
          >
            ĐƯỜNG LÊN ĐỈNH OLYMPIA
          </span>
        </div>
        <div className="flex items-center gap-2 text-xs text-violet-300/70">
          {/* Quick Camera Auto/Reset Button (placed at left edge of right-side controls so graphics aren't obscured) */}
          <button
            type="button"
            onClick={handleResetCamera}
            className={`px-2 py-1 border rounded-lg transition text-xs font-bold cursor-pointer flex items-center gap-1.5 ${
              isCameraOverridden
                ? "border-amber-400/80 bg-amber-500/20 text-amber-200 shadow-[0_0_10px_rgba(245,158,11,0.4)] animate-pulse"
                : "border-white/15 bg-white/5 text-slate-300 hover:border-cyan-400/60 hover:bg-white/10 hover:text-cyan-200"
            }`}
            title={
              isCameraOverridden
                ? `Góc C${cameraState.camAngle} (${isCameraManual ? "Thủ công" : "Lệch PTZ"}). Bấm hoặc nhấn phím 'R' để đặt lại Auto Director`
                : `Góc C${cameraState.camAngle} đang ở chế độ Tự động chuẩn. Bấm hoặc nhấn 'R' để đặt lại`
            }
          >
            <span>🎥</span>
            <span className="font-mono text-[11px] text-cyan-300">C{cameraState.camAngle}</span>
            {isCameraOverridden && (
              <span className="text-[10px] px-1 rounded bg-amber-500/20 text-amber-300 border border-amber-400/40 uppercase">
                {isCameraManual ? "Thủ công" : "PTZ"}
              </span>
            )}
            <span className="hidden sm:inline text-white/90">↺ Đặt lại (R)</span>
          </button>
          {state.currentRound && (
            <span className="px-2 py-0.5 rounded-full bg-violet-500/20 border border-violet-400/30 text-violet-200 font-bold">
              {ROUND_LABELS[state.currentRound]}
            </span>
          )}
          <button
            type="button"
            className={`px-2 py-1 border rounded-lg transition text-xs cursor-pointer flex items-center gap-1 ${
              ttsActive
                ? "border-cyan-400/50 bg-cyan-500/20 text-cyan-200 shadow-[0_0_8px_rgba(6,182,212,0.4)]"
                : "border-white/10 text-slate-400 hover:bg-white/5"
            }`}
            onClick={() => {
              if (isExplicitMuteParam) return;
              const next = !ttsActive;
              setTtsActive(next);
              setTtsEnabled(next);
              if (!next) cancelTTS();
            }}
            title="Bật/Tắt đọc câu hỏi tự động (TTS tiếng Việt)"
          >
            <span>🎙️</span>
            <span className="hidden sm:inline">{ttsActive ? "TTS" : "TẮT"}</span>
          </button>
          <button
            type="button"
            className="px-2 py-1 border border-violet-400/30 rounded-lg hover:bg-violet-500/15 transition text-xs cursor-pointer"
            onClick={() => {
              if (isExplicitMuteParam) return;
              setAudioOn((v) => !v);
            }}
          >
            {audioOn ? "🔊" : "🔈"}
          </button>
          {/* Quick Studio 3D Pure View Toggle Button (H) */}
          <button
            type="button"
            onClick={handleToggleStudio}
            className={`px-2 py-1 border rounded-lg transition text-xs cursor-pointer flex items-center gap-1 ${
              state?.showStageGraphics
                ? "border-cyan-400/60 bg-cyan-500/20 text-cyan-200 shadow-[0_0_10px_rgba(6,182,212,0.4)]"
                : "border-white/10 text-slate-400 hover:bg-white/5 hover:text-slate-200"
            }`}
            title="Bật/Tắt chế độ Trường quay 3D thuần (Phím H)"
          >
            <span>🏛️</span>
            <span className="hidden sm:inline">3D (H)</span>
          </button>
          <span>{connected ? "🟢" : "🔴"}</span>
        </div>
      </div>

      {/* ── 4.5. BROADCAST CONTESTANT INTRO LOWER-THIRD CHYRON (Z-40) ── */}
      {state.entranceState?.active && <ContestantIntroChyron state={state} />}

      {/* ── 4. BROADCAST STAGE BANNER & ROUND INTRO (Z-50) ── */}
      <BroadcastRoundIntroOverlay
        state={state}
        serverNow={serverNow}
        onDismiss={(opts) => {
          if (isExplicitMuteParam) {
            // Muted secondary viewports must not trigger global banner dismissal;
            // primary audio viewport (including Sandbox audio=1 viewport) owns banner lifecycle.
            return;
          }
          if (opts?.isSkip) {
            emit("action", { type: "banner:skip" });
          } else {
            emit("action", { type: "banner:hide", seq: opts?.seq ?? state.bannerSeq });
          }
        }}
      />

      {/* ── 4.8. BROADCAST MANUAL VIDEO OVERLAY (KD, VCNV, VD, CHP) ── */}
      {(() => {
        if (!state.manualMediaState?.isOpen || state.currentRound === "tangToc") return null;
        const curMedia = getCurrentQuestionMedia(state);
        if (!curMedia?.url || !curMedia.isVideo) return null;
        const resolvedUrl = resolveMediaUrl(curMedia.url);
        if (!resolvedUrl) return null;

        return (
          <div className="absolute inset-0 z-50 flex items-center justify-center p-4 sm:p-8 bg-black/75 backdrop-blur-md animate-fade-in pointer-events-auto">
            <div className="relative w-full max-w-4xl aspect-video rounded-3xl overflow-hidden border-2 border-cyan-400 shadow-[0_0_50px_rgba(0,191,255,0.4)] bg-black flex items-center justify-center">
              <video
                src={resolvedUrl}
                controls
                autoPlay={state.manualMediaState.isPlaying}
                playsInline
                className="w-full h-full object-contain"
                ref={(el) => {
                  if (el) {
                    if (state.manualMediaState?.isPlaying && el.paused) el.play().catch(() => {});
                    else if (!state.manualMediaState?.isPlaying && !el.paused) el.pause();
                  }
                }}
              />
              <button
                type="button"
                onClick={() => {
                  if (typeof window !== "undefined") {
                    (window as any).__OLYMPIA_CALL__?.("media:close");
                  }
                }}
                className="absolute top-3 right-3 z-50 px-3.5 py-1.5 rounded-full bg-slate-950/85 hover:bg-rose-600 text-white text-xs font-black border border-white/20 transition cursor-pointer flex items-center gap-1 shadow-xl"
                title="Đóng cửa sổ video"
              >
                <span>✕ Đóng video</span>
              </button>
            </div>
          </div>
        );
      })()}

      {/* ── 4.8.5 BROADCAST PROMINENT QUESTION IMAGE STAGE (KD / VCNV Row / VD / CHP) ── */}
      {(() => {
        if (
          isOverlayHidden ||
          state.stage !== "playing" ||
          state.banner ||
          state.summaryState?.active ||
          state.awardsState?.active ||
          state.currentRound === "tangToc"
        ) {
          return null;
        }
        const isVdVideoOpen = state.currentRound === "veDich" && Boolean(state.veDich?.videoModal?.open);
        if (isVdVideoOpen) return null;

        const questionCurrentlyVisible =
          (state.currentRound === "khoiDong" &&
            Boolean(state.khoiDong?.started && state.khoiDong.questionRevealed && state.khoiDong.phase === "question")) ||
          (state.currentRound === "veDich" &&
            Boolean(state.veDich && (state.veDich.phase === "thinking" || state.veDich.phase === "stealing"))) ||
          (state.currentRound === "vcnv" && Boolean(state.vcnv?.phase === "question")) ||
          (state.currentRound === "cauHoiPhu" && Boolean(state.cauHoiPhu?.phase === "question"));
        if (!questionCurrentlyVisible) return null;

        const curMedia = getCurrentQuestionMedia(state);
        if (!curMedia?.url || curMedia.isVideo) return null;
        if (/\.(?:mp3|wav|ogg|m4a|aac|flac)(?:\?|#|$)/i.test(curMedia.url)) return null;
        const resolvedImgUrl = resolveMediaUrl(curMedia.url);
        if (!resolvedImgUrl) return null;

        return (
          <div
            data-testid="broadcast-stage-question-image"
            className="fixed inset-x-4 sm:inset-x-10 top-12 bottom-[29%] z-[42] flex items-center justify-center pointer-events-none animate-fade-in"
          >
            <div className="relative max-h-full max-w-[84vw] sm:max-w-[74vw] flex items-center justify-center rounded-2xl border-2 border-cyan-400/80 bg-slate-950/92 p-2.5 sm:p-4 shadow-[0_18px_55px_rgba(0,0,0,0.88)] backdrop-blur-md">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={resolvedImgUrl}
                alt="Hình ảnh câu hỏi"
                className="max-h-[54vh] max-w-full w-auto object-contain rounded-xl"
              />
            </div>
          </div>
        );
      })()}

      {/* ── 5. GAME STAGE LAYERS (Z-20) ── */}
      <div className="flex-1 min-h-0 relative z-20 flex flex-col justify-end overflow-hidden pointer-events-none">
        {/* ── 1. 3D BROADCAST STUDIO (Instant non-animated snap for VCNV Quad View -> exact 47.5% fit, zero 18-frame WebGL resize stutter, always 100% fullscreen on round switch) ── */}
        <div
          className={`absolute overflow-hidden pointer-events-auto ${
            isVcnvQuadView
              ? "z-[35] rounded-2xl border-2 border-cyan-400/80 shadow-[0_0_25px_rgba(6,182,212,0.35)]"
              : "z-0"
          }`}
          style={
            isVcnvQuadView
              ? { left: "51%", top: "51%", width: "47.5%", height: "47.5%" }
              : { left: 0, top: 0, width: "100%", height: "100%" }
          }
        >
          <OlympiaStudio3DScene
            state={state}
            serverNow={serverNow}
            activeCamera={cameraState.camAngle}
            activeSeat={cameraState.activeSeat}
            sweepProgress={cameraState.sweepProgress}
            transitionMode={cameraState.transitionMode}
            pushInProgress={cameraState.pushInProgress}
            showDirectorBar={false}
            allowPTZ={true}
            defaultQuality={isSandboxParam ? "LIGHT" : undefined}
            isSandbox={isSandboxParam}
            isPaused={is3DPaused}
            qIdx={cameraState.qIdx ?? state?.khoiDong?.qIdx ?? -1}
            questionRevealed={cameraState.questionRevealed ?? Boolean(state?.khoiDong?.questionRevealed)}
          />
        </div>

        {/* Live Contestant Oral Answer / Explanation Subtitle Overlay (always readable even when TTS is OFF) */}
        {liveSpeechSubtitle && (
          <div className="fixed top-12 left-1/2 -translate-x-1/2 z-[60] max-w-[88vw] sm:max-w-2xl px-4 py-2 rounded-2xl border border-cyan-400/70 bg-slate-950/90 backdrop-blur-md shadow-[0_12px_36px_rgba(0,0,0,0.85)] pointer-events-none flex flex-wrap items-center justify-center gap-2 text-center animate-fade-in">
            {liveSpeechSubtitle.kind === "explanation" ? (
              <>
                <span className="px-2 py-0.5 rounded-full bg-amber-500/25 border border-amber-400/50 text-amber-200 text-[11px] font-black">
                  💡 {liveSpeechSubtitle.roundLabel || "Giải thích"}
                </span>
                <span className="text-xs sm:text-sm font-bold text-slate-100 leading-snug">
                  {liveSpeechSubtitle.text}
                </span>
              </>
            ) : (
              <>
                <span className="px-2 py-0.5 rounded-full bg-cyan-500/25 border border-cyan-400/50 text-cyan-200 text-[11px] font-black">
                  🎤 {liveSpeechSubtitle.seatName}
                </span>
                <span className="text-xs sm:text-sm font-black text-amber-300 leading-snug">
                  &ldquo;{liveSpeechSubtitle.text}&rdquo;
                </span>
              </>
            )}
          </div>
        )}

        {/* Banner Kích hoạt Âm thanh Màn chiếu (Audio Autoplay Unlock Banner) */}
        {!audioUnlocked && (
          <button
            type="button"
            onClick={handleUserUnlock}
            className="fixed bottom-4 right-4 z-50 px-4 py-2 rounded-xl border border-amber-400/80 bg-gradient-to-r from-amber-600/90 to-yellow-600/90 hover:from-amber-500 hover:to-yellow-500 text-slate-950 font-black text-xs shadow-2xl flex items-center gap-2 cursor-pointer transition animate-pulse"
            title="Nhấp để bật âm thanh trường quay 3D và tiếng đọc MC"
          >
            <span className="text-sm">🔊</span>
            <span>KÍCH HOẠT ÂM THANH TRƯỜNG QUAY</span>
          </button>
        )}

        {/* Sảnh chờ / Lobby */}
        {state.stage === "lobby" && !state.entranceState?.active && (
          <div className="absolute inset-0 flex items-center justify-center p-4 z-20 pointer-events-auto animate-fade-in">
            <div className="bg-slate-950/80 backdrop-blur-md rounded-3xl border border-white/15 p-6 shadow-2xl max-w-3xl w-full">
              <Lobby state={state} code={code} origin={origin} />
            </div>
          </div>
        )}

        {/* Kết thúc trận chung cuộc */}
        {state.stage === "finished" && (
          <div className="absolute inset-0 flex items-center justify-center p-4 z-20 pointer-events-auto animate-fade-in">
            <div className="bg-slate-950/85 backdrop-blur-md rounded-3xl border border-amber-400/30 p-8 shadow-2xl max-w-2xl w-full">
              <Podium state={state} />
            </div>
          </div>
        )}

        {/* Floating Draw-Lots Board for Câu Hỏi Phụ (Synchronized 1:1 card layout over 3D studio) */}
        {state.stage === "playing" &&
          !state.banner &&
          !state.summaryState?.active &&
          !state.awardsState?.active &&
          state.currentRound === "cauHoiPhu" &&
          state.cauHoiPhu?.drawLots &&
          (state.cauHoiPhu.phase === "drawLots" || state.cauHoiPhu.phase === "result") && (
            <div className="fixed inset-x-0 top-12 bottom-[14%] z-[42] flex items-center justify-center px-3 sm:px-8 pointer-events-none">
              <div className="w-full max-w-4xl">
                <ChpDrawLotsBoard state={state} viewerRole="display" />
              </div>
            </div>
          )}

        {/* ── UNIFIED BROADCAST GRAPHICS MASTER BUS (DSK) ──
            All 2D overlays (lower-third, fullscreen, questions, answers, scores, summary, awards)
            live inside ONE master switch controlled purely via CSS visibility/opacity so toggling
            ON/OFF (auto or manual H) NEVER unmounts children and NEVER restarts animations. */}
        <div
          data-testid="broadcast-graphics-master-bus"
          aria-hidden={isOverlayHidden}
          className={`flex-1 min-h-0 flex flex-col justify-end transition-none ${
            isOverlayHidden ? "opacity-0 invisible pointer-events-none" : "opacity-100 visible"
          }`}
          style={{
            visibility: isOverlayHidden ? "hidden" : "visible",
            opacity: isOverlayHidden ? 0 : 1,
            transition: "none",
          }}
        >
        {/* In-Game Round Overlays */}
        {state.stage === "playing" && !state.banner && !state.summaryState?.active && !state.awardsState?.active && activeRoundContent && !(state.currentRound === "vcnv" && isVcnvPureStudio) && (
          isLowerThird ? (
            /* ── LOWER-THIRD BROADCAST OVERLAY (20 - 25% BOTTOM) ── */
            <div
              className={`w-full px-2 sm:px-6 pb-3.5 sm:pb-5 pt-1 flex flex-col justify-end z-20 ${
                isOverlayHidden ? "pointer-events-none" : "pointer-events-auto"
              } ${state.themeMode === "o26_classic" ? "font-classic-arial" : "font-v3-avo"}`}
            >
              <div className="w-full max-w-[94vw] 2xl:max-w-[95vw] mx-auto flex flex-col justify-end">
                {state.currentRound === "khoiDong" && <KhoiDong state={state} serverNow={serverNow} />}
                {state.currentRound === "vcnv" && <Vcnv state={state} serverNow={serverNow} isLowerThird={true} />}
                {state.currentRound === "tangToc" && <TangToc state={state} serverNow={serverNow} />}
                {state.currentRound === "veDich" && <VeDich state={state} serverNow={serverNow} overlayVisible={!isOverlayHidden} isMuted={isExplicitMuteParam} />}
                {state.currentRound === "cauHoiPhu" && <Chp state={state} serverNow={serverNow} />}
              </div>
            </div>
          ) : (
            /* ── FULLSCREEN BROADCAST OVERLAY (AUTHENTIC VTV3 GRAPHICS) ── */
            <div
              className={`absolute inset-0 z-30 flex items-center justify-center overflow-hidden bg-[#070b14] ${
                isOverlayHidden ? "pointer-events-none" : "pointer-events-auto"
              } ${state.themeMode === "o26_classic" ? "font-classic-arial" : "font-v3-avo"}`}
            >
              {/* Opaque Broadcast Backdrop: Chalkboard with formulas for Classic, or Olympia22 for V3 */}
              {state.themeMode === "o26_classic" ? (
                <Vtv3ChalkboardBackdrop className="opacity-95" />
              ) : (
                <Olympia22BackgroundBackdrop />
              )}
              <div className="relative z-10 w-full h-full flex flex-col items-center justify-center px-4 sm:px-8 py-4 sm:py-6 overflow-hidden">
                {state.currentRound === "khoiDong" && <KhoiDong state={state} serverNow={serverNow} isFullscreen={true} />}
                {state.currentRound === "vcnv" && <Vcnv state={state} serverNow={serverNow} isLowerThird={false} />}
                {state.currentRound === "tangToc" && <TangToc state={state} serverNow={serverNow} />}
                {state.currentRound === "veDich" && <VeDich state={state} serverNow={serverNow} isFullscreen={true} isMuted={isExplicitMuteParam} />}
                {state.currentRound === "cauHoiPhu" && <Chp state={state} serverNow={serverNow} isFullscreen={true} />}
              </div>
            </div>
          )
        )}

        {/* ── 6. SUMMARY LOWER-THIRD / FULLSCREEN GRAPHIC (Suppressed in cinematic_o27 mode) ── */}
        {state.summaryState?.active && state.summaryState.mode !== "cinematic_o27" && state.summaryMode !== "cinematic_o27" && (
          state.themeMode === "o26_classic" ? (
            <Vtv3ClassicSummaryGraphic state={state} />
          ) : (
            <SummaryLowerThirdGraphic state={state} />
          )
        )}

        {/* ── 7. AWARDS LOWER-THIRD GRAPHIC (LỄ TRAO GIẢI THƯỞNG) ── */}
        {state.awardsState?.active && (
          <AwardsCeremonyLowerThird state={state} />
        )}
        </div>
      </div>
    </div>
  );
}

function highlightSeats(s: OlympiaState): (number | null)[] {
  if (s.khoiDong && s.currentRound === "khoiDong") {
    const kd = s.khoiDong;
    const seg = kd.segments[kd.segIdx];
    return [kd.buzzedSeat ?? (seg.kind === "solo" ? (seg.seat ?? null) : null)];
  }
  if (s.veDich && s.currentRound === "veDich") return [s.veDich.order[s.veDich.turnIdx], s.veDich.steal?.buzzedSeat ?? null];
  if (s.cauHoiPhu && s.currentRound === "cauHoiPhu") return s.cauHoiPhu.tied;
  return [];
}

type P = { state: OlympiaState; serverNow: () => number; isLowerThird?: boolean; isFullscreen?: boolean; overlayVisible?: boolean; isMuted?: boolean };

function Lobby({ state, code, origin }: { state: OlympiaState; code: string; origin: string }) {
  const seats = state.seats;
  const count = seats.length;
  const gridClass =
    count === 2 ? "grid-cols-2 max-w-sm" :
    count === 3 ? "grid-cols-3 max-w-lg" :
    count === 4 ? "grid-cols-4 max-w-xl" :
    count <= 6 ? "grid-cols-3 sm:grid-cols-6 max-w-2xl" :
    "grid-cols-4 max-w-2xl";

  return (
    <div className="text-center space-y-4 max-w-4xl mx-auto w-full px-3">
      <div className="text-sm text-violet-300/60">Vào <span className="text-violet-200 font-bold">{origin}/play</span> và nhập mã</div>
      <div
        className="text-5xl sm:text-7xl font-black tracking-[0.2em] select-all"
        style={{ background: "linear-gradient(90deg,#fffbd0,#ffd700,#f59e0b)", WebkitBackgroundClip: "text", WebkitTextFillColor: "transparent" }}
      >
        {code}
      </div>
      <div className={`grid ${gridClass} gap-2 mx-auto w-full`}>
        {seats.map((s) => (
          <div
            key={s.id}
            className="rounded-xl border bg-gradient-to-b from-white/5 to-transparent p-2 text-sm font-semibold truncate"
            style={{ borderLeft: `4px solid ${SEAT_COLORS[s.id]}`, borderTop: "1px solid rgba(255,255,255,0.1)", borderRight: "1px solid rgba(255,255,255,0.05)", borderBottom: "1px solid rgba(255,255,255,0.05)" }}
          >
            {s.name || <span className="text-violet-400/50">Ghế {s.id + 1}</span>}
          </div>
        ))}
      </div>
    </div>
  );
}

function Podium({ state }: { state: OlympiaState }) {
  const r = [...activeSeats(state)].sort((a, b) => b.score - a.score);
  return (
    <div className="text-center space-y-4">
      <div
        className="text-4xl font-black"
        style={{ background: "linear-gradient(90deg,#fffbd0,#ffd700,#f59e0b)", WebkitBackgroundClip: "text", WebkitTextFillColor: "transparent" }}
      >
        KẾT QUẢ CHUNG CUỘC
      </div>
      {r.map((s, i) => (
        <div key={s.id} className="text-3xl" style={{ color: i === 0 ? "#ffd700" : "white" }}>
          {["🥇", "🥈", "🥉"][i] ?? `${i + 1}.`} {s.name} — <b>{s.score}</b>
        </div>
      ))}
    </div>
  );
}

function autoQuestionFontSize(text: string) {
  const len = text ? text.length : 0;
  // Fixed standard broadcast font size across normal questions (<= 200 chars)
  if (len <= 200) return "text-lg sm:text-xl md:text-2xl lg:text-3xl leading-relaxed font-black";
  // Auto-shrink for long questions to prevent overflow
  if (len <= 320) return "text-base sm:text-lg md:text-xl lg:text-2xl leading-normal font-extrabold";
  return "text-sm sm:text-base md:text-lg lg:text-xl leading-normal font-bold";
}

function DisplayTimerBar({ timer, serverNow }: { timer: any; serverNow: () => number }) {
  const barRef = useRef<HTMLDivElement>(null);
  const pinRef = useRef<HTMLDivElement>(null);
  const rafRef = useRef<number | null>(null);
  const skewRef = useRef<{ runKey: string; skewMs: number; anchorPerfMs?: number }>({ runKey: "", skewMs: 0 });
  const serverNowRef = useRef(serverNow);
  serverNowRef.current = serverNow;

  useLayoutEffect(() => {
    const applyState = (pct: number, remaining: number, activeGlow: boolean) => {
      const clamped = Math.max(0, Math.min(100, pct));
      if (barRef.current) {
        barRef.current.style.transform = `scaleX(${(clamped / 100).toFixed(5)})`;
        const isEnd = remaining <= 3000;
        barRef.current.style.background = isEnd
          ? "linear-gradient(90deg, #dc2626, #f43f5e, #fbbf24)"
          : "linear-gradient(90deg, #7c3aed, #38bdf8, #fcd34d)";
      }
      if (pinRef.current) {
        pinRef.current.style.display = activeGlow || clamped > 0 ? "block" : "none";
        pinRef.current.style.transform = `translate3d(${clamped.toFixed(4)}%, 0, 0)`;
      }
    };

    if (!timer) {
      applyState(0, 0, false);
      return;
    }
    const total = timer.totalMs || 60000;
    if (timer.startedAt == null) {
      const rem = Math.max(0, Math.min(total, timer.remainingMs ?? total));
      const frozenPct = rem >= total ? 0 : Math.max(0, Math.min(100, ((total - rem) / total) * 100));
      applyState(frozenPct, rem, false);
      return;
    }

    let active = true;
    const runKey = `${total}:${timer.startedAt}`;

    const loop = () => {
      if (!active) return;
      const { remMs: remaining, pct: elapsedPct } = computeZeroLagElapsedMs(
        serverNowRef.current(),
        timer.startedAt ?? 0,
        timer.remainingMs ?? total,
        total,
        skewRef,
        runKey
      );
      const displayPct = elapsedPct < 100 && remaining > 0 ? Math.max(0.4, elapsedPct) : elapsedPct;
      applyState(displayPct, remaining, remaining > 0);

      if (remaining > 0) {
        rafRef.current = requestAnimationFrame(loop);
      }
    };

    loop();
    return () => {
      active = false;
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
    };
  }, [timer?.startedAt, timer?.remainingMs, timer?.totalMs]);

  const total = timer?.totalMs || 60000;
  const rem = timer ? Math.max(0, Math.min(total, timer.remainingMs ?? total)) : total;
  const visible = Boolean(timer && (timer.startedAt != null || rem < total));
  if (!visible) return null;

  return (
    <div className="w-full relative py-1 flex items-center">
      <div className="w-full h-2 rounded-full bg-violet-950/80 border border-violet-500/30 overflow-hidden shadow-inner relative">
        <div
          ref={barRef}
          className="w-full h-full rounded-full origin-left will-change-transform"
          style={{
            transform: "scaleX(0)",
            background: "linear-gradient(90deg, #7c3aed, #38bdf8, #fcd34d)",
          }}
        />
      </div>
      <div
        ref={pinRef}
        className="absolute inset-y-0 left-0 right-0 pointer-events-none will-change-transform"
        style={{ display: "none", transform: "translate3d(0%, 0, 0)" }}
      >
        <div className="absolute left-0 top-1/2 -translate-y-1/2 -translate-x-1/2 rounded-full border w-3 h-3 bg-amber-300 border-amber-100 shadow-[0_0_8px_#f59e0b]" />
      </div>
    </div>
  );
}

function KhoiDong({ state, serverNow, isFullscreen }: P) {
  const kd = state.khoiDong!;
  const seg = kd.segments[kd.segIdx];
  const isSolo = seg.kind === "solo";

  const isUnlimitedQ = seg.questions >= 50 || Boolean(seg.globalMs && seg.questions >= 30);
  const totalQ = isUnlimitedQ ? "" : `/${seg.questions}`;
  const qNum = Math.max(1, kd.qIdx + 1);
  const questionBadge = `Câu ${qNum}${totalQ}`;

  const turnKey = `${kd.segIdx ?? 0}`;
  const openedTurnKeysRef = useRef<Set<string>>(new Set());
  const hasRevealedQ = Boolean(kd.questionRevealed && kd.current);
  const hasAlreadyOpenedTurn =
    openedTurnKeysRef.current.has(turnKey) || kd.qIdx > 0 || hasRevealedQ;

  useEffect(() => {
    if (
      kd.started &&
      kd.phase !== "segmentDone" &&
      kd.phase !== "intro" &&
      kd.phase !== "result"
    ) {
      openedTurnKeysRef.current.add(turnKey);
    }
  }, [kd.started, kd.phase, turnKey]);

  if (!kd.started || kd.phase === "segmentDone" || kd.phase === "intro") {
    return null;
  }

  const currentBuzzedSeat = kd.buzzedSeat;
  const currentSoloSeat = isSolo ? (seg.seat ?? null) : null;
  const isGlobalClockRule = Boolean(seg.globalMs && kd.globalTimer);
  const isO23ToO26 = !isGlobalClockRule;
  const kdActiveTimer = isGlobalClockRule ? kd.globalTimer : null;
  const isTimerRunning = Boolean(kd.timer && kd.timer.startedAt != null);
  const kdSecondsBadgeTimer = isO23ToO26 && hasRevealedQ && isTimerRunning ? kd.timer : null;
  const effectiveShowSubject = Boolean(state.showSubject ?? kd.showSubject);

  const containerClass = isFullscreen
    ? "w-full max-w-[94vw] 2xl:max-w-[1540px] mx-auto flex flex-col justify-center items-center h-full min-h-0 py-4 gap-3 my-auto"
    : "w-full max-w-[94vw] 2xl:max-w-[95vw] mx-auto flex flex-col justify-end h-full min-h-0 py-1 gap-1.5";

  if (kd.phase === "result") {
    return (
      <div className={containerClass}>
        <div className={`w-full max-w-3xl sm:max-w-4xl mx-auto px-2 sm:px-4 flex flex-col ${isFullscreen ? "justify-center items-center my-auto" : "justify-end"} animate-fade-in`}>
          <UnifiedOlympiaAnswerOverlay
            answerText={kd.current?.a || "(Chưa có đáp án)"}
            roundLabel="ĐÁP ÁN"
            verdict={kd.lastVerdict}
            pointsAwarded={kd.lastVerdict === "correct" ? 10 : undefined}
            actorName={kd.buzzedSeat != null ? state.seats[kd.buzzedSeat]?.name : undefined}
            themeMode={state.themeMode}
          />
        </div>
      </div>
    );
  }

  if (state.themeMode === "o26_classic") {
    return (
      <div className={containerClass}>
        <ClassicUnifiedLowerThird
          state={state}
          round="khoiDong"
          isFullscreen={isFullscreen}
          activeSeatId={currentSoloSeat}
          buzzedSeatId={currentBuzzedSeat}
          lockedSeats={kd.lockedSeats}
          badgeLabel={kd.started ? (hasRevealedQ ? questionBadge : `Câu 0${totalQ}`) : null}
          subjectBadge={hasRevealedQ && effectiveShowSubject && kd.current?.subject ? kd.current.subject.toUpperCase() : null}
          questionText={hasRevealedQ ? kd.current?.q : ""}
          mediaElement={
            hasRevealedQ &&
            kd.current?.media &&
            (kd.current.mediaType === "audio" || /\.(?:mp3|wav|ogg|m4a|aac|flac)(?:\?|#|$)/i.test(kd.current.media)) ? (
              <MediaView
                url={kd.current.media}
                type={kd.current.mediaType}
                className="max-h-20 sm:max-h-24 rounded-lg mx-auto mt-1"
              />
            ) : null
          }
          timer={kdActiveTimer}
          timerBadge={kdSecondsBadgeTimer}
          serverNow={serverNow}
          skipEntranceAnim={hasAlreadyOpenedTurn}
          answerReveal={null}
        />
      </div>
    );
  }

  return (
    <div className={containerClass}>
      <EconovaLowerThirdV3
          key={`kd-lower-third-${kd.segIdx ?? 0}`}
          state={state}
          serverNow={serverNow}
          activeSeatId={currentSoloSeat}
          buzzedSeatId={currentBuzzedSeat}
          lockedSeats={kd.lockedSeats}
          questionNumberBadge={kd.started ? (hasRevealedQ ? questionBadge : `Câu 0${totalQ}`) : null}
          headerBadge={hasRevealedQ && effectiveShowSubject && kd.current?.subject ? `${kd.current.subject.toUpperCase()}` : null}
          questionText={hasRevealedQ ? kd.current?.q : ""}
          mediaElement={
            hasRevealedQ &&
            kd.current?.media &&
            (kd.current.mediaType === "audio" || /\.(?:mp3|wav|ogg|m4a|aac|flac)(?:\?|#|$)/i.test(kd.current.media)) ? (
              <MediaView
                url={kd.current.media}
                type={kd.current.mediaType}
                className="max-h-20 sm:max-h-24 rounded-lg mx-auto mt-1"
              />
            ) : null
          }
          timer={kdActiveTimer}
          timerBadge={null}
          showTimerClock={isGlobalClockRule}
          showScoreTab={true}
          runAnim={kd.started && !hasAlreadyOpenedTurn && kd.qIdx <= 0 && !hasRevealedQ}
        />
    </div>
  );
}

function Vcnv({ state, serverNow, isLowerThird }: P) {
  const v = state.vcnv!;
  if (!v) return null;

  // Candidate Answers Revealed OR Waiting Answer Background -> Fullscreen VTV3 Answer Graphic
  // Nền chờ ĐA: nền xanh Olympia công nghệ cho Theme Mũi tên V3, nền blur cho Theme cổ điển
  if (v.phase === "waitingAnswer" && !v.answersRevealed) {
    return state.themeMode !== "o26_classic" ? (
      <div className="absolute inset-0 pointer-events-none z-20 overflow-hidden">
        <Olympia22BackgroundBackdrop />
      </div>
    ) : (
      <div className="absolute inset-0 bg-[#040e24]/75 backdrop-blur-sm animate-fade-in pointer-events-none" />
    );
  }
  if (v.answersRevealed) {
    return <VcnvAnswerRevealGraphic state={state} isWaitingAnswer={false} />;
  }

  // Authentic VTV3 Lower-Third Mode for VCNV
  if (isLowerThird && state.themeMode === "o26_classic") {
    const curIdx = v.currentRow;
    const isCenter = curIdx === 4;
    const row = curIdx >= 0 && curIdx < 4 ? v.rows[curIdx] : null;
    const cleanAns = cleanVcnvWord(row?.answer || "");
    const letterCount = row?.letterCount || cleanAns.length || 0;
    const badge = isCenter
      ? "CÂU TRUNG TÂM"
      : curIdx >= 0
      ? `HÀNG NGANG ${curIdx + 1} (${letterCount} CHỮ CÁI)`
      : `CHƯỚNG NGẠI VẬT (${v.keyword?.length || "?"} CHỮ CÁI)`;
    const questionText = isCenter ? v.centerQuestion?.q || "" : row?.hint || "";
    const buzzedSeat = v.bells && v.bells.length > 0 ? v.bells[0].seat : null;

    return (
      <ClassicUnifiedLowerThird
        state={state}
        round="vcnv"
        badgeLabel={badge}
        questionText={questionText}
        timer={v.timer}
        buzzedSeatId={buzzedSeat}
        serverNow={serverNow}
      />
    );
  }

  // Authentic VTV3 4-Quadrant Broadcast Layout (Grid, Question & 15s Countdown Phases)
  return <VcnvCountdownGraphic state={state} serverNow={serverNow} />;
}

function TangToc({ state, serverNow }: P) {
  const tt = state.tangToc!;
  if (!tt || tt.phase === "idle") return null;

  // 0. Nền chờ ĐA (W): Nền xanh Olympia công nghệ cho Theme Mũi tên V3, nền xám theme cổ điển
  if (tt.showWaitingBg || (tt as any).phase === "waitingAnswer") {
    return state.themeMode !== "o26_classic" ? (
      <div className="absolute inset-0 pointer-events-none z-20 overflow-hidden">
        <Olympia22BackgroundBackdrop />
      </div>
    ) : (
      <div className="absolute inset-0 bg-gradient-to-b from-[#262930] via-[#191b22] to-[#0c0e12] backdrop-blur-md animate-fade-in pointer-events-none flex items-center justify-center">
        <div className="w-full h-full bg-[radial-gradient(ellipse_at_center,_var(--tw-gradient-stops))] from-slate-600/20 via-transparent to-black/85" />
      </div>
    );
  }

  // Tạm ẩn đồ hoạ câu hỏi/đáp án (H): trả về null để lộ 100% trường quay 3D thực tế mà không ảnh hưởng timer hay đáp án
  if (tt.hideOverlay) {
    return null;
  }

  // 1. Candidate Answers Revealed & Graded -> Fullscreen Ranked Layout (unless Host switched to view question)
  if ((tt.phase === "ranking" || tt.phase === "graded") && tt.viewMode !== "question") {
    return <TangTocRankedAnswersGraphic state={state} />;
  }

  // 2. Question Clue Frame -> Fullscreen Frame (silent return if in ranking/graded)
  return <TangTocQuestionGraphic state={state} serverNow={serverNow} isSilent={tt.phase === "ranking" || tt.phase === "graded"} />;
}

function getVeDichSubject(state: OlympiaState): string | null {
  const q = state.veDich?.current?.q;
  return q?.subject ? q.subject.toUpperCase() : null;
}

function VeDich({ state, serverNow, isFullscreen, overlayVisible = true, isMuted = false }: P) {
  const vd = state.veDich!;
  const owner = vd.order[vd.turnIdx];
  const cur = vd.current;

  const isChoosing = vd.phase === "choosing";
  const isPackageReady = vd.phase === "packageReady";

  // Track if package grid was visible this turn so switching into the question frame reuses the exact single arrow pair without firing a second fly-in
  const hadPackageGridThisTurnRef = useRef(false);
  const arrowSettledTurnRef = useRef(false);
  const lastTurnRef = useRef(`${vd.turnIdx}-${owner}`);
  if (lastTurnRef.current !== `${vd.turnIdx}-${owner}`) {
    lastTurnRef.current = `${vd.turnIdx}-${owner}`;
    hadPackageGridThisTurnRef.current = false;
    arrowSettledTurnRef.current = false;
  }
  if ((isChoosing || isPackageReady) && overlayVisible) {
    hadPackageGridThisTurnRef.current = true;
  }
  // If overlay hides or we jump straight to stealing/result mid-flight, settle chevron animations for this turn
  if (!overlayVisible && (isChoosing || isPackageReady || cur)) {
    arrowSettledTurnRef.current = true;
  }
  if (vd.phase === "stealing" || vd.phase === "result" || vd.qIdx >= 1) {
    arrowSettledTurnRef.current = true;
  }

  // Track last active question & turn finish hexagonal collapse so V3 question frame folds smoothly into center hexagon on seatDone
  const lastActiveCurRef = useRef(cur);
  if (cur) lastActiveCurRef.current = cur;
  const [exitCollapsing, setExitCollapsing] = useState(false);
  const [exitDone, setExitDone] = useState(false);
  useEffect(() => {
    if (vd.phase === "seatDone") {
      if (state.themeMode !== "o26_classic" && overlayVisible && lastActiveCurRef.current) {
        setExitCollapsing(true);
        setExitDone(false);
        const t = setTimeout(() => {
          setExitCollapsing(false);
          setExitDone(true);
        }, 480);
        return () => clearTimeout(t);
      }
      setExitCollapsing(false);
      setExitDone(true);
    } else {
      setExitCollapsing(false);
      setExitDone(false);
      if (!cur) lastActiveCurRef.current = null;
    }
  }, [vd.phase, vd.turnIdx, state.themeMode, overlayVisible, cur]);

  // Ngay khi chốt xong gói điểm (packageReady), giữ bảng gói ~2.2s rồi tự động chuyển mượt sang khung đồ hoạ câu hỏi (~2.5s)
  const [closing, setClosing] = useState(false);
  const [closed, setClosed] = useState(false);

  useEffect(() => {
    if (isChoosing) {
      setClosing(false);
      setClosed(false);
      return;
    }
    if (isPackageReady) {
      setClosing(false);
      setClosed(false);
      const tCloseStart = setTimeout(() => setClosing(true), 2200);
      const tCloseEnd = setTimeout(() => {
        setClosing(false);
        setClosed(true);
      }, 2550);
      return () => {
        clearTimeout(tCloseStart);
        clearTimeout(tCloseEnd);
      };
    }
    setClosing(false);
    setClosed(true);
  }, [isChoosing, isPackageReady, vd.turnIdx]);

  if (vd.phase === "idle" || (vd.phase === "seatDone" && (exitDone || !exitCollapsing))) return null;
  const renderCur = cur || (exitCollapsing ? lastActiveCurRef.current : null);

  const showPackageGrid = (isChoosing || isPackageReady) && !closed && vd.phase !== "thinking" && vd.phase !== "stealing" && vd.phase !== "result";

  const isVdResult = vd.phase === "result";
  const lastVdEntry = isVdResult
    ? (state.transcript || [])
        .slice()
        .reverse()
        .find(
          (e) =>
            e.round === "veDich" &&
            e.entryKind === "question" &&
            (e.questionNumber === vd.qIdx + 1 || !e.questionNumber)
        )
    : null;
  const vdAnswer = lastVdEntry?.correctAnswer || "";
  const vdVerdict: "correct" | "wrong" | "neutral" =
    vd.lastVerdict === "correct" || vd.lastVerdict === "stealCorrect"
      ? "correct"
      : vd.lastVerdict === "wrong" || vd.lastVerdict === "stealWrong"
      ? "wrong"
      : "neutral";
  const vdPoints =
    vdVerdict === "correct" && cur?.points ? cur.points : undefined;
  const vdActorName =
    vd.steal?.buzzedSeat != null
      ? state.seats[vd.steal.buzzedSeat]?.name
      : state.seats[owner]?.name;

  const showQuestionFrame =
    exitCollapsing ||
    (isPackageReady && closed) ||
    Boolean(renderCur && (vd.phase === "thinking" || vd.phase === "stealing" || vd.phase === "result"));
  const vdPkgTotal =
    (vd.packages?.[owner]?.length && vd.packages[owner].length > 0
      ? vd.packages[owner].length
      : state.rulesetId === "O22"
        ? 2
        : 3);

  return (
    <div key={`vd-turn-${owner}-${vd.turnIdx}`} className={isFullscreen ? "w-full max-w-[94vw] 2xl:max-w-[1540px] mx-auto flex flex-col justify-center items-center my-auto animate-fade-in" : "w-full max-w-[94vw] 2xl:max-w-[95vw] mx-auto flex flex-col justify-end"}>
      {/* Render package grid in the exact lower-third coordinate slot as the question graphic */}
      {showPackageGrid && (
        <VeDichSlantedGridGraphic
          key={`pkg-grid-${owner}-${vd.turnIdx}`}
          state={state}
          animate={isChoosing && overlayVisible && !arrowSettledTurnRef.current}
          closing={closing && overlayVisible && !arrowSettledTurnRef.current}
          overlayVisible={overlayVisible}
        />
      )}

      {/* When in result phase: unmount question graphics completely and show independent answer overlay at 1/3 lower screen */}
      {state.themeMode === "o26_classic" ? (
        (showQuestionFrame || isVdResult) ? (
          <ClassicUnifiedLowerThird
            state={state}
            round="veDich"
            isFullscreen={isFullscreen}
            activeSeatId={owner}
            buzzedSeatId={vd.steal?.buzzedSeat ?? null}
            badgeLabel={
              cur?.points
                ? `${cur.points} ĐIỂM`
                : vd.qIdx >= 0
                  ? `CÂU ${vd.qIdx + 1}/${vdPkgTotal}`
                  : null
            }
            subjectBadge={Boolean(state.showSubject) ? getVeDichSubject(state) : null}
            hopeStarActive={vd.hopeStarActive}
            questionText={cur?.q?.q || ""}
            mediaElement={
              cur?.q?.media &&
              cur.q.mediaType !== "video" &&
              (cur.q.mediaType === "audio" || /\.(?:mp3|wav|ogg|m4a|aac|flac)(?:\?|#|$)/i.test(cur.q.media)) ? (
                <MediaView
                  url={cur.q.media}
                  type={cur.q.mediaType}
                  className="max-h-20 sm:max-h-24 rounded-xl mx-auto border border-violet-500/20 mt-1"
                />
              ) : null
            }
            timer={
              cur && (vd.phase === "thinking" || vd.phase === "stealing" || vd.phase === "result")
                ? vd.timer
                : null
            }
            serverNow={serverNow}
            skipEntranceAnim={arrowSettledTurnRef.current || vd.qIdx >= 1}
            answerReveal={null}
          />
        ) : null
      ) : showQuestionFrame ? (
          <EconovaLowerThirdV3
            key={`vd-lower-third-${owner}-${vd.turnIdx}`}
            state={state}
            serverNow={serverNow}
            activeSeatId={owner}
            buzzedSeatId={vd.steal?.buzzedSeat ?? null}
            questionNumberBadge={null}
            headerBadge={null}
            questionText={renderCur?.q?.q || ""}
            mediaElement={
              renderCur?.q?.media &&
              renderCur.q.mediaType !== "video" &&
              (renderCur.q.mediaType === "audio" || /\.(?:mp3|wav|ogg|m4a|aac|flac)(?:\?|#|$)/i.test(renderCur.q.media)) ? (
                <MediaView
                  url={renderCur.q.media}
                  type={renderCur.q.mediaType}
                  className="max-h-20 sm:max-h-24 rounded-xl mx-auto border border-violet-500/20 mt-1"
                />
              ) : null
            }
            timer={
              renderCur && (vd.phase === "thinking" || vd.phase === "stealing" || vd.phase === "result")
                ? vd.timer
                : null
            }
            hopeStarActive={vd.hopeStarActive}
            showScoreTab={true}
            runAnim={overlayVisible && !arrowSettledTurnRef.current}
            overlayVisible={overlayVisible}
            arrowFromCenter={hadPackageGridThisTurnRef.current}
            expandFromCenter={hadPackageGridThisTurnRef.current}
            closing={exitCollapsing}
          />
        ) : null}

      {/* Broadcast 16:9 Về Đích Video Question Overlay (English / Practical) */}
      {vd.videoModal?.open && cur?.q?.media && cur.q.mediaType === "video" ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/90 backdrop-blur-md p-4 sm:p-8 animate-fadeIn">
          <div className="relative w-full max-w-5xl aspect-video rounded-2xl overflow-hidden border-2 border-sky-400/70 shadow-[0_0_60px_rgba(56,189,248,0.35)] bg-black">
            <video
              key={`vd-video-${vd.turnIdx}-${vd.qIdx}-${vd.videoModal.startedAt ?? 0}`}
              src={cur.q.media}
              autoPlay
              playsInline
              muted={isMuted}
              controls={false}
              onLoadedData={(e) => {
                const vEl = e.currentTarget;
                if (vEl.paused) {
                  void vEl.play().catch(() => {
                    // Fallback to muted playback if browser autoplay policy blocks unmuted sound inside iframe
                    vEl.muted = true;
                    void vEl.play().catch(() => {});
                  });
                }
              }}
              onEnded={() => {
                if (typeof window !== "undefined") {
                  const detail = {
                    turnIdx: vd.turnIdx,
                    qIdx: vd.qIdx,
                    autoClose: vd.videoModal?.autoClose !== false,
                  };
                  window.dispatchEvent(
                    new CustomEvent("olympia:vd-video-ended", { detail })
                  );
                  try {
                    if (window.parent && window.parent !== window) {
                      window.parent.postMessage({ type: "OLYMPIA_VD_VIDEO_ENDED", ...detail }, "*");
                    }
                  } catch {
                    // ignore cross-origin postMessage
                  }
                }
              }}
              className="w-full h-full object-contain"
            />
          </div>
        </div>
      ) : null}
    </div>
  );
}

function Chp({ state, serverNow, isFullscreen }: P) {
  const cp = state.cauHoiPhu!;
  const q = cp.phase !== "idle" && cp.qIdx >= 0 ? cp.questions[cp.qIdx] : undefined;
  const isChpResult = cp.phase === "result";
  const lastChpEntry = isChpResult
    ? (state.transcript || [])
        .slice()
        .reverse()
        .find((e) => e.round === "cauHoiPhu" && e.entryKind === "question")
    : null;
  const chpWinner = cp.winner != null ? state.seats[cp.winner]?.name : undefined;
  const chpBadgeLabel =
    cp.qIdx >= 0
      ? state.chpQuestionLimit === "unlimited"
        ? `CÂU HỎI PHỤ ${cp.qIdx + 1}`
        : `CÂU HỎI PHỤ ${Math.min(3, cp.qIdx + 1)}/3`
      : "CÂU HỎI PHỤ";
  const readyPrompt =
    !q && cp.seatsConfirmed
      ? `Phần thi Câu hỏi phụ sẵn sàng (${cp.tied.length} thí sinh tranh tài)`
      : "";
  const activeSeatHighlight = cp.buzzedSeat ?? cp.winner ?? null;

  return (
    <div className={isFullscreen ? "w-full max-w-[94vw] 2xl:max-w-[1540px] mx-auto text-center space-y-2 my-auto flex flex-col justify-center items-center" : "w-full max-w-[94vw] 2xl:max-w-[95vw] mx-auto text-center space-y-2"}>
      {state.themeMode === "o26_classic" ? (
        (q && (cp.phase === "question" || isChpResult)) ? (
          <ClassicUnifiedLowerThird
            state={state}
            round="cauHoiPhu"
            isFullscreen={isFullscreen}
            tiedSeats={cp.tied}
            buzzedSeatId={activeSeatHighlight}
            badgeLabel={chpWinner ? `🏆 ${chpWinner}` : chpBadgeLabel}
            subjectBadge={q?.subject && Boolean(state.showSubject ?? state.khoiDong?.showSubject) ? q.subject.toUpperCase() : null}
            questionText={q?.q || readyPrompt}
            timer={q ? cp.timer : null}
            serverNow={serverNow}
            skipEntranceAnim={cp.qIdx >= 1}
            answerReveal={null}
          />
        ) : null
      ) : (q && (cp.phase === "question" || isChpResult)) ? (
        <EconovaLowerThirdV3
          key="chp-lower-third"
          state={state}
          serverNow={serverNow}
          buzzedSeatId={activeSeatHighlight}
          headerBadge={
            chpWinner
              ? `🏆 CHIẾN THẮNG: ${chpWinner}`
              : q?.subject && Boolean(state.showSubject ?? state.khoiDong?.showSubject)
              ? `${chpBadgeLabel} • ${q.subject.toUpperCase()}`
              : chpBadgeLabel
          }
          questionText={q?.q || readyPrompt}
          timer={q ? cp.timer : null}
          showScoreTab={true}
        />
      ) : null}
    </div>
  );
}
