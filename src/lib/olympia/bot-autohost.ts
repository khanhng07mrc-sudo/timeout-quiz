import type { OlympiaState } from "./types";
import { normalizeAnswer } from "./engine";

export interface AutoHostStep {
  /** Unique idempotency key for this state snapshot so we never fire twice */
  key: string;
  /** Host action type to emit via socket */
  actionType: string;
  /** Optional payload for the host action */
  payload?: Record<string, unknown>;
  /** Broadcast pacing delay in ms before dispatching */
  delayMs: number;
  /** Human-readable status text shown in the Sandbox Auto-Host pill */
  statusText: string;
}

export interface AutoHostEvaluation {
  step: AutoHostStep | null;
  /** Short live status label even when paused waiting for Human/Timer */
  statusLabel: string;
  waitingForHuman: boolean;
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

/**
 * Pure, deterministic, seat-aware Auto-Host planner for VTV3 broadcast flow:
 * - Lobby Opening Ceremony: 12s MC intro -> contestant walk-down entrance -> game:start
 * - Round Intro guard: never acts during round banner or immediate MC lead-in
 * - Strict Khởi Động rules: 5s solo (O24+), 3s buzz/answer (O22-O23 & O24+ shared)
 * - Strict VCNV sequence including revealTile after opening a horizontal row
 * - Explanation breathing room in Tăng Tốc & Về Đích
 * - Cleanly PAUSES for Human seat strategy/oral turns
 */
export function planNextAutoHostAction(
  state: OlympiaState,
  botSeatIds: Set<number>,
  now = Date.now()
): AutoHostEvaluation {
  // ── 0. LOBBY OPENING CEREMONY (VTV3 Broadcast Sequence) ───────────────────
  if (state.stage === "lobby") {
    const activeCount = state.seats.filter((s) => s.name && s.approved !== false).length;
    if (activeCount < 2) {
      return {
        step: null,
        statusLabel: "Cần tối thiểu 2 thí sinh để bắt đầu lễ nghi mở màn",
        waitingForHuman: false,
      };
    }

    // Step 1: 12s MC Opening Intro
    if (!state.introStandby && !state.entranceCompleted && !state.entranceState?.active) {
      return {
        step: {
          key: "ah:lobby:intro",
          actionType: "intro:start",
          delayMs: 1200,
          statusText: "Chạy hoạt cảnh MC mở màn (12s)",
        },
        statusLabel: "Chuẩn bị hoạt cảnh MC mở màn (12s)...",
        waitingForHuman: false,
      };
    }

    // Step 2: Wait 12s MC intro then trigger Contestant Entrance
    if (state.introStandby && !state.entranceCompleted && !state.entranceState?.active) {
      const elapsedIntroMs = getTimerElapsedMs(state.introTimer, now);
      if (elapsedIntroMs < 12000) {
        const remainSec = Math.max(1, Math.ceil((12000 - elapsedIntroMs) / 1000));
        return {
          step: null,
          statusLabel: `Hoạt cảnh MC mở màn (còn ~${remainSec}s trước khi chào sân)...`,
          waitingForHuman: false,
        };
      }
      return {
        step: {
          key: "ah:lobby:entrance",
          actionType: "entrance:start",
          delayMs: 900,
          statusText: "Mời các thí sinh chào sân bước xuống bục",
        },
        statusLabel: "Mời thí sinh chào sân...",
        waitingForHuman: false,
      };
    }

    // Step 3: Wait while contestants walk down to podiums
    if (state.entranceState?.active) {
      const idx = state.entranceState.currentSeatIdx + 1;
      const total = state.seats.length;
      return {
        step: null,
        statusLabel: `Đang chào sân thí sinh (${idx}/${total})...`,
        waitingForHuman: false,
      };
    }

    // Step 4: Entrance completed -> start match & run Round 1 intro banner
    if (state.entranceCompleted && !state.entranceState?.active) {
      return {
        step: {
          key: "ah:lobby:gameStart",
          actionType: "game:start",
          delayMs: 1800,
          statusText: "Bắt đầu trận đấu & chạy Intro vòng thi",
        },
        statusLabel: "Hoàn tất chào sân — Chuẩn bị vào vòng 1...",
        waitingForHuman: false,
      };
    }

    return { step: null, statusLabel: "Đang chuẩn bị Sảnh chờ...", waitingForHuman: false };
  }

  if (state.stage !== "playing") {
    return { step: null, statusLabel: "Trận đấu đã kết thúc", waitingForHuman: false };
  }

  // Never jump ahead while a Round Banner, Summary, or Awards Ceremony is active
  if (state.banner || state.summaryState?.active || state.awardsState?.active) {
    return { step: null, statusLabel: "Đang chạy Intro / hiệu ứng sân khấu...", waitingForHuman: false };
  }

  // Post-banner MC lead-in breather (1.8s) so round never starts abruptly right as banner fades
  if (state.roundIntroDoneAt && now - state.roundIntroDoneAt < 1800) {
    return {
      step: null,
      statusLabel: "MC đang dẫn dắt vào vòng thi...",
      waitingForHuman: false,
    };
  }

  const seatName = (id: number) => state.seats[id]?.name || `TS${id + 1}`;
  const activeSeatIds = state.seats.map((s) => s.id);
  const round = state.currentRound;

  // ── 1. KHỞI ĐỘNG ──────────────────────────────────────────────────────────
  if (round === "khoiDong" && state.khoiDong) {
    const kd = state.khoiDong;
    const seg = kd.segments[kd.segIdx];
    if (!seg) {
      return { step: null, statusLabel: "Hoàn tất Khởi Động", waitingForHuman: false };
    }

    // Start turn frame (gives MC lead-in time before opening Q1)
    if (!kd.started || kd.phase === "intro" || kd.phase === "idle") {
      if (!kd.started) {
        return {
          step: {
            key: `ah:kd:start:${kd.segIdx}`,
            actionType: "kd:start",
            delayMs: 1800,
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
          delayMs: 1400,
          statusText: "Mở câu hỏi Khởi Động",
        },
        statusLabel: "Đang mở câu hỏi Khởi Động...",
        waitingForHuman: false,
      };
    }

    // Started but question content not yet revealed
    if (kd.phase === "question" && !kd.questionRevealed) {
      const waitCooldown = kd.startCooldownUntil ? Math.max(0, kd.startCooldownUntil - now) : 0;
      return {
        step: {
          key: `ah:kd:reveal:${kd.segIdx}:${kd.qIdx}`,
          actionType: "kd:next",
          delayMs: Math.max(1200, waitCooldown + 350),
          statusText: "Mở câu hỏi tiếp theo",
        },
        statusLabel: "Chuẩn bị câu hỏi Khởi Động...",
        waitingForHuman: false,
      };
    }

    // Global 60s timer expired (O13-O22) -> finish turn
    if (kd.phase === "question" && kd.globalTimer && isTimerExpired(kd.globalTimer, now)) {
      return {
        step: {
          key: `ah:kd:finishGlobal:${kd.segIdx}`,
          actionType: "kd:finishTurn",
          delayMs: 1400,
          statusText: "Hết 60s — Kết thúc lượt",
        },
        statusLabel: "Hết giờ 60s, kết thúc lượt...",
        waitingForHuman: false,
      };
    }

    // Active question: enforce strict 5s solo (O24+) and 3s buzz/answer (O22-O23 & O24+ shared)
    if (kd.phase === "question" && kd.questionRevealed) {
      if (seg.kind === "solo" && typeof seg.seat === "number") {
        // O24-O27 solo: 5s per question (from timer or questionRevealedAt) -> if expired with no answer, auto-mark wrong!
        const soloLimitMs = seg.perQuestionMs || 5000;
        const soloTimedOut =
          !kd.globalTimer &&
          (isTimerExpired(kd.timer, now) ||
            (kd.questionRevealedAt != null && now - kd.questionRevealedAt >= soloLimitMs));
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
        // 3s after buzz -> if no answer given in 3s, auto-mark wrong!
        if (isTimerExpired(kd.timer, now)) {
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

      // Nobody buzzed: check 3s buzz window after buzzUnlockAt (or timer expiration)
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

    // After question graded ("result") -> pause briefly before advancing to next question
    if (kd.phase === "result") {
      return {
        step: {
          key: `ah:kd:nextAfterResult:${kd.segIdx}:${kd.qIdx}`,
          actionType: "kd:next",
          delayMs: 1600,
          statusText: "Chuyển câu Khởi Động tiếp theo",
        },
        statusLabel: "Nghỉ nhịp trước câu tiếp theo...",
        waitingForHuman: false,
      };
    }

    // Segment done -> move to next segment after MC breather
    if (kd.phase === "segmentDone") {
      if (kd.segIdx + 1 < kd.segments.length) {
        return {
          step: {
            key: `ah:kd:nextSeg:${kd.segIdx}`,
            actionType: "kd:selectSegment",
            payload: { segIdx: kd.segIdx + 1 },
            delayMs: 2600,
            statusText: `Chuyển sang ${kd.segments[kd.segIdx + 1].label}`,
          },
          statusLabel: "MC dẫn chuyển lượt Khởi Động kế tiếp...",
          waitingForHuman: false,
        };
      }
      return { step: null, statusLabel: "Hoàn tất vòng Khởi Động", waitingForHuman: false };
    }
  }

  // ── 2. VƯỢT CHƯỚNG NGẠI VẬT ──────────────────────────────────────────────
  if (round === "vcnv" && state.vcnv) {
    const v = state.vcnv;
    if (v.phase === "done") {
      return { step: null, statusLabel: "Hoàn tất VCNV", waitingForHuman: false };
    }

    // If a Human rang the CNV bell, pause for Host to judge!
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
        statusLabel: `Bot ${seatName(pendingBell.seat)} bấm chuông CNV...`,
        waitingForHuman: false,
      };
    }

    // Step 1: Reveal grid
    if (!v.gridRevealed) {
      return {
        step: {
          key: "ah:vcnv:showGrid",
          actionType: "vcnv:showGrid",
          delayMs: 1600,
          statusText: "Mở bảng hàng ngang VCNV",
        },
        statusLabel: "MC dẫn mở lưới hàng ngang...",
        waitingForHuman: false,
      };
    }

    // Step 2: If any opened horizontal row (0..3) hasn't flipped its picture piece yet -> revealTile!
    const unflippedOpenedRow = v.rows.findIndex(
      (r, idx) => r.opened && !v.piecesRevealed[idx]
    );
    if (unflippedOpenedRow >= 0 && v.phase === "grid") {
      return {
        step: {
          key: `ah:vcnv:revealTile:${unflippedOpenedRow}`,
          actionType: "vcnv:revealTile",
          payload: { row: unflippedOpenedRow },
          delayMs: 1500,
          statusText: `Lật mở mảnh ghép số ${unflippedOpenedRow + 1}`,
        },
        statusLabel: `Lật mở mảnh ghép số ${unflippedOpenedRow + 1}...`,
        waitingForHuman: false,
      };
    }

    // Step 3: Selecting next row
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
        return { step: null, statusLabel: "Đã mở hết các hàng ngang", waitingForHuman: false };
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

    // Step 4: Row selected -> openQuestion -> start 15s timer -> reveal -> grade
    const row = v.currentRow;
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
            delayMs: 1400,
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
            delayMs: 1600,
            statusText: "Bắt đầu đếm 15 giây",
          },
          statusLabel: "Đợi MC đọc câu hỏi rồi chạy 15s...",
          waitingForHuman: false,
        };
      }

      const eligibleSeats = activeSeatIds.filter((id) => !v.eliminatedSeats.includes(id));
      const allAreBots = eligibleSeats.every((id) => botSeatIds.has(id));
      const allAnswered =
        eligibleSeats.length > 0 &&
        eligibleSeats.every((id) => Boolean(v.answers?.[id]?.text?.trim()));
      const expired = isTimerExpired(v.timer, now);

      if (expired || (allAreBots && allAnswered)) {
        return {
          step: {
            key: `ah:vcnv:reveal:${row}:${v.timer.startedAt ?? 0}`,
            actionType: "vcnv:reveal",
            delayMs: expired ? 1000 : 1800,
            statusText: "Hiện đáp án thí sinh VCNV",
          },
          statusLabel: "Đang mở đáp án hàng ngang...",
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
          delayMs: 2400,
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
    if (tt.phase === "idle") {
      if (tt.qIdx < 0) {
        return {
          step: {
            key: "ah:tt:next:0",
            actionType: "tt:next",
            delayMs: 1500,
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
          delayMs: 1400,
          statusText: `Hiện câu hỏi Tăng Tốc ${tt.qIdx + 1}`,
        },
        statusLabel: `Hiện câu Tăng Tốc ${tt.qIdx + 1}...`,
        waitingForHuman: false,
      };
    }

    if (tt.phase === "question") {
      if (!isTimerRunning(tt.timer) && !isTimerExpired(tt.timer, now)) {
        return {
          step: {
            key: `ah:tt:timer:${tt.qIdx}`,
            actionType: "tt:timer",
            delayMs: 1700,
            statusText: `Bắt đầu đồng hồ Tăng Tốc câu ${tt.qIdx + 1}`,
          },
          statusLabel: `Đợi MC đọc câu ${tt.qIdx + 1} rồi chạy giờ...`,
          waitingForHuman: false,
        };
      }

      const allAreBots = activeSeatIds.every((id) => botSeatIds.has(id));
      const allSubmitted =
        activeSeatIds.length > 0 &&
        activeSeatIds.every((id) => Boolean(tt.submissions?.[id]?.answer?.trim()));
      const expired = isTimerExpired(tt.timer, now);

      if (expired || (allAreBots && allSubmitted)) {
        return {
          step: {
            key: `ah:tt:reveal:${tt.qIdx}:${tt.timer.startedAt ?? 0}`,
            actionType: "tt:reveal",
            delayMs: expired ? 1000 : 1800,
            statusText: "Hiện đáp án & thời gian Tăng Tốc",
          },
          statusLabel: "Mở bảng đáp án Tăng Tốc...",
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
          delayMs: 2200,
          statusText: `Chấm & cộng điểm Tăng Tốc câu ${tt.qIdx + 1}`,
        },
        statusLabel: "Chấm điểm Tăng Tốc...",
        waitingForHuman: false,
      };
    }

    if (tt.phase === "graded") {
      if (tt.qIdx + 1 < tt.questions.length) {
        const hasExplanation = Boolean(tt.questions[tt.qIdx]?.explanation?.trim());
        return {
          step: {
            key: `ah:tt:next:${tt.qIdx + 1}`,
            actionType: "tt:next",
            delayMs: hasExplanation ? 4600 : 3200,
            statusText: `Chuyển Tăng Tốc câu ${tt.qIdx + 2}`,
          },
          statusLabel: hasExplanation
            ? "MC giải thích đáp án trước khi sang câu tiếp..."
            : `Chuẩn bị câu Tăng Tốc ${tt.qIdx + 2}...`,
          waitingForHuman: false,
        };
      }
      return { step: null, statusLabel: "Hoàn tất vòng Tăng Tốc", waitingForHuman: false };
    }
  }

  // ── 4. VỀ ĐÍCH ────────────────────────────────────────────────────────────
  if (round === "veDich" && state.veDich) {
    const vd = state.veDich;
    const ownerSeat = vd.order[vd.turnIdx];
    if (ownerSeat == null) {
      return { step: null, statusLabel: "Hoàn tất vòng Về Đích", waitingForHuman: false };
    }
    const ownerIsBot = botSeatIds.has(ownerSeat);

    if (vd.phase === "idle") {
      if (!vd.onStage) {
        return {
          step: {
            key: `ah:vd:onStage:${vd.turnIdx}:${ownerSeat}`,
            actionType: "vd:onStage",
            delayMs: 1600,
            statusText: `Mời ${seatName(ownerSeat)} lên sân khấu`,
          },
          statusLabel: `MC mời ${seatName(ownerSeat)} lên bục Về Đích...`,
          waitingForHuman: false,
        };
      }
      return {
        step: {
          key: `ah:vd:showPkg:${vd.turnIdx}:${ownerSeat}`,
          actionType: "vd:showPackageGraphic",
          delayMs: 1800,
          statusText: "Mở bảng chọn gói câu hỏi",
        },
        statusLabel: "Mở bảng chọn gói câu hỏi...",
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
          delayMs: 1900,
          statusText: "Mở câu hỏi Về Đích đầu tiên",
        },
        statusLabel: "MC dẫn mở câu Về Đích 1...",
        waitingForHuman: false,
      };
    }

    if (vd.phase === "thinking") {
      if (!isTimerRunning(vd.timer) && !isTimerExpired(vd.timer, now)) {
        return {
          step: {
            key: `ah:vd:timer:${vd.turnIdx}:${vd.qIdx}`,
            actionType: "vd:timer",
            delayMs: ownerIsBot ? 2200 : 1800,
            statusText: "Bắt đầu tính giờ Về Đích",
          },
          statusLabel: "Đợi MC đọc câu hỏi rồi chạy giờ Về Đích...",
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
            delayMs: 900,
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
            delayMs: 1300,
            statusText: "Mở 5 giây cướp điểm",
          },
          statusLabel: "MC mời các thí sinh còn lại cướp điểm (5s)...",
          waitingForHuman: false,
        };
      }
      const totalQs = vd.packages?.[ownerSeat]?.length ?? 3;
      const hasExplanation = Boolean(vd.current?.q?.explanation?.trim());
      if (vd.qIdx + 1 < totalQs) {
        return {
          step: {
            key: `ah:vd:nextQ:${vd.turnIdx}:${vd.qIdx + 1}`,
            actionType: "vd:startQuestion",
            delayMs: hasExplanation ? 3800 : 2200,
            statusText: `Mở câu Về Đích ${vd.qIdx + 2}/${totalQs}`,
          },
          statusLabel: hasExplanation
            ? "MC giải thích đáp án trước khi sang câu tiếp..."
            : `Chuyển câu Về Đích ${vd.qIdx + 2}...`,
          waitingForHuman: false,
        };
      }
      return {
        step: {
          key: `ah:vd:finishTurn:${vd.turnIdx}:${ownerSeat}`,
          actionType: "vd:finishTurn",
          delayMs: hasExplanation ? 3800 : 2200,
          statusText: `${seatName(ownerSeat)} hoàn thành lượt Về Đích`,
        },
        statusLabel: "Kết thúc lượt Về Đích...",
        waitingForHuman: false,
      };
    }

    if (vd.phase === "seatDone") {
      if (vd.turnIdx + 1 < vd.order.length) {
        return {
          step: {
            key: `ah:vd:nextSeat:${vd.turnIdx}`,
            actionType: "vd:nextSeat",
            delayMs: 2600,
            statusText: "Chuyển thí sinh Về Đích tiếp theo",
          },
          statusLabel: "Chuyển thí sinh kế tiếp...",
          waitingForHuman: false,
        };
      }
      return { step: null, statusLabel: "Hoàn tất vòng Về Đích", waitingForHuman: false };
    }
  }

  // ── 5. CÂU HỎI PHỤ ────────────────────────────────────────────────────────
  if (round === "cauHoiPhu" && state.cauHoiPhu) {
    const chp = state.cauHoiPhu;
    if (chp.phase === "idle" || chp.phase === "result") {
      if (chp.qIdx + 1 < chp.questions.length) {
        return {
          step: {
            key: `ah:chp:next:${chp.qIdx + 1}`,
            actionType: "chp:next",
            delayMs: 1800,
            statusText: `Mở Câu hỏi phụ ${chp.qIdx + 2}`,
          },
          statusLabel: "Mở Câu hỏi phụ...",
          waitingForHuman: false,
        };
      }
    }
    if (chp.phase === "question") {
      if (chp.buzzedSeat != null) {
        if (!botSeatIds.has(chp.buzzedSeat)) {
          return {
            step: null,
            statusLabel: `${seatName(chp.buzzedSeat)} bấm chuông CHP — Chờ Host chấm`,
            waitingForHuman: true,
          };
        }
        return {
          step: null,
          statusLabel: `Bot ${seatName(chp.buzzedSeat)} đang trả lời CHP...`,
          waitingForHuman: false,
        };
      }
      if (!isTimerRunning(chp.timer) && !isTimerExpired(chp.timer, now)) {
        return {
          step: {
            key: `ah:chp:timer:${chp.qIdx}`,
            actionType: "chp:timer",
            delayMs: 1500,
            statusText: "Bắt đầu đồng hồ 15s CHP",
          },
          statusLabel: "Đợi MC đọc xong rồi chạy giờ CHP...",
          waitingForHuman: false,
        };
      }
    }
  }

  return { step: null, statusLabel: "Auto-Host đang theo dõi...", waitingForHuman: false };
}
