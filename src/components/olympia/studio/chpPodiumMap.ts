import type { OlympiaState } from "@/lib/olympia/types";

export interface ChpPodiumMapping {
  active: boolean;
  startPodium: number;
  endPodium: number;
  activePodiums: number[];
  podiumToSeat: Array<number | null>;
  seatToPodium: Record<number, number>;
}

/**
 * During Câu Hỏi Phụ (after `seatsConfirmed === true` and before `roundStatus.cauHoiPhu === "done"`),
 * visually relocates tied contestants to center podiums (preferring right-side podiums when the number
 * of unused podiums is odd). Unused podiums hide their contestant figure and display the Olympia logo.
 * Restores original seat-to-podium mapping automatically when Câu Hỏi Phụ finishes.
 */
export function getChpPodiumMapping(
  state: OlympiaState | null | undefined,
  totalSeats: number
): ChpPodiumMapping {
  const count = Math.max(1, totalSeats || state?.seats?.length || 4);
  const identity: ChpPodiumMapping = {
    active: false,
    startPodium: 0,
    endPodium: count - 1,
    activePodiums: Array.from({ length: count }, (_, i) => i),
    podiumToSeat: Array.from({ length: count }, (_, i) => i),
    seatToPodium: Object.fromEntries(Array.from({ length: count }, (_, i) => [i, i])),
  };

  if (
    !state ||
    state.currentRound !== "cauHoiPhu" ||
    !state.cauHoiPhu?.seatsConfirmed ||
    state.roundStatus?.cauHoiPhu === "done"
  ) {
    return identity;
  }

  const tiedSorted = Array.from(
    new Set((state.cauHoiPhu.tied || []).filter((s) => s >= 0 && s < count))
  ).sort((a, b) => a - b);

  const k = tiedSorted.length;
  if (k === 0 || k >= count) {
    return identity;
  }

  // Prefer center podiums; if unused count (count - k) is odd, put extra unused podium on left (prefer right side)
  const startPodium = Math.ceil((count - k) / 2);
  const endPodium = startPodium + k - 1;
  const podiumToSeat: Array<number | null> = Array.from({ length: count }, () => null);
  const seatToPodium: Record<number, number> = {};
  const activePodiums: number[] = [];

  for (let i = 0; i < k; i++) {
    const podiumIdx = startPodium + i;
    const seatId = tiedSorted[i];
    podiumToSeat[podiumIdx] = seatId;
    seatToPodium[seatId] = podiumIdx;
    activePodiums.push(podiumIdx);
  }

  return {
    active: true,
    startPodium,
    endPodium,
    activePodiums,
    podiumToSeat,
    seatToPodium,
  };
}
