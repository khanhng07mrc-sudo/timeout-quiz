"use client";

import { useMemo, useState, useEffect, useRef } from "react";
import type { OlympiaState } from "@/lib/olympia/types";
import { getEntranceSeatTiming } from "@/lib/olympia/entrance-geometry";
import { isRoundPostIntroStandby } from "./CameraController";
import { getChpPodiumMapping } from "./chpPodiumMap";

export interface OlympiaCameraState {
  camAngle: number;
  activeSeat?: number;
  sweepProgress?: number;
  transitionMode: "CUT" | "MORPH";
  isOverlayHidden: boolean;
  pushInProgress: number;
  qIdx?: number;
  questionRevealed?: boolean;
}

/**
 * Maps seat index (0..N-1) to camera preset:
 * Seats 0..3 -> CAM 5..8 (TS 1..4)
 * Seats 4..7 -> CAM 25..28 (TS 5..8: dải an toàn, không xung đột góc studio C11..C15)
 */
export function getCameraForSeat(seatId: number, totalSeats: number = 4): number {
  if (seatId < 0) return 1;
  const count = Math.max(1, totalSeats);
  const clamped = Math.min(count - 1, seatId);
  return clamped < 4 ? 5 + clamped : 25 + (clamped - 4);
}

/**
 * Evaluates the broadcast camera preset for the contestant entrance sequence:
 * Alternating dual-door entrance (Left door: seats 0, 2, 4...; Right door: seats 1, 3, 5...):
 * 1. 0.0s -> 0.8s: Tight close-up aimed directly at the corresponding door (CAM 11 for Left door, CAM 12 for Right door).
 * 2. 0.8s -> 1.8s: Gentle zoom out and downwards (CAM 13 with morph) as contestant walks down upper stairs to center dais landing.
 * 3. 1.8s -> 3.0s: Holds completely still at center dais landing (CAM 13 with cut, pushInProgress: 0) while contestant poses/greets.
 * 4. 3.0s -> 4.0s: High-right overhead camera (CAM 19) pointing downward along stairs following contestant descending to dais floor.
 * 5. >= 4.0s: For seat < activeCount - 1: Seamless cut straight to next contestant's door (never cuts to CAM 10 in between!).
 *             For last seat: Tracks desk arrival, then cuts to targetCam close-up before completing entrance.
 */
export function evaluateEntranceCameraState(
  currentSeat: number,
  activeCount: number,
  elapsedSec: number
): OlympiaCameraState {
  const count = Math.max(1, activeCount);
  const clampedSeat = Math.min(count - 1, Math.max(0, currentSeat));
  const isLastSeat = clampedSeat >= count - 1;
  const isDoorLeft = clampedSeat % 2 === 0;
  const doorCam = isDoorLeft ? 11 : 12;
  const targetCam = getCameraForSeat(clampedSeat, count);
  const seatTiming = getEntranceSeatTiming(clampedSeat, count);

  // Phase 1 (0.0s -> 0.8s): Tight close-up right at the corresponding door
  if (elapsedSec < 0.8) {
    return {
      camAngle: doorCam,
      transitionMode: "CUT",
      isOverlayHidden: false,
      pushInProgress: 0.0,
    };
  }

  // Phase 2 (0.8s -> 1.8s): Zoom out down slightly towards center landing
  if (elapsedSec < 1.8) {
    return {
      camAngle: 13,
      transitionMode: "MORPH",
      isOverlayHidden: false,
      pushInProgress: 0.0,
    };
  }

  // Phase 3 (1.8s -> 3.0s): Stand completely still at pose position on center landing
  if (elapsedSec < 3.0) {
    return {
      camAngle: 13,
      transitionMode: "CUT",
      isOverlayHidden: false,
      pushInProgress: 0.0,
    };
  }

  // Phase 4 (3.0s -> 4.0s): High-right angle above head pointing downwards following movement
  if (elapsedSec < 4.0) {
    return {
      camAngle: 19,
      transitionMode: "CUT",
      isOverlayHidden: false,
      pushInProgress: 0.0,
    };
  }

  // Phase 5 (>= 4.0s):
  // If NOT the last seat: Next seat begins at 4.0s. If still evaluating before engine advances:
  // Pre-frame the next contestant's door directly! NEVER cut to CAM 10!
  if (!isLastSeat) {
    const nextDoorCam = ((clampedSeat + 1) % 2 === 0) ? 11 : 12;
    return {
      camAngle: nextDoorCam,
      transitionMode: "CUT",
      isOverlayHidden: false,
      pushInProgress: 0.0,
    };
  }

  // For the last seat:
  // When last seat reaches desk arrival, frame desk close-up
  if (elapsedSec >= seatTiming.arrivalSec) {
    return {
      camAngle: targetCam,
      transitionMode: "CUT",
      isOverlayHidden: false,
      pushInProgress: 0.0,
    };
  }

  // While last contestant is walking to desk along corridor:
  return {
    camAngle: 10,
    transitionMode: "CUT",
    isOverlayHidden: false,
    pushInProgress: 0.0,
  };
}

/**
 * Computes evenly partitioned VCNV 15s contestant camera slot (0..slots-1) with >= 3.0s dwell
 * and zero <2s sliver cuts right before returning to wide CAM 10 at t = 15s.
 */
export function evaluateVcnvTimerSeat(elapsedSec: number, activeCount: number): number {
  const count = Math.max(1, activeCount);
  const slots = count <= 4 ? count : 5;
  const slotDur = 15.0 / slots;
  const slotIdx = Math.min(slots - 1, Math.max(0, Math.floor(elapsedSec / slotDur)));
  return slotIdx % count;
}

/**
 * Evaluates Về Đích stage camera state with authentic VTV3 broadcast pacing:
 * - Holds CAM 1 (wide) for the first 3.8s of walking out to center podium, then cuts to CAM 17 (front 3/4 contestant face).
 * - CAM 15: Over-The-Shoulder (OTS) looking up at the Stage Right 16:9 LED question screen ([-1.62, 1.54, -0.45] -> [5.40, 2.72, -1.55]).
 * - CAM 17: Front 3/4 close/medium shot from LED screen side showing contestant's face & Về Đích podium ([1.68, 1.50, 0.45] -> [-0.25, 1.38, -0.25]).
 * - packageReady cuts to CAM 15 OTS to show package confirmation on 16:9 LED screen.
 * - thinking alternates CAM 15 (0-4.5s question on LED) -> CAM 17 (4.5-11s contestant thinking/answering) -> CAM 3 (MC) -> CAM 17 (finish).
 * - Holds reaction shot for 1.5s on result (stealer CAM 5..8 or active contestant CAM 17) before cutting to MC CAM 3.
 */
export interface VeDichLiveCue {
  speakingSeat?: number | null;
  isMcSpeaking?: boolean;
  ttsSegment?: string | null;
  stealerSpokenDone?: boolean;
}

/**
 * Pure helper determining whether the 100ms React camera ticker should run during Về Đích.
 * Returns false for idle+onStage, choosing, packageReady, thinking, seatDone, and result
 * (thinking runs at 60fps in CameraController useFrame; seatDone & result use exact boundary setTimeouts).
 * Returns true strictly during stealing when a contestant has buzzed.
 */
export function shouldRunVeDichCameraTicker(
  state: Pick<OlympiaState, "currentRound" | "veDich"> | null | undefined,
  now?: number,
  phaseEnteredAt?: number
): boolean {
  if (state?.currentRound !== "veDich" || !state.veDich) return false;
  const vd = state.veDich;
  if (vd.phase === "stealing" && vd.steal?.buzzedSeat != null) {
    return true;
  }
  void now;
  void phaseEnteredAt;
  return false;
}

export function evaluateVeDichCameraState(
  vd: NonNullable<OlympiaState["veDich"]>,
  now: number,
  phaseEnteredAt: number,
  onStageEnteredAt: number,
  activeCount: number,
  lastVdBuzzedSeatRef?: { current: number | null },
  vdBuzzedAtRef?: { current: number },
  vdBuzzHoldDoneRef?: { current: boolean },
  liveCue?: VeDichLiveCue
): OlympiaCameraState {
  const ownerSeat = vd.order?.[vd.turnIdx] ?? 0;

  if (vd.phase === "result") {
    const resultElapsed = Math.max(0, (now - phaseEnteredAt) / 1000);
    const verdict = vd.lastVerdict;

    if (verdict === "correct") {
      // Cut to contestant CAM 17 with scoreboard + applause (score commits at +1.0s);
      // after >= 3.2s, cut decisively to MC CAM 3 and HOLD MC until the next question/phase (never ping-pong back to contestant).
      if (resultElapsed >= 3.2) {
        return {
          camAngle: 3,
          transitionMode: "CUT",
          isOverlayHidden: true,
          pushInProgress: 0,
        };
      }
      return {
        camAngle: 17,
        transitionMode: "CUT",
        isOverlayHidden: false,
        pushInProgress: 0.08,
      };
    }

    if (verdict === "stealCorrect" || verdict === "stealWrong") {
      // Cut to stealer's seat camera (with full scoreboard + delayed +/- score at +1.0s + applause if correct);
      // after >= 3.2s, cut decisively to MC CAM 3 and HOLD MC until the next question/phase (never ping-pong back).
      if (resultElapsed >= 3.2) {
        return {
          camAngle: 3,
          transitionMode: "CUT",
          isOverlayHidden: true,
          pushInProgress: 0,
        };
      }
      const stealerCam =
        vd.steal?.buzzedSeat != null
          ? getCameraForSeat(vd.steal.buzzedSeat, activeCount)
          : 17;
      return {
        camAngle: stealerCam,
        transitionMode: "CUT",
        isOverlayHidden: false,
        pushInProgress: 0.10,
      };
    }

    // verdict === "wrong" (pending steal) or "noSteal"
    const pendingStealOpen = verdict === "wrong" && !vd.steal;
    const reactionHoldSec = pendingStealOpen ? 4.0 : 2.2;
    if (resultElapsed < reactionHoldSec) {
      const reactionCam =
        verdict === "noSteal"
          ? 10 // Keep exact all-podium camera (CAM 10) steady after 5s no-steal before cutting to MC
          : vd.steal?.buzzedSeat != null
          ? getCameraForSeat(vd.steal.buzzedSeat, activeCount)
          : 17;
      return {
        camAngle: reactionCam,
        transitionMode: "CUT",
        isOverlayHidden: false,
        pushInProgress: verdict === "noSteal" ? 0 : 0.10,
      };
    }
    return {
      camAngle: 3,
      transitionMode: "CUT",
      isOverlayHidden: true,
      pushInProgress: 0,
    };
  }

  if (vd.phase === "stealing") {
    if (vd.steal?.buzzedSeat != null) {
      const stealer = vd.steal.buzzedSeat;
      if (lastVdBuzzedSeatRef && vdBuzzedAtRef) {
        if (lastVdBuzzedSeatRef.current !== stealer) {
          lastVdBuzzedSeatRef.current = stealer;
          vdBuzzedAtRef.current = now;
          if (vdBuzzHoldDoneRef) vdBuzzHoldDoneRef.current = false;
        }
        const alreadyDone = Boolean(vdBuzzHoldDoneRef?.current);
        const holdActive =
          !alreadyDone &&
          (vd.steal.buzzHoldUntil
            ? now < vd.steal.buzzHoldUntil
            : (now - vdBuzzedAtRef.current) / 1000 < 2.2);
        if (holdActive) {
          return {
            camAngle: 10,
            transitionMode: "CUT",
            isOverlayHidden: false,
            pushInProgress: 0.08,
          };
        }
        if (vdBuzzHoldDoneRef) vdBuzzHoldDoneRef.current = true;
      }
      // Once stealer has finished answering and MC speaks follow-up/verdict, cut to MC CAM 3 (no graphics);
      // otherwise show stealer's camera with NO question graphics.
      if (liveCue?.stealerSpokenDone && liveCue.speakingSeat !== stealer) {
        return {
          camAngle: 3,
          transitionMode: "CUT",
          isOverlayHidden: true,
          pushInProgress: 0,
        };
      }
      return {
        camAngle: getCameraForSeat(stealer, activeCount),
        transitionMode: "CUT",
        isOverlayHidden: true,
        pushInProgress: 0.12,
      };
    }
    if (lastVdBuzzedSeatRef) lastVdBuzzedSeatRef.current = null;
    if (vdBuzzedAtRef) vdBuzzedAtRef.current = 0;
    if (vdBuzzHoldDoneRef) vdBuzzHoldDoneRef.current = false;
    return {
      camAngle: 10,
      transitionMode: "CUT",
      isOverlayHidden: false,
      pushInProgress: 0.08,
    };
  }

  if (vd.phase === "idle") {
    // Hold steady CAM 1 throughout idle & onStage walk-up (zero mid-phase flash before "choosing" cuts to CAM 17)
    return {
      camAngle: 1,
      transitionMode: "CUT",
      isOverlayHidden: true,
      pushInProgress: 0,
    };
  }

  if (vd.phase === "choosing") {
    return {
      camAngle: 17,
      transitionMode: "CUT",
      isOverlayHidden: false,
      pushInProgress: 0,
    };
  }

  if (vd.phase === "packageReady") {
    return {
      camAngle: 17,
      transitionMode: "CUT",
      isOverlayHidden: false,
      pushInProgress: 0,
    };
  }

  if (vd.phase === "thinking") {
    // R5: Practical question main candidate countdown active -> Auto cut to CAM 2 (Right Screen)
    if (vd.current?.q?.type === "practice") {
      if (vd.timer?.startedAt) {
        return {
          camAngle: 2,
          transitionMode: "CUT",
          isOverlayHidden: false,
          pushInProgress: 0,
        };
      }
      return {
        camAngle: 17,
        transitionMode: "CUT",
        isOverlayHidden: false,
        pushInProgress: 0.12,
      };
    }

    // After thinking timer expires (before verdict):
    // - When contestant speaks/re-answers MC follow-up -> CAM 17 with NO question graphics
    // - Otherwise -> MC CAM 3 with NO question graphics
    const thinkingExpired = vd.timer?.startedAt == null && (vd.timer?.remainingMs ?? 1) <= 0;
    if (thinkingExpired) {
      if (liveCue?.speakingSeat === ownerSeat) {
        return {
          camAngle: 17,
          transitionMode: "CUT",
          isOverlayHidden: true,
          pushInProgress: 0.08,
        };
      }
      return {
        camAngle: 3,
        transitionMode: "CUT",
        isOverlayHidden: true,
        pushInProgress: 0,
      };
    }

    let push = 0;
    const duration = vd.timer?.totalMs || 20000;
    if (vd.timer?.startedAt) {
      push = Math.min(0.25, ((now - vd.timer.startedAt) / duration) * 0.25);
    } else if (vd.hopeStarActive) {
      push = 0.12;
    }

    // Hold steady CAM 17 throughout active thinking (CameraController handles 2.8s Laurel sweep + slow zoom-in)
    return {
      camAngle: 17,
      transitionMode: "CUT",
      isOverlayHidden: false,
      pushInProgress: vd.hopeStarActive ? Math.max(0.18, push * 1.3) : push * 1.2,
    };
  }

  if (vd.phase === "seatDone") {
    const seatDoneElapsed = Math.max(0, (now - phaseEnteredAt) / 1000);
    if (seatDoneElapsed < 0.48) {
      return {
        camAngle: 17,
        transitionMode: "CUT",
        isOverlayHidden: false,
        pushInProgress: 0,
      };
    }
    return {
      camAngle: 1,
      transitionMode: "CUT",
      isOverlayHidden: true,
      pushInProgress: 0,
    };
  }

  return {
    camAngle: 17,
    transitionMode: "CUT",
    isOverlayHidden: false,
    pushInProgress: 0,
  };
}

/**
 * Auto-camera logic for Olympia 3D Broadcast Studio.
 * Computes camera angles, cuts/morphs, dolly pushes, and overlay suppression based on round state.
 */
export function useOlympiaCameraState(
  state: OlympiaState | null | undefined,
  serverNow?: () => number
): OlympiaCameraState {
  const getNow = serverNow || (() => Date.now());
  const [tick, setTick] = useState(0);

  const lastRoundRef = useRef<string | null>(null);
  const roundEnteredAtRef = useRef<number>(getNow());
  const lastPhaseRef = useRef<string | null>(null);
  const phaseEnteredAtRef = useRef<number>(getNow());
  const lastVdRef = useRef<{ turnIdx: number; mode: string }>({ turnIdx: -1, mode: "idle" });
  const vdOnStageEnteredAtRef = useRef<number>(getNow());
  const kdIntroCam1LockedRef = useRef<boolean>(false);
  const lastKdBuzzedSeatRef = useRef<number | null>(null);
  const kdBuzzedAtRef = useRef<number>(0);
  const kdBuzzHoldDoneRef = useRef<boolean>(false);
  const lastVcnvBuzzedSeatRef = useRef<number | null>(null);
  const vcnvBuzzedAtRef = useRef<number>(0);
  const lastVdBuzzedSeatRef = useRef<number | null>(null);
  const vdBuzzedAtRef = useRef<number>(0);
  const vdBuzzHoldDoneRef = useRef<boolean>(false);
  const lastChpBuzzedSeatRef = useRef<number | null>(null);
  const ttsStateRef = useRef<{ speaking: boolean; segment: string | null }>({ speaking: false, segment: null });
  const vdStealerSpokenRef = useRef<{ qKey: string; active: boolean; done: boolean }>({
    qKey: "",
    active: false,
    done: false,
  });
  const vdSpeakGraceRef = useRef<{ seat: number | null; seatUntil: number; mcUntil: number }>({
    seat: null,
    seatUntil: 0,
    mcUntil: 0,
  });
  const vdCutDwellRef = useRef<{ qKey: string; camAngle: number; isOverlayHidden: boolean; at: number }>({
    qKey: "",
    camAngle: 1,
    isOverlayHidden: true,
    at: 0,
  });

  const vdPhaseCtxRef = useRef<{ isVd: boolean; phase: string; thinkingExpired: boolean }>({
    isVd: false,
    phase: "",
    thinkingExpired: false,
  });
  vdPhaseCtxRef.current = {
    isVd: state?.currentRound === "veDich",
    phase: state?.veDich?.phase ?? "",
    thinkingExpired: Boolean(
      state?.currentRound === "veDich" &&
        state?.veDich?.phase === "thinking" &&
        state?.veDich?.timer?.startedAt == null &&
        (state?.veDich?.timer?.remainingMs ?? 1) <= 0
    ),
  };

  useEffect(() => {
    if (typeof window === "undefined") return;
    const onTtsState = (e: Event) => {
      const detail = (e as CustomEvent)?.detail;
      if (!detail) return;
      const prev = ttsStateRef.current;
      const next = {
        speaking: detail.state === "speaking",
        segment: detail.segment ?? null,
      };
      ttsStateRef.current = next;
      const vdCtx = vdPhaseCtxRef.current;
      if (
        vdCtx.isVd &&
        (vdCtx.phase === "result" ||
          vdCtx.phase === "stealing" ||
          (vdCtx.phase === "thinking" && vdCtx.thinkingExpired)) &&
        (prev.speaking !== next.speaking || prev.segment !== next.segment)
      ) {
        setTick((t) => (t + 1) % 100000);
      }
    };
    window.addEventListener("olympia:tts-state", onTtsState);
    return () => window.removeEventListener("olympia:tts-state", onTtsState);
  }, []);
  const chpBuzzedAtRef = useRef<number>(0);

  const lastKdSegIdxRef = useRef<number>(-1);
  const lastKdQIdxRef = useRef<number>(-1);
  const lastKdRevealedRef = useRef<boolean>(false);
  const kdQuestionEnteredAtRef = useRef<number>(0);
  const kdFrozenPushRef = useRef<number | null>(null);

  // Synchronously update question entered timestamp on render frame 0 of a new question or segment
  const kdSegIdx = state?.khoiDong?.segIdx ?? -1;
  const kdQIdx = state?.khoiDong?.qIdx ?? -1;
  const kdRevealed = Boolean(state?.khoiDong?.questionRevealed);
  if (
    kdSegIdx !== lastKdSegIdxRef.current ||
    kdQIdx !== lastKdQIdxRef.current ||
    (kdRevealed && !lastKdRevealedRef.current)
  ) {
    lastKdSegIdxRef.current = kdSegIdx;
    lastKdQIdxRef.current = kdQIdx;
    lastKdRevealedRef.current = kdRevealed;
    kdQuestionEnteredAtRef.current = getNow();
    kdFrozenPushRef.current = null;
  } else if (!kdRevealed) {
    lastKdRevealedRef.current = false;
  }

  useEffect(() => {
    if (state?.currentRound && state.currentRound !== lastRoundRef.current) {
      lastRoundRef.current = state.currentRound;
      roundEnteredAtRef.current = getNow();
      kdIntroCam1LockedRef.current = false;
    }
  }, [state?.currentRound]);

  const wasIntroOrEntranceRef = useRef<boolean>(false);
  useEffect(() => {
    const active =
      Boolean(state?.introTimer) ||
      Boolean(state?.entranceState?.active) ||
      Boolean(state?.banner);
    if (wasIntroOrEntranceRef.current && !active) {
      roundEnteredAtRef.current = getNow();
    }
    wasIntroOrEntranceRef.current = active;
  }, [state?.introTimer, state?.entranceState?.active, state?.banner]);

  // Synchronously update phase entered timestamp on Frame 0 so segmentDone 0.75x->1.25x zoom
  // and Về Đích seatDone/result boundary timers never compute a stale elapsed time.
  const curPhaseSync =
    state?.currentRound === "veDich"
      ? state?.veDich?.phase || ""
      : state?.currentRound === "khoiDong"
      ? state?.khoiDong?.phase || ""
      : state?.currentRound === "cauHoiPhu"
      ? state?.cauHoiPhu?.phase || ""
      : state?.khoiDong?.phase || state?.veDich?.phase || state?.cauHoiPhu?.phase || "";
  if (curPhaseSync && curPhaseSync !== lastPhaseRef.current) {
    lastPhaseRef.current = curPhaseSync;
    phaseEnteredAtRef.current = getNow();
  }

  useEffect(() => {
    const curPhase =
      state?.currentRound === "veDich"
        ? state?.veDich?.phase || ""
        : state?.currentRound === "khoiDong"
        ? state?.khoiDong?.phase || ""
        : state?.currentRound === "cauHoiPhu"
        ? state?.cauHoiPhu?.phase || ""
        : state?.khoiDong?.phase || state?.veDich?.phase || state?.cauHoiPhu?.phase || "";
    if (curPhase && curPhase !== lastPhaseRef.current) {
      lastPhaseRef.current = curPhase;
      phaseEnteredAtRef.current = getNow();
    }
  }, [state?.currentRound, state?.khoiDong?.phase, state?.veDich?.phase, state?.cauHoiPhu?.phase]);

  const vdState = state?.veDich;
  const vdTurnIdxCur = vdState?.turnIdx ?? 0;
  const vdPhaseCur = vdState?.phase ?? "idle";
  const vdModeCur = vdState?.onStage ? "onStage" : vdPhaseCur === "seatDone" ? "seatDone" : "idle";
  if (vdTurnIdxCur !== lastVdRef.current.turnIdx || vdModeCur !== lastVdRef.current.mode) {
    lastVdRef.current = { turnIdx: vdTurnIdxCur, mode: vdModeCur };
    vdOnStageEnteredAtRef.current = getNow();
  }

  const awardsMcEnteredAtRef = useRef<number>(0);
  const isAwardsMcZoomOut = Boolean(state?.awardsState?.active && state.awardsState.cameraMode === "mc");
  if (isAwardsMcZoomOut && awardsMcEnteredAtRef.current === 0) {
    awardsMcEnteredAtRef.current = getNow();
  } else if (!isAwardsMcZoomOut && awardsMcEnteredAtRef.current !== 0) {
    awardsMcEnteredAtRef.current = 0;
  }

  // Run 100ms ticker when a time-critical camera transition is active:
  // - Entrance sequence, intro video / post-intro hold
  // - Active buzzer press across any round (held for 1.0s before auto-cutting to contestant)
  // - VCNV active thinking countdown (Về Đích thinking runs at 60fps in CameraController useFrame with 0 React re-renders)
  const hasActiveBuzzer = Boolean(
    (state?.currentRound === "khoiDong" && state?.khoiDong?.buzzedSeat != null) ||
      (state?.currentRound === "veDich" &&
        state?.veDich?.phase === "stealing" &&
        state?.veDich?.steal?.buzzedSeat != null) ||
      (state?.currentRound === "vcnv" && Boolean(state?.vcnv?.bells && state.vcnv.bells.length > 0))
  );

  const isThinking = Boolean(
    state?.currentRound === "vcnv" && state?.vcnv?.timer?.startedAt
  );

  const needsTimedCameraTicker = Boolean(
    state?.entranceState?.active ||
      state?.awardsState?.active ||
      state?.introTimer ||
      Boolean(state?.roundIntroDoneAt && getNow() < state.roundIntroDoneAt + 4500) ||
      isRoundPostIntroStandby(state, getNow()) ||
      hasActiveBuzzer ||
      isThinking ||
      (state?.currentRound === "khoiDong" && state?.khoiDong?.phase === "segmentDone") ||
      Boolean(state?.summaryState?.active) ||
      shouldRunVeDichCameraTicker(state, getNow(), phaseEnteredAtRef.current)
  );

  // Only run 30fps React ticker during brief segmentDone CAM 18 optical push (1.5s at end of turn).
  // startCooldownUntil (CAM 14 -> CAM 10 -> curved orbit) and Về Đích thinking/result/seatDone
  // avoid 10Hz DisplayScreen re-render storms via 60fps useFrame + exact boundary timeouts below.
  const isHighFreqCameraTransition = Boolean(
    state?.currentRound === "khoiDong" && state?.khoiDong?.phase === "segmentDone"
  );

  useEffect(() => {
    if (!needsTimedCameraTicker) return;
    const id = setInterval(
      () => setTick((t) => (t + 1) % 100000),
      isHighFreqCameraTransition ? 33 : 100
    );
    return () => clearInterval(id);
  }, [needsTimedCameraTicker, isHighFreqCameraTransition]);

  // Exact boundary timers for Khởi Động startCooldownUntil (3.5s sweep end + 2.5s curved orbit end)
  useEffect(() => {
    if (state?.currentRound !== "khoiDong") return;
    const cooldownUntil = state?.khoiDong?.startCooldownUntil;
    if (!cooldownUntil) return;
    const now = getNow();
    const timers: ReturnType<typeof setTimeout>[] = [];
    if (now < cooldownUntil) {
      timers.push(setTimeout(() => setTick((t) => (t + 1) % 100000), cooldownUntil - now + 16));
    }
    if (now < cooldownUntil + 2500) {
      timers.push(setTimeout(() => setTick((t) => (t + 1) % 100000), cooldownUntil + 2500 - now + 16));
    }
    return () => {
      for (const timer of timers) clearTimeout(timer);
    };
  }, [state?.currentRound, state?.khoiDong?.startCooldownUntil]);

  // Exact boundary timer for Khởi Động globalTimer expiry so camera cuts straight to MC (CAM 3) at 0.0s
  // (especially after kd:returnToStage cut back to contestant cam with <1.5s / <0.5s remaining)
  useEffect(() => {
    if (state?.currentRound !== "khoiDong" || !state.khoiDong?.globalTimer) return;
    const gt = state.khoiDong.globalTimer;
    if (gt.startedAt == null || gt.remainingMs <= 0) return;
    const now = getNow();
    const expireAt = gt.startedAt + gt.remainingMs;
    if (now >= expireAt) return;
    const id = setTimeout(() => setTick((t) => (t + 1) % 100000), expireAt - now + 24);
    return () => clearTimeout(id);
  }, [
    state?.currentRound,
    state?.khoiDong?.globalTimer?.startedAt,
    state?.khoiDong?.globalTimer?.remainingMs,
  ]);

  // Exact boundary timers for Về Đích seatDone (480ms exitCollapsing -> 500ms hide) & result (2.0s / 3.2s / 4.0s cuts)
  useEffect(() => {
    if (state?.currentRound !== "veDich" || !state.veDich) return;
    const phase = state.veDich.phase;
    if (phase !== "seatDone" && phase !== "result") return;
    const now = getNow();
    const enteredAt = phaseEnteredAtRef.current;
    const offsets = phase === "seatDone" ? [500] : [2000, 3200, 4000];
    const timers: ReturnType<typeof setTimeout>[] = [];
    for (const ms of offsets) {
      const targetAt = enteredAt + ms;
      if (now < targetAt) {
        timers.push(setTimeout(() => setTick((t) => (t + 1) % 100000), targetAt - now + 16));
      }
    }
    return () => {
      for (const timer of timers) clearTimeout(timer);
    };
  }, [state?.currentRound, state?.veDich?.phase, state?.veDich?.turnIdx, state?.veDich?.qIdx]);

  const baseCameraState = useMemo<OlympiaCameraState>(() => {
    // Default fallback
    const defaultState: OlympiaCameraState = {
      camAngle: 3,
      transitionMode: "CUT",
      isOverlayHidden: false,
      pushInProgress: 0,
    };

    if (!state) return defaultState;

    const now = getNow();
    const activeCount = Math.max(1, state.seats.length);

    // 1. Olympia End-of-Round Score Summary Sequence:
    // Cleanly drives contestant close-ups (CAM 5..8 or CAM 25..28) or wide podium view (CAM 10 in fullscreen)
    // unless the director explicitly clicks a manual camera button AFTER summary started.
    if (state.summaryState?.active) {
      const sm = state.summaryState;
      if (sm.isPostMatch) {
        if (sm.focusTarget === "mc" || sm.currentIndex === -1) {
          return {
            camAngle: 3,
            transitionMode: "CUT",
            isOverlayHidden: false,
            pushInProgress: 0,
          };
        }
        const seatStart = sm.seatEnteredAt || sm.lastAdvanceAt || now;
        const elapsedOnSeat = Math.max(0, (now - seatStart) / 1000);
        const push = Math.min(1.0, elapsedOnSeat / 1.8);
        const easedPush = push * push * (3 - 2 * push);
        return {
          camAngle: 18,
          transitionMode: "CUT",
          isOverlayHidden: false,
          pushInProgress: easedPush,
        };
      }

      if (sm.focusTarget === "mc" || sm.currentIndex === -1) {
        return {
          camAngle: 3,
          transitionMode: "CUT",
          isOverlayHidden: false,
          pushInProgress: 0,
        };
      }
      const idx = sm.currentIndex ?? 0;
      const ordered = sm.orderedSeats ?? [];
      const currentSeat = ordered[idx] ?? idx;
      if (sm.mode === "graphic") {
        // Graphic mode (non-O27): CUT straight to each contestant's position (no morph/zoom, never stuck on CAM 10)
        return {
          camAngle: getCameraForSeat(currentSeat, activeCount),
          activeSeat: currentSeat,
          transitionMode: "CUT",
          isOverlayHidden: false,
          pushInProgress: 0,
        };
      }
      if (sm.isFullscreen) {
        return {
          camAngle: 10,
          transitionMode: "CUT",
          isOverlayHidden: false,
          pushInProgress: 0,
        };
      }
      const seatStart = sm.seatEnteredAt || sm.lastAdvanceAt || now;
      const elapsedOnSeat = Math.max(0, (now - seatStart) / 1000);

      // Phase 1 (0.0s -> 0.8s): Hold still at wide scoreboard framing to read score
      // Phase 2 (0.8s -> 2.0s): Smooth ease-in towards contestant
      // Phase 3 (>= 2.0s): Hold close-up
      let push = 0.0;
      if (elapsedOnSeat >= 0.8) {
        const t = Math.min(1.0, (elapsedOnSeat - 0.8) / 1.2);
        push = t * t * (3 - 2 * t);
      }
      const isO27 = sm.mode === "cinematic_o27" || state.summaryMode === "cinematic_o27";
      return {
        camAngle: 18, // Preset 18: wide_with_podium for activeSeat (zooms 0.75x -> 1.50x aimed at torso)
        activeSeat: currentSeat,
        transitionMode: "CUT",
        isOverlayHidden: isO27,
        pushInProgress: push,
      };
    }

    // Awards ceremony directing
    if (state.awardsState?.active) {
      const aw = state.awardsState;
      if (aw.cameraMode === "mc") {
        // Strictly for Awards: instead of cutting to empty rear MC booth (CAM 3),
        // smoothly zoom OUT from closer Glory Podium framing (1.0) to wide full-podium view (0.0 on CAM 30).
        const startAt = awardsMcEnteredAtRef.current || aw.startedAt || now;
        const t = Math.min(1.0, Math.max(0, (now - startAt) / 3200));
        const easedOut = t * t * (3 - 2 * t);
        return {
          camAngle: 30,
          transitionMode: "CUT",
          isOverlayHidden: false,
          pushInProgress: +(1.0 - easedOut).toFixed(4),
        };
      }
      if (aw.cameraMode === "podium_wide") {
        return { camAngle: 30, transitionMode: "CUT", isOverlayHidden: false, pushInProgress: 0 };
      }
      if (aw.cameraMode === "podium_close") {
        return { camAngle: 31, transitionMode: "CUT", isOverlayHidden: false, pushInProgress: 1.0 };
      }
      // Auto camera mode during awards
      if (!aw.activeTier) {
        return { camAngle: 30, transitionMode: "CUT", isOverlayHidden: false, pushInProgress: 0 };
      }
      const tierSeats = aw.tiers?.[aw.activeTier] ?? [];
      const callStart =
        tierSeats.reduce((maxT, sid) => Math.max(maxT, aw.seatWalkStartedAt?.[sid] ?? 0), 0) ||
        aw.startedAt ||
        now;
      const elapsedCall = Math.max(0, (now - callStart) / 1000);
      // Hold wide Victory Podium shot for the first 3.0s while the called tier walks onto their podium steps,
      // then for Tier 1 ("first"), zoom into CAM 31 tightly framing the Champion's face & trophy.
      if (aw.activeTier !== "first" || elapsedCall < 3.0) {
        return { camAngle: 30, transitionMode: "CUT", isOverlayHidden: false, pushInProgress: 0 };
      }
      const push = Math.min(1.0, (elapsedCall - 3.0) / 1.8);
      const easedPush = push * push * (3 - 2 * push);
      return {
        camAngle: 31,
        transitionMode: "CUT",
        isOverlayHidden: false,
        pushInProgress: easedPush,
      };
    }

    // MC/Host manual trigger: Bật Đồ hoạ trường quay 3D / Hexagonal bất kỳ lúc nào (ưu tiên hơn manual camera để 0ms ẩn đồ hoạ)
    if (state.showStageGraphics) {
      return {
        camAngle: 1, // CAM 1 Toàn Cảnh S14
        transitionMode: "CUT",
        isOverlayHidden: true, // Tạm ẩn overlay để thưởng thức trọn vẹn trường quay 3D
        pushInProgress: 0,
      };
    }

    // 1.2. Host manual camera override (pinned until next gameplay transition or "TỰ ĐỘNG")
    // Exception: Khởi Động kd:start sweep (startCooldownUntil active) always overrides manual camera
    // so the low stage-floor sweep and orbit always play regardless of pinned camera angle.
    const kdStartActive =
      state.currentRound === "khoiDong" &&
      state.khoiDong?.startCooldownUntil != null &&
      getNow() < state.khoiDong.startCooldownUntil + 2500;
    if (state.studioCameraManual && state.studioCamera != null && !kdStartActive) {
      const SCENIC_OVERHEAD_CAMS = new Set([1, 2, 4, 9, 11, 12, 13, 14, 18, 19]);
      const bindOverlayToCam = state.studioCameraSceneSync !== false;
      return {
        camAngle: state.studioCamera,
        transitionMode: "CUT",
        isOverlayHidden: bindOverlayToCam && SCENIC_OVERHEAD_CAMS.has(state.studioCamera),
        pushInProgress: 0,
      };
    }

    // 1.5. Sequential Contestant Entrance Cinematic Sequence (Broadcast Smooth Directing)
    if (state.entranceState?.active) {
      const currentSeat = Math.min(activeCount - 1, Math.max(0, state.entranceState.currentSeatIdx ?? 0));
      const seatStart = state.entranceState.seatStartedAt || state.entranceState.startedAt || getNow();
      const elapsedSec = Math.max(0, (getNow() - seatStart) / 1000);
      return evaluateEntranceCameraState(currentSeat, activeCount, elapsedSec);
    }
    const round = state.currentRound;

    // 2. Stage transitions (Lobby / Finished)
    if (state.stage !== "playing") {
      if (state.stage === "finished") {
        // Match ended: camera cuts cleanly to Laurel Wreath Vitrine
        return {
          camAngle: 4,
          transitionMode: "CUT",
          isOverlayHidden: false,
          pushInProgress: 0,
        };
      }
      // Idle / Lobby / Pre-match: Frame MCs tightly with CAM 3
      return {
        camAngle: 3,
        transitionMode: "CUT",
        isOverlayHidden: false,
        pushInProgress: 0,
      };
    }

    // 2.8. Post-Intro Opening Round Camera Sequence (Khởi Động, VCNV, Tăng Tốc, Về Đích ONLY):
    // Note: Câu Hỏi Phụ (round === "cauHoiPhu") NEVER uses MC camera orbiting or CAM 1 overview flash!
    // It cuts strictly between Fixed MC (CAM 3), tight zoomed CHP podiums (CAM 31), and individual MCU (CAM 5..8).
    if (state.roundIntroDoneAt && !state.banner && round !== "cauHoiPhu") {
      const isRoundNotStarted =
        (round === "khoiDong" &&
          !state.khoiDong?.started &&
          state.khoiDong?.phase !== "segmentDone" &&
          (state.khoiDong?.phase === "intro" || state.khoiDong?.phase === "idle" || (state.khoiDong?.qIdx ?? -1) < 0)) ||
        (round === "vcnv" && (state.vcnv?.phase === "grid" || (state.vcnv?.currentRow ?? -1) < 0)) ||
        (round === "tangToc" && state.tangToc?.phase === "idle") ||
        (round === "veDich" && state.veDich?.phase === "idle" && !state.veDich?.onStage) ||
        Boolean(state.introStandby);

      if (isRoundNotStarted) {
        const postIntroElapsed = Math.max(0, (now - state.roundIntroDoneAt) / 1000);
        if (postIntroElapsed < 3.0) {
          return {
            camAngle: 3,
            transitionMode: "CUT",
            isOverlayHidden: false,
            pushInProgress: Math.min(1.0, postIntroElapsed / 3.0) * 0.15,
          };
        }
        return {
          camAngle: 1, // Hết 3.0s CUT thẳng về toàn cảnh trường quay chờ Host bắt đầu
          transitionMode: "CUT",
          isOverlayHidden: false,
          pushInProgress: 0,
        };
      }
    }

    // Opening show intro (chào đầu trận đấu trước khi vào vòng thi):
    // Focus directly on MCs (CAM 3) with dignified broadcaster framing
    if (state.introTimer || state.introStandby) {
      return {
        camAngle: 3,
        transitionMode: "CUT",
        isOverlayHidden: false,
        pushInProgress: 0.15,
      };
    }

    // ── 3. KHỞI ĐỘNG ──────────────────────────────────────────────────────────
    if (round === "khoiDong" && state.khoiDong) {
      const kd = state.khoiDong;

      const seg = kd.segments?.[kd.segIdx];
      const isSolo = seg?.kind === "solo";
      const seatId = isSolo ? (seg?.seat ?? 0) : (kd.buzzedSeat ?? 0);
      const validSeat = typeof seatId === "number" && seatId >= 0 && seatId < activeCount;
      const targetContestantCam = isSolo
        ? (validSeat ? getCameraForSeat(seatId, activeCount) : 1)
        : (kd.buzzedSeat != null ? getCameraForSeat(kd.buzzedSeat, activeCount) : 10);

      // 3.1. Khi nhấn Đúng / Sai HOẶC khi hết giờ lượt Khởi Động (đang chờ nhấn Kết thúc lượt):
      // Always cut straight to MC Desk (CAM 3) for answer readout / end-of-turn announcement across ALL Khởi Động
      // seasons (including after kd:returnToStage when remaining time was < 1.5s / < 0.5s), and hold MC until
      // `kd:finishTurn` transitions `kd.phase` to `"segmentDone"` (which then runs CAM 18 -> CAM 10 -> CAM 1).
      const isGlobalClockExpired = Boolean(
        kd.globalTimer &&
          (kd.globalTimer.finishedAt != null ||
            kd.globalTimer.remainingMs <= 0 ||
            (kd.globalTimer.startedAt != null &&
              now - kd.globalTimer.startedAt >= kd.globalTimer.remainingMs))
      );
      const isTurnEndedWaitingFinish =
        kd.phase === "question" &&
        isGlobalClockExpired &&
        kd.buzzedSeat == null;
      if (
        kd.phase !== "segmentDone" &&
        (kd.phase === "result" || kd.lastVerdict != null || isTurnEndedWaitingFinish)
      ) {
        return {
          camAngle: 3, // Góc quay thẳng bục MC
          transitionMode: "CUT",
          isOverlayHidden: false, // Hiển thị đáp án / đồ hoạ trên màn hình
          pushInProgress: 0,
        };
      }

      // 3.2. Khi chưa nhấn Bắt đầu (màn chờ Khởi Động):
      // Giữ zoom in bục MC 2.8s để MC dẫn trọn lời trước khi CUT sang toàn cảnh (CAM 1)
      if (!kd.started && kd.phase !== "segmentDone" && (kd.phase === "intro" || kd.phase === "idle" || kd.qIdx < 0)) {
        const introElapsed = Math.max(0, (now - (state.roundIntroDoneAt ?? roundEnteredAtRef.current)) / 1000);
        if (!kdIntroCam1LockedRef.current && introElapsed < 2.8) {
          return {
            camAngle: 3, // Zoom in bục MC
            transitionMode: "CUT",
            isOverlayHidden: false,
            pushInProgress: Math.min(1.0, introElapsed / 2.8) * 0.15,
          };
        }
        kdIntroCam1LockedRef.current = true;
        return {
          camAngle: 1, // Toàn cảnh trường quay bao quát toàn bộ bục thí sinh
          transitionMode: "CUT",
          isOverlayHidden: false,
          pushInProgress: 0,
        };
      }

      // 3.3. Khi nhấn Bắt đầu (0s -> 3.5s): Lượt quét thấp qua Vòng Nguyệt Quế (CAM 14),
      // sau đó tại t = 3.5s CUT 0ms sang CAM 10 (Toàn cảnh bục thí sinh):
      // - Lượt Chung: giữ CAM 10
      // - Lượt Riêng: từ 3.5s -> 6.0s zoom/pan mượt 2.5s từ CAM 10 vào đúng camera thí sinh
      if (kd.startCooldownUntil && now < kd.startCooldownUntil) {
        return {
          camAngle: 14,
          transitionMode: "CUT",
          isOverlayHidden: false,
          pushInProgress: 0,
        };
      }

      if (
        isSolo &&
        kd.phase === "question" &&
        kd.qIdx <= 0 &&
        kd.lastVerdict == null &&
        kd.startCooldownUntil &&
        now < kd.startCooldownUntil + 2500
      ) {
        return {
          camAngle: targetContestantCam,
          transitionMode: "MORPH",
          isOverlayHidden: false,
          pushInProgress: 0,
        };
      }

      // 3.4. Khi đồ hoạ câu hỏi hiện lên nhưng chưa mở nội dung (không chặn segmentDone):
      if (!kd.questionRevealed && kd.phase !== "segmentDone") {
        return {
          camAngle: targetContestantCam,
          transitionMode: "CUT",
          isOverlayHidden: false,
          pushInProgress: 0,
        };
      }

      // 3.5. Trong mỗi câu hỏi Khởi Động:
      // USER REQUIREMENT:
      // - Ở mỗi câu hỏi, ngay khi nhấn câu tiếp (qIdx thay đổi), tự động zoom in lên tối đa 1.25x lên cận mặt trong khoảng 7.5s
      // - Zoom in xong trong 7.5s thì đứng yên ở mức zoom tối đa (1.25x / push=1.0), không tự hoàn lại nữa
      // - Khi chuyển câu tiếp theo: tự quay về mức cũ (1.0x / push=0.0) rồi mới zoom in tiếp
      // - Khi nhấn tính giờ (isTimerRunning): tạm dừng zoom, đứng yên tại mức hiện tại để tránh xung đột
      if (kd.phase !== "segmentDone" && (kd.phase === "question" || kd.started)) {
        if (isSolo) {
          const isTimerRunning = Boolean(
            kd.timer?.startedAt &&
            now >= kd.timer.startedAt &&
            (!kd.timer.totalMs || (now - kd.timer.startedAt < kd.timer.totalMs))
          );

          let push = 0;
          const postMorphFloor = kd.startCooldownUntil ? kd.startCooldownUntil + 2500 : 0;
          const effectiveQStart = Math.max(kdQuestionEnteredAtRef.current || now, postMorphFloor);
          if (isTimerRunning) {
            // Đóng băng zoom khi timer đang chạy (nhấn tính giờ)
            if (kdFrozenPushRef.current === null) {
              const elapsedSec = Math.max(0, ((kd.timer?.startedAt || now) - effectiveQStart) / 1000);
              kdFrozenPushRef.current = Math.min(1.0, elapsedSec / 7.5);
            }
            push = kdFrozenPushRef.current;
          } else if (kdFrozenPushRef.current !== null) {
            // Giữ nguyên mức zoom đã đóng băng sau khi hết giờ cho tới khi sang câu mới (tránh giật 1 frame)
            push = kdFrozenPushRef.current;
          } else {
            const elapsedSec = Math.max(0, (now - effectiveQStart) / 1000);
            // 7.5s từ 1.0x (push=0.0) lên 1.25x (push=1.0)
            // Sau 7.5s: Math.min(1.0, ...) giữ chặt ở mức tối đa 1.25x (push=1.0), không tự hoàn lại
            push = Math.min(1.0, elapsedSec / 7.5);
          }

          return {
            camAngle: targetContestantCam,
            transitionMode: "CUT",
            isOverlayHidden: false,
            pushInProgress: push, // 0.0 (1.0x) -> 1.0 (1.25x)
          };
        } else {
          // Lượt chung / O22 / O23: Khi có thí sinh bấm chuông, giữ CAM 10 toàn bộ 4 bục suốt 2-3s (buzzHoldUntil) trước khi CUT sang cam cá nhân + tắt đồ hoạ
          if (kd.buzzedSeat != null) {
            if (lastKdBuzzedSeatRef.current !== kd.buzzedSeat) {
              lastKdBuzzedSeatRef.current = kd.buzzedSeat;
              kdBuzzedAtRef.current = now;
              kdBuzzHoldDoneRef.current = false;
            }
            const holdActive =
              !kdBuzzHoldDoneRef.current &&
              (kd.buzzHoldUntil
                ? now < kd.buzzHoldUntil
                : (now - kdBuzzedAtRef.current) / 1000 < 0.5);
            if (holdActive) {
              return {
                camAngle: 10,
                transitionMode: "CUT",
                isOverlayHidden: false,
                pushInProgress: 0,
              };
            }
            kdBuzzHoldDoneRef.current = true;
            return {
              camAngle: getCameraForSeat(kd.buzzedSeat, activeCount),
              transitionMode: "CUT",
              isOverlayHidden: false,
              pushInProgress: 0.20,
            };
          } else {
            lastKdBuzzedSeatRef.current = null;
            kdBuzzedAtRef.current = 0;
            kdBuzzHoldDoneRef.current = false;
            return {
              camAngle: 10,
              transitionMode: "CUT",
              isOverlayHidden: false,
              pushInProgress: 0,
            };
          }
        }
      }

      // 3.6. R4 — Khi nhấn Kết thúc lượt (lượt riêng O13–O21, Khởi Động Riêng O24+):
      // Lượt Riêng (isSolo):
      // - 0.0s -> 1.5s: Zoom cinematic 0.75x → 1.25x (CAM 18) ở bục thí sinh trong 1.5s đầu
      // - 1.5s -> 1.75s: CUT ngay về cảnh toàn bộ bục thí sinh (CAM 10)
      // - >= 1.75s: Dốc mượt (MORPH) từ CAM 10 về toàn cảnh trường quay (CAM 1)
      // Lượt Chung: Giữ toàn cảnh bục thí sinh CAM 10 rồi CUT CAM 1.
      if (kd.phase === "segmentDone") {
        const segDoneElapsed = Math.max(0, (now - phaseEnteredAtRef.current) / 1000);
        if (isSolo) {
          if (segDoneElapsed < 1.5) {
            const t = Math.min(1.0, segDoneElapsed / 1.5);
            const pushIn = t * t * (3 - 2 * t); // smoothstep 0 -> 1.0 (0.75x -> 1.25x) in 1.5s
            return {
              camAngle: 18, // Preset 18: wide_with_podium (0.75x -> 1.25x showing contestant + podium scoreboard)
              transitionMode: "CUT",
              isOverlayHidden: true, // Hide 2D overlays immediately at t=0 of CAM 18 cut (0ms sync with camera)
              pushInProgress: pushIn,
            };
          }
          if (segDoneElapsed < 1.75) {
            return {
              camAngle: 10, // Cắt ngay về toàn bộ bục thí sinh
              transitionMode: "CUT",
              isOverlayHidden: false,
              pushInProgress: 0,
            };
          }
          return {
            camAngle: 1, // Dốc mượt từ toàn bộ bục thí sinh (CAM 10) về toàn cảnh trường quay (CAM 1)
            transitionMode: "MORPH",
            isOverlayHidden: false,
            pushInProgress: 0,
          };
        } else {
          // O22 / O23 các lượt giữa (không phải lượt cuối): quay/lia camera vòng cung liên tục từ thí sinh 1 -> hết (CAM 18, ẩn đồ hoạ, không zoom từng người) rồi CAM 10 -> MORPH CAM 1
          const totalSegs = kd.segments?.length ?? 1;
          const isNonFinalMultiTurn = totalSegs > 1 && kd.segIdx < totalSegs - 1;
          if (isNonFinalMultiTurn) {
            const perSeatDur = 0.85;
            const sweepTotal = activeCount * perSeatDur;
            if (segDoneElapsed < sweepTotal) {
              const sweepProg = Math.max(0, Math.min(1, segDoneElapsed / sweepTotal));
              return {
                camAngle: 18,
                activeSeat: 0,
                sweepProgress: sweepProg,
                transitionMode: "MORPH",
                isOverlayHidden: true,
                pushInProgress: 0,
              };
            }
            if (segDoneElapsed < sweepTotal + 0.35) {
              return {
                camAngle: 10,
                transitionMode: "CUT",
                isOverlayHidden: true,
                pushInProgress: 0,
              };
            }
            return {
              camAngle: 1,
              transitionMode: "MORPH",
              isOverlayHidden: false,
              pushInProgress: 0,
            };
          }
          // Lượt Chung cuối (hoặc 1 lượt O24+): giữ toàn cảnh bục thí sinh ngắn (< 0.8s) rồi MORPH mượt về CAM 1
          if (segDoneElapsed < 0.8) {
            return {
              camAngle: 10,
              transitionMode: "CUT",
              isOverlayHidden: false,
              pushInProgress: 0,
            };
          }
          return {
            camAngle: 1,
            transitionMode: "MORPH",
            isOverlayHidden: false,
            pushInProgress: 0,
          };
        }
        return {
          camAngle: 1,
          transitionMode: "MORPH",
          isOverlayHidden: false,
          pushInProgress: 0,
        };
      }

      if (isSolo) {
        return {
          camAngle: targetContestantCam,
          transitionMode: "CUT",
          isOverlayHidden: false,
          pushInProgress: 0,
        };
      }

      return {
        camAngle: 10,
        transitionMode: "CUT",
        isOverlayHidden: false,
        pushInProgress: 0,
      };
    }

    // ── 4. VƯỢT CHƯỚNG NGẠI VẬT (VCNV) ───────────────────────────────────────
    if (round === "vcnv" && state.vcnv) {
      const v = state.vcnv;

      // If someone rang the obstacle bell:
      // USER REQUIREMENT: Hệ thống luôn ưu tiên đưa code xử lý tín hiệu đỏ bục lên trước việc hiện tín hiệu lên đồ hoạ.
      // Giữ CAM 10 toàn cảnh bục trong 0.8s để khán giả quan sát bục sáng đỏ rực trước khi CUT sang cận cảnh thí sinh.
      if (v.bells && v.bells.length > 0) {
        const fastestSeat = v.bells[0].seat;
        if (fastestSeat >= 0 && fastestSeat < activeCount) {
          if (lastVcnvBuzzedSeatRef.current !== fastestSeat) {
            lastVcnvBuzzedSeatRef.current = fastestSeat;
            vcnvBuzzedAtRef.current = now;
          }
          const elapsed = (now - vcnvBuzzedAtRef.current) / 1000;
          if (elapsed < 1.0) {
            return {
              camAngle: 10,
              transitionMode: "CUT",
              isOverlayHidden: false,
              pushInProgress: 0.1,
            };
          }
          return {
            camAngle: getCameraForSeat(fastestSeat, activeCount),
            transitionMode: "CUT",
            isOverlayHidden: false,
            pushInProgress: 0.2,
          };
        }
      } else {
        lastVcnvBuzzedSeatRef.current = null;
        vcnvBuzzedAtRef.current = 0;
      }

      // Camera VCNV: Divide 15s evenly so each shot gets >= 3.0s–7.5s dwell and ZERO <2s tail sliver cut at 14s
      const startedAt = v.timer?.startedAt;
      const isTimerRunning = startedAt != null;
      const elapsed = startedAt ? Math.max(0, (now - startedAt) / 1000) : 0;

      if (isTimerRunning && elapsed <= 15.0) {
        const cycleSeat = evaluateVcnvTimerSeat(elapsed, activeCount);
        return {
          camAngle: getCameraForSeat(cycleSeat, activeCount),
          transitionMode: "CUT",
          isOverlayHidden: false,
          pushInProgress: 0.1,
        };
      }

      if (v.phase === "selecting") {
        return {
          camAngle: 3, // Bục MC
          transitionMode: "CUT",
          isOverlayHidden: false,
          pushInProgress: 0,
        };
      }

      return {
        camAngle: 10, // Toàn cảnh
        transitionMode: "CUT",
        isOverlayHidden: false,
        pushInProgress: 0,
      };
    }

    // ── 5. TĂNG TỐC ──────────────────────────────────────────────────────────
    if (round === "tangToc") {
      // USER REQUIREMENT: "Tăng tốc: Chủ yếu hiện nội dung câu hỏi full màn hình và đáp án, nên không có tự chuyển cảnh"
      return {
        camAngle: 1, // Toàn cảnh
        transitionMode: "CUT",
        isOverlayHidden: false,
        pushInProgress: 0,
      };
    }

    // ── 6. VỀ ĐÍCH ───────────────────────────────────────────────────────────
    if (round === "veDich" && state.veDich) {
      const speakingSeatRaw =
        typeof window !== "undefined" ? (window as any).__olympiaSpeakingSeat : null;
      const rawSpeakingSeat = typeof speakingSeatRaw === "number" ? speakingSeatRaw : null;
      // Smooth brief <= 480ms inter-sentence gaps so CAM 17 <-> CAM 3 never jitters on TTS boundaries
      if (rawSpeakingSeat !== null) {
        vdSpeakGraceRef.current.seat = rawSpeakingSeat;
        vdSpeakGraceRef.current.seatUntil = now + 480;
      }
      const speakingSeat =
        rawSpeakingSeat !== null
          ? rawSpeakingSeat
          : now < vdSpeakGraceRef.current.seatUntil
          ? vdSpeakGraceRef.current.seat
          : null;
      if (ttsStateRef.current.speaking) {
        vdSpeakGraceRef.current.mcUntil = now + 480;
      }
      const isMcSpeakingStable =
        ttsStateRef.current.speaking || now < vdSpeakGraceRef.current.mcUntil;

      const vd = state.veDich;
      const stealQKey = `${vd.turnIdx}:${vd.qIdx}:${vd.steal?.buzzedSeat ?? "none"}`;
      if (vd.phase !== "stealing" || vd.steal?.buzzedSeat == null) {
        vdStealerSpokenRef.current = { qKey: stealQKey, active: false, done: false };
      } else {
        if (vdStealerSpokenRef.current.qKey !== stealQKey) {
          vdStealerSpokenRef.current = { qKey: stealQKey, active: false, done: false };
        }
        if (speakingSeat === vd.steal.buzzedSeat) {
          vdStealerSpokenRef.current.active = true;
        } else if (vdStealerSpokenRef.current.active && speakingSeat !== vd.steal.buzzedSeat) {
          vdStealerSpokenRef.current.done = true;
        }
      }
      const nextCam = evaluateVeDichCameraState(
        state.veDich,
        now,
        phaseEnteredAtRef.current,
        vdOnStageEnteredAtRef.current,
        activeCount,
        lastVdBuzzedSeatRef,
        vdBuzzedAtRef,
        vdBuzzHoldDoneRef,
        {
          speakingSeat,
          isMcSpeaking: isMcSpeakingStable,
          ttsSegment: ttsStateRef.current.segment,
          stealerSpokenDone: vdStealerSpokenRef.current.done,
        }
      );
      const vdDwellKey = `${vd.turnIdx}:${vd.qIdx}:${vd.phase}:${vd.steal?.buzzedSeat ?? "none"}`;
      if (vdCutDwellRef.current.qKey !== vdDwellKey) {
        vdCutDwellRef.current = {
          qKey: vdDwellKey,
          camAngle: nextCam.camAngle,
          isOverlayHidden: nextCam.isOverlayHidden,
          at: now,
        };
        return nextCam;
      }
      const isLiveSpeechCut =
        speakingSeat !== null ||
        (vd.phase === "stealing" && vdStealerSpokenRef.current.done && nextCam.camAngle === 3);
      const thinkingExpired =
        vd.phase === "thinking" &&
        vd.current?.q?.type !== "practice" &&
        vd.timer?.startedAt == null &&
        (vd.timer?.remainingMs ?? 1) <= 0;
      const seatDoneElapsed =
        vd.phase === "seatDone" ? Math.max(0, (now - phaseEnteredAtRef.current) / 1000) : 0;
      const resultElapsed =
        vd.phase === "result" ? Math.max(0, (now - phaseEnteredAtRef.current) / 1000) : 0;
      const bypassDwell =
        thinkingExpired ||
        (vd.phase === "seatDone" && seatDoneElapsed >= 0.48) ||
        (vd.phase === "result" && resultElapsed >= 3.2 && nextCam.camAngle === 3);
      const minDwellMs = isLiveSpeechCut ? 250 : 1100;
      if (
        !bypassDwell &&
        (nextCam.camAngle !== vdCutDwellRef.current.camAngle ||
          nextCam.isOverlayHidden !== vdCutDwellRef.current.isOverlayHidden) &&
        now - vdCutDwellRef.current.at < minDwellMs
      ) {
        return {
          ...nextCam,
          camAngle: vdCutDwellRef.current.camAngle,
          isOverlayHidden: vdCutDwellRef.current.isOverlayHidden,
        };
      }
      if (
        nextCam.camAngle !== vdCutDwellRef.current.camAngle ||
        nextCam.isOverlayHidden !== vdCutDwellRef.current.isOverlayHidden
      ) {
        vdCutDwellRef.current = {
          qKey: vdDwellKey,
          camAngle: nextCam.camAngle,
          isOverlayHidden: nextCam.isOverlayHidden,
          at: now,
        };
      }
      return nextCam;
    }

    // ── 7. CÂU HỎI PHỤ ───────────────────────────────────────────────────────
    // Strict fixed-shot CUT-only direction (zero MC rotation):
    // 1. Pre-confirm / idle before Q1 / result without winner (MC reads answer) -> Fixed MC cam (CAM 3)
    // 2. Question active awaiting buzz OR Draw Lots -> Deep zoomed tied-podiums group shot (CAM 31, crops out unused podiums)
    // 3. Contestant buzzed / winner close-up -> 0ms instant CUT straight to individual close-up (CAM 5..8 mapped via seatToPodium)
    if (round === "cauHoiPhu" && state.cauHoiPhu) {
      const chp = state.cauHoiPhu;
      const chpMap = getChpPodiumMapping(state, activeCount);
      const useTightChpCam = chpMap.active || Boolean(chp.seatsConfirmed);
      if (chp.phase === "drawLots") {
        lastChpBuzzedSeatRef.current = null;
        chpBuzzedAtRef.current = 0;
        return {
          camAngle: useTightChpCam ? 31 : 2,
          transitionMode: "CUT",
          isOverlayHidden: false,
          pushInProgress: 0,
        };
      }
      const focusSeat = chp.buzzedSeat ?? chp.winner;
      if (focusSeat != null && focusSeat >= 0 && focusSeat < activeCount) {
        if (lastChpBuzzedSeatRef.current !== focusSeat) {
          lastChpBuzzedSeatRef.current = focusSeat;
          chpBuzzedAtRef.current = now;
        }
        const targetPodium = chpMap.active
          ? (chpMap.seatToPodium[focusSeat] ?? focusSeat)
          : focusSeat;
        return {
          camAngle: getCameraForSeat(targetPodium, activeCount),
          transitionMode: "CUT",
          isOverlayHidden: false,
          pushInProgress: 0,
        };
      } else {
        lastChpBuzzedSeatRef.current = null;
        chpBuzzedAtRef.current = 0;
      }
      if (chp.phase === "idle" || (chp.phase === "result" && chp.winner == null)) {
        return {
          camAngle: chp.seatsConfirmed && chp.phase === "idle" && chp.qIdx >= 0 ? (useTightChpCam ? 31 : 2) : 3,
          transitionMode: "CUT",
          isOverlayHidden: false,
          pushInProgress: 0,
        };
      }
      return {
        camAngle: useTightChpCam ? 31 : 2,
        transitionMode: "CUT",
        isOverlayHidden: false,
        pushInProgress: 0,
      };
    }

    return defaultState;
  }, [
    state,
    state?.banner,
    state?.stage,
    state?.currentRound,
    state?.seats?.length,
    state?.studioCameraManual,
    state?.studioCamera,
    state?.showStageGraphics,
    state?.introTimer,
    state?.entranceState?.active,
    state?.entranceState?.currentSeatIdx,
    state?.entranceState?.seatStartedAt,
    state?.summaryState?.active,
    state?.summaryState?.currentIndex,
    state?.summaryState?.isFullscreen,
    state?.summaryState?.mode,
    state?.summaryMode,
    state?.overlayMode,
    state?.summaryState?.focusTarget,
    state?.awardsState?.active,
    state?.awardsState?.cameraMode,
    state?.awardsState?.activeTier,
    state?.khoiDong?.started,
    state?.khoiDong?.questionRevealed,
    state?.khoiDong?.startCooldownUntil,
    state?.khoiDong?.phase,
    state?.khoiDong?.buzzedSeat,
    state?.khoiDong?.lastVerdict,
    state?.khoiDong?.segIdx,
    state?.khoiDong?.qIdx,
    state?.khoiDong?.timer?.startedAt,
    state?.vcnv?.phase,
    state?.vcnv?.currentRow,
    state?.vcnv?.timer?.startedAt,
    state?.vcnv?.bells,
    state?.veDich?.phase,
    state?.veDich?.turnIdx,
    state?.veDich?.qIdx,
    state?.veDich?.onStage,
    state?.veDich?.onStageAt,
    state?.veDich?.packageReadyAt,
    state?.veDich?.hopeStarActive,
    state?.veDich?.timer?.startedAt,
    state?.veDich?.timer?.remainingMs,
    state?.veDich?.steal?.buzzedSeat,
    state?.cauHoiPhu?.buzzedSeat,
    tick,
  ]);

  return useMemo(() => ({
    ...baseCameraState,
    qIdx: state?.khoiDong?.qIdx ?? -1,
    questionRevealed: Boolean(state?.khoiDong?.questionRevealed),
  }), [baseCameraState, state?.khoiDong?.qIdx, state?.khoiDong?.questionRevealed]);
}
