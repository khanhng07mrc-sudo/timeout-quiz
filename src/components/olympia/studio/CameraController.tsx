"use client";

import { useRef, useEffect, useLayoutEffect, useMemo } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import * as THREE from "three";

export interface CameraPreset {
  id: number;
  label: string;
  pos: [number, number, number];
  target: [number, number, number];
  fov?: number;
}

/**
 * 10 Accurate Broadcast Camera Presets aligned with real VTV3 Studio S14 layout:
 * - CAM 1: Toàn Cảnh (Wide Studio View)
 * - CAM 2: Màn LED & Cổng Lục Giác
 * - CAM 3: Bục MC (Center Stage)
 * - CAM 4: Bục Vòng Nguyệt Quế (Tâm Phía Trước)
 * - CAM 5: Cận Cảnh TS 1 (Đỏ - Cánh Trái)
 * - CAM 6: Cận Cảnh TS 2 (Lam - Cánh Trái)
 * - CAM 7: Cận Cảnh TS 3 (Vàng - Cánh Trái)
 * - CAM 8: Cận Cảnh TS 4 (Lục - Cánh Trái)
 * - CAM 9: Cẩu Quay Toàn Cảnh (Jib Crane High-Angle)
 * - CAM 10: Vách Ký Hiệu Khoa Học
 */
import {
  getContestantArcParams as getSharedContestantArcParams,
  type ContestantArcParams,
} from "@/lib/olympia/entrance-geometry";
import type { OlympiaState } from "@/lib/olympia/types";

export type { ContestantArcParams };

export function hasActiveRoundContent(state: OlympiaState | null | undefined): boolean {
  if (
    !state ||
    state.stage !== "playing" ||
    !state.currentRound ||
    state.summaryState?.active ||
    state.roundStatus[state.currentRound] === "done"
  ) {
    return false;
  }

  switch (state.currentRound) {
    case "khoiDong": {
      const kd = state.khoiDong;
      if (!kd || !kd.started || kd.phase === "segmentDone" || kd.phase === "intro" || kd.qIdx < 0) return false;
      if (state.kdIntroTimer && (state.kdIntroTimer.remainingMs > 0 || state.kdIntroTimer.startedAt)) return false;
      return true;
    }
    case "vcnv": {
      const v = state.vcnv;
      if (!v) return false;
      if (v.currentRow < 0 && v.phase === "grid" && !v.answersRevealed && v.bells.length === 0) return false;
      return (
        v.currentRow >= 0 ||
        v.phase === "selecting" ||
        v.phase === "question" ||
        v.phase === "waitingAnswer" ||
        v.phase === "answers" ||
        v.phase === "done" ||
        Boolean(v.answersRevealed) ||
        v.bells.length > 0
      );
    }
    case "tangToc": {
      const tt = state.tangToc;
      if (!tt) return false;
      return tt.phase === "question" || tt.phase === "ranking" || tt.phase === "graded";
    }
    case "veDich": {
      const vd = state.veDich;
      if (!vd || vd.phase === "seatDone" || (vd.phase === "idle" && !vd.onStage)) return false;
      return (
        vd.phase === "choosing" ||
        vd.phase === "packageReady" ||
        vd.phase === "thinking" ||
        vd.phase === "stealing" ||
        vd.phase === "result" ||
        Boolean(vd.onStage)
      );
    }
    case "cauHoiPhu": {
      const chp = state.cauHoiPhu;
      if (!chp) return false;
      return chp.phase === "question" || chp.phase === "result" || chp.qIdx >= 0 || chp.buzzedSeat != null;
    }
    default:
      return false;
  }
}

export function isRoundPostIntroStandby(state: OlympiaState | null | undefined, now?: number): boolean {
  if (!state || state.stage !== "playing" || Boolean(state.banner)) return false;
  if (
    state.studioCameraManual ||
    state.summaryState?.active ||
    state.entranceState?.active
  ) {
    return false;
  }
  if (
    state.currentRound === "veDich" &&
    (Boolean(state.veDich?.onStage) ||
      (Boolean(state.veDich?.phase) && state.veDich?.phase !== "idle"))
  ) {
    return false;
  }
  if (state.currentRound === "khoiDong" && Boolean(state.khoiDong?.started)) {
    return false;
  }
  if (
    state.currentRound === "vcnv" &&
    (Boolean(state.vcnv?.gridRevealed) || (state.vcnv?.currentRow ?? -1) >= 0)
  ) {
    return false;
  }
  if (state.currentRound === "tangToc" && Boolean(state.tangToc?.phase) && state.tangToc?.phase !== "idle") {
    return false;
  }
  if (
    state.currentRound === "cauHoiPhu" &&
    state.cauHoiPhu &&
    (state.cauHoiPhu.phase !== "idle" || Boolean(state.cauHoiPhu.seatsConfirmed))
  ) {
    return false;
  }
  if (state.roundIntroDoneAt && now !== undefined) {
    const elapsed = (now - state.roundIntroDoneAt) / 1000;
    if (elapsed >= 0 && elapsed < 3.0) {
      return true;
    }
  }
  return false;
}

export function getContestantArcParams(totalSeats: number = 4): ContestantArcParams {
  return getSharedContestantArcParams(totalSeats);
}

export function getContestantPodiumWorldPos(
  seatId: number,
  totalSeats: number = 4,
  y: number = 0.22
): [number, number, number] {
  const activeCount = Math.min(8, Math.max(1, totalSeats || 4));
  const clampedSeat = Math.min(activeCount - 1, Math.max(0, seatId));
  const { radius, startPhi, endPhi } = getContestantArcParams(activeCount);
  const frac = activeCount === 1 ? 0.5 : clampedSeat / (activeCount - 1);
  const phi = startPhi + frac * (endPhi - startPhi);

  const px = +(-radius * Math.cos(phi)).toFixed(3);
  const pz = +(-0.5 - radius * Math.sin(phi)).toFixed(3);
  return [px, y, pz];
}

export function getContestantCameraPreset(
  seatId: number,
  totalSeats: number = 4,
  framing: "mcu" | "wide_with_podium" = "mcu"
): CameraPreset {
  const activeCount = Math.min(8, Math.max(1, totalSeats || 4));
  const clampedSeat = Math.min(activeCount - 1, Math.max(0, seatId));
  const { radius, startPhi, endPhi } = getContestantArcParams(activeCount);
  const frac = activeCount === 1 ? 0.5 : clampedSeat / (activeCount - 1);
  const phi = startPhi + frac * (endPhi - startPhi);

  const px = -radius * Math.cos(phi);
  const pz = -0.5 - radius * Math.sin(phi);

  const nx = Math.cos(phi);
  const nz = Math.sin(phi);

  const effPx = +(px + 0.22).toFixed(3);

  if (framing === "wide_with_podium") {
    // 0.75x (53.3° FOV) wide framing showing full contestant body + glowing podium scoreboard;
    // 1.25x (32.0° FOV) tightens maximally onto contestant upper body & head.
    const dist = 2.45;
    const camX = +(effPx + dist * nx).toFixed(3);
    const camY = 1.52;
    const camZ = +(pz + dist * nz).toFixed(3);
    return {
      id: clampedSeat < 4 ? 5 + clampedSeat : 25 + (clampedSeat - 4),
      label: `Cận Cảnh TS ${clampedSeat + 1} (Toàn Thân & Bảng Điểm)`,
      pos: [camX, camY, camZ],
      target: [effPx, 1.05, +pz.toFixed(3)],
      fov: 40,
    };
  }

  // Broadcast Medium Close-Up (MCU / Bust Shot) focused on contestant's chest & head:
  // - Closer distance (1.92m vs 2.45m) cleanly cuts adjacent contestant podiums out of the frame (no '1' or 'T' peeking at corners).
  // - Elevated target (1.40m vs 1.25m) and camera height (1.48m vs 1.34m) tucks the desk and podium base safely below the 2D Lower-Third banner.
  // - Offset X by +0.22m to track the visually shifted contestant podiums group exactly.
  const dist = 1.92;
  const camX = +(effPx + dist * nx).toFixed(3);
  const camY = 1.48;
  const camZ = +(pz + dist * nz).toFixed(3);

  const targetX = effPx;
  const targetY = 1.40;
  const targetZ = +pz.toFixed(3);

  return {
    id: clampedSeat < 4 ? 5 + clampedSeat : 25 + (clampedSeat - 4),
    label: `Cận Cảnh TS ${clampedSeat + 1}`,
    pos: [camX, camY, camZ],
    target: [targetX, targetY, targetZ],
    fov: 36,
  };
}

export function getContestantScreenCameraPreset(
  seatId: number,
  totalSeats: number = 4
): CameraPreset {
  const activeCount = Math.min(8, Math.max(1, totalSeats || 4));
  const clampedSeat = Math.min(activeCount - 1, Math.max(0, seatId));
  const { radius, startPhi, endPhi } = getContestantArcParams(activeCount);
  const frac = activeCount === 1 ? 0.5 : clampedSeat / (activeCount - 1);
  const phi = startPhi + frac * (endPhi - startPhi);

  const px = -radius * Math.cos(phi);
  const pz = -0.5 - radius * Math.sin(phi);

  const nx = Math.cos(phi);
  const nz = Math.sin(phi);
  // Tangent perpendicular vector (along contestant right shoulder)
  const tx = -nz;
  const tz = nx;

  // Screen desk center position (laptop screen & keyboard inside recessed bay)
  // Target centered between head (1.55m) and desk surface (0.90m) at targetY = 1.20m
  // Leaves comfortable broadcast headroom above the contestant's hair
  const effPx = +(px + 0.22).toFixed(3);
  const deskX = +(effPx - 0.12 * nx + 0.06 * tx).toFixed(3);
  const deskY = 1.20;
  const deskZ = +(pz - 0.12 * nz + 0.06 * tz).toFixed(3);

  // Broadcast 3/4 over-the-shoulder perspective (OTS):
  // Positioned at eye level (camY = 1.62m, camDist = 1.52m, tangentOffset = 0.48m)
  // Perfectly frames the contestant's full head with ample headroom, shoulders, polo shirt,
  // natural forward arm reach onto the desk/keyboard, glowing laptop screen, and illuminated formula LED wall.
  const camDist = 1.52;
  const tangentOffset = 0.48;
  const camX = +(effPx - camDist * nx + tangentOffset * tx).toFixed(3);
  const camY = 1.62;
  const camZ = +(pz - camDist * nz + tangentOffset * tz).toFixed(3);

  return {
    id: 16,
    label: `Màn Hình TS ${clampedSeat + 1}`,
    pos: [camX, camY, camZ],
    target: [deskX, deskY, deskZ],
  };
}

export function getWideStageCameraPreset(totalSeats: number = 4): CameraPreset {
  // Broad studio wide shot dynamically framed & balanced for totalSeats (4, 6, 8):
  // Centers contestant arc, Center Laurel Vitrine, MC Portal, and Right LED cleanly within [-0.85, +0.90] NDC.
  const count = Math.min(8, Math.max(1, totalSeats || 4));
  if (count >= 7) {
    return {
      id: 1,
      label: "Toàn Cảnh (8 Thí Sinh)",
      pos: [0.30, 3.70, 11.00],
      target: [-1.10, 1.45, -2.70],
      fov: 53,
    };
  }
  if (count >= 5) {
    return {
      id: 1,
      label: "Toàn Cảnh (6 Thí Sinh)",
      pos: [0.20, 3.65, 10.80],
      target: [-0.80, 1.45, -2.95],
      fov: 49,
    };
  }
  return {
    id: 1,
    label: "Toàn Cảnh",
    pos: [0.10, 3.60, 10.60],
    target: [-0.45, 1.45, -3.20],
    fov: 45,
  };
}

export function getWidePodiumsCameraPreset(totalSeats: number = 4): CameraPreset {
  // Straight-on perpendicular bisector shot (midPhi = 0.346 rad, inward normal [0.941, 0, 0.339])
  // facing directly into all contestants' faces at arc midpoint [-6.13, 1.22, -2.79] with >= 15% NDC margins.
  const count = Math.min(8, Math.max(1, totalSeats || 4));
  if (count >= 7) {
    return {
      id: 10,
      label: "Toàn Cảnh Bục Thí Sinh",
      pos: [2.77, 2.35, 0.42],
      target: [-6.13, 1.25, -2.79],
      fov: 52,
    };
  }
  if (count >= 5) {
    return {
      id: 10,
      label: "Toàn Cảnh Bục Thí Sinh",
      pos: [1.21, 2.25, -0.15],
      target: [-6.13, 1.25, -2.79],
      fov: 46,
    };
  }
  return {
    id: 10,
    label: "Toàn Cảnh Bục Thí Sinh",
    pos: [0.08, 2.15, -0.55],
    target: [-6.13, 1.25, -2.79],
    fov: 40,
  };
}

export function getWideStageLeftTiltedPreset(totalSeats: number = 4): CameraPreset {
  // Broad studio wide shot angled down towards Stage Left / Contestant Podiums
  const count = Math.min(8, Math.max(1, totalSeats || 4));
  return {
    id: 29,
    label: "Toàn Cảnh Nghiêng Trái Bục Thí Sinh",
    pos: [-1.80, 3.80, 12.00],
    target: [-2.80, 1.40, -2.00],
    fov: count >= 7 ? 48 : count >= 5 ? 44 : 40,
  };
}


export const OLYMPIA_CAM_PRESETS: Record<number, CameraPreset> = {
  1: getWideStageCameraPreset(4),
  2: {
    id: 2,
    label: "Màn LED Chữ Nhật",
    pos: [1.8, 2.6, 0.8],
    target: [6.65, 3.25, -2.10],
  },
  3: {
    id: 3,
    label: "Bục MC & Cổng Lục Giác",
    // Coaxial direct eye-level frontal angle along MC desk ([1.73, 0.22, -5.85]) & Hexagon Portal ([2.10, 0.22, -7.50]) normal
    // Legacy baseline: pos: [1.40, 1.52, -3.17], target: [2.02, 1.36, -5.95]
    pos: [1.13, 1.52, -3.17],
    target: [1.75, 1.36, -5.95],
    fov: 40,
  },
  4: {
    id: 4,
    label: "Bục Vòng Nguyệt Quế",
    pos: [0.2, 1.65, 5.6],
    target: [1.8, 0.75, 2.6],
  },
  5: getContestantCameraPreset(0, 4),
  6: getContestantCameraPreset(1, 4),
  7: getContestantCameraPreset(2, 4),
  8: getContestantCameraPreset(3, 4),
  9: {
    id: 9,
    label: "Cẩu Quay Jib",
    pos: [-1.4, 5.5, -0.6],
    target: [0.8, 1.8, -3.2],
  },
  10: getWidePodiumsCameraPreset(4),
  11: {
    id: 11,
    label: "Cam Cận Cảnh Cửa Trái Chào Sân",
    // Vị trí đối diện phía trước khán đài, xoay góc sang Cửa Trái, thấy trọn vòm cửa và đón đầu thí sinh
    pos: [0.00, 2.20, 5.20],
    target: [1.15, 2.05, 12.85],
    fov: 40,
  },
  12: {
    id: 12,
    label: "Cam Cận Cảnh Cửa Phải Chào Sân",
    // Vị trí đối diện phía trước khán đài, xoay góc sang Cửa Phải, thấy trọn vòm cửa và đón đầu thí sinh
    pos: [0.00, 2.20, 5.20],
    target: [-1.15, 2.05, 12.85],
    fov: 40,
  },
  13: {
    id: 13,
    label: "Cam Đứng Yên Bục Giữa Tạo Dáng",
    // Góc cố định toàn thân (Full Body Shot) lấy trọn vẹn từ vòng tròn vàng dưới chân đến đỉnh đầu thí sinh
    pos: [0.00, 1.70, 5.80],
    target: [0.00, 1.55, 10.20],
    fov: 42,
  },
  14: {
    id: 14,
    label: "Góc Thấp Khởi Động",
    // Floor level left of Laurel Vitrine, tilting up across stage
    pos: [-0.95, 0.40, 4.20],
    target: [-1.10, 1.65, -3.20],
  },
  15: {
    id: 15,
    label: "Về Đích - Trung 3/4 Thí Sinh & Màn LED Phải (VTV3)",
    // Authentic VTV3 Về Đích 3/4 shot: frames contestant at center dais on left third + Stage Right 16:9 LED screen on right
    pos: [-2.15, 1.72, 2.35],
    target: [1.65, 1.85, -0.85],
    fov: 44,
  },
  16: getContestantScreenCameraPreset(0, 4),
  17: {
    id: 17,
    label: "Về Đích - Cận Trung Trực Diện Mặt Thí Sinh (VTV3)",
    // Aligned 0° straight along VEDICH_SCREEN_FACE_ROT_Y gaze vector toward [-0.20, 1.38, -0.25]
    pos: [1.97, 1.54, -0.84],
    target: [-0.20, 1.38, -0.25],
    fov: 34,
  },
  19: {
    id: 19,
    label: "Cam Phía Trước Bám Theo Bước Xuống Cầu Thang",
    // Đặt phía trước sàn bục hướng lên phía khán đài, bám theo chính diện thí sinh bước xuống
    pos: [0.00, 1.45, 4.20],
    target: [0.00, 1.30, 8.50],
    fov: 40,
  },
  20: {
    id: 20,
    label: "Cung Vòm LED & Viền Vách Công Thức",
    // Raking wide perspective framing the vertical upward curved arch, Quizorra riser mounting pad & formula borders
    pos: [-1.80, 2.60, 3.20],
    target: [-5.60, 3.60, -3.80],
    fov: 38,
  },
  25: getContestantCameraPreset(4, 8),
  26: getContestantCameraPreset(5, 8),
  27: getContestantCameraPreset(6, 8),
  28: getContestantCameraPreset(7, 8),
  29: getWideStageLeftTiltedPreset(4),
  30: {
    id: 30,
    label: "Toàn Cảnh Bục Vinh Quang & 2 MC",
    pos: [0.00, 2.45, 6.25],
    target: [0.00, 1.38, -0.55],
    fov: 48,
  },
  31: {
    id: 31,
    label: "Cận Cảnh Bục Vinh Quang",
    // Balanced portrait framing the Champion's award board, face & full golden laurel wreath with clean headroom
    pos: [0.15, 2.08, 2.25],
    target: [0.00, 1.82, -0.60],
    fov: 36,
  },
  32: {
    id: 32,
    label: "2 MC Trên Sân Khấu Trao Giải",
    // Frames the presenting MCs standing beside the Victory Podium (instead of the empty rear MC desk!)
    pos: [-2.55, 2.05, 4.35],
    target: [0.45, 1.52, -0.45],
    fov: 44,
  },
};

export function getChpGroupCameraPreset(
  activePodiums: number[],
  totalSeats: number = 4
): CameraPreset {
  const activeCount = Math.min(8, Math.max(1, totalSeats || 4));
  const sorted = [...activePodiums].filter((p) => p >= 0 && p < activeCount).sort((a, b) => a - b);
  const first = sorted[0] ?? 0;
  const last = sorted[sorted.length - 1] ?? (activeCount - 1);
  const { startPhi, endPhi } = getContestantArcParams(activeCount);
  const fracFirst = activeCount === 1 ? 0.5 : first / (activeCount - 1);
  const fracLast = activeCount === 1 ? 0.5 : last / (activeCount - 1);
  const midPhi = startPhi + ((fracFirst + fracLast) / 2) * (endPhi - startPhi);

  const [x1, , z1] = getContestantPodiumWorldPos(first, activeCount);
  const [x2, , z2] = getContestantPodiumWorldPos(last, activeCount);
  const midX = +(((x1 + x2) / 2) + 0.22).toFixed(3);
  const midZ = +((z1 + z2) / 2).toFixed(3);

  const nx = Math.cos(midPhi);
  const nz = Math.sin(midPhi);
  const k = Math.max(1, sorted.length);
  const chordW = Math.hypot(x2 - x1, z2 - z1);

  // Tightly crop the CHP group shot so participating podiums fill the stage cleanly while
  // unused outer podiums remain clipped completely outside the 16:9 horizontal frame!
  let fov = 40;
  let dist = 4.95;
  if (k < activeCount) {
    fov = k === 1 ? 30 : k === 2 ? 29 : 31;
    const step = k > 1 ? chordW / (k - 1) : 1.25;
    const desiredHalfW = chordW / 2 + (k === 1 ? 0.56 : 0.58);
    const clipNeighborHalfW = chordW / 2 + Math.max(0.72, step - 0.36);
    const targetHalfW = Math.min(desiredHalfW, clipNeighborHalfW);
    const tanHalfH = (16 / 9) * Math.tan((fov * Math.PI) / 360);
    dist = +Math.max(1.95, Math.min(5.1, targetHalfW / Math.max(0.15, tanHalfH))).toFixed(3);
  }

  return {
    id: 31,
    label: `Cận Nhóm Câu Hỏi Phụ (${k} Bục)`,
    pos: [+(midX + dist * nx).toFixed(3), k < activeCount ? 1.48 : 1.62, +(midZ + dist * nz).toFixed(3)],
    target: [midX, k < activeCount ? 1.24 : 1.14, midZ],
    fov,
  };
}

interface CameraControllerProps {
  totalSeats?: number;
  activeSeat?: number;
  chpActivePodiums?: number[];
  sweepProgress?: number;
  camAngle: number;
  transitionMode?: "CUT" | "MORPH";
  pushInProgress?: number;
  ptzYaw?: number;
  ptzPitch?: number;
  ptzZoom?: number;
  ptzPanX?: number;
  ptzPanY?: number;
  livePtzRef?: React.MutableRefObject<Record<number, { yaw: number; pitch: number; zoom: number; panX: number; panY: number }>>;
  introStartedAt?: number | null;
  roundIntroDoneAt?: number | null;
  kdStartCooldownUntil?: number | null;
  isIdleLobby?: boolean;
  isPostIntroStandby?: boolean;
  isManualCamera?: boolean;
  serverNow?: () => number;
  qIdx?: number;
  questionRevealed?: boolean;
  veDichChoreo?: VeDichChoreoInput;
}

export interface VeDichChoreoInput {
  active: boolean;
  phase: string;
  onStage: boolean;
  onStageAt?: number | null;
  packageReadyAt?: number;
  hopeStarActive?: boolean;
  timerStartedAt?: number | null;
  timerRemainingMs?: number | null;
  timerTotalMs?: number;
  qIdx?: number;
  turnIdx?: number;
}

export interface VeDichChoreographyFrame {
  phaseMode: "widePan" | "cam17Zoom";
  elSec: number;
  sweepSec: number;
  pos: [number, number, number];
  target: [number, number, number];
  fov: number;
}

/**
 * Pure 60fps VTV3 Về Đích 2-phase broadcast choreography evaluator:
 * - Phase 1 (0 -> sweepSec = 7.0s for 15s/20s/30s): front-right wide studio pan past the Laurel Wreath
 *   vitrine [1.8, 0.18, 2.6] (sweeping cleanly off bottom-left) while showing all 4 podiums,
 *   active contestant on center dais, and MCs + hexagon portal on the right.
 * - Phase 2 (>= sweepSec): single 0ms hard cut to CAM 17 slow contestant zoom-in until timer ends.
 *   Pre-timer reading (timerStartedAt == null && remainingMs === totalMs) holds Phase 1 start cleanly,
 *   and pause/resume preserves exact elapsed position without snapping.
 */
export function evaluateVeDichChoreographyFrame(
  veDichChoreo: Pick<VeDichChoreoInput, "timerStartedAt" | "timerRemainingMs" | "timerTotalMs">,
  nowMs: number,
  aspect: number = 16 / 9
): VeDichChoreographyFrame {
  const totalMs = Math.max(1, veDichChoreo.timerTotalMs ?? 15000);
  const baseRemainingMs =
    veDichChoreo.timerRemainingMs != null
      ? Math.min(totalMs, Math.max(0, veDichChoreo.timerRemainingMs))
      : totalMs;
  const remMs =
    veDichChoreo.timerStartedAt != null
      ? Math.max(0, baseRemainingMs - Math.max(0, nowMs - veDichChoreo.timerStartedAt))
      : baseRemainingMs;
  const elSec = Math.max(0, (totalMs - remMs) / 1000);
  const totalSec = totalMs / 1000;
  const sweepSec = Math.min(7.0, Math.max(2.5, totalSec * 0.65));

  let pos: [number, number, number];
  let target: [number, number, number];
  let baseFov: number;
  let phaseMode: "widePan" | "cam17Zoom";

  if (elSec < sweepSec) {
    phaseMode = "widePan";
    const u = Math.min(1, Math.max(0, elSec / sweepSec));
    const sm = u * u * (3 - 2 * u);
    pos = [
      THREE.MathUtils.lerp(3.85, 4.25, sm),
      THREE.MathUtils.lerp(1.54, 1.66, sm),
      THREE.MathUtils.lerp(6.20, 2.50, sm),
    ];
    target = [
      THREE.MathUtils.lerp(0.05, -0.20, sm),
      THREE.MathUtils.lerp(1.22, 1.26, sm),
      THREE.MathUtils.lerp(-1.50, -1.60, sm),
    ];
    baseFov = THREE.MathUtils.lerp(46, 40, sm);
  } else {
    phaseMode = "cam17Zoom";
    const remSpan = Math.max(2.0, totalSec - sweepSec);
    const zU = Math.min(1, Math.max(0, (elSec - sweepSec) / remSpan));
    const zSm = zU * zU * (3 - 2 * zU);
    pos = [
      THREE.MathUtils.lerp(2.10, 1.72, zSm),
      THREE.MathUtils.lerp(1.52, 1.54, zSm),
      THREE.MathUtils.lerp(-0.88, -0.78, zSm),
    ];
    target = [
      THREE.MathUtils.lerp(-0.20, -0.20, zSm),
      THREE.MathUtils.lerp(1.44, 1.48, zSm),
      THREE.MathUtils.lerp(-0.25, -0.25, zSm),
    ];
    baseFov = THREE.MathUtils.lerp(34, 27, zSm);
  }

  let fov = baseFov;
  const targetAspect = 16 / 9;
  if (aspect > 0 && aspect < targetAspect) {
    const radBase = (baseFov * Math.PI) / 360;
    const radAdp = 2 * Math.atan(Math.tan(radBase) * (targetAspect / Math.max(0.48, aspect)));
    fov = Math.min(72, Math.max(baseFov, (radAdp * 180) / Math.PI));
  }

  return {
    phaseMode,
    elSec,
    sweepSec,
    pos,
    target,
    fov,
  };
}

// Reusable scratch vectors hoisted outside useFrame to eliminate garbage collection sweeps in 60fps frame loop
const _cam1Pos = new THREE.Vector3();
const _cam1Target = new THREE.Vector3();
const _mcClosePos = new THREE.Vector3();
const _mcCloseTarget = new THREE.Vector3();
const _curPos = new THREE.Vector3();
const _curTarget = new THREE.Vector3();

// Intro Sequence Waypoints (Coaxial straight-on along rotY = -0.25 rad normal + 1:1 MC Dolly & Track)
// _mcTightPos / _mcTightTarget: Coaxial deep zoom into Hexagon Portal so empty MC desk (top Y <= 1.26m) is >54cm below frustum
export const _mcTightPos = new THREE.Vector3(2.98, 2.02, -6.65);
export const _mcTightTarget = new THREE.Vector3(3.48, 2.18, -8.59);
// _mcMediumPos / _mcMediumTarget: Coaxial wide-portal framing at t = 1.5s catching both MCs stepping outside left & right portal edges
export const _mcMediumPos = new THREE.Vector3(1.95, 1.86, -2.50);
export const _mcMediumTarget = new THREE.Vector3(3.32, 1.38, -7.90);
// _introTrackMidPos / _introTrackMidTarget: Bezier control waypoint tracking the 1:1 midpoint of both MCs walking across stage floor
export const _introTrackMidPos = new THREE.Vector3(0.95, 2.02, 1.65);
export const _introTrackMidTarget = new THREE.Vector3(1.85, 1.24, -3.80);
export const _wideStagePos = new THREE.Vector3(0.00, 4.40, 13.00);
export const _wideStageTarget = new THREE.Vector3(-0.60, 1.80, -3.80);
export const _centerStagePos = new THREE.Vector3(0.00, 1.95, 4.60);
export const _centerStageTarget = new THREE.Vector3(0.00, 1.15, -0.30);

// Opening Central Floor Focused & Crane Up Waypoints (0.0s - 7.0s, VTV3 Olympia 27 Broadcast Parity):
// Phase 1 (0.0s - 2.5s): Pitched downwards (~18-20°) focused precisely on central stage floor disc and laurel wreath / fire burst (Images 1-3)
export const _introFloorFocusPos = new THREE.Vector3(-1.75, 1.45, 3.10);
export const _introFloorFocusTarget = new THREE.Vector3(0.00, 0.188, -0.50);
// Phase 2 (2.5s - 7.0s): Crane elevates and smoothly tilts up as cyan bloom opens, revealing both MCs at center background (Image 4)
export const _introCraneUpPos = new THREE.Vector3(-1.20, 1.65, 4.20);
export const _introCraneUpTarget = new THREE.Vector3(0.00, 1.25, 0.00);
// Phase 3 (Center MC American shot waist-up, upper thighs, zero feet in frame)
export const _frontCenterMCPos = new THREE.Vector3(0.00, 1.35, 2.75);
export const _frontCenterMCTarget = new THREE.Vector3(0.00, 1.20, 0.00);
// Aliases for backwards compatibility with existing references
export const _introLowGroundPos = _introFloorFocusPos;
export const _introLowGroundTarget = _introFloorFocusTarget;
export const _introMidGroundPos = _introCraneUpPos;
export const _introMidGroundTarget = _introCraneUpTarget;

const _sweepStartPos = new THREE.Vector3();
const _sweepStartTarget = new THREE.Vector3();
const _sweepEndPos = new THREE.Vector3(0.00, 3.80, 11.80);
const _sweepEndTarget = new THREE.Vector3(-0.60, 1.80, -3.80);
const _effectivePos = new THREE.Vector3();
const _dir = new THREE.Vector3();
const _finalPos = new THREE.Vector3();
const _finalTarget = new THREE.Vector3();
const _panForward = new THREE.Vector3();
const _panRight = new THREE.Vector3();
const _panUp = new THREE.Vector3();
const _panOffset = new THREE.Vector3();
const _offset = new THREE.Vector3();
const _right = new THREE.Vector3();
const _axisY = new THREE.Vector3(0, 1, 0);
const _axisX = new THREE.Vector3(1, 0, 0);

export function CameraController({
  camAngle = 1,
  totalSeats = 4,
  activeSeat = 0,
  chpActivePodiums,
  sweepProgress,
  transitionMode = "CUT",
  pushInProgress = 0,
  ptzYaw = 0,
  ptzPitch = 0,
  ptzZoom = 1.0,
  ptzPanX = 0,
  ptzPanY = 0,
  livePtzRef,
  introStartedAt = null,
  roundIntroDoneAt = null,
  kdStartCooldownUntil = null,
  isIdleLobby = false,
  isPostIntroStandby = false,
  isManualCamera = false,
  serverNow,
  qIdx,
  questionRevealed,
  veDichChoreo,
}: CameraControllerProps) {
  const { camera, size } = useThree();

  const currentPos = useRef(new THREE.Vector3(0, 2.5, 8.4));
  const currentTarget = useRef(new THREE.Vector3(0, 1.8, -2.8));
  const lastZoomRef = useRef(ptzZoom);
  const postIntroStandbyStartRef = useRef<number | null>(null);

  useEffect(() => {
    if (isPostIntroStandby) {
      postIntroStandbyStartRef.current = serverNow ? serverNow() : Date.now();
    } else {
      postIntroStandbyStartRef.current = null;
    }
  }, [isPostIntroStandby, serverNow]);

  const effectiveTotalSeats = totalSeats || 4;
  const isContestantCam =
    (camAngle >= 5 && camAngle <= 8) ||
    (camAngle >= 25 && camAngle <= 28);
  const targetPreset = useMemo(
    () =>
      isContestantCam
        ? getContestantCameraPreset(
            camAngle >= 25 ? camAngle - 25 + 4 : camAngle - 5,
            effectiveTotalSeats
          )
        : camAngle === 1
        ? getWideStageCameraPreset(effectiveTotalSeats)
        : camAngle === 10
        ? getWidePodiumsCameraPreset(effectiveTotalSeats)
        : camAngle === 16
        ? getContestantScreenCameraPreset(activeSeat, effectiveTotalSeats)
        : camAngle === 18
        ? getContestantCameraPreset(activeSeat, effectiveTotalSeats, "wide_with_podium")
        : camAngle === 29
        ? getWideStageLeftTiltedPreset(effectiveTotalSeats)
        : camAngle === 31
        ? getChpGroupCameraPreset(
            chpActivePodiums && chpActivePodiums.length > 0
              ? chpActivePodiums
              : Array.from({ length: effectiveTotalSeats }, (_, i) => i),
            effectiveTotalSeats
          )
        : (OLYMPIA_CAM_PRESETS[camAngle] || getWideStageCameraPreset(effectiveTotalSeats)),
    [camAngle, activeSeat, effectiveTotalSeats, isContestantCam, chpActivePodiums]
  );
  const targetPos = useMemo(
    () => {
      if (isIdleLobby && camAngle === 3) return _mcTightPos.clone();
      return new THREE.Vector3(...targetPreset.pos);
    },
    [isIdleLobby, camAngle, targetPreset]
  );
  const targetLookAt = useMemo(
    () => {
      if (isIdleLobby && camAngle === 3) return _mcTightTarget.clone();
      return new THREE.Vector3(...targetPreset.target);
    },
    [isIdleLobby, camAngle, targetPreset]
  );

  const prevCamAngleRef = useRef<number>(camAngle);
  const prevActiveSeatRef = useRef<number>(activeSeat);
  const prevVdThinkingActiveRef = useRef<boolean>(false);
  const smoothPushRef = useRef<number>(pushInProgress);
  const prevQIdxRef = useRef<number>(qIdx ?? -1);
  const prevRevealedRef = useRef<boolean>(questionRevealed ?? false);
  const questionZoomStartRef = useRef<number>(0);
  const kdZoomActiveRef = useRef<number | null>(null);
  const completedKdOrbitCooldownRef = useRef<number | null>(null);
  const morphAnimRef = useRef<{
    active: boolean;
    startPos: THREE.Vector3;
    startTarget: THREE.Vector3;
    startFov: number;
    startedAtPerf: number;
    durationMs: number;
    toCam: number;
  } | null>(null);

  // Handle instant cut synchronously before paint on camera or seat switch when mode is CUT,
  // and 0ms CAM 14 -> CAM 10 CUT at t = 3.5s (zero wrong-frame flicker)
  useLayoutEffect(() => {
    const isCamChanged = prevCamAngleRef.current !== camAngle;
    const isSeatChanged = prevActiveSeatRef.current !== activeSeat;
    const isSummarySeatCut = camAngle === 18 && sweepProgress == null && isSeatChanged;
    const isVeDichThinkingChoreo = Boolean(
      veDichChoreo?.active &&
        !isManualCamera &&
        transitionMode === "CUT" &&
        camAngle === 17 &&
        veDichChoreo.phase === "thinking"
    );
    const isEnteringVdThinking = isVeDichThinkingChoreo && !prevVdThinkingActiveRef.current;

    if (transitionMode === "MORPH" && camAngle === 1 && isCamChanged) {
      morphAnimRef.current = {
        active: true,
        startPos: currentPos.current.clone(),
        startTarget: currentTarget.current.clone(),
        startFov: camera instanceof THREE.PerspectiveCamera ? camera.fov : 40,
        startedAtPerf: typeof performance !== "undefined" ? performance.now() : Date.now(),
        durationMs: 2800,
        toCam: 1,
      };
    } else if (transitionMode === "CUT" || camAngle !== 1) {
      morphAnimRef.current = null;
    }

    if (!isContestantCam || isManualCamera) {
      kdZoomActiveRef.current = null;
    }

    if (isVeDichThinkingChoreo && (isCamChanged || isSeatChanged || isEnteringVdThinking)) {
      const nowVd = serverNow ? serverNow() : Date.now();
      const aspect = size.width / Math.max(1, size.height);
      const frame = evaluateVeDichChoreographyFrame(veDichChoreo!, nowVd, aspect);
      currentPos.current.set(...frame.pos);
      currentTarget.current.set(...frame.target);
      camera.position.copy(currentPos.current);
      camera.lookAt(currentTarget.current);
      if (camera instanceof THREE.PerspectiveCamera) {
        camera.fov = Math.min(85, Math.max(12, frame.fov));
        camera.updateProjectionMatrix();
      }
      smoothPushRef.current = 0;
      questionZoomStartRef.current = 0;
      prevCamAngleRef.current = camAngle;
      prevActiveSeatRef.current = activeSeat;
      prevVdThinkingActiveRef.current = true;
      return;
    }

    prevVdThinkingActiveRef.current = isVeDichThinkingChoreo;

    if ((isCamChanged || isSeatChanged) && !isVeDichThinkingChoreo) {
      if (prevCamAngleRef.current === 14 && camAngle !== 14) {
        // 0ms hard CUT from CAM 14 to CAM 10 (all podiums) at t = 3.5s
        const cam10 = getWidePodiumsCameraPreset(effectiveTotalSeats);
        currentPos.current.set(...cam10.pos);
        currentTarget.current.set(...cam10.target);
        camera.position.copy(currentPos.current);
        camera.lookAt(currentTarget.current);
        if (camera instanceof THREE.PerspectiveCamera && cam10.fov) {
          camera.fov = cam10.fov;
          camera.updateProjectionMatrix();
        }
        kdZoomActiveRef.current = isContestantCam && kdStartCooldownUntil ? kdStartCooldownUntil : null;
      } else {
        const isMcHandoff = prevCamAngleRef.current === 3 || camAngle === 3;
        if ((transitionMode === "CUT" || isMcHandoff || isSummarySeatCut) && !isPostIntroStandby) {
          currentPos.current.copy(targetPos);
          currentTarget.current.copy(targetLookAt);
          camera.position.copy(targetPos);
          camera.lookAt(targetLookAt);
          if (camera instanceof THREE.PerspectiveCamera && targetPreset.fov) {
            const initPush = Math.max(0, Math.min(1.0, pushInProgress));
            const zoomFactor =
              camAngle === 18
                ? 0.75 + initPush * 0.50
                : camAngle === 30
                  ? 1.0 + initPush * 0.42
                  : camAngle === 31
                    ? 1.0 + initPush * 0.25
                    : 1.0 + initPush * 0.12;
            camera.fov = Math.min(85, Math.max(12, targetPreset.fov / zoomFactor));
            camera.updateProjectionMatrix();
          }
        }
      }
      if (transitionMode === "CUT" || isCamChanged) {
        smoothPushRef.current = Math.max(0, Math.min(1.0, pushInProgress));
        questionZoomStartRef.current = 0;
      } else {
        smoothPushRef.current = isSummarySeatCut ? 0.0 : pushInProgress;
      }
      prevCamAngleRef.current = camAngle;
      prevActiveSeatRef.current = activeSeat;
    }
  }, [camAngle, activeSeat, transitionMode, targetPos, targetLookAt, targetPreset.fov, isPostIntroStandby, pushInProgress, camera, effectiveTotalSeats, isContestantCam, isManualCamera, kdStartCooldownUntil, veDichChoreo, serverNow, size.width, size.height, sweepProgress]);

  useFrame((_, delta) => {
    const livePtz = livePtzRef?.current?.[camAngle];
    const effYaw = livePtz ? livePtz.yaw : ptzYaw;
    const effPitch = livePtz ? livePtz.pitch : ptzPitch;
    const effZoom = livePtz ? livePtz.zoom : ptzZoom;
    const effPanX = livePtz ? livePtz.panX : ptzPanX;
    const effPanY = livePtz ? livePtz.panY : ptzPanY;

    // Smooth push-in zoom:
    // Track Khởi Động active question and cleanly manage zoom-in lifecycle:
    const isKdActive = qIdx != null && qIdx >= 0 && Boolean(questionRevealed);
    const isNewQuestion = isKdActive && (qIdx !== prevQIdxRef.current || !prevRevealedRef.current);
    const isSummarySeatCut = camAngle === 18 && prevActiveSeatRef.current !== activeSeat;
    const isCamChanged = prevCamAngleRef.current !== camAngle;

    // 0a. Khởi Động 0s -> 3.5s: CAM 14 low-left Laurel Wreath sweep
    // Overrides manual camera during kd:start so the floor sweep always plays cleanly.
    if (kdStartCooldownUntil) {
      const now = serverNow ? serverNow() : Date.now();
      if (now < kdStartCooldownUntil) {
        const cam14 = OLYMPIA_CAM_PRESETS[14];
        _sweepStartPos.set(...cam14.pos);
        _sweepStartTarget.set(...cam14.target);

        const duration = 3500;
        const elapsed = Math.max(0, duration - (kdStartCooldownUntil - now));
        const t = Math.min(1.0, elapsed / duration);
        const smoothT = t * t * (3 - 2 * t);

        _curPos.lerpVectors(_sweepStartPos, _sweepEndPos, smoothT);
        _curTarget.lerpVectors(_sweepStartTarget, _sweepEndTarget, smoothT);

        currentPos.current.copy(_curPos);
        currentTarget.current.copy(_curTarget);
        camera.position.copy(_curPos);
        camera.lookAt(_curTarget);

        if (camera instanceof THREE.PerspectiveCamera) {
          const baseFov = cam14.fov ?? 43;
          const aspect = size.width / Math.max(1, size.height);
          const targetAspect = 16 / 9;
          let nextFov = baseFov;
          if (aspect < targetAspect) {
            const radBase = (baseFov * Math.PI) / 360;
            const radAdp = 2 * Math.atan(Math.tan(radBase) * (targetAspect / Math.max(0.48, aspect)));
            nextFov = Math.min(72, Math.max(baseFov, (radAdp * 180) / Math.PI));
          }
          const targetFov = Math.min(85, Math.max(12, nextFov / Math.max(0.25, ptzZoom)));
          if (Math.abs(camera.fov - targetFov) > 1e-4) {
            camera.fov = targetFov;
            camera.updateProjectionMatrix();
          }
        }

        prevQIdxRef.current = -1;
        prevRevealedRef.current = false;
        questionZoomStartRef.current = 0;
        smoothPushRef.current = 0.0;
        prevCamAngleRef.current = camAngle;
        prevActiveSeatRef.current = activeSeat;
        return;
      }
    }

    // 0a-bridge: At t >= 3.5s while awaiting React tick from CAM 14 -> CAM 10 / contestant cam,
    // lock directly onto CAM 10 so we never flash static CAM 14 (_sweepStartPos) for even 1 frame.
    if (kdStartCooldownUntil && camAngle === 14 && !isManualCamera) {
      const now = serverNow ? serverNow() : Date.now();
      if (now >= kdStartCooldownUntil) {
        const cam10 = getWidePodiumsCameraPreset(effectiveTotalSeats);
        currentPos.current.set(...cam10.pos);
        currentTarget.current.set(...cam10.target);
        camera.position.copy(currentPos.current);
        camera.lookAt(currentTarget.current);
        if (camera instanceof THREE.PerspectiveCamera && cam10.fov) {
          camera.fov = cam10.fov;
          camera.updateProjectionMatrix();
        }
        return;
      }
    }

    // 0b. Khởi Động 3.5s -> 6.0s (Lượt Riêng): 0ms CUT to CAM 10 at 3.5s, then smooth 2.5s CURVED ORBIT to targetContestantCam
    // The orbit follows a nonlinear arc (circular interpolation via slerp on a horizontal arc around
    // the stage center), giving the feeling of a crane/dolly swinging around the contestant arc rather
    // than a cheap linear cross-stage slide.
    if (!isContestantCam) {
      if (kdZoomActiveRef.current != null) {
        completedKdOrbitCooldownRef.current = kdZoomActiveRef.current;
      }
      kdZoomActiveRef.current = null;
    } else if (
      prevCamAngleRef.current === 14 &&
      camAngle !== 14 &&
      kdStartCooldownUntil &&
      completedKdOrbitCooldownRef.current !== kdStartCooldownUntil
    ) {
      kdZoomActiveRef.current = kdStartCooldownUntil;
    }

    if (
      kdZoomActiveRef.current != null &&
      kdStartCooldownUntil === kdZoomActiveRef.current &&
      isContestantCam
    ) {
      const now = serverNow ? serverNow() : Date.now();
      if (now >= kdStartCooldownUntil && now < kdStartCooldownUntil + 2500) {
        const cam10 = getWidePodiumsCameraPreset(effectiveTotalSeats);
        const zoomElapsed = Math.max(0, (now - kdStartCooldownUntil) / 1000);
        const tZoom = Math.min(1.0, zoomElapsed / 2.5);
        // Nonlinear smoothstep for orbit arc (feels like a curved dolly sweep)
        const smoothZoom = tZoom * tZoom * (3 - 2 * tZoom);

        // Circular arc interpolation: rotate camera position around stage vertical axis
        // Start: CAM 10 position (wide all-podiums), End: target contestant cam position
        // Midpoint arc is elevated slightly (+0.3m) to give cinematic crane feel
        const startPos = new THREE.Vector3(...cam10.pos);
        const endPos = targetPos.clone();
        const startTarget = new THREE.Vector3(...cam10.target);
        const endTarget = targetLookAt.clone();

        // Arc center: midpoint of start and end, projected to XZ plane
        const arcMidPos = startPos.clone().lerp(endPos, 0.5);
        // Add cinematic arc lift: raise the midpoint 0.4m above the lerp path
        const arcLiftedMidPos = arcMidPos.clone();
        arcLiftedMidPos.y += 0.4 * Math.sin(Math.PI * smoothZoom);

        // Quadratic bezier: P(t) = (1-t)^2 * P0 + 2*(1-t)*t * P1 + t^2 * P2
        const oneMinusT = 1.0 - smoothZoom;
        _curPos.set(
          oneMinusT * oneMinusT * startPos.x + 2 * oneMinusT * smoothZoom * arcLiftedMidPos.x + smoothZoom * smoothZoom * endPos.x,
          oneMinusT * oneMinusT * startPos.y + 2 * oneMinusT * smoothZoom * arcLiftedMidPos.y + smoothZoom * smoothZoom * endPos.y,
          oneMinusT * oneMinusT * startPos.z + 2 * oneMinusT * smoothZoom * arcLiftedMidPos.z + smoothZoom * smoothZoom * endPos.z,
        );
        _curTarget.lerpVectors(startTarget, endTarget, smoothZoom);

        currentPos.current.copy(_curPos);
        currentTarget.current.copy(_curTarget);
        camera.position.copy(_curPos);
        camera.lookAt(_curTarget);

        if (camera instanceof THREE.PerspectiveCamera) {
          const cam10Fov = cam10.fov ?? 40;
          const endFov = targetPreset.fov ?? 36;
          let nextFov = THREE.MathUtils.lerp(cam10Fov, endFov, smoothZoom);
          const aspect = size.width / Math.max(1, size.height);
          const targetAspect = 16 / 9;
          if (aspect < targetAspect) {
            const radBase = (nextFov * Math.PI) / 360;
            const radAdp = 2 * Math.atan(Math.tan(radBase) * (targetAspect / Math.max(0.48, aspect)));
            nextFov = Math.min(72, Math.max(nextFov, (radAdp * 180) / Math.PI));
          }
          const targetFov = Math.min(85, Math.max(12, nextFov / Math.max(0.25, ptzZoom)));
          if (Math.abs(camera.fov - targetFov) > 1e-4) {
            camera.fov = targetFov;
            camera.updateProjectionMatrix();
          }
        }

        // Q1 collision guard: absorb isNewQuestion cleanly without snapping, schedule 7.5s push-in at t = 6.0s
        if (isNewQuestion) {
          prevQIdxRef.current = qIdx ?? -1;
          prevRevealedRef.current = Boolean(questionRevealed);
          questionZoomStartRef.current = kdStartCooldownUntil + 2500;
          smoothPushRef.current = 0.0;
        } else if (!questionRevealed && prevRevealedRef.current) {
          prevRevealedRef.current = false;
          questionZoomStartRef.current = 0;
        }
        prevCamAngleRef.current = camAngle;
        prevActiveSeatRef.current = activeSeat;
        return;
      } else {
        completedKdOrbitCooldownRef.current = kdZoomActiveRef.current;
        kdZoomActiveRef.current = null;
      }
    }

    if (isNewQuestion) {
      prevQIdxRef.current = qIdx ?? -1;
      prevRevealedRef.current = Boolean(questionRevealed);
      const now = serverNow ? serverNow() : Date.now();
      // Guard question zoom so it only runs when isContestantCam is active
      questionZoomStartRef.current = isContestantCam ? now : 0;
      // Snap reset to 1.0x (push = 0) immediately on frame 0 of the new question:
      // Eliminates the 0.5-1.0s backward damping jerk from 1.25x to 1.0x
      smoothPushRef.current = 0.0;
      prevCamAngleRef.current = camAngle;
    } else if (isSummarySeatCut) {
      // Hard CUT on score summary when advancing to next contestant:
      // Instantly snap position and target, reset smooth push to 0.0, avoiding any glide across stage
      prevActiveSeatRef.current = activeSeat;
      prevCamAngleRef.current = camAngle;
      smoothPushRef.current = 0.0;
      questionZoomStartRef.current = 0;
      currentPos.current.copy(targetPos);
      currentTarget.current.copy(targetLookAt);
      camera.position.copy(targetPos);
      camera.lookAt(targetLookAt);
    } else if (isCamChanged) {
      smoothPushRef.current = 0.0;
      questionZoomStartRef.current = 0;
      prevCamAngleRef.current = camAngle;
      prevActiveSeatRef.current = activeSeat;
    } else if (isKdActive && isContestantCam && questionZoomStartRef.current > 0) {
      // 60FPS smooth zoom-in over 7.5s (1.0x -> 1.12x), holding firmly at 1.0 without looping
      const now = serverNow ? serverNow() : Date.now();
      const elapsedSec = Math.max(0, (now - questionZoomStartRef.current) / 1000);
      const targetKdPush = Math.min(1.0, elapsedSec / 7.5);
      smoothPushRef.current = THREE.MathUtils.damp(smoothPushRef.current, targetKdPush, 8.0, delta);
    } else {
      const pushDampSpeed = camAngle === 18 ? 28.0 : 8.0;
      smoothPushRef.current = THREE.MathUtils.damp(smoothPushRef.current, pushInProgress, pushDampSpeed, delta);
    }

    if (!questionRevealed && prevRevealedRef.current) {
      prevRevealedRef.current = false;
      questionZoomStartRef.current = 0;
    }

    // 0. True Optical Zoom & Adaptive FOV Calculation
    if (camera instanceof THREE.PerspectiveCamera) {
      const baseFov = targetPreset.fov ?? (camAngle === 1 ? (effectiveTotalSeats >= 7 ? 48 : effectiveTotalSeats >= 5 ? 44 : 40) : camAngle === 10 ? 40 : camAngle === 13 ? 42 : camAngle === 15 ? 38 : camAngle === 17 ? 36 : 43);
      const aspect = size.width / Math.max(1, size.height);
      const targetAspect = 16 / 9;
      let calculatedFov = baseFov;

      // Adaptive horizontal FOV for mobile/portrait screens
      if (aspect < targetAspect) {
        const radBaseFov = (baseFov * Math.PI) / 360;
        const radAdaptedFov = 2 * Math.atan(Math.tan(radBaseFov) * (targetAspect / Math.max(0.48, aspect)));
        calculatedFov = Math.min(72, Math.max(baseFov, (radAdaptedFov * 180) / Math.PI));
      }

      // True Optical Zoom: Narrow/widen field of view (focal length change)
      const opticalFov = calculatedFov / Math.max(0.25, effZoom);
      // Optical zoom: For CAM 18 (Score Summary), zoom from 0.75x (wide) to 1.25x (close);
      // CAM 30 supports Awards zoom-out from 1.42x -> 1.0x; CAM 31 starts at 1.0x -> 1.25x
      const activePush = Math.max(0, Math.min(1.0, smoothPushRef.current));
      const zoomFactor =
        camAngle === 18
          ? 0.75 + activePush * 0.50
          : camAngle === 30
            ? 1.0 + activePush * 0.42
            : camAngle === 31
              ? 1.0 + activePush * 0.25
              : 1.0 + activePush * 0.12;
      const pushFov = opticalFov / zoomFactor;
      if (transitionMode === "CUT" && (isCamChanged || isNewQuestion || (pushInProgress === 0 && smoothPushRef.current === 0))) {
        camera.fov = Math.min(85, Math.max(12, pushFov));
        camera.updateProjectionMatrix();
      } else {
        const fovDampSpeed = camAngle === 18 ? 28.0 : 8.0;
        const dampedFov = THREE.MathUtils.damp(camera.fov, Math.min(85, Math.max(12, pushFov)), fovDampSpeed, delta);
        if (Math.abs(dampedFov - camera.fov) > 1e-4) {
          camera.fov = dampedFov;
          camera.updateProjectionMatrix();
        }
      }
    }
    // 0. Opening Sequence Camera Director (VTV3 Olympia 27 Broadcast Parity 10s 5-Phase Choreography):
    // Phase 1 (0.0s - 2.5s): Floor level through laurel wreath towards 2 MCs.
    // Phase 2 (2.5s - 4.0s, elapsedSec < 4.0): Orbiting behind male MC (Ngọc Huy) stepping out from booth N-1.
    // Phase 3 (4.0s - 6.0s, elapsedSec < 6.0): Camera glides smoothly through gap between 2 MCs towards audience stands.
    // Phase 4 (6.0s - 10.0s): Sweep up audience stands.
    // Phase 5 (>= 10.0s & hold): Waist-up center medium shot settling at FOV 34°, centering hexagonal portal (zero feet).
    if (introStartedAt && !isManualCamera) {
      const now = serverNow ? serverNow() : Date.now();
      const elapsedSec = Math.max(0, (now - introStartedAt) / 1000);

      if (elapsedSec < 2.5) {
        // Phase 1 (0.0s - 2.5s): Floor level through laurel wreath looking towards 2 MCs
        const frac = elapsedSec / 2.5;
        const smoothFrac = frac * frac * (3 - 2 * frac);
        _curPos.set(0.0, 0.40 + smoothFrac * 0.15, 4.5 - smoothFrac * 1.5);
        _curTarget.set(0.0, 1.25, 0.0);
        if (camera instanceof THREE.PerspectiveCamera) {
          camera.fov = 44.0;
        }
      } else if (elapsedSec < 4.0) {
        // Phase 2 (2.5s - 4.0s, elapsedSec < 4.0): Orbiting behind male MC (Ngọc Huy)
        const frac = (elapsedSec - 2.5) / 1.5;
        const orbitAngle = -0.8 + frac * 0.6;
        const r = 4.2;
        _curPos.set(r * Math.sin(orbitAngle), 2.1, -0.5 - r * Math.cos(orbitAngle));
        _curTarget.set(1.2 * (1 - frac), 1.3, -2.5 + frac * 2.0);
        if (camera instanceof THREE.PerspectiveCamera) {
          camera.fov = 46.0;
        }
      } else if (elapsedSec < 6.0) {
        // Phase 3 (4.0s - 6.0s, elapsedSec < 6.0): Camera glides smoothly through gap between 2 MCs towards audience stands
        const frac = (elapsedSec - 4.0) / 2.0;
        const smoothFrac = frac * frac * (3 - 2 * frac);
        const zPos = 1.65 + smoothFrac * 2.55;
        _curPos.set(0.0, 1.85 - smoothFrac * 0.35, zPos);
        _curTarget.set(0.0, 1.45 + smoothFrac * 0.5, 8.5);
        if (camera instanceof THREE.PerspectiveCamera) {
          camera.fov = 42.0 - smoothFrac * 6.0;
        }
      } else if (elapsedSec < 10.0) {
        // Phase 4 (6.0s - 10.0s): Sweep up audience stands
        const frac = (elapsedSec - 6.0) / 4.0;
        const smoothFrac = frac * frac * (3 - 2 * frac);
        _curPos.set(1.2 - smoothFrac * 1.2, 2.2 + smoothFrac * 0.4, 4.2 - smoothFrac * 1.0);
        _curTarget.set(0.0, 2.2 + smoothFrac * 0.6, 9.5);
        if (camera instanceof THREE.PerspectiveCamera) {
          camera.fov = 40.0;
        }
      } else {
        // Phase 5 (>= 10.0s): Cut directly to Center MC American shot (upper thighs, safe headroom 14.2%)
        _curPos.set(0.00, 1.35, 2.75);
        _curTarget.set(0.00, 1.20, 0.00);
        if (camera instanceof THREE.PerspectiveCamera) {
          camera.fov = 30.0;
        }
      }

      currentPos.current.copy(_curPos);
      currentTarget.current.copy(_curTarget);

      camera.position.copy(_curPos);
      camera.lookAt(_curTarget);
      camera.updateProjectionMatrix();
      return;
    }

    // 0.2. Post-Intro Opening Round Camera Director (applies to all 4 rounds: Khởi Động, VCNV, Tăng Tốc, Về Đích):
    // Quỹ đạo mở màn sau intro: Xoay mượt từ góc chéo phải +28° (+0.49 rad) đẩy nhẹ (3.15m -> 2.85m) vào chính diện 0° CAM 3 trong 3.0s rồi CUT sang CAM 1
    if (isPostIntroStandby && !(veDichChoreo?.active && veDichChoreo.phase === "thinking")) {
      const now = serverNow ? serverNow() : Date.now();
      const startAt = roundIntroDoneAt ?? postIntroStandbyStartRef.current ?? now;
      const elapsedSec = Math.max(0, (now - startAt) / 1000);

      if (elapsedSec < 3.0) {
        const mcPreset = OLYMPIA_CAM_PRESETS[3];
        const t = Math.min(1.0, elapsedSec / 3.0);
        const smoothT = t * t * (3 - 2 * t);
        const angleOffset = THREE.MathUtils.lerp(0.49, 0.0, smoothT);
        const dist = THREE.MathUtils.lerp(3.15, 2.85, smoothT);

        // Unit horizontal normal from CAM 3 target to CAM 3 coaxial pos (-0.22 rad)
        _dir.set(mcPreset.pos[0] - mcPreset.target[0], 0, mcPreset.pos[2] - mcPreset.target[2]).normalize();
        _dir.applyAxisAngle(_axisY, angleOffset);

        _curTarget.set(...mcPreset.target);
        _curPos.set(
          _curTarget.x + _dir.x * dist,
          mcPreset.pos[1],
          _curTarget.z + _dir.z * dist
        );

        currentPos.current.copy(_curPos);
        currentTarget.current.copy(_curTarget);
        camera.position.copy(_curPos);
        camera.lookAt(_curTarget);
        return;
      }
    }

    // 0c. O22 / O23 Khởi Động non-final turn continuous arc pan from Seat 1 -> Seat N (no per-seat cut/zoom)
    if (camAngle === 18 && sweepProgress != null && !isManualCamera) {
      const maxSeatIdx = Math.max(0, effectiveTotalSeats - 1);
      const exactSeat = Math.max(0, Math.min(maxSeatIdx, sweepProgress * maxSeatIdx));
      const i0 = Math.floor(exactSeat);
      const i1 = Math.min(maxSeatIdx, i0 + 1);
      const frac = exactSeat - i0;
      const p0 = getContestantCameraPreset(i0, effectiveTotalSeats, "wide_with_podium");
      const p1 = getContestantCameraPreset(i1, effectiveTotalSeats, "wide_with_podium");
      _curPos.set(
        THREE.MathUtils.lerp(p0.pos[0], p1.pos[0], frac),
        THREE.MathUtils.lerp(p0.pos[1], p1.pos[1], frac),
        THREE.MathUtils.lerp(p0.pos[2], p1.pos[2], frac),
      );
      _curTarget.set(
        THREE.MathUtils.lerp(p0.target[0], p1.target[0], frac),
        THREE.MathUtils.lerp(p0.target[1], p1.target[1], frac),
        THREE.MathUtils.lerp(p0.target[2], p1.target[2], frac),
      );
      currentPos.current.copy(_curPos);
      currentTarget.current.copy(_curTarget);
      camera.position.copy(_curPos);
      camera.lookAt(_curTarget);
      if (camera instanceof THREE.PerspectiveCamera) {
        const baseFov = THREE.MathUtils.lerp(p0.fov ?? 40, p1.fov ?? 40, frac) / 0.75;
        if (Math.abs(camera.fov - baseFov) > 1e-4) {
          camera.fov = Math.min(85, Math.max(12, baseFov));
          camera.updateProjectionMatrix();
        }
      }
      prevCamAngleRef.current = camAngle;
      prevActiveSeatRef.current = activeSeat;
      return;
    }

    // 0d. Về Đích VTV3 Broadcast 2-Phase Choreography (60fps):
    // Phase 1 (0 -> sweepSec = 7.0s for 15s/20s/30s): front-right wide studio pan past the Golden Laurel Wreath
    // vitrine [1.8, 0.18, 2.6] (sweeping cleanly off bottom-left) while showing all 4 podiums left,
    // center contestant, and MCs + hexagon portal right (Screenshots 1-5).
    // Phase 2 (>= sweepSec): single 0ms hard cut (zero morph) to CAM 17 medium-close slow zoom-in on main contestant
    // for the remaining thinking duration (Screenshots 6-7), with zero mid-countdown cuts.
    if (
      veDichChoreo?.active &&
      !isManualCamera &&
      transitionMode === "CUT" &&
      camAngle === 17 &&
      veDichChoreo.phase === "thinking"
    ) {
      const nowVd = serverNow ? serverNow() : Date.now();
      const aspect = size.width / Math.max(1, size.height);
      const frame = evaluateVeDichChoreographyFrame(veDichChoreo, nowVd, aspect);
      _curPos.set(...frame.pos);
      _curTarget.set(...frame.target);
      currentPos.current.copy(_curPos);
      currentTarget.current.copy(_curTarget);
      camera.position.copy(_curPos);
      camera.lookAt(_curTarget);
      if (camera instanceof THREE.PerspectiveCamera) {
        const targetFov = Math.min(85, Math.max(12, frame.fov / Math.max(0.25, effZoom)));
        if (Math.abs(camera.fov - targetFov) > 1e-4) {
          camera.fov = targetFov;
          camera.updateProjectionMatrix();
        }
      }
      prevCamAngleRef.current = camAngle;
      prevActiveSeatRef.current = activeSeat;
      return;
    }

    // 1. Anti-Double-Zoom Guardrails: Keep camera position at target preset (no horizontal forward dolly translation)
    _effectivePos.copy(targetPos);
    const activePush = Math.max(0, Math.min(1.0, smoothPushRef.current));
    if (activePush > 0 && camAngle === 18) {
      // Maintain gentle elevation lerp from 1.52m to 1.56m for CAM 18 without horizontal forward dolly
      _effectivePos.y = THREE.MathUtils.lerp(1.52, 1.56, activePush);
    }
    // For CAM 18 (Score Summary), smoothly tilt aim upwards from desk (1.05m) to contestant chest & chin (1.45m)
    const effectiveLookAt = targetLookAt.clone();
    if (camAngle === 18 && activePush > 0) {
      effectiveLookAt.y = THREE.MathUtils.lerp(1.05, 1.45, activePush);
    }

    // 2. Smooth interpolation or instant positioning:
    // In CUT mode (standard across Khởi Động, VCNV, Về Đích), snap immediately on any camera transition or new question.
    if (isNewQuestion || isSummarySeatCut) {
      // Snap camera directly to baseline preset immediately on new question or score summary seat change,
      // completely eliminating any backward interpolation jerk or cross-stage morph/slide
      currentPos.current.copy(targetPos);
      currentTarget.current.copy(effectiveLookAt);
    } else if (transitionMode === "CUT" || prevCamAngleRef.current === 3 || camAngle === 3) {
      currentPos.current.copy(_effectivePos);
      currentTarget.current.copy(effectiveLookAt);
    } else if (morphAnimRef.current?.active && camAngle === 1 && transitionMode === "MORPH") {
      // Smooth slow 2.8s cubic smoothstep for CAM 10 -> MORPH CAM 1 across all Khởi Động seasons
      const anim = morphAnimRef.current;
      const nowPerf = typeof performance !== "undefined" ? performance.now() : Date.now();
      const rawT = Math.min(1.0, Math.max(0.0, (nowPerf - anim.startedAtPerf) / anim.durationMs));
      const smoothT = rawT * rawT * (3 - 2 * rawT);
      currentPos.current.lerpVectors(anim.startPos, _effectivePos, smoothT);
      currentTarget.current.lerpVectors(anim.startTarget, effectiveLookAt, smoothT);
      if (camera instanceof THREE.PerspectiveCamera) {
        const cam1BaseFov = targetPreset.fov ?? (effectiveTotalSeats >= 7 ? 48 : effectiveTotalSeats >= 5 ? 44 : 40);
        const nextFov = THREE.MathUtils.lerp(anim.startFov, cam1BaseFov, smoothT);
        if (Math.abs(camera.fov - nextFov) > 1e-4) {
          camera.fov = Math.min(85, Math.max(12, nextFov));
          camera.updateProjectionMatrix();
        }
      }
      if (rawT >= 1.0) {
        anim.active = false;
      }
    } else {
      // Morph transition or same-camera smooth push damping
      const lerpSpeed = Math.min(1.0, delta * 8.0);
      currentPos.current.lerp(_effectivePos, lerpSpeed);
      currentTarget.current.lerp(effectiveLookAt, lerpSpeed);
    }

    // 3. Apply PTZ Orbit & Pan offsets
    _finalPos.copy(currentPos.current);
    _finalTarget.copy(currentTarget.current);

    const hasOrbit = effYaw !== 0 || effPitch !== 0 || effZoom !== 1.0;
    const hasPan = effPanX !== 0 || effPanY !== 0;

    if (hasOrbit) {
      _offset.copy(_finalPos).sub(currentTarget.current);
      // Orbit around target
      _offset.applyAxisAngle(_axisY, effYaw);
      _right.copy(_axisX).applyAxisAngle(_axisY, effYaw);
      _offset.applyAxisAngle(_right, effPitch);

      // Apply Zoom scaling (FOV zoom or distance reduction)
      _offset.multiplyScalar(1.0 / effZoom);
      _finalPos.copy(currentTarget.current).add(_offset);
    }

    if (hasPan) {
      _panForward.subVectors(_finalTarget, _finalPos).normalize();
      _panRight.crossVectors(_panForward, _axisY).normalize();
      _panUp.crossVectors(_panRight, _panForward).normalize();
      _panOffset.set(0, 0, 0)
        .addScaledVector(_panRight, effPanX)
        .addScaledVector(_panUp, effPanY);
      _finalPos.add(_panOffset);
      _finalTarget.add(_panOffset);
    }

    camera.position.copy(_finalPos);
    camera.lookAt(_finalTarget);

    if (effZoom !== lastZoomRef.current) {
      lastZoomRef.current = effZoom;
      camera.updateProjectionMatrix();
    }
  });

  return null;
}
