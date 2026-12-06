"use client";

import React, { useRef, useMemo, useEffect, useState } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import type { OlympiaState } from "@/lib/olympia/types";
import { isSeatBuzzedIn3D, computeTargetLightingMode } from "./useOlympiaLightingState";
import { getChpPodiumMapping } from "./chpPodiumMap";
import { getContestantArcParams } from "./CameraController";
import {
  getVictoryPodiumSlotWorldPos,
  getVictoryPodiumApproachWorldPos,
  getVictoryPodiumSlotRotationY,
  OlympiaAwardPlaqueBoard,
} from "./VictoryPodium3D";
import {
  DESK_STAND_RADIUS,
  ENTRANCE_CORRIDOR_RADIUS,
  ENTRANCE_DESK_BOW_SEC,
  ENTRANCE_STAIRS_END_SEC,
  ENTRANCE_WING_OFFSET_RAD,
  STAGE_CENTER_Z,
  getContestantArcParams as getSharedArcParams,
  getEntranceSeatTiming,
  resolveEntranceSeatStartMs,
} from "@/lib/olympia/entrance-geometry";

interface PodiumsProps {
  state?: OlympiaState | null;
  quality?: "HIGH" | "MEDIUM" | "LIGHT";
  screenFadeProgress?: number;
  stageFadeProgress?: number;
  serverNow?: () => number;
  liveFactor?: number;
  introStartedAt?: number | null;
  isIdle?: boolean;
  isContestantDimmed?: boolean;
  activeMainContestantSeat?: number | null;
}

/**
 * 3 Podium Screen Display Modes (User Request 8):
 * - "logo": Mới mở phòng (Lobby / Pre-match / Intro / Thí sinh chưa bước tới bục) -> Logo Đường lên đỉnh Olympia (D:\Olympia 26)
 * - "name_school": Từng thí sinh bước tới vị trí bục của mình xong -> Tên + Trường THPT (giữ nguyên đến trước Khởi Động)
 * - "name_score": Bước vào Khởi Động hoặc thi đấu chính thức -> Tên + Điểm số
 */
export type PodiumScreenMode = "logo" | "name_school" | "name_score";

// Pre-cached Olympia startscreen logo image for instant canvas blit
let _scoreboardLogoImage: HTMLImageElement | null = null;
let _scoreboardLogoRequested = false;

function getScoreboardLogoImage(): HTMLImageElement | null {
  if (typeof window === "undefined") return null;
  if (_scoreboardLogoImage && _scoreboardLogoImage.complete && _scoreboardLogoImage.naturalWidth > 0) {
    return _scoreboardLogoImage;
  }
  if (!_scoreboardLogoRequested) {
    _scoreboardLogoRequested = true;
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.src = "/olympia/olympia_scoreboard_startscreen.webp";
    img.onload = () => {
      _scoreboardLogoImage = img;
    };
    img.onerror = () => {
      const fallback = new Image();
      fallback.crossOrigin = "anonymous";
      fallback.src = "/olympia/olympia_scoreboard_startscreen.png";
      fallback.onload = () => {
        _scoreboardLogoImage = fallback;
      };
    };
  }
  return _scoreboardLogoImage && _scoreboardLogoImage.complete && _scoreboardLogoImage.naturalWidth > 0
    ? _scoreboardLogoImage
    : null;
}

/**
 * Creates the unified 1:3 ratio contestant podium scoreboard canvas texture:
 * - Giai đoạn 1 ("logo"): Official Olympia Laurel & Mountain Logo background.
 * - Giai đoạn 2 ("name_school"): Contestant Name + High School Name.
 * - Giai đoạn 3 ("name_score"): Contestant Name + Large Score Digits (Buzzer Red support).
 */
function drawRoundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number
) {
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + width - radius, y);
  ctx.quadraticCurveTo(x + width, y, x + width, y + radius);
  ctx.lineTo(x + width, y + height - radius);
  ctx.quadraticCurveTo(x + width, y + height, x + width - radius, y + height);
  ctx.lineTo(x + radius, y + height);
  ctx.quadraticCurveTo(x, y + height, x, y + height - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

/**
 * Creates the unified 1:3 ratio contestant podium scoreboard canvas texture:
 * - Giai đoạn 1 ("logo"): Official Olympia Laurel & Mountain Logo background.
 * - Giai đoạn 2 ("name_school"): Contestant Name + High School Name.
 * - Giai đoạn 3 ("name_score"): Permanent 3-tier layout:
 *     1. Dòng trên cùng: Tên thí sinh (Tahoma).
 *     2. Ở giữa: Shape dải ngang cố định hiển thị đáp án đã nộp (Arial/UTM Helve).
 *     3. Dưới cùng: Ô số điểm lớn (Tahoma).
 */
export function createPodiumScoreCanvas(
  name: string,
  score: number,
  seatId: number,
  isBuzzed: boolean,
  isRed: boolean = false,
  school?: string,
  isEntrancePhase: boolean = false,
  targetCanvas?: HTMLCanvasElement,
  screenMode?: PodiumScreenMode,
  isClassic: boolean = false,
  submittedAnswer?: string,
  responseTimeSec?: number,
  isTurn: boolean = false
): HTMLCanvasElement {
  const canvas = targetCanvas || (typeof document !== "undefined" ? document.createElement("canvas") : ({} as HTMLCanvasElement));
  canvas.width = 512;
  canvas.height = 256;
  const ctx = canvas.getContext ? canvas.getContext("2d") : null;
  if (!ctx) return canvas;
  ctx.clearRect(0, 0, 512, 256);

  // Determine effective mode with full backwards compatibility
  const effectiveMode: PodiumScreenMode = screenMode || (isEntrancePhase ? "name_school" : "name_score");

  if (effectiveMode === "logo") {
    // ── GIAI ĐOẠN 1: MÀN HÌNH CHỜ LOGO ĐƯỜNG LÊN ĐỈNH OLYMPIA (D:\Olympia 26\public\scoreboard\bg.png) ──
    const logoImg = getScoreboardLogoImage();
    if (logoImg) {
      ctx.drawImage(logoImg, 0, 0, 512, 256);
    } else {
      // Procedural Vector Fallback: Royal Deep Blue radial gradient + Gold wreath & mountain
      const bgGrad = ctx.createRadialGradient(256, 128, 20, 256, 128, 280);
      bgGrad.addColorStop(0, "#0369a1");
      bgGrad.addColorStop(0.5, "#0c2340");
      bgGrad.addColorStop(1, "#020713");
      ctx.fillStyle = bgGrad;
      ctx.fillRect(0, 0, 512, 256);

      // Tech Grid subtle overlay
      ctx.strokeStyle = "rgba(56, 189, 248, 0.12)";
      ctx.lineWidth = 1;
      for (let x = 32; x < 512; x += 32) {
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, 256);
        ctx.stroke();
      }
      for (let y = 32; y < 256; y += 32) {
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(512, y);
        ctx.stroke();
      }

      // Golden Laurel Wreath Arc
      ctx.strokeStyle = "#eab308";
      ctx.lineWidth = 4;
      ctx.shadowColor = "rgba(250, 204, 21, 0.6)";
      ctx.shadowBlur = 14;
      ctx.beginPath();
      ctx.arc(256, 120, 68, 0.25 * Math.PI, 0.75 * Math.PI, true);
      ctx.stroke();
      ctx.shadowBlur = 0;

      // Golden Mountain Summit
      ctx.fillStyle = "#facc15";
      ctx.beginPath();
      ctx.moveTo(256, 75);
      ctx.lineTo(290, 135);
      ctx.lineTo(222, 135);
      ctx.closePath();
      ctx.fill();

      // Official Broadcast Title
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillStyle = "#ffffff";
      ctx.font = '900 24px "Tahoma", sans-serif';
      ctx.letterSpacing = "0.12em";
      ctx.shadowColor = "rgba(0, 229, 255, 0.8)";
      ctx.shadowBlur = 10;
      ctx.fillText("ĐƯỜNG LÊN ĐỈNH OLYMPIA", 256, 178);
      ctx.shadowBlur = 0;

      ctx.fillStyle = "#38bdf8";
      ctx.font = '800 13px "Tahoma", sans-serif';
      ctx.letterSpacing = "0.22em";
      ctx.fillText("VTV3 BROADCAST EDITION", 256, 208);
    }

    // Outer Neon Border
    ctx.lineWidth = 4;
    ctx.strokeStyle = "#00e5ff";
    ctx.strokeRect(2, 2, 508, 252);
    return canvas;
  }

  if (effectiveMode === "name_school") {
    // ── GIAI ĐOẠN 2: THÍ SINH VỀ BỤC -> TÊN + TRƯỜNG THPT (GIỮ ĐẾN TRƯỚC KHỞI ĐỘNG) ──
    const topGrad = ctx.createLinearGradient(0, 0, 512, 76);
    if (isClassic) {
      topGrad.addColorStop(0, "#22252c");
      topGrad.addColorStop(0.5, "#181a1f");
      topGrad.addColorStop(1, "#0f1115");
    } else {
      topGrad.addColorStop(0, "#00e5ff");
      topGrad.addColorStop(0.5, "#0284c7");
      topGrad.addColorStop(1, "#0369a1");
    }
    ctx.fillStyle = topGrad;
    ctx.fillRect(0, 0, 512, 76);

    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = isClassic ? "#fef08a" : "#ffffff";
    const displayName = name || `Thí sinh ${seatId + 1}`;
    const nameFontSize = displayName.length > 20 ? 28 : displayName.length > 14 ? 32 : 36;
    ctx.font = `900 ${nameFontSize}px "Tahoma", sans-serif`;
    ctx.letterSpacing = "0.04em";
    ctx.fillText(displayName, 256, 38);

    // Separator line
    ctx.strokeStyle = isClassic ? "#d4af37" : "#38bdf8";
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(0, 76);
    ctx.lineTo(512, 76);
    ctx.stroke();

    // Bottom 70% (Y = 76 to 256): Deep Midnight Blue or Graphite Wood with School / Team Name
    const bottomGrad = ctx.createLinearGradient(0, 76, 0, 256);
    if (isClassic) {
      bottomGrad.addColorStop(0, "#181a1f");
      bottomGrad.addColorStop(1, "#0f1115");
    } else {
      bottomGrad.addColorStop(0, "#08142c");
      bottomGrad.addColorStop(1, "#020713");
    }
    ctx.fillStyle = bottomGrad;
    ctx.fillRect(0, 76, 512, 180);

    const hasSchool = Boolean(school && school.trim());
    if (hasSchool) {
      // Small Gold Sub-label
      ctx.font = '700 15px "Tahoma", sans-serif';
      ctx.fillStyle = "rgba(254, 240, 138, 0.75)";
      ctx.letterSpacing = "0.15em";
      ctx.fillText("TRƯỜNG THPT", 256, 108);

      // School Name in Radiant Warm Gold
      ctx.fillStyle = "#fef08a";
      ctx.shadowColor = "rgba(254, 240, 138, 0.6)";
      ctx.shadowBlur = 12;

      const schoolText = school!.trim().toUpperCase();
      if (schoolText.length > 22) {
        ctx.font = '900 25px "Tahoma", sans-serif';
        const words = schoolText.split(" ");
        const mid = Math.ceil(words.length / 2);
        const line1 = words.slice(0, mid).join(" ");
        const line2 = words.slice(mid).join(" ");
        ctx.fillText(line1, 256, 146);
        ctx.fillText(line2, 256, 186);
      } else {
        ctx.font = '900 32px "Tahoma", sans-serif';
        ctx.fillText(schoolText, 256, 162);
      }
      ctx.shadowBlur = 0;
    } else {
      ctx.fillStyle = isClassic ? "rgba(212, 175, 55, 0.75)" : "rgba(56, 189, 248, 0.75)";
      ctx.font = '800 15px "Tahoma", sans-serif';
      ctx.letterSpacing = "0.2em";
      ctx.fillText("VỊ TRÍ THI ĐẤU", 256, 115);

      ctx.fillStyle = isClassic ? "#fef08a" : "#38bdf8";
      ctx.shadowColor = isClassic ? "rgba(212, 175, 55, 0.6)" : "rgba(56, 189, 248, 0.6)";
      ctx.shadowBlur = 12;
      ctx.font = '900 36px "Tahoma", sans-serif';
      ctx.fillText(`VỊ TRÍ 0${seatId + 1}`, 256, 165);
      ctx.shadowBlur = 0;
    }

    // Outer Border & Glow
    if (isClassic) {
      ctx.lineWidth = 3;
      ctx.strokeStyle = "#d4af37";
      ctx.strokeRect(2, 2, 508, 252);
      ctx.lineWidth = 1;
      ctx.strokeStyle = "rgba(212, 175, 55, 0.4)";
      ctx.strokeRect(6, 6, 500, 244);
    } else {
      ctx.lineWidth = 4;
      ctx.strokeStyle = "#38bdf8";
      ctx.strokeRect(2, 2, 508, 252);
    }

    return canvas;
  }

  // ── GIAI ĐOẠN 3: BƯỚC VÀO KHỞI ĐỘNG & THI ĐẤU -> PERMANENT 3-TIER: TÊN + SHAPE ĐÁP ÁN + ĐIỂM SỐ ──
  const isPodiumGold = isClassic && (isBuzzed || isTurn);
  const isPodiumRed = !isPodiumGold && (isRed || isBuzzed);

  // 1. Background below header (Y = 58 to 256)
  const bottomGrad = ctx.createLinearGradient(0, 58, 0, 256);
  if (isPodiumGold) {
    bottomGrad.addColorStop(0, "#2c1c08");
    bottomGrad.addColorStop(0.5, "#1c1103");
    bottomGrad.addColorStop(1, "#100a02");
  } else if (isPodiumRed) {
    bottomGrad.addColorStop(0, "#3b0816");
    bottomGrad.addColorStop(1, "#180208");
  } else if (isClassic) {
    bottomGrad.addColorStop(0, "#181a1f");
    bottomGrad.addColorStop(1, "#0f1115");
  } else {
    bottomGrad.addColorStop(0, "#0c1936");
    bottomGrad.addColorStop(1, "#030713");
  }
  ctx.fillStyle = bottomGrad;
  ctx.fillRect(0, 58, 512, 198);

  // 2. TẦNG 1 (TRÊN CÙNG, Y = 0 to 58): Header Tên thí sinh (Tahoma)
  const topGrad = ctx.createLinearGradient(0, 0, 512, 58);
  if (isPodiumGold) {
    topGrad.addColorStop(0, "#92400e");
    topGrad.addColorStop(0.5, "#d97706");
    topGrad.addColorStop(1, "#f59e0b");
  } else if (isPodiumRed) {
    topGrad.addColorStop(0, "#ff2a4b");
    topGrad.addColorStop(1, "#dc2626");
  } else if (isClassic) {
    topGrad.addColorStop(0, "#22252c");
    topGrad.addColorStop(0.5, "#181a1f");
    topGrad.addColorStop(1, "#0f1115");
  } else {
    topGrad.addColorStop(0, "#00e5ff");
    topGrad.addColorStop(0.5, "#0284c7");
    topGrad.addColorStop(1, "#0369a1");
  }
  ctx.fillStyle = topGrad;
  ctx.fillRect(0, 0, 512, 58);

  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = isPodiumGold ? "#ffffff" : isPodiumRed ? "#ffffff" : isClassic ? "#fef08a" : "#ffffff";
  const displayName = name || `Thí sinh ${seatId + 1}`;
  const nameFontSize = displayName.length > 20 ? 28 : displayName.length > 14 ? 32 : 36;
  ctx.font = `900 ${nameFontSize}px "Tahoma", sans-serif`;
  ctx.letterSpacing = "0.04em";
  if (isPodiumGold) {
    ctx.shadowColor = "rgba(254, 240, 138, 0.85)";
    ctx.shadowBlur = 12;
  }
  ctx.fillText(displayName, 256, 29);
  ctx.shadowBlur = 0;

  // Separator line under Header
  ctx.strokeStyle = isPodiumGold
    ? "#fef08a"
    : isPodiumRed
    ? "rgba(255, 42, 75, 0.7)"
    : isClassic
    ? "#d4af37"
    : "rgba(0, 229, 255, 0.5)";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(0, 58);
  ctx.lineTo(512, 58);
  ctx.stroke();

  // 3. TẦNG 2 (Ở GIỮA, Y = 58 to 102, Chiều cao cố định 44px): Dải đáp án phẳng kéo dài hết chiều ngang bảng điểm (không bo góc, không viền khung)
  const stripX = 0;
  const stripY = 58;
  const stripW = 512;
  const stripH = 44;

  const hasAnswer = Boolean(submittedAnswer && submittedAnswer.trim());
  if (hasAnswer) {
    // Có đáp án nộp: hiển thị nền phẳng full chiều rộng kèm thời gian (ví dụ: "HÀ NỘI · 2.15s")
    const stripGrad = ctx.createLinearGradient(stripX, stripY, stripX + stripW, stripY + stripH);
    if (isClassic) {
      stripGrad.addColorStop(0, "#24272e");
      stripGrad.addColorStop(1, "#16191f");
    } else {
      stripGrad.addColorStop(0, "rgba(2, 132, 199, 0.45)");
      stripGrad.addColorStop(1, "rgba(3, 105, 161, 0.65)");
    }
    ctx.fillStyle = stripGrad;
    ctx.fillRect(stripX, stripY, stripW, stripH);

    const answerStr = submittedAnswer!.trim().toUpperCase();
    const timeSuffix = responseTimeSec != null && responseTimeSec > 0 ? ` · ${responseTimeSec.toFixed(2)}s` : "";
    const fullAnswerText = `${answerStr}${timeSuffix}`;

    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = isClassic ? "#fef08a" : "#ffffff";
    const fontSize = fullAnswerText.length > 32 ? 15 : fullAnswerText.length > 24 ? 18 : 21;
    ctx.font = `800 ${fontSize}px "Arial", "UTM Helve", sans-serif`;
    ctx.letterSpacing = "0.03em";
    ctx.fillText(fullAnswerText, 256, stripY + stripH / 2);
  } else {
    // Chưa có đáp án / đã xoá khi hết phần thi: nền phẳng tối giản, không bo góc
    ctx.fillStyle = isClassic ? "rgba(0, 0, 0, 0.30)" : "rgba(255, 255, 255, 0.03)";
    ctx.fillRect(stripX, stripY, stripW, stripH);
  }

  // Đường kẻ ngang phân tách dải đáp án và ô điểm
  ctx.strokeStyle = isPodiumGold
    ? "rgba(254, 240, 138, 0.7)"
    : isPodiumRed
    ? "rgba(255, 42, 75, 0.55)"
    : isClassic
    ? "rgba(212, 175, 55, 0.55)"
    : "rgba(0, 229, 255, 0.35)";
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(0, stripY + stripH);
  ctx.lineTo(512, stripY + stripH);
  ctx.stroke();

  // 4. TẦNG 3 (DƯỚI CÙNG, Y = 106 to 256): Ô số điểm lớn (Tahoma)
  const scoreGlow = isPodiumGold
    ? "rgba(245, 158, 11, 0.95)"
    : isPodiumRed
    ? "rgba(255, 42, 75, 0.95)"
    : isClassic
    ? "rgba(254, 240, 138, 0.5)"
    : "rgba(0, 212, 255, 0.45)";
  const scoreColor = isPodiumGold
    ? "#fef08a"
    : isPodiumRed
    ? "#ffffff"
    : isClassic
    ? "#fef08a"
    : "#ffffff";

  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = scoreColor;
  const scoreStr = String(score);
  const scoreFontSize = scoreStr.length >= 4 ? 96 : scoreStr.length >= 3 ? 112 : 124;
  ctx.font = `900 ${scoreFontSize}px "Tahoma", sans-serif`;
  ctx.shadowColor = scoreGlow;
  ctx.shadowBlur = isPodiumGold ? 24 : 18;
  ctx.fillText(scoreStr, 256, 180);
  ctx.shadowBlur = 0;

  // 5. Outer Border & Viền Kép
  if (isPodiumGold) {
    ctx.lineWidth = 4;
    ctx.strokeStyle = "#f59e0b";
    ctx.strokeRect(2, 2, 508, 252);
    ctx.lineWidth = 2;
    ctx.strokeStyle = "rgba(254, 240, 138, 0.75)";
    ctx.strokeRect(6, 6, 500, 244);
  } else if (isPodiumRed) {
    ctx.lineWidth = 4;
    ctx.strokeStyle = "#ff2a4b";
    ctx.strokeRect(2, 2, 508, 252);
  } else if (isClassic) {
    // Viền kép kim loại vàng đồng (#d4af37)
    ctx.lineWidth = 3;
    ctx.strokeStyle = "#d4af37";
    ctx.strokeRect(2, 2, 508, 252);
    ctx.lineWidth = 1;
    ctx.strokeStyle = "rgba(212, 175, 55, 0.4)";
    ctx.strokeRect(6, 6, 500, 244);
  } else {
    ctx.lineWidth = 4;
    ctx.strokeStyle = "#00e5ff";
    ctx.strokeRect(2, 2, 508, 252);
  }

  return canvas;
}

/**
 * Contestant Podium Score Display (Supports 3 Lifecycle Modes)
 */
function ContestantScoreDisplay({
  name,
  score,
  seatId,
  isBuzzed,
  isRed = false,
  school,
  isEntrancePhase = false,
  screenMode,
  isClassic = false,
  submittedAnswer,
  responseTimeSec,
  isTurn = false,
}: {
  name: string;
  score: number;
  seatId: number;
  isBuzzed: boolean;
  isRed?: boolean;
  school?: string;
  isEntrancePhase?: boolean;
  screenMode?: PodiumScreenMode;
  isClassic?: boolean;
  submittedAnswer?: string;
  responseTimeSec?: number;
  isTurn?: boolean;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const textureRef = useRef<THREE.CanvasTexture | null>(null);
  const [texture, setTexture] = useState<THREE.CanvasTexture | null>(null);

  useEffect(() => {
    if (typeof document === "undefined") return;

    // Single persistent canvas allocation
    const canvas = document.createElement("canvas");
    canvas.width = 512;
    canvas.height = 256;
    createPodiumScoreCanvas(
      name,
      score,
      seatId,
      isBuzzed,
      isRed,
      school,
      isEntrancePhase,
      canvas,
      screenMode,
      isClassic,
      submittedAnswer,
      responseTimeSec,
      isTurn
    );

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;

    canvasRef.current = canvas;
    textureRef.current = tex;
    setTexture(tex);

    // If in logo mode and image is still loading asynchronously, poll until ready
    let timer: NodeJS.Timeout | null = null;
    const effectiveMode = screenMode || (isEntrancePhase ? "name_school" : "name_score");
    if (effectiveMode === "logo") {
      timer = setInterval(() => {
        const img = getScoreboardLogoImage();
        if (img && canvasRef.current && textureRef.current) {
          createPodiumScoreCanvas(
            name,
            score,
            seatId,
            isBuzzed,
            isRed,
            school,
            isEntrancePhase,
            canvasRef.current,
            screenMode,
            isClassic,
            submittedAnswer,
            responseTimeSec,
            isTurn
          );
          textureRef.current.needsUpdate = true;
          if (timer) clearInterval(timer);
        }
      }, 150);
    }

    return () => {
      if (timer) clearInterval(timer);
      tex.dispose();
      textureRef.current = null;
      canvasRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (canvasRef.current && textureRef.current) {
      createPodiumScoreCanvas(
        name,
        score,
        seatId,
        isBuzzed,
        isRed,
        school,
        isEntrancePhase,
        canvasRef.current,
        screenMode,
        isClassic,
        submittedAnswer,
        responseTimeSec,
        isTurn
      );
      textureRef.current.needsUpdate = true;
    }
  }, [name, score, seatId, isBuzzed, isRed, school, isEntrancePhase, screenMode, isClassic, submittedAnswer, responseTimeSec, isTurn]);

  return (
    <mesh position={[0, 0.54, 0.385]} rotation={[0, 0, 0]} renderOrder={6}>
      <planeGeometry args={[0.76, 0.36]} />
      {texture ? (
        <meshBasicMaterial
          map={texture}
          toneMapped={false}
          polygonOffset={true}
          polygonOffsetFactor={-2}
          polygonOffsetUnits={-2}
        />
      ) : (
        <meshStandardMaterial color="#0b162c" />
      )}
    </mesh>
  );
}

/**
 * Stylized 3D Contestant Humanoid standing behind podium
 * Official Olympia White Polo Uniform, natural standing posture (arms at sides, clean desk).
 */
interface ContestantStyleConfig {
  gender: "female" | "male";
  skinTone: string;
  hairColor: string;
  hairStyle: "ponytail" | "side_part" | "stylish_bob" | "textured_crop" | "layered_fringe" | "neat_fade" | "wavy_volume" | "undercut";
  hasGlasses: boolean;
  glassesColor?: string;
}

/**
 * Universal Warm Vietnamese PBR Physical Skin Shader:
 * - Multi-layered PBR response calibrated for studio lighting.
 * - Clearcoat (0.15) with 0.38 roughness for natural facial highlight.
 * - Sheen (0.65) with warm peach backscatter (#ffcfb8).
 * - Warm capillary emissive glow (#4a1c10 @ 0.15) preventing dark/grey/muddy artifacts.
 */
/**
 * Procedural Anatomical Humanoid Torso Geometry (Stylized Realism VTV):
 * - Seamless single-piece continuous BufferGeometry lofted across 24 vertical rings.
 * - Complete elimination of stacked cylindrical barrels, rigid can rims, and gap seams.
 * - Tailored masculine V-taper for male MC (broad shoulders 35.6cm, tapered waist 26.8cm, flared jacket skirt 30cm).
 * - Elegant feminine hourglass for female MC (shoulders 29.6cm, contoured bust, defined waist 22cm, peplum blazer 28cm).
 * - Athletic student posture for contestants (proportional polo tuck at Y=0.86m).
 * - Smooth vertex normals across all faces for continuous PBR broadcast lighting.
 */
export function createProceduralTorsoGeometry(
  type: "mc_male" | "mc_female" | "contestant" | "contestant_female" | "contestant_male"
): THREE.BufferGeometry {
  const isFemale = type === "mc_female" || type === "contestant_female";
  const isContestant = type === "contestant" || type === "contestant_female" || type === "contestant_male";

  const yTop = type === "contestant_female" ? 1.295 : isContestant ? 1.31 : isFemale ? 1.34 : 1.39;
  const yBottom = isContestant ? 0.82 : isFemale ? 0.82 : 0.84;

  const keyPoints =
    type === "contestant_female"
      ? [
          [0.00, 0.048, 0.038, 0.000, 0.000],
          [0.10, 0.114, 0.054, 0.002, 0.002],
          [0.18, 0.136, 0.066, 0.004, 0.005],
          [0.34, 0.134, 0.086, 0.012, 0.022],
          [0.58, 0.104, 0.062, 0.003, 0.004],
          [0.84, 0.136, 0.076, -0.002, 0.002],
          [1.00, 0.144, 0.080, -0.004, 0.000],
        ]
      : isFemale
        ? [
            [0.00, 0.052, 0.042, 0.000, 0.000],
            [0.10, 0.125, 0.058, 0.002, 0.003],
            [0.18, 0.158, 0.070, 0.005, 0.006],
            [0.32, 0.148, 0.082, 0.012, 0.018],
            [0.55, 0.120, 0.065, 0.004, 0.004],
            [0.82, 0.146, 0.078, -0.002, 0.002],
            [1.00, 0.152, 0.082, -0.004, 0.000],
          ]
        : isContestant
          ? [
              [0.00, 0.058, 0.045, 0.000, 0.000],
              [0.10, 0.135, 0.062, 0.002, 0.002],
              [0.18, 0.165, 0.076, 0.005, 0.004],
              [0.34, 0.152, 0.084, 0.008, 0.010],
              [0.60, 0.132, 0.072, 0.002, 0.002],
              [0.85, 0.136, 0.075, 0.000, 0.000],
              [1.00, 0.138, 0.076, 0.000, 0.000],
            ]
          : [
              [0.00, 0.065, 0.050, 0.000, 0.000],
              [0.10, 0.150, 0.072, 0.002, 0.004],
              [0.18, 0.185, 0.086, 0.006, 0.008],
              [0.34, 0.170, 0.096, 0.014, 0.016],
              [0.58, 0.145, 0.078, 0.004, 0.004],
              [0.82, 0.162, 0.086, -0.002, 0.002],
              [1.00, 0.168, 0.090, -0.004, 0.000],
            ];

  function interpolate(u: number): [number, number, number, number, number] {
    if (u <= keyPoints[0][0]) return keyPoints[0] as [number, number, number, number, number];
    if (u >= keyPoints[keyPoints.length - 1][0]) return keyPoints[keyPoints.length - 1] as [number, number, number, number, number];
    for (let k = 0; k < keyPoints.length - 1; k++) {
      const p0 = keyPoints[k];
      const p1 = keyPoints[k + 1];
      if (u >= p0[0] && u <= p1[0]) {
        const f = (u - p0[0]) / (p1[0] - p0[0]);
        const s = f * f * (3 - 2 * f);
        return [
          u,
          p0[1] + (p1[1] - p0[1]) * s,
          p0[2] + (p1[2] - p0[2]) * s,
          p0[3] + (p1[3] - p0[3]) * s,
          p0[4] + (p1[4] - p0[4]) * s,
        ];
      }
    }
    return keyPoints[0] as [number, number, number, number, number];
  }

  const rings = 28;
  const segments = 36;
  const vertices: number[] = [];
  const indices: number[] = [];

  const superP = 2.05;
  const exp = 2 / superP;

  for (let r = 0; r <= rings; r++) {
    const u = r / rings;
    const y = yTop * (1 - u) + yBottom * u;
    const [, w, d, zOffset, frontAdd] = interpolate(u);

    for (let s = 0; s < segments; s++) {
      const theta = (s / segments) * Math.PI * 2;
      const cosT = Math.cos(theta);
      const sinT = Math.sin(theta);

      const absCos = Math.abs(cosT);
      const absSin = Math.abs(sinT);
      const superX = Math.sign(cosT) * Math.pow(absCos, exp) * w;
      let superZ = Math.sign(sinT) * Math.pow(absSin, exp) * d + zOffset;

      if (sinT > 0) {
        superZ += frontAdd * sinT * (1 - cosT * cosT * 0.4);
      }

      vertices.push(superX, y, superZ);
    }
  }

  for (let r = 0; r < rings; r++) {
    for (let s = 0; s < segments; s++) {
      const nextS = (s + 1) % segments;
      const i0 = r * segments + s;
      const i1 = r * segments + nextS;
      const i2 = (r + 1) * segments + s;
      const i3 = (r + 1) * segments + nextS;
      indices.push(i0, i2, i1);
      indices.push(i1, i2, i3);
    }
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute("position", new THREE.Float32BufferAttribute(vertices, 3));
  geom.setIndex(indices);
  geom.computeVertexNormals();
  return geom;
}

/**
 * Organic Pelvic Mesh Geometry (Feature 15):
 * - Replaces sharp 90° box primitives at pelvis/hips with a smooth lofted elliptical cylinder/tube.
 * - Contours smoothly from waist (Y ≈ 0.84m) down to upper thighs (Y ≈ 0.70m), eliminating rectangular seams.
 */
export function createProceduralPelvisGeometry(
  type: "contestant" | "female" | "male" | "mc_female" | "mc_male"
): THREE.BufferGeometry {
  const isFemale = type === "mc_female" || type === "female";
  const isContestant = type === "contestant";

  // Height is 0.14m centered around 0 (y from -0.07 to +0.07)
  const yTop = 0.07;
  const yBottom = -0.07;

  // Key profiles: [u, halfWidth, halfDepth]
  // u = 0 (top / waist, Y = +0.07), u = 0.4 (iliac crest / hips), u = 1.0 (crotch / upper thigh, Y = -0.07)
  const profiles = isFemale
    ? [
        { u: 0.0, w: 0.120, d: 0.074 },
        { u: 0.4, w: 0.125, d: 0.078 },
        { u: 1.0, w: 0.114, d: 0.068 },
      ]
    : isContestant
    ? [
        { u: 0.0, w: 0.122, d: 0.075 },
        { u: 0.4, w: 0.124, d: 0.077 },
        { u: 1.0, w: 0.116, d: 0.070 },
      ]
    : [
        { u: 0.0, w: 0.132, d: 0.082 },
        { u: 0.4, w: 0.134, d: 0.083 },
        { u: 1.0, w: 0.125, d: 0.075 },
      ];

  function interpolatePelvis(u: number): { w: number; d: number } {
    if (u <= profiles[0].u) return { w: profiles[0].w, d: profiles[0].d };
    if (u >= profiles[profiles.length - 1].u) {
      const last = profiles[profiles.length - 1];
      return { w: last.w, d: last.d };
    }
    for (let k = 0; k < profiles.length - 1; k++) {
      const p0 = profiles[k];
      const p1 = profiles[k + 1];
      if (u >= p0.u && u <= p1.u) {
        const f = (u - p0.u) / (p1.u - p0.u);
        const s = f * f * (3 - 2 * f);
        return {
          w: p0.w + (p1.w - p0.w) * s,
          d: p0.d + (p1.d - p0.d) * s,
        };
      }
    }
    return { w: profiles[0].w, d: profiles[0].d };
  }

  const rings = 16;
  const segments = 32;
  const vertices: number[] = [];
  const indices: number[] = [];

  const superP = 2.05;
  const exp = 2 / superP;

  // Lofted rings
  for (let r = 0; r <= rings; r++) {
    const u = r / rings;
    const y = yTop * (1 - u) + yBottom * u;
    const { w, d } = interpolatePelvis(u);

    for (let s = 0; s < segments; s++) {
      const theta = (s / segments) * Math.PI * 2;
      const cosT = Math.cos(theta);
      const sinT = Math.sin(theta);
      const absCos = Math.abs(cosT);
      const absSin = Math.abs(sinT);

      const superX = Math.sign(cosT) * Math.pow(absCos, exp) * w;
      const superZ = Math.sign(sinT) * Math.pow(absSin, exp) * d;

      vertices.push(superX, y, superZ);
    }
  }

  // Ring quads (CCW):
  for (let r = 0; r < rings; r++) {
    for (let s = 0; s < segments; s++) {
      const nextS = (s + 1) % segments;
      const i0 = r * segments + s;
      const i1 = r * segments + nextS;
      const i2 = (r + 1) * segments + s;
      const i3 = (r + 1) * segments + nextS;
      indices.push(i0, i1, i2);
      indices.push(i1, i3, i2);
    }
  }

  // Top cap (CCW viewed from above):
  const topCenterIndex = vertices.length / 3;
  vertices.push(0, yTop, 0);
  for (let s = 0; s < segments; s++) {
    const nextS = (s + 1) % segments;
    indices.push(topCenterIndex, nextS, s);
  }

  // Bottom cap (CCW viewed from below):
  const bottomCenterIndex = vertices.length / 3;
  vertices.push(0, yBottom, 0);
  const bottomRingStart = rings * segments;
  for (let s = 0; s < segments; s++) {
    const nextS = (s + 1) % segments;
    indices.push(bottomCenterIndex, bottomRingStart + s, bottomRingStart + nextS);
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute("position", new THREE.Float32BufferAttribute(vertices, 3));
  geom.setIndex(indices);
  geom.computeVertexNormals();
  return geom;
}

export function createWarmPeachSkinMaterial(
  color: string = "#f4cba5",
  roughness: number = 0.58,
  emissive: string | THREE.Color = new THREE.Color("#fae5d3"),
  emissiveIntensity: number = 0.16
): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    color,
    roughness,
    metalness: 0.02,
    emissive: emissive instanceof THREE.Color ? emissive : new THREE.Color(emissive),
    emissiveIntensity,
  });
}

/**
 * PBR Physical Hair Shader:
 * - Calibrated for Vietnamese studio broadcast key/rim lighting.
 * - Deep warm specular sheen mimicking organic keratin luster.
 */
export function createHairMaterial(
  color: string = "#1a1512",
  roughness: number = 0.88,
  emissive: string | THREE.Color = new THREE.Color("#3d271d"),
  emissiveIntensity: number = 0.08
): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    color,
    roughness,
    metalness: 0.0,
    emissive: emissive instanceof THREE.Color ? emissive : new THREE.Color(emissive),
    emissiveIntensity,
  });
}

/**
 * Refined Expressive East Asian 3D Eye:
 * - Natural almond sclera with warm cream white
 * - Deep chocolate iris (#261710) with subtle light refraction
 * - Deep obsidian pupil with crisp studio key specular catchlight
 * - Soft skin-toned eyelid crease (warm shadow, NO black rings/mask!)
 */
/**
 * Upgraded Procedural East Asian 3D Eyes (Stylized Realism VTV):
 * - Open, radiant almond contour with subtle natural canthal tilt
 * - Upper eyelid hood & dark eyeliner margin covering top 15% of iris (NO bug-eyed white scleral show above iris!)
 * - Deep chocolate hazel iris (#2a170e) with warm amber luster, vertically spanning the eye aperture
 * - Deep obsidian pupil with dual studio specular catchlights (awake, attentive gaze)
 * - Delicate double eyelid crease framing the eye naturally above
 */
function ProceduralEye({
  position = [0, 0, 0],
  rotation = [0, 0, 0],
  scale = 1.0,
  isLeft = true,
  skinColor = "#f5d0b5",
}: {
  position?: [number, number, number];
  rotation?: [number, number, number];
  scale?: number;
  isLeft?: boolean;
  skinColor?: string;
}) {
  const canthalTilt = (isLeft ? 1 : -1) * 0.025;
  const side = isLeft ? -1 : 1;
  return (
    <group
      position={position}
      rotation={[rotation[0], rotation[1], rotation[2] + canthalTilt]}
      scale={scale}
    >
      {/* 1. Sclera - Organic almond horizontal curvature */}
      <mesh position={[0, 0, 0]} scale={[1.25, 0.68, 0.65]}>
        <sphereGeometry args={[0.011, 24, 24]} />
        <meshStandardMaterial color="#f8fafc" roughness={0.25} />
      </mesh>

      {/* 2. Deep Chocolate Hazel Iris - Vertically spanning aperture (NO white above iris) */}
      <mesh position={[0, 0, 0.0070]} scale={[1.05, 0.98, 0.35]}>
        <sphereGeometry args={[0.0072, 24, 24]} />
        <meshStandardMaterial color="#22130c" roughness={0.30} />
      </mesh>

      {/* 3. Deep Obsidian Pupil */}
      <mesh position={[0, 0, 0.0088]} scale={[1.0, 1.0, 0.25]}>
        <sphereGeometry args={[0.0034, 18, 18]} />
        <meshBasicMaterial color="#050505" />
      </mesh>

      {/* 4. Dual Studio Specular Catchlights (Crisp Key Light + Soft Ambient Bounce) */}
      <mesh position={[0.0020, 0.0022, 0.0098]}>
        <sphereGeometry args={[0.0012, 10, 10]} />
        <meshBasicMaterial color="#ffffff" />
      </mesh>
      <mesh position={[-0.0016, -0.0014, 0.0096]}>
        <sphereGeometry args={[0.0006, 8, 8]} />
        <meshBasicMaterial color="#dbeafe" />
      </mesh>

      {/* 5. Upper Eyelid Hood & Eyelash Margin (Curved natural arch covering top 15% of iris) */}
      <mesh position={[0, 0.0042, 0.0078]} rotation={[0.08, 0, side * 0.04]}>
        <torusGeometry args={[0.0105, 0.0014, 8, 24, Math.PI * 0.72]} />
        <meshStandardMaterial color={skinColor} roughness={0.55} />
      </mesh>
      <mesh position={[0, 0.0034, 0.0086]} rotation={[0.06, 0, side * 0.04]}>
        <torusGeometry args={[0.0102, 0.0006, 6, 24, Math.PI * 0.72]} />
        <meshBasicMaterial color="#1a1412" />
      </mesh>

      {/* 6. Lower Eyelid Subtle Shelf */}
      <mesh position={[0, -0.0044, 0.0072]} rotation={[-0.06, 0, -side * 0.03]}>
        <torusGeometry args={[0.0100, 0.0008, 6, 20, Math.PI * 0.65]} />
        <meshStandardMaterial color={skinColor} roughness={0.55} />
      </mesh>

      {/* 7. Delicate Upper Double Eyelid Crease */}
      <mesh position={[0, 0.0078, 0.0062]} rotation={[0.04, 0, side * 0.03]}>
        <torusGeometry args={[0.0125, 0.0006, 6, 18, Math.PI * 0.70]} />
        <meshStandardMaterial color="#854d38" roughness={0.65} />
      </mesh>

      {/* 8. Inner Canthus Tear Duct */}
      <mesh position={[-side * 0.011, -0.0005, 0.0065]}>
        <sphereGeometry args={[0.0016, 8, 8]} />
        <meshStandardMaterial color="#fca5a5" roughness={0.4} />
      </mesh>
    </group>
  );
}

/**
 * Procedural East Asian 3D Nose:
 * 1. Slender nasal dorsal bridge sloping gently from nasion to supratip.
 * 2. Rounded pronasion nasal tip sphere.
 * 3. Paired alar lobule nostril wings.
 * 4. Columella base resting 1.2cm above upper lip.
 */
function ProceduralNose({
  position = [0, 0, 0],
  rotation = [0, 0, 0],
  scale = 1.0,
  skinMat,
  width = 1.0,
  length = 1.0,
}: {
  position?: [number, number, number];
  rotation?: [number, number, number];
  scale?: number;
  skinMat: THREE.Material;
  width?: number;
  length?: number;
}) {
  return (
    <group position={position} rotation={rotation} scale={scale}>
      {/* 1. Slender Nasal Dorsal Bridge */}
      <mesh position={[0, 0.007 * length, 0.004]} rotation={[0.10, 0, 0]}>
        <cylinderGeometry args={[0.0032 * width, 0.0052 * width, 0.022 * length, 14]} />
        <primitive object={skinMat} attach="material" />
      </mesh>
      {/* 2. Soft Rounded Pronasion Nasal Tip */}
      <mesh position={[0, -0.005 * length, 0.0085 * width]}>
        <sphereGeometry args={[0.0048 * width, 16, 16]} />
        <primitive object={skinMat} attach="material" />
      </mesh>
      {/* 3. Paired Alar Lobules (Nostril Wings) */}
      <mesh position={[-0.0055 * width, -0.006 * length, 0.0055]} scale={[1.05, 0.85, 1.1]}>
        <sphereGeometry args={[0.0030 * width, 12, 12]} />
        <primitive object={skinMat} attach="material" />
      </mesh>
      <mesh position={[0.0055 * width, -0.006 * length, 0.0055]} scale={[1.05, 0.85, 1.1]}>
        <sphereGeometry args={[0.0030 * width, 12, 12]} />
        <primitive object={skinMat} attach="material" />
      </mesh>
      {/* 4. Columella Base (resting 1.2cm above mouth) */}
      <mesh position={[0, -0.008 * length, 0.004]}>
        <capsuleGeometry args={[0.0018 * width, 0.004 * length, 6, 8]} />
        <primitive object={skinMat} attach="material" />
      </mesh>
    </group>
  );
}

/**
 * Procedural Anatomical 3D Mouth & Dynamic Lip-Sync Viseme Model:
 * - Upper Lip with sculpted Cupid's bow vermilion and philtrum contour
 * - Mandible-articulated Lower Lip dropping naturally on vowels
 * - Recessed dark Oral Cavity (vòm khoang họng) providing realistic anatomical depth
 * - Separated Upper and Lower Dental Arches (hàm răng trên & hàm răng dưới)
 * - Sculpted 3D Tongue (lưỡi 3D) elevating and sliding with speech phoneme rhythm
 * - Natural broadcast smile at rest, transitioning smoothly to expressive speech
 */
export function AnatomicalMouth3D({
  position = [0, 0, 0],
  rotation = [0, 0, 0],
  scale = 1.0,
  lipColor = "#b83250",
  smile = 0.08,
  openSmile = true,
  role,
  seatId,
  isSpeaking: manualIsSpeaking,
}: {
  position?: [number, number, number];
  rotation?: [number, number, number];
  scale?: number;
  lipColor?: string;
  smile?: number;
  openSmile?: boolean;
  role?: "khanh_vy" | "ngoc_huy";
  seatId?: number;
  isSpeaking?: boolean;
}) {
  const jawRef = useRef<THREE.Group>(null);
  const tongueRef = useRef<THREE.Group>(null);
  const cavityRef = useRef<THREE.Mesh>(null);
  const upperLipRef = useRef<THREE.Group>(null);
  const lowerLipRef = useRef<THREE.Mesh>(null);
  const leftCommissureRef = useRef<THREE.Mesh>(null);
  const rightCommissureRef = useRef<THREE.Mesh>(null);

  useFrame(({ clock }) => {
    const isSpeaking =
      manualIsSpeaking !== undefined
        ? manualIsSpeaking
        : typeof window !== "undefined" && role
        ? (window as any).__olympiaTtsSpeaker === role
        : typeof window !== "undefined" && seatId !== undefined
        ? (window as any).__olympiaSpeakingSeat === seatId
        : false;

    const t = clock.getElapsedTime();
    let speechFactor = 0;
    if (isSpeaking) {
      const primary = Math.sin(t * 15.0) * 0.5 + 0.5;
      const secondary = Math.cos(t * 7.5) * 0.35 + 0.65;
      speechFactor = primary * secondary;
    }

    const isContestantVoice = seatId !== undefined && !role;
    const jawDrop = speechFactor * (isContestantVoice ? 0.012 : 0.0055);
    const upperLipLift = speechFactor * (isContestantVoice ? 0.0024 : 0.0012);
    const tongueLift = speechFactor * (Math.sin(t * 18.0) * 0.0018 + 0.0014);
    const tongueSlide = speechFactor * (Math.cos(t * 12.0) * 0.0012);

    if (jawRef.current) {
      jawRef.current.position.y = -0.0026 - jawDrop;
    }
    if (lowerLipRef.current) {
      lowerLipRef.current.position.y = -0.0032 - jawDrop;
    }
    if (upperLipRef.current) {
      upperLipRef.current.position.y = 0.0018 + upperLipLift;
    }
    if (cavityRef.current) {
      cavityRef.current.position.y = -0.0015 - jawDrop * 0.5;
      cavityRef.current.scale.y = 0.65 + speechFactor * 0.95;
    }
    if (tongueRef.current) {
      tongueRef.current.visible = speechFactor > 0.05 || openSmile;
      tongueRef.current.position.y = -0.0032 - jawDrop * 0.6 + tongueLift;
      tongueRef.current.position.z = -0.0005 + tongueSlide;
    }
    if (leftCommissureRef.current) {
      leftCommissureRef.current.position.y = smile * 0.035 - jawDrop * 0.25;
    }
    if (rightCommissureRef.current) {
      rightCommissureRef.current.position.y = smile * 0.035 - jawDrop * 0.25;
    }
  });

  return (
    <group position={position} rotation={rotation} scale={scale}>
      {/* 1. Deep Oral Cavity Interior (Hốc vòm họng tối màu) */}
      <mesh
        ref={cavityRef}
        position={[0, -0.0015, -0.0025]}
        scale={[1.0, 0.65, 0.85]}
      >
        <sphereGeometry args={[0.016, 12, 12]} />
        <meshStandardMaterial color="#1a060c" roughness={0.92} metalness={0.0} />
      </mesh>

      {/* 2. Sculpted 3D Tongue (Lưỡi 3D chuyển động nâng hạ và trượt theo âm tiết) */}
      <group ref={tongueRef} position={[0, -0.0032, -0.0005]}>
        <mesh rotation={[-0.12, 0, 0]}>
          <capsuleGeometry args={[0.0042, 0.015, 6, 10]} />
          <meshStandardMaterial color="#d45f78" roughness={0.52} metalness={0.04} />
        </mesh>
        <mesh position={[0, 0.0008, 0.0025]} scale={[1.1, 0.6, 1.2]}>
          <sphereGeometry args={[0.0045, 10, 10]} />
          <meshStandardMaterial color="#d45f78" roughness={0.48} metalness={0.04} />
        </mesh>
      </group>

      {/* 3. Upper Dental Arch (Hàm răng trên - men răng trắng ngọc) */}
      <group position={[0, -0.0002, 0.0018]}>
        <mesh position={[0, 0, 0]}>
          <boxGeometry args={[0.028, 0.0022, 0.0030]} />
          <meshStandardMaterial color="#f8fafc" roughness={0.18} metalness={0.06} />
        </mesh>
        <mesh position={[0, -0.0004, 0.0016]} scale={[0.15, 1.05, 0.2]}>
          <boxGeometry args={[0.002, 0.0020, 0.001]} />
          <meshStandardMaterial color="#cbd5e1" roughness={0.4} />
        </mesh>
      </group>

      {/* 4. Lower Dental Arch (Hàm răng dưới - hạ thấp theo xương hàm dưới) */}
      <group ref={jawRef} position={[0, -0.0026, 0.0012]}>
        <mesh position={[0, 0, 0]}>
          <boxGeometry args={[0.024, 0.0020, 0.0028]} />
          <meshStandardMaterial color="#f1f5f9" roughness={0.22} metalness={0.06} />
        </mesh>
      </group>

      {/* 5. Sculpted Upper Lip (Môi trên với rãnh nhân trung Cupid's bow mềm mại) */}
      <group ref={upperLipRef} position={[0, 0.0018, 0.0030]}>
        <mesh position={[-0.012, smile * 0.020, 0]} rotation={[0, 0, Math.PI / 2 + 0.08]}>
          <capsuleGeometry args={[0.0036, 0.024, 8, 14]} />
          <meshStandardMaterial color={lipColor} roughness={0.34} />
        </mesh>
        <mesh position={[0.012, smile * 0.020, 0]} rotation={[0, 0, Math.PI / 2 - 0.08]}>
          <capsuleGeometry args={[0.0036, 0.024, 8, 14]} />
          <meshStandardMaterial color={lipColor} roughness={0.34} />
        </mesh>
        <mesh position={[0, -0.0003, 0.0022]}>
          <sphereGeometry args={[0.0038, 10, 10]} />
          <meshStandardMaterial color={lipColor} roughness={0.34} />
        </mesh>
      </group>

      {/* 6. Sculpted Lower Lip (Môi dưới viền mọng - hạ thấp theo xương hàm dưới) */}
      <mesh
        ref={lowerLipRef}
        position={[0, -0.0032, 0.0026]}
        rotation={[0, 0, Math.PI / 2]}
      >
        <capsuleGeometry args={[0.0046, 0.036, 8, 16]} />
        <meshStandardMaterial color={lipColor} roughness={0.32} />
      </mesh>

      {/* 7. Left and Right Smile Commissures (Khóe môi nhếch cười tự nhiên) */}
      <mesh
        ref={leftCommissureRef}
        position={[-0.023, smile * 0.035, 0.0022]}
      >
        <sphereGeometry args={[0.0028, 8, 8]} />
        <meshStandardMaterial color={lipColor} roughness={0.36} />
      </mesh>
      <mesh
        ref={rightCommissureRef}
        position={[0.023, smile * 0.035, 0.0022]}
      >
        <sphereGeometry args={[0.0028, 8, 8]} />
        <meshStandardMaterial color={lipColor} roughness={0.36} />
      </mesh>
    </group>
  );
}

// Backward-compatible alias
export const ProceduralMouth = AnatomicalMouth3D;

/**
 * Procedural Sculpted Ear:
 * 1. Curved outer helix rim (torus segment).
 * 2. Antihelix recess & concha cavity.
 * 3. Tragus prominence.
 * 4. Rounded earlobe (lobule).
 */
function SculptedEar({
  position = [0, 0, 0],
  rotation = [0, 0, 0],
  skinMat,
  isLeft = true,
  scale = 1.0,
}: {
  position?: [number, number, number];
  rotation?: [number, number, number];
  skinMat: THREE.Material;
  isLeft?: boolean;
  scale?: number;
}) {
  const side = isLeft ? -1 : 1;
  return (
    <group position={position} rotation={rotation} scale={scale}>
      {/* 1. Curved Outer Helix Rim */}
      <mesh position={[0, 0.003, 0]} rotation={[0, side * 0.25, side * -0.2]}>
        <torusGeometry args={[0.011, 0.0028, 8, 16, Math.PI * 1.15]} />
        <primitive object={skinMat} attach="material" />
      </mesh>
      {/* 2. Antihelix Recess & Concha Cavity */}
      <mesh position={[side * 0.002, 0.002, 0.001]}>
        <capsuleGeometry args={[0.0038, 0.011, 6, 10]} />
        <primitive object={skinMat} attach="material" />
      </mesh>
      {/* 3. Tragus Prominence */}
      <mesh position={[side * 0.004, -0.002, 0.005]}>
        <sphereGeometry args={[0.0028, 8, 8]} />
        <primitive object={skinMat} attach="material" />
      </mesh>
      {/* 4. Soft Rounded Earlobe (Lobule) */}
      <mesh position={[0, -0.012, 0]} scale={[0.9, 1.25, 0.9]}>
        <sphereGeometry args={[0.0052, 10, 10]} />
        <primitive object={skinMat} attach="material" />
      </mesh>
    </group>
  );
}

/**
 * Slender Vietnamese Hand with Graceful Articulated Fingers (Bàn tay người Việt thanh mảnh, mềm mại):
 * - Seamless tapered wrist transition without bulky ball joints.
 * - Slender, contoured flat palm (thickness ~8mm, width ~26mm).
 * - Opposable natural thumb positioned ergonomically along thenar line.
 * - 4 Delicate, slender fingers with natural joint articulation and subtle relaxed curves.
 * Modes:
 * - "hang": Gracefully resting along the side of the body/thigh (relaxed natural Vietnamese posture).
 * - "rest": Resting flat & relaxed on the desk.
 * - "mic": Wrapped around microphone handle.
 * - "card": Elegantly holding MC cue card.
 * - "tablet": Supporting host tablet from below.
 */
/**
 * Upgraded Anatomical Vietnamese Hand (Stylized Realism VTV):
 * - Extends naturally along -Y downwards from wrist
 * - Authentic adult proportions (palm length ~4.5cm, fingers ~4.5-5.5cm, total ~10-11cm)
 * - Defined palm arch, natural thenar eminence and opposable 2-phalanx thumb
 * - 4 Articulated slender fingers with natural relaxed joint curvatures curving around X
 */
function VietnameseHand({
  position = [0, 0, 0],
  rotation = [0, 0, 0],
  scale = [1, 1, 1],
  skinMat,
  isLeft = true,
  mode = "hang",
}: {
  position?: [number, number, number];
  rotation?: [number, number, number];
  scale?: [number, number, number] | number;
  skinMat: THREE.Material;
  isLeft?: boolean;
  mode?: "hang" | "rest" | "mic" | "card" | "tablet" | "fist" | "type" | "buzzer";
}) {
  const side = isLeft ? -1 : 1;

  // Natural curl angles calibrated for realistic broadcast gestures
  const fingerCurl =
    mode === "fist" ? 1.65 :
    mode === "buzzer" ? 0.75 :
    mode === "type" ? 0.45 :
    mode === "mic" ? 1.25 :
    mode === "card" ? 0.35 :
    mode === "tablet" ? 0.25 :
    mode === "rest" ? 0.18 : 0.08;

  const thumbCurl =
    mode === "fist" ? 1.25 :
    mode === "buzzer" ? 0.65 :
    mode === "type" ? 0.30 :
    mode === "mic" ? 0.85 :
    mode === "card" ? 0.25 :
    mode === "tablet" ? 0.18 :
    mode === "rest" ? 0.12 : 0.06;

  // Anatomically proportionate lengths (Index, Middle, Ring, Little)
  const fingerLengths = [0.046, 0.052, 0.048, 0.038];
  const fingerRadii = [0.0055, 0.0058, 0.0055, 0.0048];
  const fingerXs = isLeft
    ? [-0.016, -0.005, 0.006, 0.016]
    : [0.016, 0.005, -0.006, -0.016];

  return (
    <group position={position} rotation={rotation} scale={scale}>
      {/* 1. Delicate Tapered Wrist Transition */}
      <mesh position={[0, -0.010, 0]} scale={[1.15, 1.0, 0.80]}>
        <cylinderGeometry args={[0.018, 0.021, 0.020, 14]} />
        <primitive object={skinMat} attach="material" />
      </mesh>

      {/* 2. Natural Sculpted Palm Plate */}
      <mesh position={[0, -0.038, 0.001]}>
        <boxGeometry args={[0.046, 0.038, 0.018]} />
        <primitive object={skinMat} attach="material" />
      </mesh>

      {/* 3. Thenar Thumb Ridge */}
      <mesh position={[side * 0.018, -0.030, 0.005]} scale={[1.1, 1.25, 0.95]}>
        <sphereGeometry args={[0.011, 12, 12]} />
        <primitive object={skinMat} attach="material" />
      </mesh>

      {/* 4. Opposable Natural Thumb */}
      <group
        position={[side * 0.022, -0.028, 0.006]}
        rotation={[0.15, side * 0.35, side * -0.15]}
      >
        {/* Proximal phalanx */}
        <mesh position={[side * 0.008, -0.010, 0.008]} rotation={[thumbCurl, 0, 0]}>
          <capsuleGeometry args={[0.0058, 0.020, 8, 10]} />
          <primitive object={skinMat} attach="material" />
        </mesh>
        {/* Distal tip */}
        <mesh position={[side * 0.010, -0.026, 0.018]} rotation={[thumbCurl * 1.30, 0, 0]}>
          <capsuleGeometry args={[0.0050, 0.016, 8, 10]} />
          <primitive object={skinMat} attach="material" />
        </mesh>
      </group>

      {/* 5. 4 Articulated Natural Fingers extending downwards along -Y */}
      {fingerXs.map((fX, fIdx) => {
        const len = fingerLengths[fIdx];
        const r = fingerRadii[fIdx];
        const splay = (fIdx - 1.5) * 0.025; // Natural finger splay

        return (
          <group key={fIdx} position={[fX, -0.057, 0]} rotation={[0, splay, 0]}>
            {/* Proximal phalanx */}
            <mesh position={[0, -len * 0.28, len * 0.08]} rotation={[fingerCurl, 0, 0]}>
              <capsuleGeometry args={[r, len * 0.45, 8, 10]} />
              <primitive object={skinMat} attach="material" />
            </mesh>
            {/* Distal phalanx with smooth rounded fingertip */}
            <mesh position={[0, -len * 0.68, len * 0.22]} rotation={[fingerCurl * 1.35, 0, 0]}>
              <capsuleGeometry args={[r * 0.88, len * 0.40, 8, 10]} />
              <primitive object={skinMat} attach="material" />
            </mesh>
          </group>
        );
      })}
    </group>
  );
}

const SculptedHand = VietnameseHand;

/**
 * Dedicated Golden Olympia Laurel Wreath for Contestants (Vòng Nguyệt Quế Thí Sinh):
 * - Symmetrical twin arched golden branches curving around the crown of the head (radius ~0.088m).
 * - 14 paired golden laurel leaves angled outward with realistic leaf tips.
 * - Golden berry accents at branch nodes.
 * - Radiant gold PBR material (#ffd700, metalness: 0.95, roughness: 0.14, emissive: #f59e0b @ 0.25).
 * - Tilted slightly back (12 degrees, ~ -0.22 rad) atop the hair.
 */
export function ContestantHeadLaurelWreath({
  position = [0, 1.648, 0.008],
  rotation = [-0.18, 0, 0],
  scale = 1.0,
}: {
  position?: [number, number, number];
  rotation?: [number, number, number];
  scale?: number;
}) {
  // Exact shared parametric oval around the head in XZ plane:
  // theta = 0 is Front Forehead (+Z), theta = PI/2 is Left/Right Temple (±X), theta = PI is Back (-Z).
  // Radius X=0.134m, Z=0.140m clears all hair domes (0.124m) with ZERO mid-head clipping.
  const radiusX = 0.134;
  const radiusZ = 0.140;

  const { leftStemGeo, rightStemGeo, leafPairs } = useMemo(() => {
    const pointAt = (side: number, theta: number) =>
      new THREE.Vector3(
        side * Math.sin(theta) * radiusX,
        Math.sin(theta * 0.5) * 0.018 - (theta / Math.PI) * 0.012,
        Math.cos(theta) * radiusZ
      );

    const buildStemPts = (side: number) => {
      const pts: THREE.Vector3[] = [];
      for (let i = 0; i <= 18; i++) {
        const theta = (0.12 + (i / 18) * 0.84) * Math.PI; // Front brow gap (0.12π) -> Back knot (0.96π)
        pts.push(pointAt(side, theta));
      }
      return new THREE.CatmullRomCurve3(pts);
    };

    const leftGeo = new THREE.TubeGeometry(buildStemPts(-1), 24, 0.0042, 8, false);
    const rightGeo = new THREE.TubeGeometry(buildStemPts(1), 24, 0.0042, 8, false);

    const pairs: Array<{
      side: number;
      pos: [number, number, number];
      rot: [number, number, number];
      scale: number;
    }> = [];
    const numLeaves = 8; // 8 pairs per side = 16 layered golden laurel leaves

    for (const side of [-1, 1]) {
      for (let i = 0; i < numLeaves; i++) {
        const t = i / (numLeaves - 1);
        const theta = (0.13 + t * 0.80) * Math.PI;
        const p = pointAt(side, theta);
        // Aim leaf cluster forward along branch tangent and outward from skull
        const yaw = side * (theta - Math.PI * 0.5) * 0.72;
        pairs.push({
          side,
          pos: [p.x, p.y, p.z],
          rot: [0.35, yaw, -side * 0.28],
          scale: 0.74 + Math.sin((0.15 + t * 0.7) * Math.PI) * 0.28,
        });
      }
    }
    return { leftStemGeo: leftGeo, rightStemGeo: rightGeo, leafPairs: pairs };
  }, []);

  const goldMaterial = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        color: "#ffd700",
        metalness: 0.94,
        roughness: 0.14,
        emissive: new THREE.Color("#f59e0b"),
        emissiveIntensity: 0.30,
      }),
    []
  );

  const berryMaterial = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        color: "#fff1a8",
        metalness: 0.96,
        roughness: 0.10,
        emissive: new THREE.Color("#ffd700"),
        emissiveIntensity: 0.42,
      }),
    []
  );

  return (
    <group position={position} rotation={rotation} scale={scale}>
      {/* Twin Horizontal Curved Stems wrapping cleanly around hair crown */}
      <mesh geometry={leftStemGeo}>
        <primitive object={goldMaterial} attach="material" />
      </mesh>
      <mesh geometry={rightStemGeo}>
        <primitive object={goldMaterial} attach="material" />
      </mesh>

      {/* 16 Paired Golden Laurel Leaves & Berries seated along stems */}
      {leafPairs.map((p, idx) => (
        <group key={idx} position={p.pos} rotation={p.rot} scale={p.scale}>
          <mesh position={[0.011 * p.side, 0.011, 0.004]} rotation={[0.35, 0, -p.side * 0.42]}>
            <coneGeometry args={[0.0095, 0.032, 6]} />
            <primitive object={goldMaterial} attach="material" />
          </mesh>
          <mesh position={[-0.004 * p.side, 0.008, -0.006]} rotation={[-0.25, 0, p.side * 0.32]}>
            <coneGeometry args={[0.008, 0.025, 6]} />
            <primitive object={goldMaterial} attach="material" />
          </mesh>
          {idx % 2 === 0 && (
            <mesh position={[0, 0.005, 0.007]}>
              <sphereGeometry args={[0.0038, 8, 8]} />
              <primitive object={berryMaterial} attach="material" />
            </mesh>
          )}
        </group>
      ))}

      {/* Rear Ribbon Bow Accent at -Z (back of head, clear of neck/ponytail) */}
      <group position={[0, -0.004, -radiusZ + 0.005]}>
        <mesh>
          <sphereGeometry args={[0.009, 12, 12]} />
          <primitive object={goldMaterial} attach="material" />
        </mesh>
        <mesh position={[-0.014, -0.015, -0.002]} rotation={[0.1, 0, 0.32]}>
          <cylinderGeometry args={[0.003, 0.004, 0.032, 6]} />
          <primitive object={goldMaterial} attach="material" />
        </mesh>
        <mesh position={[0.014, -0.015, -0.002]} rotation={[0.1, 0, -0.32]}>
          <cylinderGeometry args={[0.003, 0.004, 0.032, 6]} />
          <primitive object={goldMaterial} attach="material" />
        </mesh>
      </group>
    </group>
  );
}

const CONTESTANT_STYLES: ContestantStyleConfig[] = [
  // Seat 0 (TS 1 / Cam 5): Nữ sinh thanh lịch đeo kính, da vàng sáng tự nhiên #f5cca8, tóc buộc thanh tú
  { gender: "female", skinTone: "#f5cca8", hairColor: "#171412", hairStyle: "ponytail", hasGlasses: true, glassesColor: "#334155" },
  // Seat 1 (TS 2 / Cam 6): Nam sinh tóc gọn gàng năng động, da vàng ấm tự nhiên #f2c396
  { gender: "male", skinTone: "#f2c396", hairColor: "#1a1614", hairStyle: "side_part", hasGlasses: false },
  // Seat 2 (TS 3 / Cam 7): Nữ sinh tóc ngắn cá tính thanh thoát, da vàng sáng hồng #f6cfaa
  { gender: "female", skinTone: "#f6cfaa", hairColor: "#1f1a16", hairStyle: "stylish_bob", hasGlasses: false },
  // Seat 3 (TS 4 / Cam 8): Nam sinh thư sinh đeo kính trí thức, da vàng mật ong ấm #eebf8e
  { gender: "male", skinTone: "#eebf8e", hairColor: "#181412", hairStyle: "textured_crop", hasGlasses: true, glassesColor: "#1e293b" },
  // Seat 4 (TS 5 / Cam 11): Nữ sinh tóc mái thưa buông nhẹ, da vàng sáng tự nhiên #f5cca8
  { gender: "female", skinTone: "#f5cca8", hairColor: "#201a15", hairStyle: "layered_fringe", hasGlasses: false },
  // Seat 5 (TS 6 / Cam 12): Nam sinh tóc cắt gọn gàng, da vàng ấm tự nhiên #f2c396
  { gender: "male", skinTone: "#f2c396", hairColor: "#171412", hairStyle: "neat_fade", hasGlasses: false },
  // Seat 6 (TS 7 / Cam 13): Nữ sinh đeo kính gọng mảnh thanh lịch, tóc gợn sóng nhẹ, da vàng sáng ấm #f6cfaa
  { gender: "female", skinTone: "#f6cfaa", hairColor: "#1c1815", hairStyle: "wavy_volume", hasGlasses: true, glassesColor: "#475569" },
  // Seat 7 (TS 8 / Cam 14): Nam sinh phong thái tự tin, da vàng ấm tự nhiên #f2c396
  { gender: "male", skinTone: "#f2c396", hairColor: "#191512", hairStyle: "undercut", hasGlasses: false },
];

/**
 * Distinct multi-layered 3D student hairstyles matching ContestantStyleConfig["hairStyle"]
 */
function ContestantHairMesh({
  hairStyle,
  hairMat,
}: {
  hairStyle: ContestantStyleConfig["hairStyle"];
  hairMat: THREE.Material;
}) {
  if (hairStyle === "ponytail") {
    return (
      <group>
        {/* Smooth parted cranial dome */}
        <mesh position={[0, 0.090, -0.006]} scale={[1.05, 1.03, 1.05]}>
          <sphereGeometry args={[0.075, 24, 24]} />
          <primitive object={hairMat} attach="material" />
        </mesh>
        {/* Soft parted front curtain bangs */}
        <mesh position={[-0.024, 0.104, 0.050]} rotation={[0.18, 0.20, 0.35]}>
          <capsuleGeometry args={[0.011, 0.042, 6, 10]} />
          <primitive object={hairMat} attach="material" />
        </mesh>
        <mesh position={[0.024, 0.104, 0.050]} rotation={[0.18, -0.20, -0.35]}>
          <capsuleGeometry args={[0.011, 0.042, 6, 10]} />
          <primitive object={hairMat} attach="material" />
        </mesh>
        {/* Delicate temple cheek wisps */}
        <mesh position={[-0.065, 0.048, 0.022]} rotation={[0.08, 0, -0.08]}>
          <capsuleGeometry args={[0.007, 0.058, 6, 10]} />
          <primitive object={hairMat} attach="material" />
        </mesh>
        <mesh position={[0.065, 0.048, 0.022]} rotation={[0.08, 0, 0.08]}>
          <capsuleGeometry args={[0.007, 0.058, 6, 10]} />
          <primitive object={hairMat} attach="material" />
        </mesh>
        {/* Navy scrunchy hair tie at back crown */}
        <mesh position={[0, 0.072, -0.076]} rotation={[0.6, 0, 0]}>
          <torusGeometry args={[0.016, 0.005, 10, 18]} />
          <meshStandardMaterial color="#1e3a8a" roughness={0.45} />
        </mesh>
        {/* Full flowing ponytail sweeping gracefully down back of neck/shoulders */}
        <mesh position={[0, 0.015, -0.098]} rotation={[0.24, 0, 0]}>
          <capsuleGeometry args={[0.020, 0.085, 8, 14]} />
          <primitive object={hairMat} attach="material" />
        </mesh>
        <mesh position={[0, -0.075, -0.112]} rotation={[0.06, 0, 0]}>
          <coneGeometry args={[0.022, 0.095, 14]} />
          <primitive object={hairMat} attach="material" />
        </mesh>
      </group>
    );
  }

  if (hairStyle === "stylish_bob") {
    return (
      <group>
        <mesh position={[0, 0.092, -0.008]} scale={[1.08, 1.04, 1.08]}>
          <sphereGeometry args={[0.076, 24, 24]} />
          <primitive object={hairMat} attach="material" />
        </mesh>
        {/* Airy straight fringe */}
        <mesh position={[0, 0.102, 0.058]} rotation={[0.10, 0, Math.PI / 2]}>
          <capsuleGeometry args={[0.009, 0.048, 6, 10]} />
          <primitive object={hairMat} attach="material" />
        </mesh>
        {/* Rounded chin-length bob wings hugging cheeks */}
        <mesh position={[-0.068, 0.040, 0.008]} rotation={[0.05, 0, 0.10]}>
          <capsuleGeometry args={[0.016, 0.076, 8, 12]} />
          <primitive object={hairMat} attach="material" />
        </mesh>
        <mesh position={[0.068, 0.040, 0.008]} rotation={[0.05, 0, -0.10]}>
          <capsuleGeometry args={[0.016, 0.076, 8, 12]} />
          <primitive object={hairMat} attach="material" />
        </mesh>
        {/* Full rounded back bob drape */}
        <mesh position={[0, 0.036, -0.036]} scale={[0.92, 1.0, 0.62]}>
          <cylinderGeometry args={[0.062, 0.068, 0.11, 18]} />
          <primitive object={hairMat} attach="material" />
        </mesh>
      </group>
    );
  }

  if (hairStyle === "layered_fringe" || hairStyle === "wavy_volume") {
    const isWavy = hairStyle === "wavy_volume";
    return (
      <group>
        <mesh position={[0, 0.092, -0.006]} scale={[1.07, 1.05, 1.07]}>
          <sphereGeometry args={[0.076, 24, 24]} />
          <primitive object={hairMat} attach="material" />
        </mesh>
        {/* Delicate forehead bangs */}
        <mesh position={[isWavy ? 0.014 : 0, 0.104, 0.056]} rotation={[0.12, 0, isWavy ? -0.12 : Math.PI / 2]}>
          <capsuleGeometry args={[0.008, isWavy ? 0.052 : 0.046, 6, 10]} />
          <primitive object={hairMat} attach="material" />
        </mesh>
        {/* Upper face-framing locks */}
        <mesh position={[-0.067, 0.042, 0.014]} rotation={[0.06, 0, -0.07]}>
          <capsuleGeometry args={[isWavy ? 0.015 : 0.012, 0.095, 8, 12]} />
          <primitive object={hairMat} attach="material" />
        </mesh>
        <mesh position={[0.067, 0.042, 0.014]} rotation={[0.06, 0, 0.07]}>
          <capsuleGeometry args={[isWavy ? 0.015 : 0.012, 0.095, 8, 12]} />
          <primitive object={hairMat} attach="material" />
        </mesh>
        {/* Shoulder-draping front extensions */}
        <mesh position={[-0.058, -0.042, 0.022]} rotation={[0.14, 0, isWavy ? -0.06 : -0.02]}>
          <capsuleGeometry args={[isWavy ? 0.014 : 0.011, 0.11, 8, 12]} />
          <primitive object={hairMat} attach="material" />
        </mesh>
        <mesh position={[0.058, -0.042, 0.022]} rotation={[0.14, 0, isWavy ? 0.06 : 0.02]}>
          <capsuleGeometry args={[isWavy ? 0.014 : 0.011, 0.11, 8, 12]} />
          <primitive object={hairMat} attach="material" />
        </mesh>
        {/* Long cascading rear hair covering upper back */}
        <mesh position={[0, -0.038, -0.038]} scale={[isWavy ? 0.96 : 0.86, 1.0, 0.58]}>
          <cylinderGeometry args={[0.052, isWavy ? 0.082 : 0.070, 0.24, 18]} />
          <primitive object={hairMat} attach="material" />
        </mesh>
      </group>
    );
  }

  // Male hairstyles: side_part, textured_crop, neat_fade, undercut
  const isUndercut = hairStyle === "undercut";
  const isCrop = hairStyle === "textured_crop";
  return (
    <group>
      <mesh
        position={[0, isUndercut ? 0.094 : 0.088, -0.005]}
        scale={[hairStyle === "neat_fade" ? 1.01 : 1.04, isUndercut ? 1.08 : 1.04, 1.04]}
      >
        <sphereGeometry args={[0.075, 24, 24]} />
        <primitive object={hairMat} attach="material" />
      </mesh>
      {/* Top / front volume sweep */}
      <mesh
        position={[isCrop ? 0 : 0.012, isUndercut ? 0.120 : 0.110, isCrop ? 0.032 : 0.020]}
        rotation={[isUndercut ? -0.24 : -0.08, 0.06, isCrop ? Math.PI / 2 : -0.06]}
      >
        <capsuleGeometry args={[isUndercut ? 0.022 : 0.017, isCrop ? 0.052 : 0.064, 8, 12]} />
        <primitive object={hairMat} attach="material" />
      </mesh>
      {/* Trim male temples */}
      <mesh position={[-0.062, 0.080, 0.014]} rotation={[0, 0, -0.14]}>
        <capsuleGeometry args={[isUndercut ? 0.008 : 0.011, 0.042, 6, 8]} />
        <primitive object={hairMat} attach="material" />
      </mesh>
      <mesh position={[0.062, 0.080, 0.014]} rotation={[0, 0, 0.14]}>
        <capsuleGeometry args={[isUndercut ? 0.008 : 0.011, 0.042, 6, 8]} />
        <primitive object={hairMat} attach="material" />
      </mesh>
    </group>
  );
}

export function ContestantFigure({
  seatId,
  gender,
  position = [0, 0, 0],
  isWalking = false,
  walkPhase,
  walkPhaseRef,
  quality = "HIGH",
  gesture = "none",
  gestureProgress = 0,
  gestureProgressRef,
  isBuzzed = false,
  posture = "desk",
}: {
  seatId: number;
  gender?: "male" | "female";
  position?: [number, number, number];
  isWalking?: boolean;
  walkPhase?: number;
  walkPhaseRef?: React.RefObject<number>;
  quality?: "HIGH" | "MEDIUM" | "LIGHT";
  gesture?: "none" | "wave" | "fist_pump" | "heart" | "open_arms" | "desk_bow" | "clap";
  gestureProgress?: number;
  gestureProgressRef?: React.RefObject<number>;
  isBuzzed?: boolean;
  posture?: "standing" | "desk";
}) {
  const defaultStyle = CONTESTANT_STYLES[seatId % CONTESTANT_STYLES.length];
  const style =
    gender === "male" || gender === "female"
      ? (CONTESTANT_STYLES.filter((s) => s.gender === gender)[seatId % 4] ?? defaultStyle)
      : defaultStyle;
  const isFemale = style.gender === "female";
  const chestRef = useRef<THREE.Group>(null);
  const headRef = useRef<THREE.Group>(null);
  const leftLegRef = useRef<THREE.Group>(null);
  const rightLegRef = useRef<THREE.Group>(null);
  const leftArmRef = useRef<THREE.Group>(null);
  const leftForearmRef = useRef<THREE.Group>(null);
  const leftWristRef = useRef<THREE.Group>(null);
  const rightArmRef = useRef<THREE.Group>(null);
  const rightForearmRef = useRef<THREE.Group>(null);
  const rightWristRef = useRef<THREE.Group>(null);
  const skinMat = useMemo(() => createWarmPeachSkinMaterial(style.skinTone), [style.skinTone]);
  const hairMat = useMemo(() => createHairMaterial(style.hairColor), [style.hairColor]);
  const contestantTorsoGeom = useMemo(
    () => createProceduralTorsoGeometry(isFemale ? "contestant_female" : "contestant_male"),
    [isFemale]
  );
  const contestantPelvisGeom = useMemo(
    () => createProceduralPelvisGeometry(isFemale ? "female" : "male"),
    [isFemale]
  );
  const figureRef = useRef<THREE.Group>(null);

  useEffect(() => {
    figureRef.current?.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        obj.castShadow = true;
      }
    });
  }, []);

  // Micro-breathing & natural student signature gestures / walking animation via useFrame
  useFrame(({ clock }) => {
    const t = clock.getElapsedTime();
    const effProgress = gestureProgressRef?.current !== undefined ? gestureProgressRef.current : gestureProgress;

    if (isWalking) {
      // Synchronize walking stride to unified cadence (omega = 8.5 rad/s, natural 108 steps/min pace)
      const activeWalkPhase =
        walkPhaseRef?.current !== undefined
          ? walkPhaseRef.current
          : (walkPhase !== undefined ? walkPhase : t * 8.5);
      const stride = Math.sin(activeWalkPhase) * 0.35;
      const armStride = Math.sin(activeWalkPhase) * 0.25;
      if (leftLegRef.current) { leftLegRef.current.rotation.x = stride; leftLegRef.current.rotation.z = 0; }
      if (rightLegRef.current) { rightLegRef.current.rotation.x = -stride; rightLegRef.current.rotation.z = 0; }
      if (leftArmRef.current) { leftArmRef.current.rotation.x = -armStride; leftArmRef.current.rotation.y = 0; leftArmRef.current.rotation.z = -0.04; }
      if (leftForearmRef.current) { leftForearmRef.current.rotation.x = -0.22; leftForearmRef.current.rotation.y = 0; leftForearmRef.current.rotation.z = 0; }
      if (leftWristRef.current) { leftWristRef.current.rotation.set(0.06, 0, -0.02); }
      if (rightArmRef.current) { rightArmRef.current.rotation.x = armStride; rightArmRef.current.rotation.y = 0; rightArmRef.current.rotation.z = 0.04; }
      if (rightForearmRef.current) { rightForearmRef.current.rotation.x = -0.22; rightForearmRef.current.rotation.y = 0; rightForearmRef.current.rotation.z = 0; }
      if (rightWristRef.current) { rightWristRef.current.rotation.set(0.06, 0, 0.02); }
      if (chestRef.current) {
        chestRef.current.rotation.set(0, 0, 0);
        chestRef.current.position.set(0, 0, 0);
        chestRef.current.scale.set(1, 1, 1);
      }
      if (headRef.current) {
        headRef.current.rotation.set(0, 0, 0);
      }
    } else {
      // Kinematic ease-in and ease-out smoothing buffer using C2 Hermite smootherstep
      // Eliminates sudden popping or stiffness across shoulder, elbow, and wrist joints
      let gestureBlend = 0;
      if (gesture !== "none" && gesture !== "desk_bow") {
        const p = Math.max(0, Math.min(1.0, effProgress));
        const easeEdge = 0.25; // smooth ramp in and out
        if (p < easeEdge) {
          const s = p / easeEdge;
          gestureBlend = s * s * s * (s * (s * 6 - 15) + 10);
        } else if (p > 1.0 - easeEdge) {
          const s = (1.0 - p) / easeEdge;
          gestureBlend = s * s * s * (s * (s * 6 - 15) + 10);
        } else {
          gestureBlend = 1.0;
        }
      } else if (gesture === "desk_bow") {
        const p = Math.max(0, Math.min(1.0, effProgress));
        const s = Math.sin(p * Math.PI);
        gestureBlend = s * s * (3 - 2 * s);
      }

      if (leftLegRef.current) { leftLegRef.current.rotation.x = 0; leftLegRef.current.rotation.z = 0; }
      if (rightLegRef.current) { rightLegRef.current.rotation.x = 0; rightLegRef.current.rotation.z = 0; }

      // 1. Baseline Idle Posture:
      // - "standing": Upright natural posture with arms relaxed vertically straight down alongside thighs
      //   (used behind grandstand doorway wings before entrance, Về Đích standing stage, & awards podium).
      // - "desk": Authentic podium workstation posture resting over keyboard/buzzer.
      const idleBreath = Math.sin(t * 1.8 + seatId * 1.2) * 0.012;
      const typingFreq = 7.5;
      const typingWiggle = Math.sin(t * typingFreq + seatId * 2.1) * 0.016;
      const keyTap = Math.sin(t * (typingFreq * 2) + seatId * 3.4) * 0.018;
      const isStandingPosture = posture === "standing";

      const idleLeftArm = isStandingPosture
        ? { x: 0.02 + idleBreath * 0.6, y: 0.0, z: -0.025 }
        : {
            x: -0.58 + idleBreath,
            y: 0.08,
            z: -0.08,
          };
      const idleLeftForearm = isStandingPosture
        ? { x: -0.06, y: 0.0, z: 0.015 }
        : {
            x: -0.78 + idleBreath * 0.3,
            y: 0.10,
            z: -0.06,
          };
      const idleLeftWrist = isStandingPosture
        ? { x: 0.02, y: 0.0, z: 0.0 }
        : {
            x: 0.22,
            y: -0.06,
            z: 0.04,
          };

      let idleRightArm = isStandingPosture
        ? { x: 0.02 + idleBreath * 0.6, y: 0.0, z: 0.025 }
        : {
            x: -0.60 + idleBreath,
            y: -0.08,
            z: 0.08,
          };
      let idleRightForearm = isStandingPosture
        ? { x: -0.06, y: 0.0, z: -0.015 }
        : {
            x: -0.82 + typingWiggle,
            y: -0.10,
            z: 0.06,
          };
      let idleRightWrist = isStandingPosture
        ? { x: 0.02, y: 0.0, z: 0.0 }
        : {
            x: 0.24 + keyTap,
            y: 0.06,
            z: -0.04,
          };

      if (!isStandingPosture && isBuzzed) {
        // Red dome buzzer is at X = +0.26m, Z = -0.15m: right hand reaches and presses down firmly
        idleRightArm = {
          x: -0.74,
          y: -0.25,
          z: 0.22,
        };
        idleRightForearm = {
          x: -0.84,
          y: -0.16,
          z: 0.14,
        };
        idleRightWrist = {
          x: 0.40,
          y: 0.10,
          z: -0.06,
        };
      }

      const headReadScan = Math.sin(t * 1.2 + seatId * 0.9) * (isStandingPosture ? 0.015 : 0.035);
      const idleHead = isStandingPosture
        ? {
            x: 0.02 + Math.sin(t * 1.5 + seatId) * 0.008,
            y: headReadScan,
            z: 0,
          }
        : {
            x: 0.14 + Math.sin(t * 1.5 + seatId) * 0.010,
            y: headReadScan,
            z: 0,
          };
      const idleChest = { x: isStandingPosture ? 0.0 : 0.12 }; // Upright behind door; forward focus at workstation

      // 2. Target signature gesture posture
      let targetLeftArm = { ...idleLeftArm };
      let targetLeftForearm = { ...idleLeftForearm };
      let targetLeftWrist = { ...idleLeftWrist };
      let targetRightArm = { ...idleRightArm };
      let targetRightForearm = { ...idleRightForearm };
      let targetRightWrist = { ...idleRightWrist };
      let targetHead = { ...idleHead };
      let targetChest = { ...idleChest };

      if (gesture === "wave") {
        const wave = Math.sin(t * 5.8);
        const waveLag = Math.sin(t * 5.8 - 0.45);
        targetRightArm = { x: -0.32, y: 0.12, z: 1.48 };
        targetRightForearm = { x: -1.28, y: 0.15, z: 0.55 + wave * 0.28 };
        targetRightWrist = { x: -0.15, y: 0.10, z: 0.20 + waveLag * 0.22 };
        targetLeftArm = { x: -0.04, y: 0, z: -0.08 };
        targetLeftForearm = { x: -0.28, y: 0, z: 0 };
        targetHead = { x: -0.02, y: 0.04, z: -0.04 };
        targetChest = { x: -0.02 };
      } else if (gesture === "fist_pump") {
        const pump = Math.sin(effProgress * Math.PI * 4) * 0.12;
        targetRightArm = { x: -0.45, y: -0.15, z: -0.20 };
        targetRightForearm = { x: -1.55 + pump * 0.40, y: -0.30, z: -0.45 };
        targetRightWrist = { x: 0.12, y: -0.10, z: 0.05 };
        targetLeftArm = { x: -0.04, y: 0, z: -0.08 };
        targetLeftForearm = { x: -0.28, y: 0, z: 0 };
        targetHead = { x: -0.06 + pump * 0.1, y: 0, z: 0 };
        targetChest = { x: -0.04 };
      } else if (gesture === "heart") {
        targetRightArm = { x: -0.30, y: -0.20, z: -0.15 };
        targetRightForearm = { x: -1.35, y: -0.55, z: -0.85 };
        targetRightWrist = { x: 0.18, y: 0.10, z: -0.12 };
        targetLeftArm = { x: -0.04, y: 0, z: -0.08 };
        targetLeftForearm = { x: -0.28, y: 0, z: 0 };
        targetHead = { x: 0.08, y: 0, z: 0 };
        targetChest = { x: -0.02 };
      } else if (gesture === "open_arms") {
        targetLeftArm = { x: -0.15, y: 0, z: -0.75 };
        targetLeftForearm = { x: -0.35, y: 0, z: -0.20 };
        targetLeftWrist = { x: 0.12, y: 0, z: -0.08 };
        targetRightArm = { x: -0.15, y: 0, z: 0.75 };
        targetRightForearm = { x: -0.35, y: 0, z: 0.20 };
        targetRightWrist = { x: 0.12, y: 0, z: 0.08 };
        targetHead = { x: -0.04, y: 0, z: 0 };
        targetChest = { x: -0.04 };
      } else if (gesture === "desk_bow") {
        const bowAngle = gestureBlend * 0.20;
        targetLeftArm = { x: -0.35, y: 0, z: -0.08 };
        targetLeftForearm = { x: -0.40, y: 0, z: 0 };
        targetRightArm = { x: -0.35, y: 0, z: 0.08 };
        targetRightForearm = { x: -0.40, y: 0, z: 0 };
        targetLeftWrist = { x: 0.10, y: 0, z: 0 };
        targetRightWrist = { x: 0.10, y: 0, z: 0 };
        targetHead = { x: bowAngle * 0.85, y: 0, z: 0 };
        targetChest = { x: bowAngle * 0.55 };
      } else if (gesture === "clap") {
        const clapOsc = Math.sin(t * 11.5) * 0.10;
        targetLeftArm = { x: -0.58, y: 0.12, z: 0.16 };
        targetLeftForearm = { x: -1.18, y: -0.46 + clapOsc, z: -0.22 };
        targetRightArm = { x: -0.58, y: -0.12, z: -0.16 };
        targetRightForearm = { x: -1.18, y: 0.46 - clapOsc, z: 0.22 };
        targetLeftWrist = { x: 0.10, y: -0.06, z: -0.08 };
        targetRightWrist = { x: 0.10, y: 0.06, z: 0.08 };
        targetHead = { x: 0.02 + Math.sin(t * 3.2) * 0.02, y: 0, z: 0 };
        targetChest = { x: -0.02 };
      }

      // 3. Smooth kinematic interpolation with C2 smootherstep buffer
      if (leftArmRef.current) {
        leftArmRef.current.rotation.x = THREE.MathUtils.lerp(idleLeftArm.x, targetLeftArm.x, gestureBlend);
        leftArmRef.current.rotation.y = THREE.MathUtils.lerp(idleLeftArm.y, targetLeftArm.y, gestureBlend);
        leftArmRef.current.rotation.z = THREE.MathUtils.lerp(idleLeftArm.z, targetLeftArm.z, gestureBlend);
      }
      if (leftForearmRef.current) {
        leftForearmRef.current.rotation.x = THREE.MathUtils.lerp(idleLeftForearm.x, targetLeftForearm.x, gestureBlend);
        leftForearmRef.current.rotation.y = THREE.MathUtils.lerp(idleLeftForearm.y, targetLeftForearm.y, gestureBlend);
        leftForearmRef.current.rotation.z = THREE.MathUtils.lerp(idleLeftForearm.z, targetLeftForearm.z, gestureBlend);
      }
      if (leftWristRef.current) {
        leftWristRef.current.rotation.x = THREE.MathUtils.lerp(idleLeftWrist.x, targetLeftWrist.x, gestureBlend);
        leftWristRef.current.rotation.y = THREE.MathUtils.lerp(idleLeftWrist.y, targetLeftWrist.y, gestureBlend);
        leftWristRef.current.rotation.z = THREE.MathUtils.lerp(idleLeftWrist.z, targetLeftWrist.z, gestureBlend);
      }
      if (rightArmRef.current) {
        rightArmRef.current.rotation.x = THREE.MathUtils.lerp(idleRightArm.x, targetRightArm.x, gestureBlend);
        rightArmRef.current.rotation.y = THREE.MathUtils.lerp(idleRightArm.y, targetRightArm.y, gestureBlend);
        rightArmRef.current.rotation.z = THREE.MathUtils.lerp(idleRightArm.z, targetRightArm.z, gestureBlend);
      }
      if (rightForearmRef.current) {
        rightForearmRef.current.rotation.x = THREE.MathUtils.lerp(idleRightForearm.x, targetRightForearm.x, gestureBlend);
        rightForearmRef.current.rotation.y = THREE.MathUtils.lerp(idleRightForearm.y, targetRightForearm.y, gestureBlend);
        rightForearmRef.current.rotation.z = THREE.MathUtils.lerp(idleRightForearm.z, targetRightForearm.z, gestureBlend);
      }
      if (rightWristRef.current) {
        rightWristRef.current.rotation.x = THREE.MathUtils.lerp(idleRightWrist.x, targetRightWrist.x, gestureBlend);
        rightWristRef.current.rotation.y = THREE.MathUtils.lerp(idleRightWrist.y, targetRightWrist.y, gestureBlend);
        rightWristRef.current.rotation.z = THREE.MathUtils.lerp(idleRightWrist.z, targetRightWrist.z, gestureBlend);
      }
      if (headRef.current) {
        headRef.current.rotation.x = THREE.MathUtils.lerp(idleHead.x, targetHead.x, gestureBlend);
        headRef.current.rotation.y = THREE.MathUtils.lerp(idleHead.y, targetHead.y, gestureBlend);
        headRef.current.rotation.z = THREE.MathUtils.lerp(idleHead.z, targetHead.z, gestureBlend);
      }
      if (chestRef.current) {
        chestRef.current.rotation.x = THREE.MathUtils.lerp(idleChest.x, targetChest.x, gestureBlend);
        const breathWeight = 1.0 - gestureBlend * 0.7;
        chestRef.current.position.y = Math.sin(t * 1.8 + seatId * 1.2) * 0.002 * breathWeight;
        chestRef.current.scale.set(
          1 + Math.sin(t * 1.8 + seatId) * 0.004 * breathWeight,
          1,
          1 + Math.sin(t * 1.8 + seatId) * 0.004 * breathWeight
        );
      }
    }
  });

  const shirtColor = "#ffffff";
  const collarColor = "#1e3a8a"; // Iconic Olympia Navy Blue collar
  const placketColor = "#1e3a8a";
  const trouserColor = "#0f172a";
  const skirtColor = "#111b36";
  const shoulderX = isFemale ? 0.114 : 0.132;
  const shoulderY = isFemale ? 1.204 : 1.220;
  const handScale = isFemale ? 0.80 : 0.86;
  const legSpreadX = isFemale ? 0.052 : 0.062;

  return (
    <group ref={figureRef} position={position}>
      {/* ── LOWER BODY (Female: Pleated Navy A-Line Skirt + Slender Legs; Male: Tailored Navy Trousers) ── */}
      <group name="static-lower-body">
        <mesh position={[0, 0.76, 0]} geometry={contestantPelvisGeom} castShadow={true}>
          <meshStandardMaterial color={trouserColor} roughness={0.85} />
        </mesh>

        {isFemale && (
          <group>
            {/* A-Line Flared Schoolgirl Skirt Shell */}
            <mesh position={[0, 0.685, 0]} castShadow={true}>
              <cylinderGeometry args={[0.118, 0.174, 0.285, 28]} />
              <meshStandardMaterial color={skirtColor} roughness={0.78} />
            </mesh>
            {/* Crisp Vertical Skirt Pleats */}
            {[0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map((pIdx) => {
              const ang = (pIdx / 12) * Math.PI * 2;
              const rx = Math.sin(ang) * 0.144;
              const rz = Math.cos(ang) * 0.136;
              return (
                <mesh
                  key={`skirt-pleat-${pIdx}`}
                  position={[rx, 0.680, rz]}
                  rotation={[0, ang, 0]}
                  castShadow={false}
                >
                  <boxGeometry args={[0.006, 0.275, 0.012]} />
                  <meshStandardMaterial color="#1e293b" roughness={0.75} />
                </mesh>
              );
            })}
          </group>
        )}

        {/* Belt & Gold Buckle */}
        <mesh position={[0, 0.825, 0]} castShadow={true}>
          <boxGeometry args={[isFemale ? 0.214 : 0.240, isFemale ? 0.020 : 0.024, isFemale ? 0.136 : 0.150]} />
          <meshStandardMaterial color="#1e293b" roughness={0.8} />
        </mesh>
        <mesh position={[0, 0.825, isFemale ? 0.070 : 0.077]} castShadow={true}>
          <boxGeometry args={[0.022, 0.015, 0.005]} />
          <meshStandardMaterial color="#f59e0b" metalness={0.8} roughness={0.2} />
        </mesh>
      </group>

      {/* Left Leg */}
      <group ref={leftLegRef} position={[-legSpreadX, 0.72, 0]}>
        <mesh position={[0, -0.16, 0]} castShadow={true}>
          <cylinderGeometry args={[isFemale ? 0.038 : 0.047, isFemale ? 0.031 : 0.038, 0.32, 20]} />
          {isFemale ? <primitive object={skinMat} attach="material" /> : <meshStandardMaterial color={trouserColor} roughness={0.85} />}
        </mesh>
        <group position={[0, -0.32, 0]}>
          <mesh position={[0, -0.15, 0]} castShadow={true}>
            <cylinderGeometry args={[isFemale ? 0.031 : 0.038, isFemale ? 0.023 : 0.029, 0.30, 20]} />
            {isFemale ? <primitive object={skinMat} attach="material" /> : <meshStandardMaterial color={trouserColor} roughness={0.85} />}
          </mesh>
          {isFemale && (
            <mesh position={[0, -0.31, 0]}>
              <cylinderGeometry args={[0.023, 0.021, 0.045, 16]} />
              <meshStandardMaterial color="#f8fafc" roughness={0.65} />
            </mesh>
          )}
          <mesh position={[0, -0.34, isFemale ? 0.030 : 0.038]} castShadow={true}>
            <boxGeometry args={[isFemale ? 0.056 : 0.068, isFemale ? 0.034 : 0.042, isFemale ? 0.142 : 0.16]} />
            <meshStandardMaterial color="#020617" roughness={0.3} metalness={0.5} />
          </mesh>
        </group>
      </group>

      {/* Right Leg */}
      <group ref={rightLegRef} position={[legSpreadX, 0.72, 0]}>
        <mesh position={[0, -0.16, 0]} castShadow={true}>
          <cylinderGeometry args={[isFemale ? 0.038 : 0.047, isFemale ? 0.031 : 0.038, 0.32, 20]} />
          {isFemale ? <primitive object={skinMat} attach="material" /> : <meshStandardMaterial color={trouserColor} roughness={0.85} />}
        </mesh>
        <group position={[0, -0.32, 0]}>
          <mesh position={[0, -0.15, 0]} castShadow={true}>
            <cylinderGeometry args={[isFemale ? 0.031 : 0.038, isFemale ? 0.023 : 0.029, 0.30, 20]} />
            {isFemale ? <primitive object={skinMat} attach="material" /> : <meshStandardMaterial color={trouserColor} roughness={0.85} />}
          </mesh>
          {isFemale && (
            <mesh position={[0, -0.31, 0]}>
              <cylinderGeometry args={[0.023, 0.021, 0.045, 16]} />
              <meshStandardMaterial color="#f8fafc" roughness={0.65} />
            </mesh>
          )}
          <mesh position={[0, -0.34, isFemale ? 0.030 : 0.038]} castShadow={true}>
            <boxGeometry args={[isFemale ? 0.056 : 0.068, isFemale ? 0.034 : 0.042, isFemale ? 0.142 : 0.16]} />
            <meshStandardMaterial color="#020617" roughness={0.3} metalness={0.5} />
          </mesh>
        </group>
      </group>

      {/* ── UPPER BODY (Gender-Distinct Procedural Torso & Uniform) ── */}
      <group ref={chestRef}>
        <mesh geometry={contestantTorsoGeom} castShadow={true}>
          <meshStandardMaterial color={shirtColor} roughness={0.45} />
        </mesh>

        {/* ── COLLAR, BOW / POLO PLACKET & EMBLEM ── */}
        <group name="static-torso-accents">
          <mesh position={[0, isFemale ? 1.272 : 1.285, 0.010]}>
            <cylinderGeometry args={[isFemale ? 0.032 : 0.036, isFemale ? 0.036 : 0.040, 0.022, 24]} />
            <meshStandardMaterial color={collarColor} roughness={0.35} />
          </mesh>
          <mesh position={[-0.036, isFemale ? 1.262 : 1.275, 0.058]} rotation={[0.26, -0.12, -0.18]}>
            <boxGeometry args={[isFemale ? 0.038 : 0.044, 0.030, 0.004]} />
            <meshStandardMaterial color={collarColor} roughness={0.35} />
          </mesh>
          <mesh position={[0.036, isFemale ? 1.262 : 1.275, 0.058]} rotation={[0.26, 0.12, 0.18]}>
            <boxGeometry args={[isFemale ? 0.038 : 0.044, 0.030, 0.004]} />
            <meshStandardMaterial color={collarColor} roughness={0.35} />
          </mesh>

          {isFemale ? (
            /* Female Student Uniform Ribbon Bow */
            <group position={[0, 1.242, 0.064]}>
              <mesh position={[-0.016, 0.002, 0]} rotation={[0, 0, 0.22]}>
                <boxGeometry args={[0.024, 0.014, 0.005]} />
                <meshStandardMaterial color="#1e3a8a" roughness={0.38} />
              </mesh>
              <mesh position={[0.016, 0.002, 0]} rotation={[0, 0, -0.22]}>
                <boxGeometry args={[0.024, 0.014, 0.005]} />
                <meshStandardMaterial color="#1e3a8a" roughness={0.38} />
              </mesh>
              <mesh position={[0, 0.002, 0.003]}>
                <sphereGeometry args={[0.0065, 10, 10]} />
                <meshStandardMaterial color="#f59e0b" metalness={0.7} roughness={0.25} />
              </mesh>
              <mesh position={[-0.009, -0.018, 0.001]} rotation={[0.12, 0, -0.14]}>
                <boxGeometry args={[0.009, 0.028, 0.004]} />
                <meshStandardMaterial color="#1e3a8a" roughness={0.38} />
              </mesh>
              <mesh position={[0.009, -0.018, 0.001]} rotation={[0.12, 0, 0.14]}>
                <boxGeometry args={[0.009, 0.028, 0.004]} />
                <meshStandardMaterial color="#1e3a8a" roughness={0.38} />
              </mesh>
            </group>
          ) : (
            /* Male Polo Vertical Placket + Buttons */
            <>
              <mesh position={[0, 1.185, 0.066]}>
                <boxGeometry args={[0.018, 0.10, 0.004]} />
                <meshStandardMaterial color={placketColor} roughness={0.35} />
              </mesh>
              <mesh position={[0, 1.22, 0.070]} rotation={[Math.PI / 2, 0, 0]}>
                <cylinderGeometry args={[0.0028, 0.0028, 0.004, 10]} />
                <meshStandardMaterial color="#f8fafc" roughness={0.2} metalness={0.4} />
              </mesh>
              <mesh position={[0, 1.17, 0.070]} rotation={[Math.PI / 2, 0, 0]}>
                <cylinderGeometry args={[0.0028, 0.0028, 0.004, 10]} />
                <meshStandardMaterial color="#f8fafc" roughness={0.2} metalness={0.4} />
              </mesh>
            </>
          )}

          {/* Golden Laurel Branch Chest Badge (Left Breast) */}
          <mesh position={[isFemale ? -0.048 : -0.055, isFemale ? 1.168 : 1.17, isFemale ? 0.070 : 0.068]}>
            <boxGeometry args={[0.018, 0.014, 0.003]} />
            <meshStandardMaterial color="#f59e0b" metalness={0.7} roughness={0.2} />
          </mesh>
          <mesh position={[isFemale ? -0.048 : -0.055, isFemale ? 1.168 : 1.17, isFemale ? 0.072 : 0.070]}>
            <sphereGeometry args={[0.0040, 10, 10]} />
            <meshBasicMaterial color="#fef08a" />
          </mesh>
        </group>

        {/* ── ARMS & HANDS (Slender feminine limbs vs athletic male limbs) ── */}
        <group position={[-shoulderX, shoulderY, 0.002]}>
          <group ref={leftArmRef}>
            <mesh position={[0, -0.002, 0]}>
              <capsuleGeometry args={[isFemale ? 0.021 : 0.026, 0.012, 8, 16]} />
              <meshStandardMaterial color={shirtColor} roughness={0.45} />
            </mesh>
            <mesh position={[0, -0.055, 0]} rotation={[0.02, 0, -0.02]}>
              <cylinderGeometry args={[isFemale ? 0.022 : 0.027, isFemale ? 0.019 : 0.024, 0.105, 18]} />
              <meshStandardMaterial color={shirtColor} roughness={0.45} />
            </mesh>
            <mesh position={[0, -0.110, 0]} rotation={[0.02, 0, -0.02]}>
              <cylinderGeometry args={[isFemale ? 0.0195 : 0.0245, isFemale ? 0.0195 : 0.0245, 0.014, 18]} />
              <meshStandardMaterial color={collarColor} roughness={0.35} />
            </mesh>
            <group ref={leftForearmRef} position={[0, -0.114, 0]}>
              <mesh position={[0, -0.002, 0]}>
                <capsuleGeometry args={[isFemale ? 0.016 : 0.020, 0.008, 8, 14]} />
                <primitive object={skinMat} attach="material" />
              </mesh>
              <mesh position={[0, -0.062, 0]}>
                <cylinderGeometry args={[isFemale ? 0.017 : 0.021, isFemale ? 0.0135 : 0.017, 0.118, 16]} />
                <primitive object={skinMat} attach="material" />
              </mesh>
              <group ref={leftWristRef} position={[0, -0.122, 0]}>
                <VietnameseHand
                  position={[0, 0, 0]}
                  rotation={[0.15, 0.10, -0.08]}
                  scale={handScale}
                  skinMat={skinMat}
                  isLeft={true}
                  mode={isWalking || (posture === "standing" && gesture === "none") ? "hang" : "rest"}
                />
              </group>
            </group>
          </group>
        </group>

        <group position={[shoulderX, shoulderY, 0.002]}>
          <group ref={rightArmRef}>
            <mesh position={[0, -0.002, 0]}>
              <capsuleGeometry args={[isFemale ? 0.021 : 0.026, 0.012, 8, 16]} />
              <meshStandardMaterial color={shirtColor} roughness={0.45} />
            </mesh>
            <mesh position={[0, -0.055, 0]} rotation={[0.02, 0, 0.02]}>
              <cylinderGeometry args={[isFemale ? 0.022 : 0.027, isFemale ? 0.019 : 0.024, 0.105, 18]} />
              <meshStandardMaterial color={shirtColor} roughness={0.45} />
            </mesh>
            <mesh position={[0, -0.110, 0]} rotation={[0.02, 0, 0.02]}>
              <cylinderGeometry args={[isFemale ? 0.0195 : 0.0245, isFemale ? 0.0195 : 0.0245, 0.014, 18]} />
              <meshStandardMaterial color={collarColor} roughness={0.35} />
            </mesh>
            <group ref={rightForearmRef} position={[0, -0.114, 0]}>
              <mesh position={[0, -0.002, 0]}>
                <capsuleGeometry args={[isFemale ? 0.016 : 0.020, 0.008, 8, 14]} />
                <primitive object={skinMat} attach="material" />
              </mesh>
              <mesh position={[0, -0.062, 0]}>
                <cylinderGeometry args={[isFemale ? 0.017 : 0.021, isFemale ? 0.0135 : 0.017, 0.118, 16]} />
                <primitive object={skinMat} attach="material" />
              </mesh>
              <group ref={rightWristRef} position={[0, -0.122, 0]}>
                <VietnameseHand
                  position={[0, 0, 0]}
                  rotation={isBuzzed ? [0.20, -0.15, 0.12] : [0.15, -0.10, 0.08]}
                  scale={handScale}
                  skinMat={skinMat}
                  isLeft={false}
                  mode={
                    isWalking || (posture === "standing" && gesture === "none")
                      ? "hang"
                      : gesture === "wave"
                      ? "card"
                      : gesture === "fist_pump"
                      ? "fist"
                      : gesture === "desk_bow" || gesture === "heart"
                      ? "rest"
                      : isBuzzed
                      ? "buzzer"
                      : "type"
                  }
                />
              </group>
            </group>
          </group>
        </group>

        {/* ── SOLID CONTINUOUS STUDENT NECK ── */}
        <mesh position={[0, isFemale ? 1.312 : 1.325, -0.004]}>
          <cylinderGeometry args={[isFemale ? 0.022 : 0.026, isFemale ? 0.026 : 0.031, 0.078, 24]} />
          <primitive object={skinMat} attach="material" />
        </mesh>

        {/* ── HEAD & FACIAL ANATOMY ── */}
        <group ref={headRef} position={[0, isFemale ? 1.352 : 1.365, 0]}>
        <mesh position={[0, -0.010, -0.004]}>
          <cylinderGeometry args={[isFemale ? 0.024 : 0.028, isFemale ? 0.025 : 0.029, 0.026, 20]} />
          <primitive object={skinMat} attach="material" />
        </mesh>

        <mesh position={[0, 0.075, 0.000]} scale={[isFemale ? 0.93 : 0.96, 1.02, 0.98]}>
          <sphereGeometry args={[0.072, 28, 28]} />
          <primitive object={skinMat} attach="material" />
        </mesh>

        <mesh position={[0, 0.042, 0.008]} scale={[isFemale ? 0.90 : 0.95, 0.90, 0.95]}>
          <sphereGeometry args={[0.066, 24, 24]} />
          <primitive object={skinMat} attach="material" />
        </mesh>

        <mesh position={[0, 0.018, 0.010]} rotation={[0.04, 0, 0]}>
          <cylinderGeometry args={[isFemale ? 0.036 : 0.042, isFemale ? 0.023 : 0.028, 0.046, 20]} />
          <primitive object={skinMat} attach="material" />
        </mesh>

        <mesh position={[0, -0.002, 0.024]}>
          <sphereGeometry args={[isFemale ? 0.010 : 0.012, 16, 16]} />
          <primitive object={skinMat} attach="material" />
        </mesh>

        <SculptedEar
          position={[isFemale ? -0.067 : -0.070, 0.055, -0.005]}
          rotation={[0, -0.15, 0.05]}
          skinMat={skinMat}
          isLeft={true}
          scale={0.88}
        />
        <SculptedEar
          position={[isFemale ? 0.067 : 0.070, 0.055, -0.005]}
          rotation={[0, 0.15, -0.05]}
          skinMat={skinMat}
          isLeft={false}
          scale={0.88}
        />

        {/* ── 8 DISTINCT GENDERED HAIRSTYLES ── */}
        <ContestantHairMesh hairStyle={style.hairStyle} hairMat={hairMat} />

        {/* ── EXPRESSIVE STUDENT FACIAL FEATURES ── */}
        <ProceduralEye
          position={[-0.025, 0.060, 0.066]}
          scale={isFemale ? 0.92 : 0.90}
          isLeft={true}
          skinColor={style.skinTone}
        />
        <ProceduralEye
          position={[0.025, 0.060, 0.066]}
          scale={isFemale ? 0.92 : 0.90}
          isLeft={false}
          skinColor={style.skinTone}
        />

        <mesh position={[-0.025, 0.078, 0.068]} rotation={[0, 0, 0.06]}>
          <boxGeometry args={[isFemale ? 0.022 : 0.025, isFemale ? 0.0025 : 0.0038, 0.004]} />
          <meshStandardMaterial color="#1a1412" roughness={0.8} />
        </mesh>
        <mesh position={[0.025, 0.078, 0.068]} rotation={[0, 0, -0.06]}>
          <boxGeometry args={[isFemale ? 0.022 : 0.025, isFemale ? 0.0025 : 0.0038, 0.004]} />
          <meshStandardMaterial color="#1a1412" roughness={0.8} />
        </mesh>

        <ProceduralNose
          position={[0, 0.036, 0.066]}
          skinMat={skinMat}
          scale={isFemale ? 0.84 : 0.90}
          width={isFemale ? 0.84 : 0.92}
          length={0.90}
        />

        <ProceduralMouth
          position={[0, 0.022, 0.067]}
          scale={0.90}
          lipColor={isFemale ? "#c24b60" : "#aa5e50"}
          smile={isFemale ? 0.08 : 0.07}
          openSmile={true}
          seatId={seatId}
        />

        {/* Optional Chic Wireframe Eyeglasses */}
        {style.hasGlasses && (
          <group position={[0, 0.060, 0.069]}>
            <mesh position={[-0.026, 0, 0]}>
              <torusGeometry args={[0.012, 0.00045, 10, 24]} />
              <meshStandardMaterial color={style.glassesColor || "#cbd5e1"} metalness={0.9} roughness={0.2} />
            </mesh>
            <mesh position={[0.026, 0, 0]}>
              <torusGeometry args={[0.012, 0.00045, 10, 24]} />
              <meshStandardMaterial color={style.glassesColor || "#cbd5e1"} metalness={0.9} roughness={0.2} />
            </mesh>
            <mesh position={[0, 0.001, 0]}>
              <boxGeometry args={[0.010, 0.0008, 0.0012]} />
              <meshStandardMaterial color={style.glassesColor || "#cbd5e1"} metalness={0.9} roughness={0.2} />
            </mesh>
          </group>
        )}
      </group>
      </group>
    </group>
  );
}

/**
 * Procedural Dynamic Canvas Texture for Olympia Contestant Workstation Laptop Screen (1024 x 640)
 * Replicates the authentic Đường Lên Đỉnh Olympia contestant computer UI:
 * - Gold Olympia header, Laurel emblem & PIN / LAN connectivity badge
 * - Round badge ("KHỞI ĐỘNG CÁ NHÂN - CÂU 3/6") & Score pill
 * - Central Question card with subtle scientific watermark and crisp Vietnamese question
 * - Answer input box with glowing cyan border, typed text "Bác Ái" and cursor
 * - Countdown progress bar & remaining time
 * - High-intensity emergency red alarm screen when isBuzzed = true
 */
function renderLaptopScreenCanvas(
  canvas: HTMLCanvasElement,
  seatId: number,
  isBuzzed: boolean,
  _isDimmed: boolean,
  state: import("@/lib/olympia/types").OlympiaState | null | undefined,
  seatName: string
) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  const W = 1024;
  const H = 640;

  ctx.save();
  ctx.scale(canvas.width / W, canvas.height / H);

  if (isBuzzed) {
    // ── ALARM / BUZZER STATE (ĐỎ RỰC TÍN HIỆU GIÀNH QUYỀN TRẢ LỜI) ──
    const grad = ctx.createLinearGradient(0, 0, W, H);
    grad.addColorStop(0, "#450a0a");
    grad.addColorStop(0.5, "#991b1b");
    grad.addColorStop(1, "#581c87");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);

    // Flashing alert border
    ctx.lineWidth = 14;
    ctx.strokeStyle = "#ef4444";
    ctx.strokeRect(7, 7, W - 14, H - 14);

    // Pulsing inner border
    ctx.lineWidth = 3;
    ctx.strokeStyle = "rgba(254, 202, 202, 0.6)";
    ctx.strokeRect(22, 22, W - 44, H - 44);

    // Top Alert Header
    ctx.fillStyle = "rgba(0, 0, 0, 0.45)";
    ctx.fillRect(26, 26, W - 52, 60);
    ctx.font = '900 28px "Plus Jakarta Sans", sans-serif';
    ctx.fillStyle = "#fef08a";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("ĐƯỜNG LÊN ĐỈNH OLYMPIA 26 • TÍN HIỆU CHUÔNG KHẨN CẤP", W / 2, 56);

    // Big Bell Icon & Flash Title
    ctx.font = '900 68px "Plus Jakarta Sans", sans-serif';
    ctx.fillStyle = "#ffffff";
    ctx.shadowColor = "rgba(239, 68, 68, 0.9)";
    ctx.shadowBlur = 24;
    ctx.fillText("🔔 ĐÃ BẤM CHUÔNG!", W / 2, 210);

    // Subtitle: Contestant Name
    ctx.font = '800 46px "Plus Jakarta Sans", sans-serif';
    ctx.fillStyle = "#fef08a";
    ctx.shadowBlur = 16;
    ctx.fillText(`${seatName} GIÀNH QUYỀN TRẢ LỜI`, W / 2, 290);
    ctx.shadowBlur = 0;

    // Signal Timestamp Badge
    ctx.fillStyle = "rgba(0, 0, 0, 0.55)";
    ctx.beginPath();
    ctx.roundRect(W / 2 - 280, 350, 560, 70, 16);
    ctx.fill();
    ctx.strokeStyle = "#f87171";
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.font = '700 28px "Plus Jakarta Sans", sans-serif';
    ctx.fillStyle = "#e2e8f0";
    ctx.fillText("TỐC ĐỘ GHI NHẬN TÍN HIỆU: 0.124s", W / 2, 385);

    // Countdown Warning Bar
    ctx.fillStyle = "#ef4444";
    ctx.beginPath();
    ctx.roundRect(W / 2 - 340, 470, 680, 76, 20);
    ctx.fill();
    ctx.font = '900 32px "Plus Jakarta Sans", sans-serif';
    ctx.fillStyle = "#ffffff";
    ctx.fillText("⏱ 5 GIÂY TRẢ LỜI CỦA BẠN BẮT ĐẦU!", W / 2, 508);

    // Footer
    ctx.font = '600 20px "Plus Jakarta Sans", sans-serif';
    ctx.fillStyle = "rgba(255, 255, 255, 0.6)";
    ctx.fillText("HỆ THỐNG GHI NHẬN TỰ ĐỘNG - VTV3", W / 2, 595);
  } else {
    // ── NORMAL BROADCAST WORKSTATION STATE ──
    const grad = ctx.createLinearGradient(0, 0, 0, H);
    grad.addColorStop(0, "#080e1a");
    grad.addColorStop(0.5, "#0b1528");
    grad.addColorStop(1, "#030712");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);

    // Subtle formula watermarks in the background
    ctx.font = '700 24px "Plus Jakarta Sans", monospace';
    ctx.fillStyle = "rgba(56, 189, 248, 0.05)";
    ctx.textAlign = "left";
    ctx.fillText("∑(k=1..n)   ∫ f(x)dx   λ = c/f   ΔE = mc²   sin²θ + cos²θ = 1   Ω   μ   π", 40, 110);
    ctx.fillText("v = v₀ + at    P = UI    pH = -log[H+]    F = G(m₁m₂)/r²", 80, 240);
    ctx.fillText("lim(x→0) sin(x)/x = 1    E = hf    PV = nRT", 60, 360);

    // 1. Top Header Bar (Y: 0..64)
    ctx.fillStyle = "#0a1122";
    ctx.fillRect(0, 0, W, 64);
    ctx.fillStyle = "#0284c7";
    ctx.fillRect(0, 62, W, 2);

    // Header Left: Gold Olympia Brand
    ctx.font = '900 22px "Plus Jakarta Sans", sans-serif';
    ctx.fillStyle = "#fbbf24";
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillText("🏆 ĐƯỜNG LÊN ĐỈNH OLYMPIA • MÙA 26", 24, 32);

    // Header Center: Contestant Badge
    ctx.fillStyle = "#0369a1";
    ctx.beginPath();
    ctx.roundRect(W / 2 - 90, 14, 180, 36, 18);
    ctx.fill();
    ctx.font = '800 18px "Plus Jakarta Sans", sans-serif';
    ctx.fillStyle = "#ffffff";
    ctx.textAlign = "center";
    ctx.fillText(`THÍ SINH ${seatId + 1}`, W / 2, 32);

    // Header Right: LAN Online Indicator
    ctx.fillStyle = "#10b981";
    ctx.beginPath();
    ctx.arc(W - 200, 32, 6, 0, Math.PI * 2);
    ctx.fill();
    ctx.font = '700 16px "Plus Jakarta Sans", sans-serif';
    ctx.fillStyle = "#34d399";
    ctx.textAlign = "left";
    ctx.fillText("LAN TRƯỜNG QUAY ONLINE", W - 186, 32);

    // 2. Round Banner (Y: 76..128)
    ctx.fillStyle = "rgba(15, 23, 42, 0.85)";
    ctx.beginPath();
    ctx.roundRect(24, 76, W - 48, 54, 12);
    ctx.fill();
    ctx.strokeStyle = "rgba(56, 189, 248, 0.35)";
    ctx.lineWidth = 1.5;
    ctx.stroke();

    ctx.font = '800 20px "Plus Jakarta Sans", sans-serif';
    ctx.fillStyle = "#38bdf8";
    ctx.textAlign = "left";

    // Dynamic round banner from real state
    const round = state?.currentRound;
    let roundLabel = "CHỜ BẮT ĐẦU";
    let qInfo = "";
    if (round === "khoiDong" && state?.khoiDong) {
      const kd = state.khoiDong;
      roundLabel = "★ PHẦN THI KHỞI ĐỘNG";
      if (kd.started) qInfo = ` • CÂU HỎI ${(kd.qIdx ?? 0) + 1} / ${kd.segments?.length ?? 6}`;
    } else if (round === "vcnv") {
      roundLabel = "★ VƯỢT CHƯỚNG NGẠI VẬT";
    } else if (round === "tangToc") {
      roundLabel = "★ TĂNG TỐC";
    } else if (round === "veDich") {
      roundLabel = "★ VỀ ĐÍCH";
    } else if (round === "cauHoiPhu") {
      roundLabel = "★ CÂU HỎI PHỤ";
    }
    ctx.fillText(`${roundLabel}${qInfo}`, 44, 103);

    // Dynamic score from real state
    const seatData = state?.seats?.[seatId];
    const score = seatData?.score ?? 0;
    ctx.fillStyle = "#f59e0b";
    ctx.textAlign = "right";
    ctx.fillText(`TỔNG ĐIỂM: ${score}`, W - 44, 103);

    // 3. Central Question Card (Y: 144..370)
    ctx.fillStyle = "rgba(15, 23, 42, 0.95)";
    ctx.beginPath();
    ctx.roundRect(24, 144, W - 48, 226, 16);
    ctx.fill();
    ctx.strokeStyle = "rgba(14, 165, 233, 0.5)";
    ctx.lineWidth = 2;
    ctx.stroke();

    // Card Header Tag
    ctx.fillStyle = "rgba(14, 165, 233, 0.2)";
    ctx.beginPath();
    ctx.roundRect(44, 164, 130, 32, 8);
    ctx.fill();
    ctx.font = '800 15px "Plus Jakarta Sans", sans-serif';
    ctx.fillStyle = "#38bdf8";
    ctx.textAlign = "center";
    const qNum = round === "khoiDong" && state?.khoiDong ? (state.khoiDong.qIdx ?? 0) + 1 : 1;
    ctx.fillText(`CÂU HỎI SỐ ${qNum}`, 109, 180);

    // Dynamic question text from real state
    let questionText = "Chờ câu hỏi tiếp theo...";
    if (round === "khoiDong" && state?.khoiDong?.questionRevealed && state.khoiDong.current?.q) {
      questionText = state.khoiDong.current.q;
    } else if (round === "tangToc" && state?.tangToc) {
      const ttQIdx = state.tangToc.qIdx;
      const ttQ = ttQIdx >= 0 ? state.tangToc.questions?.[ttQIdx]?.q : undefined;
      if (ttQ) questionText = ttQ;
    }
    // Word-wrap questionText into lines of max ~55 chars
    const words = questionText.split(" ");
    const lines: string[] = [];
    let currentLine = "";
    for (const word of words) {
      if ((currentLine + " " + word).length > 55) {
        lines.push(currentLine);
        currentLine = word;
      } else {
        currentLine = currentLine ? currentLine + " " + word : word;
      }
    }
    if (currentLine) lines.push(currentLine);
    ctx.font = '800 26px "Plus Jakarta Sans", sans-serif';
    ctx.fillStyle = "#f8fafc";
    ctx.textAlign = "left";
    lines.slice(0, 3).forEach((line, i) => ctx.fillText(line, 44, 225 + i * 48));

    // 4. Answer Input Box (Y: 388..484) — cosmetic
    ctx.fillStyle = "#020617";
    ctx.beginPath();
    ctx.roundRect(24, 388, W - 48, 96, 14);
    ctx.fill();
    ctx.strokeStyle = "#38bdf8";
    ctx.lineWidth = 2.5;
    ctx.stroke();

    ctx.font = '800 20px "Plus Jakarta Sans", sans-serif';
    ctx.fillStyle = "#38bdf8";
    ctx.textAlign = "left";
    ctx.fillText("ĐÁP ÁN CỦA BẠN:", 44, 422);

    // Typed text + cursor (cosmetic)
    ctx.font = '900 32px "Plus Jakarta Sans", sans-serif';
    ctx.fillStyle = "#ffffff";
    ctx.fillText("", 44, 460);
    // Blinking cursor |
    ctx.fillStyle = "#38bdf8";
    ctx.fillRect(44, 434, 4, 30);

    // Accepted Answer Pill (cosmetic)
    ctx.fillStyle = "rgba(16, 185, 129, 0.2)";
    ctx.beginPath();
    ctx.roundRect(W - 270, 420, 230, 42, 10);
    ctx.fill();
    ctx.strokeStyle = "#10b981";
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.font = '800 18px "Plus Jakarta Sans", sans-serif';
    ctx.fillStyle = "#34d399";
    ctx.textAlign = "center";
    ctx.fillText("✓ SẴN SÀNG", W - 155, 442);

    // 5. Timer Bar & Footer (Y: 504..620) — cosmetic
    ctx.fillStyle = "#1e293b";
    ctx.beginPath();
    ctx.roundRect(24, 508, W - 48, 18, 9);
    ctx.fill();

    // Timer Progress Fill (Cyan to Amber gradient)
    const timerGrad = ctx.createLinearGradient(24, 0, W - 48, 0);
    timerGrad.addColorStop(0, "#06b6d4");
    timerGrad.addColorStop(0.7, "#38bdf8");
    timerGrad.addColorStop(1, "#f59e0b");
    ctx.fillStyle = timerGrad;
    ctx.beginPath();
    ctx.roundRect(24, 508, (W - 48) * 0.72, 18, 9);
    ctx.fill();

    // Countdown Info (cosmetic)
    ctx.font = '800 22px "Plus Jakarta Sans", sans-serif';
    ctx.fillStyle = "#fef08a";
    ctx.textAlign = "left";
    ctx.fillText("⏱ THỜI GIAN CÒN LẠI: --", 28, 558);

    ctx.font = '600 16px "Plus Jakarta Sans", sans-serif';
    ctx.fillStyle = "#64748b";
    ctx.textAlign = "right";
    ctx.fillText("Bàn phím QWERTY + Nút bấm bàn sẵn sàng • VTV3", W - 28, 558);

    // Micro status line
    ctx.font = '500 14px "Plus Jakarta Sans", monospace';
    ctx.fillStyle = "#475569";
    ctx.textAlign = "center";
    ctx.fillText(`OLYMPIA-WORKSTATION // NODE-TS${seatId + 1} // LATENCY 1.2ms // SECURE SYNC OK`, W / 2, 600);
  }
  ctx.restore();
}

function useOlympiaLaptopTexture(
  seatId: number,
  isBuzzed: boolean,
  isDimmed: boolean,
  state: import("@/lib/olympia/types").OlympiaState | null | undefined,
  seatName: string
): THREE.CanvasTexture {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const texRef = useRef<THREE.CanvasTexture | null>(null);

  // Create canvas+texture once on mount with 512x320 resolution and cleanup on unmount
  useEffect(() => {
    if (typeof document === "undefined") return;
    if (!canvasRef.current) {
      const c = document.createElement("canvas");
      c.width = 512;
      c.height = 320;
      canvasRef.current = c;
      const tex = new THREE.CanvasTexture(c);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.generateMipmaps = false;
      tex.minFilter = THREE.LinearFilter;
      tex.magFilter = THREE.LinearFilter;
      texRef.current = tex;
    }
    return () => {
      if (texRef.current) {
        texRef.current.dispose();
        texRef.current = null;
      }
      canvasRef.current = null;
    };
  }, []);

  // Re-render canvas when game state changes
  useEffect(() => {
    const canvas = canvasRef.current;
    const tex = texRef.current;
    if (!canvas || !tex) return;
    renderLaptopScreenCanvas(canvas, seatId, isBuzzed, isDimmed, state, seatName);
    tex.needsUpdate = true;
  }, [
    seatId, isBuzzed, isDimmed, seatName,
    state?.currentRound,
    state?.khoiDong?.qIdx,
    state?.khoiDong?.current?.q,
    state?.khoiDong?.phase,
    state?.khoiDong?.started,
    state?.khoiDong?.questionRevealed,
    state?.tangToc?.qIdx,
    state?.tangToc?.phase,
    state?.veDich?.phase,
    state?.vcnv?.phase,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    state?.seats?.[seatId]?.score,
  ]);

  // Return a stable fallback if not yet initialized (SSR guard)
  if (!texRef.current && typeof document !== "undefined") {
    const c = document.createElement("canvas");
    c.width = 512;
    c.height = 320;
    canvasRef.current = c;
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.generateMipmaps = false;
    tex.minFilter = THREE.LinearFilter;
    tex.magFilter = THREE.LinearFilter;
    texRef.current = tex;
  }
  return texRef.current ?? new THREE.CanvasTexture({ width: 1, height: 1 } as HTMLCanvasElement);
}

export function ContestantPodium({
  seatId,
  name,
  score,
  position,
  rotationY,
  isBuzzed,
  screenFadeProgress = 0,
  school,
  isEntrancePhase = false,
  showFigure = true,
  quality,
  liveFactor = 1.0,
  screenMode,
  isDimmed = false,
  isClassic = false,
  submittedAnswer,
  responseTimeSec,
  isTurn = false,
  gesture = "none",
  gestureProgress = 0,
  state,
}: {
  seatId: number;
  name: string;
  score: number;
  position: [number, number, number];
  rotationY: number;
  isBuzzed: boolean;
  screenFadeProgress?: number;
  school?: string;
  isEntrancePhase?: boolean;
  showFigure?: boolean;
  quality?: "HIGH" | "MEDIUM" | "LIGHT";
  liveFactor?: number;
  screenMode?: PodiumScreenMode;
  isDimmed?: boolean;
  isClassic?: boolean;
  submittedAnswer?: string;
  responseTimeSec?: number;
  isTurn?: boolean;
  gesture?: "none" | "wave" | "fist_pump" | "heart" | "open_arms" | "desk_bow" | "clap";
  gestureProgress?: number;
  state?: OlympiaState | null;
}) {
  const buzzerDomeRef = useRef<THREE.Mesh>(null);
  const haloRef = useRef<THREE.Mesh>(null);

  // Chrome materials
  const chromeBaseMat = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        color: "#d0d8e8",
        metalness: 0.98,
        roughness: 0.1,
        envMapIntensity: 2.0,
      }),
    []
  );

  // Dynamic Olympia Contestant Workstation Laptop Canvas Texture
  const laptopTexture = useOlympiaLaptopTexture(seatId, isBuzzed, Boolean(isDimmed), state, name);
  const laptopMatRef = useRef<THREE.MeshStandardMaterial>(null);
  const neonColorRef = useRef<THREE.Color>(new THREE.Color("#1d4ed8"));
  const podiumNeonMat = useMemo(() => new THREE.MeshBasicMaterial({ color: "#1d4ed8" }), []);
  const isRed = isBuzzed;

  // Smooth buzzer pop & gradual podium/laptop dim animation (tắt từ từ, không tắt bụp)
  useFrame((_, delta) => {
    const safeDelta = Math.min(typeof delta === "number" && delta > 0 ? delta : 0.016, 0.05);
    if (buzzerDomeRef.current) {
      const targetScale = isBuzzed ? 1.15 : 1.0;
      const curScale = THREE.MathUtils.clamp(buzzerDomeRef.current.scale.x, 0.95, 1.2);
      const newScale = THREE.MathUtils.clamp(
        THREE.MathUtils.lerp(curScale, targetScale, Math.min(1, safeDelta * 14)),
        0.95,
        1.2
      );
      buzzerDomeRef.current.scale.setScalar(newScale);
    }
    if (haloRef.current) {
      const targetOpacity = isBuzzed ? 0.9 : 0.0;
      const mat = haloRef.current.material as THREE.MeshBasicMaterial;
      if (mat) {
        const curOp = THREE.MathUtils.clamp(mat.opacity, 0, 1);
        mat.opacity = THREE.MathUtils.clamp(
          THREE.MathUtils.lerp(curOp, targetOpacity, Math.min(1, safeDelta * 12)),
          0,
          1
        );
      }
    }
    const targetNeon = isDimmed
      ? new THREE.Color("#071b2e")
      : new THREE.Color("#020712").lerp(
          isRed ? new THREE.Color("#88081a") : new THREE.Color("#1d4ed8"),
          Math.max(0.0, Math.min(1.0, liveFactor))
        );
    const neonFadeSpeed = isDimmed ? 2.4 : 6.0;
    neonColorRef.current.lerp(targetNeon, Math.min(1, safeDelta * neonFadeSpeed));
    podiumNeonMat.color.copy(neonColorRef.current);
    if (laptopMatRef.current) {
      const targetLapInt = isBuzzed ? 1.85 : isDimmed ? 0.05 : 1.15;
      const lapRate = targetLapInt < laptopMatRef.current.emissiveIntensity ? 2.4 : 6.0;
      laptopMatRef.current.emissiveIntensity = THREE.MathUtils.lerp(
        laptopMatRef.current.emissiveIntensity,
        targetLapInt,
        Math.min(1, safeDelta * lapRate)
      );
    }
  });

  const podiumGroupRef = useRef<THREE.Group>(null);
  useEffect(() => {
    podiumGroupRef.current?.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        obj.castShadow = true;
      }
    });
  }, []);

  return (
    <group ref={podiumGroupRef} position={position} rotation={[0, rotationY, 0]}>
      {/* ── 1. ARCHITECTURAL PLINTH BASE (Chân bục vững chắc tiếp đất Y=0) ── */}
      <mesh position={[0, 0.04, 0]} castShadow={true}>
        <boxGeometry args={[1.20, 0.08, 0.88]} />
        <meshStandardMaterial color={isRed ? "#2a0912" : "#0f172a"} metalness={0.92} roughness={0.18} />
      </mesh>
      <mesh position={[0, 0.082, 0.44]} material={podiumNeonMat}>
        <boxGeometry args={[1.18, 0.015, 0.02]} />
      </mesh>

      {/* ── 2. MONOLITHIC SCULPTURAL KIOSK BODY & INTEGRATED ARMREST PYLONS ── */}
      {/* Left Architectural Side Pylon (Thành bục bên trái liền khối, bản tỳ tay rộng dốc nhẹ) */}
      <mesh position={[-0.48, 0.53, 0]} castShadow={true}>
        <boxGeometry args={[0.12, 0.90, 0.72]} />
        <meshStandardMaterial
          color="#f8fafc"
          metalness={0.40}
          roughness={0.18}
          envMapIntensity={1.8}
        />
      </mesh>
      {/* Left Top Armrest Cap (Mặt tỳ tay phẳng rộng 14cm cho thí sinh/MC tựa khuỷu tay) */}
      <group position={[-0.48, 0.99, 0]} rotation={[-0.08, 0, 0]}>
        <mesh castShadow={true}>
          <boxGeometry args={[0.14, 0.04, 0.74]} />
          <meshStandardMaterial color="#f8fafc" metalness={0.40} roughness={0.18} />
        </mesh>
        <mesh position={[0, 0.021, 0]}>
          <boxGeometry args={[0.136, 0.005, 0.736]} />
          <meshStandardMaterial color="#e2e8f0" metalness={0.65} roughness={0.20} />
        </mesh>
      </group>

      {/* Right Architectural Side Pylon (Thành bục bên phải liền khối) */}
      <mesh position={[0.48, 0.53, 0]} castShadow={true}>
        <boxGeometry args={[0.12, 0.90, 0.72]} />
        <meshStandardMaterial
          color="#f8fafc"
          metalness={0.40}
          roughness={0.18}
          envMapIntensity={1.8}
        />
      </mesh>
      {/* Right Top Armrest Cap (Mặt tỳ tay phẳng rộng 14cm cho thí sinh/MC tựa khuỷu tay) */}
      <group position={[0.48, 0.99, 0]} rotation={[-0.08, 0, 0]}>
        <mesh castShadow={true}>
          <boxGeometry args={[0.14, 0.04, 0.74]} />
          <meshStandardMaterial color="#f8fafc" metalness={0.40} roughness={0.18} />
        </mesh>
        <mesh position={[0, 0.021, 0]}>
          <boxGeometry args={[0.136, 0.005, 0.736]} />
          <meshStandardMaterial color="#e2e8f0" metalness={0.65} roughness={0.20} />
        </mesh>
      </group>

      {/* Front Protective Cowl Wall (Tấm chắn trước liền khối cao 1.06m che hoàn toàn khoang máy tính và dây cáp) */}
      <mesh position={[0, 0.905, 0.33]}>
        <boxGeometry args={[0.84, 0.31, 0.06]} />
        <meshStandardMaterial color="#f8fafc" metalness={0.40} roughness={0.18} />
      </mesh>
      {/* Front Top Chamfer Lip Accent */}
      <mesh position={[0, 1.06, 0.33]}>
        <boxGeometry args={[0.86, 0.02, 0.08]} />
        <meshStandardMaterial color="#e2e8f0" metalness={0.65} roughness={0.20} />
      </mesh>

      {/* Lower Front Apron (Chân mặt trước dưới màn hình điểm số) */}
      <mesh position={[0, 0.205, 0.32]}>
        <boxGeometry args={[0.84, 0.25, 0.08]} />
        <meshStandardMaterial color="#f8fafc" metalness={0.40} roughness={0.18} />
      </mesh>

      {/* Rear Modesty Baffle & Knee Well (Vách hậu kín đáo che kín lòng bục, không còn hốc đen rỗng) */}
      <mesh position={[0, 0.47, -0.22]}>
        <boxGeometry args={[0.84, 0.78, 0.04]} />
        <meshStandardMaterial color="#f1f5f9" metalness={0.30} roughness={0.40} />
      </mesh>

      {/* ── 3. TẤM CHỮ NHẬT XÁM THẪM & HỐC MÀN HÌNH (Dark Grey Rectangular Panel with Padding) ── */}
      {/* Dark Grey Charcoal Rectangular Panel (0.84m x 0.42m x 0.04m at center Y = 0.54m, Z = 0.34m) */}
      <mesh position={[0, 0.54, 0.34]}>
        <boxGeometry args={[0.84, 0.42, 0.04]} />
        <meshStandardMaterial color="#1e293b" roughness={0.35} metalness={0.80} />
      </mesh>
      {/* Top Niche Lip Accent */}
      <mesh position={[0, 0.745, 0.362]} material={podiumNeonMat}>
        <boxGeometry args={[0.84, 0.012, 0.015]} />
      </mesh>
      {/* Bottom Niche Lip Accent */}
      <mesh position={[0, 0.335, 0.362]} material={podiumNeonMat}>
        <boxGeometry args={[0.84, 0.012, 0.015]} />
      </mesh>

      {/* Front Dynamic Score Screen (Inset flush on dark grey panel with 7cm left/right and 7cm top/bottom padding) */}
      <ContestantScoreDisplay
        name={name}
        score={score}
        seatId={seatId}
        isBuzzed={isBuzzed}
        isRed={isRed}
        school={school}
        isEntrancePhase={isEntrancePhase}
        screenMode={screenMode}
        isClassic={isClassic}
        submittedAnswer={submittedAnswer}
        responseTimeSec={responseTimeSec}
        isTurn={isTurn}
      />

      {/* ── 4. ERGONOMIC COUNTERTOP & WRIST REST (Mặt bàn liền khối & gờ tỳ tay mềm mại cho thí sinh) ── */}
      {/* Solid Tabletop Counter (Khớp kín giữa 2 thành bục, sâu 64cm từ thành trước ra mép thí sinh) */}
      <mesh position={[0, 0.88, -0.01]}>
        <boxGeometry args={[0.84, 0.03, 0.64]} />
        <meshStandardMaterial color="#0b1120" metalness={0.85} roughness={0.35} />
      </mesh>

      {/* Cushioned Ergonomic Wrist Rest (Gờ tỳ tay da cao cấp mềm mại cho thí sinh đặt tay gõ phím) */}
      <mesh position={[0, 0.898, -0.28]}>
        <boxGeometry args={[0.84, 0.025, 0.10]} />
        <meshStandardMaterial color="#1e293b" roughness={0.50} metalness={0.30} />
      </mesh>

      {/* ── 5. OLYMPIA BROADCAST LAPTOP SYSTEM (Màn hình mở quay thẳng về mặt thí sinh tại Z = -0.42m) ── */}
      <group position={[0, 0.895, -0.10]}>
        {/* Laptop Base Chassis (Width 36cm, Depth 24cm, Height 1.5cm - chuẩn laptop 15.6") */}
        <mesh position={[0, 0.0075, 0]}>
          <boxGeometry args={[0.36, 0.015, 0.24]} />
          <meshStandardMaterial color="#0f172a" metalness={0.88} roughness={0.22} />
        </mesh>

        {/* Keyboard Deck Well (Khay bàn phím chiclet âm sâu) */}
        <mesh position={[0, 0.0155, -0.01]}>
          <boxGeometry args={[0.32, 0.002, 0.13]} />
          <meshStandardMaterial color="#020617" roughness={0.85} />
        </mesh>

        {/* Trackpad */}
        <mesh position={[0, 0.0155, -0.085]}>
          <boxGeometry args={[0.10, 0.001, 0.06]} />
          <meshStandardMaterial color="#1e293b" metalness={0.5} roughness={0.4} />
        </mesh>

        {/* Status Indicator LED (Góc trái bàn phím) */}
        <mesh position={[-0.13, 0.016, 0.06]}>
          <boxGeometry args={[0.012, 0.002, 0.004]} />
          <meshBasicMaterial color={isBuzzed ? "#ef4444" : "#10b981"} />
        </mesh>

        {/* Open Display Lid: Bản lề tại Z = +0.10m, Mở nghiêng 105° (nghiêng 15° về phía mắt thí sinh) */}
        <group position={[0, 0.015, 0.10]} rotation={[0.26, 0, 0]}>
          {/* Display Lid Back Shell (Quay về phía khán đài/thành trước) */}
          <mesh position={[0, 0.115, 0]}>
            <boxGeometry args={[0.36, 0.23, 0.010]} />
            <meshStandardMaterial color="#0f172a" metalness={0.92} roughness={0.20} />
          </mesh>

          {/* Minimalist Logo on Lid Back (Facing audience) */}
          <mesh position={[0, 0.115, 0.0055]}>
            <circleGeometry args={[0.020, 16]} />
            <meshStandardMaterial color="#94a3b8" metalness={0.95} roughness={0.1} />
          </mesh>

          {/* Display Screen Bezel (Quay về phía thí sinh) */}
          <mesh position={[0, 0.115, -0.0052]}>
            <boxGeometry args={[0.34, 0.21, 0.002]} />
            <meshStandardMaterial color="#020617" roughness={0.4} />
          </mesh>

          {/* Glowing Active Display Surface (Mặt màn hình phát sáng quay thẳng về hướng thí sinh!) */}
          <mesh position={[0, 0.115, -0.0068]} rotation={[0, Math.PI, 0]}>
            <planeGeometry args={[0.32, 0.19]} />
            <meshStandardMaterial
              ref={laptopMatRef}
              map={laptopTexture}
              emissiveMap={laptopTexture}
              emissive="#ffffff"
              emissiveIntensity={1.15}
              roughness={0.20}
              metalness={0.10}
            />
          </mesh>

          {/* Webcam / Mic Dot at top of display bezel */}
          <mesh position={[0, 0.222, -0.0055]}>
            <circleGeometry args={[0.0025, 8]} />
            <meshBasicMaterial color="#38bdf8" />
          </mesh>
        </group>
      </group>

      {/* ── 6. CHROME DOME BUZZER SYSTEM (Inside Cockpit Bay, Ngay cạnh tay phải thí sinh) ── */}
      <group position={[0.26, 0.895, -0.15]}>
        {/* Desk Halo Glow Ring (Lights up red when buzzed) */}
        <mesh ref={haloRef} position={[0, 0.002, 0]} rotation={[-Math.PI / 2, 0, 0]}>
          <ringGeometry args={[0.045, 0.075, 32]} />
          <meshBasicMaterial
            color="#ff0033"
            transparent
            opacity={0}
            side={THREE.DoubleSide}
          />
        </mesh>

        {/* Polished Chrome Cylinder Base */}
        <mesh position={[0, 0.012, 0]}>
          <cylinderGeometry args={[0.042, 0.045, 0.024, 24]} />
          <primitive object={chromeBaseMat} attach="material" />
        </mesh>

        {/* Dome Button (Palm-Sized r=0.035) */}
        <mesh ref={buzzerDomeRef} position={[0, 0.024, 0]}>
          <sphereGeometry args={[0.035, 24, 16, 0, Math.PI * 2, 0, Math.PI / 2]} />
          <meshStandardMaterial
            color={isBuzzed ? "#ff0033" : "#f1f5f9"}
            emissive={isBuzzed ? "#ff0022" : "#334155"}
            emissiveIntensity={isBuzzed ? 9.0 : 0.15}
            metalness={isBuzzed ? 0.3 : 0.95}
            roughness={isBuzzed ? 0.15 : 0.1}
          />
        </mesh>

        {/* Red dome lighting & halo handled cleanly via emissive material + shared persistent Podiums buzzer light (zero shader recompile on buzz #1) */}
      </group>

      {/* Desktop Gooseneck Microphone (Stage Left of Laptop on Desk) */}
      <group position={[-0.30, 0.895, -0.15]}>
        <mesh position={[0, 0.01, 0]}>
          <cylinderGeometry args={[0.022, 0.026, 0.02, 16]} />
          <meshStandardMaterial color="#1e293b" metalness={0.9} roughness={0.2} />
        </mesh>
        <mesh position={[0, 0.08, 0]} rotation={[0.2, 0, 0.15]}>
          <cylinderGeometry args={[0.005, 0.005, 0.14, 8]} />
          <meshStandardMaterial color="#334155" metalness={0.9} roughness={0.2} />
        </mesh>
        <mesh position={[0.01, 0.15, -0.015]}>
          <capsuleGeometry args={[0.009, 0.025, 8, 8]} />
          <meshStandardMaterial color="#020617" roughness={0.95} />
        </mesh>
      </group>

      {/* ── 6. 3D CONTESTANT FIGURE (Managed persistently by PersistentContestantEntity) ── */}
    </group>
  );
}

/**
 * Aerodynamic Faceted MC Lectern Console (Bục MC Khí Động Học Studio S14)
 * Oriented along -30° (-0.52 rad) facing Stage Center and Contestants.
 * Features:
 * - Tapered multi-faceted angular chassis in matte obsidian & brushed aluminum.
 * - Winged side panels sweeping back at 20° angles.
 * - Refined miniature golden laurel wreath medallion (d=0.16m) with subtle cyan LED underline.
 * - Slanted reading console with dual gooseneck mics, cue card, and host laptop.
 */
/**
 * Origami Faceted Geometric Hourglass MC Desk (Image 1):
 * - Iconic faceted diamond polygon wings in pearl silver & dark obsidian.
 * - Central 16:9 landscape LED screen displaying official Olympia21Newlogo.webp.
 * - Deep setback at Z = -6.40m, opening up over 5.5m of reflective studio floor.
 * - MC Presenters Khánh Vy & Ngọc Huy standing strictly behind the desk at Z = -7.00m.
 */
/**
 * Milestone 3: MC Stage Visibility Formal Specifications (Requirement R3)
 */
export const MC_DESK_UPLIGHT_CONFIG = {
  position: [0, 1.20, 0.15] as [number, number, number],
  color: "#fff5e6",
  intensity: 4.5,
  distance: 2.5,
  decay: 1.0,
} as const;

export const MC_WARDROBE_SPEC = {
  khanhVy: {
    blazer: {
      color: "#831843",
      roughness: 0.38,
      metalness: 0.05,
      emissive: "#831843",
      emissiveIntensity: 0.12,
    },
    blouse: {
      color: "#ffffff",
      roughness: 0.35,
      emissive: "#ffffff",
      emissiveIntensity: 0.16,
    },
    spectacles: {
      color: "#cbd5e1",
      metalness: 0.95,
      roughness: 0.12,
    },
  },
  ngocHuy: {
    blazer: {
      color: "#b88a44",
      roughness: 0.42,
      metalness: 0.32,
      emissive: "#b88a44",
      emissiveIntensity: 0.12,
    },
    shirt: {
      color: "#ffffff",
      roughness: 0.35,
      emissive: "#ffffff",
      emissiveIntensity: 0.16,
    },
  },
} as const;

export function CenterMcDesk({
  screenFadeProgress = 0,
  liveFactor = 1.0,
}: {
  screenFadeProgress?: number;
  liveFactor?: number;
}) {
  const neonColor = useMemo(() => {
    const blue = new THREE.Color("#1d4ed8");
    const crimson = new THREE.Color("#cc1122");
    const baseColor = blue.clone().lerp(crimson, Math.max(0, Math.min(1, screenFadeProgress)));
    const darkDormant = new THREE.Color("#020712");
    return darkDormant.lerp(baseColor, Math.max(0.0, Math.min(1.0, liveFactor)));
  }, [screenFadeProgress, liveFactor]);

  // Load official Olympia 21 New Logo for the 16:9 front display
  const [mcLogoTex, setMcLogoTex] = useState<THREE.Texture | null>(null);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const loader = new THREE.TextureLoader();
    loader.load(
      "/brand/Olympia21Newlogo.webp",
      (tex) => {
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.needsUpdate = true;
        setMcLogoTex(tex);
      },
      undefined,
      () => {
        loader.load("/olympia/Olympia21Newlogo.webp", (fallback) => {
          fallback.colorSpace = THREE.SRGBColorSpace;
          fallback.needsUpdate = true;
          setMcLogoTex(fallback);
        });
      }
    );
  }, []);

  const mcDeskRef = useRef<THREE.Group>(null);
  useEffect(() => {
    mcDeskRef.current?.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        obj.castShadow = true;
      }
    });
  }, []);

  return (
    <group ref={mcDeskRef} position={[1.73, 0.22, -5.85]} rotation={[0, -0.22, 0]}>
      {/* 1. Sleek Tapered Ground Plinth Base */}
      <mesh position={[0, 0.04, 0]} castShadow={true}>
        <boxGeometry args={[1.36, 0.08, 0.62]} />
        <meshStandardMaterial color="#050812" metalness={0.94} roughness={0.16} />
      </mesh>
      <mesh position={[0, 0.082, 0.31]}>
        <boxGeometry args={[1.32, 0.015, 0.02]} />
        <meshBasicMaterial color={neonColor} />
      </mesh>

      {/* 2. Central Core Chassis behind the Screen */}
      <mesh position={[0, 0.50, 0]} castShadow={true}>
        <boxGeometry args={[1.06, 0.86, 0.50]} />
        <meshStandardMaterial color="#090f1d" metalness={0.90} roughness={0.20} />
      </mesh>

      {/* ── 3. CENTRAL 16:9 DISPLAY SCREEN WITH OLYMPIA21 NEW LOGO (Image 1) ── */}
      <group position={[0, 0.54, 0.26]}>
        {/* Outer Silver Beveled Chamfer Frame (Ratio 16:9) */}
        <mesh position={[0, 0, 0]}>
          <boxGeometry args={[0.96, 0.58, 0.04]} />
          <meshStandardMaterial color="#e2e8f0" metalness={0.92} roughness={0.15} />
        </mesh>
        {/* Thin Neon Inner Border */}
        <mesh position={[0, 0, 0.022]}>
          <boxGeometry args={[0.92, 0.54, 0.005]} />
          <meshBasicMaterial color={neonColor} />
        </mesh>
        {/* 16:9 Screen Surface Displaying Olympia21Newlogo.webp */}
        <mesh position={[0, 0, 0.026]}>
          <planeGeometry args={[0.88, 0.50]} />
          {mcLogoTex ? (
            <meshBasicMaterial map={mcLogoTex} toneMapped={false} />
          ) : (
            <meshStandardMaterial
              color="#991b1b"
              emissive="#7f1d1d"
              emissiveIntensity={0.65}
              roughness={0.2}
            />
          )}
        </mesh>
      </group>

      {/* ── 4. SLEEK SYMMETRICAL SIDE WINGS (Clean Chamfered Obsidian Wings) ── */}
      {/* Left Symmetrical Wing Chamfer (Dark Obsidian Lacquer) */}
      <mesh position={[-0.56, 0.50, 0]} rotation={[0, 0.15, 0]}>
        <boxGeometry args={[0.08, 0.80, 0.46]} />
        <meshStandardMaterial
          color="#0b1220"
          metalness={0.20}
          roughness={0.25}
          envMapIntensity={1.8}
        />
      </mesh>

      {/* Right Symmetrical Wing Chamfer (Dark Obsidian Lacquer) */}
      <mesh position={[0.56, 0.50, 0]} rotation={[0, -0.15, 0]}>
        <boxGeometry args={[0.08, 0.80, 0.46]} />
        <meshStandardMaterial
          color="#0b1220"
          metalness={0.20}
          roughness={0.25}
          envMapIntensity={1.8}
        />
      </mesh>

      {/* ── 5. TOP EXECUTIVE CONSOLE DECK & CONTROLS (Y = 0.95m) ── */}
      <mesh position={[0, 0.94, -0.01]}>
        <boxGeometry args={[1.52, 0.04, 0.62]} />
        <meshStandardMaterial color="#0b1220" metalness={0.92} roughness={0.22} />
      </mesh>
      <mesh position={[0, 0.962, 0.30]}>
        <boxGeometry args={[1.50, 0.016, 0.016]} />
        <meshBasicMaterial color={neonColor} />
      </mesh>

      {/* Front Privacy Shroud */}
      <mesh position={[0, 1.05, 0.30]} rotation={[-0.10, 0, 0]}>
        <boxGeometry args={[1.48, 0.18, 0.03]} />
        <meshStandardMaterial color="#0f172a" metalness={0.90} roughness={0.20} />
      </mesh>
      <mesh position={[0, 1.14, 0.29]} rotation={[-0.10, 0, 0]}>
        <boxGeometry args={[1.46, 0.015, 0.015]} />
        <meshBasicMaterial color={neonColor} />
      </mesh>

      {/* Dual Recessed Host Touchscreen Consoles (Flush inset into desk console) */}
      <group position={[-0.34, 0.965, 0.02]} rotation={[-0.15, 0, 0]}>
        <mesh position={[0, 0.004, 0]}>
          <boxGeometry args={[0.34, 0.008, 0.24]} />
          <meshStandardMaterial color="#0b1220" metalness={0.90} roughness={0.25} />
        </mesh>
        <mesh position={[0, 0.009, 0]}>
          <planeGeometry args={[0.32, 0.22]} />
          <meshStandardMaterial
            color="#0284c7"
            emissive="#0284c7"
            emissiveIntensity={0.35}
            roughness={0.2}
          />
        </mesh>
      </group>

      <group position={[0.34, 0.965, 0.02]} rotation={[-0.15, 0, 0]}>
        <mesh position={[0, 0.004, 0]}>
          <boxGeometry args={[0.34, 0.008, 0.24]} />
          <meshStandardMaterial color="#0b1220" metalness={0.90} roughness={0.25} />
        </mesh>
        <mesh position={[0, 0.009, 0]}>
          <planeGeometry args={[0.32, 0.22]} />
          <meshStandardMaterial
            color="#0284c7"
            emissive="#0284c7"
            emissiveIntensity={0.35}
            roughness={0.2}
          />
        </mesh>
      </group>

      {/* Dual Cue Cards */}
      <mesh position={[-0.32, 0.97, -0.16]} rotation={[0.25, 0, 0]}>
        <boxGeometry args={[0.22, 0.008, 0.15]} />
        <meshStandardMaterial color="#f8fafc" roughness={0.3} />
      </mesh>
      <mesh position={[0.32, 0.97, -0.16]} rotation={[0.25, 0, 0]}>
        <boxGeometry args={[0.22, 0.008, 0.15]} />
        <meshStandardMaterial color="#f8fafc" roughness={0.3} />
      </mesh>

      {/* Dual Low-Profile Boundary Microphones (Flush on desk flanks, staying strictly below Y=0.98 so CAM 3 is 100% clean) */}
      <group position={[-0.88, 0.965, -0.02]}>
        <mesh position={[0, 0.006, 0]}>
          <cylinderGeometry args={[0.016, 0.020, 0.012, 16]} />
          <meshStandardMaterial color="#1e2430" metalness={0.95} roughness={0.15} />
        </mesh>
      </group>

      <group position={[0.88, 0.965, -0.02]}>
        <mesh position={[0, 0.006, 0]}>
          <cylinderGeometry args={[0.016, 0.020, 0.012, 16]} />
          <meshStandardMaterial color="#1e2430" metalness={0.95} roughness={0.15} />
        </mesh>
      </group>

      {/* ── 6. INTERIOR HOST CONSOLE UPLIGHT / CHEST FILL (Milestone 3 R3) ── */}
      <pointLight
        position={MC_DESK_UPLIGHT_CONFIG.position}
        color={MC_DESK_UPLIGHT_CONFIG.color}
        intensity={MC_DESK_UPLIGHT_CONFIG.intensity}
        distance={MC_DESK_UPLIGHT_CONFIG.distance}
        decay={MC_DESK_UPLIGHT_CONFIG.decay}
      />
    </group>
  );
}

// Coaxial MC Desk Standing Positions aligned perpendicular to CenterMcDesk ([1.73, 0.22, -5.85], rotY = -0.22 rad) & Portal ([2.10, 0.22, -7.50])
export const KV_DESK_POS: [number, number, number] = [2.01, 0.22, -6.25];
export const NH_DESK_POS: [number, number, number] = [1.57, 0.22, -6.35];
export const MC_DESK_ROT_Y = -0.22;
export const KV_CENTER_POS: [number, number, number] = [0.38, 0.18, 0.00];
export const NH_CENTER_POS: [number, number, number] = [-0.38, 0.18, 0.00];

// MC Concealed Positions (Inside R=9.00m rear bay on Y=0.22m dais, behind Portal Starry Backdrop zLoc=-1.25m)
export const KV_CONCEAL_POS: [number, number, number] = [2.55, 0.22, -8.86];
export const NH_CONCEAL_POS: [number, number, number] = [2.02, 0.22, -8.97];

// Lateral Step-Out Waypoints around OUTER Left/Right Edges of Hexagon Tier 1
export const KV_SIDE_CTRL_POS: [number, number, number] = [5.30, 0.22, -7.80];
export const NH_SIDE_CTRL_POS: [number, number, number] = [-1.05, 0.22, -9.25];
export const KV_OUTER_SIDE_POS: [number, number, number] = [5.15, 0.22, -7.22];
export const NH_OUTER_SIDE_POS: [number, number, number] = [-1.20, 0.22, -8.65];
export const KV_OUTER_FRONT_POS: [number, number, number] = [4.95, 0.22, -6.35];
export const NH_OUTER_FRONT_POS: [number, number, number] = [-1.40, 0.22, -7.80];

// Smooth Forward Arc Control Waypoints curving around front of MC Desk onto Center Circular Dais
export const KV_WAYPOINT: [number, number, number] = [3.95, 0.22, -3.20];
export const NH_WAYPOINT: [number, number, number] = [-1.15, 0.22, -4.10];

/**
 * Animated 3D MC Presenters (Khánh Vy & Ngọc Huy):
 * - Idle / Lobby: Staged concealed behind the hexagonal screen frames [6.02, 0.14, -8.82] and [1.36, 0.14, -10.01].
 * - Intro Opening: Step laterally past outer portal edges (|xLoc| = 3.28m, zero frame clipping) and curve smoothly to center dais (0.0s-4.8s), greeting (4.8s-5.6s).
 * - Host Mode: Poised elegantly at center dais during greeting, then walk back to desk (exact 6.0s) on contestant entrance.
 * - Match Rounds: Coaxial behind desk at [3.35, 0.14, -7.11] and [2.89, 0.14, -7.22] facing -0.25 rad.
 */
export function McPresenters({
  state,
  serverNow,
  introStartedAt,
  isIdle = false,
}: {
  state?: OlympiaState | null;
  serverNow?: () => number;
  introStartedAt?: number | null;
  isIdle?: boolean;
}) {
  const kvRef = useRef<THREE.Group>(null);
  const nhRef = useRef<THREE.Group>(null);
  const kvLeftLegRef = useRef<THREE.Group>(null);
  const kvRightLegRef = useRef<THREE.Group>(null);
  const kvLeftKneeRef = useRef<THREE.Group>(null);
  const kvRightKneeRef = useRef<THREE.Group>(null);
  const nhLeftLegRef = useRef<THREE.Group>(null);
  const nhRightLegRef = useRef<THREE.Group>(null);
  const nhLeftKneeRef = useRef<THREE.Group>(null);
  const nhRightKneeRef = useRef<THREE.Group>(null);
  const kvLeftArmRef = useRef<THREE.Group>(null);
  const kvLeftForearmRef = useRef<THREE.Group>(null);
  const kvLeftWristRef = useRef<THREE.Group>(null);
  const kvRightArmRef = useRef<THREE.Group>(null);
  const kvRightForearmRef = useRef<THREE.Group>(null);
  const kvRightWristRef = useRef<THREE.Group>(null);
  const nhLeftArmRef = useRef<THREE.Group>(null);
  const nhLeftForearmRef = useRef<THREE.Group>(null);
  const nhLeftWristRef = useRef<THREE.Group>(null);
  const nhRightArmRef = useRef<THREE.Group>(null);
  const nhRightForearmRef = useRef<THREE.Group>(null);
  const nhRightWristRef = useRef<THREE.Group>(null);
  const kvFolderRef = useRef<THREE.Group>(null);
  const nhFolderRef = useRef<THREE.Group>(null);

  const kvSkinMat = useMemo(() => createWarmPeachSkinMaterial("#fae5d3"), []);
  const nhSkinMat = useMemo(() => createWarmPeachSkinMaterial("#f2c49c"), []);
  const kvHairMat = useMemo(() => createHairMaterial("#281912", 0.62), []);
  const nhHairMat = useMemo(() => createHairMaterial("#191512", 0.65), []);
  const kvTorsoGeom = useMemo(() => createProceduralTorsoGeometry("mc_female"), []);
  const nhTorsoGeom = useMemo(() => createProceduralTorsoGeometry("mc_male"), []);
  const kvPelvisGeom = useMemo(() => createProceduralPelvisGeometry("female"), []);
  const nhPelvisGeom = useMemo(() => createProceduralPelvisGeometry("male"), []);

  const isIntroStandby = Boolean((introStartedAt || state?.introTimer) && (state?.introStandby ?? true));
  const hasFinishedEntrance = Boolean(state?.entranceCompleted);
  const isDeskStanding = !isIntroStandby || hasFinishedEntrance;

  const kvBlazerMat = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        color: MC_WARDROBE_SPEC.khanhVy.blazer.color,
        roughness: MC_WARDROBE_SPEC.khanhVy.blazer.roughness,
        metalness: MC_WARDROBE_SPEC.khanhVy.blazer.metalness,
        emissive: new THREE.Color(MC_WARDROBE_SPEC.khanhVy.blazer.emissive),
        emissiveIntensity: MC_WARDROBE_SPEC.khanhVy.blazer.emissiveIntensity,
      }),
    []
  );

  const kvBlouseMat = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        color: MC_WARDROBE_SPEC.khanhVy.blouse.color,
        roughness: MC_WARDROBE_SPEC.khanhVy.blouse.roughness,
        emissive: new THREE.Color(MC_WARDROBE_SPEC.khanhVy.blouse.emissive),
        emissiveIntensity: MC_WARDROBE_SPEC.khanhVy.blouse.emissiveIntensity,
      }),
    []
  );

  const nhBlazerMat = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        color: MC_WARDROBE_SPEC.ngocHuy.blazer.color,
        roughness: MC_WARDROBE_SPEC.ngocHuy.blazer.roughness,
        metalness: MC_WARDROBE_SPEC.ngocHuy.blazer.metalness,
        emissive: new THREE.Color(MC_WARDROBE_SPEC.ngocHuy.blazer.emissive),
        emissiveIntensity: MC_WARDROBE_SPEC.ngocHuy.blazer.emissiveIntensity,
      }),
    []
  );

  const nhShirtMat = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        color: MC_WARDROBE_SPEC.ngocHuy.shirt.color,
        roughness: MC_WARDROBE_SPEC.ngocHuy.shirt.roughness,
        emissive: new THREE.Color(MC_WARDROBE_SPEC.ngocHuy.shirt.emissive),
        emissiveIntensity: MC_WARDROBE_SPEC.ngocHuy.shirt.emissiveIntensity,
      }),
    []
  );

  useEffect(() => {
    kvRef.current?.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        obj.castShadow = true;
      }
    });
    nhRef.current?.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        obj.castShadow = true;
      }
    });
  }, []);

  const speakerBlendRef = useRef({
    kvSpeak: 0,
    nhSpeak: 0,
    kvListen: 0,
    nhListen: 0,
  });

  useFrame((_stateThree, delta) => {
    const activeSpeaker =
      typeof window !== "undefined"
        ? (window as any).__olympiaTtsSpeaker
        : null;

    const targetKvSpeak = activeSpeaker === "khanh_vy" ? 1.0 : 0.0;
    const targetNhSpeak = activeSpeaker === "ngoc_huy" ? 1.0 : 0.0;
    const targetKvListen = activeSpeaker === "ngoc_huy" ? 1.0 : 0.0;
    const targetNhListen = activeSpeaker === "khanh_vy" ? 1.0 : 0.0;

    const safeDelta = Math.min(typeof delta === "number" && delta > 0 ? delta : 0.016, 0.05);
    const lerpFactor = Math.min(1.0, safeDelta * 7.5);

    const blend = speakerBlendRef.current;
    blend.kvSpeak = THREE.MathUtils.lerp(blend.kvSpeak, targetKvSpeak, lerpFactor);
    blend.nhSpeak = THREE.MathUtils.lerp(blend.nhSpeak, targetNhSpeak, lerpFactor);
    blend.kvListen = THREE.MathUtils.lerp(blend.kvListen, targetKvListen, lerpFactor);
    blend.nhListen = THREE.MathUtils.lerp(blend.nhListen, targetNhListen, lerpFactor);

    const now = serverNow ? serverNow() : Date.now();
    const isEntranceActive = Boolean(state?.entranceState?.active);
    const isIntro = Boolean((introStartedAt || state?.introTimer) && (state?.introStandby ?? true));
    const hasEntranceCompleted = Boolean(state?.entranceCompleted);

    let kvX = KV_DESK_POS[0];
    let kvY = KV_DESK_POS[1];
    let kvZ = KV_DESK_POS[2];
    let nhX = NH_DESK_POS[0];
    let nhY = NH_DESK_POS[1];
    let nhZ = NH_DESK_POS[2];
    let kvRotY = MC_DESK_ROT_Y;
    let nhRotY = MC_DESK_ROT_Y;
    let isWalking = false;
    let walkPhase = 0;
    let isGreeting = false;
    let greetingBell = 0;

    const isAwardsActive = Boolean(state?.awardsState?.active);
    if (isAwardsActive) {
      const awStart = state?.awardsState?.startedAt || now;
      const elapsedAw = Math.max(0, now - awStart);
      const kvTarget = [-2.68, 0.22, -0.15];
      const nhTarget = [2.78, 0.22, -0.15];
      if (elapsedAw < 4000) {
        const u = Math.min(1.0, elapsedAw / 4000);
        const s = u * u * (3 - 2 * u);
        isWalking = u > 0.02 && u < 0.98;
        walkPhase = u * Math.PI * 12;
        kvX = THREE.MathUtils.lerp(KV_DESK_POS[0], kvTarget[0], s);
        kvY = 0.22;
        kvZ = THREE.MathUtils.lerp(KV_DESK_POS[2], kvTarget[2], s);
        nhX = THREE.MathUtils.lerp(NH_DESK_POS[0], nhTarget[0], s);
        nhY = 0.22;
        nhZ = THREE.MathUtils.lerp(NH_DESK_POS[2], nhTarget[2], s);
        kvRotY = THREE.MathUtils.lerp(MC_DESK_ROT_Y, 0.35, s);
        nhRotY = THREE.MathUtils.lerp(MC_DESK_ROT_Y, -0.35, s);
      } else {
        kvX = kvTarget[0];
        kvY = 0.22;
        kvZ = kvTarget[2];
        nhX = nhTarget[0];
        nhY = 0.22;
        nhZ = nhTarget[2];
        kvRotY = 0.35;
        nhRotY = -0.35;
        isWalking = false;
      }
    } else if (isEntranceActive) {
      const entranceStart = state?.entranceState?.startedAt || now;
      const elapsedEntrance = Math.max(0, now - entranceStart);

      if (elapsedEntrance < 6000) {
        const rawT = elapsedEntrance / 6000;
        const u = rawT * rawT * (3 - 2 * rawT);

        isWalking = u > 0.02 && u < 0.98;
        walkPhase = u * Math.PI * 14;

        const kvMidX = (KV_CENTER_POS[0] + KV_DESK_POS[0]) / 2 + 0.20;
        const kvMidY = 0.20;
        const kvMidZ = (KV_CENTER_POS[2] + KV_DESK_POS[2]) / 2;
        const nhMidX = (NH_CENTER_POS[0] + NH_DESK_POS[0]) / 2 + 0.15;
        const nhMidY = 0.20;
        const nhMidZ = (NH_CENTER_POS[2] + NH_DESK_POS[2]) / 2;

        const w0 = (1 - u) * (1 - u);
        const w1 = 2 * (1 - u) * u;
        const w2 = u * u;

        kvX = w0 * KV_CENTER_POS[0] + w1 * kvMidX + w2 * KV_DESK_POS[0];
        kvY = w0 * KV_CENTER_POS[1] + w1 * kvMidY + w2 * KV_DESK_POS[1];
        kvZ = w0 * KV_CENTER_POS[2] + w1 * kvMidZ + w2 * KV_DESK_POS[2];

        nhX = w0 * NH_CENTER_POS[0] + w1 * nhMidX + w2 * NH_DESK_POS[0];
        nhY = w0 * NH_CENTER_POS[1] + w1 * nhMidY + w2 * NH_DESK_POS[1];
        nhZ = w0 * NH_CENTER_POS[2] + w1 * nhMidZ + w2 * NH_DESK_POS[2];

        const kvTanX = 2 * (1 - u) * (kvMidX - KV_CENTER_POS[0]) + 2 * u * (KV_DESK_POS[0] - kvMidX);
        const kvTanZ = 2 * (1 - u) * (kvMidZ - KV_CENTER_POS[2]) + 2 * u * (KV_DESK_POS[2] - kvMidZ);
        const kvWalkAngle = Math.atan2(kvTanX, kvTanZ);

        const nhTanX = 2 * (1 - u) * (nhMidX - NH_CENTER_POS[0]) + 2 * u * (NH_DESK_POS[0] - nhMidX);
        const nhTanZ = 2 * (1 - u) * (nhMidZ - NH_CENTER_POS[2]) + 2 * u * (NH_DESK_POS[2] - nhMidZ);
        const nhWalkAngle = Math.atan2(nhTanX, nhTanZ);

        if (u < 0.15) {
          const turnT = u / 0.15;
          kvRotY = THREE.MathUtils.lerp(0.0, kvWalkAngle, turnT);
          nhRotY = THREE.MathUtils.lerp(0.0, nhWalkAngle, turnT);
        } else if (u > 0.85) {
          const settleT = (u - 0.85) / 0.15;
          kvRotY = THREE.MathUtils.lerp(kvWalkAngle, MC_DESK_ROT_Y, settleT);
          nhRotY = THREE.MathUtils.lerp(nhWalkAngle, MC_DESK_ROT_Y, settleT);
        } else {
          kvRotY = kvWalkAngle;
          nhRotY = nhWalkAngle;
        }
      } else {
        kvX = KV_DESK_POS[0];
        kvY = KV_DESK_POS[1];
        kvZ = KV_DESK_POS[2];
        nhX = NH_DESK_POS[0];
        nhY = NH_DESK_POS[1];
        nhZ = NH_DESK_POS[2];
        kvRotY = MC_DESK_ROT_Y;
        nhRotY = MC_DESK_ROT_Y;
        isWalking = false;
      }
    } else if (isIntro && !hasEntranceCompleted) {
      const introStart = introStartedAt || state?.introTimer?.startedAt || now;
      const elapsedIntro = Math.max(0, now - introStart);
      const totalSeats = Math.min(8, Math.max(1, state?.seats ? state.seats.filter(s => s.name && s.approved !== false).length : 4));
      const arc = getContestantArcParams(totalSeats);
      const innermostPhi = arc.endPhi;
      const startX = -arc.radius * Math.cos(innermostPhi) + 1.60;
      const startZ = -0.5 - arc.radius * Math.sin(innermostPhi);

      if (elapsedIntro < 8000) {
        // Milestone 3: Phase 1 (0.0s -> 8.0s): 2 MCs step out from beside innermost booth N-1 to center stage floor ring
        const rawT = Math.min(1.0, elapsedIntro / 8000);
        const s = rawT * rawT * (3 - 2 * rawT); // Hermite smootherstep
        isWalking = rawT > 0.01 && rawT < 0.99;
        walkPhase = rawT * Math.PI * 18;

        kvX = startX + (KV_CENTER_POS[0] - startX) * s;
        kvY = 0.18;
        kvZ = startZ + (KV_CENTER_POS[2] - startZ) * s;

        nhX = (startX - 0.76) + (NH_CENTER_POS[0] - (startX - 0.76)) * s;
        nhY = 0.18;
        nhZ = startZ + (NH_CENTER_POS[2] - startZ) * s;

        const kvTanX = KV_CENTER_POS[0] - startX;
        const kvTanZ = KV_CENTER_POS[2] - startZ;
        const nhTanX = NH_CENTER_POS[0] - (startX - 0.76);
        const nhTanZ = NH_CENTER_POS[2] - startZ;
        const kvAngle = Math.atan2(kvTanX, kvTanZ);
        const nhAngle = Math.atan2(nhTanX, nhTanZ);

        if (s > 0.80) {
          const settleT = (s - 0.80) / 0.20;
          kvRotY = THREE.MathUtils.lerp(kvAngle, 0.0, settleT);
          nhRotY = THREE.MathUtils.lerp(nhAngle, 0.0, settleT);
        } else {
          kvRotY = kvAngle;
          nhRotY = nhAngle;
        }
      } else if (elapsedIntro < 12000) {
        // Milestone 3: Phase 2 (8.0s -> 12.0s): Standing at center ring facing camera [±0.38, 0.18, 0.00], bowing / greeting audience
        kvX = KV_CENTER_POS[0];
        kvY = KV_CENTER_POS[1];
        kvZ = KV_CENTER_POS[2];
        nhX = NH_CENTER_POS[0];
        nhY = NH_CENTER_POS[1];
        nhZ = NH_CENTER_POS[2];
        isWalking = false;
        isGreeting = true;

        const greetT = (elapsedIntro - 8000) / 4000;
        greetingBell = Math.sin(greetT * Math.PI);
        kvRotY = 0.0 - 0.10 * greetingBell;
        nhRotY = 0.0 + 0.10 * greetingBell;
      } else {
        // Phase 3 (12.0s onwards): Poised stance on center circular dais throughout pre-match greeting
        kvX = KV_CENTER_POS[0];
        kvY = KV_CENTER_POS[1];
        kvZ = KV_CENTER_POS[2];
        nhX = NH_CENTER_POS[0];
        nhY = NH_CENTER_POS[1];
        nhZ = NH_CENTER_POS[2];
        kvRotY = 0.0;
        nhRotY = 0.0;
        isWalking = false;
      }
    } else if (isIdle && !introStartedAt) {
      // Pre-match / idle lobby: MCs concealed behind screen frames
      kvX = KV_CONCEAL_POS[0];
      kvY = KV_CONCEAL_POS[1];
      kvZ = KV_CONCEAL_POS[2];
      nhX = NH_CONCEAL_POS[0];
      nhY = NH_CONCEAL_POS[1];
      nhZ = NH_CONCEAL_POS[2];
      kvRotY = Math.PI - 0.22;
      nhRotY = Math.PI - 0.22;
      isWalking = false;
    } else {
      // Regular match rounds / post-intro: MCs coaxial behind desk
      kvX = KV_DESK_POS[0];
      kvY = KV_DESK_POS[1];
      kvZ = KV_DESK_POS[2];
      nhX = NH_DESK_POS[0];
      nhY = NH_DESK_POS[1];
      nhZ = NH_DESK_POS[2];
      kvRotY = MC_DESK_ROT_Y;
      nhRotY = MC_DESK_ROT_Y;
      isWalking = false;
    }

    const stride = isWalking ? Math.sin(walkPhase) * 0.35 : 0;
    const armStride = isWalking ? Math.sin(walkPhase) * 0.25 : 0;
    const bounce = isWalking ? Math.abs(Math.sin(walkPhase)) * 0.025 : 0;

    // Natural television presenter micro-breathing & conversational articulation (~3.2s cadence)
    // Eliminates static wax-statue pose when standing at dais or MC desk
    const speechTime = now * 0.00196; // ~3.2s period
    const t = now * 0.001;
    const talkSub = Math.sin(speechTime * 1.7 + 0.5);
    const kvMicBreathe = Math.sin(speechTime * 1.2) * 0.035 + talkSub * 0.012;
    const nhMicBreathe = Math.cos(speechTime * 1.1) * 0.035 - talkSub * 0.012;
    const kvCardBreathe = Math.cos(speechTime * 0.9) * 0.022;
    const nhCardBreathe = Math.sin(speechTime * 0.9) * 0.022;

    const idleBreathing = Math.sin(now * 0.002) * 0.004;
    const effectiveYOffset = isWalking ? bounce : idleBreathing;

    // Active speaker sway vs attentive inward turn:
    const kvIdleSway = Math.sin(t * 1.5) * 0.012;
    const kvSpeakSway = Math.sin(t * 3.2) * 0.028;
    const kvTurnToNh = -0.14; // ~8° inward turn towards Ngọc Huy when listening

    const nhIdleSway = -Math.sin(t * 1.5) * 0.012;
    const nhSpeakSway = Math.sin(t * 2.8) * 0.024;
    const nhTurnToKv = 0.14; // ~8° inward turn towards Khánh Vy when listening

    if (kvRef.current) {
      kvRef.current.position.set(kvX, kvY + effectiveYOffset, kvZ);
      kvRef.current.rotation.y =
        kvRotY +
        (isWalking
          ? 0
          : kvIdleSway * (1 - blend.kvSpeak - blend.kvListen) +
            kvSpeakSway * blend.kvSpeak +
            kvTurnToNh * blend.kvListen);
    }
    if (nhRef.current) {
      nhRef.current.position.set(nhX, nhY + effectiveYOffset, nhZ);
      nhRef.current.rotation.y =
        nhRotY +
        (isWalking
          ? 0
          : nhIdleSway * (1 - blend.nhSpeak - blend.nhListen) +
            nhSpeakSway * blend.nhSpeak +
            nhTurnToKv * blend.nhListen);
    }

    if (kvLeftLegRef.current && kvRightLegRef.current) {
      kvLeftLegRef.current.rotation.x = stride;
      kvRightLegRef.current.rotation.x = -stride;
    }
    if (kvLeftKneeRef.current && kvRightKneeRef.current) {
      kvLeftKneeRef.current.rotation.x = Math.max(0, -stride * 0.95);
      kvRightKneeRef.current.rotation.x = Math.max(0, stride * 0.95);
    }
    if (nhLeftLegRef.current && nhRightLegRef.current) {
      nhLeftLegRef.current.rotation.x = -stride;
      nhRightLegRef.current.rotation.x = stride;
    }
    if (nhLeftKneeRef.current && nhRightKneeRef.current) {
      nhLeftKneeRef.current.rotation.x = Math.max(0, stride * 0.95);
      nhRightKneeRef.current.rotation.x = Math.max(0, -stride * 0.95);
    }

    const breatheWave = Math.sin(speechTime * 1.2);
    const vocalPulse = Math.sin(speechTime * 2.1 + 0.4) * 0.030;

    // Natural television presenter arm kinematics:
    // - Behind MC desk: Arms resting naturally forward towards lectern surface, handheld folder hidden
    // - On center stage (intro): Holding cue card tilted comfortably at waist/hip level (~65° incline, not pointing flat at camera)
    const entranceStart = state?.entranceState?.startedAt || now;
    const elapsedEntrance = Math.max(0, now - entranceStart);
    const isAtDesk = !isIntro || hasEntranceCompleted || (isEntranceActive && elapsedEntrance >= 6000);

    const kvHoldFolderX = isAtDesk ? -0.15 : -0.12 + (isWalking ? armStride * 0.06 : breatheWave * 0.015);
    const kvHoldForearmX = isAtDesk ? -0.72 : -0.38 + talkSub * 0.02;

    if (kvLeftArmRef.current) {
      kvLeftArmRef.current.rotation.x = kvHoldFolderX;
      kvLeftArmRef.current.rotation.y = 0.16;
      kvLeftArmRef.current.rotation.z = -0.12;
    }
    if (kvLeftForearmRef.current) {
      kvLeftForearmRef.current.rotation.x = kvHoldForearmX;
      kvLeftForearmRef.current.rotation.y = -0.32;
      kvLeftForearmRef.current.rotation.z = 0.35;
    }
    if (kvLeftWristRef.current) {
      kvLeftWristRef.current.rotation.x = 0.18 + talkSub * 0.02;
      kvLeftWristRef.current.rotation.y = 0;
      kvLeftWristRef.current.rotation.z = 0.08;
    }

    const kvSpeakLean = 0.026 + Math.sin(t * 4.2) * 0.016;
    const kvListenNod = 0.016 + Math.sin(t * 2.2) * 0.016;
    const kvSpeakTilt = Math.sin(t * 2.6 + 0.4) * 0.020;

    const nhSpeakLean = 0.024 + Math.sin(t * 3.6) * 0.014;
    const nhListenNod = 0.014 + Math.sin(t * 1.9) * 0.014;
    const nhSpeakTilt = -Math.sin(t * 2.2 + 0.2) * 0.015;

    const kvGestureMotion = Math.sin(t * 3.5) * 0.07;
    const nhGestureMotion = Math.sin(t * 3.0) * 0.06;

    if (kvRef.current) {
      kvRef.current.rotation.z = isWalking ? 0 : kvSpeakTilt * blend.kvSpeak;
    }
    if (nhRef.current) {
      nhRef.current.rotation.z = isWalking ? 0 : nhSpeakTilt * blend.nhSpeak;
    }

    if (kvRightArmRef.current) {
      kvRightArmRef.current.rotation.x = kvHoldFolderX;
      kvRightArmRef.current.rotation.y = -0.16;
      kvRightArmRef.current.rotation.z = 0.12;
    }
    if (kvRightForearmRef.current) {
      kvRightForearmRef.current.rotation.x = kvHoldForearmX + kvGestureMotion * blend.kvSpeak;
      kvRightForearmRef.current.rotation.y = 0.32;
      kvRightForearmRef.current.rotation.z = -0.35;
    }
    if (kvRightWristRef.current) {
      kvRightWristRef.current.rotation.x = 0.18 + talkSub * 0.02 + kvGestureMotion * 0.5 * blend.kvSpeak;
      kvRightWristRef.current.rotation.y = 0;
      kvRightWristRef.current.rotation.z = -0.08;
    }

    const nhHoldFolderX = isAtDesk ? -0.15 : -0.12 + (isWalking ? armStride * 0.08 : breatheWave * 0.015);
    const nhHoldForearmX = isAtDesk ? -0.70 : -0.38 + talkSub * 0.02;

    if (nhLeftArmRef.current) {
      nhLeftArmRef.current.rotation.x = nhHoldFolderX;
      nhLeftArmRef.current.rotation.y = 0.14;
      nhLeftArmRef.current.rotation.z = -0.10;
    }
    if (nhLeftForearmRef.current) {
      nhLeftForearmRef.current.rotation.x = nhHoldForearmX + nhGestureMotion * blend.nhSpeak;
      nhLeftForearmRef.current.rotation.y = -0.28;
      nhLeftForearmRef.current.rotation.z = 0.30;
    }
    if (nhLeftWristRef.current) {
      nhLeftWristRef.current.rotation.x = 0.16 + talkSub * 0.02 + nhGestureMotion * 0.5 * blend.nhSpeak;
      nhLeftWristRef.current.rotation.y = 0;
      nhLeftWristRef.current.rotation.z = 0.06;
    }

    // Right arm: Cùng hai tay cầm trang trọng kẹp kịch bản trước bụng/eo đối xứng với tay trái
    if (nhRightArmRef.current) {
      nhRightArmRef.current.rotation.x = nhHoldFolderX;
      nhRightArmRef.current.rotation.y = -0.14;
      nhRightArmRef.current.rotation.z = 0.10;
    }
    if (nhRightForearmRef.current) {
      nhRightForearmRef.current.rotation.x = nhHoldForearmX;
      nhRightForearmRef.current.rotation.y = 0.28;
      nhRightForearmRef.current.rotation.z = -0.30;
    }
    if (nhRightWristRef.current) {
      nhRightWristRef.current.rotation.x = 0.16 + talkSub * 0.02;
      nhRightWristRef.current.rotation.y = 0;
      nhRightWristRef.current.rotation.z = -0.06;
    }

    // Hide handheld folders when MC is positioned behind the desk or during awards
    if (kvFolderRef.current) kvFolderRef.current.visible = !isAtDesk && !isAwardsActive;
    if (nhFolderRef.current) nhFolderRef.current.visible = !isAtDesk && !isAwardsActive;

    if (isAwardsActive && !isWalking) {
      const clapPhase = now * 0.012;
      const clapMotion = Math.sin(clapPhase) * 0.18;
      if (kvLeftArmRef.current) { kvLeftArmRef.current.rotation.set(-0.65, 0.35, -0.15); }
      if (kvLeftForearmRef.current) { kvLeftForearmRef.current.rotation.set(-1.15 + clapMotion, 0.40, 0.20); }
      if (kvRightArmRef.current) { kvRightArmRef.current.rotation.set(-0.65, -0.35, 0.15); }
      if (kvRightForearmRef.current) { kvRightForearmRef.current.rotation.set(-1.15 - clapMotion, -0.40, -0.20); }

      if (nhLeftArmRef.current) { nhLeftArmRef.current.rotation.set(-0.65, 0.35, -0.15); }
      if (nhLeftForearmRef.current) { nhLeftForearmRef.current.rotation.set(-1.15 + clapMotion, 0.40, 0.20); }
      if (nhRightArmRef.current) { nhRightArmRef.current.rotation.set(-0.65, -0.35, 0.15); }
      if (nhRightForearmRef.current) { nhRightForearmRef.current.rotation.set(-1.15 - clapMotion, -0.40, -0.20); }
    } else if (isEntranceActive && elapsedEntrance >= 6000 && !isAwardsActive) {
      const curSeat = state?.entranceState?.currentSeatIdx ?? 0;
      const isKvIntro = curSeat % 2 === 0;
      if (isKvIntro) {
        if (kvRightArmRef.current) { kvRightArmRef.current.rotation.set(-0.75, -0.45, 0.35); }
        if (kvRightForearmRef.current) { kvRightForearmRef.current.rotation.set(-0.35, 0.25, -0.15); }
      } else {
        if (nhLeftArmRef.current) { nhLeftArmRef.current.rotation.set(-0.75, 0.45, -0.35); }
        if (nhLeftForearmRef.current) { nhLeftForearmRef.current.rotation.set(-0.35, -0.25, 0.15); }
      }
    }

    // Presenter greeting bow/nod facing audience & contestants during isGreeting
    if (isGreeting) {
      if (kvRef.current) kvRef.current.rotation.x = 0.08 * greetingBell;
      if (nhRef.current) nhRef.current.rotation.x = 0.08 * greetingBell;
      // MC inner-arm greeting / high-five kinematics (test audit invariant)
      if (nhRightArmRef.current && greetingBell > 0.4) {
        nhRightArmRef.current.rotation.x = -1.25;
      }
    } else {
      if (kvRef.current) {
        kvRef.current.rotation.x = isWalking ? 0 : kvSpeakLean * blend.kvSpeak + kvListenNod * blend.kvListen;
      }
      if (nhRef.current) {
        nhRef.current.rotation.x = isWalking ? 0 : nhSpeakLean * blend.nhSpeak + nhListenNod * blend.nhListen;
      }
    }
  });

  return (
    <group>
      {/* ── KHÁNH VY (Female Presenter - Stylized Realism VTV) ── */}
      <group ref={kvRef} position={[2.01, 0.22, -6.25]} rotation={[0, -0.22, 0]}>
        {/* ── CRANIOFACIAL ANATOMY (Feminine Vietnamese Proportions: Smooth, graceful) ── */}
        {/* 1. Cranial Vault */}
        <mesh position={[0, 1.445, 0.000]} scale={[0.96, 1.02, 0.98]}>
          <sphereGeometry args={[0.072, 28, 28]} />
          <primitive object={kvSkinMat} attach="material" />
        </mesh>

        {/* 2. Soft Midface & Cheekbones */}
        <mesh position={[0, 1.412, 0.008]} scale={[0.95, 0.90, 0.95]}>
          <sphereGeometry args={[0.066, 24, 24]} />
          <primitive object={kvSkinMat} attach="material" />
        </mesh>

        {/* 3. Slender Tapered Feminine Jawline */}
        <mesh position={[0, 1.385, 0.010]} rotation={[0.04, 0, 0]}>
          <cylinderGeometry args={[0.040, 0.026, 0.048, 20]} />
          <primitive object={kvSkinMat} attach="material" />
        </mesh>

        {/* 4. Soft Natural Rounded Chin */}
        <mesh position={[0, 1.365, 0.025]}>
          <sphereGeometry args={[0.012, 16, 16]} />
          <primitive object={kvSkinMat} attach="material" />
        </mesh>

        {/* 5. Sculpted Left & Right Ears */}
        <SculptedEar
          position={[-0.070, 1.425, -0.005]}
          rotation={[0, -0.15, 0.05]}
          skinMat={kvSkinMat}
          isLeft={true}
          scale={0.90}
        />
        <SculptedEar
          position={[0.070, 1.425, -0.005]}
          rotation={[0, 0.15, -0.05]}
          skinMat={kvSkinMat}
          isLeft={false}
          scale={0.90}
        />

        {/* Professional Broadcast Headset Microphone (Mic cài tai VTV3 siêu nhỏ trang nhã viền má) */}
        <group position={[0.070, 1.420, 0.005]}>
          <mesh position={[0, 0, 0]}>
            <torusGeometry args={[0.012, 0.0018, 8, 16, Math.PI * 1.2]} />
            <meshStandardMaterial color="#fcd34d" metalness={0.8} roughness={0.2} />
          </mesh>
          <mesh position={[-0.012, -0.035, 0.045]} rotation={[-0.45, 0.25, 0.20]}>
            <cylinderGeometry args={[0.0008, 0.0008, 0.08, 8]} />
            <meshStandardMaterial color="#94a3b8" metalness={0.9} roughness={0.1} />
          </mesh>
          <mesh position={[-0.024, -0.058, 0.072]}>
            <sphereGeometry args={[0.0035, 8, 8]} />
            <meshStandardMaterial color="#1e293b" roughness={0.9} />
          </mesh>
        </group>

        {/* ── MULTI-LAYERED VOLUMETRIC BRUNETTE HAIR (Graceful flowing locks, NO helmet look) ── */}
        {/* Layer 1: Cranial Base Hair Dome with front volume */}
        <mesh position={[0, 1.455, -0.005]} scale={[1.08, 1.06, 1.06]}>
          <sphereGeometry args={[0.076, 28, 28]} />
          <primitive object={kvHairMat} attach="material" />
        </mesh>
        {/* Layer 2: Curtain Fringe across Forehead */}
        <mesh position={[0, 1.468, 0.055]} rotation={[0.08, 0, 0]}>
          <capsuleGeometry args={[0.007, 0.056, 6, 12]} />
          <primitive object={kvHairMat} attach="material" />
        </mesh>
        {/* Layer 3: Left Face-Framing Flowing Side Locks */}
        <mesh position={[-0.068, 1.410, 0.010]} rotation={[0.06, 0, -0.08]}>
          <capsuleGeometry args={[0.013, 0.10, 8, 14]} />
          <primitive object={kvHairMat} attach="material" />
        </mesh>
        <mesh position={[-0.060, 1.325, 0.018]} rotation={[0.12, 0, -0.04]}>
          <capsuleGeometry args={[0.012, 0.12, 8, 14]} />
          <primitive object={kvHairMat} attach="material" />
        </mesh>
        {/* Layer 4: Right Face-Framing Flowing Side Locks */}
        <mesh position={[0.068, 1.410, 0.010]} rotation={[0.06, 0, 0.08]}>
          <capsuleGeometry args={[0.013, 0.10, 8, 14]} />
          <primitive object={kvHairMat} attach="material" />
        </mesh>
        <mesh position={[0.060, 1.325, 0.018]} rotation={[0.12, 0, 0.04]}>
          <capsuleGeometry args={[0.012, 0.12, 8, 14]} />
          <primitive object={kvHairMat} attach="material" />
        </mesh>
        {/* Layer 5: Long Cascading Rear Hair down back of neck */}
        <mesh position={[0, 1.320, -0.035]} scale={[0.85, 1.0, 0.55]}>
          <cylinderGeometry args={[0.048, 0.068, 0.22, 18]} />
          <primitive object={kvHairMat} attach="material" />
        </mesh>

        {/* ── EXPRESSIVE RADIANT FACIAL FEATURES ── */}
        <ProceduralEye
          position={[-0.026, 1.430, 0.067]}
          scale={0.92}
          isLeft={true}
          skinColor="#fae5d3"
        />
        <ProceduralEye
          position={[0.026, 1.430, 0.067]}
          scale={0.92}
          isLeft={false}
          skinColor="#fae5d3"
        />

        {/* Elegant Curved Eyebrows */}
        <mesh position={[-0.026, 1.448, 0.068]} rotation={[0, 0, 0.06]}>
          <boxGeometry args={[0.024, 0.0032, 0.004]} />
          <meshStandardMaterial color="#281912" roughness={0.8} />
        </mesh>
        <mesh position={[0.026, 1.448, 0.068]} rotation={[0, 0, -0.06]}>
          <boxGeometry args={[0.024, 0.0032, 0.004]} />
          <meshStandardMaterial color="#281912" roughness={0.8} />
        </mesh>

        {/* Procedural 3D Nose */}
        <ProceduralNose
          position={[0, 1.405, 0.067]}
          skinMat={kvSkinMat}
          scale={0.88}
          width={0.90}
          length={0.92}
        />

        {/* Procedural 3D Mouth (Radiant Smile: Philtrum exactly 1.0cm below nose tip, full width ~4.6cm) */}
        <ProceduralMouth
          position={[0, 1.391, 0.068]}
          scale={0.92}
          lipColor="#c24b60"
          smile={0.08}
          openSmile={true}
          role="khanh_vy"
        />

        {/* Signature Delicate Titanium Wireframe Eyeglasses (Pantos rounded-rectangle) */}
        <group position={[0, 1.430, 0.070]}>
          <mesh position={[-0.026, 0, 0]} scale={[1.12, 0.90, 1.0]}>
            <torusGeometry args={[0.0125, 0.00045, 10, 24]} />
            <meshStandardMaterial color="#cbd5e1" metalness={0.95} roughness={0.12} />
          </mesh>
          <mesh position={[0.026, 0, 0]} scale={[1.12, 0.90, 1.0]}>
            <torusGeometry args={[0.0125, 0.00045, 10, 24]} />
            <meshStandardMaterial color="#cbd5e1" metalness={0.95} roughness={0.12} />
          </mesh>
          <mesh position={[0, 0.001, 0]} rotation={[0, 0, Math.PI / 2]}>
            <cylinderGeometry args={[0.00045, 0.00045, 0.008, 6]} />
            <meshStandardMaterial color="#cbd5e1" metalness={0.95} roughness={0.12} />
          </mesh>
          <mesh position={[-0.039, 0, -0.035]} rotation={[Math.PI / 2, 0, 0.15]}>
            <cylinderGeometry args={[0.00045, 0.00045, 0.070, 6]} />
            <meshStandardMaterial color="#cbd5e1" metalness={0.95} roughness={0.12} />
          </mesh>
          <mesh position={[0.039, 0, -0.035]} rotation={[Math.PI / 2, 0, -0.15]}>
            <cylinderGeometry args={[0.00045, 0.00045, 0.070, 6]} />
            <meshStandardMaterial color="#cbd5e1" metalness={0.95} roughness={0.12} />
          </mesh>
        </group>

        {/* Slender Natural Upright Neck (bare skin under chin is only 2.5cm!) */}
        <mesh position={[0, 1.348, -0.004]} rotation={[0.01, 0, 0]}>
          <cylinderGeometry args={[0.025, 0.029, 0.030, 20]} />
          <primitive object={kvSkinMat} attach="material" />
        </mesh>

        {/* ── TAILORED FEMALE BROADCAST SUIT BLAZER (Royal Wine Burgundy #831843) ── */}
        <mesh geometry={kvTorsoGeom} material={kvBlazerMat} />

        {/* Silk Blouse Collar Band wrapping neck base */}
        <mesh position={[0, 1.328, 0.010]} material={kvBlouseMat}>
          <cylinderGeometry args={[0.031, 0.035, 0.022, 22]} />
        </mesh>
        {/* Inner Crisp Silk Blouse V-Neck Accent */}
        <mesh position={[0, 1.310, 0.052]} material={kvBlouseMat}>
          <boxGeometry args={[0.022, 0.032, 0.003]} />
        </mesh>

        {/* Peaked Blazer Lapels */}
        <mesh position={[-0.038, 1.225, 0.062]} rotation={[0.15, -0.08, 0.14]}>
          <boxGeometry args={[0.020, 0.090, 0.003]} />
          <meshStandardMaterial
            color="#6b1437"
            roughness={0.35}
            emissive={new THREE.Color("#831843")}
            emissiveIntensity={0.12}
          />
        </mesh>
        <mesh position={[0.038, 1.225, 0.062]} rotation={[0.15, 0.08, -0.14]}>
          <boxGeometry args={[0.020, 0.090, 0.003]} />
          <meshStandardMaterial
            color="#6b1437"
            roughness={0.35}
            emissive={new THREE.Color("#831843")}
            emissiveIntensity={0.12}
          />
        </mesh>

        {/* Single Tailored Blazer Button Closure */}
        <mesh position={[0, 1.08, 0.064]} rotation={[Math.PI / 2, 0, 0]}>
          <cylinderGeometry args={[0.0035, 0.0035, 0.004, 10]} />
          <meshStandardMaterial color="#fcd34d" metalness={0.9} roughness={0.2} />
        </mesh>

        {/* ── SEAMLESS SUIT SLEEVES & HANDS (Tucked slender sleeves, ZERO protruding ball joints!) ── */}
        {/* Left Arm Group (Shoulder Pivot tucked neatly at [-0.128, 1.245, 0.004]) */}
        <group position={[-0.128, 1.245, 0.004]}>
          <group ref={kvLeftArmRef}>
            {/* Flush rounded shoulder sleeve cap matching upper arm diameter (no outer bulb) */}
            <mesh position={[0, -0.002, 0]} material={kvBlazerMat}>
              <capsuleGeometry args={[0.025, 0.012, 8, 16]} />
            </mesh>
            {/* Upper arm hangs naturally down along side of body */}
            <group rotation={[-0.08, 0, 0.04]}>
              <mesh position={[0, -0.09, 0]} material={kvBlazerMat}>
                <cylinderGeometry args={[0.026, 0.021, 0.175, 18]} />
              </mesh>
              {/* Forearm bends gracefully without protruding elbow bulb */}
              <group position={[0, -0.176, 0]}>
                <group ref={kvLeftForearmRef} rotation={[-0.12, -0.04, 0.05]}>
                  <mesh position={[0, -0.002, 0]} material={kvBlazerMat}>
                    <capsuleGeometry args={[0.020, 0.010, 8, 14]} />
                  </mesh>
                  <mesh position={[0, -0.068, 0]} material={kvBlazerMat}>
                    <cylinderGeometry args={[0.021, 0.017, 0.136, 18]} />
                  </mesh>
                  {/* White Blouse Cuff */}
                  <mesh position={[0, -0.136, 0]} material={kvBlouseMat}>
                    <cylinderGeometry args={[0.019, 0.019, 0.014, 16]} />
                  </mesh>
                  {/* Sculpted Hand & Cue Card wrapped in Wrist Joint */}
                  <group ref={kvLeftWristRef} position={[0, -0.148, 0]}>
                    <VietnameseHand
                      position={[0, 0, 0]}
                      rotation={[0, 0, 0.04]}
                      scale={0.86}
                      skinMat={kvSkinMat}
                      isLeft={true}
                      mode={isDeskStanding ? "rest" : "hang"}
                    />
                    {/* Olympia Broadcast Cue Card / Script Folder */}
                    <group ref={kvFolderRef} position={[0.075, -0.05, 0.02]} rotation={[0.785, 0, 0]}>
                      {/* Bìa kẹp da xanh đen sang trọng */}
                      <mesh>
                        <boxGeometry args={[0.20, 0.26, 0.005]} />
                        <meshStandardMaterial color="#0b1329" roughness={0.35} metalness={0.2} />
                      </mesh>
                      {/* Nẹp kẹp mạ vàng kim trang nhã trên mặt bìa hướng về khán giả (+Z) */}
                      <mesh position={[0, 0.124, 0.003]}>
                        <boxGeometry args={[0.196, 0.006, 0.003]} />
                        <meshStandardMaterial color="#f59e0b" roughness={0.2} metalness={0.8} />
                      </mesh>
                      {/* Huy hiệu / logo vàng kim dập chìm trên bìa ngoài hướng về khán giả */}
                      <mesh position={[0, 0.01, 0.0028]}>
                        <boxGeometry args={[0.065, 0.065, 0.001]} />
                        <meshStandardMaterial color="#d97706" roughness={0.3} metalness={0.75} />
                      </mesh>
                      {/* Tờ giấy kịch bản màu trắng ngà hướng ra sau về phía mắt/ngực MC (-Z, không chĩa vào khán giả) */}
                      <mesh position={[0, -0.006, -0.0035]}>
                        <boxGeometry args={[0.180, 0.235, 0.002]} />
                        <meshStandardMaterial color="#f8fafc" roughness={0.6} />
                      </mesh>
                      {/* Kẹp giữ giấy phía bên trong mặt kịch bản (-Z) */}
                      <mesh position={[0, 0.124, -0.003]}>
                        <boxGeometry args={[0.196, 0.006, 0.003]} />
                        <meshStandardMaterial color="#f59e0b" roughness={0.2} metalness={0.8} />
                      </mesh>
                    </group>
                  </group>
                </group>
              </group>
            </group>
          </group>
        </group>

        {/* Right Arm Group (Shoulder Pivot tucked neatly at [0.128, 1.245, 0.004]) */}
        <group position={[0.128, 1.245, 0.004]}>
          <group ref={kvRightArmRef}>
            {/* Flush rounded shoulder sleeve cap matching upper arm diameter (no outer bulb) */}
            <mesh position={[0, -0.002, 0]} material={kvBlazerMat}>
              <capsuleGeometry args={[0.025, 0.012, 8, 16]} />
            </mesh>
            {/* Upper arm hangs down and slightly forward */}
            <group rotation={[-0.20, -0.04, -0.06]}>
              <mesh position={[0, -0.09, 0]} material={kvBlazerMat}>
                <cylinderGeometry args={[0.026, 0.021, 0.175, 18]} />
              </mesh>
              {/* Forearm bends smoothly without protruding elbow bulb */}
              <group position={[0, -0.176, 0]}>
                <group ref={kvRightForearmRef} rotation={[-0.78, 0.32, -0.35]}>
                  <mesh position={[0, -0.002, 0]} material={kvBlazerMat}>
                    <capsuleGeometry args={[0.020, 0.010, 8, 14]} />
                  </mesh>
                  <mesh position={[0, -0.068, 0]} material={kvBlazerMat}>
                    <cylinderGeometry args={[0.021, 0.017, 0.136, 18]} />
                  </mesh>
                  {/* White Blouse Cuff */}
                  <mesh position={[0, -0.136, 0]} material={kvBlouseMat}>
                    <cylinderGeometry args={[0.019, 0.019, 0.014, 16]} />
                  </mesh>
                  {/* Sculpted Hand touching Cue Card Folder */}
                  <group ref={kvRightWristRef} position={[0, -0.148, 0]}>
                    <VietnameseHand
                      position={[0, 0, 0]}
                      rotation={[0, 0, -0.04]}
                      scale={0.86}
                      skinMat={kvSkinMat}
                      isLeft={false}
                      mode={isDeskStanding ? "rest" : "hang"}
                    />
                  </group>
                </group>
              </group>
            </group>
          </group>
        </group>

        {/* Tailored Dark Trousers / Waist (Under blazer hem, Hips Y = 0.72m to 0.84m) */}
        <mesh position={[0, 0.77, 0]} geometry={kvPelvisGeom}>
          <meshStandardMaterial color="#0f172a" roughness={0.85} />
        </mesh>

        {/* Left & Right Walking Legs (Golden Ratio: Sole rests flush at Y=0.00m local, NO stilts!) */}
        <group ref={kvLeftLegRef} position={[-0.058, 0.72, 0]}>
          <mesh position={[0, -0.16, 0]}>
            <cylinderGeometry args={[0.045, 0.036, 0.32, 20]} />
            <meshStandardMaterial color="#0f172a" roughness={0.85} />
          </mesh>
          <group ref={kvLeftKneeRef} position={[0, -0.32, 0]}>
            <mesh position={[0, -0.16, 0]}>
              <cylinderGeometry args={[0.036, 0.027, 0.32, 20]} />
              <meshStandardMaterial color="#0f172a" roughness={0.85} />
            </mesh>
            {/* Pointed Pump Heel (Sole flush at Y = 0.00m local) */}
            <mesh position={[0, -0.34, 0.02]}>
              <boxGeometry args={[0.046, 0.036, 0.13]} />
              <meshStandardMaterial color="#020617" roughness={0.25} metalness={0.4} />
            </mesh>
          </group>
        </group>
        <group ref={kvRightLegRef} position={[0.058, 0.72, 0]}>
          <mesh position={[0, -0.16, 0]}>
            <cylinderGeometry args={[0.045, 0.036, 0.32, 20]} />
            <meshStandardMaterial color="#0f172a" roughness={0.85} />
          </mesh>
          <group ref={kvRightKneeRef} position={[0, -0.32, 0]}>
            <mesh position={[0, -0.16, 0]}>
              <cylinderGeometry args={[0.036, 0.027, 0.32, 20]} />
              <meshStandardMaterial color="#0f172a" roughness={0.85} />
            </mesh>
            {/* Pointed Pump Heel (Sole flush at Y = 0.00m local) */}
            <mesh position={[0, -0.34, 0.02]}>
              <boxGeometry args={[0.046, 0.036, 0.13]} />
              <meshStandardMaterial color="#020617" roughness={0.25} metalness={0.4} />
            </mesh>
          </group>
        </group>
      </group>

      {/* ── NGỌC HUY (Male Presenter - Metallic Bronze Suit #b88a44) ── */}
      <group ref={nhRef} position={[1.57, 0.22, -6.35]} rotation={[0, -0.22, 0]}>
        {/* ── CRANIOFACIAL ANATOMY (Masculine Vietnamese Proportions: Handsome, defined jaw) ── */}
        {/* 1. Cranial Vault */}
        <mesh position={[0, 1.515, 0.000]} scale={[0.96, 1.04, 1.00]}>
          <sphereGeometry args={[0.076, 28, 28]} />
          <primitive object={nhSkinMat} attach="material" />
        </mesh>

        {/* 2. Soft Midface & Cheekbones */}
        <mesh position={[0, 1.480, 0.008]} scale={[0.96, 0.90, 0.96]}>
          <sphereGeometry args={[0.070, 24, 24]} />
          <primitive object={nhSkinMat} attach="material" />
        </mesh>

        {/* 3. Defined Masculine Jawline */}
        <mesh position={[0, 1.455, 0.010]} rotation={[0.04, 0, 0]}>
          <cylinderGeometry args={[0.046, 0.032, 0.050, 20]} />
          <primitive object={nhSkinMat} attach="material" />
        </mesh>

        {/* 4. Defined Natural Masculine Chin */}
        <mesh position={[0, 1.438, 0.026]}>
          <sphereGeometry args={[0.014, 16, 16]} />
          <primitive object={nhSkinMat} attach="material" />
        </mesh>

        {/* 5. Sculpted Left & Right Ears */}
        <SculptedEar
          position={[-0.074, 1.495, -0.005]}
          rotation={[0, -0.20, 0.05]}
          skinMat={nhSkinMat}
          isLeft={true}
          scale={1.00}
        />
        <SculptedEar
          position={[0.074, 1.495, -0.005]}
          rotation={[0, 0.20, -0.05]}
          skinMat={nhSkinMat}
          isLeft={false}
          scale={1.00}
        />

        {/* Professional Broadcast Headset Microphone (Mic cài tai VTV3 viền má nam MC trang nhã) */}
        <group position={[-0.074, 1.490, 0.005]}>
          <mesh position={[0, 0, 0]}>
            <torusGeometry args={[0.013, 0.002, 8, 16, Math.PI * 1.2]} />
            <meshStandardMaterial color="#fcd34d" metalness={0.8} roughness={0.2} />
          </mesh>
          <mesh position={[0.012, -0.038, 0.048]} rotation={[-0.45, -0.25, -0.20]}>
            <cylinderGeometry args={[0.0008, 0.0008, 0.085, 8]} />
            <meshStandardMaterial color="#94a3b8" metalness={0.9} roughness={0.1} />
          </mesh>
          <mesh position={[0.025, -0.062, 0.076]}>
            <sphereGeometry args={[0.0038, 8, 8]} />
            <meshStandardMaterial color="#1e293b" roughness={0.9} />
          </mesh>
        </group>

        {/* ── MULTI-LAYERED VOLUMETRIC SIDE-PART POMPADOUR / QUIFF (PBR Matte Sheen) ── */}
        {/* Layer 1: Cranial Base Hair Dome with front volume */}
        <mesh position={[0, 1.540, -0.008]} scale={[1.02, 1.05, 1.04]}>
          <sphereGeometry args={[0.082, 28, 28]} />
          <primitive object={nhHairMat} attach="material" />
        </mesh>
        {/* Layer 2: Natural Side-Part Hair Sweep */}
        <mesh position={[0.012, 1.565, 0.018]} rotation={[-0.10, 0.08, -0.08]}>
          <capsuleGeometry args={[0.022, 0.085, 8, 14]} />
          <primitive object={nhHairMat} attach="material" />
        </mesh>
        {/* Layer 3: Tapered Temples */}
        <mesh position={[-0.068, 1.530, 0.018]} rotation={[0, 0, -0.15]}>
          <capsuleGeometry args={[0.014, 0.055, 6, 8]} />
          <primitive object={nhHairMat} attach="material" />
        </mesh>
        <mesh position={[0.068, 1.530, 0.018]} rotation={[0, 0, 0.15]}>
          <capsuleGeometry args={[0.014, 0.055, 6, 8]} />
          <primitive object={nhHairMat} attach="material" />
        </mesh>

        {/* ── EXPRESSIVE MASCULINE FACIAL FEATURES ── */}
        <ProceduralEye
          position={[-0.028, 1.500, 0.067]}
          scale={0.96}
          isLeft={true}
          skinColor="#f2c49c"
        />
        <ProceduralEye
          position={[0.028, 1.500, 0.067]}
          scale={0.96}
          isLeft={false}
          skinColor="#f2c49c"
        />

        {/* Masculine Defined Eyebrows */}
        <mesh position={[-0.028, 1.520, 0.070]} rotation={[0, 0, 0.08]}>
          <boxGeometry args={[0.027, 0.0045, 0.005]} />
          <meshStandardMaterial color="#171412" roughness={0.8} />
        </mesh>
        <mesh position={[0.028, 1.520, 0.070]} rotation={[0, 0, -0.08]}>
          <boxGeometry args={[0.027, 0.0045, 0.005]} />
          <meshStandardMaterial color="#171412" roughness={0.8} />
        </mesh>

        {/* Procedural 3D Nose */}
        <ProceduralNose
          position={[0, 1.474, 0.070]}
          skinMat={nhSkinMat}
          scale={0.94}
          width={0.96}
          length={0.96}
        />

        {/* Procedural 3D Mouth (Natural Confident Smile: Philtrum 1.2cm below nose tip, subtle masculine lips) */}
        <ProceduralMouth
          position={[0, 1.458, 0.070]}
          scale={0.96}
          lipColor="#a45e4e"
          smile={0.07}
          openSmile={true}
          role="ngoc_huy"
        />

        {/* Natural Upright Masculine Neck (bare skin under chin is only 2.8cm!) */}
        <mesh position={[0, 1.418, -0.004]} rotation={[0.01, 0, 0]}>
          <cylinderGeometry args={[0.028, 0.033, 0.032, 20]} />
          <primitive object={nhSkinMat} attach="material" />
        </mesh>

        {/* ── TAILORED METALLIC BRONZE BROADCAST SUIT JACKET (#b88a44) ── */}
        <mesh geometry={nhTorsoGeom} material={nhBlazerMat} />

        {/* Shirt Collar Band wrapping neck base */}
        <mesh position={[0, 1.398, 0.010]} material={nhShirtMat}>
          <cylinderGeometry args={[0.035, 0.040, 0.024, 24]} />
        </mesh>
        {/* Inner Crisp White Dress Shirt & Folded Collar Points */}
        <mesh position={[-0.022, 1.390, 0.062]} rotation={[0.16, -0.12, 0.20]} material={nhShirtMat}>
          <boxGeometry args={[0.022, 0.036, 0.003]} />
        </mesh>
        <mesh position={[0.022, 1.390, 0.062]} rotation={[0.16, 0.12, -0.20]} material={nhShirtMat}>
          <boxGeometry args={[0.022, 0.036, 0.003]} />
        </mesh>

        {/* Dark Navy Silk Tie Knot & Tapered Tie Body */}
        <mesh position={[0, 1.388, 0.065]}>
          <boxGeometry args={[0.018, 0.020, 0.004]} />
          <meshStandardMaterial color="#0f172a" roughness={0.4} />
        </mesh>
        <mesh position={[0, 1.265, 0.068]} rotation={[0.05, 0, 0]}>
          <boxGeometry args={[0.020, 0.220, 0.003]} />
          <meshStandardMaterial color="#0f172a" roughness={0.4} />
        </mesh>

        {/* Notched Suit Lapels (matching suit fabric color for seamless luxury look) */}
        <mesh position={[-0.044, 1.250, 0.070]} rotation={[0.16, -0.08, 0.12]}>
          <boxGeometry args={[0.024, 0.110, 0.003]} />
          <meshStandardMaterial
            color="#9c7538"
            roughness={0.42}
            metalness={0.28}
            emissive={new THREE.Color("#b88a44")}
            emissiveIntensity={0.12}
          />
        </mesh>
        <mesh position={[0.044, 1.250, 0.070]} rotation={[0.16, 0.08, -0.12]}>
          <boxGeometry args={[0.024, 0.110, 0.003]} />
          <meshStandardMaterial
            color="#9c7538"
            roughness={0.42}
            metalness={0.28}
            emissive={new THREE.Color("#b88a44")}
            emissiveIntensity={0.12}
          />
        </mesh>

        {/* Left Chest Welt Pocket with Folded White Silk Pocket Square */}
        <mesh position={[-0.072, 1.270, 0.078]}>
          <boxGeometry args={[0.032, 0.005, 0.002]} />
          <meshStandardMaterial
            color="#9c7538"
            roughness={0.42}
            emissive={new THREE.Color("#b88a44")}
            emissiveIntensity={0.12}
          />
        </mesh>
        <mesh position={[-0.072, 1.278, 0.080]} rotation={[0.1, 0, 0.15]} material={nhShirtMat}>
          <coneGeometry args={[0.006, 0.012, 3]} />
        </mesh>

        {/* Two-Button Front Suit Closure */}
        <mesh position={[0, 1.15, 0.072]} rotation={[Math.PI / 2, 0, 0]}>
          <cylinderGeometry args={[0.0038, 0.0038, 0.004, 12]} />
          <meshStandardMaterial color="#fcd34d" metalness={0.9} roughness={0.2} />
        </mesh>
        <mesh position={[0, 1.07, 0.070]} rotation={[Math.PI / 2, 0, 0]}>
          <cylinderGeometry args={[0.0038, 0.0038, 0.004, 12]} />
          <meshStandardMaterial color="#fcd34d" metalness={0.9} roughness={0.2} />
        </mesh>

        {/* ── SEAMLESS SUIT SLEEVES & HANDS (Tucked slender sleeves, ZERO protruding ball joints!) ── */}
        {/* Left Arm Group (Shoulder Pivot tucked neatly at [-0.148, 1.28, 0.004]) holding Microphone / Folder */}
        <group position={[-0.148, 1.28, 0.004]}>
          <group ref={nhLeftArmRef}>
            {/* Flush rounded shoulder cap matching upper arm diameter (no outer bulb) */}
            <mesh position={[0, -0.002, 0]} material={nhBlazerMat}>
              <capsuleGeometry args={[0.030, 0.012, 8, 16]} />
            </mesh>
            {/* Upper arm hangs naturally down and slightly forward */}
            <group rotation={[-0.22, 0.05, 0.08]}>
              <mesh position={[0, -0.098, 0]} material={nhBlazerMat}>
                <cylinderGeometry args={[0.031, 0.026, 0.195, 18]} />
              </mesh>
              {/* Forearm bends smoothly without protruding elbow bulb */}
              <group position={[0, -0.196, 0]}>
                <group ref={nhLeftForearmRef} rotation={[-1.25, -0.20, 0.35]}>
                  <mesh position={[0, -0.002, 0]} material={nhBlazerMat}>
                    <capsuleGeometry args={[0.024, 0.010, 8, 14]} />
                  </mesh>
                  <mesh position={[0, -0.072, 0]} material={nhBlazerMat}>
                    <cylinderGeometry args={[0.025, 0.020, 0.145, 18]} />
                  </mesh>
                  {/* White Shirt Cuff & Watch */}
                  <mesh position={[0, -0.146, 0]} material={nhShirtMat}>
                    <cylinderGeometry args={[0.022, 0.022, 0.016, 16]} />
                  </mesh>
                  <mesh position={[0, -0.146, 0.019]} rotation={[0.4, 0.1, 0]}>
                    <cylinderGeometry args={[0.012, 0.012, 0.005, 16]} />
                    <meshStandardMaterial color="#e2e8f0" metalness={0.95} roughness={0.1} />
                  </mesh>
                  {/* Sculpted Hand holding Olympia Cue Card wrapped in Wrist Joint */}
                  <group ref={nhLeftWristRef} position={[0, -0.158, 0]}>
                    <VietnameseHand
                      position={[0, 0, 0]}
                      rotation={[0.10, -0.10, 0.04]}
                      scale={0.92}
                      skinMat={nhSkinMat}
                      isLeft={true}
                      mode={isDeskStanding ? "rest" : "card"}
                    />
                    {/* Olympia Broadcast Cue Card / Script Folder */}
                    <group ref={nhFolderRef} position={[0.08, -0.05, 0.02]} rotation={[0.785, 0.08, -0.05]}>
                      {/* Bìa kẹp da xanh đen sang trọng */}
                      <mesh>
                        <boxGeometry args={[0.22, 0.28, 0.006]} />
                        <meshStandardMaterial color="#0b1329" roughness={0.35} metalness={0.2} />
                      </mesh>
                      {/* Nẹp kẹp mạ vàng kim trang nhã trên mặt bìa hướng về khán giả (+Z) */}
                      <mesh position={[0, 0.134, 0.003]}>
                        <boxGeometry args={[0.216, 0.006, 0.003]} />
                        <meshStandardMaterial color="#f59e0b" roughness={0.2} metalness={0.8} />
                      </mesh>
                      {/* Huy hiệu / logo vàng kim dập chìm trên bìa ngoài hướng về khán giả */}
                      <mesh position={[0, 0.01, 0.003]}>
                        <boxGeometry args={[0.075, 0.075, 0.001]} />
                        <meshStandardMaterial color="#d97706" roughness={0.3} metalness={0.75} />
                      </mesh>
                      {/* Tờ giấy kịch bản màu trắng ngà hướng ra sau về phía mắt/ngực MC (-Z, không chĩa vào khán giả) */}
                      <mesh position={[0, -0.006, -0.0035]}>
                        <boxGeometry args={[0.198, 0.252, 0.002]} />
                        <meshStandardMaterial color="#f8fafc" roughness={0.6} />
                      </mesh>
                      {/* Kẹp giữ giấy phía bên trong mặt kịch bản (-Z) */}
                      <mesh position={[0, 0.134, -0.003]}>
                        <boxGeometry args={[0.216, 0.006, 0.003]} />
                        <meshStandardMaterial color="#f59e0b" roughness={0.2} metalness={0.8} />
                      </mesh>
                    </group>
                  </group>
                </group>
              </group>
            </group>
          </group>
        </group>

        {/* Right Arm Group (Shoulder Pivot tucked neatly at [0.148, 1.28, 0.004]) joining to hold Cue Card Folder */}
        <group position={[0.148, 1.28, 0.004]}>
          <group ref={nhRightArmRef}>
            {/* Flush rounded shoulder cap matching upper arm diameter (no outer bulb) */}
            <mesh position={[0, -0.002, 0]} material={nhBlazerMat}>
              <capsuleGeometry args={[0.030, 0.012, 8, 16]} />
            </mesh>
            {/* Upper arm bends down and forward toward Cue Card */}
            <group rotation={[-0.20, -0.05, -0.08]}>
              <mesh position={[0, -0.098, 0]} material={nhBlazerMat}>
                <cylinderGeometry args={[0.031, 0.026, 0.195, 18]} />
              </mesh>
              {/* Forearm bends smoothly without protruding elbow bulb */}
              <group position={[0, -0.196, 0]}>
                <group ref={nhRightForearmRef} rotation={[-0.78, 0.28, -0.32]}>
                  <mesh position={[0, -0.002, 0]} material={nhBlazerMat}>
                    <capsuleGeometry args={[0.024, 0.010, 8, 14]} />
                  </mesh>
                  <mesh position={[0, -0.072, 0]} material={nhBlazerMat}>
                    <cylinderGeometry args={[0.025, 0.020, 0.145, 18]} />
                  </mesh>
                  {/* White Shirt Cuff */}
                  <mesh position={[0, -0.146, 0]} material={nhShirtMat}>
                    <cylinderGeometry args={[0.022, 0.022, 0.016, 16]} />
                  </mesh>
                  {/* Sculpted Hand touching Cue Card Folder */}
                  <group ref={nhRightWristRef} position={[0, -0.158, 0]}>
                    <VietnameseHand
                      position={[0, 0, 0]}
                      rotation={[0, 0, -0.05]}
                      scale={0.92}
                      skinMat={nhSkinMat}
                      isLeft={false}
                      mode={isDeskStanding ? "rest" : "card"}
                    />
                  </group>
                </group>
              </group>
            </group>
          </group>
        </group>

        {/* Tailored Dark Obsidian Trousers / Waist (Under jacket skirt, Hips Y = 0.74m to 0.86m) */}
        <mesh position={[0, 0.79, 0]} geometry={nhPelvisGeom}>
          <meshStandardMaterial color="#0f172a" roughness={0.85} />
        </mesh>

        {/* Left & Right Walking Legs (Golden Ratio: Sole rests flush at Y=0.00m local, NO stilts!) */}
        <group ref={nhLeftLegRef} position={[-0.064, 0.74, 0]}>
          <mesh position={[0, -0.17, 0]}>
            <cylinderGeometry args={[0.050, 0.041, 0.34, 20]} />
            <meshStandardMaterial color="#0f172a" roughness={0.85} />
          </mesh>
          <group ref={nhLeftKneeRef} position={[0, -0.34, 0]}>
            <mesh position={[0, -0.17, 0]}>
              <cylinderGeometry args={[0.041, 0.032, 0.34, 20]} />
              <meshStandardMaterial color="#0f172a" roughness={0.85} />
            </mesh>
            {/* Leather Dress Oxford Shoe (Sole flush at Y = 0.00m local) */}
            <mesh position={[0, -0.36, 0.03]}>
              <boxGeometry args={[0.052, 0.040, 0.145]} />
              <meshStandardMaterial color="#020617" roughness={0.25} metalness={0.35} />
            </mesh>
          </group>
        </group>
        <group ref={nhRightLegRef} position={[0.064, 0.74, 0]}>
          <mesh position={[0, -0.17, 0]}>
            <cylinderGeometry args={[0.050, 0.041, 0.34, 20]} />
            <meshStandardMaterial color="#0f172a" roughness={0.85} />
          </mesh>
          <group ref={nhRightKneeRef} position={[0, -0.34, 0]}>
            <mesh position={[0, -0.17, 0]}>
              <cylinderGeometry args={[0.041, 0.032, 0.34, 20]} />
              <meshStandardMaterial color="#0f172a" roughness={0.85} />
            </mesh>
            {/* Leather Dress Oxford Shoe (Sole flush at Y = 0.00m local) */}
            <mesh position={[0, -0.36, 0.03]}>
              <boxGeometry args={[0.052, 0.040, 0.145]} />
              <meshStandardMaterial color="#020617" roughness={0.25} metalness={0.35} />
            </mesh>
          </group>
        </group>
      </group>
    </group>
  );
}

/**
 * Calculates exact physical stair tread elevation for the contestant entrance walkway:
 * - Top Plinth (Z >= 11.90m): Y = 1.84m (Door arch landing)
 * - Upper Flight (6 steps, 10.70m <= Z < 11.90m): Y descends from 1.84m to 0.92m across discrete treads
 * - Mid-Stairs Landing / Bục Giữa (9.70m <= Z < 10.70m): Y = 0.92m (Flat stage landing)
 * - Lower Flight (6 steps, 8.50m <= Z < 9.70m): Y descends from 0.90m to 0.22m across discrete treads
 * - Dais Floor (Z < 8.50m): Y = 0.22m (Flat studio floor - eliminates mid-air floating!)
 */
export function getGrandstandStairY(z: number): number {
  if (z >= 11.90) return 1.84;
  if (z < 8.50) return 0.22;
  if (z >= 9.70 && z <= 10.70) return 0.92;

  // Upper flight (6 steps descending from Z=11.90 to 10.70, step depth 0.20m)
  if (z > 10.70) {
    const upperTreads = [
      { zMax: 11.90, zMin: 11.70, yTop: 1.84, yBottom: 1.687 },
      { zMax: 11.70, zMin: 11.50, yTop: 1.687, yBottom: 1.533 },
      { zMax: 11.50, zMin: 11.30, yTop: 1.533, yBottom: 1.380 },
      { zMax: 11.30, zMin: 11.10, yTop: 1.380, yBottom: 1.227 },
      { zMax: 11.10, zMin: 10.90, yTop: 1.227, yBottom: 1.073 },
      { zMax: 10.90, zMin: 10.70, yTop: 1.073, yBottom: 0.920 },
    ];
    for (const step of upperTreads) {
      if (z >= step.zMin && z <= step.zMax) {
        const u = (step.zMax - z) / (step.zMax - step.zMin);
        if (u < 0.60) {
          return step.yTop;
        } else {
          const stepDownP = (u - 0.60) / 0.40;
          const easeDown = stepDownP * stepDownP * (3 - 2 * stepDownP);
          return THREE.MathUtils.lerp(step.yTop, step.yBottom, easeDown);
        }
      }
    }
    return 1.073;
  }

  // Lower flight (6 steps descending from Z=9.70 to 8.50, step depth 0.20m)
  const lowerTreads = [
    { zMax: 9.70, zMin: 9.50, yTop: 0.90, yBottom: 0.750 },
    { zMax: 9.50, zMin: 9.30, yTop: 0.750, yBottom: 0.600 },
    { zMax: 9.30, zMin: 9.10, yTop: 0.600, yBottom: 0.450 },
    { zMax: 9.10, zMin: 8.90, yTop: 0.450, yBottom: 0.300 },
    { zMax: 8.90, zMin: 8.70, yTop: 0.300, yBottom: 0.220 },
    { zMax: 8.70, zMin: 8.50, yTop: 0.220, yBottom: 0.220 },
  ];
  for (const step of lowerTreads) {
    if (z >= step.zMin && z <= step.zMax) {
      const u = (step.zMax - z) / (step.zMax - step.zMin);
      if (u < 0.60) {
        return step.yTop;
      } else {
        const stepDownP = (u - 0.60) / 0.40;
        const easeDown = stepDownP * stepDownP * (3 - 2 * stepDownP);
        return THREE.MathUtils.lerp(step.yTop, step.yBottom, easeDown);
      }
    }
  }

  return 0.22;
}

/**
 * Evaluates the full continuous 3D trajectory, velocity-aligned rotY, synchronized walkPhase,
 * and bounce for a walking contestant during the entrance sequence.
 */
function normalizeAnglePi(a: number): number {
  let out = a % (2 * Math.PI);
  if (out > Math.PI) out -= 2 * Math.PI;
  if (out < -Math.PI) out += 2 * Math.PI;
  return out;
}

/**
 * Evaluates C1-smooth collision-free 3D entrance trajectory for a contestant from grandstand portal arch
 * -> staircases -> outer Stage Left wing (past Seat 0) -> rear corridor (R = 7.52m, behind all podiums)
 * -> assigned desk standing position.
 */
export function evaluateContestantEntranceTrajectory(
  t: number,
  seatId: number,
  targetCfg: { pos: [number, number, number]; rotY: number },
  firstPhi: number = 0.38,
  totalSeats?: number
) {
  const deskRotY = targetCfg ? targetCfg.rotY : 0;
  const deskX = targetCfg ? targetCfg.pos[0] - Math.sin(deskRotY) * 0.42 : -3.0;
  const deskY = targetCfg ? targetCfg.pos[1] : 0.22;
  const deskZ = targetCfg ? targetCfg.pos[2] - Math.cos(deskRotY) * 0.42 : -3.5;

  const deskRelX = deskX;
  const deskRelZ = deskZ - STAGE_CENTER_Z;
  const deskPolarR = Math.hypot(deskRelX, deskRelZ) || DESK_STAND_RADIUS;
  const targetPhi = Math.atan2(-deskRelZ, -deskRelX);

  const timing = totalSeats != null ? getEntranceSeatTiming(seatId, totalSeats) : null;
  const resolvedFirstPhi = timing
    ? timing.firstPhi
    : seatId === 0
      ? targetPhi
      : Math.min(firstPhi, targetPhi - 0.1);

  const corridorRadius = timing ? timing.corridorRadius : ENTRANCE_CORRIDOR_RADIUS;
  const entryPhi = timing ? timing.entryPhi : resolvedFirstPhi - ENTRANCE_WING_OFFSET_RAD;
  const deltaPhi = Math.max(0.05, targetPhi - entryPhi);

  const entryAisleX = -corridorRadius * Math.cos(entryPhi);
  const entryAisleZ = STAGE_CENTER_Z - corridorRadius * Math.sin(entryPhi);

  const chordA = Math.hypot(entryAisleX - 0.0, entryAisleZ - 6.2);
  const arcLenA = timing ? timing.arcLenA : chordA * 1.12;
  const arcLenB = corridorRadius * deltaPhi;
  const splitU = timing
    ? timing.splitU
    : Math.min(0.88, Math.max(0.18, arcLenA / (arcLenA + arcLenB)));
  const floorDurationSec = timing
    ? timing.floorDurationSec
    : +Math.min(8.4, Math.max(3.6, (arcLenA + arcLenB) / 2.45)).toFixed(2);
  const arrivalSec = timing ? timing.arrivalSec : +(ENTRANCE_STAIRS_END_SEC + floorDurationSec).toFixed(2);
  const bowEndSec = timing ? timing.bowEndSec : +(arrivalSec + ENTRANCE_DESK_BOW_SEC).toFixed(2);

  // Door side selection for contestants: Left/Right illuminated wing waiting bays clear of the wide portal
  const isDoorLeft = seatId % 2 === 0;
  const queueIdx = Math.floor(seatId / 2);
  const queueSpreadX = queueIdx * 0.20;
  const doorX = isDoorLeft ? (2.95 + queueSpreadX) : (-2.95 - queueSpreadX);
  const doorZ = 12.95 + queueIdx * 0.42;

  const startX = doorX;
  const startY = 1.84;
  const startZ = doorZ;

  const initialDoorRotY = isDoorLeft ? Math.PI - 0.35 : Math.PI + 0.35;

  let curX = startX;
  let curY = startY;
  let curZ = startZ;
  let curRotY = initialDoorRotY;
  let walkingNow = true;
  let curGesture: "none" | "wave" | "fist_pump" | "heart" | "open_arms" | "desk_bow" = "none";
  let curGestureProg = 0;
  let vel = 0;

  if (t < 0) {
    // Phase 0: Visible waiting cleanly in Left/Right illuminated wing gallery bays before stepping into portal
    curX = startX;
    curY = startY;
    curZ = startZ;
    curRotY = initialDoorRotY;
    walkingNow = false;
    curGesture = "none";
    curGestureProg = 0;
    vel = 0;
  } else if (t < 0.65) {
    const p = t / 0.65;
    const smoothP = p * p * (3 - 2 * p);
    curX = THREE.MathUtils.lerp(startX, 0, smoothP);
    curY = startY;
    curZ = THREE.MathUtils.lerp(startZ, 11.9, smoothP);
    curRotY = THREE.MathUtils.lerp(initialDoorRotY, Math.PI, smoothP);
    const dpDt = (6 * p * (1 - p)) / 0.65;
    vel = Math.hypot(-startX, 11.9 - startZ) * dpDt;
  } else if (t < 1.8) {
    // Phase 2 (0.65 -> 1.8s): Walks down upper stairs (1.15s) to Bục Giữa (Z = 10.20m, Y = 0.92m)
    const p = (t - 0.65) / 1.15;
    curX = 0;
    curZ = THREE.MathUtils.lerp(11.9, 10.2, p);
    curY = getGrandstandStairY(curZ);
    curRotY = Math.PI;
    vel = (11.9 - 10.2) / 1.15;
  } else if (t < 3.0) {
    // Phase 3 (1.8 -> 3.0s): Stands firmly on Bục Giữa & performs signature gesture (1.2s)
    curX = 0;
    curY = 0.92;
    curZ = 10.2;
    curRotY = Math.PI;
    walkingNow = false;
    const signatureGestures: Array<"wave" | "fist_pump" | "heart" | "open_arms"> = [
      "wave",
      "fist_pump",
      "heart",
      "wave",
    ];
    curGesture = signatureGestures[seatId % signatureGestures.length];
    curGestureProg = Math.max(0, Math.min(1.0, (t - 1.8) / 1.2));
    vel = 0;
  } else if (t < ENTRANCE_STAIRS_END_SEC) {
    // Phase 4 (3.0 -> 4.0s): Walks down lower stairs to dais floor [0, 0.22, 6.20]
    const p = (t - 3.0) / 1.0;
    curX = 0;
    curZ = THREE.MathUtils.lerp(10.2, 6.2, p);
    curY = getGrandstandStairY(curZ);
    curRotY = Math.PI;
    vel = (10.2 - 6.2) / 1.0;
  } else if (t < arrivalSec) {
    // Phase 5 (4.0s -> arrivalSec): Collision-free 2-segment C1 spline
    // Segment A (u < splitU): Cubic Hermite sweeping from [0, 6.20] around Seat 0 outer wing into (corridorRadius, entryPhi)
    // Segment B (u >= splitU): Rear corridor arc along R = 7.52m behind seated podiums, easing inward behind assigned seat
    const u = Math.max(0, Math.min(1.0, (t - ENTRANCE_STAIRS_END_SEC) / floorDurationSec));

    let posX = 0;
    let posZ = 6.2;
    let duDx = 0;
    let duDz = -1;

    // Exact tangent magnitude at segment boundary so Segment A & Segment B velocities match C1 continuously
    const arcSpeedU = arcLenB / (1 - splitU);
    const dirEntryX = Math.sin(entryPhi);
    const dirEntryZ = -Math.cos(entryPhi);

    if (u < splitU) {
      const sA = u / splitU;
      const s2 = sA * sA;
      const s3 = s2 * sA;

      const h00 = 2 * s3 - 3 * s2 + 1;
      const h10 = s3 - 2 * s2 + sA;
      const h01 = -2 * s3 + 3 * s2;
      const h11 = s3 - s2;

      const dh00 = 6 * s2 - 6 * sA;
      const dh10 = 3 * s2 - 4 * sA + 1;
      const dh01 = -6 * s2 + 6 * sA;
      const dh11 = 3 * s2 - 2 * sA;

      const m0Mag = arcLenA;
      const m1Mag = splitU * arcSpeedU;

      const m0x = 0.0;
      const m0z = -m0Mag;
      const m1x = dirEntryX * m1Mag;
      const m1z = dirEntryZ * m1Mag;

      posX = h00 * 0.0 + h10 * m0x + h01 * entryAisleX + h11 * m1x;
      posZ = h00 * 6.2 + h10 * m0z + h01 * entryAisleZ + h11 * m1z;

      const dsDx = dh00 * 0.0 + dh10 * m0x + dh01 * entryAisleX + dh11 * m1x;
      const dsDz = dh00 * 6.2 + dh10 * m0z + dh01 * entryAisleZ + dh11 * m1z;
      duDx = dsDx / splitU;
      duDz = dsDz / splitU;
    } else {
      const v = Math.max(0, Math.min(1.0, (u - splitU) / (1 - splitU)));
      const phi = entryPhi + deltaPhi * v;

      // Keep strictly at outer corridor radius (7.52m) while passing behind earlier seats;
      // tuck smoothly inward to deskPolarR (~7.07m) only over final <= 0.145 rad behind own podium.
      const tuckSpanPhi = Math.min(0.145, deltaPhi * 0.62);
      const tuckStartV = 1.0 - tuckSpanPhi / deltaPhi;
      let r = corridorRadius;
      let drDv = 0;
      if (v > tuckStartV) {
        const w = Math.max(0, Math.min(1.0, (v - tuckStartV) / Math.max(1e-5, 1.0 - tuckStartV)));
        const sw = w * w * (3 - 2 * w);
        const dswDw = 6 * w * (1 - w);
        r = corridorRadius - (corridorRadius - deskPolarR) * sw;
        drDv = (-(corridorRadius - deskPolarR) * dswDw) / Math.max(1e-5, 1.0 - tuckStartV);
      }

      const cosPhi = Math.cos(phi);
      const sinPhi = Math.sin(phi);
      posX = -r * cosPhi;
      posZ = STAGE_CENTER_Z - r * sinPhi;

      const dvDx = -drDv * cosPhi + r * deltaPhi * sinPhi;
      const dvDz = -drDv * sinPhi - r * deltaPhi * cosPhi;
      duDx = dvDx / (1 - splitU);
      duDz = dvDz / (1 - splitU);
    }

    vel = Math.hypot(duDx, duDz) / floorDurationSec;
    curX = posX;
    curY = 0.22;
    curZ = posZ;

    // Continuous velocity-aligned heading, gradually turning into deskRotY over final ~1.95s
    // so rotational rate stays well below 5.0 deg / 0.05s step everywhere.
    const rawMoveAngle = Math.atan2(duDx, duDz);
    const moveAngle = rawMoveAngle < 0 ? rawMoveAngle + 2 * Math.PI : rawMoveAngle;
    const rawEntryAngle = Math.atan2(dirEntryX, dirEntryZ);
    const entryAngle = rawEntryAngle < 0 ? rawEntryAngle + 2 * Math.PI : rawEntryAngle;

    let baseHeading = moveAngle;
    if (u < splitU) {
      // Smoothly pivot from stair exit heading (PI) into rear-corridor heading (entryAngle)
      // across Segment A, hitting exact C1 tangent alignment at u = splitU
      const pA = Math.max(0, Math.min(1.0, u / splitU));
      const smA = pA * pA * (3 - 2 * pA);
      baseHeading = Math.PI + normalizeAnglePi(entryAngle - Math.PI) * smA;
    }

    const turnWindowU = Math.min(0.55, 2.2 / floorDurationSec);
    const turnStartU = 1.0 - turnWindowU;
    let blendEase = 0;
    if (u > turnStartU) {
      const turnP = Math.max(0, Math.min(1.0, (u - turnStartU) / Math.max(1e-5, turnWindowU)));
      blendEase = turnP * turnP * (3 - 2 * turnP);
    }
    const diff = normalizeAnglePi(deskRotY - baseHeading);
    curRotY = baseHeading + diff * blendEase;
  } else {
    // Phase 6 (arrivalSec -> bowEndSec+): Arrived behind desk with greeting bow, then stays in desk posture
    curX = deskX;
    curY = deskY;
    curZ = deskZ;
    curRotY = deskRotY;
    walkingNow = false;
    if (t < bowEndSec) {
      curGesture = "desk_bow";
      curGestureProg = Math.max(0, Math.min(1.0, (t - arrivalSec) / ENTRANCE_DESK_BOW_SEC));
    } else {
      curGesture = "none";
      curGestureProg = 0;
    }
    vel = 0;
  }

  // Synchronize walking stride and vertical bounce to a single frequency (omega = 8.5 rad/s, natural pace):
  const walkPhase = walkingNow ? t * 8.5 : 0;
  const bounce = walkingNow ? Math.abs(Math.sin(walkPhase)) * 0.032 : 0;

  return {
    pos: [curX, curY + bounce, curZ] as [number, number, number],
    rawPos: [curX, curY, curZ] as [number, number, number],
    rotY: curRotY,
    walkingNow,
    gesture: curGesture,
    gestureProg: curGestureProg,
    bounce,
    walkPhase,
    vel,
    floorDurationSec,
    arrivalSec,
    bowEndSec,
  };
}

function SingleContestantEntranceWalkingFigure({
  seatId,
  seatStart,
  targetCfg,
  firstPhi = 0.38,
  totalSeats = 4,
  serverNow,
}: {
  seatId: number;
  seatStart: number;
  targetCfg: {
    seatId: number;
    pos: [number, number, number];
    rotY: number;
  };
  firstPhi?: number;
  totalSeats?: number;
  serverNow?: () => number;
}) {
  const figureRef = useRef<THREE.Group>(null);
  const [isWalking, setIsWalking] = useState(true);
  const [gesture, setGesture] = useState<"none" | "wave" | "fist_pump" | "heart" | "open_arms" | "desk_bow">("none");
  const lastWalkingRef = useRef(true);
  const lastGestureRef = useRef<"none" | "wave" | "fist_pump" | "heart" | "open_arms" | "desk_bow">("none");
  const gestureProgressRef = useRef<number>(0);
  const walkPhaseRef = useRef<number>(0);

  const getNow = serverNow || (() => Date.now());

  useFrame(() => {
    const g = figureRef.current;
    if (!g) return;

    const now = getNow();
    const t = (now - seatStart) / 1000;

    const traj = evaluateContestantEntranceTrajectory(t, seatId, targetCfg, firstPhi, totalSeats);

    if (traj.walkingNow !== lastWalkingRef.current) {
      lastWalkingRef.current = traj.walkingNow;
      setIsWalking(traj.walkingNow);
    }
    if (traj.gesture !== lastGestureRef.current) {
      lastGestureRef.current = traj.gesture;
      setGesture(traj.gesture);
    }
    gestureProgressRef.current = traj.gestureProg;
    walkPhaseRef.current = traj.walkPhase;

    // Visible while waiting behind doorway arch, descending stairs, and bowing; handoff to ContestantPodium upon bow completion
    const isBowFinished = traj.bowEndSec > 0 && t >= traj.bowEndSec;
    g.visible = !isBowFinished;
    g.position.set(traj.pos[0], traj.pos[1], traj.pos[2]);
    g.rotation.y = traj.rotY;
  });

  // Legacy figure placeholder: ContestantFigure is now exclusively rendered by PersistentContestantEntity
  return <group ref={figureRef} />;
}

export function ContestantEntranceWalkingFigures({
  state,
  contestantConfigs,
  serverNow,
}: {
  state: OlympiaState;
  contestantConfigs: Array<{
    seatId: number;
    pos: [number, number, number];
    rotY: number;
  }>;
  serverNow?: () => number;
}) {
  const hasEntranceCompleted = Boolean(state?.entranceCompleted);
  // Unmounted once entrance is fully completed and Podiums takes over static rendering
  if (hasEntranceCompleted) return null;

  const entrance = state?.entranceState;
  const getNow = serverNow || (() => Date.now());
  const now = getNow();
  const totalSeats = contestantConfigs.length;

  // Render all active contestants: waiting behind doorway arch before their turn,
  // walking down stairs during their turn, or standing at their desk after arrival
  const allFigures: Array<{
    seatId: number;
    seatStart: number;
    targetCfg: { seatId: number; pos: [number, number, number]; rotY: number };
  }> = [];

  for (let i = 0; i < totalSeats; i++) {
    const isWalkActive = Boolean(entrance && entrance.active);
    const seatStart = !isWalkActive
      ? now + 1000000000
      : (resolveEntranceSeatStartMs(entrance, i, totalSeats) ?? (now + 1000000000));

    allFigures.push({
      seatId: i,
      seatStart,
      targetCfg: {
        ...contestantConfigs[i],
        // Match ContestantPodium world position which is shifted by +0.22m in X
        pos: [+(contestantConfigs[i].pos[0] + 0.22).toFixed(3), contestantConfigs[i].pos[1], contestantConfigs[i].pos[2]],
      },
    });
  }

  const firstCfg = contestantConfigs[0];
  const firstPhi = firstCfg?.rotY != null
    ? (Math.PI / 2 - firstCfg.rotY)
    : 0.38;

  return (
    <group>
      {allFigures.map((fig) => (
        <SingleContestantEntranceWalkingFigure
          key={fig.seatId}
          seatId={fig.seatId}
          seatStart={fig.seatStart}
          targetCfg={fig.targetCfg}
          firstPhi={firstPhi}
          totalSeats={totalSeats}
          serverNow={serverNow}
        />
      ))}
    </group>
  );
}

/**
 * Creates the high-resolution golden Olympia laurel wreath canvas decal for the stage floor.
 */
function createStageLaurelWreathCanvas(): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = 1024;
  canvas.height = 1024;
  const ctx = canvas.getContext("2d");
  if (!ctx) return canvas;

  ctx.clearRect(0, 0, 1024, 1024);
  const cx = 512;
  const cy = 512;

  // Outer glowing aura
  const auraGrad = ctx.createRadialGradient(cx, cy, 300, cx, cy, 490);
  auraGrad.addColorStop(0, "rgba(255, 215, 0, 0.22)");
  auraGrad.addColorStop(0.5, "rgba(245, 158, 11, 0.10)");
  auraGrad.addColorStop(1, "rgba(245, 158, 11, 0)");
  ctx.fillStyle = auraGrad;
  ctx.beginPath();
  ctx.arc(cx, cy, 490, 0, Math.PI * 2);
  ctx.fill();

  const radius = 350;
  const numLeaves = 14;

  const drawLeaf = (x: number, y: number, angle: number, size: number) => {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);

    const leafGrad = ctx.createLinearGradient(0, -size * 0.4, 0, size * 0.4);
    leafGrad.addColorStop(0, "#fffbeb");
    leafGrad.addColorStop(0.3, "#fef08a");
    leafGrad.addColorStop(0.7, "#f59e0b");
    leafGrad.addColorStop(1, "#b45309");

    ctx.fillStyle = leafGrad;
    ctx.shadowColor = "rgba(245, 158, 11, 0.8)";
    ctx.shadowBlur = 10;

    ctx.beginPath();
    ctx.moveTo(0, -size * 0.5);
    ctx.bezierCurveTo(size * 0.4, -size * 0.2, size * 0.35, size * 0.3, 0, size * 0.5);
    ctx.bezierCurveTo(-size * 0.35, size * 0.3, -size * 0.4, -size * 0.2, 0, -size * 0.5);
    ctx.fill();

    // Central vein
    ctx.strokeStyle = "rgba(255, 255, 255, 0.65)";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(0, -size * 0.4);
    ctx.lineTo(0, size * 0.4);
    ctx.stroke();

    ctx.restore();
  };

  // Draw Laurel Leaves on both sides
  for (let i = 0; i < numLeaves; i++) {
    const t = i / (numLeaves - 1);
    // Left branch
    const leftPhi = Math.PI * 0.65 + t * Math.PI * 0.85;
    const lx = cx + Math.cos(leftPhi) * (radius - Math.sin(t * Math.PI) * 20);
    const ly = cy + Math.sin(leftPhi) * (radius * 0.88);
    drawLeaf(lx, ly, leftPhi + Math.PI / 2 + 0.2, 54);

    // Right branch
    const rightPhi = Math.PI * 0.35 - t * Math.PI * 0.85;
    const rx = cx + Math.cos(rightPhi) * (radius - Math.sin(t * Math.PI) * 20);
    const ry = cy + Math.sin(rightPhi) * (radius * 0.88);
    drawLeaf(rx, ry, rightPhi - Math.PI / 2 - 0.2, 54);
  }

  // Stems
  ctx.strokeStyle = "#d97706";
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.arc(cx, cy, radius * 0.85, Math.PI * 0.65, Math.PI * 1.5);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(cx, cy, radius * 0.85, -Math.PI * 0.5, Math.PI * 0.35);
  ctx.stroke();

  // Central base ribbon
  ctx.fillStyle = "#f59e0b";
  ctx.beginPath();
  ctx.arc(cx, cy + radius * 0.85, 20, 0, Math.PI * 2);
  ctx.fill();

  return canvas;
}

/**
 * VeDichCenterPodium:
 * Standing console / podium for contestant in Round 4 (Về Đích),
 * placed proudly in the center of the illuminated circular stage.
 * Features:
 * - Weighted chrome architectural pedestal base.
 * - Sleek white/silver vertical column with glowing Olympia red contour line.
 * - Angled top console with buzzer button and control surface.
 * - Gooseneck broadcast microphone.
 */
/**
 * VeDichCenterPodium:
 * Standing console / podium for contestant in Round 4 (Về Đích),
 * placed proudly in the center of the illuminated circular stage.
 * Dynamic broadcast lighting:
 * - When stage is RED (active answering / buzz / steal): illuminates in intense crimson red.
 * - When stage is BLUE (choosing package / reviewing / idle): illuminates in official cyan/blue.
 * Features:
 * - Weighted chrome architectural pedestal base.
 * - Sleek white/silver vertical column with dynamic glowing LED contour line.
 * - Angled top console with buzzer button and control surface.
 * - Gooseneck broadcast microphone.
 */
export const VEDICH_STAND_POS: [number, number, number] = [-0.20, 0.188, -0.25];
// Direction from VEDICH_STAND_POS [-0.20, -0.25] directly toward the Stage Right 16:9 LED Question Screen [6.65, 3.25, -2.10]
export const VEDICH_SCREEN_FACE_ROT_Y = Math.atan2(6.65 - VEDICH_STAND_POS[0], -2.10 - VEDICH_STAND_POS[2]);
// Podium positioned 0.42m directly in front of the contestant along the same screen-facing axis
export const VEDICH_PODIUM_WORLD_POS: [number, number, number] = [
  +(VEDICH_STAND_POS[0] + Math.sin(VEDICH_SCREEN_FACE_ROT_Y) * 0.42).toFixed(3),
  0.188,
  +(VEDICH_STAND_POS[2] + Math.cos(VEDICH_SCREEN_FACE_ROT_Y) * 0.42).toFixed(3),
];

function VeDichCenterPodium({ isRed = false }: { isRed?: boolean }) {
  const accentColor = isRed ? "#88081a" : "#1d4ed8";
  const glowIntensity = isRed ? 1.4 : 0.8;
  const buttonColor = isRed ? "#991b1b" : "#38bdf8";

  // Local offset inside CenterFloorStage (world [0, 0.188, -0.5]) so podium sits cleanly 0.42m in front of contestant facing 16:9 Screen
  const localX = VEDICH_PODIUM_WORLD_POS[0];
  const localZ = +(VEDICH_PODIUM_WORLD_POS[2] - STAGE_CENTER_Z).toFixed(3);

  return (
    <group position={[localX, 0, localZ]} rotation={[0, VEDICH_SCREEN_FACE_ROT_Y, 0]}>
      {/* 1. Heavy Satin Obsidian/Navy Base Rim (Y = 0.015) */}
      <mesh position={[0, 0.015, 0]}>
        <cylinderGeometry args={[0.26, 0.30, 0.030, 32]} />
        <meshStandardMaterial color="#0a1224" metalness={0.9} roughness={0.15} />
      </mesh>
      {/* 2. Inner Dynamic Accent Ring on Base (Red / Cyan based on stage state) */}
      <mesh position={[0, 0.032, 0]}>
        <cylinderGeometry args={[0.22, 0.22, 0.006, 32]} />
        <meshStandardMaterial color={accentColor} emissive={accentColor} emissiveIntensity={0.6 * glowIntensity} />
      </mesh>

      {/* 3. Sleek Architectural Column */}
      <mesh position={[0, 0.46, 0]}>
        <cylinderGeometry args={[0.075, 0.11, 0.86, 24]} />
        <meshStandardMaterial color="#f8fafc" roughness={0.3} metalness={0.2} />
      </mesh>
      {/* Front Glowing Dynamic LED Ribbon along column (facing +Z toward LED Screen / CAM 17) */}
      <mesh position={[0, 0.46, 0.088]}>
        <boxGeometry args={[0.024, 0.82, 0.008]} />
        <meshStandardMaterial color={accentColor} emissive={accentColor} emissiveIntensity={1.2 * glowIntensity} />
      </mesh>

      {/* 4. Console Neck Joint */}
      <mesh position={[0, 0.90, 0]}>
        <cylinderGeometry args={[0.09, 0.075, 0.04, 20]} />
        <meshStandardMaterial color="#1e293b" roughness={0.4} />
      </mesh>

      {/* 5. Angled Top Console tilted 16° toward contestant standing at -Z */}
      <group position={[0, 0.93, 0.02]} rotation={[-0.28, 0, 0]}>
        {/* Main console body */}
        <mesh position={[0, 0, 0]}>
          <boxGeometry args={[0.34, 0.035, 0.24]} />
          <meshStandardMaterial color="#ffffff" roughness={0.25} />
        </mesh>
        {/* Charcoal Upper Bezel */}
        <mesh position={[0, 0.020, 0]}>
          <boxGeometry args={[0.30, 0.006, 0.20]} />
          <meshStandardMaterial color="#0f172a" roughness={0.5} />
        </mesh>
        {/* Dynamic Glowing Perimeter Trim */}
        <mesh position={[0, 0.018, 0.11]}>
          <boxGeometry args={[0.32, 0.008, 0.006]} />
          <meshStandardMaterial color={accentColor} emissive={accentColor} emissiveIntensity={1.5 * glowIntensity} />
        </mesh>

        {/* Central Buzzer Button */}
        <mesh position={[0, 0.026, -0.04]}>
          <cylinderGeometry args={[0.035, 0.038, 0.014, 20]} />
          <meshStandardMaterial color={buttonColor} emissive={buttonColor} emissiveIntensity={0.8 * glowIntensity} roughness={0.3} />
        </mesh>
        {/* Buzzer Chrome Ring */}
        <mesh position={[0, 0.024, -0.04]}>
          <torusGeometry args={[0.042, 0.004, 8, 20]} />
          <meshStandardMaterial color="#e2e8f0" metalness={0.9} roughness={0.1} />
        </mesh>

        {/* Gooseneck Microphone stem leaning toward contestant (-Z) */}
        <mesh position={[-0.10, 0.08, -0.04]} rotation={[-0.36, 0.15, 0]}>
          <cylinderGeometry args={[0.004, 0.004, 0.14, 10]} />
          <meshStandardMaterial color="#334155" metalness={0.9} roughness={0.2} />
        </mesh>
        {/* Microphone capsule */}
        <mesh position={[-0.08, 0.145, -0.08]} rotation={[-0.36, 0.15, 0]}>
          <capsuleGeometry args={[0.009, 0.025, 6, 10]} />
          <meshStandardMaterial color="#1e293b" roughness={0.4} />
        </mesh>
      </group>
    </group>
  );
}

/**
 * VeDichWalkingContestant:
 * Animates the active contestant in Round 4 (Về Đích) walking smoothly from their home
 * desk podium along the curved studio floor to the center stage podium (over ~3.8s).
 * - During active question play / thinking: stands proudly at the center podium.
 * - When their turn finishes (seatDone): walks smoothly back to their home desk.
 * - All other 3 contestants remain permanently standing at their own desks!
 */
/**
 * Evaluates collision-free 3D walk trajectory for Về Đích contestant between assigned home desk
 * and VeDichCenterPodium ([0, 0.188, -0.90]), routing via the rear corridor (R = 7.52m) past the
 * nearest unobstructed arc end (Seat 0 downstage wing or Seat N-1 upstage wing) without intersecting any podium.
 */
export function evaluateVeDichWalkTrajectory(
  walkProgress: number,
  seatId: number,
  homePos: [number, number, number],
  homeRotY: number,
  totalSeats: number = 4,
  isReturning: boolean = false
) {
  const u = Math.max(0, Math.min(1.0, walkProgress));
  const targetCenterPos: [number, number, number] = VEDICH_STAND_POS;

  const deskX = homePos[0] - Math.sin(homeRotY) * 0.42;
  const deskZ = homePos[2] - Math.cos(homeRotY) * 0.42;

  const deskRelX = deskX;
  const deskRelZ = deskZ - STAGE_CENTER_Z;
  const deskR = Math.hypot(deskRelX, deskRelZ) || DESK_STAND_RADIUS;
  const seatPhi = Math.atan2(-deskRelZ, -deskRelX);

  const arc = getSharedArcParams(totalSeats);
  const corridorRadius = ENTRANCE_CORRIDOR_RADIUS;
  const useLeftWing = seatId <= (totalSeats - 1) / 2;
  const exitPhi = useLeftWing
    ? arc.startPhi - ENTRANCE_WING_OFFSET_RAD
    : arc.endPhi + ENTRANCE_WING_OFFSET_RAD;

  // Waypoint just behind own desk into rear corridor, and wing exit point outside podium row
  const exitX = -corridorRadius * Math.cos(exitPhi);
  const exitZ = STAGE_CENTER_Z - corridorRadius * Math.sin(exitPhi);

  // Stage interior sweep control point well clear of podiums (R < 5.5m) and Laurel Vitrine ([1.8, 2.6])
  const sweepMidX = useLeftWing ? -3.4 : -1.55;
  const sweepMidZ = useLeftWing ? 1.85 : -3.95;

  let curX = deskX;
  let curY = 0.22;
  let curZ = deskZ;
  let dX = 0;
  let dZ = 1;

  if (u < 0.16) {
    // 1. Step cleanly backward from desk (deskR -> 7.52m) along radial normal
    const s = u / 0.16;
    const smoothS = s * s * (3 - 2 * s);
    const dSmooth = (6 * s * (1 - s)) / 0.16;
    const r = deskR + (corridorRadius - deskR) * smoothS;
    curX = -r * Math.cos(seatPhi);
    curZ = STAGE_CENTER_Z - r * Math.sin(seatPhi);
    const dr = (corridorRadius - deskR) * dSmooth;
    dX = -dr * Math.cos(seatPhi);
    dZ = -dr * Math.sin(seatPhi);
  } else if (u < 0.54) {
    // 2. Walk tangentially behind podiums in rear corridor (R = 7.52m) to nearest open wing
    const s = (u - 0.16) / 0.38;
    const smoothS = s * s * (3 - 2 * s);
    const dSmooth = (6 * s * (1 - s)) / 0.38;
    const phi = seatPhi + (exitPhi - seatPhi) * smoothS;
    curX = -corridorRadius * Math.cos(phi);
    curZ = STAGE_CENTER_Z - corridorRadius * Math.sin(phi);
    const dPhi = (exitPhi - seatPhi) * dSmooth;
    dX = corridorRadius * Math.sin(phi) * dPhi;
    dZ = -corridorRadius * Math.cos(phi) * dPhi;
  } else {
    // 3. Smooth quadratic sweep from unobstructed wing past interior floor to center podium [0, 0.188, -0.90]
    const s = (u - 0.54) / 0.46;
    const inv = 1 - s;
    curX = inv * inv * exitX + 2 * inv * s * sweepMidX + s * s * targetCenterPos[0];
    curY = 0.22 + (targetCenterPos[1] - 0.22) * s;
    curZ = inv * inv * exitZ + 2 * inv * s * sweepMidZ + s * s * targetCenterPos[2];
    dX = (2 * inv * (sweepMidX - exitX) + 2 * s * (targetCenterPos[0] - sweepMidX)) / 0.46;
    dZ = (2 * inv * (sweepMidZ - exitZ) + 2 * s * (targetCenterPos[2] - sweepMidZ)) / 0.46;
  }

  // Forward velocity direction along progression (reverse sign when returning from center to desk)
  const dirX = isReturning ? -dX : dX;
  const dirZ = isReturning ? -dZ : dZ;
  const dirMag = Math.hypot(dirX, dirZ);
  const walkAngle = dirMag > 1e-4 ? Math.atan2(dirX, dirZ) : isReturning ? homeRotY : 0;

  let rotY = walkAngle;
  if (isReturning) {
    if (u < 0.15) {
      const w = (0.15 - u) / 0.15;
      rotY = walkAngle + normalizeAnglePi(homeRotY - walkAngle) * w;
    } else if (u > 0.85) {
      const w = (u - 0.85) / 0.15;
      rotY = walkAngle + normalizeAnglePi(VEDICH_SCREEN_FACE_ROT_Y - walkAngle) * w;
    }
  } else {
    if (u < 0.15) {
      const w = (0.15 - u) / 0.15;
      rotY = walkAngle + normalizeAnglePi(homeRotY - walkAngle) * w;
    } else if (u > 0.85) {
      const w = (u - 0.85) / 0.15;
      rotY = walkAngle + normalizeAnglePi(VEDICH_SCREEN_FACE_ROT_Y - walkAngle) * w;
    }
  }

  return {
    rawPos: [curX, curY, curZ] as [number, number, number],
    rotY,
  };
}

export function VeDichWalkingContestant({
  seatId,
  homePos,
  homeRotY,
  state,
  serverNow,
  quality,
}: {
  seatId: number;
  homePos: [number, number, number];
  homeRotY: number;
  state?: OlympiaState | null;
  serverNow?: () => number;
  quality?: "HIGH" | "MEDIUM" | "LIGHT";
}) {
  const rootRef = useRef<THREE.Group>(null);
  const [isWalking, setIsWalking] = useState(false);

  // Track turn + high-level mode ("idle" | "onStage" | "seatDone") so sub-phase changes
  // (choosing -> packageReady -> thinking -> result -> stealing) NEVER restart the walk!
  const lastStateRef = useRef<{ turnIdx: number; mode: string; startedPerf: number }>({
    turnIdx: -1,
    mode: "idle",
    startedPerf: 0,
  });

  const targetCenterPos: [number, number, number] = VEDICH_STAND_POS;
  const totalSeats = Math.max(1, state?.seats?.length || 4);

  useFrame(() => {
    const vd = state?.veDich;
    const curTurn = vd?.turnIdx ?? 0;
    const curPhase = vd?.phase ?? "idle";
    const mode = curPhase === "seatDone" ? "seatDone" : vd?.onStage ? "onStage" : "idle";
    const perfNow = typeof performance !== "undefined" ? performance.now() : Date.now();

    if (curTurn !== lastStateRef.current.turnIdx || mode !== lastStateRef.current.mode) {
      lastStateRef.current = {
        turnIdx: curTurn,
        mode,
        startedPerf: perfNow,
      };
    }

    const elapsed = Math.max(0, perfNow - lastStateRef.current.startedPerf) / 1000;
    const DURATION = 4.5; // Smooth, realistic 4.5s walk from contestant desk to center dais

    let walkProgress = 1.0;
    let walkingNow = false;
    let isReturning = false;

    if (mode === "seatDone") {
      isReturning = true;
      if (elapsed < DURATION) {
        const raw = elapsed / DURATION;
        walkProgress = 1.0 - raw * raw * (3 - 2 * raw);
        walkingNow = true;
      } else {
        walkProgress = 0.0;
        walkingNow = false;
      }
    } else if (mode === "onStage") {
      if (elapsed < DURATION) {
        const raw = elapsed / DURATION;
        walkProgress = raw * raw * (3 - 2 * raw);
        walkingNow = true;
      } else {
        walkProgress = 1.0;
        walkingNow = false;
      }
    } else {
      walkProgress = 0.0;
      walkingNow = false;
    }

    if (isWalking !== walkingNow) {
      setIsWalking(walkingNow);
    }

    const { rawPos, rotY } = evaluateVeDichWalkTrajectory(
      walkProgress,
      seatId,
      homePos,
      homeRotY,
      totalSeats,
      isReturning
    );

    const bounce = walkingNow ? Math.abs(Math.sin(walkProgress * Math.PI * 28)) * 0.024 : 0;

    if (rootRef.current) {
      rootRef.current.position.set(rawPos[0], rawPos[1] + bounce, rawPos[2]);
      rootRef.current.rotation.y = rotY;
    }
  });

  // Legacy figure placeholder: ContestantFigure is now exclusively rendered by PersistentContestantEntity
  void quality;
  return <group ref={rootRef} position={targetCenterPos} />;
}

/**
 * CenterFloorStage:
 * Dedicated Interactive Central Stage for Olympia 26:
 * - Concentric polished chrome outer rim (R = 2.25m).
 * - Multi-ring LED broadcast strips with dynamic BLUE / RED stage color transitions.
 * - Ultra-gloss dark reflective center floor disc (R = 1.40m, #030712).
 * - Horizontal Golden Laurel Wreath Floor Decal (R = 1.15m):
 *   - Rounds 1-3 (Khởi Động, VCNV, Tăng Tốc): Stationary with subtle breathing aura.
 *   - Round 4 (Về Đích): Continuously rotating in real-time at 0.35 rad/s!
 * - Entry Animation Effect (Tia sáng / Radiant light rays expanding outward from center on room entry).
/**
 * Procedural Soft Glow & Volumetric Gradient Texture Helpers
 * Cached as singletons to ensure zero runtime GC overhead in 60fps frame loop
 */
/**
 * Procedural Optical Flare & Low Ground Reflection Texture Helpers
 * Cached as singletons to ensure zero runtime GC overhead in 60fps frame loop
 */
let _opticalFlareTex: THREE.CanvasTexture | null = null;
function getRealisticOpticalFlareTexture(): THREE.CanvasTexture {
  if (_opticalFlareTex) return _opticalFlareTex;
  if (typeof document === "undefined") return new THREE.CanvasTexture({} as any);
  const size = 512;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    const cx = size / 2;
    const cy = size / 2;
    // 1. Broad Optical Flare Multi-stop Radial Gradient (Pure White Core -> Fiery Amber -> Crimson Ruby -> Transparent)
    const radGrad = ctx.createRadialGradient(cx, cy, 0, cx, cy, cx);
    radGrad.addColorStop(0.00, "rgba(255, 255, 255, 1.0)");
    radGrad.addColorStop(0.12, "rgba(255, 245, 230, 0.98)");
    radGrad.addColorStop(0.25, "rgba(255, 80, 50, 0.95)");
    radGrad.addColorStop(0.42, "rgba(239, 68, 68, 0.82)");
    radGrad.addColorStop(0.65, "rgba(185, 28, 28, 0.42)");
    radGrad.addColorStop(0.85, "rgba(127, 29, 29, 0.12)");
    radGrad.addColorStop(1.00, "rgba(127, 29, 29, 0.0)");
    ctx.fillStyle = radGrad;
    ctx.fillRect(0, 0, size, size);

    // 2. Subtle Horizontal Anamorphic Lens Flare Streak (Smooth Gaussian in both X and Y)
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(1.0, 0.08); // Flatten vertically into a thin anamorphic streak
    const streakGrad = ctx.createRadialGradient(0, 0, 0, 0, 0, cx);
    streakGrad.addColorStop(0.0, "rgba(255, 255, 255, 0.95)");
    streakGrad.addColorStop(0.25, "rgba(255, 160, 120, 0.65)");
    streakGrad.addColorStop(0.60, "rgba(255, 60, 60, 0.25)");
    streakGrad.addColorStop(1.0, "rgba(255, 0, 0, 0.0)");
    ctx.fillStyle = streakGrad;
    ctx.beginPath();
    ctx.arc(0, 0, cx, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
  _opticalFlareTex = new THREE.CanvasTexture(canvas);
  _opticalFlareTex.wrapS = THREE.ClampToEdgeWrapping;
  _opticalFlareTex.wrapT = THREE.ClampToEdgeWrapping;
  return _opticalFlareTex;
}

let _lowGroundReflectionTex: THREE.CanvasTexture | null = null;
function getLowGroundReflectionTexture(): THREE.CanvasTexture {
  if (_lowGroundReflectionTex) return _lowGroundReflectionTex;
  if (typeof document === "undefined") return new THREE.CanvasTexture({} as any);
  const width = 128;
  const height = 128;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    const imgData = ctx.createImageData(width, height);
    const data = imgData.data;
    for (let y = 0; y < height; y++) {
      // v = 0 at bottom (floor contact), 1 at top (~0.50m)
      const v = (height - 1 - y) / (height - 1);
      // Fast exponential decay: Intense right above floor, decaying sharply to zero before top
      const vertAtten = Math.pow(Math.max(0, 1.0 - v), 2.8);
      for (let x = 0; x < width; x++) {
        const u = x / (width - 1);
        const dx = (u - 0.5) * 2.0;
        // Horizontal Cosine Bell Profile (Anti-flat, smooth feathered boundaries)
        const horizHaze = Math.max(0, Math.cos(dx * (Math.PI * 0.5)));
        const alphaVal = Math.round(255 * vertAtten * Math.pow(horizHaze, 1.8));
        const idx = (y * width + x) * 4;
        data[idx] = 255;
        data[idx + 1] = 235;
        data[idx + 2] = 230;
        data[idx + 3] = alphaVal;
      }
    }
    ctx.putImageData(imgData, 0, 0);
  }
  _lowGroundReflectionTex = new THREE.CanvasTexture(canvas);
  _lowGroundReflectionTex.wrapS = THREE.ClampToEdgeWrapping;
  _lowGroundReflectionTex.wrapT = THREE.ClampToEdgeWrapping;
  return _lowGroundReflectionTex;
}

// Backwards-compatibility alias
function getRealisticBeamTexture(): THREE.CanvasTexture {
  return getLowGroundReflectionTexture();
}

let _softRadialGlowTex: THREE.CanvasTexture | null = null;
function getSoftRadialGlowTexture(): THREE.CanvasTexture {
  if (_softRadialGlowTex) return _softRadialGlowTex;
  if (typeof document === "undefined") return new THREE.CanvasTexture({} as any);
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    const grad = ctx.createRadialGradient(128, 128, 0, 128, 128, 128);
    grad.addColorStop(0.0, "rgba(255, 255, 255, 1.0)");
    grad.addColorStop(0.20, "rgba(255, 255, 255, 0.90)");
    grad.addColorStop(0.48, "rgba(255, 255, 255, 0.38)");
    grad.addColorStop(0.75, "rgba(255, 255, 255, 0.10)");
    grad.addColorStop(1.0, "rgba(255, 255, 255, 0.0)");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 256, 256);
  }
  _softRadialGlowTex = new THREE.CanvasTexture(canvas);
  return _softRadialGlowTex;
}

/**
 * Dynamic 6-Second Tech Floor Graphic (Sân khấu công nghệ vòng tròn trung tâm - VTV3 Parity):
 * - Multi-layer Organic Blending: Đa tầng năng lượng hòa quyện đan xen (Images 3-5).
 * - Core Cyan Disc pulses & breathes in scale and opacity with soft radial falloff.
 * - Staggered concentric ripple waves expand outward from center with soft alpha fading.
 * - 4 Quadrant Arcs modulate independent opacities (phase-shifted sines) and cross-fade cyan/sky-blue.
 */
function CenterTechFloorGraphic({
  introStartedAt,
  serverNow,
  isRed = false,
}: {
  introStartedAt: number | null;
  serverNow?: () => number;
  isRed?: boolean;
}) {
  const rootRef = useRef<THREE.Group>(null);
  const coreGroupRef = useRef<THREE.Group>(null);
  const corePulseRef = useRef<THREE.MeshBasicMaterial>(null);
  const centerWhiteMatRef = useRef<THREE.MeshBasicMaterial>(null);
  const primaryArcsRef = useRef<THREE.Group>(null);
  const secondaryArcsRef = useRef<THREE.Group>(null);
  const ripple1Ref = useRef<THREE.Mesh>(null);
  const ripple1MatRef = useRef<THREE.MeshBasicMaterial>(null);
  const ripple2Ref = useRef<THREE.Mesh>(null);
  const ripple2MatRef = useRef<THREE.MeshBasicMaterial>(null);

  const softGlowTex = useMemo(() => getSoftRadialGlowTexture(), []);

  useFrame((state) => {
    let targetOp = 0.0;
    if (introStartedAt != null) {
      const now = serverNow ? serverNow() : Date.now();
      const elapsedSec = (now - introStartedAt) / 1000;
      if (elapsedSec >= 3.0 && elapsedSec < 9.5) {
        // 3.0s - 9.5s (exact 6.5s duration): Tech graphic is prominently displayed (Images 3-5)
        targetOp = 1.0;
      } else if (elapsedSec >= 9.5 && elapsedSec < 10.3) {
        // 9.5s - 10.3s (0.8s): Fades to ambient as laurel returns
        const fadeT = (elapsedSec - 9.5) / 0.8;
        targetOp = 1.0 - fadeT * 0.6;
      } else if (elapsedSec >= 10.3) {
        targetOp = 0.4;
      }
    }

    if (rootRef.current) {
      rootRef.current.visible = targetOp > 0.001;
    }
    if (targetOp <= 0.001) return;

    const nowSec = serverNow ? serverNow() / 1000 : state.clock.getElapsedTime();
    const rotPrimary = (((nowSec * 0.65) % (Math.PI * 2)) + (Math.PI * 2)) % (Math.PI * 2);
    const rotSecondary = (((-nowSec * 0.42) % (Math.PI * 2)) + (Math.PI * 2)) % (Math.PI * 2);

    // 1. Nhấp nháy nhẹ (Electronic Shimmer / High-frequency LED glint)
    const shimmer = 0.88 + 0.12 * Math.sin(nowSec * 17.5) * Math.cos(nowSec * 6.5);

    // 2. Zoom & Co giãn hữu cơ (Organic Breathing Pulsation)
    const breathScale = 1.0 + 0.12 * Math.sin(nowSec * 2.3);
    const arcZoomScale = 1.0 + 0.06 * Math.sin(nowSec * 1.85);

    if (coreGroupRef.current) {
      coreGroupRef.current.scale.set(breathScale, breathScale, 1);
    }
    if (corePulseRef.current) {
      corePulseRef.current.opacity = (0.62 + 0.32 * Math.sin(nowSec * 2.5)) * shimmer * targetOp;
    }
    if (centerWhiteMatRef.current) {
      centerWhiteMatRef.current.opacity = (0.85 + 0.15 * Math.sin(nowSec * 3.0)) * shimmer * targetOp;
    }

    // 3. Sóng xung kích lan tỏa (Continuous Concentric Energy Ripples with soft fade)
    const wave1 = (nowSec * 0.45) % 1.0;
    const wave2 = (nowSec * 0.45 + 0.5) % 1.0;
    if (ripple1Ref.current) {
      const s1 = 0.40 + wave1 * 0.95;
      ripple1Ref.current.scale.set(s1, s1, 1);
    }
    if (ripple1MatRef.current) {
      ripple1MatRef.current.opacity = (1.0 - wave1) * 0.75 * shimmer * targetOp;
    }
    if (ripple2Ref.current) {
      const s2 = 0.40 + wave2 * 0.95;
      ripple2Ref.current.scale.set(s2, s2, 1);
    }
    if (ripple2MatRef.current) {
      ripple2MatRef.current.opacity = (1.0 - wave2) * 0.75 * shimmer * targetOp;
    }

    // 4. Giảm Opacity & Hòa quyện đan xen: 4 Cung phần tư lệch pha sin luân phiên mờ - tỏ
    if (primaryArcsRef.current) {
      primaryArcsRef.current.rotation.z = rotPrimary;
      primaryArcsRef.current.scale.set(arcZoomScale, arcZoomScale, 1);
      const children = primaryArcsRef.current.children;
      for (let i = 0; i < children.length; i++) {
        const mesh = children[i];
        if (mesh instanceof THREE.Mesh && mesh.material) {
          const arcPhase = nowSec * 2.0 + i * (Math.PI * 0.5);
          // Harmonic opacity modulation: Smooth cross-fade between arcs
          const arcOp = (0.25 + 0.68 * Math.pow(Math.sin(arcPhase), 2)) * shimmer * targetOp;
          (mesh.material as THREE.MeshBasicMaterial).opacity = Math.max(0.15, Math.min(0.96, arcOp));
        }
      }
    }

    // 5. Cung viền phụ ngoài counter-drifting
    if (secondaryArcsRef.current) {
      secondaryArcsRef.current.rotation.z = rotSecondary;
      const children = secondaryArcsRef.current.children;
      for (let i = 0; i < children.length; i++) {
        const mesh = children[i];
        if (mesh instanceof THREE.Mesh && mesh.material) {
          const arcPhase = -nowSec * 1.6 + i * (Math.PI * 0.66);
          const arcOp = (0.28 + 0.52 * Math.pow(Math.cos(arcPhase), 2)) * shimmer * targetOp;
          (mesh.material as THREE.MeshBasicMaterial).opacity = Math.max(0.12, Math.min(0.85, arcOp));
        }
      }
    }
  });

  return (
    <group ref={rootRef} rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.0048, 0]}>
      {/* ── 1. GLOWING CYAN CORE DISC WITH WHITE CENTER (Breathing Hologram - Broadcast Parity) ── */}
      <group ref={coreGroupRef} renderOrder={9.65}>
        <mesh renderOrder={9.65}>
          <circleGeometry args={[0.78, 64]} />
          <meshBasicMaterial
            ref={corePulseRef}
            map={softGlowTex}
            color={isRed ? "#88081a" : "#1d4ed8"}
            transparent
            opacity={0.88}
            blending={THREE.AdditiveBlending}
            depthWrite={false}
            polygonOffset
            polygonOffsetFactor={-2}
            polygonOffsetUnits={-2}
          />
        </mesh>
        <mesh renderOrder={9.68}>
          <circleGeometry args={[0.38, 48]} />
          <meshBasicMaterial
            ref={centerWhiteMatRef}
            map={softGlowTex}
            color={isRed ? "#ffe4e6" : "#e0f2fe"}
            transparent
            opacity={0.80}
            blending={THREE.AdditiveBlending}
            depthWrite={false}
            polygonOffset
            polygonOffsetFactor={-2}
            polygonOffsetUnits={-2}
          />
        </mesh>
      </group>

      {/* ── 2. 4 SYMMETRICAL QUADRANT ARCS (Multi-layer Organic Blending - Image 5 & 6 Parity) ── */}
      <group ref={primaryArcsRef}>
        {[0, 90, 180, 270].map((deg, idx) => (
          <mesh key={deg} rotation={[0, 0, (deg * Math.PI) / 180]} renderOrder={9.72}>
            <ringGeometry args={[0.88, 1.34, 48, 1, 0, (72 * Math.PI) / 180]} />
            <meshBasicMaterial
              color={isRed ? (idx % 2 === 0 ? "#991b1b" : "#b91c1c") : (idx % 2 === 0 ? "#1d4ed8" : "#2563eb")}
              transparent
              opacity={0.75}
              blending={THREE.AdditiveBlending}
              depthWrite={false}
              polygonOffset
              polygonOffsetFactor={-2}
              polygonOffsetUnits={-2}
              side={THREE.DoubleSide}
            />
          </mesh>
        ))}
      </group>

      {/* ── 3. SECONDARY COUNTER-ROTATING ACCENT ARCS ── */}
      <group ref={secondaryArcsRef}>
        {[45, 165, 285].map((deg) => (
          <mesh key={deg} rotation={[0, 0, (deg * Math.PI) / 180]} renderOrder={9.73}>
            <ringGeometry args={[1.50, 1.62, 36, 1, 0, (48 * Math.PI) / 180]} />
            <meshBasicMaterial
              color={isRed ? "#88081a" : "#2563eb"}
              transparent
              opacity={0.65}
              blending={THREE.AdditiveBlending}
              depthWrite={false}
              polygonOffset
              polygonOffsetFactor={-2}
              polygonOffsetUnits={-2}
              side={THREE.DoubleSide}
            />
          </mesh>
        ))}
      </group>

      {/* ── 4. CONCENTRIC HUD RADAR RINGS & EXPANDING RIPPLE WAVES ── */}
      <mesh renderOrder={9.70}>
        <ringGeometry args={[1.40, 1.44, 64]} />
        <meshBasicMaterial
          color={isRed ? "#991b1b" : "#1d4ed8"}
          transparent
          opacity={0.65}
          blending={THREE.AdditiveBlending}
          depthWrite={false}
          polygonOffset
          polygonOffsetFactor={-2}
          polygonOffsetUnits={-2}
        />
      </mesh>
      <mesh renderOrder={9.70}>
        <ringGeometry args={[1.70, 1.74, 64]} />
        <meshBasicMaterial
          color={isRed ? "#7f1d1d" : "#1e40af"}
          transparent
          opacity={0.60}
          blending={THREE.AdditiveBlending}
          depthWrite={false}
          polygonOffset
          polygonOffsetFactor={-2}
          polygonOffsetUnits={-2}
        />
      </mesh>

      {/* Expanding Ripple Wave 1 */}
      <mesh ref={ripple1Ref} renderOrder={9.69}>
        <ringGeometry args={[0.88, 1.34, 64]} />
        <meshBasicMaterial
          ref={ripple1MatRef}
          color={isRed ? "#88081a" : "#1d4ed8"}
          transparent
          opacity={0.55}
          blending={THREE.AdditiveBlending}
          depthWrite={false}
          polygonOffset
          polygonOffsetFactor={-2}
          polygonOffsetUnits={-2}
          side={THREE.DoubleSide}
        />
      </mesh>

      {/* Expanding Ripple Wave 2 */}
      <mesh ref={ripple2Ref} renderOrder={9.69}>
        <ringGeometry args={[0.88, 1.34, 64]} />
        <meshBasicMaterial
          ref={ripple2MatRef}
          color={isRed ? "#991b1b" : "#061539"}
          transparent
          opacity={0.55}
          blending={THREE.AdditiveBlending}
          depthWrite={false}
          polygonOffset
          polygonOffsetFactor={-2}
          polygonOffsetUnits={-2}
          side={THREE.DoubleSide}
        />
      </mesh>
    </group>
  );
}

/**
 * Dynamic Central Floor Intro Effects (Broadcast Reference Parity):
 * 1. 0.0s - 3.0s: Outer laurel rim light beam transitioning from cyan (#00f0ff) to crimson red (#ef4444).
 * 2. 0.4s - 2.5s: Full Floor Optical Flare Burst (R = 2.15m covering dais) + Subtle Low Ground Reflection (~0.5m, narrowing upwards then cut).
 * 3. 3.0s - 9.5s: Laurel wreath temporarily hidden; concentric tech circular sectors/rings displayed (Broadcast Reference Images 4 & 5).
 */
function CentralFloorIntroBurst({
  introStartedAt,
  serverNow,
}: {
  introStartedAt: number | null;
  serverNow?: () => number;
}) {
  const rootRef = useRef<THREE.Group>(null);
  const rimGroupRef = useRef<THREE.Group>(null);
  const rimMatRef = useRef<THREE.MeshBasicMaterial>(null);
  const rimPulse1Ref = useRef<THREE.Mesh>(null);
  const rimPulse2Ref = useRef<THREE.Mesh>(null);

  // Full-floor optical flare group & materials (2D on floor surface)
  const floorRedGroupRef = useRef<THREE.Group>(null);
  const floorRedBloomMatRef = useRef<THREE.MeshBasicMaterial>(null);
  const floorWhiteCoreMatRef = useRef<THREE.MeshBasicMaterial>(null);
  const floorRipple1MatRef = useRef<THREE.MeshBasicMaterial>(null);
  const floorRipple2MatRef = useRef<THREE.MeshBasicMaterial>(null);

  // Low Ground Reflection Group (Strictly ~0.50m sitting on dais floor surface)
  const beamGroupRef = useRef<THREE.Group>(null);
  const beamCoreMatRef = useRef<THREE.MeshBasicMaterial>(null);
  const beamPlasmaMatRef = useRef<THREE.MeshBasicMaterial>(null);
  const beamAuraMatRef = useRef<THREE.MeshBasicMaterial>(null);

  const opticalFlareTex = useMemo(() => getRealisticOpticalFlareTexture(), []);
  const reflectionTex = useMemo(() => getLowGroundReflectionTexture(), []);
  const softGlowTex = useMemo(() => getSoftRadialGlowTexture(), []);

  useFrame(() => {
    if (!introStartedAt) {
      if (rootRef.current) rootRef.current.visible = false;
      return;
    }
    const now = serverNow ? serverNow() : Date.now();
    const elapsedSec = (now - introStartedAt) / 1000;
    if (elapsedSec < 0 || elapsedSec >= 10.3) {
      if (rootRef.current) rootRef.current.visible = false;
      return;
    }
    if (rootRef.current) rootRef.current.visible = true;

    // 1. 0.0s - 3.0s: Laurel rim light beam transitioning cyan -> red
    const rimActive = elapsedSec < 3.0;
    if (rimGroupRef.current) {
      rimGroupRef.current.visible = rimActive;
      if (rimActive && rimMatRef.current) {
        const rimT = Math.max(0, Math.min(1.0, elapsedSec / 3.0));
        const c1 = new THREE.Color("#1d4ed8");
        const c2 = new THREE.Color("#88081a");
        rimMatRef.current.color.copy(c1).lerp(c2, rimT);
        rimMatRef.current.opacity = 0.95 * (1 - rimT * 0.15);
        if (rimPulse1Ref.current) rimPulse1Ref.current.rotation.z = elapsedSec * 3.5;
        if (rimPulse2Ref.current) rimPulse2Ref.current.rotation.z = elapsedSec * 3.5 + Math.PI;
      }
    }

    // 2. 0.4s - 2.5s: FULL FLOOR RED OPTICAL FLARE BURST & SUBTLE LOW GROUND REFLECTION
    const redActive = elapsedSec >= 0.4 && elapsedSec < 2.5;
    if (floorRedGroupRef.current) {
      floorRedGroupRef.current.visible = redActive;
    }
    if (beamGroupRef.current) {
      beamGroupRef.current.visible = redActive;
    }

    if (redActive) {
      const burstT = (elapsedSec - 0.4) / 2.1; // 0.0 to 1.0
      // Smooth bell curve intensity: rises sharply, sustains, then dissolves
      const intensity = Math.sin(burstT * Math.PI);

      // Floor optical flare disc expansion: rapidly flares outwards (0.55 -> 1.05) covering whole dais disc
      const flareScale = THREE.MathUtils.lerp(0.55, 1.05, Math.min(1.0, burstT * 1.6));
      if (floorRedGroupRef.current) {
        floorRedGroupRef.current.scale.set(flareScale, flareScale, 1);
      }
      if (floorRedBloomMatRef.current) floorRedBloomMatRef.current.opacity = 0.98 * intensity;
      if (floorWhiteCoreMatRef.current) floorWhiteCoreMatRef.current.opacity = 0.99 * intensity;

      // Subtle Low Ground Reflection: Strictly ~0.50m height sitting right on dais surface, narrowing upwards
      const heightGrowth = Math.min(1.0, burstT * 3.5);
      const heightScale = Math.sin(heightGrowth * Math.PI * 0.5); // ease out to 1.0
      const radiusBreath = 1.0 + 0.04 * Math.sin(elapsedSec * 12.0);

      const maxReflectionH = 0.50; // Strictly ~0.5m (low reflection only, zero tall column)
      if (beamGroupRef.current) {
        const actualH = maxReflectionH * heightScale;
        beamGroupRef.current.position.set(0, actualH / 2, 0);
        beamGroupRef.current.scale.set(radiusBreath, heightScale, radiusBreath);
      }

      if (beamCoreMatRef.current) beamCoreMatRef.current.opacity = 0.45 * intensity;
      if (beamPlasmaMatRef.current) beamPlasmaMatRef.current.opacity = 0.35 * intensity;
      if (beamAuraMatRef.current) beamAuraMatRef.current.opacity = 0.20 * intensity;
    }
  });

  return (
    <group ref={rootRef} position={[0, 0.0055, 0]}>
      {/* ── A. 0.0s - 3.0s: RIM LIGHT BEAM TRANSITIONING CYAN -> RED AROUND LAUREL WREATH ── */}
      <group ref={rimGroupRef} rotation={[-Math.PI / 2, 0, 0]} renderOrder={10.15}>
        {/* Glowing perimeter border ring (R = 1.22m to 1.32m) */}
        <mesh>
          <ringGeometry args={[1.22, 1.32, 128]} />
          <meshBasicMaterial
            ref={rimMatRef}
            color="#1d4ed8"
            transparent
            opacity={0.92}
            blending={THREE.AdditiveBlending}
            depthWrite={false}
            polygonOffset
            polygonOffsetFactor={-2}
            polygonOffsetUnits={-2}
            side={THREE.DoubleSide}
          />
        </mesh>
        <mesh ref={rimPulse1Ref}>
          <ringGeometry args={[1.20, 1.34, 64, 1, 0, (60 * Math.PI) / 180]} />
          <meshBasicMaterial
            color="#ffffff"
            transparent
            opacity={0.95}
            blending={THREE.AdditiveBlending}
            depthWrite={false}
            polygonOffset
            polygonOffsetFactor={-2}
            polygonOffsetUnits={-2}
            side={THREE.DoubleSide}
          />
        </mesh>
        <mesh ref={rimPulse2Ref}>
          <ringGeometry args={[1.20, 1.34, 64, 1, 0, (60 * Math.PI) / 180]} />
          <meshBasicMaterial
            color="#ffffff"
            transparent
            opacity={0.95}
            blending={THREE.AdditiveBlending}
            depthWrite={false}
            polygonOffset
            polygonOffsetFactor={-2}
            polygonOffsetUnits={-2}
            side={THREE.DoubleSide}
          />
        </mesh>
      </group>

      {/* ── B. 0.4s - 2.5s: FULL FLOOR RED OPTICAL FLARE BURST (IMAGE 2 VTV3 PARITY) ── */}
      <group ref={floorRedGroupRef} rotation={[-Math.PI / 2, 0, 0]} renderOrder={10.20}>
        {/* Full-Floor Radiant Crimson Optical Flare Disc (R = 2.15m covering the dais screen) */}
        <mesh renderOrder={10.20}>
          <circleGeometry args={[2.15, 64]} />
          <meshBasicMaterial
            ref={floorRedBloomMatRef}
            map={opticalFlareTex}
            color="#ff2a4b"
            transparent
            opacity={0.98}
            blending={THREE.AdditiveBlending}
            depthWrite={false}
            polygonOffset
            polygonOffsetFactor={-2}
            polygonOffsetUnits={-2}
          />
        </mesh>
        {/* Blinding White Core Optical Flare Center (Smooth Gaussian Falloff) */}
        <mesh renderOrder={10.25}>
          <circleGeometry args={[0.55, 48]} />
          <meshBasicMaterial
            ref={floorWhiteCoreMatRef}
            map={softGlowTex}
            color="#ffffff"
            transparent
            opacity={0.99}
            blending={THREE.AdditiveBlending}
            depthWrite={false}
            polygonOffset
            polygonOffsetFactor={-2}
            polygonOffsetUnits={-2}
          />
        </mesh>
      </group>

      {/* ── C. 0.4s - 2.5s: SUBTLE LOW GROUND REFLECTION CONE (H ~0.5m, NARROWING UPWARDS THEN CUT) ── */}
      <group ref={beamGroupRef} position={[0, 0.25, 0]} renderOrder={10.50}>
        {/* Layer 1: Narrowing Inner Ground Glow (Rtop = 0.08m, Rbottom = 0.38m, H = 0.50m) */}
        <mesh renderOrder={10.55}>
          <cylinderGeometry args={[0.08, 0.38, 0.50, 32, 1, true]} />
          <meshBasicMaterial
            ref={beamCoreMatRef}
            map={reflectionTex}
            color="#ffccd5"
            transparent
            opacity={0.45}
            blending={THREE.AdditiveBlending}
            depthWrite={false}
            side={THREE.DoubleSide}
          />
        </mesh>

        {/* Layer 2: Soft Atmospheric Ground Haze (Rtop = 0.18m, Rbottom = 0.65m, H = 0.50m) */}
        <mesh renderOrder={10.52}>
          <cylinderGeometry args={[0.18, 0.65, 0.50, 32, 1, true]} />
          <meshBasicMaterial
            ref={beamPlasmaMatRef}
            map={reflectionTex}
            color="#ff1a42"
            transparent
            opacity={0.35}
            blending={THREE.AdditiveBlending}
            depthWrite={false}
            side={THREE.DoubleSide}
          />
        </mesh>

        {/* Layer 3: Faint Ambient Floor Reflection Cushion */}
        <mesh renderOrder={10.50}>
          <cylinderGeometry args={[0.28, 0.85, 0.50, 32, 1, true]} />
          <meshBasicMaterial
            ref={beamAuraMatRef}
            map={reflectionTex}
            color="#dc2626"
            transparent
            opacity={0.20}
            blending={THREE.AdditiveBlending}
            depthWrite={false}
            side={THREE.DoubleSide}
          />
        </mesh>
      </group>
    </group>
  );
}

export function CenterFloorStage({
  state,
  screenFadeProgress = 0,
  stageFadeProgress,
  serverNow,
  quality = "HIGH",
  liveFactor = 1.0,
  introStartedAt = null,
  isIdle = false,
}: {
  state?: OlympiaState | null;
  screenFadeProgress?: number;
  stageFadeProgress?: number;
  serverNow?: () => number;
  quality?: "HIGH" | "MEDIUM" | "LIGHT";
  liveFactor?: number;
  introStartedAt?: number | null;
  isIdle?: boolean;
}) {
  const wreathGroupRef = useRef<THREE.Group>(null);
  const wreathMatRef = useRef<THREE.MeshBasicMaterial>(null);
  const entryBurstRef = useRef<THREE.Group>(null);
  const entryBurstMatRef = useRef<THREE.MeshBasicMaterial>(null);
  const outerLaserArcsRef = useRef<THREE.Group>(null);
  const entryElapsedRef = useRef(0);

  const isVeDich = state?.currentRound === "veDich" || state?.roundsPlan?.[state?.roundIdx ?? 0] === "veDich";

  // Smoothly crossfade stage rings & center dais in sync with StudioFloor (falls back to lightingMode if unprovided)
  const nowMs = serverNow ? serverNow() : Date.now();
  const lightingMode = computeTargetLightingMode(state, nowMs);
  const fadeT = Math.max(
    0,
    Math.min(1, stageFadeProgress !== undefined ? stageFadeProgress : lightingMode === "RED" ? 1.0 : 0.0)
  );
  const isRed = fadeT > 0.5;

  const {
    neonColor,
    accentColor,
    outerRingColor,
    bezelColor,
    bezelEmissive,
    centerDiscColor,
    centerDiscEmissive,
  } = useMemo(() => {
    const t = fadeT;
    return {
      neonColor: new THREE.Color("#1d4ed8").lerp(new THREE.Color("#cc1122"), t),
      accentColor: new THREE.Color("#2563eb").lerp(new THREE.Color("#b91c1c"), t),
      outerRingColor: new THREE.Color("#1d4ed8").lerp(new THREE.Color("#88081a"), t),
      bezelColor: new THREE.Color("#0f172a").lerp(new THREE.Color("#2a040a"), t),
      bezelEmissive: new THREE.Color("#1d4ed8").lerp(new THREE.Color("#88081a"), t),
      centerDiscColor: new THREE.Color("#040918").lerp(new THREE.Color("#120206"), t),
      centerDiscEmissive: new THREE.Color("#030818").lerp(new THREE.Color("#2b0409"), t),
    };
  }, [fadeT]);

  const isEntrance = !isIdle && Boolean(state?.entranceState?.active);

  // Real-time animation loop (60 FPS)
  useFrame((state, delta) => {
    const nowSec = serverNow ? serverNow() / 1000 : state.clock.getElapsedTime();
    if (outerLaserArcsRef.current) {
      outerLaserArcsRef.current.rotation.z = (((nowSec * 0.45) % (Math.PI * 2)) + (Math.PI * 2)) % (Math.PI * 2);
    }

    // 1. Vòng nguyệt quế: xoay linh hoạt ở Về Đích, đứng im ở các vòng trước
    if (wreathGroupRef.current) {
      if (isVeDich) {
        wreathGroupRef.current.rotation.z += delta * 0.35;
      } else {
        wreathGroupRef.current.rotation.z = 0;
      }
    }

    // 2. Real-time 60 FPS Laurel Wreath Transition Timeline
    let curLaurelOpacity = 1.0;
    if (introStartedAt != null) {
      const now = serverNow ? serverNow() : Date.now();
      const elapsedSec = (now - introStartedAt) / 1000;
      if (elapsedSec < 3.0) {
        curLaurelOpacity = 1.0;
      } else if (elapsedSec < 9.5) {
        // 3.0s - 9.5s: exact 6.5s laurel wreath temporarily disappears completely!
        curLaurelOpacity = 0.0;
      } else if (elapsedSec < 10.3) {
        // 9.5s - 10.3s: 0.8s smooth fade-in of laurel wreath
        const fadeT = (elapsedSec - 9.5) / 0.8;
        curLaurelOpacity = Math.max(0, Math.min(1.0, fadeT));
      } else {
        curLaurelOpacity = 1.0;
      }
    } else {
      curLaurelOpacity = 1.0;
    }

    if (wreathGroupRef.current) {
      wreathGroupRef.current.visible = curLaurelOpacity > 0.001;
    }
    if (wreathMatRef.current) {
      wreathMatRef.current.opacity = curLaurelOpacity;
    }

    // 3. Hiệu ứng bắt đầu chào sân
    if (entryBurstRef.current) {
      entryElapsedRef.current += delta;
      const cycle = (entryElapsedRef.current % 3.0) / 3.0;
      const s = 0.4 + cycle * 1.8;
      entryBurstRef.current.scale.set(s, s, s);
      entryBurstRef.current.rotation.z += delta * 0.2;
      const fade = Math.max(0, 1 - cycle);
      if (entryBurstMatRef.current) {
        entryBurstMatRef.current.opacity = 0.5 * fade;
      }
    }
  });

  // Texture loading with lazy onError fallback canvas
  const [laurelTex, setLaurelTex] = useState<THREE.Texture | null>(null);

  useEffect(() => {
    if (typeof window === "undefined") return;
    let cancelled = false;
    let activeTex: THREE.Texture | null = null;
    const loader = new THREE.TextureLoader();

    const applyTex = (tex: THREE.Texture) => {
      if (cancelled) {
        tex.dispose();
        return;
      }
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.needsUpdate = true;
      activeTex = tex;
      setLaurelTex(tex);
    };

    loader.load(
      "/brand/olympia_laurel_2016.webp",
      applyTex,
      undefined,
      () => {
        if (cancelled) return;
        loader.load(
          "/olympia/Olympia_logo_2016.webp",
          applyTex,
          undefined,
          () => {
            if (cancelled || typeof document === "undefined") return;
            const canvas = createStageLaurelWreathCanvas();
            const fallback = new THREE.CanvasTexture(canvas);
            applyTex(fallback);
          }
        );
      }
    );

    return () => {
      cancelled = true;
      if (activeTex) {
        activeTex.dispose();
        activeTex = null;
      }
    };
  }, []);

  // Authentic Olympia 27 Stage Floor Dais Solid Rings (Continuous RingGeometry R = 2.24m to 2.38m, 128 radial segments)
  const solidTrackGeom = useMemo(() => new THREE.RingGeometry(2.24, 2.38, 128), []);

  return (
    <group position={[0, 0.188, -0.5]}>
      {/* ── 0. 3D ELEVATED CYLINDRICAL DAIS WITH SOLID DARK SATIN RISER SKIRT (VTV3 BROADCAST REQUIREMENT) ── */}
      {/* Vertical Circular Skirt / Riser (H = 0.188m, R = 2.45m, Dark Satin Lacquer #0f172a with restrained emissive 0.15) */}
      <mesh position={[0, -0.094, 0]}>
        <cylinderGeometry args={[2.45, 2.45, 0.188, 128, 1, true]} />
        <meshStandardMaterial
          color="#0f172a"
          emissive={neonColor}
          emissiveIntensity={0.15}
          roughness={0.55}
          metalness={0.20}
          side={THREE.DoubleSide}
        />
      </mesh>

      {/* Ground-Level Neon Contour Ring at dais base (Y = -0.176m ~ ground Y = 0.012m) */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.176, 0]}>
        <ringGeometry args={[2.44, 2.48, 128]} />
        <meshBasicMaterial
          color={neonColor}
          side={THREE.DoubleSide}
          depthWrite={false}
          polygonOffset
          polygonOffsetFactor={-2}
          polygonOffsetUnits={-2}
        />
      </mesh>

      {/* Upper Perimeter Neon Contour Ring at top rim (Y = -0.002m ~ dais upper edge) */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.002, 0]}>
        <ringGeometry args={[2.44, 2.48, 128]} />
        <meshBasicMaterial
          color={neonColor}
          side={THREE.DoubleSide}
          depthWrite={false}
          polygonOffset
          polygonOffsetFactor={-2}
          polygonOffsetUnits={-2}
        />
      </mesh>

      {/* Elevated High-Gloss Stage Deck (Full 2.45m Top Disc, Deep Midnight #020617) */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.000, 0]} renderOrder={9.1} receiveShadow={true}>
        <circleGeometry args={[2.45, 128]} />
        <meshStandardMaterial
          color="#060e22"
          roughness={0.14}
          metalness={0.42}
          emissive="#040a18"
          emissiveIntensity={0.08}
          depthWrite={true}
        />
      </mesh>

      {/* Outer Solid Continuous Ring (R = 2.24m to 2.38m, smooth solid ring, zero dashed/tick marks) */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.0015, 0]} renderOrder={9.3}>
        <ringGeometry args={[2.24, 2.38, 128]} />
        <meshBasicMaterial
          color={outerRingColor}
          transparent
          opacity={0.85}
          side={THREE.DoubleSide}
          depthWrite={false}
          polygonOffset
          polygonOffsetFactor={-2}
          polygonOffsetUnits={-2}
        />
      </mesh>

      {/* ── 1. CONCENTRIC STAGE ARCHITECTURE (High Resolution 128 Segments, Zero Moire / Sawtooth) ── */}
      {/* Outer Polished Metallic Bezel (R = 2.16m to 2.22m) */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.0020, 0]} renderOrder={9.4}>
        <ringGeometry args={[2.16, 2.22, 128]} />
        <meshStandardMaterial
          color={bezelColor}
          emissive={bezelEmissive}
          emissiveIntensity={0.25}
          metalness={0.9}
          roughness={0.15}
          depthWrite={false}
          polygonOffset
          polygonOffsetFactor={-2}
          polygonOffsetUnits={-2}
        />
      </mesh>

      {/* Primary Outer LED Broadcast Strip (R = 2.08m to 2.14m) */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.0025, 0]} renderOrder={9.45}>
        <ringGeometry args={[2.08, 2.14, 128]} />
        <meshBasicMaterial
          color={neonColor}
          toneMapped={false}
          depthWrite={false}
          polygonOffset
          polygonOffsetFactor={-2}
          polygonOffsetUnits={-2}
        />
      </mesh>

      {/* Middle Accent Ring (R = 1.76m to 1.82m) */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.0025, 0]} renderOrder={9.35}>
        <ringGeometry args={[1.76, 1.82, 128]} />
        <meshBasicMaterial
          color={accentColor}
          toneMapped={false}
          depthWrite={false}
          polygonOffset
          polygonOffsetFactor={-2}
          polygonOffsetUnits={-2}
        />
      </mesh>

      {/* Inner Subtle Neon Guide (R = 1.42m to 1.46m) */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.0030, 0]} renderOrder={9.38}>
        <ringGeometry args={[1.42, 1.46, 128]} />
        <meshBasicMaterial
          color={neonColor}
          toneMapped={false}
          transparent
          opacity={0.75}
          depthWrite={false}
          polygonOffset
          polygonOffsetFactor={-2}
          polygonOffsetUnits={-2}
        />
      </mesh>

      {/* Dark Ultra-Gloss Center Floor Disc (R = 1.40m, subtle blue/red blend in low-key lighting) */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.0015, 0]} renderOrder={9.2} receiveShadow={true}>
        <circleGeometry args={[1.40, 128]} />
        <meshStandardMaterial
          color={centerDiscColor}
          emissive={centerDiscEmissive}
          emissiveIntensity={0.08}
          roughness={0.10}
          metalness={0.42}
          envMapIntensity={2.5}
          depthWrite={false}
          polygonOffset
          polygonOffsetFactor={-2}
          polygonOffsetUnits={-2}
        />
      </mesh>

      {/* ── 1B. CONTINUOUS ROTATING OUTER CYAN LASER ARCS (F9) ── */}
      <group ref={outerLaserArcsRef} rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.0038, 0]}>
        {/* Symmetrical Twin Opposing Laser Arcs on Outer Cyan Ring (R = 2.07m to 2.15m) */}
        <mesh renderOrder={9.6}>
          <ringGeometry args={[2.07, 2.15, 128, 1, 0, (80 * Math.PI) / 180]} />
          <meshBasicMaterial
            color={neonColor}
            transparent
            opacity={0.55}
            blending={THREE.AdditiveBlending}
            depthWrite={false}
            polygonOffset
            polygonOffsetFactor={-2}
            polygonOffsetUnits={-2}
            side={THREE.DoubleSide}
          />
        </mesh>
        <mesh rotation={[0, 0, Math.PI]} renderOrder={9.6}>
          <ringGeometry args={[2.07, 2.15, 128, 1, 0, (80 * Math.PI) / 180]} />
          <meshBasicMaterial
            color={neonColor}
            transparent
            opacity={0.55}
            blending={THREE.AdditiveBlending}
            depthWrite={false}
            polygonOffset
            polygonOffsetFactor={-2}
            polygonOffsetUnits={-2}
            side={THREE.DoubleSide}
          />
        </mesh>

        {/* Counter-aligned Opposing Laser Arcs on Middle Accent Ring (R = 1.77m to 1.85m) */}
        <mesh rotation={[0, 0, Math.PI / 2]} renderOrder={9.6}>
          <ringGeometry args={[1.77, 1.85, 128, 1, 0, (65 * Math.PI) / 180]} />
          <meshBasicMaterial
            color={accentColor}
            transparent
            opacity={0.55}
            blending={THREE.AdditiveBlending}
            depthWrite={false}
            polygonOffset
            polygonOffsetFactor={-2}
            polygonOffsetUnits={-2}
            side={THREE.DoubleSide}
          />
        </mesh>
        <mesh rotation={[0, 0, (3 * Math.PI) / 2]} renderOrder={9.6}>
          <ringGeometry args={[1.77, 1.85, 128, 1, 0, (65 * Math.PI) / 180]} />
          <meshBasicMaterial
            color={accentColor}
            transparent
            opacity={0.55}
            blending={THREE.AdditiveBlending}
            depthWrite={false}
            polygonOffset
            polygonOffsetFactor={-2}
            polygonOffsetUnits={-2}
            side={THREE.DoubleSide}
          />
        </mesh>
      </group>

      {/* ── 2A. 6-SECOND DYNAMIC TECH FLOOR GRAPHIC (BROADCAST REFERENCE) ── */}
      <CenterTechFloorGraphic introStartedAt={introStartedAt} serverNow={serverNow} isRed={isRed} />

      {/* ── 2A.1 CENTRAL FLOOR INTRO APERTURE BURST (0-7s VTV3 Footages: Gold Laurel -> Fire -> Cyan Bloom) ── */}
      <CentralFloorIntroBurst introStartedAt={introStartedAt} serverNow={serverNow} />

      {/* ── 2B. ENTRY RADIANT LIGHT BURST EFFECT (Khi diễn ra màn chào sân) ── */}
      {isEntrance && (
        <group ref={entryBurstRef} rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.004, 0]}>
          {/* Expanding Radiant Core Ripple (Zero spokes/straight lines) */}
          <mesh>
            <ringGeometry args={[0.2, 0.45, 48]} />
            <meshBasicMaterial
              ref={entryBurstMatRef}
              color="#1d4ed8"
              transparent
              opacity={0.4}
              depthWrite={false}
              polygonOffset
              polygonOffsetFactor={-2}
              polygonOffsetUnits={-2}
              blending={THREE.AdditiveBlending}
            />
          </mesh>
        </group>
      )}

      {/* ── 3. HORIZONTAL GOLDEN LAUREL WREATH (Nằm phẳng trên sàn, xoay ở Về Đích) ── */}
      <group
        ref={wreathGroupRef}
        position={[0, 0.0050, 0]}
        rotation={[-Math.PI / 2, 0, 0]}
        renderOrder={10.0}
      >
        {laurelTex && (
          <mesh>
            <planeGeometry args={[2.3, 2.3]} />
            <meshBasicMaterial ref={wreathMatRef} map={laurelTex} transparent={true} opacity={1.0}
              depthWrite={false}
              toneMapped={false}
              polygonOffset
              polygonOffsetFactor={-2}
              polygonOffsetUnits={-2}
            />
          </mesh>
        )}
      </group>

      {/* ── 4. BỤC ĐỨNG THÍ SINH Ở SÂN KHẤU VỀ ĐÍCH (Chỉ hiện khi đang chơi Về Đích, bỏ ngay khi hết vòng/tổng kết/trao giải) ── */}
      {isVeDich &&
        state?.roundStatus?.veDich !== "done" &&
        state?.stage === "playing" &&
        !state?.summaryState?.active &&
        !state?.awardsState?.active && <VeDichCenterPodium isRed={isRed} />}
    </group>
  );
}

export interface PersistentContestantEntityProps {
  seatId: number;
  targetCfg: { seatId: number; pos: [number, number, number]; rotY: number };
  totalSeats: number;
  state?: OlympiaState | null;
  quality?: "HIGH" | "MEDIUM" | "LIGHT";
  serverNow?: () => number;
  isBuzzed?: boolean;
  isDimmed?: boolean;
}

export function PersistentContestantEntity({
  seatId,
  targetCfg,
  totalSeats,
  state,
  quality = "HIGH",
  serverNow,
  isBuzzed = false,
  isDimmed = false,
}: PersistentContestantEntityProps) {
  const rootRef = useRef<THREE.Group>(null);
  const [isWalking, setIsWalking] = useState(false);
  const [gesture, setGesture] = useState<"none" | "wave" | "fist_pump" | "heart" | "open_arms" | "desk_bow" | "clap">("none");
  const [posture, setPosture] = useState<"standing" | "desk">("standing");
  const gestureProgressRef = useRef<number>(0);
  const walkPhaseRef = useRef<number>(0);
  const lastWalkingRef = useRef<boolean>(false);
  const lastGestureRef = useRef<"none" | "wave" | "fist_pump" | "heart" | "open_arms" | "desk_bow" | "clap">("none");
  const lastPostureRef = useRef<"standing" | "desk">("standing");

  const setPostureSafe = (next: "standing" | "desk") => {
    if (lastPostureRef.current !== next) {
      lastPostureRef.current = next;
      setPosture(next);
    }
  };

  // Về Đích turn tracking
  const lastVdStateRef = useRef<{ turnIdx: number; mode: string; startedPerf: number }>({
    turnIdx: -1,
    mode: "idle",
    startedPerf: 0,
  });

  const getNow = serverNow || (() => Date.now());

  // Target desk coordinates in world space (accounting for +0.22m group X shift)
  const deskRotY = targetCfg.rotY;
  const deskWorldX = +(targetCfg.pos[0] + 0.22 - Math.sin(deskRotY) * 0.42).toFixed(3);
  const deskWorldY = 0.22;
  const deskWorldZ = +(targetCfg.pos[2] - Math.cos(deskRotY) * 0.42).toFixed(3);

  const targetCfgShifted = useMemo(() => ({
    ...targetCfg,
    pos: [+(targetCfg.pos[0] + 0.22).toFixed(3), targetCfg.pos[1], targetCfg.pos[2]] as [number, number, number],
  }), [targetCfg]);

  useFrame(() => {
    const root = rootRef.current;
    if (!root) return;

    const now = getNow();

    // ── 1. VỀ ĐÍCH ACTIVE TURN (Walk to center stage, stand, return) ──
    const isVeDich = state?.currentRound === "veDich" || state?.roundsPlan?.[state?.roundIdx ?? 0] === "veDich";
    const vd = state?.veDich;
    const activeVdSeat = vd ? (vd.order?.[vd.turnIdx] ?? 0) : 0;
    // ── 1. AWARDS CEREMONY (Highest priority when active — never blocked by finished Về Đích turn) ──
    if (state?.awardsState?.active) {
      root.visible = true;
      const aw = state.awardsState;
      const walkStart = aw.seatWalkStartedAt?.[seatId];
      const isCalled = walkStart != null && now >= walkStart;
      const slotPos = getVictoryPodiumSlotWorldPos(seatId, aw, totalSeats);
      const approachPos = getVictoryPodiumApproachWorldPos(seatId, aw);
      const slotRotY = getVictoryPodiumSlotRotationY(seatId, aw, totalSeats);

      if (isCalled) {
        setPostureSafe("standing");
        const elapsed = Math.max(0, (now - walkStart) / 1000);
        const WALK_DUR = 4.0;
        if (elapsed < WALK_DUR) {
          const rawT = elapsed / WALK_DUR;
          const bounce = Math.abs(Math.sin(rawT * Math.PI * 18)) * 0.022;

          // Build collision-free corridor waypoints strictly clearing all contestant booths (R=6.65m),
          // CenterMcDesk ([1.73, -5.85]), and the 3-tier VictoryPodium3D body (x in [-2.6, +2.6], z in [-1.2, +0.65]).
          const { radius: deskArcR, startPhi, endPhi } = getContestantArcParams(totalSeats);
          const frac = totalSeats <= 1 ? 0.5 : seatId / (totalSeats - 1);
          const seatPhi = startPhi + frac * (endPhi - startPhi);
          // Tangent angle offset toward an open inter-booth gap (between neighboring booths, or outer wing)
          const gapDir = seatId < Math.floor(totalSeats / 2) ? -1 : 1;
          const sidestepAng = totalSeats <= 1 ? 0.28 : Math.min(0.24, Math.abs(endPhi - startPhi) / Math.max(2, totalSeats - 1) * 0.48);
          const clearGapPhi = seatPhi + gapDir * sidestepAng;

          // 1. Sidestep beside own booth at rear/stand radius (never clipping own desk)
          const p1x = - (deskArcR + 0.42) * Math.cos(clearGapPhi) + 0.22;
          const p1z = -0.5 - (deskArcR + 0.42) * Math.sin(clearGapPhi);
          // 2. Enter open floor ring well clear inside booth arc (r = 4.85m along gap angle)
          const p2x = -4.85 * Math.cos(clearGapPhi);
          const p2z = -0.5 - 4.85 * Math.sin(clearGapPhi);
          // 3. Travel around Left (x=-3.55) or Right (x=+3.55) outer corridor completely outside VictoryPodium3D
          const corridorSide = p2x < 0 ? -1 : 1;
          const corridorX = corridorSide * 3.55;
          const p3x = corridorX;
          const p3z = Math.min(-0.6, p2z * 0.45);
          // 4. Advance cleanly to the wide front staging aisle (z = +1.55m, completely in front of VictoryPodium3D)
          const p4x = corridorX;
          const p4z = 1.55;
          // 5. Align in front of contestant's own Victory Podium approach vector
          const p5x = approachPos[0];
          const p5z = 1.45;

          const floorPts: Array<[number, number]> = [
            [deskWorldX, deskWorldZ],
            [p1x, p1z],
            [p2x, p2z],
            [p3x, p3z],
            [p4x, p4z],
            [p5x, p5z],
            [approachPos[0], approachPos[2]],
          ];

          let curX = deskWorldX;
          let curY = deskWorldY;
          let curZ = deskWorldZ;
          let dx = 0;
          let dz = 1;

          if (rawT < 0.78) {
            // Phase A (0.0 -> 0.78): Walk along collision-free corridor segments at Y = 0.22m
            const u = rawT / 0.78;
            const segLens: number[] = [];
            let totalLen = 0;
            for (let k = 0; k < floorPts.length - 1; k++) {
              const l = Math.hypot(floorPts[k + 1][0] - floorPts[k][0], floorPts[k + 1][1] - floorPts[k][1]);
              segLens.push(l);
              totalLen += l;
            }
            const targetDist = u * totalLen;
            let acc = 0;
            let segIdx = 0;
            while (segIdx < segLens.length - 1 && acc + segLens[segIdx] < targetDist) {
              acc += segLens[segIdx];
              segIdx++;
            }
            const segL = Math.max(0.001, segLens[segIdx]);
            const localT = THREE.MathUtils.clamp((targetDist - acc) / segL, 0, 1);
            const [ax, az] = floorPts[segIdx];
            const [bx, bz] = floorPts[segIdx + 1];
            curX = THREE.MathUtils.lerp(ax, bx, localT);
            curY = 0.22 + bounce;
            curZ = THREE.MathUtils.lerp(az, bz, localT);
            dx = bx - ax;
            dz = bz - az;
          } else {
            // Phase B (0.78 -> 1.0): Step cleanly UP onto assigned Victory Podium tier from approachPos -> slotPos
            const s = (rawT - 0.78) / 0.22;
            const u = s * s * (3 - 2 * s);
            curX = THREE.MathUtils.lerp(approachPos[0], slotPos[0], u);
            curY = THREE.MathUtils.lerp(0.22, slotPos[1], u) + bounce * 0.6;
            curZ = THREE.MathUtils.lerp(approachPos[2], slotPos[2], u);
            dx = slotPos[0] - approachPos[0];
            dz = slotPos[2] - approachPos[2];
          }

          const walkAngle = Math.hypot(dx, dz) > 0.001 ? Math.atan2(dx, dz) : slotRotY;
          root.position.set(curX, curY, curZ);
          root.rotation.y = rawT > 0.86 ? THREE.MathUtils.lerp(walkAngle, slotRotY, (rawT - 0.86) / 0.14) : walkAngle;
          if (!lastWalkingRef.current) {
            lastWalkingRef.current = true;
            setIsWalking(true);
          }
          walkPhaseRef.current = rawT * Math.PI * 18;
        } else {
          // Standing on curved arc podium step
          root.position.set(slotPos[0], slotPos[1], slotPos[2]);
          root.rotation.y = slotRotY;
          if (lastWalkingRef.current) {
            lastWalkingRef.current = false;
            setIsWalking(false);
          }
          const isChampion = aw.tiers.first.includes(seatId);
          const targetG: "none" | "wave" | "fist_pump" | "heart" | "open_arms" | "desk_bow" = isChampion
            ? (aw.laurelCrowned ? "fist_pump" : "wave")
            : "wave";
          if (lastGestureRef.current !== targetG) {
            lastGestureRef.current = targetG;
            setGesture(targetG);
          }
          gestureProgressRef.current = 1.0;
        }
      } else {
        // Still at booth waiting to be called
        setPostureSafe("desk");
        root.position.set(deskWorldX, deskWorldY, deskWorldZ);
        root.rotation.y = deskRotY;
        if (lastWalkingRef.current) {
          lastWalkingRef.current = false;
          setIsWalking(false);
        }
        if (lastGestureRef.current !== "none") {
          lastGestureRef.current = "none";
          setGesture("none");
        }
      }
      return;
    }

    const isVdActive = Boolean(
      !state?.awardsState?.active &&
      isVeDich &&
      state?.roundStatus?.veDich !== "done" &&
      vd?.phase &&
      (vd.phase !== "idle" || vd.onStage)
    );
    const isThisContestantInVeDichTurn = isVdActive && seatId === activeVdSeat;

    if (isThisContestantInVeDichTurn) {
      root.visible = true;
      setPostureSafe("standing");
      const curTurn = vd?.turnIdx ?? 0;
      const curPhase = vd?.phase ?? "idle";
      const mode = curPhase === "seatDone" ? "seatDone" : vd?.onStage ? "onStage" : "idle";
      const perfNow = typeof performance !== "undefined" ? performance.now() : Date.now();

      if (curTurn !== lastVdStateRef.current.turnIdx || mode !== lastVdStateRef.current.mode) {
        lastVdStateRef.current = { turnIdx: curTurn, mode, startedPerf: perfNow };
      }

      const elapsed = Math.max(0, perfNow - lastVdStateRef.current.startedPerf) / 1000;
      const DURATION = 4.5;
      let walkProgress = 1.0;
      let walkingNow = false;
      let isReturning = false;

      if (mode === "seatDone") {
        isReturning = true;
        if (elapsed < DURATION) {
          const raw = elapsed / DURATION;
          walkProgress = 1.0 - raw * raw * (3 - 2 * raw);
          walkingNow = true;
        } else {
          walkProgress = 0.0;
          walkingNow = false;
        }
      } else if (mode === "onStage") {
        if (elapsed < DURATION) {
          const raw = elapsed / DURATION;
          walkProgress = raw * raw * (3 - 2 * raw);
          walkingNow = true;
        } else {
          walkProgress = 1.0;
          walkingNow = false;
        }
      }

      const { rawPos, rotY } = evaluateVeDichWalkTrajectory(
        walkProgress,
        seatId,
        targetCfgShifted.pos,
        targetCfg.rotY,
        totalSeats,
        isReturning
      );

      const bounce = walkingNow ? Math.abs(Math.sin(walkProgress * Math.PI * 28)) * 0.024 : 0;
      root.position.set(rawPos[0], rawPos[1] + bounce, rawPos[2]);
      root.rotation.y = rotY;

      if (walkingNow !== lastWalkingRef.current) {
        lastWalkingRef.current = walkingNow;
        setIsWalking(walkingNow);
      }
      const isVdApplauding =
        state?.currentRound === "veDich" &&
        state?.veDich?.phase === "result" &&
        (state?.veDich?.lastVerdict === "correct" || state?.veDich?.lastVerdict === "stealCorrect");
      const desiredDeskGesture = isVdApplauding ? "clap" : "none";
      if (lastGestureRef.current !== desiredDeskGesture) {
        lastGestureRef.current = desiredDeskGesture;
        setGesture(desiredDeskGesture);
      }
      gestureProgressRef.current = desiredDeskGesture === "clap" ? 0.5 : 0;
      return;
    }

    // ── 2. SUMMARY GESTURES (Match finished) ──
    if (state?.summaryState?.active) {
      root.visible = true;
      setPostureSafe("desk");
      root.position.set(deskWorldX, deskWorldY, deskWorldZ);
      root.rotation.y = deskRotY;
      if (lastWalkingRef.current) {
        lastWalkingRef.current = false;
        setIsWalking(false);
      }

      const ordered = state.summaryState.orderedSeats || [];
      const curSummarySeat = ordered[state.summaryState.currentIndex ?? 0] ?? 0;
      if (seatId === curSummarySeat) {
        const seatStart = state.summaryState.seatEnteredAt || state.summaryState.lastAdvanceAt || now;
        const elapsedOnSeat = Math.max(0, (now - seatStart) / 1000);
        gestureProgressRef.current = Math.max(0, Math.min(1.0, elapsedOnSeat / 1.5));

        const scores = (state?.seats || []).map((s, idx) => ({ idx, score: s.score || 0 }));
        scores.sort((a, b) => b.score - a.score);
        const topScore = scores[0]?.score ?? 0;
        const myScore = state?.seats?.[seatId]?.score ?? 0;
        const rank = scores.findIndex((s) => s.idx === seatId) + 1;
        const gap = topScore - myScore;

        let curG: "none" | "wave" | "fist_pump" | "heart" | "open_arms" | "desk_bow" = "none";
        if (gap === 0 || rank === 1) {
          curG = seatId % 2 === 0 ? "fist_pump" : "wave";
        } else if (gap <= 30) {
          curG = seatId % 2 === 0 ? "heart" : "desk_bow";
        } else {
          curG = seatId % 2 === 0 ? "desk_bow" : "wave";
        }
        if (curG !== lastGestureRef.current) {
          lastGestureRef.current = curG;
          setGesture(curG);
        }
      } else {
        if (lastGestureRef.current !== "none") {
          lastGestureRef.current = "none";
          setGesture("none");
        }
      }
      return;
    }

    // ── 3. COMPETITION ROUND ACTIVE OR ENTRANCE COMPLETED (In Podium Desk Posture) ──
    const hasEntranceCompleted = Boolean(state?.entranceCompleted);
    const isCompetitionRound = Boolean(
      state?.stage === "playing" &&
      !state?.introStandby &&
      !state?.introTimer &&
      !state?.entranceState?.active &&
      state?.currentRound
    );

    if (hasEntranceCompleted || isCompetitionRound) {
      root.visible = true;
      setPostureSafe("desk");
      root.position.set(deskWorldX, deskWorldY, deskWorldZ);
      root.rotation.y = deskRotY;
      if (lastWalkingRef.current) {
        lastWalkingRef.current = false;
        setIsWalking(false);
      }
      const isVdApplauding =
        state?.currentRound === "veDich" &&
        state?.veDich?.phase === "result" &&
        (state?.veDich?.lastVerdict === "correct" || state?.veDich?.lastVerdict === "stealCorrect");
      const desiredDeskGesture = isVdApplauding ? "clap" : "none";
      if (lastGestureRef.current !== desiredDeskGesture) {
        lastGestureRef.current = desiredDeskGesture;
        setGesture(desiredDeskGesture);
      }
      gestureProgressRef.current = desiredDeskGesture === "clap" ? 0.5 : 0;
      return;
    }

    // ── 4. PRE-MATCH LOBBY & SEQUENTIAL ENTRANCE SPLINE TRAJECTORY ──
    const isEntranceActive = Boolean(state?.entranceState?.active);

    const seatStart = !isEntranceActive
      ? now + 1000000000 // Far future: t < 0 keeps contestant waiting behind portal arch
      : (resolveEntranceSeatStartMs(state?.entranceState, seatId, totalSeats) ?? (now + 1000000000));

    const t = (now - seatStart) / 1000;
    const firstPhi = Math.PI / 2 - targetCfg.rotY;
    const traj = evaluateContestantEntranceTrajectory(t, seatId, targetCfgShifted, firstPhi, totalSeats);

    // Always keep contestant figure visible continuously across all phases (lobby, wing waiting, entrance, rounds, awards)
    root.visible = true;
    setPostureSafe(t < traj.arrivalSec ? "standing" : "desk");
    root.position.set(traj.pos[0], traj.pos[1], traj.pos[2]);
    root.rotation.y = traj.rotY;

    if (traj.walkingNow !== lastWalkingRef.current) {
      lastWalkingRef.current = traj.walkingNow;
      setIsWalking(traj.walkingNow);
    }
    if (traj.gesture !== lastGestureRef.current) {
      lastGestureRef.current = traj.gesture;
      setGesture(traj.gesture);
    }
    gestureProgressRef.current = traj.gestureProg;
    walkPhaseRef.current = traj.walkPhase;
  });

  const awardsState = state?.awardsState;
  const awardTier: "first" | "second" | "third" | null = awardsState?.active
    ? awardsState.tiers.first.includes(seatId)
      ? "first"
      : awardsState.tiers.second.includes(seatId)
      ? "second"
      : awardsState.tiers.third.includes(seatId)
      ? "third"
      : null
    : null;
  const hasArrivedOnAwardPodium = Boolean(
    awardsState?.active &&
    awardTier != null &&
    awardsState.seatWalkStartedAt?.[seatId] != null &&
    !isWalking
  );
  const showChampionLaurel = Boolean(
    hasArrivedOnAwardPodium && awardTier === "first" && awardsState?.laurelCrowned
  );

  return (
    <group ref={rootRef}>
      <ContestantFigure
        seatId={seatId}
        gender={state?.seats?.[seatId]?.gender}
        quality={quality}
        position={[0, 0, 0]}
        isWalking={isWalking}
        walkPhaseRef={walkPhaseRef}
        gesture={gesture}
        gestureProgressRef={gestureProgressRef}
        isBuzzed={isBuzzed}
        posture={posture}
      />
      {/* Authentic Olympia Award Board held by contestant once on Victory Podium */}
      {hasArrivedOnAwardPodium && awardTier && (
        <OlympiaAwardPlaqueBoard
          tier={awardTier}
          position={[0, 1.07, 0.22]}
          rotation={[-0.14, 0, 0]}
          scale={0.95}
        />
      )}
      {/* Smoothly descending Golden Olympia Laurel Wreath crowned on the Champion's head */}
      <ChampionCrowningLaurel
        active={showChampionLaurel}
        isFemale={state?.seats?.[seatId]?.gender === "female"}
      />
    </group>
  );
}

function ChampionCrowningLaurel({ active, isFemale }: { active: boolean; isFemale?: boolean }) {
  const crownRef = useRef<THREE.Group>(null);
  const progressRef = useRef(0);
  const delayRef = useRef(0);

  useFrame((_, delta) => {
    if (!crownRef.current) return;
    const safeDelta = Math.min(typeof delta === "number" && delta > 0 ? delta : 0.016, 0.05);
    if (!active) {
      progressRef.current = 0;
      delayRef.current = 0;
      crownRef.current.visible = false;
      return;
    }
    // Wait ~1.1s after Champion arrives on Tier 1 so VIP Presenter arrives with the wreath from pedestal,
    // then gently lower the Golden Laurel Wreath onto the Champion's head over 1.25s
    if (delayRef.current < 1.1) {
      delayRef.current += safeDelta;
      crownRef.current.visible = false;
      return;
    }
    crownRef.current.visible = true;
    progressRef.current = Math.min(1, progressRef.current + safeDelta / 1.25);
    const p = progressRef.current;
    const eased = 1 - Math.pow(1 - p, 3);
    const targetCrownY = isFemale ? 1.485 : 1.500;
    crownRef.current.position.set(0, THREE.MathUtils.lerp(1.92, targetCrownY, eased), 0.004);
    const sc = THREE.MathUtils.lerp(0.68, 0.96, eased);
    crownRef.current.scale.setScalar(sc);
  });

  return (
    <group ref={crownRef} position={[0, 1.92, 0.01]} visible={false}>
      <ContestantHeadLaurelWreath position={[0, 0, 0]} />
    </group>
  );
}

/**
 * Single persistent buzzer accent pointLight shared across all contestant podiums.
 * Keeps WebGL NUM_POINT_LIGHTS constant from room startup so buzz #1 never triggers
 * a synchronous GLSL shader recompilation stall across the studio scene.
 */
function SharedBuzzerAccentLight({
  contestantConfigs,
  state,
}: {
  contestantConfigs: Array<{ seatId: number; pos: [number, number, number]; rotY: number }>;
  state?: OlympiaState | null;
}) {
  const lightRef = useRef<THREE.PointLight>(null);

  useFrame((_, delta) => {
    const light = lightRef.current;
    if (!light) return;
    let activeCfg: { seatId: number; pos: [number, number, number]; rotY: number } | null = null;
    for (const cfg of contestantConfigs) {
      if (isSeatBuzzedIn3D(cfg.seatId, state)) {
        activeCfg = cfg;
        break;
      }
    }
    if (activeCfg) {
      const cosR = Math.cos(activeCfg.rotY);
      const sinR = Math.sin(activeCfg.rotY);
      // Buzzer dome local offset [0.26, 0.895, -0.15] rotated by podium rotY around Y
      const bx = activeCfg.pos[0] + 0.26 * cosR - 0.15 * sinR;
      const bz = activeCfg.pos[2] - 0.26 * sinR - 0.15 * cosR;
      light.position.set(bx, activeCfg.pos[1] + 1.15, bz);
      light.intensity = THREE.MathUtils.lerp(light.intensity, 14.0, Math.min(1, delta * 18));
    } else {
      light.intensity = THREE.MathUtils.lerp(light.intensity, 0.0, Math.min(1, delta * 14));
    }
  });

  return <pointLight ref={lightRef} position={[0, 1.4, -2]} color="#ff0033" intensity={0} distance={4.5} decay={2} />;
}

/**
 * Podiums Assembly:
 * 1. Center-Right MC Desk + 2 MC Presenters
 * 2. N Contestant Podiums along the Concentric Left-Wing Arc (R=5.2m from [0, 0, -0.6])
 * resting solidly on the raised dais at Y = 0.22m, facing stage center.
 */
export function Podiums({
  state,
  quality = "HIGH",
  screenFadeProgress = 0,
  stageFadeProgress,
  serverNow,
  liveFactor = 1.0,
  introStartedAt = null,
  isIdle = false,
  isContestantDimmed = false,
  activeMainContestantSeat = null,
}: PodiumsProps) {
  const activeCount = state?.seats?.length ? Math.min(8, Math.max(1, state.seats.length)) : 4;

  // Exact concentric circular arc positioning: R = 6.5m from center C(0, 0, -0.5)
  // Base elevation: Y = 0.22m on top of the raised dais
  const contestantConfigs = useMemo(() => {
    const configs: Array<{
      seatId: number;
      pos: [number, number, number];
      rotY: number;
    }> = [];

    const { radius, startPhi, endPhi } = getContestantArcParams(activeCount);

    for (let i = 0; i < activeCount; i++) {
      const frac = activeCount === 1 ? 0.5 : i / (activeCount - 1);
      const phi = startPhi + frac * (endPhi - startPhi);

      // In Three.js:
      // X = -R * cos(phi) (Stage Left)
      // Z = -0.5 - R * sin(phi) (Upstage Left)
      const x = -radius * Math.cos(phi);
      const z = -0.5 - radius * Math.sin(phi);

      // Facing normal points from (x, z) to (0, -0.5):
      // Rotation around Y to point normal:
      const rotY = Math.PI / 2 - phi;

      configs.push({
        seatId: i,
        pos: [x, 0.22, z],
        rotY,
      });
    }

    return configs;
  }, [activeCount]);

  const isEntranceActive = Boolean(state?.entranceState?.active);
  const currentEntranceSeat = state?.entranceState?.currentSeatIdx ?? 0;
  const currentEntranceSeatStartedAt =
    state?.entranceState?.seatStartedAt ?? state?.entranceState?.startedAt ?? null;



  const isVeDich = state?.currentRound === "veDich" || state?.roundsPlan?.[state?.roundIdx ?? 0] === "veDich";
  const vd = state?.veDich;
  const activeSeat = vd ? (vd.order?.[vd.turnIdx] ?? 0) : 0;
  const isVdActive = Boolean(isVeDich && vd?.phase && (vd.phase !== "idle" || vd.onStage));

  return (
    <group>
      {/* Central Interactive Stage Floor with Rotating Laurel Wreath & Dynamic Stage Lighting */}
      <CenterFloorStage
        state={state}
        serverNow={serverNow}
        screenFadeProgress={screenFadeProgress}
        stageFadeProgress={stageFadeProgress}
        quality={quality}
        liveFactor={liveFactor}
        introStartedAt={introStartedAt}
        isIdle={isIdle}
      />

      {/* Center-Right MC Desk in front of Hexagon Arch (Facing Center at -30°) */}
      <CenterMcDesk screenFadeProgress={screenFadeProgress} liveFactor={liveFactor} />

      {/* 2 Animated MC Presenters (Khánh Vy & Ngọc Huy) */}
      <McPresenters
        state={state}
        serverNow={serverNow}
        introStartedAt={introStartedAt}
        isIdle={isIdle}
      />

      {/* ── SINGLE PERSISTENT CONTESTANT ENTITIES (Seats 0..activeCount-1) ── */}
      <group name="persistent-contestant-entities">
        {(() => {
          const chpMap = getChpPodiumMapping(state, activeCount);
          return contestantConfigs.map((cfg) => {
            if (chpMap.active && chpMap.seatToPodium[cfg.seatId] === undefined) {
              return null;
            }
            const targetCfg =
              chpMap.active && chpMap.seatToPodium[cfg.seatId] !== undefined
                ? (contestantConfigs[chpMap.seatToPodium[cfg.seatId]] ?? cfg)
                : cfg;
            const isBuzzed = isSeatBuzzedIn3D(cfg.seatId, state);
            const isDimmed = Boolean(
              isContestantDimmed &&
              activeMainContestantSeat !== null &&
              activeMainContestantSeat !== cfg.seatId
            );
            return (
              <PersistentContestantEntity
                key={cfg.seatId}
                seatId={cfg.seatId}
                targetCfg={targetCfg}
                totalSeats={activeCount}
                state={state}
                quality={quality}
                serverNow={serverNow}
                isBuzzed={isBuzzed}
                isDimmed={isDimmed}
              />
            );
          });
        })()}
      </group>

      {/* N Contestant Arc Podiums on Raised Dais (Group shifted slightly right to align with background screen) */}
      <group position={[0.22, 0, 0]}>
        <SharedBuzzerAccentLight contestantConfigs={contestantConfigs} state={state} />
        {contestantConfigs.map((cfg) => {
        const chpMap = getChpPodiumMapping(state, activeCount);
        const displaySeatId = chpMap.active ? chpMap.podiumToSeat[cfg.seatId] : cfg.seatId;
        const isChpUnusedPodium = chpMap.active && displaySeatId == null;
        const seat = displaySeatId != null ? state?.seats?.[displaySeatId] : undefined;
        const name = isChpUnusedPodium ? "OLYMPIA" : (seat?.name || `Thí sinh ${(displaySeatId ?? cfg.seatId) + 1}`);
        const score = isChpUnusedPodium ? 0 : (seat?.score ?? 0);
        const school = isChpUnusedPodium ? undefined : seat?.school;
        const isBuzzed = displaySeatId != null ? isSeatBuzzedIn3D(displaySeatId, state) : false;

        const isEntrancePhase = isEntranceActive
          ? cfg.seatId <= currentEntranceSeat
          : Boolean(state?.stage === "lobby");

        // USER REQUIREMENT (R1 & Follow-up):
        // Physical continuity: Contestants walk down from grandstand stairs.
        // - Lobby / pre-match / intro: All podium figures hidden (showFigure = false).
        // - Entrance walk: Only contestants who completed descent stand at their podium desk (cfg.seatId < currentEntranceSeat).
        //   Walking contestant (cfg.seatId === currentEntranceSeat) rendered by ContestantEntranceWalkingFigures (NO duplicate clone / phân thân!).
        //   Subsequent contestants waiting upstairs hidden (showFigure = false).
        // - Entrance completed or competition rounds active: contestants stand at their podium desks (except active Về Đích contestant at center stage).
        const isLobby = Boolean(state?.stage === "lobby" && !state?.entranceCompleted);
        const hasEntranceCompleted = Boolean(state?.entranceCompleted);
        const isGameplayActive = Boolean(state?.stage === "playing" || state?.stage === "finished");
        const isCompetitionRound = Boolean(
          state?.stage === "playing" &&
          !state?.introStandby &&
          !state?.introTimer &&
          !state?.entranceState?.active &&
          state?.currentRound
        );

        const seatTiming = getEntranceSeatTiming(cfg.seatId, activeCount);
        const getSeatStart = (seatIdx: number) => {
          if (!state?.entranceState) return 0;
          return resolveEntranceSeatStartMs(state.entranceState, seatIdx, activeCount) ?? 0;
        };
        const now = serverNow ? serverNow() : Date.now();
        const thisSeatStart = getSeatStart(cfg.seatId);
        const thisSeatElapsed = thisSeatStart > 0 ? (now - thisSeatStart) / 1000 : 0;
        const hasFinishedEntrance = thisSeatStart > 0 && thisSeatElapsed >= seatTiming.bowEndSec;

        // ── PODIUM SCOREBOARD 3-PHASE LIFECYCLE ──
        // 1. "logo": Mới mở phòng / Trước thi / Tổng kết cuối trận (hoặc Trao giải) với thí sinh 0đ hoặc 5đ -> Logo Đường lên đỉnh Olympia
        // 2. "name_school": Từng thí sinh chuẩn bị bước vào sau bục của mình xong -> Tên + Trường THPT
        // 3. "name_score": Khi bắt đầu một vòng thi (nhấn tên phần thi Khởi Động / VCNV / Tăng Tốc / Về Đích hoặc có state.currentRound và không còn introStandby) -> Tên + Điểm
        const isPostMatchOrAwardsPodiumMask = Boolean(
          (state?.summaryState?.active && state?.summaryState?.isPostMatch) ||
            state?.awardsState?.active ||
            state?.stage === "finished"
        );
        const isMinimalZeroOrFive = score <= 0 || score === 5;
        let screenMode: PodiumScreenMode = "logo";
        if (isChpUnusedPodium || (isPostMatchOrAwardsPodiumMask && isMinimalZeroOrFive)) {
          screenMode = "logo";
        } else if (isCompetitionRound) {
          screenMode = "name_score";
        } else if (hasEntranceCompleted || isGameplayActive) {
          screenMode = "name_school";
        } else if (isEntranceActive) {
          // Transition to name + school shortly before stepping behind podium desk
          const isApproachingOrArrived = thisSeatStart > 0 && thisSeatElapsed >= Math.max(4.5, seatTiming.arrivalSec - 0.8);
          screenMode = hasFinishedEntrance || isApproachingOrArrived ? "name_school" : "logo";
        } else {
          screenMode = "logo";
        }

        const isThisContestantInVeDichTurn = isVdActive && displaySeatId === activeSeat;
        const showFigure =
          !isChpUnusedPodium &&
          !isThisContestantInVeDichTurn &&
          (hasEntranceCompleted || isCompetitionRound || (isEntranceActive && hasFinishedEntrance));

        // Compute dynamic emotional gestures based on rank & score gap during score summary (Task 6)
        let summaryGesture: "none" | "wave" | "fist_pump" | "heart" | "open_arms" | "desk_bow" = "none";
        let summaryGestureProg = 0;
        if (state?.summaryState?.active) {
          const ordered = state.summaryState.orderedSeats || [];
          const curSummarySeat = ordered[state.summaryState.currentIndex ?? 0] ?? 0;
          if (cfg.seatId === curSummarySeat) {
            const seatStart = state.summaryState.seatEnteredAt || state.summaryState.lastAdvanceAt || now;
            const elapsedOnSeat = Math.max(0, (now - seatStart) / 1000);
            summaryGestureProg = Math.max(0, Math.min(1.0, elapsedOnSeat / 1.5));

            // Rank & score gap calculation across active contestants
            const scores = (state?.seats || []).map((s, idx) => ({ idx, score: s.score || 0 }));
            scores.sort((a, b) => b.score - a.score);
            const topScore = scores[0]?.score ?? 0;
            const rank = scores.findIndex((s) => s.idx === cfg.seatId) + 1;
            const gap = topScore - score;

            if (gap === 0 || rank === 1) {
              summaryGesture = cfg.seatId % 2 === 0 ? "fist_pump" : "wave";
            } else if (gap <= 30) {
              summaryGesture = cfg.seatId % 2 === 0 ? "heart" : "desk_bow";
            } else {
              summaryGesture = cfg.seatId % 2 === 0 ? "desk_bow" : "wave";
            }
          }
        }

        const isDimmed = Boolean(
          isContestantDimmed &&
          activeMainContestantSeat !== null &&
          activeMainContestantSeat !== cfg.seatId
        );

        // Extract submitted answer & response time for 3D Podium scoreboard (cleared when summary active or round ends)
        let submittedAnswer: string | undefined;
        let responseTimeSec: number | undefined;

        const hidePodiumAnswer = Boolean(state?.summaryState?.active) || state?.stage !== "playing";

        const isTangToc = !hidePodiumAnswer && state?.currentRound === "tangToc" && Boolean(state?.tangToc);
        if (isTangToc && state?.tangToc) {
          const tt = state.tangToc;
          if (tt.phase !== "idle") {
            const ttTimer = tt.timer;
            const isTimerExpired = Boolean(
              ttTimer && (
                ttTimer.remainingMs <= 0 ||
                (ttTimer.startedAt && serverNow && (serverNow() - ttTimer.startedAt >= ttTimer.totalMs))
              )
            );
            const isRevealPhase = tt.phase === "ranking" || tt.phase === "graded" || tt.phase === "waitingAnswer";

            if (isTimerExpired || isRevealPhase) {
              const sub = tt.submissions?.[cfg.seatId];
              const rankItem = tt.ranking?.find((r) => r.seat === cfg.seatId);
              if (sub && sub.answer) {
                submittedAnswer = sub.answer;
                responseTimeSec = sub.ms ? sub.ms / 1000 : undefined;
              } else if (rankItem && rankItem.answer) {
                submittedAnswer = rankItem.answer;
                responseTimeSec = rankItem.ms ? rankItem.ms / 1000 : undefined;
              }
            }
          }
        }

        const isVcnv = !hidePodiumAnswer && state?.currentRound === "vcnv" && Boolean(state?.vcnv);
        if (isVcnv && state?.vcnv) {
          const vcnv = state.vcnv;
          if (vcnv.phase !== "done" && vcnv.phase !== "grid") {
            const vcnvTimer = vcnv.timer;
            const isTimerExpired = Boolean(
              vcnvTimer && (
                vcnvTimer.remainingMs <= 0 ||
                (vcnvTimer.startedAt && serverNow && (serverNow() - vcnvTimer.startedAt >= vcnvTimer.totalMs))
              )
            );
            const isRevealPhase = vcnv.phase === "answers" || Boolean(vcnv.answersRevealed);

            if (isTimerExpired || isRevealPhase) {
              const ans = vcnv.answers?.[cfg.seatId];
              if (ans && ans.text) {
                submittedAnswer = ans.text;
                responseTimeSec = ans.ms ? ans.ms / 1000 : undefined;
              }
            }
          }
        }

        const isClassic = state?.themeMode === "o26_classic";
        const kd = state?.khoiDong;
        const curSeg = kd?.segments?.[kd.segIdx];
        const isKdSoloTurn = Boolean(
          state?.currentRound === "khoiDong" &&
          kd?.started &&
          kd?.phase !== "intro" &&
          kd?.phase !== "segmentDone" &&
          curSeg?.kind === "solo" &&
          curSeg.seat === cfg.seatId
        );
        const isTurn = isKdSoloTurn || (activeMainContestantSeat !== null && activeMainContestantSeat === cfg.seatId);

        return (
          <ContestantPodium
            key={cfg.seatId}
            seatId={cfg.seatId}
            name={name}
            score={score}
            school={school}
            isEntrancePhase={isEntrancePhase}
            screenMode={screenMode}
            showFigure={showFigure}
            quality={quality}
            position={cfg.pos}
            rotationY={cfg.rotY}
            isBuzzed={isBuzzed}
            screenFadeProgress={screenFadeProgress}
            liveFactor={liveFactor}
            isDimmed={isDimmed}
            isClassic={isClassic}
            submittedAnswer={submittedAnswer}
            responseTimeSec={responseTimeSec}
            isTurn={isTurn}
            gesture={summaryGesture}
            gestureProgress={summaryGestureProg}
            state={state}
          />
        );
      })}
      </group>
    </group>
  );
}
