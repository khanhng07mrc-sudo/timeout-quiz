import type { OlympiaState } from "./types";
import { canStartScoreSummary } from "./types";
import { normalizeAnswer } from "./engine";
import { getExpectedContestantIntroDurationSec } from "./contestant-audio-extender";

export interface AutoHostStep {
  /** Unique idempotency key for this state snapshot so we never fire twice */
  key: string;
  /** Host action type to emit via socket */
  actionType: string;
  /** Optional payload for the host action */
  payload?: Record<string, unknown>;
  /** Dynamic rhythm-driven pacing delay in ms before dispatching */
  delayMs: number;
  /** Hard minimum delay floor in ms (prevents human-like jitter from cutting 3D camera choreography short) */
  minDelayMs?: number;
  /** Human-readable status text shown in the Sandbox Auto-Host pill */
  statusText: string;
  /** Optional round key to mark summary completed once this action fires */
  markSummaryRound?: string;
}

export interface AutoHostEvaluation {
  step: AutoHostStep | null;
  /** Short live status label even when paused waiting for Human/Timer */
  statusLabel: string;
  waitingForHuman: boolean;
}

/**
 * Computes a natural reading/speaking rhythm delay based on actual text length
 * and whether MC TTS is enabled (no fixed robotic delays!).
 */
export function estimateReadingMs(
  text: string | null | undefined,
  ttsEnabled: boolean
): number {
  const clean = String(text ?? "").trim();
  if (!clean) return ttsEnabled ? 1300 : 900;
  const words = clean.split(/\s+/).filter(Boolean).length;
  const perWord = ttsEnabled ? 230 : 95;
  const base = ttsEnabled ? 950 : 700;
  return Math.round(
    Math.max(950, Math.min(ttsEnabled ? 9500 : 4200, base + words * perWord))
  );
}

function isTimerRunning(t?: { startedAt: number | null; remainingMs: number } | null): boolean {
  return Boolean(t && t.startedAt != null && t.remainingMs > 0);
}

function isTimerExpired(
  t: { startedAt: number | null; remainingMs: number; totalMs: number; finishedAt?: number | null } | null | undefined,
  now: number
): boolean {
  if (!t) return false;
  if (t.finishedAt != null) return true;
  if (t.startedAt != null) {
    return t.remainingMs - (now - t.startedAt) <= 100;
  }
  return t.remainingMs <= 100 && t.totalMs > 0;
}

function getTimerElapsedMs(
  t: { startedAt: number | null; remainingMs: number; totalMs: number } | null | undefined,
  now: number
): number {
  if (!t) return 0;
  if (t.startedAt != null) {
    return Math.max(0, t.totalMs - (t.remainingMs - (now - t.startedAt)));
  }
  return Math.max(0, t.totalMs - t.remainingMs);
}

function hasTopTie(state: OlympiaState): boolean {
  if (!state.seats || state.seats.length < 2) return false;
  const maxScore = Math.max(...state.seats.map((s) => s.score));
  return state.seats.filter((s) => s.score === maxScore).length >= 2;
}

/**
 * Pure, deterministic, seat-aware & rhythm-driven Auto-Host planner covering the ENTIRE VTV3 match:
 * 1. Lobby -> game:start (once) -> 12s MC Opening Duo -> entrance:start -> entranceCompleted -> round:force(R1)
 * 2. Round Banner & MC lead-in breather (never cuts off intro!)
 * 3. All 5 Rounds with dynamic text-based delays & strict Olympia timers (5s/3s KĐ, VCNV revealTile, TT/VD explanations)
 * 4. End-of-round Score Summary (summary:start -> summary:next... -> summary:stop) -> round:next
 * 5. Post-match Summary -> Câu Hỏi Phụ (if tied) -> 3D Awards Ceremony (awards:start -> third -> second -> champion)
 */
export function planNextAutoHostAction(
  state: OlympiaState,
  botSeatIds: Set<number>,
  now = Date.now(),
  completedSummaryRounds: Set<string> = new Set()
): AutoHostEvaluation {
  const ttsEnabled = Boolean(state.ttsSettings?.enabled);

  // ── 0. LOBBY -> START SHOW (Exits lobby ONCE so DisplayScreen plays authentic 2-MC Opening Duo) ──
  if (state.stage === "lobby") {
    const activeCount = state.seats.filter((s) => s.name && s.approved !== false).length;
    if (activeCount < 2) {
      return {
        step: null,
        statusLabel: "Cần tối thiểu 2 thí sinh để bắt đầu chương trình",
        waitingForHuman: false,
      };
    }
    return {
      step: {
        key: "ah:lobby:gameStart",
        actionType: "game:start",
        delayMs: 1500,
        statusText: "Bắt đầu chương trình & kích hoạt 2 MC chào mở màn",
      },
      statusLabel: "Chuẩn bị bắt đầu chương trình...",
      waitingForHuman: false,
    };
  }

  if (state.stage !== "playing" && !state.awardsState?.active) {
    return { step: null, statusLabel: "Trận đấu đã kết thúc", waitingForHuman: false };
  }

  // ── 0B. OPENING CEREMONY (stage === "playing" && introStandby === true) ───
  if (state.introStandby) {
    if (!state.entranceCompleted && !state.entranceState?.active) {
      const elapsedIntroMs = getTimerElapsedMs(state.introTimer, now);
      if (elapsedIntroMs < 12000) {
        const remainSec = Math.max(1, Math.ceil((12000 - elapsedIntroMs) / 1000));
        return {
          step: null,
          statusLabel: `2 MC đang chào mở màn (còn ~${remainSec}s trước khi chào sân)...`,
          waitingForHuman: false,
        };
      }
      return {
        step: {
          key: "ah:ceremony:entrance",
          actionType: "entrance:start",
          delayMs: 1200,
          statusText: "Mời các thí sinh chào sân bước xuống bục",
        },
        statusLabel: "Đợi MC chào xong rồi mời thí sinh chào sân...",
        waitingForHuman: false,
      };
    }

    if (state.entranceState?.active) {
      const idx = (state.entranceState.currentSeatIdx ?? 0) + 1;
      const total = state.seats.length;
      return {
        step: null,
        statusLabel: `Đang chào sân thí sinh (${idx}/${total})...`,
        waitingForHuman: false,
      };
    }

    if (state.entranceCompleted && !state.entranceState?.active) {
      if (state.lastEntranceStartedAt != null) {
        const expectedIntroMs = Math.round(
          getExpectedContestantIntroDurationSec(Math.max(1, state.seats.length)) * 1000
        );
        const rawElapsedMs = now - state.lastEntranceStartedAt;
        // Guard against severe client/server clock skew while waiting accurately when clocks align
        if (rawElapsedMs >= -5000 && rawElapsedMs < expectedIntroMs) {
          const remainSec = Math.max(1, Math.ceil((expectedIntroMs - Math.max(0, rawElapsedMs)) / 1000));
          return {
            step: null,
            statusLabel: `Đang phát trọn vẹn nhạc giới thiệu thí sinh (còn ~${remainSec}s)...`,
            waitingForHuman: false,
          };
        }
      }
      const firstRound = state.rounds?.[0] ?? "khoiDong";
      return {
        step: {
          key: `ah:ceremony:beginRound:${firstRound}`,
          actionType: "round:force",
          payload: { round: firstRound },
          delayMs: state.lastEntranceStartedAt != null ? (ttsEnabled ? 1800 : 900) : (ttsEnabled ? 4200 : 2400),
          statusText: "Chạy Intro vòng thi đầu tiên",
        },
        statusLabel: "Đợi MC giới thiệu xong hẳn trước khi chạy Intro vòng 1...",
        waitingForHuman: false,
      };
    }

    return { step: null, statusLabel: "Đang chạy lễ nghi mở màn...", waitingForHuman: false };
  }

  // ── 0C. ACTIVE SCORE SUMMARY ORCHESTRATION (summary:next -> summary:stop) ─
  if (state.summaryState?.active) {
    const sum = state.summaryState;
    const totalRanked = sum.orderedSeats?.length ?? state.seats.length;
    const curIdx = sum.currentIndex ?? -1;
    const summaryRoundKey = `${state.currentRound ?? "match"}:${state.roundIdx}`;

    if (curIdx < totalRanked - 1) {
      return {
        step: {
          key: `ah:summary:next:${summaryRoundKey}:${curIdx}`,
          actionType: "summary:next",
          delayMs: curIdx < 0 ? 2200 : ttsEnabled ? 3400 : 2400,
          statusText: `Tổng kết điểm (${Math.max(1, curIdx + 2)}/${totalRanked})`,
        },
        statusLabel: `Đang tổng kết điểm (${Math.max(0, curIdx + 1)}/${totalRanked})...`,
        waitingForHuman: false,
      };
    }

    return {
      step: {
        key: `ah:summary:stop:${summaryRoundKey}`,
        actionType: "summary:stop",
        delayMs: sum.isPostMatch ? (ttsEnabled ? 1900 : 1100) : (ttsEnabled ? 3800 : 2600),
        minDelayMs: sum.isPostMatch ? 950 : undefined,
        statusText: sum.isPostMatch
          ? "Chuyển nhanh sang Bục Trao Giải Quán quân"
          : "Hoàn tất Tổng kết điểm",
        markSummaryRound: summaryRoundKey,
      },
      statusLabel: sum.isPostMatch
        ? "Chốt bảng điểm Quán quân — chuẩn bị lên bục trao giải..."
        : "Hoàn tất bảng tổng kết điểm...",
      waitingForHuman: false,
    };
  }

  // ── 0D. ACTIVE 3D AWARDS CEREMONY ORCHESTRATION ───────────────────────────
  if (state.awardsState?.active) {
    const aw = state.awardsState;
    if (!aw.revealedTiers?.includes("third")) {
      return {
        step: {
          key: "ah:awards:third",
          actionType: "awards:callTier",
          payload: { tier: "third" },
          delayMs: 3200,
          statusText: "Lễ Trao Giải: Gọi Giải Ba",
        },
        statusLabel: "Lễ Trao Giải — Chuẩn bị gọi Giải Ba...",
        waitingForHuman: false,
      };
    }
    if (!aw.revealedTiers?.includes("second")) {
      return {
        step: {
          key: "ah:awards:second",
          actionType: "awards:callTier",
          payload: { tier: "second" },
          delayMs: 4200,
          statusText: "Lễ Trao Giải: Gọi Giải Nhì",
        },
        statusLabel: "Lễ Trao Giải — Chuẩn bị gọi Giải Nhì...",
        waitingForHuman: false,
      };
    }
    if (!aw.revealedTiers?.includes("first")) {
      return {
        step: {
          key: "ah:awards:first",
          actionType: "awards:callTier",
          payload: { tier: "first" },
          delayMs: 4500,
          statusText: "Lễ Trao Giải: Vinh danh Quán quân & Trao Vòng Nguyệt Quế",
        },
        statusLabel: "Lễ Trao Giải — Chuẩn bị trao Vòng Nguyệt Quế...",
        waitingForHuman: false,
      };
    }
    return {
      step: null,
      statusLabel: "🏆 Đã hoàn tất Lễ Trao Giải!",
      waitingForHuman: false,
    };
  }

  // Never jump ahead while a Round Banner is active
  if (state.banner) {
    return { step: null, statusLabel: "Đang chạy Intro vòng thi...", waitingForHuman: false };
  }

  // Post-banner MC lead-in breather so round never starts abruptly or interrupts 3.0s post-intro orbit
  // Note: Câu Hỏi Phụ has no intro video — use a crisp 1.1s MC lead-in when unconfirmed, or 0ms once seats are confirmed / active.
  if (state.roundIntroDoneAt) {
    const isChpActiveOrConfirmed =
      state.currentRound === "cauHoiPhu" &&
      Boolean(
        !ttsEnabled ||
          state.cauHoiPhu?.seatsConfirmed ||
          (state.cauHoiPhu?.phase && state.cauHoiPhu.phase !== "idle")
      );
    const introBreatherMs = state.currentRound === "cauHoiPhu" ? 1100 : 3100;
    if (!isChpActiveOrConfirmed && now - state.roundIntroDoneAt < introBreatherMs) {
      return {
        step: null,
        statusLabel: "MC đang dẫn dắt vào vòng thi...",
        waitingForHuman: false,
      };
    }
  }

  const seatName = (id: number) => state.seats[id]?.name || `TS${id + 1}`;
  const activeSeatIds = state.seats.map((s) => s.id);
  const round = state.currentRound;
  const summaryRoundKey = `${round ?? "match"}:${state.roundIdx}`;

  // Helper: End-of-round transition -> If final round ends in a 1st-place tie, jump straight to Câu Hỏi Phụ!
  // Otherwise, wait for MC closing speech -> Score Summary -> Next Round or 3D Awards!
  const planEndOfRoundTransition = (roundLabel: string): AutoHostEvaluation => {
    const curPos = round && state.rounds ? state.rounds.indexOf(round) : state.roundIdx;
    const hasMoreScheduledRounds = curPos >= 0 && curPos + 1 < (state.rounds?.length ?? 0);

    // Tied for 1st after final regular round (e.g. Về Đích): NEVER summarize first & NEVER use round:next (which can jump to VCNV).
    // Immediately force-enter Câu Hỏi Phụ; post-match summary & awards will run after Câu Hỏi Phụ finishes!
    if (!hasMoreScheduledRounds && round !== "cauHoiPhu" && hasTopTie(state)) {
      return {
        step: {
          key: `ah:round:chp:${summaryRoundKey}`,
          actionType: "round:force",
          payload: { round: "cauHoiPhu" },
          delayMs: ttsEnabled ? 4200 : 2200,
          minDelayMs: ttsEnabled ? 3400 : 1600,
          statusText: "Bằng điểm dẫn đầu — Chuyển ngay sang vòng Câu Hỏi Phụ",
        },
        statusLabel: "Có thí sinh đồng dẫn đầu — Chuyển sang Câu Hỏi Phụ...",
        waitingForHuman: false,
      };
    }

    const alreadyCompletedSummary =
      completedSummaryRounds.has(summaryRoundKey) ||
      Boolean(state.summaryCompletedRounds?.includes(summaryRoundKey));
    if (!alreadyCompletedSummary && canStartScoreSummary(state)) {
      const summaryDelayMs =
        round === "vcnv"
          ? ttsEnabled
            ? 6500
            : 2400
          : round === "khoiDong"
          ? ttsEnabled
            ? 4600
            : 4400
          : round === "cauHoiPhu" || round === "veDich"
          ? ttsEnabled
            ? 4400
            : 2200
          : ttsEnabled
          ? 3200
          : 2200;
      const summaryMinDelayMs =
        round === "vcnv"
          ? ttsEnabled
            ? 5800
            : 2200
          : round === "khoiDong"
          ? 4200
          : round === "cauHoiPhu" || round === "veDich"
          ? ttsEnabled
            ? 3600
            : 1800
          : undefined;
      return {
        step: {
          key: `ah:summary:start:${summaryRoundKey}`,
          actionType: "summary:start",
          delayMs: summaryDelayMs,
          minDelayMs: summaryMinDelayMs,
          statusText: `Mở Tổng kết điểm sau vòng ${roundLabel}`,
        },
        statusLabel: `Đợi MC đọc xong rồi tổng kết điểm sau ${roundLabel}...`,
        waitingForHuman: false,
      };
    }

    if (hasMoreScheduledRounds) {
      const nextRoundId = state.rounds[curPos + 1];
      return {
        step: {
          key: `ah:round:next:${summaryRoundKey}:${nextRoundId}`,
          actionType: "round:force",
          payload: { round: nextRoundId },
          delayMs: 2200,
          statusText: "Chuyển sang vòng thi tiếp theo",
        },
        statusLabel: "Chuyển sang vòng thi kế tiếp...",
        waitingForHuman: false,
      };
    }

    return {
      step: {
        key: `ah:awards:start:${summaryRoundKey}`,
        actionType: "awards:start",
        delayMs: 350,
        minDelayMs: 250,
        statusText: "Mở Lễ Trao Giải Thưởng 3D",
      },
      statusLabel: "Tiến vào Bục Trao Giải Quán quân...",
      waitingForHuman: false,
    };
  };

  // ── 1. KHỞI ĐỘNG ──────────────────────────────────────────────────────────
  if (round === "khoiDong" && state.khoiDong) {
    const kd = state.khoiDong;
    const seg = kd.segments[kd.segIdx];
    if (!seg) {
      return planEndOfRoundTransition("Khởi Động");
    }

    // Always evaluate segmentDone BEFORE !kd.started so finished segments advance or trigger round:finish
    if (kd.phase === "segmentDone") {
      if (kd.segIdx + 1 < kd.segments.length) {
        // Align next-segment transition with 3D segmentDone camera choreography:
        // - Solo: 1.5s CAM 18 zoom + 0.25s CAM 10 + 2.8s MORPH CAM 1 (~4.55s)
        // - Shared non-final multi-turn (O22/O23): N * 0.85s CAM 18 arc pan + 0.35s CAM 10 + 2.8s MORPH CAM 1
        const isSharedMulti = seg.kind !== "solo" && kd.segments.length > 1;
        const minSegDoneWaitMs = isSharedMulti
          ? Math.max(6200, state.seats.length * 850 + 2800)
          : 4600;
        return {
          step: {
            key: `ah:kd:nextSeg:${kd.segIdx}`,
            actionType: "kd:selectSegment",
            payload: { segIdx: kd.segIdx + 1 },
            delayMs: Math.max(minSegDoneWaitMs, ttsEnabled ? 4800 : 4600),
            minDelayMs: minSegDoneWaitMs,
            statusText: `Chuyển sang ${kd.segments[kd.segIdx + 1].label}`,
          },
          statusLabel: "MC dẫn chuyển lượt Khởi Động kế tiếp...",
          waitingForHuman: false,
        };
      }
      // Mark khoiDong round done first so canStartScoreSummary unlocks automatically!
      if (state.roundStatus?.khoiDong !== "done") {
        return {
          step: {
            key: "ah:kd:finishRound",
            actionType: "round:finish",
            delayMs: 4400,
            minDelayMs: 4200,
            statusText: "Chốt vòng Khởi Động để Tổng kết điểm",
          },
          statusLabel: "Hoàn tất Khởi Động — Chuẩn bị Tổng kết điểm...",
          waitingForHuman: false,
        };
      }
      return planEndOfRoundTransition("Khởi Động");
    }

    if (!kd.started || kd.phase === "intro" || kd.phase === "idle") {
      if (!kd.started) {
        return {
          step: {
            key: `ah:kd:start:${kd.segIdx}`,
            actionType: "kd:start",
            delayMs: ttsEnabled ? 2000 : 1200,
            statusText: `Mở lượt ${seg.label}`,
          },
          statusLabel: `MC dẫn vào ${seg.label}...`,
          waitingForHuman: false,
        };
      }
      return {
        step: {
          key: `ah:kd:next:idle:${kd.segIdx}:${kd.qIdx}`,
          actionType: "kd:next",
          delayMs: 2200,
          statusText: "Mở câu hỏi Khởi Động",
        },
        statusLabel: "Đang mở câu hỏi Khởi Động...",
        waitingForHuman: false,
      };
    }

    if (kd.phase === "question" && !kd.questionRevealed) {
      // Wait for BOTH the 3.5s CAM 14 laurel floor sweep AND (if solo) the 2.5s CAM 10 -> CAM 5..8 curved orbit!
      // Guard against client-vs-server clock skew: if server kdIntroTimer is still active, enforce >= 3600ms base wait.
      const orbitOffsetMs = seg.kind === "solo" ? 2650 : 1200;
      const waitCooldown = kd.startCooldownUntil ? Math.max(0, kd.startCooldownUntil + orbitOffsetMs - now) : 0;
      const introActiveFloor = state.kdIntroTimer ? 3600 + orbitOffsetMs : 0;
      const minRevealWaitMs = Math.max(
        seg.kind === "solo" ? 2700 : 2000,
        waitCooldown,
        introActiveFloor
      );
      return {
        step: {
          key: `ah:kd:reveal:${kd.segIdx}:${kd.qIdx}`,
          actionType: "kd:next",
          delayMs: minRevealWaitMs,
          minDelayMs: minRevealWaitMs,
          statusText: "Nghỉ ngắn — Mở câu hỏi tiếp theo",
        },
        statusLabel: "Chuẩn bị câu hỏi Khởi Động...",
        waitingForHuman: false,
      };
    }

    // Global 60s timer expired (O13-O22):
    // - O13-O21 solo: NEVER mark Human contestant wrong automatically on 60s expiry;
    //   for Bots, give breathing room for any final word before defaulting unanswered/late question to kd:wrong.
    // - O22 shared: finish turn smoothly after any buzzed contestant is graded & gong finishes.
    if (kd.phase === "question" && kd.globalTimer && isTimerExpired(kd.globalTimer, now)) {
      const isO13Solo = seg.kind === "solo" && /^O(1[3-9]|2[01])$/.test(state.rulesetId);
      const qAlreadyGraded = Boolean(
        kd.current?.q &&
          state.transcript?.some(
            (e) =>
              e.round === "khoiDong" &&
              e.entryKind === "question" &&
              e.questionText === kd.current?.q
          )
      );
      if (isO13Solo && !qAlreadyGraded) {
        const segSeatIsBot = typeof seg.seat === "number" && botSeatIds.has(seg.seat);
        if (!segSeatIsBot) {
          return {
            step: null,
            statusLabel: `Hết 60s — Chờ Host chốt câu cuối của ${seatName(seg.seat ?? 0)} / Kết thúc lượt`,
            waitingForHuman: true,
          };
        }
        return {
          step: {
            key: `ah:kd:globalTimeoutWrong:${kd.segIdx}:${kd.qIdx}`,
            actionType: "kd:wrong",
            delayMs: 3600,
            minDelayMs: 3200,
            statusText: "Hết 60s — Đợi dứt câu rồi tính sai mặc định",
          },
          statusLabel: "Hết 60s — Đợi thí sinh nói xong trước khi chốt...",
          waitingForHuman: false,
        };
      }
      if (kd.buzzedSeat != null) {
        if (isTimerExpired(kd.timer, now)) {
          return {
            step: {
              key: `ah:kd:buzzTimeout:${kd.segIdx}:${kd.qIdx}:${kd.buzzedSeat}`,
              actionType: "kd:wrong",
              delayMs: 800,
              minDelayMs: 650,
              statusText: "Hết giờ trả lời sau chuông — Tính sai",
            },
            statusLabel: "Hết giờ trả lời sau khi bấm chuông...",
            waitingForHuman: false,
          };
        }
        return {
          step: null,
          statusLabel: "Hết giờ lượt — Đợi thí sinh trả lời xong câu đã bấm chuông...",
          waitingForHuman: !botSeatIds.has(kd.buzzedSeat),
        };
      }
      return {
        step: {
          key: `ah:kd:finishGlobal:${kd.segIdx}`,
          actionType: "kd:finishTurn",
          delayMs: ttsEnabled ? 3400 : 2600,
          minDelayMs: 2500,
          statusText: "Hết giờ 60s — Kết thúc lượt",
        },
        statusLabel: "Hết giờ — Đợi dứt tiếng chiêng & lời dẫn kết thúc lượt...",
        waitingForHuman: false,
      };
    }

    if (kd.phase === "question" && kd.questionRevealed) {
      if (seg.kind === "solo" && typeof seg.seat === "number") {
        // O23-O27 solo (no globalTimer): start 5s timer via kd:timer after MC finishes reading
        if (!kd.globalTimer && kd.timer?.startedAt == null && !isTimerExpired(kd.timer, now)) {
          return {
            step: {
              key: `ah:kd:timer:${kd.segIdx}:${kd.qIdx}`,
              actionType: "kd:timer",
              delayMs: ttsEnabled ? 350 : 600,
              statusText: "Bắt đầu đếm ngược 5 giây Khởi Động",
            },
            statusLabel: "Đợi MC đọc xong để bấm Tính giờ 5s...",
            waitingForHuman: false,
          };
        }
        // O23-O27 solo: 5s after 5s timer actually runs (or generous TTS safety fallback if timer was never started)
        const soloLimitMs = seg.perQuestionMs || 5000;
        const readBudgetMs = ttsEnabled ? estimateReadingMs(kd.current?.q, true) : 0;
        const soloTimerStartedExpired = Boolean(kd.timer?.startedAt != null && isTimerExpired(kd.timer, now));
        const soloFallbackBufferMs = kd.timer?.startedAt == null && ttsEnabled ? 5500 : 0;
        const soloTimedOut =
          !kd.globalTimer &&
          (soloTimerStartedExpired ||
            (kd.timer?.startedAt == null &&
              kd.questionRevealedAt != null &&
              now - kd.questionRevealedAt >= soloLimitMs + readBudgetMs + soloFallbackBufferMs));
        if (soloTimedOut) {
          return {
            step: {
              key: `ah:kd:soloTimeout:${kd.segIdx}:${kd.qIdx}`,
              actionType: "kd:wrong",
              delayMs: 500,
              statusText: "Hết 5 giây không trả lời — Tính sai",
            },
            statusLabel: "Hết 5s không có câu trả lời...",
            waitingForHuman: false,
          };
        }
        if (!botSeatIds.has(seg.seat)) {
          return {
            step: null,
            statusLabel: `Chờ ${seatName(seg.seat)} trả lời (tối đa 5s) & Host chấm`,
            waitingForHuman: true,
          };
        }
        return {
          step: null,
          statusLabel: `Bot ${seatName(seg.seat)} đang trả lời (5s)...`,
          waitingForHuman: false,
        };
      }

      // Shared / Turn Khởi Động (O22-O23 & O24+ shared)
      if (kd.buzzedSeat != null) {
        if (!kd.globalTimer && kd.timer?.startedAt == null && !isTimerExpired(kd.timer, now)) {
          return {
            step: {
              key: `ah:kd:buzzTimer:${kd.segIdx}:${kd.qIdx}:${kd.buzzedSeat}`,
              actionType: "kd:timer",
              delayMs: ttsEnabled ? 350 : 500,
              statusText: "Bắt đầu tính giờ sau khi thí sinh bấm chuông",
            },
            statusLabel: `Đợi MC gọi tên ${seatName(kd.buzzedSeat)} để bấm Tính giờ...`,
            waitingForHuman: false,
          };
        }
        if (kd.timer?.startedAt != null && isTimerExpired(kd.timer, now)) {
          return {
            step: {
              key: `ah:kd:buzzTimeout:${kd.segIdx}:${kd.qIdx}:${kd.buzzedSeat}`,
              actionType: "kd:wrong",
              delayMs: 500,
              statusText: "Hết 3 giây sau chuông — Tính sai",
            },
            statusLabel: "Hết 3s sau khi bấm chuông...",
            waitingForHuman: false,
          };
        }
        if (!botSeatIds.has(kd.buzzedSeat)) {
          return {
            step: null,
            statusLabel: `${seatName(kd.buzzedSeat)} bấm chuông (3s trả lời) — Chờ Host chấm`,
            waitingForHuman: true,
          };
        }
        return {
          step: null,
          statusLabel: `Bot ${seatName(kd.buzzedSeat)} đang trả lời (3s)...`,
          waitingForHuman: false,
        };
      }

      // O23-O27 shared (no globalTimer): start 3s buzz timer via kd:timer after MC finishes reading
      if (!kd.globalTimer && kd.timer?.startedAt == null && !isTimerExpired(kd.timer, now)) {
        return {
          step: {
            key: `ah:kd:timer:${kd.segIdx}:${kd.qIdx}`,
            actionType: "kd:timer",
            delayMs: ttsEnabled ? 350 : 600,
            statusText: "Bắt đầu đếm ngược 3 giây bấm chuông",
          },
          statusLabel: "Đợi MC đọc xong để bấm Tính giờ 3s...",
          waitingForHuman: false,
        };
      }

      // 3s buzz window after buzzUnlockAt / reading
      const buzzWindowExpired =
        (!kd.globalTimer && isTimerExpired(kd.timer, now)) ||
        (kd.buzzUnlockAt != null && now - kd.buzzUnlockAt >= 3000 && kd.buzzOpen);

      if (buzzWindowExpired) {
        const waitLock = kd.noBuzzWrongUnlockAt ? Math.max(0, kd.noBuzzWrongUnlockAt - now) : 0;
        return {
          step: {
            key: `ah:kd:nobuzz:${kd.segIdx}:${kd.qIdx}`,
            actionType: "kd:wrong",
            delayMs: Math.max(600, waitLock + 250),
            statusText: "Hết 3 giây không ai bấm chuông — Bỏ qua câu",
          },
          statusLabel: "Hết 3s không ai bấm chuông...",
          waitingForHuman: false,
        };
      }
      return {
        step: null,
        statusLabel: "Đang mở chuông Khởi Động (3s)...",
        waitingForHuman: false,
      };
    }

    if (kd.phase === "result") {
      // O13-O22 timed Khởi Động & O24+ Khởi Động: brisk flow between questions,
      // but wait for MC answer announcement + inter-turn transition when clock is expired or at last question.
      const isRapidTimed = Boolean(kd.globalTimer);
      const remainingGlobalMs = kd.globalTimer
        ? kd.globalTimer.startedAt != null
          ? Math.max(0, kd.globalTimer.remainingMs - Math.max(0, now - kd.globalTimer.startedAt))
          : Math.max(0, kd.globalTimer.remainingMs)
        : Infinity;
      const isTurnEnd =
        (kd.globalTimer && isTimerExpired(kd.globalTimer, now)) ||
        kd.qIdx >= (seg.questions || 6) - 1;
      const isO22Rule = state.rulesetId === "O22";
      const isO13To21Rule = /^O(1[3-9]|2[01])$/.test(state.rulesetId);
      // Low remaining global clock cutback without changing question:
      // - O22: < 1.5s remaining -> ALWAYS cut back from MC cam to stage/contestant cam
      // - O13-O21: < 0.5s remaining -> probabilistic (~65%) cut back without opening a doomed new question
      const pseudoRoll = (((kd.segIdx + 1) * 37 + (kd.qIdx + 1) * 19 + Math.floor(remainingGlobalMs / 25)) % 100) / 100;
      const shouldCutBackNoNewQuestion =
        !isTurnEnd &&
        isRapidTimed &&
        remainingGlobalMs > 0 &&
        ((isO22Rule && remainingGlobalMs < 1500) ||
          (isO13To21Rule && remainingGlobalMs < 500 && pseudoRoll < 0.65));

      if (shouldCutBackNoNewQuestion) {
        return {
          step: {
            key: `ah:kd:returnToStage:${kd.segIdx}:${kd.qIdx}`,
            actionType: "kd:returnToStage",
            delayMs: ttsEnabled ? 550 : 350,
            statusText: "Thời gian lượt còn rất ít — Về cam sân khấu (giữ nguyên câu)",
          },
          statusLabel: "Còn rất ít giờ — Về cam sân khấu...",
          waitingForHuman: false,
        };
      }

      // When turn ends (60s expired or final question of turn): wait generously across BOTH TTS & silent modes
      // so MC completes the final answer + inter-turn score readout instead of chopping off `segmentDone` early.
      // Mid-turn O13-O22 stays brisk with slight dual-MC overlap while still letting CAM 3 MC reaction register.
      const totalDelayMs = isTurnEnd
        ? ttsEnabled
          ? 4200
          : 3200
        : isRapidTimed && kd.lastVerdict === "wrong"
        ? ttsEnabled
          ? 950
          : 650
        : isRapidTimed
        ? ttsEnabled
          ? 750
          : 600
        : ttsEnabled
        ? 2800
        : 2400;
      return {
        step: {
          key: `ah:kd:nextAfterResult:${kd.segIdx}:${kd.qIdx}`,
          actionType: "kd:next",
          delayMs: totalDelayMs,
          minDelayMs: isTurnEnd ? (ttsEnabled ? 3600 : 3000) : !isRapidTimed ? 2200 : undefined,
          statusText: isTurnEnd ? "Đợi MC công bố xong đáp án & điểm lượt — Kết thúc lượt" : "Chuyển câu Khởi Động tiếp theo",
        },
        statusLabel: isTurnEnd
          ? "Đợi MC công bố đáp án..."
          : isRapidTimed
          ? "Chuyển câu tiếp theo..."
          : "Mở câu Khởi Động tiếp theo...",
        waitingForHuman: false,
      };
    }
  }

  // ── 2. VƯỢT CHƯỚNG NGẠI VẬT ──────────────────────────────────────────────
  if (round === "vcnv" && state.vcnv) {
    const v = state.vcnv;
    if (v.phase === "done" || v.solvedBy != null || state.roundStatus?.vcnv === "done") {
      return planEndOfRoundTransition("Vượt Chướng Ngại Vật");
    }

    const pendingBell = v.bells?.find((b) => !b.judgedWrong);
    if (pendingBell) {
      if (!botSeatIds.has(pendingBell.seat)) {
        return {
          step: null,
          statusLabel: `${seatName(pendingBell.seat)} bấm chuông CNV — Chờ Host chấm`,
          waitingForHuman: true,
        };
      }
      return {
        step: null,
        statusLabel: `Bot ${seatName(pendingBell.seat)} bấm chuông CNV — Đang trình bày...`,
        waitingForHuman: false,
      };
    }

    // After ALL CNV bells have been judged wrong, automatically clear bell signals before continuing!
    if (v.bells && v.bells.length > 0 && v.bells.every((b) => b.judgedWrong)) {
      return {
        step: {
          key: `ah:vcnv:clearBells:${v.bells.map((b) => b.seat).join("-")}:${v.lastJudgedWrongAt ?? 0}`,
          actionType: "vcnv:clearBells",
          delayMs: ttsEnabled ? 1500 : 900,
          statusText: "Tắt tín hiệu chuông CNV (đã chấm sai)",
        },
        statusLabel: "Tắt tín hiệu chuông CNV sau khi chấm sai...",
        waitingForHuman: false,
      };
    }

    // Safety guard: never advance rows/questions while ANY CNV bell signal remains active
    if (v.bells && v.bells.length > 0) {
      return {
        step: null,
        statusLabel: "Tạm dừng VCNV — Đang xử lý tín hiệu chuông CNV...",
        waitingForHuman: false,
      };
    }

    // If all contestants are eliminated from VCNV and no bells remain -> reveal all & finish VCNV
    if (
      activeSeatIds.length > 0 &&
      v.eliminatedSeats.length >= activeSeatIds.length &&
      (!v.bells || v.bells.length === 0)
    ) {
      return {
        step: {
          key: "ah:vcnv:allEliminatedReveal",
          actionType: "vcnv:revealAll",
          delayMs: ttsEnabled ? 2000 : 1200,
          statusText: "Tất cả thí sinh đã mất quyền chơi — Mở toàn bộ CNV",
        },
        statusLabel: "Mở toàn bộ Chướng ngại vật để tổng kết điểm...",
        waitingForHuman: false,
      };
    }

    if (!v.gridRevealed) {
      return {
        step: {
          key: "ah:vcnv:showGrid",
          actionType: "vcnv:showGrid",
          delayMs: ttsEnabled ? 1800 : 1200,
          statusText: "Mở bảng hàng ngang VCNV",
        },
        statusLabel: "MC dẫn mở lưới hàng ngang...",
        waitingForHuman: false,
      };
    }

    const unflippedOpenedRow = v.rows.findIndex(
      (r, idx) => r.opened && !v.piecesRevealed[idx]
    );
    if (unflippedOpenedRow >= 0 && v.phase === "grid") {
      return {
        step: {
          key: `ah:vcnv:revealTile:${unflippedOpenedRow}`,
          actionType: "vcnv:revealTile",
          payload: { row: unflippedOpenedRow },
          delayMs: ttsEnabled ? 1800 : 1200,
          statusText: `Lật mở mảnh ghép số ${unflippedOpenedRow + 1}`,
        },
        statusLabel: `Lật mở mảnh ghép số ${unflippedOpenedRow + 1}...`,
        waitingForHuman: false,
      };
    }

    if (v.currentRow < 0) {
      const selector = v.selectorSeat ?? 0;
      const unopened = v.rows
        .map((r, i) => ({ r, i }))
        .filter(({ r }) => !r.opened && !r.wrong);
      if (unopened.length === 0) {
        if (v.centerQuestion && !v.centerOpened && !v.centerWrong) {
          return {
            step: {
              key: "ah:vcnv:selectCenter",
              actionType: "vcnv:selectRow",
              payload: { row: 4 },
              delayMs: 1800,
              statusText: "Mở Ô trung tâm (Câu 5)",
            },
            statusLabel: "Chọn ô trung tâm...",
            waitingForHuman: false,
          };
        }
        const waitAfterCenter = v.lastRowGrade?.row === 4 && ttsEnabled;
        return {
          step: {
            key: "ah:vcnv:endRound",
            actionType: "vcnv:end",
            delayMs: waitAfterCenter ? 9500 : 2600,
            statusText: "Kết thúc vòng VCNV",
          },
          statusLabel: waitAfterCenter
            ? "Đợi MC công bố câu trung tâm & 15s cuối CNV..."
            : "Hoàn tất các hàng ngang — Chuẩn bị tổng kết VCNV...",
          waitingForHuman: false,
        };
      }
      if (!botSeatIds.has(selector)) {
        return {
          step: null,
          statusLabel: `Chờ ${seatName(selector)} chọn hàng ngang`,
          waitingForHuman: true,
        };
      }
      return {
        step: null,
        statusLabel: `Bot ${seatName(selector)} đang chọn hàng ngang...`,
        waitingForHuman: false,
      };
    }

    const row = v.currentRow;
    const rowQText = row === 4 ? v.centerQuestion?.q : v.rows[row]?.hint;
    const qRevealed =
      row === 4
        ? Boolean(v.centerQuestionRevealed)
        : Boolean(v.questionRevealedRows?.[row]);

    if (
      v.phase === "selecting" ||
      (v.phase === "grid" && row >= 0) ||
      (v.phase === "question" && !qRevealed)
    ) {
      if (!qRevealed) {
        return {
          step: {
            key: `ah:vcnv:openQ:${row}`,
            actionType: "vcnv:openQuestion",
            delayMs: ttsEnabled ? 1600 : 1000,
            statusText: `Mở câu hỏi hàng ${row + 1}`,
          },
          statusLabel: `Mở câu hỏi hàng ${row + 1}...`,
          waitingForHuman: false,
        };
      }
    }

    if (v.phase === "question" && qRevealed) {
      if (!isTimerRunning(v.timer) && !isTimerExpired(v.timer, now)) {
        return {
          step: {
            key: `ah:vcnv:timer:${row}`,
            actionType: "vcnv:timer",
            delayMs: estimateReadingMs(rowQText, ttsEnabled),
            statusText: "Bắt đầu đếm 15 giây",
          },
          statusLabel: "Đợi MC đọc câu hỏi rồi chạy 15s...",
          waitingForHuman: false,
        };
      }

      // Strictly wait until the 15s clock finishes before revealing answers!
      const expired = isTimerExpired(v.timer, now);
      if (expired) {
        return {
          step: {
            key: `ah:vcnv:reveal:${row}:${v.timer.startedAt ?? 0}`,
            actionType: "vcnv:reveal",
            delayMs: 1000,
            statusText: "Hết 15s — Hiện đáp án thí sinh VCNV",
          },
          statusLabel: "Hết giờ — Đang mở đáp án hàng ngang...",
          waitingForHuman: false,
        };
      }
      return {
        step: null,
        statusLabel: "Đang đếm giờ 15s VCNV...",
        waitingForHuman: false,
      };
    }

    if (v.phase === "answers") {
      const curRowDef = row === 4 ? v.centerQuestion : v.rows[row];
      const rawAns = row === 4 ? v.centerQuestion?.a ?? v.keyword : v.rows[row]?.answer ?? "";
      const primaryNorm = normalizeAnswer(rawAns);
      const altNorms = new Set(
        [
          primaryNorm,
          ...((curRowDef as any)?.acceptedAnswers ?? []).map((x: string) => normalizeAnswer(x)),
        ].filter(Boolean)
      );
      const anyCorrect = activeSeatIds.some(
        (id) =>
          !v.eliminatedSeats.includes(id) &&
          altNorms.has(normalizeAnswer(v.answers?.[id]?.text ?? ""))
      );
      return {
        step: {
          key: `ah:vcnv:grade:${row}:${v.revealCount ?? 0}`,
          actionType: anyCorrect ? "vcnv:correct" : "vcnv:wrong",
          delayMs: ttsEnabled ? 2600 : 1800,
          statusText: anyCorrect ? "Chấm Đúng hàng ngang" : "Không ai đúng hàng ngang",
        },
        statusLabel: "Đang chấm đáp án hàng ngang...",
        waitingForHuman: false,
      };
    }
  }

  // ── 3. TĂNG TỐC ───────────────────────────────────────────────────────────
  if (round === "tangToc" && state.tangToc) {
    const tt = state.tangToc;
    // Once Q4 has exited via `tt:next` (`roundStatus.tangToc === "done"` or `qIdx >= length`),
    // wait for closing TTS then open Score Summary — never jump back to Q4 answer reveal!
    if (state.roundStatus?.tangToc === "done" || tt.qIdx >= tt.questions.length) {
      return planEndOfRoundTransition("Tăng Tốc");
    }

    if (tt.phase === "idle") {
      if (tt.qIdx < 0) {
        return {
          step: {
            key: "ah:tt:next:0",
            actionType: "tt:next",
            delayMs: ttsEnabled ? 1700 : 1100,
            statusText: "Chuẩn bị câu Tăng Tốc 1",
          },
          statusLabel: "MC dẫn vào câu Tăng Tốc 1...",
          waitingForHuman: false,
        };
      }
      return {
        step: {
          key: `ah:tt:show:${tt.qIdx}`,
          actionType: "tt:show",
          delayMs: ttsEnabled ? 1500 : 1000,
          statusText: `Hiện câu hỏi Tăng Tốc ${tt.qIdx + 1}`,
        },
        statusLabel: `Hiện câu Tăng Tốc ${tt.qIdx + 1}...`,
        waitingForHuman: false,
      };
    }

    if (tt.phase === "question") {
      const ttQText = tt.questions[tt.qIdx]?.q;
      if (!isTimerRunning(tt.timer) && !isTimerExpired(tt.timer, now)) {
        return {
          step: {
            key: `ah:tt:timer:${tt.qIdx}`,
            actionType: "tt:timer",
            delayMs: estimateReadingMs(ttQText, ttsEnabled),
            statusText: `Bắt đầu đồng hồ Tăng Tốc câu ${tt.qIdx + 1}`,
          },
          statusLabel: `Đợi MC đọc câu ${tt.qIdx + 1} rồi chạy giờ...`,
          waitingForHuman: false,
        };
      }

      // Strictly wait until the 20s/30s clock finishes before revealing Tăng Tốc answers!
      const expired = isTimerExpired(tt.timer, now);
      if (expired) {
        const isFinalTtQ = tt.qIdx === (tt.questions?.length ? tt.questions.length - 1 : 3);
        return {
          step: {
            key: `ah:tt:reveal:${tt.qIdx}:${tt.timer.startedAt ?? 0}`,
            actionType: "tt:reveal",
            delayMs: isFinalTtQ ? (ttsEnabled ? 8500 : 1000) : 1000,
            minDelayMs: isFinalTtQ && ttsEnabled ? 7800 : undefined,
            statusText: "Hết giờ — Hiện đáp án & thời gian Tăng Tốc",
          },
          statusLabel: isFinalTtQ && ttsEnabled ? "Đợi MC dẫn đệm hết giờ câu 4 rồi mở đáp án..." : "Hết giờ — Mở bảng đáp án Tăng Tốc...",
          waitingForHuman: false,
        };
      }
      return {
        step: null,
        statusLabel: `Đang chạy giờ Tăng Tốc câu ${tt.qIdx + 1}...`,
        waitingForHuman: false,
      };
    }

    if (tt.phase === "ranking") {
      return {
        step: {
          key: `ah:tt:grade:${tt.qIdx}`,
          actionType: "tt:grade",
          delayMs: ttsEnabled ? 4600 : 1700,
          minDelayMs: ttsEnabled ? 4200 : undefined,
          statusText: `Chấm & cộng điểm Tăng Tốc câu ${tt.qIdx + 1}`,
        },
        statusLabel: "Đợi MC đọc đáp án rồi chấm điểm Tăng Tốc...",
        waitingForHuman: false,
      };
    }

    if (tt.phase === "graded") {
      const expText = tt.questions[tt.qIdx]?.explanation?.trim();
      const expDelay = (expText ? estimateReadingMs(expText, ttsEnabled) + 1400 : 2800) + 1800;
      if (tt.qIdx + 1 < tt.questions.length) {
        return {
          step: {
            key: `ah:tt:next:${tt.qIdx + 1}`,
            actionType: "tt:next",
            delayMs: expDelay,
            statusText: `Chuyển Tăng Tốc câu ${tt.qIdx + 2}`,
          },
          statusLabel: expText
            ? "MC giải thích đáp án trước khi sang câu tiếp..."
            : `Chuẩn bị câu Tăng Tốc ${tt.qIdx + 2}...`,
          waitingForHuman: false,
        };
      }
      // After Q4 is graded: call `tt:next` ("Câu tiếp") FIRST to exit out of Q4 answer-reveal graphic
      // back to the 3D studio & trigger closing Tăng Tốc TTS before Score Summary!
      return {
        step: {
          key: `ah:tt:exitQ4:${tt.qIdx}`,
          actionType: "tt:next",
          delayMs: expDelay,
          statusText: "Hoàn tất Tăng Tốc câu 4 — Thoát về trường quay",
        },
        statusLabel: expText
          ? "MC giải thích đáp án câu 4 trước khi kết thúc vòng..."
          : "Thoát câu Tăng Tốc 4 để chuẩn bị tổng kết...",
        waitingForHuman: false,
      };
    }
  }

  // ── 4. VỀ ĐÍCH ────────────────────────────────────────────────────────────
  if (round === "veDich" && state.veDich) {
    const vd = state.veDich;
    const ownerSeat = vd.order[vd.turnIdx];
    if (ownerSeat == null || state.roundStatus?.veDich === "done") {
      return planEndOfRoundTransition("Về Đích");
    }
    const ownerIsBot = botSeatIds.has(ownerSeat);

    if (vd.phase === "idle") {
      if (!vd.onStage) {
        return {
          step: {
            key: `ah:vd:onStage:${vd.turnIdx}:${ownerSeat}`,
            actionType: "vd:onStage",
            delayMs: ttsEnabled ? 3000 : 1800,
            statusText: `Mời ${seatName(ownerSeat)} lên sân khấu`,
          },
          statusLabel: `MC dẫn mời ${seatName(ownerSeat)} bước lên bục Về Đích...`,
          waitingForHuman: false,
        };
      }
      const onStageRemMs = vd.onStageAt ? Math.max(0, vd.onStageAt + 4700 - now) : 4700;
      return {
        step: {
          key: `ah:vd:showPkg:${vd.turnIdx}:${ownerSeat}`,
          actionType: "vd:showPackageGraphic",
          delayMs: Math.max(onStageRemMs, ttsEnabled ? 4700 : 4650),
          minDelayMs: Math.max(onStageRemMs, 4600),
          statusText: "Mở bảng chọn gói câu hỏi",
        },
        statusLabel: "MC giới thiệu thể thức & mở bảng chọn gói câu hỏi...",
        waitingForHuman: false,
      };
    }

    if (vd.phase === "choosing") {
      if (!ownerIsBot) {
        return {
          step: null,
          statusLabel: `Chờ ${seatName(ownerSeat)} chọn gói câu hỏi`,
          waitingForHuman: true,
        };
      }
      return {
        step: null,
        statusLabel: `Bot ${seatName(ownerSeat)} đang chọn gói...`,
        waitingForHuman: false,
      };
    }

    if (vd.phase === "packageReady") {
      return {
        step: {
          key: `ah:vd:startQ0:${vd.turnIdx}:${ownerSeat}`,
          actionType: "vd:startQuestion",
          delayMs: ttsEnabled ? 5800 : 3400,
          statusText: "Mở câu hỏi Về Đích đầu tiên",
        },
        statusLabel: "Bảng gói đóng lục giác & MC dẫn mở câu Về Đích 1...",
        waitingForHuman: false,
      };
    }

    if (vd.phase === "thinking") {
      if (!isTimerRunning(vd.timer) && !isTimerExpired(vd.timer, now)) {
        const isVdVideoQ = Boolean(vd.current?.q?.media && vd.current?.q?.mediaType === "video");
        if (isVdVideoQ && !vd.videoModal?.playedOnce) {
          if (!vd.videoModal?.open) {
            return {
              step: {
                key: `ah:vd:playVideo:${vd.turnIdx}:${vd.qIdx}`,
                actionType: "vd:playVideo",
                delayMs: estimateReadingMs(vd.current?.q?.q, ttsEnabled) + 500,
                statusText: "Phát Video câu hỏi Về Đích",
              },
              statusLabel: "MC đọc câu dẫn rồi mở Video câu hỏi Về Đích...",
              waitingForHuman: false,
            };
          }
          const safetyMs = Math.round(((vd.current?.q?.videoDurationSec ?? 16) + 2.5) * 1000);
          return {
            step: {
              key: `ah:vd:closeVideo:${vd.turnIdx}:${vd.qIdx}`,
              actionType: "vd:closeVideo",
              delayMs: safetyMs,
              minDelayMs: safetyMs,
              statusText: "Đóng Video câu hỏi Về Đích sau khi phát xong",
            },
            statusLabel: "🎬 Đang phát Video câu hỏi Về Đích...",
            waitingForHuman: false,
          };
        }
        return {
          step: {
            key: `ah:vd:timer:${vd.turnIdx}:${vd.qIdx}`,
            actionType: "vd:timer",
            delayMs: isVdVideoQ
              ? 850
              : estimateReadingMs(vd.current?.q?.q, ttsEnabled) + (ownerIsBot ? 1800 : 900),
            statusText: "Bắt đầu tính giờ Về Đích",
          },
          statusLabel: isVdVideoQ
            ? "Video đã phát xong — chuẩn bị chạy giờ Về Đích..."
            : "Đợi MC đọc câu hỏi & phần đệm rồi chạy giờ Về Đích...",
          waitingForHuman: false,
        };
      }
      if (!ownerIsBot) {
        return {
          step: null,
          statusLabel: `Chờ ${seatName(ownerSeat)} trả lời & Host chấm`,
          waitingForHuman: true,
        };
      }
      return {
        step: null,
        statusLabel: `Bot ${seatName(ownerSeat)} đang trả lời Về Đích...`,
        waitingForHuman: false,
      };
    }

    if (vd.phase === "stealing" && vd.steal) {
      if (vd.steal.buzzedSeat != null) {
        if (!botSeatIds.has(vd.steal.buzzedSeat)) {
          return {
            step: null,
            statusLabel: `${seatName(vd.steal.buzzedSeat)} bấm cướp điểm — Chờ Host chấm`,
            waitingForHuman: true,
          };
        }
        return {
          step: null,
          statusLabel: `Bot ${seatName(vd.steal.buzzedSeat)} đang trả lời cướp điểm...`,
          waitingForHuman: false,
        };
      }
      if (isTimerExpired(vd.steal.timer, now)) {
        return {
          step: {
            key: `ah:vd:closeSteal:${vd.turnIdx}:${vd.qIdx}`,
            actionType: "vd:closeSteal",
            delayMs: 1200,
            statusText: "Hết 5s cướp điểm — Đóng cướp",
          },
          statusLabel: "Đóng quyền cướp điểm...",
          waitingForHuman: false,
        };
      }
      return {
        step: null,
        statusLabel: "Đang mở 5 giây cướp điểm...",
        waitingForHuman: false,
      };
    }

    if (vd.phase === "result") {
      if (vd.lastVerdict === "wrong" && !vd.steal) {
        return {
          step: {
            key: `ah:vd:openSteal:${vd.turnIdx}:${vd.qIdx}`,
            actionType: "vd:openSteal",
            delayMs: ttsEnabled ? 5200 : 1100,
            minDelayMs: ttsEnabled ? 4200 : 850,
            statusText: "Đợi MC dẫn hồi hộp rồi mở 5 giây cướp điểm",
          },
          statusLabel: "MC dẫn hồi hộp & mời các thí sinh còn lại (5s)...",
          waitingForHuman: false,
        };
      }
      const totalQs = vd.packages?.[ownerSeat]?.length ?? 3;
      const ansText = vd.current?.q?.a?.trim() || "";
      const expText = vd.current?.q?.explanation?.trim() || "";
      const nextPts = vd.packages?.[ownerSeat]?.[vd.qIdx + 1]?.points ?? 20;
      const willPromptNextStar =
        vd.qIdx + 1 < totalQs &&
        !vd.hopeStarUsed?.includes(ownerSeat) &&
        (vd.qIdx + 1 >= totalQs - 1 || nextPts >= 30);
      const verdictApproxText = [
        vd.lastVerdict === "noSteal"
          ? "5 giây giành quyền trả lời đã trôi qua nhưng chưa có tín hiệu chuông nào."
          : vd.lastVerdict === "stealWrong"
          ? "Câu trả lời cướp điểm vừa rồi chưa chính xác."
          : "Câu trả lời chính xác.",
        ansText ? `Đáp án đúng là ${ansText}.` : "",
        expText,
        willPromptNextStar ? "Bạn có quyết định sử dụng Ngôi sao hy vọng cho câu hỏi tiếp theo không?" : "",
      ]
        .filter(Boolean)
        .join(" ");
      const expDelay = ttsEnabled
        ? Math.max(7600, estimateReadingMs(verdictApproxText, true) + 3400)
        : (expText ? estimateReadingMs(expText, false) + 1400 : 2400) + 1800;
      if (vd.qIdx + 1 < totalQs) {
        return {
          step: {
            key: `ah:vd:nextQ:${vd.turnIdx}:${vd.qIdx + 1}`,
            actionType: "vd:startQuestion",
            delayMs: expDelay,
            // Wait past DisplayScreen's 1150ms suspenseDelayMs + TTS startup so MC always announces the answer before next question
            minDelayMs: ttsEnabled ? 2400 : 800,
            statusText: `Mở câu Về Đích ${vd.qIdx + 2}/${totalQs}`,
          },
          statusLabel: expText
            ? "MC giải thích & đệm linh hoạt trước khi sang câu tiếp..."
            : `Chuẩn bị chuyển câu Về Đích ${vd.qIdx + 2}...`,
          waitingForHuman: false,
        };
      }
      return {
        step: {
          key: `ah:vd:finishTurn:${vd.turnIdx}:${ownerSeat}`,
          actionType: "vd:finishTurn",
          delayMs: expDelay,
          // Wait past DisplayScreen's 1150ms suspenseDelayMs + TTS startup so MC always announces the answer (esp. after noSteal) before finishing the turn
          minDelayMs: ttsEnabled ? 2400 : 800,
          statusText: `${seatName(ownerSeat)} hoàn thành lượt Về Đích`,
        },
        statusLabel: "MC công bố đáp án & hoàn tất lượt Về Đích...",
        waitingForHuman: false,
      };
    }

    if (vd.phase === "seatDone") {
      if (vd.turnIdx + 1 < vd.order.length) {
        return {
          step: {
            key: `ah:vd:nextSeat:${vd.turnIdx}`,
            actionType: "vd:nextSeat",
            delayMs: ttsEnabled ? 6800 : 2200,
            statusText: "Chuyển thí sinh Về Đích tiếp theo",
          },
          statusLabel: "MC tổng kết lượt vừa qua & chuẩn bị thí sinh kế tiếp...",
          waitingForHuman: false,
        };
      }
      return planEndOfRoundTransition("Về Đích");
    }
  }

  // ── 5. CÂU HỎI PHỤ ────────────────────────────────────────────────────────
  if (round === "cauHoiPhu" && state.cauHoiPhu) {
    const chp = state.cauHoiPhu;
    const chpLimit = state.chpQuestionLimit === "unlimited" ? Infinity : 3;
    const isLimitedChp = state.chpQuestionLimit !== "unlimited";
    const hasNextChpQ =
      chp.qIdx + 1 < chpLimit &&
      (state.chpQuestionLimit === "unlimited" || chp.qIdx + 1 < chp.questions.length);

    if (chp.phase === "drawLots" && chp.drawLots) {
      const dl = chp.drawLots;
      if (dl.phase === "waitingBell" && !dl.bellOpen) {
        return {
          step: {
            key: `ah:chp:drawOpenBell:${dl.startedAt}`,
            actionType: "chp:drawOpenBell",
            delayMs: ttsEnabled ? 3600 : 1200,
            statusText: "Bắt đầu mở chuông bốc thăm Câu hỏi phụ",
          },
          statusLabel: "MC hướng dẫn thí sinh theo dõi máy tính rồi Bắt đầu bốc thăm...",
          waitingForHuman: false,
        };
      }
      if (dl.phase === "waitingBell" && dl.bellOpen) {
        const bellElapsed = dl.bellStartedAt != null ? Math.max(0, now - dl.bellStartedAt) : 0;
        const missingSeats = chp.tied.filter((sid) => !dl.buzzOrder.includes(sid));
        const hasMissingHuman = missingSeats.some((sid) => !botSeatIds.has(sid));
        const waitMs = hasMissingHuman ? 7500 : 3500;
        const remainFillMs = Math.max(400, waitMs - bellElapsed);
        return {
          step: {
            key: `ah:chp:drawFillOrder:${dl.buzzOrder.length}:${dl.bellStartedAt ?? 0}`,
            actionType: "chp:drawFillOrder",
            delayMs: remainFillMs,
            minDelayMs: remainFillMs,
            statusText: "Chốt thứ tự bốc thăm cho các thí sinh còn lại",
          },
          statusLabel: `Đang bấm chuông xếp thứ tự bốc thăm (${dl.buzzOrder.length}/${chp.tied.length})...`,
          waitingForHuman: false,
        };
      }
      if (dl.phase === "picking") {
        const unpicked = dl.cards.filter((c) => c.pickedBySeat == null);
        if (unpicked.length === 0 || dl.currentPickerIdx >= dl.buzzOrder.length) {
          return {
            step: {
              key: `ah:chp:drawReveal:${dl.startedAt}`,
              actionType: "chp:drawReveal",
              delayMs: ttsEnabled ? 1700 : 1000,
              statusText: "Mở toàn bộ lá thăm bốc thăm Câu hỏi phụ",
            },
            statusLabel: "Tất cả đã chọn xong lá thăm — Chuẩn bị lật mở!",
            waitingForHuman: false,
          };
        }
        const curPicker = dl.buzzOrder[dl.currentPickerIdx];
        if (curPicker != null && !botSeatIds.has(curPicker)) {
          const pickElapsed = dl.pickedStartedAt != null ? Math.max(0, now - dl.pickedStartedAt) : 0;
          const remainPickMs = Math.max(450, 7500 - pickElapsed);
          return {
            step: {
              key: `ah:chp:drawPickFallback:${dl.currentPickerIdx}:${curPicker}`,
              actionType: "chp:drawPick",
              payload: { seatId: curPicker, cardId: unpicked[0].id },
              delayMs: remainPickMs,
              minDelayMs: remainPickMs,
              statusText: `${seatName(curPicker)} hết thời gian chọn lá thăm — Tự chọn lá #${unpicked[0].id + 1}`,
            },
            statusLabel: `Đến lượt ${seatName(curPicker)} chọn lá thăm (#${dl.currentPickerIdx + 1})...`,
            waitingForHuman: false,
          };
        }
        return {
          step: null,
          statusLabel: `Bot ${curPicker != null ? seatName(curPicker) : ""} đang chọn lá thăm...`,
          waitingForHuman: false,
        };
      }
      return { step: null, statusLabel: "Đang hiển thị kết quả bốc thăm...", waitingForHuman: false };
    }

    if (
      (chp.phase === "done" && isLimitedChp && chp.winner == null && !chp.drawLots && state.roundStatus?.cauHoiPhu !== "done") ||
      (chp.phase === "result" && !hasNextChpQ && isLimitedChp && chp.winner == null && !chp.drawLots)
    ) {
      const chpExp = chp.questions[chp.qIdx]?.explanation?.trim();
      const drawDelay = chpExp ? estimateReadingMs(chpExp, ttsEnabled) + 1200 : ttsEnabled ? 2200 : 1200;
      return {
        step: {
          key: `ah:chp:drawStart:${chp.qIdx}`,
          actionType: "chp:drawStart",
          delayMs: drawDelay,
          statusText: "Hết 3 câu hỏi phụ chưa có người thắng — Chuyển sang Bốc thăm may mắn",
        },
        statusLabel: "Hết 3 câu hỏi phụ — Chuẩn bị Bốc thăm phân định thắng thua...",
        waitingForHuman: false,
      };
    }

    if (chp.phase === "done" || state.roundStatus?.cauHoiPhu === "done") {
      return planEndOfRoundTransition("Câu Hỏi Phụ");
    }

    if (!chp.seatsConfirmed && chp.qIdx < 0 && chp.tied && chp.tied.length >= 1) {
      return {
        step: {
          key: `ah:chp:selectSeats:${chp.tied.join(",")}`,
          actionType: "chp:selectSeats",
          payload: { seats: chp.tied },
          delayMs: ttsEnabled ? 1100 : 500,
          statusText: `Chốt danh sách ${chp.tied.length} thí sinh dự Câu hỏi phụ`,
        },
        statusLabel: "Xác nhận danh sách thí sinh dự Câu hỏi phụ...",
        waitingForHuman: false,
      };
    }

    if (chp.winner != null) {
      const chpExp = !chp.drawLots ? chp.questions[chp.qIdx]?.explanation?.trim() : undefined;
      const winDelay = chp.drawLots
        ? (ttsEnabled ? 3600 : 2000)
        : chpExp
        ? estimateReadingMs(chpExp, ttsEnabled) + 1200
        : ttsEnabled
        ? 2200
        : 1400;
      return {
        step: {
          key: `ah:chp:finish:win:${chp.winner}`,
          actionType: "chp:finish",
          delayMs: winDelay,
          statusText: `Hoàn tất Câu hỏi phụ — ${seatName(chp.winner)} chiến thắng`,
        },
        statusLabel: `${seatName(chp.winner)} giành chiến thắng Câu hỏi phụ...`,
        waitingForHuman: false,
      };
    }

    if (chp.phase === "idle") {
      if (chp.qIdx >= 0 && chp.qIdx < chp.questions.length) {
        return {
          step: {
            key: `ah:chp:show:${chp.qIdx}`,
            actionType: "chp:show",
            delayMs: ttsEnabled ? 1100 : 650,
            statusText: `Hiện Câu hỏi phụ ${chp.qIdx + 1}`,
          },
          statusLabel: `Hiện Câu hỏi phụ ${chp.qIdx + 1}...`,
          waitingForHuman: false,
        };
      }
      if (hasNextChpQ) {
        return {
          step: {
            key: `ah:chp:openNext:${chp.qIdx + 1}`,
            actionType: "chp:openNext",
            delayMs: chp.qIdx < 0 ? (ttsEnabled ? 6800 : 900) : (ttsEnabled ? 1400 : 800),
            statusText: `Mở Câu hỏi phụ ${chp.qIdx + 2}`,
          },
          statusLabel: chp.qIdx < 0 && ttsEnabled
            ? "MC phổ biến thể lệ & hỏi thí sinh sẵn sàng trước Câu 1..."
            : `Mở Câu hỏi phụ ${chp.qIdx + 2}...`,
          waitingForHuman: false,
        };
      }
      return {
        step: {
          key: `ah:chp:finish:idle:${chp.qIdx}`,
          actionType: "chp:finish",
          delayMs: 1400,
          statusText: "Kết thúc Câu hỏi phụ",
        },
        statusLabel: "Hoàn tất phần thi Câu hỏi phụ...",
        waitingForHuman: false,
      };
    }

    if (chp.phase === "result") {
      const chpExp = chp.questions[chp.qIdx]?.explanation?.trim();
      const resDelay = chpExp ? estimateReadingMs(chpExp, ttsEnabled) + 1000 : ttsEnabled ? 2000 : 1200;
      if (hasNextChpQ) {
        return {
          step: {
            key: `ah:chp:openNext:${chp.qIdx + 1}`,
            actionType: "chp:openNext",
            delayMs: resDelay,
            statusText: `Mở Câu hỏi phụ ${chp.qIdx + 2}`,
          },
          statusLabel: `Chuẩn bị Câu hỏi phụ ${chp.qIdx + 2}...`,
          waitingForHuman: false,
        };
      }
      return {
        step: {
          key: `ah:chp:finish:res:${chp.qIdx}`,
          actionType: "chp:finish",
          delayMs: resDelay,
          statusText: "Kết thúc Câu hỏi phụ",
        },
        statusLabel: "Đã hết lượt Câu hỏi phụ — Tổng kết kết quả...",
        waitingForHuman: false,
      };
    }

    if (chp.phase === "question") {
      if (chp.buzzedSeat != null) {
        const buzzElapsedMs = chp.buzzedAt != null ? Math.max(0, now - chp.buzzedAt) : 0;
        const buzzStamp = chp.buzzedAt ?? 0;
        if (!botSeatIds.has(chp.buzzedSeat)) {
          // Human pressed bell: auto-wrong after ~5.5s if Host has not judged, yielding to remaining tied seats or advancing
          const HUMAN_CHP_ANSWER_TIMEOUT_MS = 5600;
          const remainWaitMs = Math.max(250, HUMAN_CHP_ANSWER_TIMEOUT_MS - buzzElapsedMs);
          return {
            step: {
              key: `ah:chp:answerTimeout:${chp.qIdx}:${chp.buzzedSeat}:${buzzStamp}`,
              actionType: "chp:wrong",
              payload: { reason: "timeout" },
              delayMs: remainWaitMs,
              minDelayMs: remainWaitMs,
              statusText: `${seatName(chp.buzzedSeat)} quá 5s chưa trả lời — Nhường quyền / Chuyển tiếp`,
            },
            statusLabel: `${seatName(chp.buzzedSeat)} bấm chuông CHP — Chờ trả lời (~${Math.max(1, Math.ceil(remainWaitMs / 1000))}s tự nhường nếu im lặng)`,
            waitingForHuman: false,
          };
        }
        // Safety watchdog for Bot in CHP if API/TTS hangs (> 8.2s)
        const BOT_CHP_STALL_TIMEOUT_MS = 8200;
        const botRemainMs = Math.max(350, BOT_CHP_STALL_TIMEOUT_MS - buzzElapsedMs);
        return {
          step: {
            key: `ah:chp:botStallTimeout:${chp.qIdx}:${chp.buzzedSeat}:${buzzStamp}`,
            actionType: "chp:wrong",
            payload: { reason: "timeout" },
            delayMs: botRemainMs,
            minDelayMs: botRemainMs,
            statusText: `Bot ${seatName(chp.buzzedSeat)} quá thời gian trả lời — Nhường quyền`,
          },
          statusLabel: `Bot ${seatName(chp.buzzedSeat)} đang trả lời CHP...`,
          waitingForHuman: false,
        };
      }
      if (!isTimerRunning(chp.timer) && !isTimerExpired(chp.timer, now)) {
        const chpQText = chp.questions[chp.qIdx]?.q;
        return {
          step: {
            key: `ah:chp:timer:${chp.qIdx}`,
            actionType: "chp:timer",
            delayMs: estimateReadingMs(chpQText, ttsEnabled),
            statusText: "Bắt đầu đồng hồ 15s & mở chuông CHP",
          },
          statusLabel: "Đợi MC đọc xong rồi chạy 15s & mở chuông CHP...",
          waitingForHuman: false,
        };
      }
      if (isTimerExpired(chp.timer, now)) {
        if (hasNextChpQ) {
          return {
            step: {
              key: `ah:chp:timeoutNext:${chp.qIdx + 1}`,
              actionType: "chp:openNext",
              delayMs: ttsEnabled ? 2200 : 1400,
              statusText: `Hết 15s — Mở Câu hỏi phụ ${chp.qIdx + 2}`,
            },
            statusLabel: "Hết 15s không có chuông — Chuyển câu tiếp...",
            waitingForHuman: false,
          };
        }
        return {
          step: {
            key: `ah:chp:finish:timeout:${chp.qIdx}`,
            actionType: "chp:finish",
            delayMs: 1800,
            statusText: "Hết giờ Câu hỏi phụ — Kết thúc",
          },
          statusLabel: "Hết giờ Câu hỏi phụ — Tổng kết kết quả...",
          waitingForHuman: false,
        };
      }
    }
  }

  return { step: null, statusLabel: "Auto-Host đang theo dõi...", waitingForHuman: false };
}
