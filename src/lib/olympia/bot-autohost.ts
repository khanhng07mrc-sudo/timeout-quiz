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

/**
 * Pure, deterministic, seat-aware Auto-Host planner for all 5 Olympia rounds.
 * - Never acts during banners, summary, or awards ceremonies.
 * - Automatically opens questions, starts clocks, grades typed VCNV/Tăng Tốc answers,
 *   advances turns, and handles Bot-owned strategy steps.
 * - Cleanly PAUSES whenever a Human seat must pick a VCNV row, pick a Về Đích package,
 *   or answer an oral question (never hijacks Human turns!).
 */
export function planNextAutoHostAction(
  state: OlympiaState,
  botSeatIds: Set<number>,
  now = Date.now()
): AutoHostEvaluation {
  if (state.stage !== "playing") {
    return { step: null, statusLabel: "Chờ bắt đầu trận", waitingForHuman: false };
  }
  if (state.banner || state.summaryState?.active || state.awardsState?.active) {
    return { step: null, statusLabel: "Đang chạy hiệu ứng sân khấu...", waitingForHuman: false };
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

    // Start frame if not started yet
    if (!kd.started || kd.phase === "intro" || kd.phase === "idle") {
      if (!kd.started) {
        return {
          step: {
            key: `ah:kd:start:${kd.segIdx}`,
            actionType: "kd:start",
            delayMs: 1100,
            statusText: `Mở lượt ${seg.label}`,
          },
          statusLabel: `Chuẩn bị ${seg.label}`,
          waitingForHuman: false,
        };
      }
      return {
        step: {
          key: `ah:kd:next:idle:${kd.segIdx}:${kd.qIdx}`,
          actionType: "kd:next",
          delayMs: 1100,
          statusText: "Mở câu hỏi Khởi Động",
        },
        statusLabel: "Đang mở câu hỏi...",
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
          delayMs: Math.max(1000, waitCooldown + 300),
          statusText: "Mở câu hỏi tiếp theo",
        },
        statusLabel: "Mở câu hỏi Khởi Động...",
        waitingForHuman: false,
      };
    }

    // Global 60s timer expired (O13-O22) -> finish turn
    if (kd.phase === "question" && kd.globalTimer && isTimerExpired(kd.globalTimer, now)) {
      return {
        step: {
          key: `ah:kd:finishGlobal:${kd.segIdx}`,
          actionType: "kd:finishTurn",
          delayMs: 1200,
          statusText: "Hết 60s — Kết thúc lượt",
        },
        statusLabel: "Hết giờ 60s, kết thúc lượt...",
        waitingForHuman: false,
      };
    }

    // Active question: if solo Human seat or Human buzzed -> PAUSE for Human/Host!
    if (kd.phase === "question" && kd.questionRevealed) {
      if (seg.kind === "solo" && typeof seg.seat === "number") {
        if (!botSeatIds.has(seg.seat)) {
          return {
            step: null,
            statusLabel: `Chờ ${seatName(seg.seat)} trả lời & Host chấm`,
            waitingForHuman: true,
          };
        }
        return {
          step: null,
          statusLabel: `Bot ${seatName(seg.seat)} đang suy nghĩ...`,
          waitingForHuman: false,
        };
      }
      // Shared / Turn Khởi Động
      if (kd.buzzedSeat != null) {
        if (!botSeatIds.has(kd.buzzedSeat)) {
          return {
            step: null,
            statusLabel: `${seatName(kd.buzzedSeat)} đã bấm chuông — Chờ Host chấm`,
            waitingForHuman: true,
          };
        }
        return {
          step: null,
          statusLabel: `Bot ${seatName(kd.buzzedSeat)} đang trả lời...`,
          waitingForHuman: false,
        };
      }
      // Nobody buzzed yet and timer expired (no globalTimer) -> auto wrong/skip after unlock
      if (!kd.globalTimer && isTimerExpired(kd.timer, now)) {
        const waitLock = kd.noBuzzWrongUnlockAt ? Math.max(0, kd.noBuzzWrongUnlockAt - now) : 0;
        return {
          step: {
            key: `ah:kd:nobuzz:${kd.segIdx}:${kd.qIdx}`,
            actionType: "kd:wrong",
            delayMs: Math.max(800, waitLock + 250),
            statusText: "Hết giờ không ai bấm chuông",
          },
          statusLabel: "Hết giờ câu hỏi chung...",
          waitingForHuman: false,
        };
      }
      return {
        step: null,
        statusLabel: "Đang chờ bấm chuông Khởi Động...",
        waitingForHuman: false,
      };
    }

    // After question graded ("result") -> advance to next question
    if (kd.phase === "result") {
      return {
        step: {
          key: `ah:kd:nextAfterResult:${kd.segIdx}:${kd.qIdx}`,
          actionType: "kd:next",
          delayMs: 1200,
          statusText: "Chuyển câu Khởi Động tiếp",
        },
        statusLabel: "Chuyển câu tiếp theo...",
        waitingForHuman: false,
      };
    }

    // Segment done -> move to next segment if available
    if (kd.phase === "segmentDone") {
      if (kd.segIdx + 1 < kd.segments.length) {
        return {
          step: {
            key: `ah:kd:nextSeg:${kd.segIdx}`,
            actionType: "kd:selectSegment",
            payload: { segIdx: kd.segIdx + 1 },
            delayMs: 2200,
            statusText: `Chuyển sang ${kd.segments[kd.segIdx + 1].label}`,
          },
          statusLabel: "Chuyển lượt Khởi Động kế tiếp...",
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

    // Reveal grid first
    if (!v.gridRevealed) {
      return {
        step: {
          key: "ah:vcnv:showGrid",
          actionType: "vcnv:showGrid",
          delayMs: 1300,
          statusText: "Mở bảng hàng ngang VCNV",
        },
        statusLabel: "Mở lưới hàng ngang...",
        waitingForHuman: false,
      };
    }

    // Selecting row
    if (v.currentRow < 0) {
      const selector = v.selectorSeat ?? 0;
      const unopened = v.rows
        .map((r, i) => ({ r, i }))
        .filter(({ r }) => !r.opened && !r.wrong);
      if (unopened.length === 0) {
        // Check center question #5 if available
        if (v.centerQuestion && !v.centerOpened && !v.centerWrong) {
          return {
            step: {
              key: "ah:vcnv:selectCenter",
              actionType: "vcnv:selectRow",
              payload: { row: 4 },
              delayMs: 1600,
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

    // Row selected: open question -> start 15s timer -> reveal -> grade
    const row = v.currentRow;
    const qRevealed =
      row === 4
        ? Boolean(v.centerQuestionRevealed)
        : Boolean(v.questionRevealedRows?.[row]);

    if (v.phase === "selecting" || (v.phase === "grid" && row >= 0) || (v.phase === "question" && !qRevealed)) {
      if (!qRevealed) {
        return {
          step: {
            key: `ah:vcnv:openQ:${row}`,
            actionType: "vcnv:openQuestion",
            delayMs: 1200,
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
            delayMs: 1400,
            statusText: "Bắt đầu đếm 15 giây",
          },
          statusLabel: "Bắt đầu đồng hồ 15s...",
          waitingForHuman: false,
        };
      }

      // Check if timer expired OR every non-eliminated seat has already submitted (when all seats are bots)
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
            delayMs: expired ? 900 : 1600,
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

    // Answers revealed -> auto-grade based on exact match
    if (v.phase === "answers") {
      const curRowDef = row === 4 ? v.centerQuestion : v.rows[row];
      const rawAns = row === 4 ? v.centerQuestion?.a ?? v.keyword : v.rows[row]?.answer ?? "";
      const primaryNorm = normalizeAnswer(rawAns);
      const altNorms = new Set(
        [primaryNorm, ...((curRowDef as any)?.acceptedAnswers ?? []).map((x: string) => normalizeAnswer(x))].filter(Boolean)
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
          delayMs: 2200,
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
            delayMs: 1200,
            statusText: "Chuẩn bị câu Tăng Tốc 1",
          },
          statusLabel: "Chuẩn bị câu Tăng Tốc 1...",
          waitingForHuman: false,
        };
      }
      return {
        step: {
          key: `ah:tt:show:${tt.qIdx}`,
          actionType: "tt:show",
          delayMs: 1300,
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
            delayMs: 1500,
            statusText: `Bắt đầu đồng hồ Tăng Tốc câu ${tt.qIdx + 1}`,
          },
          statusLabel: `Chuẩn bị chạy giờ câu ${tt.qIdx + 1}...`,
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
            delayMs: expired ? 900 : 1800,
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
          delayMs: 2000,
          statusText: `Chấm & cộng điểm Tăng Tốc câu ${tt.qIdx + 1}`,
        },
        statusLabel: "Chấm điểm Tăng Tốc...",
        waitingForHuman: false,
      };
    }

    if (tt.phase === "graded") {
      if (tt.qIdx + 1 < tt.questions.length) {
        return {
          step: {
            key: `ah:tt:next:${tt.qIdx + 1}`,
            actionType: "tt:next",
            delayMs: 3200,
            statusText: `Chuyển Tăng Tốc câu ${tt.qIdx + 2}`,
          },
          statusLabel: `Chuẩn bị câu Tăng Tốc ${tt.qIdx + 2}...`,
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
            delayMs: 1300,
            statusText: `Mời ${seatName(ownerSeat)} lên sân khấu`,
          },
          statusLabel: `Mời ${seatName(ownerSeat)} lên bục Về Đích...`,
          waitingForHuman: false,
        };
      }
      return {
        step: {
          key: `ah:vd:showPkg:${vd.turnIdx}:${ownerSeat}`,
          actionType: "vd:showPackageGraphic",
          delayMs: 1500,
          statusText: "Mở bảng chọn gói câu hỏi",
        },
        statusLabel: "Mở bảng chọn gói...",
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
          delayMs: 1600,
          statusText: "Mở câu hỏi Về Đích đầu tiên",
        },
        statusLabel: "Mở câu hỏi Về Đích...",
        waitingForHuman: false,
      };
    }

    if (vd.phase === "thinking") {
      if (!isTimerRunning(vd.timer) && !isTimerExpired(vd.timer, now)) {
        return {
          step: {
            key: `ah:vd:timer:${vd.turnIdx}:${vd.qIdx}`,
            actionType: "vd:timer",
            delayMs: ownerIsBot ? 1800 : 1500,
            statusText: "Bắt đầu tính giờ Về Đích",
          },
          statusLabel: "Bắt đầu đồng hồ Về Đích...",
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
            delayMs: 800,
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
      // If owner answered wrong and steal wasn't opened yet -> open steal!
      if (vd.lastVerdict === "wrong" && !vd.steal) {
        return {
          step: {
            key: `ah:vd:openSteal:${vd.turnIdx}:${vd.qIdx}`,
            actionType: "vd:openSteal",
            delayMs: 1100,
            statusText: "Mở 5 giây cướp điểm",
          },
          statusLabel: "Mở cửa sổ cướp điểm 5s...",
          waitingForHuman: false,
        };
      }
      const totalQs = vd.packages?.[ownerSeat]?.length ?? 3;
      if (vd.qIdx + 1 < totalQs) {
        return {
          step: {
            key: `ah:vd:nextQ:${vd.turnIdx}:${vd.qIdx + 1}`,
            actionType: "vd:startQuestion",
            delayMs: 2000,
            statusText: `Mở câu Về Đích ${vd.qIdx + 2}/${totalQs}`,
          },
          statusLabel: `Chuyển câu Về Đích ${vd.qIdx + 2}...`,
          waitingForHuman: false,
        };
      }
      return {
        step: {
          key: `ah:vd:finishTurn:${vd.turnIdx}:${ownerSeat}`,
          actionType: "vd:finishTurn",
          delayMs: 2000,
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
            delayMs: 2200,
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
            delayMs: 1600,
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
            delayMs: 1200,
            statusText: "Bắt đầu đồng hồ 15s CHP",
          },
          statusLabel: "Chạy giờ Câu hỏi phụ...",
          waitingForHuman: false,
        };
      }
    }
  }

  return { step: null, statusLabel: "Auto-Host đang theo dõi...", waitingForHuman: false };
}
