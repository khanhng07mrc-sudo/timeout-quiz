"use client";

import type { OlympiaState } from "@/lib/olympia/types";
import { SEAT_COLORS, seatName } from "./ui";

export interface ChpDrawLotsBoardProps {
  state: OlympiaState;
  viewerRole: "display" | "player" | "host";
  viewerSeatId?: number;
  compact?: boolean;
  onPickCard?: (cardId: number) => void;
}

/**
 * Shared Câu Hỏi Phụ Draw-Lots ("Bốc Thăm May Mắn") board.
 * Renders identical card layout, buzzer order bar, and outcome labels across
 * DisplayScreen (Broadcast stage overlay) and PlayerPad (Interactive contestant view).
 */
export function ChpDrawLotsBoard({
  state,
  viewerRole,
  viewerSeatId,
  compact = false,
  onPickCard,
}: ChpDrawLotsBoardProps) {
  const cp = state.cauHoiPhu;
  const dl = cp?.drawLots;
  if (!cp || !dl) return null;

  const isWaitingBell = dl.phase === "waitingBell";
  const isPicking = dl.phase === "picking";
  const isRevealed = dl.phase === "revealed";
  const currentPickerSeat = isPicking ? (dl.buzzOrder[dl.currentPickerIdx] ?? null) : null;
  const isMyTurnToPick =
    viewerRole === "player" &&
    viewerSeatId != null &&
    isPicking &&
    currentPickerSeat === viewerSeatId;
  const allPicked = dl.cards.every((c) => c.pickedBySeat != null);
  const cardsCount = dl.cards.length;
  const gridColsClass =
    cardsCount <= 2
      ? "grid-cols-2 max-w-md mx-auto"
      : cardsCount === 3
      ? "grid-cols-3 max-w-2xl mx-auto"
      : "grid-cols-2 sm:grid-cols-4 max-w-3xl mx-auto";

  return (
    <div
      data-testid="chp-draw-lots-board"
      className={`w-full rounded-2xl border border-amber-400/50 bg-gradient-to-b from-[#0a132c]/95 via-[#070d20]/95 to-[#040712]/98 backdrop-blur-xl shadow-[0_18px_50px_rgba(0,0,0,0.85)] ${
        compact ? "p-2.5 space-y-2" : "p-3.5 sm:p-5 space-y-3"
      }`}
    >
      {/* 1. Header & Live Status Banner */}
      <div className="flex flex-col items-center text-center gap-1">
        <div className="inline-flex items-center gap-1.5 px-3 py-0.5 rounded-full bg-amber-500/20 border border-amber-300/50 text-amber-200 font-black uppercase tracking-widest text-[10px] sm:text-xs">
          <span>🎲</span>
          <span>BỐC THĂM MAY MẮN — CÂU HỎI PHỤ</span>
        </div>
        <div
          className={`font-black leading-snug ${
            compact ? "text-xs sm:text-sm" : "text-sm sm:text-lg"
          } ${
            isRevealed
              ? "text-emerald-300"
              : isMyTurnToPick
              ? "text-amber-300 animate-pulse"
              : "text-white"
          }`}
        >
          {isWaitingBell
            ? dl.bellOpen
              ? `🔔 BẤM CHUÔNG NGAY ĐỂ XẾP THỨ TỰ BỐC THĂM! (${dl.buzzOrder.length}/${cp.tied.length})`
              : "⏳ Chuẩn bị nhấn Bắt đầu để thí sinh bấm chuông xếp thứ tự bốc thăm..."
            : isPicking
            ? allPicked
              ? "✨ Tất cả thí sinh đã chọn xong lá thăm — Chuẩn bị lật mở!"
              : isMyTurnToPick
              ? "✋ ĐẾN LƯỢT BẠN! Hãy chạm chọn 1 lá thăm bên dưới"
              : `✋ Đang đến lượt ${currentPickerSeat != null ? seatName(state, currentPickerSeat) : "..."} chọn lá thăm (#${dl.currentPickerIdx + 1}/${dl.buzzOrder.length})`
            : dl.winnerSeat != null
            ? `🏆 CHÚC MỪNG ${seatName(state, dl.winnerSeat).toUpperCase()} — BẠN LÀ NGƯỜI CHIẾN THẮNG!`
            : "🎉 Đã mở toàn bộ lá thăm!"}
        </div>
      </div>

      {/* 2. Shared Buzzer Order Bar */}
      <div className="flex flex-wrap items-center justify-center gap-1.5">
        {cp.tied.map((sid, idx) => {
          const orderPos = dl.buzzOrder.indexOf(sid);
          const hasBuzzed = orderPos >= 0;
          const isCurPicker = isPicking && currentPickerSeat === sid;
          const isWin = isRevealed && dl.winnerSeat === sid;
          return (
            <div
              key={`${sid}-${idx}`}
              className={`px-2.5 py-1 rounded-xl border text-[11px] sm:text-xs font-bold flex items-center gap-1.5 transition-all ${
                isWin
                  ? "border-emerald-400 bg-emerald-500/25 text-emerald-100 shadow-[0_0_16px_rgba(16,185,129,0.5)]"
                  : isCurPicker
                  ? "border-amber-300 bg-amber-500/25 text-amber-100 shadow-[0_0_14px_rgba(251,191,36,0.45)] scale-105"
                  : hasBuzzed
                  ? "border-cyan-400/50 bg-cyan-950/50 text-cyan-100"
                  : "border-white/15 bg-white/5 text-slate-400"
              }`}
            >
              <span className="font-black text-amber-300">
                {hasBuzzed ? `#${orderPos + 1}` : "•"}
              </span>
              <span className="truncate max-w-[120px]">{seatName(state, sid)}</span>
            </div>
          );
        })}
      </div>

      {/* 3. Shared Envelope / Card Grid (Identical Structure on Display & PlayerPad) */}
      <div className={`grid ${gridColsClass} ${compact ? "gap-2" : "gap-2.5 sm:gap-3.5"} w-full`}>
        {dl.cards.map((card) => {
          const pickedSeat = card.pickedBySeat;
          const isPicked = pickedSeat != null;
          const pickerName = isPicked ? seatName(state, pickedSeat) : null;
          const pickerColor = isPicked ? SEAT_COLORS[pickedSeat % SEAT_COLORS.length] || "#fbbf24" : "#fbbf24";
          const canInteractivePick = isMyTurnToPick && !isPicked && Boolean(onPickCard);
          const cardRevealed = Boolean(card.revealed || isRevealed);
          const isWinnerCard = cardRevealed && card.outcome === "winner";

          const cardBaseClass = cardRevealed
            ? isWinnerCard
              ? "border-2 border-emerald-400 bg-gradient-to-b from-emerald-600/40 via-emerald-900/75 to-slate-950 shadow-[0_0_26px_rgba(16,185,129,0.6)]"
              : "border border-slate-500/50 bg-gradient-to-b from-slate-800/80 via-slate-900/90 to-slate-950 opacity-85"
            : isPicked
            ? "border-2 border-cyan-400/80 bg-gradient-to-b from-cyan-900/50 via-slate-900/95 to-slate-950 shadow-[0_0_18px_rgba(34,211,238,0.35)]"
            : canInteractivePick
            ? "border-2 border-amber-300 bg-gradient-to-b from-amber-500/30 via-[#1b2448] to-[#0a1026] shadow-[0_0_20px_rgba(251,191,36,0.45)] hover:scale-[1.03] active:scale-95 cursor-pointer"
            : "border border-amber-400/35 bg-gradient-to-b from-[#1a2244] via-[#101733] to-[#090d1f]";

          return (
            <button
              key={card.id}
              type="button"
              disabled={!canInteractivePick}
              onClick={() => {
                if (canInteractivePick) onPickCard?.(card.id);
              }}
              className={`relative rounded-2xl flex flex-col items-center justify-between text-center transition-all ${
                compact ? "p-2 min-h-[92px]" : "p-3 sm:p-4 min-h-[126px] sm:min-h-[146px]"
              } ${cardBaseClass} disabled:cursor-default`}
            >
              <div className="w-full flex items-center justify-between gap-1">
                <span className="text-[10px] sm:text-xs font-black uppercase tracking-wider text-amber-300/90">
                  Lá thăm #{card.id + 1}
                </span>
                {card.orderIndex != null && (
                  <span className="px-1.5 py-0.5 rounded bg-white/10 text-[9px] sm:text-[10px] font-black text-cyan-200">
                    Lượt {card.orderIndex}
                  </span>
                )}
              </div>

              <div className="my-auto py-1 flex flex-col items-center justify-center gap-1">
                {cardRevealed ? (
                  <>
                    <span className={compact ? "text-xl" : "text-2xl sm:text-3xl"}>
                      {isWinnerCard ? "🏆" : "💙"}
                    </span>
                    <span
                      className={`font-black leading-tight ${
                        compact ? "text-[11px] sm:text-xs" : "text-xs sm:text-sm"
                      } ${isWinnerCard ? "text-emerald-200" : "text-slate-200"}`}
                    >
                      {isWinnerCard
                        ? "Bạn là người chiến thắng!"
                        : "Cảm ơn đã tham gia chương trình!"}
                    </span>
                  </>
                ) : (
                  <>
                    <span className={compact ? "text-xl" : "text-2xl sm:text-3xl"}>
                      {isPicked ? "📩" : "✉️"}
                    </span>
                    <span className="text-[10px] sm:text-xs font-bold text-slate-300">
                      {canInteractivePick
                        ? "Chạm để chọn"
                        : isPicked
                        ? "Đã chọn (Chờ mở)"
                        : "Chưa chọn"}
                    </span>
                  </>
                )}
              </div>

              <div className="w-full pt-1 border-t border-white/10">
                {pickerName ? (
                  <span
                    className="inline-block max-w-full truncate font-black text-[11px] sm:text-xs"
                    style={{ color: pickerColor }}
                  >
                    {pickerName}
                  </span>
                ) : (
                  <span className="text-[10px] text-slate-500 font-semibold">— Trống —</span>
                )}
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
}
