"use client";

import { paintOlympiaBackdropCanvas } from "./backdropArtwork";

import React, { useMemo, useRef, useEffect } from "react";
import * as THREE from "three";
import { useThree, useFrame } from "@react-three/fiber";
import { BroadcastCameras } from "./BroadcastCameras";
import { getContestantPodiumWorldPos } from "./CameraController";

interface StudioLightingProps {
  screenFadeProgress?: number;
  stageFadeProgress?: number;
  audienceFadeProgress?: number;
  quality?: "HIGH" | "MEDIUM" | "LIGHT";
  isVeDichDimmed?: boolean;
  isSoloKd?: boolean;
  activeMainContestantSeat?: number | null;
  is5sBuzzerChasing?: boolean;
  spotlightChaseIndex?: number;
  spotlightChaseIndices?: number[];
  lockedSpotlightSeat?: number | null;
  introStartedAt?: number | null;
  serverNow?: () => number;
  camAngle?: number;
  ptzZoom?: number;
  pushInProgress?: number;
  // Pre-match Idle State & Grandstand Illumination
  isIdle?: boolean;
  idleFadeProgress?: number;
  isGrandstandFullLit?: boolean;
  totalSeats?: number;
  isEntranceActive?: boolean;
  isAwardsActive?: boolean;
  kdStartCooldownUntil?: number | null;
  currentRound?: string | null;
  ptzYaw?: number;
}

const CONTESTANT_POSITIONS: Array<[number, number, number]> = [
  [-6.38, 0.22, -2.20], // TS 1
  [-6.05, 0.22, -3.13], // TS 2
  [-5.59, 0.22, -4.01], // TS 3
  [-5.01, 0.22, -4.80], // TS 4
  [-4.31, 0.22, -5.50], // TS 5
  [-3.51, 0.22, -6.09], // TS 6
  [-2.64, 0.22, -6.55], // TS 7
  [-1.70, 0.22, -6.88], // TS 8
];

/**
 * Milestone 3: MC Stage Lighting Rig & Visibility Specification (Requirement R3)
 * Calibrated for Three.js v0.186 physically-correct distance attenuation:
 * - MC Key Light: Warm white #fff5e6, elevated intensity (14.0 -> 22.0), decay 0.5 (reduced falloff over 5.4m)
 * - MC Fill Light: Warm white #fffaf0, elevated intensity (6.0 -> 10.0), decay 0.8
 * - MC Rim Light: Clean daylight #ffffff, intensity (4.0 -> 6.5), decay 1.2
 * - MC Desk Local Downlight: Overhead pointLight at [3.12, 2.40, -6.40], intensity 7.0 * liveFactor, distance 7.0, decay 1.0
 */
export const MC_LIGHTING_RIG_CONFIG = {
  keyLight: {
    position: [4.33, 5.20, -3.40] as [number, number, number],
    targetPosition: [2.83, 1.35, -6.85] as [number, number, number],
    color: "#fff5e6",
    minIntensity: 14.0,
    maxIntensity: 22.0,
    decay: 0.5,
    angle: 0.52,
    penumbra: 0.45,
    distance: 14,
  },
  fillLight: {
    position: [1.13, 4.80, -3.60] as [number, number, number],
    targetPosition: [2.83, 1.35, -6.85] as [number, number, number],
    color: "#fffaf0",
    minIntensity: 6.0,
    maxIntensity: 10.0,
    decay: 0.8,
    angle: 0.60,
    penumbra: 0.55,
    distance: 13,
  },
  rimLight: {
    position: [2.83, 5.60, -8.80] as [number, number, number],
    targetPosition: [2.83, 1.45, -6.85] as [number, number, number],
    color: "#ffffff",
    minIntensity: 4.0,
    maxIntensity: 6.5,
    decay: 1.2,
    angle: 0.45,
    penumbra: 0.50,
    distance: 10,
  },
  deskDownlight: {
    position: [2.85, 2.40, -6.40] as [number, number, number],
    color: "#fff5e6",
    baseIntensity: 7.0,
    distance: 7.0,
    decay: 1.0,
  },
} as const;

/**
 * TargetedSpotLight:
 * Fixes Three.js / React Three Fiber `<spotLight>` target disconnection bug.
 * Three.js requires `spotLight.target` to be mounted in the scene graph (`<primitive object={targetObj} />`)
 * for its world matrix and orientation to be computed properly. Without this, spotlights default to (0,0,0).
 */
export interface TargetedSpotLightProps {
  position: [number, number, number];
  targetPosition: [number, number, number];
  intensity: number;
  color: THREE.Color | string;
  angle?: number;
  penumbra?: number;
  distance?: number;
  decay?: number;
  castShadow?: boolean;
}

export function TargetedSpotLight({
  position,
  targetPosition,
  intensity,
  color,
  angle = 0.52,
  penumbra = 0.45,
  distance = 15,
  decay = 1.5,
  castShadow = false,
}: TargetedSpotLightProps) {
  const targetObj = useMemo(() => {
    const obj = new THREE.Object3D();
    obj.position.set(targetPosition[0], targetPosition[1], targetPosition[2]);
    obj.updateMatrixWorld();
    return obj;
  }, [targetPosition[0], targetPosition[1], targetPosition[2]]);

  return (
    <>
      <primitive object={targetObj} />
      <spotLight
        position={position}
        target={targetObj}
        intensity={intensity}
        color={color}
        angle={angle}
        penumbra={penumbra}
        distance={distance}
        decay={decay}
        castShadow={castShadow}
      />
    </>
  );
}

/**
 * Official Olympia Laurel Wreath Canvas Decal on Central Stage Floor.
 * Features:
 * - VÒNG NGUYỆT QUẾ ONLY (No extra text, pure wreath).
 * - High-res 2048x2048 canvas covering the central platform with concentric radar tracks,
 *   glowing cyan perimeter ring, championship gold ring, and symmetrical twin golden laurel branches.
 */
export function createFloorLaurelWreathCanvas(): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = 1024;
  canvas.height = 1024;
  const ctx = canvas.getContext("2d");
  if (!ctx) return canvas;
  ctx.scale(0.5, 0.5);

  const cx = 1024;
  const cy = 1024;

  ctx.clearRect(0, 0, 2048, 2048);

  // 1. Glossy Obsidian Circle Base
  const baseGrad = ctx.createRadialGradient(cx, cy, 100, cx, cy, 980);
  baseGrad.addColorStop(0, "rgba(8, 20, 48, 0.95)");
  baseGrad.addColorStop(0.7, "rgba(4, 10, 28, 0.98)");
  baseGrad.addColorStop(1, "rgba(2, 5, 16, 0.99)");
  ctx.fillStyle = baseGrad;
  ctx.beginPath();
  ctx.arc(cx, cy, 980, 0, Math.PI * 2);
  ctx.fill();

  // 2. Outer Segmented Radar Track with 72 Ticks
  ctx.save();
  ctx.strokeStyle = "rgba(0, 240, 255, 0.6)";
  ctx.lineWidth = 3;
  for (let i = 0; i < 72; i++) {
    const angle = (i / 72) * Math.PI * 2;
    const r1 = 940;
    const r2 = i % 6 === 0 ? 965 : 952;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(angle) * r1, cy + Math.sin(angle) * r1);
    ctx.lineTo(cx + Math.cos(angle) * r2, cy + Math.sin(angle) * r2);
    ctx.stroke();
  }
  ctx.restore();

  // 3. Radiant Cyan Neon Perimeter Ring
  ctx.save();
  ctx.strokeStyle = "rgba(0, 240, 255, 0.85)";
  ctx.lineWidth = 14;
  ctx.shadowColor = "#00f0ff";
  ctx.shadowBlur = 35;
  ctx.beginPath();
  ctx.arc(cx, cy, 900, 0, Math.PI * 2);
  ctx.stroke();

  // 4. Inner Championship Gold Track Ring
  ctx.strokeStyle = "rgba(255, 215, 0, 0.75)";
  ctx.lineWidth = 7;
  ctx.shadowColor = "#ffd700";
  ctx.shadowBlur = 22;
  ctx.beginPath();
  ctx.arc(cx, cy, 760, 0, Math.PI * 2);
  ctx.stroke();

  // 5. Segmented Cyan Ring (Dashed HUD circle)
  ctx.setLineDash([24, 16]);
  ctx.strokeStyle = "rgba(56, 189, 248, 0.55)";
  ctx.lineWidth = 4;
  ctx.shadowBlur = 10;
  ctx.beginPath();
  ctx.arc(cx, cy, 620, 0, Math.PI * 2);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.restore();

  // 6. Draw Laurel Wreath Leaves (VÒNG NGUYỆT QUẾ ONLY - Grand Metallic Gold with Cyan Aura)
  const leafCount = 22;
  const wreathRadius = 600;

  for (const side of [-1, 1]) {
    ctx.save();
    ctx.shadowColor = "#ffd700";
    ctx.shadowBlur = 35;

    for (let i = 0; i < leafCount; i++) {
      const frac = i / (leafCount - 1);
      const ang = Math.PI * 0.5 + side * (frac * Math.PI * 0.85);
      const r = wreathRadius + Math.sin(frac * Math.PI) * 110;
      const lx = cx + Math.cos(ang) * r;
      const ly = cy + Math.sin(ang) * r;

      const leafRot = ang + side * (Math.PI * 0.44 + frac * 0.22);
      const leafScale = 80 + Math.sin(frac * Math.PI) * 50;

      ctx.save();
      ctx.translate(lx, ly);
      ctx.rotate(leafRot);

      const leafGrad = ctx.createLinearGradient(-leafScale, 0, leafScale, 0);
      leafGrad.addColorStop(0, "#ffffff");
      leafGrad.addColorStop(0.20, "#fffbd0");
      leafGrad.addColorStop(0.50, "#ffd700");
      leafGrad.addColorStop(0.85, "#b45309");
      leafGrad.addColorStop(1, "#00f0ff");

      ctx.fillStyle = leafGrad;
      ctx.beginPath();
      ctx.ellipse(0, 0, leafScale, leafScale * 0.46, 0, 0, Math.PI * 2);
      ctx.fill();

      // Leaf spine highlight
      ctx.strokeStyle = "#ffffff";
      ctx.lineWidth = 5;
      ctx.shadowBlur = 8;
      ctx.shadowColor = "#ffffff";
      ctx.beginPath();
      ctx.moveTo(-leafScale * 0.8, 0);
      ctx.lineTo(leafScale * 0.8, 0);
      ctx.stroke();

      ctx.restore();

      // Golden berries between leaves
      if (i % 2 === 1 && i < leafCount - 2) {
        ctx.save();
        const berryR = r - 55;
        const bx = cx + Math.cos(ang) * berryR;
        const by = cy + Math.sin(ang) * berryR;
        ctx.fillStyle = "#ffe066";
        ctx.shadowColor = "#ffd700";
        ctx.shadowBlur = 18;
        ctx.beginPath();
        ctx.arc(bx, by, 14, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    }

    // Stem ribbon at bottom
    ctx.strokeStyle = "#ffd700";
    ctx.lineWidth = 18;
    ctx.shadowBlur = 24;
    ctx.beginPath();
    ctx.arc(cx, cy, wreathRadius, Math.PI * 0.5 - 0.28, Math.PI * 0.5 + 0.28);
    ctx.stroke();

    ctx.restore();
  }

  // Golden bow knot at bottom center
  ctx.save();
  ctx.fillStyle = "#ffd700";
  ctx.shadowColor = "#ffd700";
  ctx.shadowBlur = 26;
  ctx.beginPath();
  ctx.arc(cx, cy + wreathRadius + 15, 28, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  return canvas;
}

/**
 * Smoothstep outer radius profile for the unified raised dais platform.
 * Standard contestant & stage-right arc uses R = 7.60m, while the rear MC portal bay
 * across [0.26π, 0.56π] extends smoothly to R = 9.20m at Y = 0.22m so both portal legs
 * and the starry backdrop (0.307π..0.542π, r <= 9.15m) sit solidly on the dais.
 */
export function getOuterDaisRadius(a: number): number {
  if (a <= 0.23 * Math.PI || a >= 0.59 * Math.PI) return 7.60;
  if (a < 0.26 * Math.PI) {
    const t = (a - 0.23 * Math.PI) / (0.03 * Math.PI);
    const s = t * t * (3 - 2 * t);
    return 7.60 + (9.20 - 7.60) * s;
  }
  if (a <= 0.56 * Math.PI) return 9.20;
  const t = (a - 0.56 * Math.PI) / (0.03 * Math.PI);
  const s = t * t * (3 - 2 * t);
  return 9.20 + (7.60 - 9.20) * s;
}

/**
 * Creates 2D Annular Sector Shape for the Raised Contestant Dais
 */
function createAnnularSectorShape(
  rIn: number,
  rOut: number | ((ang: number) => number),
  startAng: number,
  endAng: number,
  segments: number = 36
): THREE.Shape {
  const shape = new THREE.Shape();
  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    const a = startAng + t * (endAng - startAng);
    const radiusOut = typeof rOut === "function" ? rOut(a) : rOut;
    const x = Math.cos(a) * radiusOut;
    const y = Math.sin(a) * radiusOut;
    if (i === 0) shape.moveTo(x, y);
    else shape.lineTo(x, y);
  }
  for (let i = segments; i >= 0; i--) {
    const t = i / segments;
    const a = startAng + t * (endAng - startAng);
    const x = Math.cos(a) * rIn;
    const y = Math.sin(a) * rIn;
    shape.lineTo(x, y);
  }
  shape.closePath();
  return shape;
}

/**
 * Creates continuous curved floor wash ribbon geometry with smooth radial falloff.
 * Outward projection: rIn is the riser seam (peak alpha = 1.0), fading smoothly to rOut (alpha = 0.0).
 * Eliminates discrete pinpoint bulbs; creates unbroken global cove lighting across the entire cluster.
 */
function createAnnularGlowGeometry(
  rIn: number,
  rOut: number,
  startAng: number,
  endAng: number,
  segments: number = 64,
  yFloor: number = 0.005
): THREE.BufferGeometry {
  const geom = new THREE.BufferGeometry();
  const positions: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];

  const rings = 8;
  for (let rIdx = 0; rIdx <= rings; rIdx++) {
    const rT = rIdx / rings;
    const r = rIn + rT * (rOut - rIn);
    // Peak under cove lip at r = rIn (rT = 0.0, alpha = 1.0),
    // fading smoothly outwards to the dark floor at r = rOut (rT = 1.0, alpha = 0.0)
    // Neutral monochrome alpha mask so mesh material color dynamically tints the ribbon (Cyan/Red)
    const alpha = Math.pow(Math.max(0, 1.0 - rT), 1.8);
    const red = alpha;
    const green = alpha;
    const blue = alpha;

    for (let sIdx = 0; sIdx <= segments; sIdx++) {
      const sT = sIdx / segments;
      const ang = startAng + sT * (endAng - startAng);
      const x = Math.cos(ang) * r;
      const y = yFloor;
      const z = -Math.sin(ang) * r - 0.5;

      positions.push(x, y, z);
      colors.push(red, green, blue);
    }
  }

  for (let rIdx = 0; rIdx < rings; rIdx++) {
    for (let sIdx = 0; sIdx < segments; sIdx++) {
      const p1 = rIdx * (segments + 1) + sIdx;
      const p2 = (rIdx + 1) * (segments + 1) + sIdx;
      const p3 = (rIdx + 1) * (segments + 1) + (sIdx + 1);
      const p4 = rIdx * (segments + 1) + (sIdx + 1);

      indices.push(p1, p2, p3);
      indices.push(p1, p3, p4);
    }
  }

  geom.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  geom.setIndex(indices);
  return geom;
}

/**
 * Creates a continuous vertical curved fascia ribbon BufferGeometry
 * for the step slot cove, exactly matching the parametric curve:
 * x = cos(ang) * radius, z = -sin(ang) * radius - 0.5
 */
function createCurvedCoveFasciaGeometry(
  radius: number,
  startAng: number,
  endAng: number,
  yBottom: number = 0.015,
  yTop: number = 0.215,
  segments: number = 64
): THREE.BufferGeometry {
  const geom = new THREE.BufferGeometry();
  const positions: number[] = [];
  const indices: number[] = [];

  for (let sIdx = 0; sIdx <= segments; sIdx++) {
    const sT = sIdx / segments;
    const ang = startAng + sT * (endAng - startAng);
    const x = Math.cos(ang) * radius;
    const z = -Math.sin(ang) * radius - 0.5;

    positions.push(x, yBottom, z);
    positions.push(x, yTop, z);
  }

  for (let sIdx = 0; sIdx < segments; sIdx++) {
    const b1 = sIdx * 2;
    const t1 = sIdx * 2 + 1;
    const b2 = (sIdx + 1) * 2;
    const t2 = (sIdx + 1) * 2 + 1;

    indices.push(b1, t1, t2);
    indices.push(b1, t2, b2);
  }

  geom.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geom.setIndex(indices);
  geom.computeVertexNormals();
  return geom;
}

/**
 * High-specular PBR Studio Epoxy Floor with Concentric Center Stage,
 * Raised Contestant Platform (+8cm step with glowing rim), and Laurel Wreath Decal.
 */
/**
 * Unified Stage Platform Analytical Geometry (Unified Dais Platform):
 * Analytically unions the main central circle (R1=3.25m, C1=[0, -0.5]) and
 * the protrusion lobe (R2=1.35m, C2=[1.8, 2.6]) into a single seamless continuous 2D shape.
 */
function createUnifiedDaisShape(): {
  shape: THREE.Shape;
  perimeterPoints: THREE.Vector3[];
  lobePoints: THREE.Vector3[];
} {
  const shape = new THREE.Shape();
  // 3D coordinates: C1 = (0, 0, -0.5), R1 = 3.25; C2 = (1.8, 0, 2.6), R2 = 1.35
  // Rotated [-PI/2, 0, 0] in 3D, so 2D y corresponds to -3D Z:
  const c1x = 0;
  const c1y = 0.5;
  const r1 = 3.25;

  const c2x = 1.8;
  const c2y = -2.6;
  const r2 = 1.35;

  const dx = c2x - c1x;
  const dy = c2y - c1y;
  const d = Math.sqrt(dx * dx + dy * dy);
  const alpha = Math.atan2(dy, dx);

  const cosTheta1 = Math.max(-1, Math.min(1, (r1 * r1 + d * d - r2 * r2) / (2 * r1 * d)));
  const theta1 = Math.acos(cosTheta1);

  const cosTheta2 = Math.max(-1, Math.min(1, (r2 * r2 + d * d - r1 * r1) / (2 * r2 * d)));
  const theta2 = Math.acos(cosTheta2);

  const perimeterPoints: THREE.Vector3[] = [];
  const lobePoints: THREE.Vector3[] = [];

  // 1. Protrusion Lobe Arc (Around C2 from Point A to Point B through front tip)
  const nLobe = 36;
  const lobeSpan = 2 * Math.PI - 2 * theta2;
  const lobeStart = alpha - Math.PI + theta2;

  for (let i = 0; i <= nLobe; i++) {
    const t = i / nLobe;
    const ang = lobeStart + t * lobeSpan;
    const x = c2x + r2 * Math.cos(ang);
    const y = c2y + r2 * Math.sin(ang);
    if (i === 0) shape.moveTo(x, y);
    else shape.lineTo(x, y);

    const pt3d = new THREE.Vector3(x, 0.185, -y);
    perimeterPoints.push(pt3d);
    lobePoints.push(pt3d);
  }

  // 2. Main Stage Circle Arc (Around C1 from Point B to Point A through stage rear)
  const nMain = 72;
  const mainSpan = 2 * Math.PI - 2 * theta1;
  const mainStart = alpha + theta1;

  for (let i = 1; i < nMain; i++) {
    const s = i / nMain;
    const ang = mainStart + s * mainSpan;
    const x = c1x + r1 * Math.cos(ang);
    const y = c1y + r1 * Math.sin(ang);
    shape.lineTo(x, y);

    const pt3d = new THREE.Vector3(x, 0.185, -y);
    perimeterPoints.push(pt3d);
  }

  shape.closePath();
  return { shape, perimeterPoints, lobePoints };
}

/**
 * Intermediate Circular Elevated Stage Tier Specification (Concentric Ring Architecture):
 * - Height: 0.065m (stepped down from dais Y = 0.188m to floor Y = 0.000m)
 * - Inner Radius: 2.45m, Outer Radius: 3.50m (unbroken 360-degree ring step)
 * - Vertical Studio Dark Satin Riser Skirt (#0f172a) with dynamic broadcast hue
 * - High-Gloss Dark Obsidian Top Deck (#020510)
 */
export const STAGE_INTERMEDIATE_TIER_CONFIG = {
  innerRadius: 2.45,
  outerRadius: 3.50,
  height: 0.065,
  elevationY: 0.065,
  center: [0.0, -0.5] as [number, number],
  sweepAngle: 2 * Math.PI,
  riserColor: "#0f172a",
  deckColor: "#020510",
};

/**
 * Stage Floor Architecture:
 * - High-Gloss Deep Obsidian Broadcast Floor Disc
 * - Intermediate Circular Elevated Tier (H = 0.065m, R = 3.50m)
 * - Cove floor wash ribbons with outward radial falloff
 * - Dedicated Laurel Wreath Vitrine pedestal plinth (Y = 0.180m)
 */
export function StudioFloor({
  stageFadeProgress = 0,
  quality = "HIGH",
  liveFactor = 1.0,
  introStartedAt = null,
  isIdle = false,
  serverNow,
}: {
  stageFadeProgress?: number;
  quality?: "HIGH" | "MEDIUM" | "LIGHT";
  liveFactor?: number;
  introStartedAt?: number | null;
  isIdle?: boolean;
  serverNow?: () => number;
}) {
  const vitrineOpacity = useMemo(() => {
    if (isIdle && !introStartedAt) return 0.0;
    if (introStartedAt != null) {
      const nowMs = serverNow ? serverNow() : Date.now();
      const elapsedSec = Math.max(0, (nowMs - introStartedAt) / 1000);
      if (elapsedSec < 6.0) return 0.0;
      if (elapsedSec < 9.8) {
        const u = Math.min(1.0, Math.max(0.0, (elapsedSec - 6.0) / 3.8));
        return u * u * (3 - 2 * u);
      }
      return 1.0;
    }
    return 1.0;
  }, [isIdle, introStartedAt, serverNow]);

  const ringColor = useMemo(() => {
    const blue = new THREE.Color("#1d4ed8");
    const crimson = new THREE.Color("#cc1122");
    const baseColor = blue.clone().lerp(crimson, Math.max(0.0, Math.min(1.0, stageFadeProgress)));
    const darkDormant = new THREE.Color("#020712");
    return darkDormant.lerp(baseColor, Math.max(0.0, Math.min(1.0, liveFactor)));
  }, [stageFadeProgress, liveFactor]);

  const goldColor = new THREE.Color("#ffd700");

  // ─────────────────────────────────────────────────────────────────────────
  // INTERMEDIATE CIRCULAR ELEVATED TIER (R1 Broadcast Architecture)
  // Height H = 0.065m (~1/3 dais 0.188m), concentric at [0, -0.5], Rin = 2.45m, Rout = 3.50m
  // ─────────────────────────────────────────────────────────────────────────
  const intermediateTierRiserGeom = useMemo(
    () => new THREE.CylinderGeometry(3.50, 3.50, 0.065, 128, 1, true),
    []
  );

  const intermediateTierDeckGeom = useMemo(
    () => new THREE.RingGeometry(2.45, 3.50, 128),
    []
  );

  const intermediateTierRimTrimGeom = useMemo(
    () => new THREE.RingGeometry(3.485, 3.515, 128),
    []
  );

  const intermediateTierBaseTrimGeom = useMemo(
    () => new THREE.RingGeometry(3.485, 3.515, 128),
    []
  );

  // Dedicated Laurel Wreath Vitrine Pedestal Plinth at [1.80, 0.09, 2.60] (Y = 0.180m top)
  const vitrinePlinthGeom = useMemo(
    () => new THREE.CylinderGeometry(0.55, 0.55, 0.18, 48),
    []
  );
  const vitrinePlinthRimTrimGeom = useMemo(
    () => new THREE.RingGeometry(0.535, 0.565, 48),
    []
  );
  const vitrinePlinthBaseTrimGeom = useMemo(
    () => new THREE.RingGeometry(0.535, 0.565, 48),
    []
  );

  // Cove Floor Wash Ribbons (Outward projecting dynamic colored wash with 1.8 polynomial falloff)
  // 1. Intermediate Tier Cove Wash: R = 3.50m -> 4.15m outward onto glossy floor
  const coveIntermediateFloorGlowGeom = useMemo(
    () => createAnnularGlowGeometry(3.50, 4.15, 0, Math.PI * 2, 64, 0.005),
    []
  );

  // 2. Central Dais Cove Wash: R = 2.45m -> 2.85m outward onto intermediate deck
  const coveCenterFloorGlowGeom = useMemo(
    () => createAnnularGlowGeometry(2.45, 2.85, 0, Math.PI * 2, 64, 0.075),
    []
  );

  // Raised Unified Stage Dais Extruded Geometry (top flush at Y = 0.22m with bevelThickness=0.02 at y=-0.01)
  const daisGeometry = useMemo(() => {
    const shape = createAnnularSectorShape(5.2, getOuterDaisRadius, -0.08 * Math.PI, 1.28 * Math.PI, 256);
    return new THREE.ExtrudeGeometry(shape, {
      depth: 0.21,
      bevelEnabled: true,
      bevelSegments: 2,
      steps: 1,
      bevelSize: 0.03,
      bevelThickness: 0.02,
    });
  }, []);

  // Step-light points along the continuous front edge of the unified dais platform (r = 5.2m)
  const stepLightPoints = useMemo(() => {
    const pts: THREE.Vector3[] = [];
    const count = 112;
    const startAng = -0.08 * Math.PI;
    const endAng = 1.28 * Math.PI;
    for (let i = 0; i <= count; i++) {
      const t = i / count;
      const a = startAng + t * (endAng - startAng);
      const x = Math.cos(a) * 5.22;
      const z = -Math.sin(a) * 5.22;
      pts.push(new THREE.Vector3(x, 0.215, z - 0.5));
    }
    return pts;
  }, []);

  // 3D Volumetric Glowing Neon Tube along the curved front step lip of the unified platform (R = 5.20m, Y = 0.215m)
  const daisCoveTubeGeom = useMemo(() => {
    const curve = new THREE.CatmullRomCurve3(stepLightPoints, false);
    return new THREE.TubeGeometry(curve, 112, 0.022, 12, false);
  }, [stepLightPoints]);

  // Recessed Metallic Trim / Casing along the upper lip of the cove (R = 5.23m, Y = 0.224m)
  const daisCoveTrimGeom = useMemo(() => {
    const trimPoints = stepLightPoints.map((p) => new THREE.Vector3(p.x * 1.002, 0.224, (p.z + 0.5) * 1.002 - 0.5));
    const curve = new THREE.CatmullRomCurve3(trimPoints, false);
    return new THREE.TubeGeometry(curve, 112, 0.015, 8, false);
  }, [stepLightPoints]);

  // Continuous Global Floor Cove Light Glow Ribbons (Unbroken luminous cyan sheets)
  const coveLeftFloorGlowGeom = useMemo(
    () => createAnnularGlowGeometry(5.20, 4.80, 0.50 * Math.PI, 1.28 * Math.PI, 64, 0.005),
    []
  );

  // Continuous Curved Cove Vertical Fascia Backplate inside the unified slot [-0.08π, 1.28π]
  const coveLeftFasciaGeom = useMemo(
    () => createCurvedCoveFasciaGeometry(5.21, -0.08 * Math.PI, 1.28 * Math.PI, 0.015, 0.215, 112),
    []
  );

  const coveRightFloorGlowGeom = useMemo(
    () => createAnnularGlowGeometry(5.20, 4.80, -0.08 * Math.PI, 0.50 * Math.PI, 64, 0.005),
    []
  );

  return (
    <group position={[0, -0.01, 0]}>
      {/* ── 1. MAIN GLOSSY DEEP SAPPHIRE BROADCAST FLOOR DISC (MICA/ACRYLIC) ── */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <circleGeometry args={[26, quality === "LIGHT" ? 32 : 64]} />
        <meshStandardMaterial
          color="#060e22"
          roughness={0.14}
          metalness={0.42}
          emissive="#091834"
          emissiveIntensity={0.32}
          envMapIntensity={1.15}
          side={THREE.DoubleSide}
        />
      </mesh>

      {/* ── 2. INTERMEDIATE CIRCULAR ELEVATED TIER (H = 0.065m, R = 3.50m, Concentric at [0, -0.5]) ── */}
      <group position={[0, 0.01, -0.5]}>
        {/* Vertical Dark Satin Riser Skirt (Spans Y = 0.000m to 0.065m with dynamic broadcast hue) */}
        <mesh position={[0, 0.0325, 0]}>
          <primitive object={intermediateTierRiserGeom} attach="geometry" />
          <meshStandardMaterial
            color="#0f172a"
            emissive={ringColor}
            emissiveIntensity={0.15}
            roughness={0.55}
            metalness={0.20}
            side={THREE.DoubleSide}
          />
        </mesh>

        {/* Top Deck Surface (Annular ring Rin = 2.45m to Rout = 3.50m at Y = 0.065m, High-gloss dark sapphire) */}
        <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.065, 0]} receiveShadow={true}>
          <primitive object={intermediateTierDeckGeom} attach="geometry" />
          <meshStandardMaterial
            color="#040c20"
            roughness={0.055}
            metalness={0.65}
            emissive="#061634"
            emissiveIntensity={0.20}
            envMapIntensity={2.0}
            side={THREE.DoubleSide}
          />
        </mesh>

        {/* Upper Rim Neon Contour Trim (Y = 0.0655m) */}
        <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.0655, 0]}>
          <primitive object={intermediateTierRimTrimGeom} attach="geometry" />
          <meshBasicMaterial
            color={ringColor}
            side={THREE.DoubleSide}
            depthWrite={false}
            polygonOffset
            polygonOffsetFactor={-2}
            polygonOffsetUnits={-2}
          />
        </mesh>

        {/* Lower Base Neon Contour Trim (Y = 0.008m) */}
        <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.008, 0]}>
          <primitive object={intermediateTierBaseTrimGeom} attach="geometry" />
          <meshBasicMaterial
            color={ringColor}
            side={THREE.DoubleSide}
            depthWrite={false}
            polygonOffset
            polygonOffsetFactor={-2}
            polygonOffsetUnits={-2}
          />
        </mesh>
      </group>

      {/* ── 2B. LAUREL WREATH VITRINE PEDESTAL PLINTH (Base elevation Y = 0.18m for vitrine reveal contract) ── */}
      <group position={[1.80, 0.00, 2.60]}>
        <mesh position={[0, 0.09, 0]}>
          <cylinderGeometry args={[0.55, 0.55, 0.18, 48]} />
          <meshStandardMaterial
            color="#0b172e"
            roughness={0.20}
            metalness={0.80}
            envMapIntensity={2.5}
          />
        </mesh>
        {/* Plinth Upper Glowing Neon Trim (Y = 0.181m) */}
        <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.181, 0]}>
          <primitive object={vitrinePlinthRimTrimGeom} attach="geometry" />
          <meshBasicMaterial color={ringColor} side={THREE.DoubleSide} depthWrite={false} polygonOffset polygonOffsetFactor={-2} />
        </mesh>
        {/* Plinth Base Neon Trim (Y = 0.008m) */}
        <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.008, 0]}>
          <primitive object={vitrinePlinthBaseTrimGeom} attach="geometry" />
          <meshBasicMaterial color={ringColor} side={THREE.DoubleSide} depthWrite={false} polygonOffset polygonOffsetFactor={-2} />
        </mesh>
      </group>

      {/* Note: Floor lighting is strictly concentrated inside cove recesses to eliminate messy wash, exactly matching VTV3 Broadcast (Images 3 & 4). */}

      {/* ── 2B. LAUREL WREATH VITRINE PROTRUSION LIGHTING ── */}
      {/* Upward Floor Light illuminating Laurel Wreath Cloche from base plinth (soft warm glow, no harsh floor cone) */}
      <pointLight
        position={[1.8, 0.45, 2.6]}
        color="#fef08a"
        intensity={THREE.MathUtils.lerp(0.2, 1.2, liveFactor) * vitrineOpacity}
        distance={2.0}
      />
      {/* Soft Fill Broadcast Keylight from overhead (Wide diffused cone, zero harsh lines) */}
      <TargetedSpotLight
        position={[1.8, 7.5, 2.6]}
        targetPosition={[1.8, 0.80, 2.6]}
        color="#fff7ed"
        intensity={3.5 * liveFactor * vitrineOpacity}
        distance={12}
        angle={0.48}
        penumbra={0.85}
        castShadow={false}
      />

      {/* Redundant lower floor laurel decal removed to prevent z-fighting and bleed-through. Official floor decal is managed exclusively by CenterFloorStage with full transition control. */}

      {/* ── 4. RAISED UNIFIED DAIS PLATFORM (+8cm step, Y = 0.22m, Dark Satin Riser Skirt) ── */}
      {/* Continuous dais spanning [-0.08π, 1.28π] with integral R=9.00m rear MC Portal bay */}
      <group position={[0, 0, -0.5]} rotation={[-Math.PI / 2, 0, 0]}>
        <mesh geometry={daisGeometry} receiveShadow={true}>
          {/* Top & bottom surfaces */}
          <meshStandardMaterial
            attach="material-0"
            color="#030718"
            metalness={0.05}
            roughness={0.09}
            envMapIntensity={1.8}
          />
          {/* Vertical dark satin riser skirt (Lit by dynamic blue/red global cove lighting, restrained broadcast look) */}
          <meshStandardMaterial
            attach="material-1"
            color="#0f172a"
            emissive={ringColor}
            emissiveIntensity={0.15}
            roughness={0.55}
            metalness={0.20}
          />
        </mesh>
      </group>

      {/* ── 4B. UNIFIED DAIS COVE LIGHTING (ĐÈN RỌI SÁNG LIỀN MẠCH [-0.08π, 1.28π]) ── */}
      {/* 1. Volumetric 3D Glowing Neon Tube inside the continuous step cove slot */}
      <mesh geometry={daisCoveTubeGeom}>
        <meshBasicMaterial color={ringColor} />
      </mesh>

      {/* 2. Dark Acrylic Casing Trim along the upper lip of the cove */}
      <mesh geometry={daisCoveTrimGeom}>
        <meshStandardMaterial color="#0b1220" metalness={0.20} roughness={0.25} />
      </mesh>

      {/* 3. Continuous Glowing Cove Fascia Backplate inside the unified slot (100% parametric fit) */}
      <mesh geometry={coveLeftFasciaGeom}>
        <meshStandardMaterial
          color={ringColor}
          emissive={ringColor}
          emissiveIntensity={0.75}
          roughness={0.45}
          metalness={0.10}
          side={THREE.DoubleSide}
        />
      </mesh>

      {/* 5. Global Diffuse Overhead Fill Light for Left Contestant Cluster (Synchronized with stage lighting color) */}
      <pointLight position={[-4.2, 2.5, -2.8]} color={ringColor} intensity={2.0 * liveFactor} distance={8} decay={1.6} />

      {/* Global Diffuse Overhead Fill Light for Right Stage Cluster (Synchronized with stage lighting color) */}
      <pointLight position={[4.2, 2.5, -2.8]} color={ringColor} intensity={2.0 * liveFactor} distance={8} decay={1.6} />
    </group>
  );
}

/**
 * Authentic Deep Sapphire to Navy Blue Gradient Studio Cyclorama Canvas
 * Provides a continuous, seamless, unblocked 360-degree broadcast backdrop
 * with dramatic contrast and dark surroundings.
 */
function createStudioCycGradientCanvas(): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 128;
  const ctx = canvas.getContext("2d");
  if (!ctx) return canvas;
  ctx.scale(0.25, 0.25);

  // 1. Vertical linear gradient from floor up to ceiling - dark sapphire to void
  const vGrad = ctx.createLinearGradient(0, 512, 0, 0);
  vGrad.addColorStop(0.0, "#030e28"); // deep sapphire floor horizon
  vGrad.addColorStop(0.20, "#010718"); // deep midnight navy
  vGrad.addColorStop(0.50, "#00030a"); // near black
  vGrad.addColorStop(1.0, "#000104"); // pure deep void ceiling junction
  ctx.fillStyle = vGrad;
  ctx.fillRect(0, 0, 2048, 512);

  // 2. Wide subtle atmospheric deep royal navy halo across the rear stage center (X=0, Z=-R)
  const glowGrad = ctx.createRadialGradient(1024, 280, 20, 1024, 280, 850);
  glowGrad.addColorStop(0.0, "rgba(29, 78, 216, 0.12)");
  glowGrad.addColorStop(0.40, "rgba(2, 20, 60, 0.08)");
  glowGrad.addColorStop(1.0, "rgba(0, 0, 0, 0)");
  ctx.fillStyle = glowGrad;
  ctx.fillRect(0, 0, 2048, 512);

  return canvas;
}

/**
 * Studio Perimeter Walls with 8 Horizontal Radiant Cyan/Red Broadcast Neon Bands
 * (Matching authentic VTV3 Studio S14 broadcast photos, zero vertical fin clutter, ultra-optimized)
 */
export function StudioWalls({
  stageFadeProgress = 0,
  liveFactor = 1.0,
}: {
  stageFadeProgress?: number;
  liveFactor?: number;
}) {
  const wallLightColor = useMemo(() => {
    const blue = new THREE.Color("#1d4ed8");
    const crimson = new THREE.Color("#cc1122");
    const baseColor = blue.clone().lerp(crimson, Math.max(0.0, Math.min(1.0, stageFadeProgress)));
    const darkDormant = new THREE.Color("#020712");
    return darkDormant.lerp(baseColor, Math.max(0.0, Math.min(1.0, liveFactor)));
  }, [stageFadeProgress, liveFactor]);

  // 8 Parallel Horizontal Neon Bands from Y = 1.2m to 8.6m
  const horizontalBandHeights = useMemo(() => [1.2, 2.2, 3.2, 4.2, 5.3, 6.4, 7.5, 8.6], []);

  // Pre-rendered 360-degree deep sapphire to navy gradient canvas texture
  const cycTexture = useMemo(() => {
    if (typeof document === "undefined") return null;
    const canvas = createStudioCycGradientCanvas();
    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.generateMipmaps = true;
    return tex;
  }, []);

  return (
    <group>
      {/* 360-Degree Seamless Deep Sapphire Studio Cyc Enclosure (Zero Gap, 100% Sealed) */}
      <mesh position={[0, 6.0, -1.0]} rotation={[0, 0, 0]}>
        <cylinderGeometry args={[20.5, 20.5, 13, 64, 1, true, 0, Math.PI * 2]} />
        <meshBasicMaterial
          map={cycTexture ?? undefined}
          color={cycTexture ? "#ffffff" : "#030c24"}
          side={THREE.BackSide}
          toneMapped={false}
        />
      </mesh>

      {/* 8 Horizontal Glowing Neon Bands along Cyc Wall (Wrapping 360 degrees seamlessly, synchronized Deep Royal Navy / Deep Crimson) */}
      {horizontalBandHeights.map((h, idx) => (
        <mesh key={`band-${idx}`} position={[0, h, -1.0]} renderOrder={-1}>
          <cylinderGeometry args={[20.42, 20.42, 0.032, 64, 1, true, 0, Math.PI * 2]} />
          <meshBasicMaterial
            color={wallLightColor}
            side={THREE.DoubleSide}
            transparent
            opacity={0.70}
            depthWrite={false}
          />
        </mesh>
      ))}
    </group>
  );
}

/**
 * Realistic VTV3 Studio S14 Broadcast Ceiling Truss & Lighting Network (Y = 6.2m)
 * Features:
 * - Lowered from 11.5m to 6.2m to tightly frame the upper broadcast camera view
 * - Dual concentric circular aluminum trusses (R = 5.2m and R = 8.6m) with cross-lacing
 * - Outer rectangular boundary box-trusses (18m x 15m)
 * - 8 radial connecting structural cross-beams
 * - 16 suspended broadcast stage luminaires (Fresnel spotlights with clamps, barndoors & lenses)
 * - Visible metal specular finish even when studio is dimmed
 */
/**
 * Broadcast Volumetric Light Beam Cone:
 * Projects a delicate, hazy, misty volumetric white beam through the atmosphere
 * with soft vertical gradient falloff and edge attenuation (eliminating flat/solid cone edges).
 */
function VolumetricLightBeam({
  start,
  target,
  color = "#ffffff",
  opacity = 0.020,
  radiusTop = 0.008,
  radiusBottom = 0.065,
  visible = true,
}: {
  start: [number, number, number];
  target: [number, number, number];
  color?: string;
  opacity?: number;
  radiusTop?: number;
  radiusBottom?: number;
  visible?: boolean;
}) {
  const { center, quaternion, height } = useMemo(() => {
    const s = new THREE.Vector3(...start);
    const t = new THREE.Vector3(...target);
    const dir = new THREE.Vector3().subVectors(t, s);
    const h = dir.length();
    const c = new THREE.Vector3().addVectors(s, t).multiplyScalar(0.5);
    const q = new THREE.Quaternion().setFromUnitVectors(
      new THREE.Vector3(0, 1, 0),
      dir.clone().normalize()
    );
    return { center: [c.x, c.y, c.z] as [number, number, number], quaternion: q, height: h };
  }, [start[0], start[1], start[2], target[0], target[1], target[2]]);

  const material = useMemo(() => {
    return new THREE.ShaderMaterial({
      uniforms: {
        uColor: { value: new THREE.Color(color) },
        uOpacity: { value: opacity },
      },
      vertexShader: `
        varying vec2 vUv;
        varying vec3 vNormal;
        varying vec3 vViewPosition;

        void main() {
          vUv = uv;
          vNormal = normalize(normalMatrix * normal);
          vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
          vViewPosition = -mvPosition.xyz;
          gl_Position = projectionMatrix * mvPosition;
        }
      `,
      fragmentShader: `
        uniform vec3 uColor;
        uniform float uOpacity;
        varying vec2 vUv;
        varying vec3 vNormal;
        varying vec3 vViewPosition;

        void main() {
          // Extremely soft vertical falloff: fade in from fixture, fade out before touching floor/podium
          float vFade = smoothstep(0.0, 0.22, vUv.y) * smoothstep(1.0, 0.88, vUv.y);
          // Radial Fresnel edge feathering: eliminates flat solid cone silhouette
          vec3 normal = normalize(vNormal);
          vec3 viewDir = normalize(vViewPosition);
          float edgeFade = pow(clamp(abs(dot(normal, viewDir)), 0.0, 1.0), 2.2);
          float alpha = uOpacity * vFade * edgeFade;
          gl_FragColor = vec4(uColor, alpha);
        }
      `,
      transparent: true,
      blending: THREE.AdditiveBlending,
      side: THREE.FrontSide,
      depthWrite: false,
      toneMapped: false,
    });
  }, []);

  useEffect(() => {
    material.uniforms.uColor.value.set(color);
    material.uniforms.uOpacity.value = opacity;
  }, [material, color, opacity]);

  return (
    <mesh position={center} quaternion={quaternion} material={material} visible={visible}>
      <cylinderGeometry args={[radiusTop, radiusBottom, height, 16, 1, true]} />
    </mesh>
  );
}

/**
 * Realistic VTV3 Studio S14 Broadcast Ceiling Truss & Lighting Network (Y = 6.2m)
 * Features:
 * - Lowered from 11.5m to 6.2m to tightly frame the upper broadcast camera view
 * - Dual concentric circular aluminum trusses (R = 5.2m and R = 8.6m) with cross-lacing
 * - Outer rectangular boundary box-trusses (18m x 15m)
 * - 8 radial connecting structural cross-beams
 * - 16 suspended broadcast stage luminaires (Fresnel spotlights with clamps, barndoors & lenses)
 * - Visible metal specular finish even when studio is dimmed
 */
export function StudioCeilingRig({ 
  isDimmed = false, 
  liveFactor = 1.0, 
  quality = "HIGH",
  currentRound = null,
  stageFadeProgress = 0,
  screenFadeProgress = 0,
  isAwardsActive = false,
}: { 
  isDimmed?: boolean; 
  liveFactor?: number; 
  quality?: "HIGH" | "MEDIUM" | "LIGHT"; 
  currentRound?: string | null;
  stageFadeProgress?: number;
  screenFadeProgress?: number;
  isAwardsActive?: boolean;
}) {
  const roundLightingTheme = useMemo(() => {
    switch (currentRound) {
      case "khoiDong":
        return {
          spotColor: "#e0f2fe",
          lensColor: "#38bdf8",
          lensEmissive: "#0284c7",
          beamColor: "#38bdf8",
          intensityMultiplier: 1.15,
        };
      case "vcnv":
        return {
          spotColor: "#c7d2fe",
          lensColor: "#818cf8",
          lensEmissive: "#4338ca",
          beamColor: "#818cf8",
          intensityMultiplier: 0.95,
        };
      case "tangToc":
        return {
          spotColor: "#fef08a",
          lensColor: "#fbbf24",
          lensEmissive: "#d97706",
          beamColor: "#fbbf24",
          intensityMultiplier: 1.25,
        };
      case "veDich":
        return {
          spotColor: "#fed7aa",
          lensColor: "#f43f5e",
          lensEmissive: "#be123c",
          beamColor: "#f43f5e",
          intensityMultiplier: 0.55,
        };
      default:
        return {
          spotColor: "#fffbeb",
          lensColor: "#e0f2fe",
          lensEmissive: "#38bdf8",
          beamColor: "#e0f2fe",
          intensityMultiplier: 1.0,
        };
    }
  }, [currentRound]);

  const effectiveFade = Math.max(0, Math.min(1, stageFadeProgress * 0.65 + screenFadeProgress * 0.35));

  const blendedCenterSpotColor = useMemo(() => {
    const base = new THREE.Color(roundLightingTheme.spotColor);
    const redSpot = new THREE.Color("#ffccd5");
    return base.lerp(redSpot, Math.max(0, Math.min(1, stageFadeProgress)) * 0.85);
  }, [roundLightingTheme.spotColor, stageFadeProgress]);

  const trussMat = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        color: "#334155",
        metalness: 0.9,
        roughness: 0.22,
      }),
    []
  );

  const fixtureBodyMat = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        color: "#0b1120",
        metalness: 0.85,
        roughness: 0.3,
      }),
    []
  );

  const fixtureLensMat = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        color: isDimmed ? "#1e293b" : roundLightingTheme.lensColor,
        emissive: isDimmed ? "#075985" : roundLightingTheme.lensEmissive,
        emissiveIntensity: isDimmed ? 0.35 : 1.6,
        roughness: 0.15,
        metalness: 0.85,
        toneMapped: false,
      }),
    [isDimmed, roundLightingTheme]
  );

  const barndoorMat = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        color: "#1e293b",
        metalness: 0.75,
        roughness: 0.4,
      }),
    []
  );

  // Shared GPU geometries & shaders for Moving-Head Volumetric Sweep Beams & Soft Floor Gobo Projections
  const sweepBeamGeom = useMemo(
    () => new THREE.CylinderGeometry(0.032, 0.44, 1.0, 12, 1, true),
    []
  );

  const sweepBeamMat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        uniforms: {
          uColor: { value: new THREE.Color("#38bdf8") },
          uOpacity: { value: 0.0 },
        },
        vertexShader: `
          varying vec2 vUv;
          varying vec3 vNormal;
          varying vec3 vViewPosition;
          void main() {
            vUv = uv;
            vNormal = normalize(normalMatrix * normal);
            vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
            vViewPosition = -mvPosition.xyz;
            gl_Position = projectionMatrix * mvPosition;
          }
        `,
        fragmentShader: `
          uniform vec3 uColor;
          uniform float uOpacity;
          varying vec2 vUv;
          varying vec3 vNormal;
          varying vec3 vViewPosition;
          void main() {
            float vFade = smoothstep(0.0, 0.18, vUv.y) * smoothstep(1.0, 0.85, vUv.y);
            vec3 normal = normalize(vNormal);
            vec3 viewDir = normalize(vViewPosition);
            float edgeFade = pow(clamp(abs(dot(normal, viewDir)), 0.0, 1.0), 1.9);
            float alpha = uOpacity * vFade * edgeFade;
            if (alpha < 0.001) discard;
            gl_FragColor = vec4(uColor, alpha);
          }
        `,
        transparent: true,
        blending: THREE.AdditiveBlending,
        side: THREE.FrontSide,
        depthWrite: false,
        toneMapped: false,
      }),
    []
  );

  const floorGoboGeom = useMemo(() => new THREE.PlaneGeometry(1.0, 1.0), []);

  const floorGoboMat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        uniforms: {
          uColor: { value: new THREE.Color("#38bdf8") },
          uOpacity: { value: 0.0 },
        },
        vertexShader: `
          varying vec2 vUv;
          void main() {
            vUv = uv;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }
        `,
        fragmentShader: `
          uniform vec3 uColor;
          uniform float uOpacity;
          varying vec2 vUv;
          void main() {
            vec2 p = (vUv - 0.5) * 2.0;
            float r2 = dot(p, p);
            if (r2 > 1.0) discard;
            float core = exp(-r2 * 5.2);
            float halo = exp(-r2 * 2.2) * 0.45;
            float mask = clamp((core + halo) * smoothstep(1.0, 0.55, sqrt(r2)), 0.0, 1.0);
            float alpha = uOpacity * mask;
            if (alpha < 0.002) discard;
            gl_FragColor = vec4(uColor * (1.0 + core * 0.45), alpha);
          }
        `,
        transparent: true,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        depthWrite: false,
        toneMapped: false,
      }),
    []
  );

  useEffect(() => {
    return () => {
      sweepBeamGeom.dispose();
      sweepBeamMat.dispose();
      floorGoboGeom.dispose();
      floorGoboMat.dispose();
    };
  }, [sweepBeamGeom, sweepBeamMat, floorGoboGeom, floorGoboMat]);

  // 8 Fixture angles around inner and outer concentric truss rings
  const fixtureAngles = useMemo(
    () => [
      0,
      Math.PI / 4,
      Math.PI / 2,
      (3 * Math.PI) / 4,
      Math.PI,
      (5 * Math.PI) / 4,
      (3 * Math.PI) / 2,
      (7 * Math.PI) / 4,
    ],
    []
  );

  // Refs for zero-re-render 60 FPS moving-head pan/tilt sweep & dynamic floor lighting
  const innerHeadRefs = useRef<Array<THREE.Group | null>>([]);
  const sweepBeamRefs = useRef<Array<THREE.Mesh | null>>([]);
  const floorGoboRefs = useRef<Array<THREE.Mesh | null>>([]);
  const sweepSpotRef0 = useRef<THREE.SpotLight>(null);
  const sweepSpotRef1 = useRef<THREE.SpotLight>(null);
  const sweepSpotTarget0 = useMemo(() => new THREE.Object3D(), []);
  const sweepSpotTarget1 = useMemo(() => new THREE.Object3D(), []);

  const prevFadeRef = useRef(effectiveFade);
  const transitionHoldRef = useRef(0);
  const sweepWeightRef = useRef(0);
  const sweepPhaseRef = useRef(0);

  // Pre-allocated scratch objects to guarantee 0 GC allocations inside useFrame
  const scratchRef = useRef({
    origin: new THREE.Vector3(),
    standbyTarget: new THREE.Vector3(),
    floorTarget: new THREE.Vector3(),
    activeTarget: new THREE.Vector3(),
    dir: new THREE.Vector3(),
    mid: new THREE.Vector3(),
    downVec: new THREE.Vector3(0, -1, 0),
    blueBeam: new THREE.Color("#38bdf8"),
    redBeam: new THREE.Color("#ff1e42"),
    blueLens: new THREE.Color("#38bdf8"),
    redLens: new THREE.Color("#ff2a4d"),
    blueEmissive: new THREE.Color("#0284c7"),
    redEmissive: new THREE.Color("#cc1122"),
    curColor: new THREE.Color("#38bdf8"),
    curEmissive: new THREE.Color("#0284c7"),
  });

  useFrame((_, delta) => {
    const dt = Math.min(delta, 0.1);
    const s = scratchRef.current;

    // Detect active Blue <-> Red transition (either direction) and hold smooth moving-head floor sweep
    const fadeDelta = Math.abs(effectiveFade - prevFadeRef.current);
    prevFadeRef.current = effectiveFade;
    const isTransitioningNow = fadeDelta > 0.0005 || (effectiveFade > 0.015 && effectiveFade < 0.985);

    if (isTransitioningNow) {
      transitionHoldRef.current = 1.65;
    } else if (transitionHoldRef.current > 0) {
      transitionHoldRef.current = Math.max(0, transitionHoldRef.current - dt);
    }

    const targetSweep = (isAwardsActive || transitionHoldRef.current > 0) ? 1.0 : 0.0;
    const rampSpeed = targetSweep > 0.5 ? 4.8 : 1.15;
    sweepWeightRef.current = THREE.MathUtils.lerp(
      sweepWeightRef.current,
      targetSweep,
      Math.min(1, dt * rampSpeed)
    );
    const sw = sweepWeightRef.current;

    // Advance orbital sweep phase smoothly while active
    sweepPhaseRef.current += dt * (0.28 + 1.85 * sw);
    const phase = sweepPhaseRef.current;

    // Crossfade beam, floor gobo & luminaire lens colors smoothly Blue <-> Crimson Red
    s.blueLens.set(isDimmed ? "#1e293b" : roundLightingTheme.lensColor);
    s.blueEmissive.set(isDimmed ? "#075985" : roundLightingTheme.lensEmissive);
    s.curColor.copy(s.blueBeam).lerp(s.redBeam, effectiveFade);

    fixtureLensMat.color.copy(s.blueLens).lerp(s.redLens, effectiveFade);
    fixtureLensMat.emissive.copy(s.blueEmissive).lerp(s.redEmissive, effectiveFade);
    fixtureLensMat.emissiveIntensity = (isDimmed ? 0.4 : 1.65) + sw * 0.85;

    const dimScale = isDimmed ? 0.55 : 1.0;
    const live = Math.max(0, Math.min(1, liveFactor));
    // Compensate perceptual luminance drop of deep red under AdditiveBlending vs cyan
    const redLuminanceComp = 1.0 + 0.72 * effectiveFade;

    sweepBeamMat.uniforms.uColor.value.copy(s.curColor);
    sweepBeamMat.uniforms.uOpacity.value = (0.012 + 0.165 * sw) * live * dimScale * redLuminanceComp;

    floorGoboMat.uniforms.uColor.value.copy(s.curColor);
    floorGoboMat.uniforms.uOpacity.value = 0.62 * sw * live * dimScale * redLuminanceComp;

    // Update all 8 inner-ring moving-head fixtures (pan/tilt head + beam + floor gobo)
    for (let fIdx = 0; fIdx < fixtureAngles.length; fIdx++) {
      const ang = fixtureAngles[fIdx];
      const fx = 5.2 * Math.cos(ang);
      const fz = 5.2 * Math.sin(ang);
      s.origin.set(fx, -0.38, fz);

      // Standby aim: elevated ambient broadcast angle (~35 deg inward)
      s.standbyTarget.set(fx * 0.35, -3.6, fz * 0.35 + 0.4);

      // Floor sweep target: alternating fixtures sweep outer glossy floor & central laurel dais
      const spinDir = fIdx % 2 === 0 ? 1 : -1;
      const orbitAng = ang + phase * spinDir * 1.15;
      const isOuterFloorRing = fIdx % 2 === 0;
      const rFloor = isOuterFloorRing
        ? 4.15 + 0.45 * Math.sin(phase * 1.7 + fIdx)
        : 1.25 + 0.55 * Math.cos(phase * 1.5 + fIdx * 0.9);
      // Match exact stage floor heights relative to rig origin Y=6.2m, Z=-1.2m (stage center Z=-0.5 -> local Z=+0.70)
      const floorLocalY = isOuterFloorRing ? -6.182 : -5.995;
      s.floorTarget.set(
        Math.cos(orbitAng) * rFloor,
        floorLocalY,
        Math.sin(orbitAng) * rFloor + 0.70
      );

      // Blend smoothly between elevated standby aim and downward floor sweep target
      s.activeTarget.copy(s.standbyTarget).lerp(s.floorTarget, sw);

      // Aim moving-head fixture lantern (-Y lens axis points strictly toward activeTarget)
      s.dir.subVectors(s.activeTarget, s.origin);
      const dist = s.dir.length();
      if (dist > 0.001) {
        s.dir.divideScalar(dist);
        const headGroup = innerHeadRefs.current[fIdx];
        if (headGroup) {
          headGroup.quaternion.setFromUnitVectors(s.downVec, s.dir);
        }

        const beamMesh = sweepBeamRefs.current[fIdx];
        if (beamMesh) {
          const showBeam = sw > 0.015 && live > 0.05;
          beamMesh.visible = showBeam;
          if (showBeam) {
            s.mid.addVectors(s.origin, s.activeTarget).multiplyScalar(0.5);
            beamMesh.position.copy(s.mid);
            beamMesh.quaternion.setFromUnitVectors(s.downVec, s.dir);
            beamMesh.scale.set(1, dist, 1);
          }
        }

        const goboMesh = floorGoboRefs.current[fIdx];
        if (goboMesh) {
          const showGobo = sw > 0.03 && live > 0.05;
          goboMesh.visible = showGobo;
          if (showGobo) {
            goboMesh.position.set(s.floorTarget.x, floorLocalY + 0.004, s.floorTarget.z);
            const goboSize = isOuterFloorRing ? 2.15 : 1.65;
            goboMesh.scale.set(goboSize, goboSize, 1);
          }
        }
      }

      // Sync 2 dynamic floor-sweeping SpotLights (fIdx 0 and fIdx 4) for live specular reflection on glossy floor
      if (fIdx === 0 && sweepSpotRef0.current) {
        sweepSpotTarget0.position.copy(s.floorTarget);
        sweepSpotTarget0.updateMatrixWorld();
        sweepSpotRef0.current.color.copy(s.curColor);
        sweepSpotRef0.current.intensity = 16.0 * sw * live * dimScale;
        sweepSpotRef0.current.visible = sw > 0.02 && live > 0.05;
      } else if (fIdx === 4 && sweepSpotRef1.current) {
        sweepSpotTarget1.position.copy(s.floorTarget);
        sweepSpotTarget1.updateMatrixWorld();
        sweepSpotRef1.current.color.copy(s.curColor);
        sweepSpotRef1.current.intensity = 16.0 * sw * live * dimScale;
        sweepSpotRef1.current.visible = sw > 0.02 && live > 0.05;
      }
    }
  });

  return (
    <group position={[0, 6.2, -1.2]}>
      {/* ── 1. DUAL CIRCULAR TRUSS RINGS (Inner R=5.2m, Outer R=8.6m) ── */}
      {/* Inner Ring: Upper and Lower Chords */}
      <mesh position={[0, 0.15, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <torusGeometry args={[5.2, 0.05, 12, 64]} />
        <primitive object={trussMat} attach="material" />
      </mesh>
      <mesh position={[0, -0.15, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <torusGeometry args={[5.2, 0.05, 12, 64]} />
        <primitive object={trussMat} attach="material" />
      </mesh>
      {/* Outer Ring: Upper and Lower Chords */}
      <mesh position={[0, 0.15, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <torusGeometry args={[8.6, 0.06, 12, 64]} />
        <primitive object={trussMat} attach="material" />
      </mesh>
      <mesh position={[0, -0.15, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <torusGeometry args={[8.6, 0.06, 12, 64]} />
        <primitive object={trussMat} attach="material" />
      </mesh>

      {/* ── 2. EIGHT RADIAL CONNECTING CROSS-TRUSS BEAMS ── */}
      {[0, Math.PI / 4, Math.PI / 2, (3 * Math.PI) / 4].map((ang, i) => (
        <group key={`radial-truss-${i}`} rotation={[0, ang, 0]}>
          <mesh position={[0, 0.15, 0]} rotation={[0, 0, Math.PI / 2]}>
            <cylinderGeometry args={[0.045, 0.045, 18.2, 12]} />
            <primitive object={trussMat} attach="material" />
          </mesh>
          <mesh position={[0, -0.15, 0]} rotation={[0, 0, Math.PI / 2]}>
            <cylinderGeometry args={[0.045, 0.045, 18.2, 12]} />
            <primitive object={trussMat} attach="material" />
          </mesh>
        </group>
      ))}

      {/* ── 3. OUTER RECTANGULAR PERIMETER BOX TRUSSES ── */}
      {/* Front & Back Main Beams */}
      {[-7.2, 7.2].map((pz, zIdx) => (
        <mesh key={`peri-z-${zIdx}`} position={[0, 0, pz]} rotation={[0, 0, Math.PI / 2]}>
          <cylinderGeometry args={[0.06, 0.06, 18.6, 12]} />
          <primitive object={trussMat} attach="material" />
        </mesh>
      ))}
      {/* Left & Right Main Beams */}
      {[-9.2, 9.2].map((px, xIdx) => (
        <mesh key={`peri-x-${xIdx}`} position={[px, 0, 0]}>
          <cylinderGeometry args={[0.06, 0.06, 15.0, 12]} />
          <primitive object={trussMat} attach="material" />
        </mesh>
      ))}

      {/* ── 4. SUSPENDED BROADCAST STAGE LUMINAIRES (Moving-Head Pan/Tilt on Inner Ring) ── */}
      {/* A. Inner Ring Moving-Head Spotlights (R = 5.2m) — rotate downward onto stage floor on color transitions */}
      {fixtureAngles.map((ang, fIdx) => {
        const fx = 5.2 * Math.cos(ang);
        const fz = 5.2 * Math.sin(ang);
        const enableFx = quality !== "LIGHT" || fIdx % 2 === 0;
        return (
          <React.Fragment key={`inner-fix-${fIdx}`}>
            <group position={[fx, -0.22, fz]}>
              {/* Drop Pipe & C-Clamp */}
              <mesh position={[0, 0.12, 0]}>
                <cylinderGeometry args={[0.02, 0.02, 0.24, 8]} />
                <primitive object={fixtureBodyMat} attach="material" />
              </mesh>
              {/* U-Yoke Bracket */}
              <mesh position={[0, -0.04, 0]}>
                <boxGeometry args={[0.22, 0.03, 0.12]} />
                <primitive object={fixtureBodyMat} attach="material" />
              </mesh>
              {/* Articulated Moving-Head Lantern Housing (rotates dynamically in useFrame toward stage floor) */}
              <group
                ref={(el) => {
                  innerHeadRefs.current[fIdx] = el;
                }}
                position={[0, -0.16, 0]}
              >
                <mesh position={[0, 0, 0]}>
                  <cylinderGeometry args={[0.09, 0.11, 0.28, 16]} />
                  <primitive object={fixtureBodyMat} attach="material" />
                </mesh>
                {/* Emissive Front Fresnel Lens */}
                <mesh position={[0, -0.142, 0]} rotation={[-Math.PI / 2, 0, 0]}>
                  <circleGeometry args={[0.1, 16]} />
                  <primitive object={fixtureLensMat} attach="material" />
                </mesh>
                {/* 4-leaf Barndoors */}
                <mesh position={[0, -0.15, 0.11]} rotation={[-0.35, 0, 0]}>
                  <boxGeometry args={[0.18, 0.005, 0.08]} />
                  <primitive object={barndoorMat} attach="material" />
                </mesh>
                <mesh position={[0, -0.15, -0.11]} rotation={[0.35, 0, 0]}>
                  <boxGeometry args={[0.18, 0.005, 0.08]} />
                  <primitive object={barndoorMat} attach="material" />
                </mesh>
              </group>
            </group>

            {/* Dynamic Volumetric Moving-Head Light Cone & Soft Floor Gobo Disc */}
            {enableFx && (
              <>
                <mesh
                  ref={(el) => {
                    sweepBeamRefs.current[fIdx] = el;
                  }}
                  geometry={sweepBeamGeom}
                  material={sweepBeamMat}
                  visible={false}
                />
                <mesh
                  ref={(el) => {
                    floorGoboRefs.current[fIdx] = el;
                  }}
                  geometry={floorGoboGeom}
                  material={floorGoboMat}
                  rotation={[-Math.PI / 2, 0, 0]}
                  visible={false}
                />
              </>
            )}
          </React.Fragment>
        );
      })}

      {/* 2 Dynamic Floor-Sweeping SpotLights (castShadow=false) for true specular reflections on sapphire floor */}
      {quality !== "LIGHT" && (
        <>
          <primitive object={sweepSpotTarget0} />
          <spotLight
            ref={sweepSpotRef0}
            position={[5.2, -0.38, 0]}
            target={sweepSpotTarget0}
            color="#38bdf8"
            intensity={0}
            angle={0.42}
            penumbra={0.75}
            distance={16}
            decay={1.25}
            castShadow={false}
            visible={false}
          />
          <primitive object={sweepSpotTarget1} />
          <spotLight
            ref={sweepSpotRef1}
            position={[-5.2, -0.38, 0]}
            target={sweepSpotTarget1}
            color="#38bdf8"
            intensity={0}
            angle={0.42}
            penumbra={0.75}
            distance={16}
            decay={1.25}
            castShadow={false}
            visible={false}
          />
        </>
      )}

      {/* B. Outer Ring Spotlights (R = 8.6m) */}
      {fixtureAngles.map((ang, fIdx) => {
        const fx = 8.6 * Math.cos(ang);
        const fz = 8.6 * Math.sin(ang);
        return (
          <group key={`outer-fix-${fIdx}`} position={[fx, -0.22, fz]} rotation={[0, -ang + Math.PI / 2, 0]}>
            {/* Drop Pipe */}
            <mesh position={[0, 0.12, 0]}>
              <cylinderGeometry args={[0.02, 0.02, 0.24, 8]} />
              <primitive object={fixtureBodyMat} attach="material" />
            </mesh>
            {/* U-Yoke */}
            <mesh position={[0, -0.04, 0]}>
              <boxGeometry args={[0.22, 0.03, 0.12]} />
              <primitive object={fixtureBodyMat} attach="material" />
            </mesh>
            {/* Spotlight Housing tilted 45 deg down */}
            <group position={[0, -0.16, 0]} rotation={[0.78, 0, 0]}>
              <mesh position={[0, 0, 0]}>
                <cylinderGeometry args={[0.1, 0.12, 0.32, 16]} />
                <primitive object={fixtureBodyMat} attach="material" />
              </mesh>
              {/* Emissive Front Lens */}
              <mesh position={[0, -0.162, 0]} rotation={[-Math.PI / 2, 0, 0]}>
                <circleGeometry args={[0.11, 16]} />
                <primitive object={fixtureLensMat} attach="material" />
              </mesh>
            </group>
          </group>
        );
      })}
      {/* ── CEILING STUDIO SPOTLIGHTS & VOLUMETRIC WHITE BEAMS (CENTER STAGE ONLY) ── */}
      {quality !== "LIGHT" ? (
        <>
          {([
            // Center Stage Laurel Wreath (floor Y = 0.05m)
            [0, 5.8, -1.2, 0, 0.05, -0.7],
            // Center Stage Dais (floor Y = 0.08m)
            [0, 5.8, -2.2, 0, 0.08, -1.8],
          ] as [number,number,number,number,number,number][]).map(([px,py,pz,tx,ty,tz], i) => (
            <React.Fragment key={`ceil-light-group-${i}`}>
              <TargetedSpotLight
                position={[px, py, pz]}
                targetPosition={[tx, ty, tz]}
                intensity={(isDimmed ? 1.8 : 5.5 * roundLightingTheme.intensityMultiplier) * liveFactor}
                color={blendedCenterSpotColor}
                angle={0.25}
                penumbra={0.7}
                distance={14}
                decay={1.2}
                castShadow={false}
              />
              <VolumetricLightBeam
                start={[px, py, pz]}
                target={[tx, ty, tz]}
                color="#ffffff"
                opacity={isDimmed ? 0.010 : 0.020 * liveFactor}
                radiusTop={0.008}
                radiusBottom={0.075}
              />
            </React.Fragment>
          ))}
        </>
      ) : (
        <>
          <TargetedSpotLight position={[0, 5.5, -2.0]} targetPosition={[0, 0, -1.5]} intensity={(isDimmed ? 1.8 : 5.0) * liveFactor} color={blendedCenterSpotColor} angle={0.45} penumbra={0.7} distance={14} decay={1.2} castShadow={false} />
        </>
      )}
    </group>
  );
}

/**
 * Cheering Banner Canvas for Student Audience
 */
function createBannerCanvas(text: string, bgColor: string, textColor: string): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 128;
  const ctx = canvas.getContext("2d");
  if (!ctx) return canvas;

  ctx.fillStyle = bgColor;
  ctx.fillRect(0, 0, 512, 128);

  ctx.strokeStyle = "#fbbf24";
  ctx.lineWidth = 6;
  ctx.strokeRect(4, 4, 504, 120);

  ctx.fillStyle = textColor;
  ctx.font = '900 40px "Plus Jakarta Sans", sans-serif';
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text, 256, 64);

  return canvas;
}

/**
 * Fallback Canvas if AI Image is loading:
 * Generates the authentic VTV3 Studio S14 Audience Grandstand Backdrop:
 * - Deep royal sapphire cosmic background.
 * - 8 Subtle Translucent Knowledge Badges (CHÌM MỜ ~18% opacity like authentic broadcast watermark).
 * - Central faceted geometric Olympia mountain peaks framed neatly inside the portal alcove with winding blue river and summit flag.
 */
function createAudienceBackdropCanvas(): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  return paintOlympiaBackdropCanvas(canvas, { width: 4096, height: 1848 });
}

/**
 * 3D Humanoid Figures of MCs on the Grandstand Staircase (Image 3):
 * - MC Khánh Vy (Viewer's Left on stairs: light blue tweed blazer, white accordion pleated skirt, glasses, smiling & waving)
 * - MC Ngọc Huy (Viewer's Right on stairs: crisp white polo shirt, dark trousers, joyful broadcast pose)
 */
function GrandstandMCFigures() {
  const whiteClothMat = useMemo(
    () => new THREE.MeshStandardMaterial({ color: "#f8fafc", roughness: 0.5 }),
    []
  );
  const vyBlazerMat = useMemo(
    () => new THREE.MeshStandardMaterial({ color: "#38bdf8", roughness: 0.6, metalness: 0.1 }),
    []
  );
  const darkTrousersMat = useMemo(
    () => new THREE.MeshStandardMaterial({ color: "#0f172a", roughness: 0.8 }),
    []
  );
  const skinMat = useMemo(
    () => new THREE.MeshStandardMaterial({ color: "#fed7aa", roughness: 0.6 }),
    []
  );
  const hairDarkMat = useMemo(
    () => new THREE.MeshStandardMaterial({ color: "#1c1917", roughness: 0.9 }),
    []
  );
  const glassesGoldMat = useMemo(
    () => new THREE.MeshStandardMaterial({ color: "#fbbf24", metalness: 0.9, roughness: 0.2 }),
    []
  );

  return (
    <group position={[0, 0, 0]}>
      {/* MC KHÁNH VY (Viewer's Left: X = +0.34m when camera looks down +Z) */}
      <group position={[0.34, 0.96, 1.80]} rotation={[0, Math.PI, 0]}>
        <mesh position={[0, 0.28, 0]}>
          <cylinderGeometry args={[0.13, 0.21, 0.36, 16]} />
          <primitive object={whiteClothMat} attach="material" />
        </mesh>
        <mesh position={[-0.05, 0.05, 0]}>
          <cylinderGeometry args={[0.032, 0.03, 0.12, 10]} />
          <primitive object={skinMat} attach="material" />
        </mesh>
        <mesh position={[0.05, 0.05, 0]}>
          <cylinderGeometry args={[0.032, 0.03, 0.12, 10]} />
          <primitive object={skinMat} attach="material" />
        </mesh>
        <mesh position={[-0.05, 0.01, 0.02]}>
          <boxGeometry args={[0.05, 0.03, 0.09]} />
          <primitive object={whiteClothMat} attach="material" />
        </mesh>
        <mesh position={[0.05, 0.01, 0.02]}>
          <boxGeometry args={[0.05, 0.03, 0.09]} />
          <primitive object={whiteClothMat} attach="material" />
        </mesh>

        <mesh position={[0, 0.58, 0]}>
          <cylinderGeometry args={[0.12, 0.13, 0.28, 14]} />
          <primitive object={vyBlazerMat} attach="material" />
        </mesh>
        <mesh position={[0, 0.70, 0]}>
          <boxGeometry args={[0.31, 0.09, 0.15]} />
          <primitive object={vyBlazerMat} attach="material" />
        </mesh>
        <mesh position={[0, 0.64, 0.06]} rotation={[0.2, 0, 0]}>
          <boxGeometry args={[0.08, 0.12, 0.02]} />
          <primitive object={whiteClothMat} attach="material" />
        </mesh>

        <mesh position={[-0.17, 0.54, 0.02]} rotation={[0.15, 0, -0.15]}>
          <cylinderGeometry args={[0.034, 0.03, 0.26, 10]} />
          <primitive object={vyBlazerMat} attach="material" />
        </mesh>
        <mesh position={[-0.20, 0.40, 0.05]}>
          <sphereGeometry args={[0.028, 10, 10]} />
          <primitive object={skinMat} attach="material" />
        </mesh>

        <mesh position={[0.18, 0.68, 0.06]} rotation={[-0.35, 0, 0.75]}>
          <cylinderGeometry args={[0.034, 0.03, 0.25, 10]} />
          <primitive object={vyBlazerMat} attach="material" />
        </mesh>
        <mesh position={[0.30, 0.84, 0.08]}>
          <sphereGeometry args={[0.032, 10, 10]} />
          <primitive object={skinMat} attach="material" />
        </mesh>

        <mesh position={[0, 0.76, 0]}>
          <cylinderGeometry args={[0.032, 0.036, 0.07, 10]} />
          <primitive object={skinMat} attach="material" />
        </mesh>
        <mesh position={[0, 0.85, 0]}>
          <sphereGeometry args={[0.072, 16, 16]} />
          <primitive object={skinMat} attach="material" />
        </mesh>
        <mesh position={[0, 0.88, -0.02]}>
          <sphereGeometry args={[0.078, 16, 16]} />
          <primitive object={hairDarkMat} attach="material" />
        </mesh>
        <mesh position={[-0.06, 0.82, -0.01]}>
          <cylinderGeometry args={[0.03, 0.02, 0.18, 8]} />
          <primitive object={hairDarkMat} attach="material" />
        </mesh>
        <mesh position={[0.06, 0.82, -0.01]}>
          <cylinderGeometry args={[0.03, 0.02, 0.18, 8]} />
          <primitive object={hairDarkMat} attach="material" />
        </mesh>
        <mesh position={[-0.025, 0.85, 0.065]}>
          <torusGeometry args={[0.014, 0.002, 8, 16]} />
          <primitive object={glassesGoldMat} attach="material" />
        </mesh>
        <mesh position={[0.025, 0.85, 0.065]}>
          <torusGeometry args={[0.014, 0.002, 8, 16]} />
          <primitive object={glassesGoldMat} attach="material" />
        </mesh>
      </group>

      {/* MC NGỌC HUY (Viewer's Right: X = -0.34m when camera looks down +Z) */}
      <group position={[-0.34, 0.96, 1.80]} rotation={[0, Math.PI, 0]}>
        <mesh position={[-0.06, 0.22, 0]}>
          <cylinderGeometry args={[0.045, 0.04, 0.44, 12]} />
          <primitive object={darkTrousersMat} attach="material" />
        </mesh>
        <mesh position={[0.06, 0.22, 0]}>
          <cylinderGeometry args={[0.045, 0.04, 0.44, 12]} />
          <primitive object={darkTrousersMat} attach="material" />
        </mesh>
        <mesh position={[-0.06, 0.01, 0.02]}>
          <boxGeometry args={[0.06, 0.03, 0.11]} />
          <primitive object={darkTrousersMat} attach="material" />
        </mesh>
        <mesh position={[0.06, 0.01, 0.02]}>
          <boxGeometry args={[0.06, 0.03, 0.11]} />
          <primitive object={darkTrousersMat} attach="material" />
        </mesh>

        <mesh position={[0, 0.58, 0]}>
          <cylinderGeometry args={[0.13, 0.12, 0.32, 14]} />
          <primitive object={whiteClothMat} attach="material" />
        </mesh>
        <mesh position={[0, 0.72, 0]}>
          <boxGeometry args={[0.34, 0.11, 0.16]} />
          <primitive object={whiteClothMat} attach="material" />
        </mesh>
        <mesh position={[0, 0.77, 0.04]} rotation={[0.2, 0, 0]}>
          <boxGeometry args={[0.13, 0.03, 0.05]} />
          <primitive object={whiteClothMat} attach="material" />
        </mesh>

        <mesh position={[-0.19, 0.65, 0.08]} rotation={[-0.4, 0, -0.6]}>
          <cylinderGeometry args={[0.038, 0.032, 0.26, 10]} />
          <primitive object={whiteClothMat} attach="material" />
        </mesh>
        <mesh position={[-0.30, 0.75, 0.14]}>
          <sphereGeometry args={[0.032, 10, 10]} />
          <primitive object={skinMat} attach="material" />
        </mesh>

        <mesh position={[0.19, 0.65, 0.08]} rotation={[-0.4, 0, 0.6]}>
          <cylinderGeometry args={[0.038, 0.032, 0.26, 10]} />
          <primitive object={whiteClothMat} attach="material" />
        </mesh>
        <mesh position={[0.30, 0.75, 0.14]}>
          <sphereGeometry args={[0.032, 10, 10]} />
          <primitive object={skinMat} attach="material" />
        </mesh>

        <mesh position={[0, 0.79, 0]}>
          <cylinderGeometry args={[0.038, 0.042, 0.07, 10]} />
          <primitive object={skinMat} attach="material" />
        </mesh>
        <mesh position={[0, 0.88, 0]}>
          <sphereGeometry args={[0.078, 16, 16]} />
          <primitive object={skinMat} attach="material" />
        </mesh>
        <mesh position={[0, 0.92, -0.02]}>
          <sphereGeometry args={[0.082, 16, 16]} />
          <primitive object={hairDarkMat} attach="material" />
        </mesh>
        <mesh position={[0, 0.94, 0.02]}>
          <boxGeometry args={[0.11, 0.04, 0.06]} />
          <primitive object={hairDarkMat} attach="material" />
        </mesh>
      </group>
    </group>
  );
}

/**
 * Generates an authentic architectural circular crescent arc shape (Cung tròn) with zero inflection points.
 * Traced using pure circular trigonometry:
 * - isLeft = true: curves outward to the left (X > 0)
 * - isLeft = false: curves outward to the right (X < 0)
 */
function createCircularArcShape(
  xc: number,
  yc: number,
  rIn: number,
  rOut: number,
  thetaBaseDeg: number,
  thetaTopDeg: number,
  baseY: number,
  isLeft: boolean
): THREE.Shape {
  const shape = new THREE.Shape();
  const stepCount = 32;
  const tMin = (thetaBaseDeg * Math.PI) / 180;
  const tMax = (thetaTopDeg * Math.PI) / 180;

  const getX = (r: number, theta: number) => {
    return isLeft ? xc + r * Math.cos(theta) : -xc - r * Math.cos(theta);
  };
  const getY = (r: number, theta: number) => {
    return yc + r * Math.sin(theta);
  };

  // Outer arc points (from base to top)
  const outerPts: Array<[number, number]> = [];
  for (let i = 0; i <= stepCount; i++) {
    const t = tMin + (i / stepCount) * (tMax - tMin);
    const px = getX(rOut, t);
    const py = getY(rOut, t);
    outerPts.push([px, Math.max(baseY, py)]);
  }

  // Inner arc points (from top to base)
  const innerPts: Array<[number, number]> = [];
  for (let i = stepCount; i >= 0; i--) {
    const t = tMin + (i / stepCount) * (tMax - tMin);
    const px = getX(rIn, t);
    const py = getY(rIn, t);
    innerPts.push([px, Math.max(baseY, py)]);
  }

  if (isLeft) {
    shape.moveTo(innerPts[innerPts.length - 1][0], baseY);
    shape.lineTo(outerPts[0][0], baseY);
    for (let i = 1; i < outerPts.length; i++) {
      shape.lineTo(outerPts[i][0], outerPts[i][1]);
    }
    // Top beveled connection from outer to inner
    shape.lineTo(innerPts[0][0], innerPts[0][1]);
    for (let i = 1; i < innerPts.length; i++) {
      shape.lineTo(innerPts[i][0], innerPts[i][1]);
    }
    shape.closePath();
  } else {
    // Symmetrical CCW winding for Right side (X < 0)
    shape.moveTo(outerPts[0][0], baseY);
    shape.lineTo(innerPts[innerPts.length - 1][0], baseY);
    for (let i = innerPts.length - 1; i >= 0; i--) {
      shape.lineTo(innerPts[i][0], innerPts[i][1]);
    }
    shape.lineTo(outerPts[outerPts.length - 1][0], outerPts[outerPts.length - 1][1]);
    for (let i = outerPts.length - 2; i >= 0; i--) {
      shape.lineTo(outerPts[i][0], outerPts[i][1]);
    }
    shape.closePath();
  }

  return shape;
}

function createCircularArcCurve(
  xc: number,
  yc: number,
  radius: number,
  thetaBaseDeg: number,
  thetaTopDeg: number,
  z: number,
  isLeft: boolean
): THREE.CatmullRomCurve3 {
  const pts: THREE.Vector3[] = [];
  const count = 20;
  const tMin = (thetaBaseDeg * Math.PI) / 180;
  const tMax = (thetaTopDeg * Math.PI) / 180;
  for (let i = 0; i <= count; i++) {
    const t = tMin + (i / count) * (tMax - tMin);
    const px = isLeft ? xc + radius * Math.cos(t) : -xc - radius * Math.cos(t);
    const py = yc + radius * Math.sin(t);
    pts.push(new THREE.Vector3(px, py, z));
  }
  return new THREE.CatmullRomCurve3(pts);
}

/**
 * Procedural Cylindrical Cyclorama Geometry Builder (R1)
 * Radius = 22.5m, Height = 8.5m, Span = 48 degrees (0.837758 rad)
 * Concave cylinder wrapping inward toward the audience without peeking behind contestant cams.
 */
function createCylindricalCycloramaGeometry(
  radius: number = 22.5,
  height: number = 8.5,
  spanRad: number = 0.83775804,
  radialSegments: number = 96,
  heightSegments: number = 16
): THREE.BufferGeometry {
  const geom = new THREE.BufferGeometry();
  const vertices: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  const halfH = height / 2;
  const halfSpan = spanRad / 2;

  for (let yIdx = 0; yIdx <= heightSegments; yIdx++) {
    const v = yIdx / heightSegments;
    const y = -halfH + v * height;

    for (let rIdx = 0; rIdx <= radialSegments; rIdx++) {
      const u = rIdx / radialSegments;
      const phi = halfSpan - u * spanRad;
      const x = radius * Math.sin(phi);
      const z = radius * Math.cos(phi);

      vertices.push(x, y, z);
      uvs.push(u, v);
    }
  }

  const stride = radialSegments + 1;
  for (let yIdx = 0; yIdx < heightSegments; yIdx++) {
    for (let rIdx = 0; rIdx < radialSegments; rIdx++) {
      const a = yIdx * stride + rIdx;
      const b = (yIdx + 1) * stride + rIdx;
      const c = (yIdx + 1) * stride + (rIdx + 1);
      const d = yIdx * stride + (rIdx + 1);

      // Facing inward toward (0, 0, 0)
      indices.push(a, b, d);
      indices.push(b, c, d);
    }
  }

  geom.setAttribute("position", new THREE.Float32BufferAttribute(vertices, 3));
  geom.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geom.setIndex(indices);
  geom.computeVertexNormals();
  return geom;
}

/**
 * Circular Arc Curve for Cyclorama Top & Base Neon Trims
 */
class CylindricalTrimCurve extends THREE.Curve<THREE.Vector3> {
  radius: number;
  spanRad: number;

  constructor(radius = 22.5, spanRad = 0.83775804) {
    super();
    this.radius = radius;
    this.spanRad = spanRad;
  }

  getPoint(t: number, optionalTarget = new THREE.Vector3()) {
    const halfSpan = this.spanRad / 2;
    const phi = halfSpan - t * this.spanRad;
    const x = this.radius * Math.sin(phi);
    const z = this.radius * Math.cos(phi);
    return optionalTarget.set(x, 0, z);
  }
}

/**
 * Procedural Low-Poly Rugged Mountain Geometry (R3)
 * Multi-peaked crystalline massif with chiaroscuro facet coloring.
 */
function createMountainTerrainGeometry(): THREE.BufferGeometry {
  const geom = new THREE.BufferGeometry();

  const P_APEX = [0.00, 2.42, 0.00];
  const P_S1 = [-0.18, 2.12, 0.04];
  const P_S2 = [0.18, 2.10, 0.04];
  const P_SB = [0.00, 2.18, -0.08];

  const L1 = [-0.65, 1.88, 0.06];
  const L2 = [-1.25, 1.45, 0.08];
  const L3 = [-1.85, 0.88, 0.05];
  const L_OUT = [-2.40, 0.00, 0.00];
  const CL1 = [-0.40, 1.40, 0.12];
  const CL2 = [-0.95, 1.05, 0.14];
  const CL3 = [-1.50, 0.50, 0.10];
  const BL1 = [-1.95, 0.00, 0.05];
  const BL2 = [-1.35, 0.00, 0.10];
  const BL3 = [-0.75, 0.00, 0.15];

  const R1 = [0.62, 1.84, 0.06];
  const R2 = [1.20, 1.40, 0.08];
  const R3 = [1.80, 0.85, 0.05];
  const R_OUT = [2.40, 0.00, 0.00];
  const CR1 = [0.38, 1.35, 0.12];
  const CR2 = [0.90, 1.00, 0.14];
  const CR3 = [1.45, 0.45, 0.10];
  const BR1 = [1.95, 0.00, 0.05];
  const BR2 = [1.35, 0.00, 0.10];
  const BR3 = [0.75, 0.00, 0.15];

  const KL0 = [-0.15, 1.95, 0.04];
  const KL1 = [-0.25, 1.40, 0.10];
  const KL2 = [-0.35, 0.85, 0.15];
  const KL3 = [-0.45, 0.35, 0.18];
  const KL4 = [-0.55, 0.00, 0.20];

  const KR0 = [0.15, 1.95, 0.04];
  const KR1 = [0.22, 1.35, 0.10];
  const KR2 = [0.30, 0.80, 0.15];
  const KR3 = [0.40, 0.30, 0.18];
  const KR4 = [0.50, 0.00, 0.20];

  const triangles = [
    // Summit Pyramid
    [P_APEX, P_S1, KL0],
    [P_APEX, KL0, KR0],
    [P_APEX, KR0, P_S2],
    [P_APEX, P_S2, P_SB],
    [P_APEX, P_SB, P_S1],

    // Left Massif Crest & Slopes
    [P_S1, L1, KL0],
    [L1, CL1, KL0],
    [KL0, CL1, KL1],
    [L1, L2, CL1],
    [L2, CL2, CL1],
    [CL1, CL2, KL1],
    [KL1, CL2, KL2],

    // Left Massif Lower Slopes & Base
    [L2, L3, CL2],
    [L3, CL3, CL2],
    [CL2, CL3, KL2],
    [KL2, CL3, KL3],
    [L3, L_OUT, BL1],
    [L3, BL1, CL3],
    [CL3, BL1, BL2],
    [CL3, BL2, KL3],
    [KL3, BL2, BL3],
    [KL3, BL3, KL4],

    // Right Massif Crest & Slopes
    [P_S2, KR0, R1],
    [R1, KR0, CR1],
    [KR0, KR1, CR1],
    [R1, CR1, R2],
    [R2, CR1, CR2],
    [CR1, KR1, CR2],
    [KR1, KR2, CR2],

    // Right Massif Lower Slopes & Base
    [R2, CR2, R3],
    [R3, CR2, CR3],
    [CR2, KR2, CR3],
    [KR2, KR3, CR3],
    [R3, BR1, R_OUT],
    [R3, CR3, BR1],
    [CR3, BR2, BR1],
    [CR3, KR3, BR2],
    [KR3, BR3, BR2],
    [KR3, KR4, BR3],
  ];

  const positions: number[] = [];
  const colors: number[] = [];

  const cHighCyan = new THREE.Color("#7dd3fc");
  const cMidCyan = new THREE.Color("#38bdf8");
  const cSapphire = new THREE.Color("#0284c7");
  const cDarkSapphire = new THREE.Color("#0369a1");
  const cNavy = new THREE.Color("#041538");
  const cDeepNavy = new THREE.Color("#06214d");

  const vA = new THREE.Vector3();
  const vB = new THREE.Vector3();
  const vC = new THREE.Vector3();
  const cb = new THREE.Vector3();
  const ab = new THREE.Vector3();
  const normal = new THREE.Vector3();

  for (const [pA, pB, pC] of triangles) {
    vA.set(pA[0], pA[1], pA[2]);
    vB.set(pB[0], pB[1], pB[2]);
    vC.set(pC[0], pC[1], pC[2]);

    cb.subVectors(vC, vB);
    ab.subVectors(vA, vB);
    cb.cross(ab);
    normal.copy(cb).normalize();

    let facetColor = cSapphire;
    if (normal.y > 0.40) {
      facetColor = normal.y > 0.65 ? cHighCyan : cMidCyan;
    } else if (normal.x < -0.15 && normal.z > 0.2) {
      facetColor = cMidCyan;
    } else if (normal.z > 0.35) {
      facetColor = cSapphire;
    } else if (normal.x > 0.2) {
      facetColor = cDarkSapphire;
    } else {
      facetColor = vA.y < 0.6 ? cDeepNavy : cNavy;
    }

    positions.push(...pA, ...pB, ...pC);
    colors.push(facetColor.r, facetColor.g, facetColor.b);
    colors.push(facetColor.r, facetColor.g, facetColor.b);
    colors.push(facetColor.r, facetColor.g, facetColor.b);
  }

  geom.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  geom.computeVertexNormals();

  return geom;
}

/**
 * Luminous Canyon Pass Geometry Builder (R2)
 * Smooth organic S-curve narrowing towards summit pinnacle base.
 */
function createCanyonPassGeometry(): THREE.BufferGeometry {
  const geom = new THREE.BufferGeometry();
  const steps = 32;
  const trans = 6;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let s = 0; s <= steps; s++) {
    const v = s / steps;
    const y = v * 2.05;

    let cx = 0;
    let cz = 0.02;
    let w = 0.16;

    if (v < 0.25) {
      const t = v / 0.25;
      cx = 0.10 * (1 - t) + -0.05 * t;
      cz = 0.16 * (1 - t) + 0.12 * t;
      w = 0.65 * (1 - t) + 0.52 * t;
    } else if (v < 0.55) {
      const t = (v - 0.25) / 0.30;
      cx = -0.05 * (1 - t) + 0.06 * t;
      cz = 0.12 * (1 - t) + 0.08 * t;
      w = 0.52 * (1 - t) + 0.40 * t;
    } else if (v < 0.80) {
      const t = (v - 0.55) / 0.25;
      cx = 0.06 * (1 - t) + -0.02 * t;
      cz = 0.08 * (1 - t) + 0.05 * t;
      w = 0.40 * (1 - t) + 0.26 * t;
    } else {
      const t = (v - 0.80) / 0.20;
      cx = -0.02 * (1 - t) + 0.00 * t;
      cz = 0.05 * (1 - t) + 0.02 * t;
      w = 0.26 * (1 - t) + 0.16 * t;
    }

    const halfW = w / 2;
    for (let j = 0; j <= trans; j++) {
      const u = j / trans;
      const x = cx - halfW + u * w;
      const trough = 0.025 * Math.sin(u * Math.PI);
      const z = cz - trough;

      positions.push(x, y, z);
      uvs.push(u, v);
    }
  }

  const stride = trans + 1;
  for (let s = 0; s < steps; s++) {
    for (let j = 0; j < trans; j++) {
      const a = s * stride + j;
      const b = (s + 1) * stride + j;
      const c = (s + 1) * stride + (j + 1);
      const d = s * stride + (j + 1);

      indices.push(a, b, d);
      indices.push(b, c, d);
    }
  }

  geom.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geom.setIndex(indices);
  geom.computeVertexNormals();

  return geom;
}

/**
 * Victory Pennant Flag ("Lá cờ chìm") Geometry (R4)
 * Translucent cyan/white swallowtail pennant waving right.
 */
function createPennantFlagGeometry(): THREE.BufferGeometry {
  const geom = new THREE.BufferGeometry();
  const vertices = new Float32Array([
    // Quad 1: (0, 1, 5), (1, 2, 5)
    0.007, 2.99, 0.0,
    0.44, 2.95, 0.02,
    0.18, 2.88, 0.01,

    0.44, 2.95, 0.02,
    0.34, 2.875, 0.015,
    0.18, 2.88, 0.01,

    // Quad 2: (5, 2, 3), (5, 3, 4)
    0.18, 2.88, 0.01,
    0.34, 2.875, 0.015,
    0.44, 2.80, 0.02,

    0.18, 2.88, 0.01,
    0.44, 2.80, 0.02,
    0.007, 2.76, 0.0,

    // Tri 3: pole connection
    0.007, 2.99, 0.0,
    0.18, 2.88, 0.01,
    0.007, 2.76, 0.0,
  ]);
  geom.setAttribute("position", new THREE.BufferAttribute(vertices, 3));
  geom.computeVertexNormals();
  return geom;
}

/**
 * Radial Bloom Particle Texture for Constellation Vertex Nodes
 */
function createRadialBloomParticleTexture(): THREE.Texture {
  const canvas = document.createElement("canvas");
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    const grad = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
    grad.addColorStop(0, "rgba(255, 255, 255, 1.0)");
    grad.addColorStop(0.25, "rgba(186, 230, 253, 0.90)");
    grad.addColorStop(0.60, "rgba(56, 189, 248, 0.40)");
    grad.addColorStop(1, "rgba(56, 189, 248, 0.0)");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 64, 64);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Procedural 2D Vector Graphic Mountain Landscape Texture
 * High-definition 2D artwork displayed on a 3D panel.
 * Eliminates 3D polygonal facet distortion, clipping, and warping across all camera angles.
 */
function createMountain2DTexture(): THREE.Texture {
  const canvas = document.createElement("canvas");
  canvas.width = 2048;
  canvas.height = 1024;
  const ctx = canvas.getContext("2d");
  if (!ctx) return new THREE.CanvasTexture(canvas);

  const W = 2048;
  const H = 1024;

  // 1. Sky & Horizon Gradient: Deep midnight navy to cosmic sapphire
  const skyGrad = ctx.createLinearGradient(0, 0, 0, H);
  skyGrad.addColorStop(0.00, "#020617"); // Deep midnight
  skyGrad.addColorStop(0.35, "#071633");
  skyGrad.addColorStop(0.70, "#0c2b5e");
  skyGrad.addColorStop(1.00, "#03122c");
  ctx.fillStyle = skyGrad;
  ctx.fillRect(0, 0, W, H);

  // 2. Twinkling Constellation Stars & Atmospheric Aura
  ctx.save();
  const rand = (seed: number) => {
    const x = Math.sin(seed) * 10000;
    return x - Math.floor(x);
  };
  for (let i = 0; i < 90; i++) {
    const sx = rand(i * 13.7) * W;
    const sy = rand(i * 29.3) * (H * 0.65);
    const sr = 1.0 + rand(i * 7.1) * 2.2;
    const alpha = 0.35 + rand(i * 5.3) * 0.60;
    ctx.beginPath();
    ctx.arc(sx, sy, sr, 0, Math.PI * 2);
    ctx.fillStyle = `rgba(224, 242, 254, ${alpha})`;
    ctx.fill();
  }
  ctx.restore();

  // 3. Summit Radial Golden Sunrise Bloom behind Apex
  const apexX = W / 2;
  const apexY = 160;
  const sunGrad = ctx.createRadialGradient(apexX, apexY, 0, apexX, apexY, 480);
  sunGrad.addColorStop(0.00, "rgba(254, 240, 138, 0.95)"); // Radiant golden core
  sunGrad.addColorStop(0.18, "rgba(251, 191, 36, 0.65)");  // Rich amber aura
  sunGrad.addColorStop(0.45, "rgba(56, 189, 248, 0.35)");  // Cyan atmospheric spread
  sunGrad.addColorStop(1.00, "rgba(2, 6, 23, 0.0)");
  ctx.fillStyle = sunGrad;
  ctx.fillRect(0, 0, W, H);

  // 4. Distant Mountain Ridge Silhouettes (Background Layer)
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(0, H * 0.78);
  ctx.lineTo(260, H * 0.60);
  ctx.lineTo(580, H * 0.68);
  ctx.lineTo(820, H * 0.48);
  ctx.lineTo(apexX, H * 0.38);
  ctx.lineTo(1228, H * 0.48);
  ctx.lineTo(1468, H * 0.68);
  ctx.lineTo(1788, H * 0.60);
  ctx.lineTo(W, H * 0.78);
  ctx.lineTo(W, H);
  ctx.lineTo(0, H);
  ctx.closePath();
  ctx.fillStyle = "#0c2856";
  ctx.fill();
  ctx.strokeStyle = "#1e4f8a";
  ctx.lineWidth = 3;
  ctx.stroke();
  ctx.restore();

  // 5. Hero Olympic Mountain Massif (Midground Geometric Vector Architecture)
  // Left Mountain Ridge
  ctx.beginPath();
  ctx.moveTo(apexX, apexY);
  ctx.lineTo(880, 360);
  ctx.lineTo(650, 480);
  ctx.lineTo(380, 680);
  ctx.lineTo(120, 880);
  ctx.lineTo(0, 940);
  ctx.lineTo(0, H);
  ctx.lineTo(apexX, H);
  ctx.closePath();
  const leftGrad = ctx.createLinearGradient(0, 0, apexX, H);
  leftGrad.addColorStop(0, "#0369a1");
  leftGrad.addColorStop(0.5, "#075985");
  leftGrad.addColorStop(1, "#082f49");
  ctx.fillStyle = leftGrad;
  ctx.fill();

  // Right Mountain Ridge
  ctx.beginPath();
  ctx.moveTo(apexX, apexY);
  ctx.lineTo(1168, 360);
  ctx.lineTo(1398, 480);
  ctx.lineTo(1668, 680);
  ctx.lineTo(1928, 880);
  ctx.lineTo(W, 940);
  ctx.lineTo(W, H);
  ctx.lineTo(apexX, H);
  ctx.closePath();
  const rightGrad = ctx.createLinearGradient(apexX, 0, W, H);
  rightGrad.addColorStop(0, "#0284c7");
  rightGrad.addColorStop(0.5, "#0369a1");
  rightGrad.addColorStop(1, "#075985");
  ctx.fillStyle = rightGrad;
  ctx.fill();

  // Center Pyramid Facets (Chiaroscuro Vector Planes)
  // Left illuminated facet
  ctx.beginPath();
  ctx.moveTo(apexX, apexY);
  ctx.lineTo(880, 360);
  ctx.lineTo(apexX - 80, 600);
  ctx.lineTo(apexX, 720);
  ctx.closePath();
  ctx.fillStyle = "#38bdf8";
  ctx.fill();

  // Right illuminated facet
  ctx.beginPath();
  ctx.moveTo(apexX, apexY);
  ctx.lineTo(1168, 360);
  ctx.lineTo(apexX + 80, 600);
  ctx.lineTo(apexX, 720);
  ctx.closePath();
  ctx.fillStyle = "#0ea5e9";
  ctx.fill();

  // 6. Vector Edge Contour Lines (Golden & Cyan Neon Trims)
  ctx.save();
  ctx.lineWidth = 4;
  ctx.strokeStyle = "#fbbf24"; // Radiant Olympic Gold
  ctx.shadowColor = "#f59e0b";
  ctx.shadowBlur = 12;

  // Main summit ridges
  ctx.beginPath();
  ctx.moveTo(apexX, apexY);
  ctx.lineTo(880, 360);
  ctx.lineTo(650, 480);
  ctx.lineTo(380, 680);
  ctx.lineTo(120, 880);
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(apexX, apexY);
  ctx.lineTo(1168, 360);
  ctx.lineTo(1398, 480);
  ctx.lineTo(1668, 680);
  ctx.lineTo(1928, 880);
  ctx.stroke();

  // Central crest line from apex straight down
  ctx.strokeStyle = "#7dd3fc";
  ctx.shadowColor = "#38bdf8";
  ctx.shadowBlur = 16;
  ctx.beginPath();
  ctx.moveTo(apexX, apexY);
  ctx.lineTo(apexX, 420);
  ctx.stroke();
  ctx.restore();

  // 7. Luminous Winding Road to the Summit ("Hành trình vươn tới đỉnh núi")
  // Elegant S-curve ascending from base to apex
  ctx.save();
  const roadGradient = ctx.createLinearGradient(0, H, 0, apexY);
  roadGradient.addColorStop(0.0, "rgba(56, 189, 248, 0.95)");
  roadGradient.addColorStop(0.5, "rgba(224, 242, 254, 1.0)");
  roadGradient.addColorStop(1.0, "rgba(254, 240, 138, 1.0)");

  // Road outer soft glow
  ctx.beginPath();
  ctx.moveTo(apexX, apexY + 20);
  ctx.bezierCurveTo(apexX - 90, 340, apexX + 110, 520, apexX - 60, 720);
  ctx.bezierCurveTo(apexX - 180, 840, apexX - 220, 940, apexX - 240, H);
  ctx.lineTo(apexX + 240, H);
  ctx.bezierCurveTo(apexX + 220, 940, apexX + 180, 840, apexX + 60, 720);
  ctx.bezierCurveTo(apexX + 130, 520, apexX - 70, 340, apexX, apexY + 20);
  ctx.closePath();
  ctx.fillStyle = "rgba(14, 165, 233, 0.25)";
  ctx.shadowColor = "#0284c7";
  ctx.shadowBlur = 30;
  ctx.fill();

  // Road core stream
  ctx.beginPath();
  ctx.moveTo(apexX, apexY + 20);
  ctx.bezierCurveTo(apexX - 60, 340, apexX + 80, 520, apexX - 40, 720);
  ctx.bezierCurveTo(apexX - 120, 840, apexX - 150, 940, apexX - 160, H);
  ctx.lineTo(apexX + 160, H);
  ctx.bezierCurveTo(apexX + 150, 940, apexX + 120, 840, apexX + 40, 720);
  ctx.bezierCurveTo(apexX + 90, 520, apexX - 40, 340, apexX, apexY + 20);
  ctx.closePath();
  ctx.fillStyle = roadGradient;
  ctx.shadowColor = "#38bdf8";
  ctx.shadowBlur = 20;
  ctx.fill();

  // Center golden journey streak
  ctx.lineWidth = 6;
  ctx.strokeStyle = "#ffffff";
  ctx.shadowColor = "#fef08a";
  ctx.shadowBlur = 18;
  ctx.beginPath();
  ctx.moveTo(apexX, apexY + 25);
  ctx.bezierCurveTo(apexX - 50, 340, apexX + 70, 520, apexX - 30, 720);
  ctx.bezierCurveTo(apexX - 90, 840, apexX - 100, 940, apexX, H);
  ctx.stroke();

  // Stepping journey rungs (Milestones to the peak)
  ctx.lineWidth = 4;
  ctx.strokeStyle = "rgba(254, 240, 138, 0.85)";
  for (let s = 1; s <= 9; s++) {
    const t = s / 10;
    const ry = H - t * (H - apexY - 60);
    const rx = apexX + Math.sin(t * Math.PI * 2) * 45;
    const rw = 180 * (1 - t * 0.75);
    ctx.beginPath();
    ctx.moveTo(rx - rw / 2, ry);
    ctx.lineTo(rx + rw / 2, ry);
    ctx.stroke();
  }
  ctx.restore();

  // 8. Radiant Summit 8-Pointed Star & Laurels
  ctx.save();
  ctx.translate(apexX, apexY);
  ctx.shadowColor = "#f59e0b";
  ctx.shadowBlur = 35;

  // Star halo circle
  ctx.beginPath();
  ctx.arc(0, 0, 48, 0, Math.PI * 2);
  ctx.fillStyle = "rgba(254, 240, 138, 0.4)";
  ctx.fill();

  // 8-Pointed Star
  ctx.beginPath();
  for (let i = 0; i < 16; i++) {
    const r = i % 2 === 0 ? 54 : 22;
    const angle = (i * Math.PI) / 8 - Math.PI / 2;
    const x = Math.cos(angle) * r;
    const y = Math.sin(angle) * r;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
  ctx.fillStyle = "#ffffff";
  ctx.fill();
  ctx.strokeStyle = "#fbbf24";
  ctx.lineWidth = 4;
  ctx.stroke();
  ctx.restore();

  // 9. Modern Architectural Frame / Header Label
  ctx.save();
  ctx.lineWidth = 8;
  ctx.strokeStyle = "#0284c7";
  ctx.strokeRect(4, 4, W - 8, H - 8);

  ctx.lineWidth = 3;
  ctx.strokeStyle = "#fbbf24";
  ctx.strokeRect(16, 16, W - 32, H - 32);

  // Corner notches
  const notch = 40;
  ctx.fillStyle = "#fbbf24";
  ctx.fillRect(14, 14, notch, 6);
  ctx.fillRect(14, 14, 6, notch);
  ctx.fillRect(W - 14 - notch, 14, notch, 6);
  ctx.fillRect(W - 20, 14, 6, notch);
  ctx.fillRect(14, H - 20, notch, 6);
  ctx.fillRect(14, H - 14 - notch, 6, notch);
  ctx.fillRect(W - 14 - notch, H - 20, notch, 6);
  ctx.fillRect(W - 20, H - 14 - notch, 6, notch);
  ctx.restore();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Dedicated 3D Mountain Landscape Component (R2, R3, R4)
 * Displays sharp 2D vector graphic backdrop on a 3D panel behind Row 7 at Z = 4.60m, Y = 1.96m.
 * Eliminates 3D polygonal facet distortion while preserving genuine 3D staging.
 */
export function StudioMountainLandscape({
  position = [0, 1.96, 4.60],
}: {
  position?: [number, number, number];
}) {
  return (
    <group position={position}>
      {/* 5. Summit Beacon Lights (Satisfies Y >= 4.60m world elevation) */}
      <pointLight position={[0, 2.65, 0.18]} intensity={8} color="#bae6fd" distance={6} decay={2} />
      <pointLight position={[0, 4.65, 4.80]} intensity={4} color="#fef08a" distance={5} decay={2} />
    </group>
  );
}

/**
 * Audience Grandstand (Khu vực khán đài Studio S14):
 * - 7 Stepped Tiers with 84 audience members in diverse Vietnamese student uniforms (blue, white, dark polo + banners).
 * - 14-step central staircase with luminous neon edge trims running up to top landing.
 * - 3D Humanoid figures of MC Khánh Vy and MC Ngọc Huy on the grandstand stairs.
 * - Central entrance portal: TWO PAIRS of sculptural 3D crescent blades/fins STANDING BEHIND ROW 7 on the top plinth (Y >= 1.95m, Z >= 3.55m)!
 * - Official Quizorra sponsor lightbox on Viewer's Left (using official /brand/quizorra_logo.png on white acrylic face).
 * - Official Olympia 2020 logo medallion on Viewer's Right: flat disc, NO golden rim.
 * - 100% Backing Enclosure: Central 18.4m x 6.5m backdrop with AI generated scenic + seamless overlapping 42-degree angled side return masking walls enclosing the studio view from CAM 12.
 */
export function AudienceAmphitheater({
  audienceFadeProgress = 0,
  quality = "HIGH",
  liveFactor = 1.0,
  camAngle = 1,
  isEntranceActive = false,
  introStartedAt = null,
  ptzYaw = 0,
}: {
  audienceFadeProgress?: number;
  quality?: "HIGH" | "MEDIUM" | "LIGHT";
  liveFactor?: number;
  camAngle?: number;
  isEntranceActive?: boolean;
  introStartedAt?: number | null;
  ptzYaw?: number;
}) {
  const rowCount = 7;
  const seatsPerRow = 16; // 8 on Left wing, 8 on Right wing, tightly packed shoulder-to-shoulder (Image 2)
  const stepCount = 14;   // 14 steps along the central aisle

  // Camera angles facing audience / khán đài / entrance portal:
  // CAM 11, 12, 13, 19, 20, Entrance, Opening Intro sweep (introStartedAt), or manual PTZ orbit
  const isAudienceFacing =
    camAngle === 11 ||
    camAngle === 12 ||
    camAngle === 13 ||
    camAngle === 19 ||
    camAngle === 20 ||
    isEntranceActive ||
    Boolean(introStartedAt) ||
    Math.abs(ptzYaw) > 0.05;

  const [aiBackdropTex, setAiBackdropTex] = React.useState<THREE.Texture | null>(null);
  const [quizorraLogoTex, setQuizorraLogoTex] = React.useState<THREE.Texture | null>(null);
  const [olympia2020Tex, setOlympia2020Tex] = React.useState<THREE.Texture | null>(null);

  React.useEffect(() => {
    if (typeof window === "undefined") return;
    let cancelled = false;
    const loadedTextures: THREE.Texture[] = [];
    const loader = new THREE.TextureLoader();

    const trackAndSet = (
      tex: THREE.Texture,
      setter: React.Dispatch<React.SetStateAction<THREE.Texture | null>>
    ) => {
      if (cancelled) {
        tex.dispose();
        return;
      }
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.needsUpdate = true;
      loadedTextures.push(tex);
      setter(tex);
    };

    if (typeof document !== "undefined") {
      const canvas = createAudienceBackdropCanvas();
      const backdropTex = new THREE.CanvasTexture(canvas);
      backdropTex.colorSpace = THREE.SRGBColorSpace;
      trackAndSet(backdropTex, setAiBackdropTex);
    }
    loader.load("/brand/olympia_backdrop_v3.jpg", (tex) => {
      tex.colorSpace = THREE.SRGBColorSpace;
      trackAndSet(tex, setAiBackdropTex);
    });
    loader.load("/brand/quizorra_logo.png", (tex) => trackAndSet(tex, setQuizorraLogoTex));
    loader.load("/brand/Olympia_logo_2020.webp", (tex) => trackAndSet(tex, setOlympia2020Tex));

    return () => {
      cancelled = true;
      for (const tex of loadedTextures) {
        tex.dispose();
      }
    };
  }, []);

  const banner1Canvas = useMemo(() => {
    if (typeof document === "undefined") return null;
    return createBannerCanvas("OLYMPIA", "#dc2626", "#fef08a");
  }, []);
  const banner1Texture = useMemo(() => {
    if (!banner1Canvas) return null;
    const tex = new THREE.CanvasTexture(banner1Canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }, [banner1Canvas]);

  const banner2Canvas = useMemo(() => {
    if (typeof document === "undefined") return null;
    return createBannerCanvas("CHIẾN THẮNG", "#0284c7", "#ffffff");
  }, []);
  const banner2Texture = useMemo(() => {
    if (!banner2Canvas) return null;
    const tex = new THREE.CanvasTexture(banner2Canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }, [banner2Canvas]);

  const cycloramaGeometry = useMemo(() => createCylindricalCycloramaGeometry(22.5, 8.5, 0.83775804, 96, 16), []);
  const cycloramaTrimCurve = useMemo(() => new CylindricalTrimCurve(22.5, 0.83775804), []);

  // ── AUTHENTIC VTV3 STUDIO S14 4-LAYER ENTRANCE PORTAL: ( ( [ (   /\   ) ] ) ) ──
  // Standing strictly on the top plinth behind Row 7 (Y >= 1.95m, Z = 3.65m)
  // Exact hierarchy from outside to inside per user specification:
  // - Cung 1 (Ngoài cùng): Kích thước lớn thứ #3 (width 0.22m) - Warm Ivory Lightbox
  // - Cung 2 (Thứ 2 từ ngoài): Bé nhất (width 0.08m) - Recessed Dark Spacer Pylon
  // - Cung 3 (Thứ 3 từ ngoài): ĐEN LỚN NHẤT (width 0.38m) - Massive Black Lacquer Pylon
  // - Cung 4 (Trong cùng): Lớn thứ #2 nhưng CAO HƠN (width 0.28m, height 5.20m, theta_top 40.0 deg) - Warm Ivory Lightbox
  // Color: Soft warm ivory/cream TV studio broadcast luminance (NOT trắng loá)

  // ── REDESIGNED WIDE ENTRANCE PORTAL ARCHES: ( ( [ (   /\   ) ] ) ) ──
  // Center opening widened to ~4.20m mid-height (~3.18m floor opening) matching reference photo
  // Standing cleanly on the top plinth behind Row 7 (Y >= 1.95m, Z = 3.65m) without cramping stairs or mountain vista
  const leftArc1OuterShape = useMemo(() => createCircularArcShape(-1.45, 3.75, 4.25, 4.49, -27.0, 27.0, 1.95, true), []);
  const leftArc2SpacerShape = useMemo(() => createCircularArcShape(-1.45, 3.75, 4.17, 4.25, -28.0, 30.0, 1.95, true), []);
  const leftArc3BlackShape = useMemo(() => createCircularArcShape(-1.45, 3.75, 3.81, 4.17, -29.0, 34.0, 1.95, true), []);
  const leftArc4InnerShape = useMemo(() => createCircularArcShape(-1.45, 3.75, 3.55, 3.81, -31.0, 42.0, 1.95, true), []);

  // Right Cluster (Viewer's Right, X < 0)
  const rightArc1OuterShape = useMemo(() => createCircularArcShape(-1.45, 3.75, 4.25, 4.49, -27.0, 27.0, 1.95, false), []);
  const rightArc2SpacerShape = useMemo(() => createCircularArcShape(-1.45, 3.75, 4.17, 4.25, -28.0, 30.0, 1.95, false), []);
  const rightArc3BlackShape = useMemo(() => createCircularArcShape(-1.45, 3.75, 3.81, 4.17, -29.0, 34.0, 1.95, false), []);
  const rightArc4InnerShape = useMemo(() => createCircularArcShape(-1.45, 3.75, 3.55, 3.81, -31.0, 42.0, 1.95, false), []);

  const arc1ExtrudeSettings = useMemo(
    () => ({
      depth: 0.07,
      bevelEnabled: true,
      bevelSegments: 2,
      steps: 1,
      bevelSize: 0.010,
      bevelThickness: 0.010,
    }),
    []
  );

  const arc2ExtrudeSettings = useMemo(
    () => ({
      depth: 0.05,
      bevelEnabled: true,
      bevelSegments: 2,
      steps: 1,
      bevelSize: 0.008,
      bevelThickness: 0.008,
    }),
    []
  );

  const arc3BlackExtrudeSettings = useMemo(
    () => ({
      depth: 0.12, // Sturdy structural depth for the massive black pylon
      bevelEnabled: true,
      bevelSegments: 2,
      steps: 1,
      bevelSize: 0.015,
      bevelThickness: 0.015,
    }),
    []
  );

  const arc4InnerExtrudeSettings = useMemo(
    () => ({
      depth: 0.08,
      bevelEnabled: true,
      bevelSegments: 2,
      steps: 1,
      bevelSize: 0.012,
      bevelThickness: 0.012,
    }),
    []
  );

  // Pure Smooth Circular Arc Neon Edge Tubes ((  /\  ))
  const leftInnerNeonCurve = useMemo(() => createCircularArcCurve(-1.45, 3.75, 3.55, -31.0, 42.0, 3.75, true), []);
  const leftOuterNeonCurve = useMemo(() => createCircularArcCurve(-1.45, 3.75, 4.25, -27.0, 27.0, 3.75, true), []);
  const rightInnerNeonCurve = useMemo(() => createCircularArcCurve(-1.45, 3.75, 3.55, -31.0, 42.0, 3.75, false), []);
  const rightOuterNeonCurve = useMemo(() => createCircularArcCurve(-1.45, 3.75, 4.25, -27.0, 27.0, 3.75, false), []);

  // Dedicated Glossy Black Lacquer Material for Arc 3 (Sơn mài đen bóng, roughness <= 0.10)
  const portalBlackLacquerMat = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        color: "#030305",
        roughness: 0.06,
        metalness: 0.15,
        side: THREE.DoubleSide,
      }),
    []
  );

  // Dedicated Matte Shadow Spacer Material for Arc 2
  const portalDarkSpacerMat = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        color: "#060b14",
        roughness: 0.85,
        metalness: 0.10,
        side: THREE.DoubleSide,
      }),
    []
  );

  // Heavy structural steel stanchions for Quizorra and Olympia sponsor boards
  const stanchionSteelMat = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        color: "#475569",
        metalness: 0.92,
        roughness: 0.18,
      }),
    []
  );

  // Warm Champagne / Studio Amber lightbox diffuser (Warm studio spotlight tint, NOT trắng loá)
  const portalWarmIvoryMat = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        color: "#fde68a", // Warm champagne / amber studio spotlight
        emissive: "#d97706", // Warm amber studio glow
        emissiveIntensity: 0.16, // Soft, non-blinding broadcast luminance
        roughness: 0.65, // Diffused matte broadcast surface
        metalness: 0.10,
        side: THREE.DoubleSide,
      }),
    []
  );

  const portalAmberNeonMat = useMemo(
    () =>
      new THREE.MeshBasicMaterial({
        color: "#f59e0b", // Rich studio amber neon trim
        side: THREE.DoubleSide,
      }),
    []
  );

  const portalCyanNeonMat = useMemo(
    () =>
      new THREE.MeshBasicMaterial({
        color: "#38bdf8",
      }),
    []
  );

  // Diverse audience clothing materials (Vietnamese high school supporters & guests)
  const whiteShirtMat = useMemo(
    () => new THREE.MeshStandardMaterial({ color: "#f8fafc", roughness: 0.5 }),
    []
  );
  const whiteShirtCollarMat = useMemo(
    () => new THREE.MeshStandardMaterial({ color: "#1e3a8a", roughness: 0.5 }),
    []
  );
  const blueUniformMat = useMemo(
    () => new THREE.MeshStandardMaterial({ color: "#2563eb", roughness: 0.55 }),
    []
  );
  const skyBlueUniformMat = useMemo(
    () => new THREE.MeshStandardMaterial({ color: "#38bdf8", roughness: 0.55 }),
    []
  );
  const darkPoloMat = useMemo(
    () => new THREE.MeshStandardMaterial({ color: "#0f172a", roughness: 0.7 }),
    []
  );
  const burgundyMat = useMemo(
    () => new THREE.MeshStandardMaterial({ color: "#881337", roughness: 0.65 }),
    []
  );
  const amberMat = useMemo(
    () => new THREE.MeshStandardMaterial({ color: "#b45309", roughness: 0.65 }),
    []
  );
  const greenMat = useMemo(
    () => new THREE.MeshStandardMaterial({ color: "#15803d", roughness: 0.65 }),
    []
  );
  const skinMat = useMemo(
    () => new THREE.MeshStandardMaterial({ color: "#fed7aa", roughness: 0.6 }),
    []
  );
  const skinTanMat = useMemo(
    () => new THREE.MeshStandardMaterial({ color: "#fbcfe8", roughness: 0.6 }),
    []
  );
  const hairDarkMat = useMemo(
    () => new THREE.MeshStandardMaterial({ color: "#1e1b18", roughness: 0.85 }),
    []
  );
  const hairBrownMat = useMemo(
    () => new THREE.MeshStandardMaterial({ color: "#2d241e", roughness: 0.85 }),
    []
  );
  const chairMat = useMemo(
    () => new THREE.MeshStandardMaterial({ color: "#111827", roughness: 0.35, metalness: 0.7 }),
    []
  );

  const aisleLightColor = useMemo(() => {
    const c = new THREE.Color("#0ea5e9");
    c.lerp(new THREE.Color("#ef4444"), audienceFadeProgress);
    return c;
  }, [audienceFadeProgress]);

  return (
    <group position={[0, 0, 8.5]}>
      {/* Front Audience Safety Railing with Central Aisle Gap */}
      <group position={[0, 0, -0.45]}>
        {/* Viewer's Left Barrier (X > 0) */}
        <mesh position={[2.90, 0.32, 0]}>
          <boxGeometry args={[4.20, 0.64, 0.05]} />
          <meshStandardMaterial color="#0b1329" metalness={0.90} roughness={0.20} />
        </mesh>
        <mesh position={[2.90, 0.645, 0]}>
          <boxGeometry args={[4.22, 0.02, 0.06]} />
          <meshBasicMaterial color={aisleLightColor} />
        </mesh>

        {/* Viewer's Right Barrier (X < 0) */}
        <mesh position={[-2.90, 0.32, 0]}>
          <boxGeometry args={[4.20, 0.64, 0.05]} />
          <meshStandardMaterial color="#0b1329" metalness={0.90} roughness={0.20} />
        </mesh>
        <mesh position={[-2.90, 0.645, 0]}>
          <boxGeometry args={[4.22, 0.02, 0.06]} />
          <meshBasicMaterial color={aisleLightColor} />
        </mesh>
      </group>

      {/* Central Staircase with Architectural Mid-Stairs Landing ("Bục Giữa" / Chiếu Nghỉ) */}
      {/* 1. Lower Flight: 6 Steps connecting Dais Floor to Bục Giữa (Z = 0.0 -> 1.12, back edge 1.24, Y = 0.15 -> 0.90) */}
      {Array.from({ length: 6 }).map((_, sIdx) => {
        const stepZ = (sIdx / 5) * 1.12;
        const stepY = ((sIdx + 1) / 6) * 0.90;
        const stepHeight = 0.90 / 6;

        return (
          <group key={`lower-stair-${sIdx}`} position={[0, 0, stepZ]}>
            <mesh position={[0, stepY - stepHeight / 2, 0]}>
              <boxGeometry args={[1.55, stepHeight, 0.24]} />
              <meshStandardMaterial color="#1e293b" metalness={0.8} roughness={0.3} />
            </mesh>
            <mesh position={[0, stepY, -0.11]}>
              <boxGeometry args={[1.52, 0.015, 0.02]} />
              <meshBasicMaterial color={aisleLightColor} />
            </mesh>
          </group>
        );
      })}

      {/* 2. Architectural Mid-Stairs Landing ("Bục Giữa" / Chiếu Nghỉ) at Y = 0.92, Z = 1.70 (exact 1.55m stair width, zero overhang) */}
      <group position={[0, 0, 1.70]}>
        {/* Main Solid Landing Block */}
        <mesh position={[0, 0.46, 0]}>
          <boxGeometry args={[1.55, 0.92, 0.90]} />
          <meshStandardMaterial color="#0f172a" metalness={0.85} roughness={0.25} />
        </mesh>
        {/* Front Neon Tread */}
        <mesh position={[0, 0.92, -0.44]}>
          <boxGeometry args={[1.52, 0.018, 0.02]} />
          <meshBasicMaterial color={aisleLightColor} />
        </mesh>
        {/* Left Side Neon Accent */}
        <mesh position={[-0.765, 0.92, 0]}>
          <boxGeometry args={[0.02, 0.018, 0.88]} />
          <meshBasicMaterial color={aisleLightColor} />
        </mesh>
        {/* Right Side Neon Accent */}
        <mesh position={[0.765, 0.92, 0]}>
          <boxGeometry args={[0.02, 0.018, 0.88]} />
          <meshBasicMaterial color={aisleLightColor} />
        </mesh>
        {/* Golden Olympia Star Floor Inlay on Bục Giữa */}
        <mesh position={[0, 0.925, 0]} rotation={[-Math.PI / 2, 0, 0]}>
          <circleGeometry args={[0.26, 32]} />
          <meshStandardMaterial color="#f59e0b" metalness={0.8} roughness={0.2} emissive="#f59e0b" emissiveIntensity={0.3} />
        </mesh>
      </group>

      {/* 3. Upper Flight: 6 Steps connecting Bục Giữa to Top Portal Arch Plinth (Z = 2.24 -> 3.40, Y = 1.07 -> 1.84) */}
      {Array.from({ length: 6 }).map((_, sIdx) => {
        const stepZ = 2.24 + (sIdx / 5) * 1.16;
        const stepY = 0.92 + ((sIdx + 1) / 6) * 0.92;
        const stepHeight = 0.92 / 6;

        return (
          <group key={`upper-stair-${sIdx}`} position={[0, 0, stepZ]}>
            <mesh position={[0, stepY - stepHeight / 2, 0]}>
              <boxGeometry args={[1.55, stepHeight, 0.24]} />
              <meshStandardMaterial color="#1e293b" metalness={0.8} roughness={0.3} />
            </mesh>
            <mesh position={[0, stepY, -0.11]}>
              <boxGeometry args={[1.52, 0.015, 0.02]} />
              <meshBasicMaterial color={aisleLightColor} />
            </mesh>
          </group>
        );
      })}

      {/* Central Staircase (14 Steps with Illuminated Neon Treads - Clear walkway for contestant entrance) */}
      {/* 7 Stepped Seating Tiers (Left Wing & Right Wing Banks, 112 Seats Total, Tightly Packed Shoulder-to-Shoulder) */}
      {Array.from({ length: rowCount }).map((_, rIdx) => {
        const rowZ = (rIdx / (rowCount - 1)) * 3.3;
        const rowY = 0.22 + (rIdx / (rowCount - 1)) * 1.62;

        return (
          <group key={rIdx} position={[0, 0, rowZ]}>
            {/* Viewer's Left Bank Riser (X > 0) */}
            <mesh position={[2.90, rowY / 2, 0]}>
              <boxGeometry args={[4.20, rowY, 0.58]} />
              <meshStandardMaterial color="#080d1a" metalness={0.88} roughness={0.3} />
            </mesh>
            <mesh position={[2.90, rowY + 0.01, -0.28]}>
              <boxGeometry args={[4.20, 0.015, 0.02]} />
              <meshBasicMaterial color={aisleLightColor} />
            </mesh>

            {/* Viewer's Right Bank Riser (X < 0) */}
            <mesh position={[-2.90, rowY / 2, 0]}>
              <boxGeometry args={[4.20, rowY, 0.58]} />
              <meshStandardMaterial color="#080d1a" metalness={0.88} roughness={0.3} />
            </mesh>
            <mesh position={[-2.90, rowY + 0.01, -0.28]}>
              <boxGeometry args={[4.20, 0.015, 0.02]} />
              <meshBasicMaterial color={aisleLightColor} />
            </mesh>

            {/* Cheering School Banner on Row 2 (Viewer's Left) */}
            {rIdx === 2 && banner1Texture && (
              <mesh position={[2.80, rowY + 0.35, -0.25]} rotation={[0, Math.PI, 0]}>
                <planeGeometry args={[2.0, 0.36]} />
                <meshBasicMaterial map={banner1Texture} side={THREE.DoubleSide} />
              </mesh>
            )}

            {/* Cheering School Banner on Row 4 (Viewer's Right) */}
            {rIdx === 4 && banner2Texture && (
              <mesh position={[-2.80, rowY + 0.35, -0.25]} rotation={[0, Math.PI, 0]}>
                <planeGeometry args={[2.0, 0.36]} />
                <meshBasicMaterial map={banner2Texture} side={THREE.DoubleSide} />
              </mesh>
            )}

            {/* Audience Members Seated in Left & Right Banks (Culled when camera faces forward towards stage, saving ~670 draw calls) */}
            {isAudienceFacing && Array.from({ length: seatsPerRow }).map((_, sIdx) => {
              if (quality === "LIGHT" && sIdx % 3 !== 0) return null;
              if (quality === "MEDIUM" && sIdx % 2 !== 0) return null;
              const isLeft = sIdx < 8;
              const sOffset = isLeft
                ? 1.05 + (7 - sIdx) * 0.52
                : -1.05 - (sIdx - 8) * 0.52;
              const jitterZ = Math.sin(rIdx * 7 + sIdx * 13) * 0.015;
              const rotY = sOffset * 0.025 + (Math.sin(sIdx * 3) * 0.04);

              // Row 7 (rIdx === 6) stanchion clearance: clear chairs & figures intersecting Quizorra/Olympia stanchion columns
              if (rIdx === 6 && Math.abs(Math.abs(sOffset) - 4.65) < 0.72) {
                return null;
              }

              // Authentic Vietnamese Studio Audience distribution (Image 2):
              // 35% Crisp white student shirts with dark trim, 25% School blue, 20% Dark navy/black polos, 10% Burgundy, 10% Amber/Green
              const uniformHash = (rIdx * 7 + sIdx * 11) % 20;
              let shirtMat = whiteShirtMat;
              if (uniformHash < 7) {
                shirtMat = whiteShirtMat;
              } else if (uniformHash < 12) {
                shirtMat = blueUniformMat;
              } else if (uniformHash < 16) {
                shirtMat = darkPoloMat;
              } else if (uniformHash < 18) {
                shirtMat = burgundyMat;
              } else if (uniformHash === 18) {
                shirtMat = amberMat;
              } else {
                shirtMat = greenMat;
              }
              const audienceSkin = (rIdx * 3 + sIdx) % 5 === 0 ? skinTanMat : skinMat;
              const hairMat = ((rIdx * 2 + sIdx) % 3 === 0) ? hairBrownMat : hairDarkMat;

              return (
                <group
                  key={sIdx}
                  position={[sOffset, rowY, jitterZ]}
                  rotation={[0, Math.PI + rotY, 0]}
                >
                  {/* Streamlined Chair: Back + Seat Base */}
                  <mesh position={[0, 0.40, -0.18]}>
                    <boxGeometry args={[0.44, 0.50, 0.07]} />
                    <primitive object={chairMat} attach="material" />
                  </mesh>
                  <mesh position={[0, 0.14, 0]}>
                    <boxGeometry args={[0.44, 0.06, 0.38]} />
                    <primitive object={chairMat} attach="material" />
                  </mesh>

                  {/* Seated Spectator Torso */}
                  <mesh position={[0, 0.42, -0.02]}>
                    <boxGeometry args={[0.34, 0.36, 0.20]} />
                    <primitive object={shirtMat} attach="material" />
                  </mesh>

                  {/* Spectator Lap / Legs */}
                  <mesh position={[0, 0.18, 0.08]}>
                    <boxGeometry args={[0.28, 0.09, 0.26]} />
                    <meshStandardMaterial color="#0f172a" roughness={0.8} />
                  </mesh>

                  {/* Spectator Head & Hair */}
                  <mesh position={[0, 0.67, -0.02]}>
                    <sphereGeometry args={[0.072, 10, 10]} />
                    <primitive object={audienceSkin} attach="material" />
                  </mesh>
                  <mesh position={[0, 0.72, -0.03]}>
                    <sphereGeometry args={[0.078, 10, 10]} />
                    <primitive object={hairMat} attach="material" />
                  </mesh>
                </group>
              );
            })}
          </group>
        );
      })}

      {/* ── 5. AUTHENTIC VTV3 S14 CURVED CYLINDRICAL CYCLORAMA ENCLOSING AUDIENCE (R1) ── */}
      {/* Continuous curved cylindrical cyclorama: R = 22.50m, Span = 48°, Apex Z = 7.20m (Z_world = 15.70m), Center Z_c = -15.30m, H = 8.50m */}
      <mesh position={[0, 4.05, -15.30]}>
        <primitive object={cycloramaGeometry} attach="geometry" />
        <meshBasicMaterial
          key={aiBackdropTex ? "textured" : "solid"}
          map={aiBackdropTex ?? undefined}
          color={aiBackdropTex ? "#ffffff" : "#030e2a"}
          toneMapped={false}
          side={THREE.DoubleSide}
        />
      </mesh>

      {/* Top Curved Neon Header Trim (Y = 8.28m) */}
      <mesh position={[0, 8.28, -15.30]}>
        <tubeGeometry args={[cycloramaTrimCurve, 96, 0.02, 8, false]} />
        <meshBasicMaterial color="#38bdf8" />
      </mesh>
      {/* Base Curved Neon Trim (Y = -0.18m) */}
      <mesh position={[0, -0.18, -15.30]}>
        <tubeGeometry args={[cycloramaTrimCurve, 96, 0.018, 8, false]} />
        <meshBasicMaterial color="#38bdf8" />
      </mesh>

      {/* ── TOP LANDING PLINTH BEHIND ROW 7: BASE FOR ARCHES, LOGO STANCHIONS & MOUNTAIN LANDSCAPE ── */}
      <mesh position={[0, 1.90, 5.33]}>
        <boxGeometry args={[13.2, 0.14, 3.90]} />
        <meshStandardMaterial color="#1e293b" metalness={0.88} roughness={0.22} />
      </mesh>
      <mesh position={[0, 1.97, 3.38]}>
        <boxGeometry args={[13.2, 0.018, 0.02]} />
        <meshBasicMaterial color="#38bdf8" />
      </mesh>

      {/* ── DEDICATED 3D MOUNTAIN LANDSCAPE & CANYON PASS (R2, R3, R4) ── */}
      <StudioMountainLandscape position={[0, 1.96, 4.60]} />

      {/* ── SEPARATE 3D ARCHITECTURAL ENTRANCE PORTAL: 4 CONCENTRIC CIRCULAR ARC LAYERS FROM OUTSIDE TO INSIDE (R5) ── */}
      {/* Hierarchy: Arc 1 Outer Warm Ivory (0.22m), Arc 2 Dark Spacer (0.08m), Arc 3 Black Lacquer (0.38m, LARGEST), Arc 4 Inner Warm Ivory (0.28m, TALLEST 5.20m) */}
      <group position={[0, 0, 0]}>
        {/* Left Cluster (Viewer's Left, X > 0): ( ( [ ( */}
        {/* Cung 1 (Ngoài cùng): Kích thước lớn thứ #3 (width 0.22m) - Warm Ivory Lightbox */}
        <mesh position={[0, 0, 3.65]}>
          <extrudeGeometry args={[leftArc1OuterShape, arc1ExtrudeSettings]} />
          <primitive object={portalWarmIvoryMat} attach="material" />
        </mesh>
        <mesh>
          <tubeGeometry args={[leftOuterNeonCurve, 32, 0.014, 8, false]} />
          <primitive object={portalAmberNeonMat} attach="material" />
        </mesh>

        {/* Cung 2 (Thứ 2 từ ngoài vào): Bé nhất (width 0.08m) - Recessed Dark Spacer Pylon */}
        <mesh position={[0, 0, 3.60]}>
          <extrudeGeometry args={[leftArc2SpacerShape, arc2ExtrudeSettings]} />
          <primitive object={portalDarkSpacerMat} attach="material" />
        </mesh>

        {/* Cung 3 (Thứ 3 từ ngoài vào): ĐEN LỚN NHẤT (width 0.38m) - Massive Black Lacquer Pylon (roughness <= 0.10) */}
        <mesh position={[0, 0, 3.63]}>
          <extrudeGeometry args={[leftArc3BlackShape, arc3BlackExtrudeSettings]} />
          <primitive object={portalBlackLacquerMat} attach="material" />
        </mesh>

        {/* Cung 4 (Trong cùng): Lớn thứ #2 nhưng CAO HƠN (width 0.28m, height 5.20m, theta_top 40.0 deg) - Warm Ivory Lightbox */}
        <mesh position={[0, 0, 3.66]}>
          <extrudeGeometry args={[leftArc4InnerShape, arc4InnerExtrudeSettings]} />
          <primitive object={portalWarmIvoryMat} attach="material" />
        </mesh>
        <mesh>
          <tubeGeometry args={[leftInnerNeonCurve, 32, 0.016, 8, false]} />
          <primitive object={portalAmberNeonMat} attach="material" />
        </mesh>

        {/* Right Cluster (Viewer's Right, X < 0): ) ] ) ) */}
        {/* Cung 1 (Ngoài cùng): Kích thước lớn thứ #3 (width 0.22m) - Warm Ivory Lightbox */}
        <mesh position={[0, 0, 3.65]}>
          <extrudeGeometry args={[rightArc1OuterShape, arc1ExtrudeSettings]} />
          <primitive object={portalWarmIvoryMat} attach="material" />
        </mesh>
        <mesh>
          <tubeGeometry args={[rightOuterNeonCurve, 32, 0.014, 8, false]} />
          <primitive object={portalAmberNeonMat} attach="material" />
        </mesh>

        {/* Cung 2 (Thứ 2 từ ngoài vào): Bé nhất (width 0.08m) - Recessed Dark Spacer Pylon */}
        <mesh position={[0, 0, 3.60]}>
          <extrudeGeometry args={[rightArc2SpacerShape, arc2ExtrudeSettings]} />
          <primitive object={portalDarkSpacerMat} attach="material" />
        </mesh>

        {/* Cung 3 (Thứ 3 từ ngoài vào): ĐEN LỚN NHẤT (width 0.38m) - Massive Black Lacquer Pylon (roughness <= 0.10) */}
        <mesh position={[0, 0, 3.63]}>
          <extrudeGeometry args={[rightArc3BlackShape, arc3BlackExtrudeSettings]} />
          <primitive object={portalBlackLacquerMat} attach="material" />
        </mesh>

        {/* Cung 4 (Trong cùng): Lớn thứ #2 nhưng CAO HƠN (width 0.28m, height 5.20m, theta_top 40.0 deg) - Warm Ivory Lightbox */}
        <mesh position={[0, 0, 3.66]}>
          <extrudeGeometry args={[rightArc4InnerShape, arc4InnerExtrudeSettings]} />
          <primitive object={portalWarmIvoryMat} attach="material" />
        </mesh>
        <mesh>
          <tubeGeometry args={[rightInnerNeonCurve, 32, 0.016, 8, false]} />
          <primitive object={portalAmberNeonMat} attach="material" />
        </mesh>

        {/* Overhead Ceiling Downlights & Soft Volumetric Cones over Left/Right Wing Waiting Zones (Active from Room Start / Lobby) */}
        {[2.95, -2.95].map((wingX) => {
          const wingRoomFactor = Math.max(0.85, liveFactor);
          return (
            <group key={`wing-ceiling-light-${wingX}`} position={[wingX, 6.25, 4.55]}>
              {/* Anodized ceiling fixture housing & mounting stem */}
              <mesh position={[0, 0.35, 0]}>
                <cylinderGeometry args={[0.04, 0.04, 0.70, 10]} />
                <primitive object={stanchionSteelMat} attach="material" />
              </mesh>
              <mesh position={[0, 0, 0]}>
                <cylinderGeometry args={[0.16, 0.22, 0.24, 16]} />
                <primitive object={portalBlackLacquerMat} attach="material" />
              </mesh>
              {/* Luminous fixture lens */}
              <mesh position={[0, -0.125, 0]} rotation={[Math.PI / 2, 0, 0]}>
                <circleGeometry args={[0.19, 16]} />
                <meshBasicMaterial color="#e0f2fe" />
              </mesh>
              {/* Soft downward volumetric light beam cone radiating onto wing waiting bay */}
              {quality !== "LIGHT" && (
                <>
                  <mesh position={[0, -2.20, 0]}>
                    <cylinderGeometry args={[0.18, 1.05, 4.15, 20, 1, true]} />
                    <meshBasicMaterial
                      color="#bae6fd"
                      transparent={true}
                      opacity={0.08 * wingRoomFactor}
                      depthWrite={false}
                      blending={THREE.AdditiveBlending}
                      side={THREE.DoubleSide}
                    />
                  </mesh>
                  <TargetedSpotLight
                    position={[0, -0.15, 0]}
                    targetPosition={[0, -4.28, 0]}
                    color="#e0f2fe"
                    intensity={10.5 * wingRoomFactor}
                    angle={0.44}
                    penumbra={0.55}
                    distance={9.5}
                    decay={1.2}
                    castShadow={false}
                  />
                </>
              )}
              <pointLight
                position={[0, -0.35, 0]}
                intensity={7.5 * wingRoomFactor}
                color="#e0f2fe"
                distance={6.5}
                decay={1.4}
              />
            </group>
          );
        })}

        {/* Authentic Stage Lighting & Volumetric Portal Glow (Consolidated fixture for 60 FPS performance) */}
        {quality !== "LIGHT" && (
          <pointLight position={[0, 4.65, 3.8]} intensity={24 * liveFactor} color="#fbbf24" distance={8} decay={2} />
        )}
      </group>

      {/* ── OFFICIAL QUIZORRA SPONSOR 3D LIGHTBOX (Viewer's Left at X = +4.65m, Y = 3.45m, Z = 3.75m - CLEAR OF WIDE PORTAL) ── */}
      <group position={[4.65, 3.45, 3.75]} rotation={[0, 0, 0]}>
        {/* Sleek Royal Blue Outer Trim Shell */}
        <mesh position={[0, 0, 0]}>
          <boxGeometry args={[2.54, 1.04, 0.10]} />
          <meshBasicMaterial color="#0055a5" />
        </mesh>
        {/* Crisp White Illuminated Acrylic Face Plate */}
        <mesh position={[0, 0, -0.052]} rotation={[0, Math.PI, 0]}>
          <planeGeometry args={[2.46, 0.96]} />
          <meshBasicMaterial color="#ffffff" side={THREE.DoubleSide} />
        </mesh>
        {/* Official Quizorra Logo (/brand/quizorra_logo.png) mounted seamlessly on the white face */}
        {quizorraLogoTex && (
          <mesh position={[0, 0, -0.054]} rotation={[0, Math.PI, 0]}>
            <planeGeometry args={[2.20, 0.76]} />
            <meshBasicMaterial map={quizorraLogoTex} transparent={true} toneMapped={false} side={THREE.DoubleSide} />
          </mesh>
        )}
        {quality !== "LIGHT" && (
          <pointLight position={[0, 0, -0.2]} intensity={14 * liveFactor} color="#ffffff" distance={4} decay={2} />
        )}

        {/* FULL-WIDTH MOUNTING CRADLE + TWO SOLID STRUCTURAL STEEL STANCHION LEGS ANCHORED INTO PLINTH DECK AT Y = 1.97m (R6) */}
        <mesh position={[0, -0.54, 0]}>
          <boxGeometry args={[2.24, 0.08, 0.14]} />
          <primitive object={stanchionSteelMat} attach="material" />
        </mesh>
        <mesh position={[0, -1.06, 0]}>
          <boxGeometry args={[1.50, 0.06, 0.08]} />
          <primitive object={stanchionSteelMat} attach="material" />
        </mesh>
        {/* Inner Stanchion at local X = -0.75m */}
        <mesh position={[-0.75, -0.54, 0]}>
          <boxGeometry args={[0.18, 0.08, 0.16]} />
          <primitive object={stanchionSteelMat} attach="material" />
        </mesh>
        <mesh position={[-0.75, -1.00, 0]}>
          <boxGeometry args={[0.12, 0.94, 0.12]} />
          <primitive object={stanchionSteelMat} attach="material" />
        </mesh>
        <mesh position={[-0.75, -1.4625, 0]}>
          <boxGeometry args={[0.26, 0.04, 0.26]} />
          <primitive object={stanchionSteelMat} attach="material" />
        </mesh>

        {/* Outer Stanchion at local X = +0.75m */}
        <mesh position={[0.75, -0.54, 0]}>
          <boxGeometry args={[0.18, 0.08, 0.16]} />
          <primitive object={stanchionSteelMat} attach="material" />
        </mesh>
        <mesh position={[0.75, -1.00, 0]}>
          <boxGeometry args={[0.12, 0.94, 0.12]} />
          <primitive object={stanchionSteelMat} attach="material" />
        </mesh>
        <mesh position={[0.75, -1.4625, 0]}>
          <boxGeometry args={[0.26, 0.04, 0.26]} />
          <primitive object={stanchionSteelMat} attach="material" />
        </mesh>
      </group>

      {/* ── OLYMPIA 2020 3D MEDALLION (Viewer's Right at X = -4.65m, Y = 3.45m, Z = 3.75m - CLEAR OF WIDE PORTAL, NO GOLD RIM) ── */}
      <group position={[-4.65, 3.45, 3.75]}>
        {/* Cylindrical Medallion Body: Frameless Dark Disc per Image 3 */}
        <mesh position={[0, 0, 0]} rotation={[Math.PI / 2, 0, 0]}>
          <cylinderGeometry args={[0.78, 0.78, 0.05, 48]} />
          <meshStandardMaterial color="#050d1e" metalness={0.9} roughness={0.3} />
        </mesh>
        {/* Front Face with Olympia 2020 Logo (NO gold rim per user requirement) */}
        {olympia2020Tex && (
          <mesh position={[0, 0, -0.028]} rotation={[0, Math.PI, 0]}>
            <circleGeometry args={[0.76, 48]} />
            <meshBasicMaterial map={olympia2020Tex} transparent={true} toneMapped={false} side={THREE.DoubleSide} />
          </mesh>
        )}
        {quality !== "LIGHT" && (
          <pointLight position={[0, 0, -0.2]} intensity={8 * liveFactor} color="#38bdf8" distance={4} decay={2} />
        )}

        {/* TWO SOLID GROUNDED STRUCTURAL STEEL STANCHION LEGS EXTENDING UP INTO CIRCLE RIM (y = -sqrt(0.78^2 - 0.45^2) = -0.637m) DOWN TO PLINTH Y = 1.97m */}
        <mesh position={[0, -1.08, 0]}>
          <boxGeometry args={[0.96, 0.06, 0.08]} />
          <primitive object={stanchionSteelMat} attach="material" />
        </mesh>
        {/* Outer Stanchion at local X = -0.45m (top socket at y = -0.63m seats flush into medallion rim) */}
        <mesh position={[-0.45, -0.63, 0]} rotation={[0, 0, -0.58]}>
          <boxGeometry args={[0.18, 0.07, 0.12]} />
          <primitive object={stanchionSteelMat} attach="material" />
        </mesh>
        <mesh position={[-0.45, -1.045, 0]}>
          <boxGeometry args={[0.11, 0.85, 0.11]} />
          <primitive object={stanchionSteelMat} attach="material" />
        </mesh>
        <mesh position={[-0.45, -1.4625, 0]}>
          <boxGeometry args={[0.24, 0.04, 0.24]} />
          <primitive object={stanchionSteelMat} attach="material" />
        </mesh>

        {/* Inner Stanchion at local X = +0.45m (top socket at y = -0.63m seats flush into medallion rim) */}
        <mesh position={[0.45, -0.63, 0]} rotation={[0, 0, 0.58]}>
          <boxGeometry args={[0.18, 0.07, 0.12]} />
          <primitive object={stanchionSteelMat} attach="material" />
        </mesh>
        <mesh position={[0.45, -1.045, 0]}>
          <boxGeometry args={[0.11, 0.85, 0.11]} />
          <primitive object={stanchionSteelMat} attach="material" />
        </mesh>
        <mesh position={[0.45, -1.4625, 0]}>
          <boxGeometry args={[0.24, 0.04, 0.24]} />
          <primitive object={stanchionSteelMat} attach="material" />
        </mesh>
      </group>

      {/* Overhead & Front Stage-to-Audience Wash Spotlight (Unified fixture for controlled contrast and 60 FPS performance) */}
      {quality !== "LIGHT" && (
        <pointLight position={[0.0, 5.2, 1.8]} intensity={14 * liveFactor} color="#e0f2fe" distance={15} decay={1.8} />
      )}
    </group>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// KHỞI ĐỘNG CEILING BEAMS (Volumetric High-Ceiling Beams at Y = 8.5m rọi xuống bục thí sinh Y = 0.22m)
// ─────────────────────────────────────────────────────────────────────────────

let _kdBeamTexture: THREE.CanvasTexture | null = null;
export function getKhoiDongBeamTexture(): THREE.CanvasTexture | null {
  if (_kdBeamTexture) return _kdBeamTexture;
  if (typeof document === "undefined") return null;
  const width = 128;
  const height = 256;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    const imgData = ctx.createImageData(width, height);
    const data = imgData.data;
    for (let y = 0; y < height; y++) {
      const v = (height - 1 - y) / (height - 1); // 0 at bottom, 1 at top
      let vert = 1.0;
      if (v > 0.90) vert = Math.sin(((1.0 - v) / 0.10) * Math.PI * 0.5);
      else if (v < 0.08) vert = Math.sin((v / 0.08) * Math.PI * 0.5);
      for (let x = 0; x < width; x++) {
        const u = x / (width - 1);
        const dx = (u - 0.5) * 2.0;
        const horiz = Math.max(0, Math.cos(dx * (Math.PI * 0.5)));
        const alpha = Math.round(255 * vert * Math.pow(horiz, 1.6));
        const idx = (y * width + x) * 4;
        data[idx] = 255;
        data[idx + 1] = 255;
        data[idx + 2] = 255;
        data[idx + 3] = alpha;
      }
    }
    ctx.putImageData(imgData, 0, 0);
  }
  _kdBeamTexture = new THREE.CanvasTexture(canvas);
  _kdBeamTexture.wrapS = THREE.ClampToEdgeWrapping;
  _kdBeamTexture.wrapT = THREE.ClampToEdgeWrapping;
  return _kdBeamTexture;
}

interface KhoiDongBulbFixtureProps {
  index: number;
  podiumPos: [number, number, number];
  kdStartCooldownUntil?: number | null;
  currentRound?: string | null;
  activeMainContestantSeat?: number | null;
  isContestantDimmed?: boolean;
  isSoloKd?: boolean;
  is5sBuzzerChasing?: boolean;
  spotlightChaseIndices?: number[];
  lockedSpotlightSeat?: number | null;
  isIdle?: boolean;
  quality?: "HIGH" | "MEDIUM" | "LIGHT";
  serverNow?: () => number;
}

function KhoiDongBulbFixture({
  index,
  podiumPos,
  kdStartCooldownUntil,
  currentRound,
  activeMainContestantSeat,
  isContestantDimmed = false,
  isSoloKd = false,
  is5sBuzzerChasing = false,
  spotlightChaseIndices,
  lockedSpotlightSeat = null,
  isIdle = false,
  quality,
  serverNow,
}: KhoiDongBulbFixtureProps) {
  const isKD = currentRound === "khoiDong" || kdStartCooldownUntil != null;
  const aimGroupRef = useRef<THREE.Group>(null);
  const lensMatRef = useRef<THREE.MeshStandardMaterial>(null);
  const spotRef = useRef<THREE.SpotLight>(null);

  const fixturePos = useMemo<[number, number, number]>(() => {
    const px = podiumPos[0];
    const pz = podiumPos[2];
    const fx = +(px * 0.86).toFixed(3);
    const fz = +(pz * 0.86 + 0.42).toFixed(3);
    return [fx, 6.20, fz];
  }, [podiumPos]);

  const targetPos = useMemo<[number, number, number]>(() => {
    return [podiumPos[0], 1.15, podiumPos[2]];
  }, [podiumPos]);

  const localTarget = useMemo<[number, number, number]>(() => {
    return [
      +(targetPos[0] - fixturePos[0]).toFixed(3),
      +(targetPos[1] - fixturePos[1]).toFixed(3),
      +(targetPos[2] - fixturePos[2]).toFixed(3),
    ];
  }, [targetPos, fixturePos]);

  const targetObj = useMemo(() => {
    const obj = new THREE.Object3D();
    obj.position.set(localTarget[0], localTarget[1], localTarget[2]);
    obj.updateMatrixWorld();
    return obj;
  }, [localTarget]);

  useEffect(() => {
    if (aimGroupRef.current) {
      aimGroupRef.current.lookAt(localTarget[0], localTarget[1], localTarget[2]);
    }
  }, [localTarget]);

  const isLocked = lockedSpotlightSeat === index;
  const isChased = is5sBuzzerChasing && Boolean(spotlightChaseIndices?.includes(index));
  const isSoloSeatLit = isSoloKd && activeMainContestantSeat === index;
  const isSpecialBeam = isLocked || isChased || isSoloSeatLit;
  const beamColor = isChased && !isLocked ? "#00e5ff" : "#ffffff";
  const beamOpacity = isLocked || isChased ? 0.055 : isSoloSeatLit ? 0.036 : 0.0;

  useFrame((_, delta) => {
    const safeDelta = Math.min(typeof delta === "number" && delta > 0 ? delta : 0.016, 0.05);
    const now = serverNow ? serverNow() : Date.now();
    let currentInt = isIdle ? 2.5 : 8.0; // Balanced overhead fill across ALL contestants left-to-right
    let lightColorHex = "#fffcf5";
    let lensInt = isIdle ? 0.25 : 0.70;

    if (isLocked) {
      currentInt = 16.5;
      lightColorHex = "#ffffff";
      lensInt = 2.8;
    } else if (isChased) {
      currentInt = 15.0;
      lightColorHex = "#00e5ff";
      lensInt = 2.8;
    } else if (isSoloKd) {
      if (isKD && kdStartCooldownUntil != null && now < kdStartCooldownUntil) {
        const elapsedSec = Math.max(0, 3.5 - (kdStartCooldownUntil - now) / 1000);
        const sweepTriggerTime = index * 0.28;
        if (activeMainContestantSeat === index) {
          const flare = Math.max(0, 1.0 - Math.max(0, elapsedSec - sweepTriggerTime) * 1.6);
          currentInt = 13.5 + 4.5 * flare;
          lensInt = 2.5;
        } else {
          currentInt = 0.0;
          lensInt = 0.08;
        }
      } else {
        currentInt = activeMainContestantSeat === index ? 15.5 : 0.0;
        lensInt = activeMainContestantSeat === index ? 2.6 : 0.08;
      }
      lightColorHex = "#ffffff";
    } else if (isContestantDimmed) {
      // Về Đích dimmed podium row: keep uninvolved seats off so center contestant / chased pair pop cleanly
      currentInt = 0.0;
      lensInt = 0.08;
    } else if (isKD && kdStartCooldownUntil != null && now < kdStartCooldownUntil) {
      const elapsedSec = Math.max(0, 3.5 - (kdStartCooldownUntil - now) / 1000);
      const sweepTriggerTime = index * 0.28;
      if (elapsedSec < sweepTriggerTime) {
        currentInt = 2.0;
      } else {
        const flare = Math.max(0, 1.0 - (elapsedSec - sweepTriggerTime) * 1.8);
        currentInt = 8.0 + 9.0 * flare;
      }
      lensInt = 0.7 + currentInt * 0.1;
    }

    if (spotRef.current) {
      const fadeRate = currentInt < spotRef.current.intensity ? 2.4 : 6.0;
      const nextInt =
        isLocked || isChased
          ? currentInt
          : THREE.MathUtils.lerp(spotRef.current.intensity, currentInt, Math.min(1, safeDelta * fadeRate));
      spotRef.current.intensity = nextInt < 0.03 ? 0 : nextInt;
      spotRef.current.color.set(lightColorHex);
      spotRef.current.visible = spotRef.current.intensity > 0.03;
    }
    if (lensMatRef.current) {
      lensMatRef.current.emissive.set(isChased && !isLocked ? "#00e5ff" : "#ffffff");
      const lensRate = lensInt < lensMatRef.current.emissiveIntensity ? 2.4 : 6.0;
      lensMatRef.current.emissiveIntensity =
        isLocked || isChased
          ? lensInt
          : THREE.MathUtils.lerp(lensMatRef.current.emissiveIntensity, lensInt, Math.min(1, safeDelta * lensRate));
    }
  });

  return (
    <group position={fixturePos}>
      {/* 1. Truss Rail Clamp */}
      <mesh position={[0, 0.08, 0]}>
        <boxGeometry args={[0.06, 0.12, 0.06]} />
        <meshStandardMaterial color="#1e293b" metalness={0.88} roughness={0.25} />
      </mesh>

      {/* 2. Aiming Spotlight Fixture */}
      <group ref={aimGroupRef}>
        <mesh rotation={[Math.PI / 2, 0, 0]}>
          <cylinderGeometry args={[0.065, 0.085, 0.18, quality === "LIGHT" ? 12 : 16]} />
          <meshStandardMaterial color="#0b1120" metalness={0.9} roughness={0.2} />
        </mesh>
        <mesh position={[0, 0, 0.091]}>
          <circleGeometry args={[0.065, 16]} />
          <meshStandardMaterial
            ref={lensMatRef}
            color="#ffffff"
            emissive="#ffffff"
            emissiveIntensity={0.7}
            roughness={0.1}
            toneMapped={false}
          />
        </mesh>
      </group>

      {/* 3. Real Three.js SpotLight */}
      <primitive object={targetObj} />
      <spotLight
        ref={spotRef}
        position={[0, 0, 0]}
        target={targetObj}
        color="#fffcf5"
        intensity={8.0}
        angle={0.38}
        penumbra={0.72}
        distance={15.0}
        decay={1.15}
        castShadow={false}
      />

      {/* 4. Volumetric Beam (Persistently mounted, toggled smoothly via visible prop) */}
      <VolumetricLightBeam
        start={[0, 0, 0]}
        target={localTarget}
        color={beamColor}
        opacity={beamOpacity}
        radiusTop={0.010}
        radiusBottom={isChased || isLocked ? 0.18 : 0.11}
        visible={isSpecialBeam}
      />
    </group>
  );
}

export function KhoiDongCeilingBeams({
  totalSeats = 4,
  kdStartCooldownUntil = null,
  currentRound = null,
  activeMainContestantSeat = null,
  isContestantDimmed = false,
  isSoloKd = false,
  is5sBuzzerChasing = false,
  spotlightChaseIndices,
  lockedSpotlightSeat = null,
  isIdle = false,
  quality = "HIGH",
  serverNow,
}: {
  totalSeats?: number;
  kdStartCooldownUntil?: number | null;
  currentRound?: string | null;
  activeMainContestantSeat?: number | null;
  isContestantDimmed?: boolean;
  isSoloKd?: boolean;
  is5sBuzzerChasing?: boolean;
  spotlightChaseIndices?: number[];
  lockedSpotlightSeat?: number | null;
  isIdle?: boolean;
  quality?: "HIGH" | "MEDIUM" | "LIGHT";
  serverNow?: () => number;
}) {
  const count = Math.min(8, Math.max(1, totalSeats));
  const beamPositions = useMemo(() => {
    return Array.from({ length: count }, (_, idx) => {
      return getContestantPodiumWorldPos(idx, count, 0.22);
    });
  }, [count]);

  const isCenterVeDichLit =
    currentRound === "veDich" &&
    isContestantDimmed &&
    !isSoloKd &&
    !is5sBuzzerChasing &&
    lockedSpotlightSeat == null;

  return (
    <group name="khoi-dong-ceiling-beams">
      {beamPositions.map((pos, idx) => (
        <KhoiDongBulbFixture
          key={`kd-ceiling-bulb-${idx}`}
          index={idx}
          podiumPos={pos}
          kdStartCooldownUntil={kdStartCooldownUntil}
          currentRound={currentRound}
          activeMainContestantSeat={activeMainContestantSeat}
          isContestantDimmed={isContestantDimmed}
          isSoloKd={isSoloKd}
          is5sBuzzerChasing={is5sBuzzerChasing}
          spotlightChaseIndices={spotlightChaseIndices}
          lockedSpotlightSeat={lockedSpotlightSeat}
          isIdle={isIdle}
          quality={quality}
          serverNow={serverNow}
        />
      ))}
      {/* Dedicated Ceiling Spotlight illuminating Về Đích Center Stage Contestant */}
      <TargetedSpotLight
        position={[0.45, 6.20, 0.40]}
        targetPosition={[-0.20, 1.35, -0.25]}
        color="#fffaf0"
        intensity={isCenterVeDichLit ? 15.0 : 0.0}
        angle={0.34}
        penumbra={0.55}
        distance={13.0}
        decay={1.1}
        castShadow={false}
      />
      <VolumetricLightBeam
        start={[0.45, 6.20, 0.40]}
        target={[-0.20, 1.35, -0.25]}
        color="#fffaf0"
        opacity={isCenterVeDichLit ? 0.032 : 0.0}
        radiusTop={0.012}
        radiusBottom={0.14}
        visible={isCenterVeDichLit}
      />
    </group>
  );
}

/**
 * Studio Lighting Rig Controller:
 * Coordinates multi-zone broadcast illumination, smooth blue/red color fades,
 * and Về Đích dramatic dimming + spotlight chase behaviors.
 */
export function StudioLighting({
  screenFadeProgress = 0,
  stageFadeProgress = 0,
  audienceFadeProgress = 0,
  quality = "HIGH",
  isVeDichDimmed = false,
  isSoloKd = false,
  activeMainContestantSeat = null,
  is5sBuzzerChasing = false,
  spotlightChaseIndex = 0,
  spotlightChaseIndices,
  lockedSpotlightSeat = null,
  introStartedAt = null,
  serverNow,
  camAngle = 1,
  ptzZoom = 1.0,
  pushInProgress = 0,
  isIdle,
  idleFadeProgress,
  isGrandstandFullLit = false,
  totalSeats = 4,
  isEntranceActive = false,
  isAwardsActive = false,
  kdStartCooldownUntil = null,
  currentRound = null,
  ptzYaw = 0,
}: StudioLightingProps) {
  const { scene } = useThree();
  if (typeof window !== "undefined") {
    (window as any).__THREE_SCENE__ = scene;
  }
  // Opening sequence light progression:
  // 0-4s: Pitch black (dimFactor = 0.04)
  // 4-12s: Hexagon portal / MC illuminated (dimFactor = 0.22)
  // 12-20s: Full studio wash lights turn on (dimFactor -> 1.0)
  const now = serverNow ? serverNow() : Date.now();
  let introDimFactor = 1.0;
  let mcSpotIntensity = 6.0;

  if (introStartedAt) {
    const elapsedSec = Math.max(0, (now - introStartedAt) / 1000);
    if (elapsedSec < 16) {
      if (elapsedSec < 2.5) {
        // 0.0s - 2.5s: Studio starts in dramatic darkness, only glowing neon tubes and LED logos illuminate
        introDimFactor = 0.05;
        mcSpotIntensity = 0.5;
      } else if (elapsedSec < 9.5) {
        // 2.5s - 9.5s: Smooth gradual illumination as MCs step in from the wings
        const washT = (elapsedSec - 2.5) / 7.0;
        const smoothWash = washT * washT * (3 - 2 * washT);
        introDimFactor = 0.05 + 0.95 * smoothWash;
        mcSpotIntensity = 0.5 + 5.5 * smoothWash;
      } else {
        introDimFactor = 1.0;
        mcSpotIntensity = 6.0;
      }
    }
  }

  // Pre-match idle lighting fade evaluation (R4):
  // When in pre-match standby (idleFadeProgress -> 1.0), all direct spotlights, key/fill lights,
  // and stage wash lights are fully extinguished. Ambient light dims to 0.04 deep midnight sapphire (#081226)
  // and screen downlight bounce to 0.6. Self-illuminated floor perimeter LED strips remain 100% luminous.
  const effectiveIdleFade = useMemo(() => {
    if (idleFadeProgress !== undefined) return idleFadeProgress;
    if (isIdle !== undefined) return isIdle ? 1.0 : 0.0;
    if (introStartedAt != null) {
      const elapsedSec = Math.max(0, (now - introStartedAt) / 1000);
      if (elapsedSec < 1.2) {
        const t = elapsedSec / 1.2;
        return 1.0 - t * t * (3 - 2 * t);
      }
      return 0.0;
    }
    if (isVeDichDimmed || screenFadeProgress > 0 || stageFadeProgress > 0 || audienceFadeProgress > 0) {
      return 0.0;
    }
    return 0.4;
  }, [idleFadeProgress, isIdle, introStartedAt, isVeDichDimmed, screenFadeProgress, stageFadeProgress, audienceFadeProgress]);

  // Overall multiplier for active broadcast lighting
  const liveFactor = (1.0 - effectiveIdleFade) * introDimFactor;

  // Screen Zone Down-Wash Color (Deep Royal Navy -> Deep Crimson)
  const screenWashColor = useMemo(() => {
    const c = new THREE.Color("#061539");
    c.lerp(new THREE.Color("#88081a"), screenFadeProgress);
    return c;
  }, [screenFadeProgress]);

  // Stage Back Wash Color (Deep Royal Navy -> Deep Crimson)
  const stageBackColor = useMemo(() => {
    const c = new THREE.Color("#020b24");
    c.lerp(new THREE.Color("#88081a"), stageFadeProgress);
    return c;
  }, [stageFadeProgress]);

  // Stage Rim Wash Color (Royal Sapphire -> Deep Crimson)
  const stageRimColor = useMemo(() => {
    const c = new THREE.Color("#1d4ed8");
    c.lerp(new THREE.Color("#991b1b"), stageFadeProgress);
    return c;
  }, [stageFadeProgress]);

  // Audience Wash & Front Key Colors (S14 Deep Royal Navy -> Deep Crimson)
  const audienceWashColor = useMemo(() => {
    const c = new THREE.Color("#1d4ed8");
    c.lerp(new THREE.Color("#991b1b"), audienceFadeProgress);
    return c;
  }, [audienceFadeProgress]);

  const audienceFrontKeyColor = useMemo(() => {
    const c = new THREE.Color("#dbeafe");
    c.lerp(new THREE.Color("#fecdd3"), audienceFadeProgress * 0.65);
    return c;
  }, [audienceFadeProgress]);

  // Grandstand Illumination Factor (R4):
  // - Lobby idle: dim sapphire standby (0.08)
  // - Opening MC greeting before Contestant Intro: moderate television blue wash (0.55)
  // - Contestant Introduction & Competition Rounds (isGrandstandFullLit / isEntranceActive): 100% bright & clear (1.0, or 0.28 in VeDich dimmed)
  const grandstandLightFactor = useMemo(() => {
    if (isGrandstandFullLit || isEntranceActive || camAngle === 11 || camAngle === 12 || camAngle === 13 || camAngle === 19 || camAngle === 20) {
      return isVeDichDimmed ? 0.28 : 1.0;
    }
    if (isIdle) {
      return 0.08;
    }
    if (introStartedAt != null) {
      return THREE.MathUtils.lerp(0.12, 0.55, liveFactor);
    }
    return THREE.MathUtils.lerp(0.12, isVeDichDimmed ? 0.28 : 1.0, liveFactor);
  }, [isGrandstandFullLit, isEntranceActive, camAngle, isVeDichDimmed, isIdle, introStartedAt, liveFactor]);

  const dynamicContestantPositions = useMemo(() => {
    const count = Math.min(8, Math.max(1, totalSeats || 4));
    return Array.from({ length: count }, (_, idx) => getContestantPodiumWorldPos(idx, count, 0.22));
  }, [totalSeats]);

  // Ambient & Key Light Intensity Factors (Deep Royal Navy & Deep Crimson with low-key baseline 0.10 - 0.12)
  const targetAmbient = (isVeDichDimmed ? 0.10 : 0.45) * introDimFactor;
  const ambientIntensity = THREE.MathUtils.lerp(0.12, targetAmbient, liveFactor);
  const ambientColor = useMemo(() => {
    const c = new THREE.Color("#020b24");
    c.lerp(new THREE.Color("#061539"), liveFactor);
    return c;
  }, [liveFactor]);

  const keyIntensity = (isVeDichDimmed ? 1.0 : 3.0) * THREE.MathUtils.lerp(0.4, 1.0, liveFactor);
  const fillIntensity = (isVeDichDimmed ? 0.6 : 1.6) * THREE.MathUtils.lerp(0.4, 1.0, liveFactor);
  // Screen downlight bounce: 0.8 in idle, fading up to full broadcast intensity (3.2)
  const screenBounceIntensity = THREE.MathUtils.lerp(
    0.8,
    (isVeDichDimmed ? 1.0 : 3.2) * introDimFactor,
    1.0 - effectiveIdleFade
  );

  // Front Broadcast Key Flood Light intensity: restrained (0.60 standby, 0.85 active) to eliminate step specular burnout
  const frontFloodIntensity = THREE.MathUtils.lerp(
    0.60,
    (isVeDichDimmed ? 0.45 : 0.85) * introDimFactor,
    liveFactor
  );

  // MC Podiums 3-Point Stage Lighting Rig Intensities (Calibrated for Broadcast Clarity & Distance Falloff):
  // - Key: match 22.0, standby 14.0 (decay 0.5 over 5.4m distance)
  // - Fill: match 10.0, standby 6.0 (decay 0.8)
  // - Rim: match 6.5, standby 4.0 (decay 1.2)
  const mcKeyIntensity = THREE.MathUtils.lerp(
    MC_LIGHTING_RIG_CONFIG.keyLight.minIntensity,
    MC_LIGHTING_RIG_CONFIG.keyLight.maxIntensity * (isVeDichDimmed ? 0.7 : 1.0),
    liveFactor
  );
  const mcFillIntensity = THREE.MathUtils.lerp(
    MC_LIGHTING_RIG_CONFIG.fillLight.minIntensity,
    MC_LIGHTING_RIG_CONFIG.fillLight.maxIntensity * (isVeDichDimmed ? 0.7 : 1.0),
    liveFactor
  );
  const mcRimIntensity = THREE.MathUtils.lerp(
    MC_LIGHTING_RIG_CONFIG.rimLight.minIntensity,
    MC_LIGHTING_RIG_CONFIG.rimLight.maxIntensity * (isVeDichDimmed ? 0.7 : 1.0),
    liveFactor
  );

  // Contestant Podiums Balanced Stage Lighting Rig Intensities:
  // Normal: Sector 1 = Sector 2 = 5.5, Arc Fill = 3.5 (even with per-seat ceiling spots).
  // Dimmed (Solo KD / Về Đích): drop contestant podium row wash ~85% so active ceiling spot / 0.5s paired chase pops!
  const tsSec1Intensity = THREE.MathUtils.lerp(3.2, isVeDichDimmed ? 0.65 : 5.5, liveFactor);
  const tsSec2Intensity = THREE.MathUtils.lerp(3.2, isVeDichDimmed ? 0.65 : 5.5, liveFactor);
  const tsArcIntensity = THREE.MathUtils.lerp(2.0, isVeDichDimmed ? 0.45 : 3.5, liveFactor);

  return (
    <group>
      {/* ── 1. AMBIENT & BROADCAST KEY LIGHTS ── */}
      <ambientLight intensity={ambientIntensity} color={ambientColor} />

      {/* Screen Zone Overhead Downlight (Emits ambient screen bounce light onto reflective stage floor) */}
      <pointLight position={[0, 5.0, -4.5]} intensity={screenBounceIntensity} color={screenWashColor} distance={12} />

      {/* Main Directional Key Spotlight (Stage Center - Soft PCF shadow caster covering stage and contestant line) */}
      <directionalLight
        position={[4.5, 12.0, 7.5]}
        intensity={keyIntensity}
        color="#ffffff"
        castShadow={quality !== "LIGHT"}
        shadow-bias={-0.0003}
        shadow-normalBias={0.02}
        shadow-mapSize={[2048, 2048]}
        shadow-camera-near={1}
        shadow-camera-far={26}
        shadow-camera-left={-9}
        shadow-camera-right={9}
        shadow-camera-top={9}
        shadow-camera-bottom={-9}
      />

      {/* Fill Light (Stage Left) - Always kept even in LIGHT mode so left/right contestants illuminate equally */}
      <directionalLight
        position={[-6.0, 10.0, 6.0]}
        intensity={fillIntensity}
        color="#e0f2fe"
      />

      {/* Front Broadcast Key Flood Light (Preserved in LIGHT mode so /admin/sandbox podiums are bright) */}
      <directionalLight
        position={[0.0, 5.5, 7.5]}
        intensity={frontFloodIntensity}
        color="#ffffff"
      />

      {/* ── MC PODIUMS 3-POINT STAGE LIGHTING RIG ── */}
      {/* MC Key Light: Warm quartz front key illuminating MC faces & wardrobe */}
      <TargetedSpotLight
        position={MC_LIGHTING_RIG_CONFIG.keyLight.position}
        targetPosition={MC_LIGHTING_RIG_CONFIG.keyLight.targetPosition}
        color={MC_LIGHTING_RIG_CONFIG.keyLight.color}
        intensity={mcKeyIntensity}
        angle={MC_LIGHTING_RIG_CONFIG.keyLight.angle}
        penumbra={MC_LIGHTING_RIG_CONFIG.keyLight.penumbra}
        distance={MC_LIGHTING_RIG_CONFIG.keyLight.distance}
        decay={MC_LIGHTING_RIG_CONFIG.keyLight.decay}
        castShadow={false}
      />

      {/* MC Fill Light: Warm white cross fill to eliminate harsh facial shadows */}
      <TargetedSpotLight
        position={MC_LIGHTING_RIG_CONFIG.fillLight.position}
        targetPosition={MC_LIGHTING_RIG_CONFIG.fillLight.targetPosition}
        color={MC_LIGHTING_RIG_CONFIG.fillLight.color}
        intensity={mcFillIntensity}
        angle={MC_LIGHTING_RIG_CONFIG.fillLight.angle}
        penumbra={MC_LIGHTING_RIG_CONFIG.fillLight.penumbra}
        distance={MC_LIGHTING_RIG_CONFIG.fillLight.distance}
        decay={MC_LIGHTING_RIG_CONFIG.fillLight.decay}
        castShadow={false}
      />

      {/* MC Back/Rim Light: Daylight separation rim delineating shoulders and hair from backdrop */}
      <TargetedSpotLight
        position={MC_LIGHTING_RIG_CONFIG.rimLight.position}
        targetPosition={MC_LIGHTING_RIG_CONFIG.rimLight.targetPosition}
        color={MC_LIGHTING_RIG_CONFIG.rimLight.color}
        intensity={mcRimIntensity}
        angle={MC_LIGHTING_RIG_CONFIG.rimLight.angle}
        penumbra={MC_LIGHTING_RIG_CONFIG.rimLight.penumbra}
        distance={MC_LIGHTING_RIG_CONFIG.rimLight.distance}
        decay={MC_LIGHTING_RIG_CONFIG.rimLight.decay}
        castShadow={false}
      />

      {/* MC Desk Local Warm Overhead Downlight (Milestone 3 R3 - illuminates desk & presenters directly) */}
      <pointLight
        position={MC_LIGHTING_RIG_CONFIG.deskDownlight.position}
        color={MC_LIGHTING_RIG_CONFIG.deskDownlight.color}
        intensity={MC_LIGHTING_RIG_CONFIG.deskDownlight.baseIntensity * liveFactor}
        distance={MC_LIGHTING_RIG_CONFIG.deskDownlight.distance}
        decay={MC_LIGHTING_RIG_CONFIG.deskDownlight.decay}
      />

      {/* ── CONTESTANT PODIUMS BALANCED STAGE LIGHTING RIG ── */}
      {/* TS Sector 1 Key: Crisp keylight covering left sector of centered Stage Left dais */}
      <TargetedSpotLight
        position={[-3.60, 5.80, 2.00]}
        targetPosition={[-6.45, 1.25, -1.00]}
        color="#fffcf5"
        intensity={tsSec1Intensity}
        angle={0.72}
        penumbra={0.50}
        distance={14}
        decay={1.5}
        castShadow={false}
      />

      {/* TS Sector 2 Key: Crisp keylight covering right sector of centered Stage Left dais */}
      <TargetedSpotLight
        position={[-2.20, 5.80, -1.20]}
        targetPosition={[-5.10, 1.25, -4.60]}
        color="#fffcf5"
        intensity={tsSec2Intensity}
        angle={0.72}
        penumbra={0.50}
        distance={14}
        decay={1.5}
        castShadow={false}
      />

      {/* TS Arc Fill Flood: Soft sky-blue arc wash centered on midPhi = 0.346 rad covering all 2..8 podiums */}
      <TargetedSpotLight
        position={[-0.80, 5.20, 1.80]}
        targetPosition={[-6.25, 1.10, -2.76]}
        color="#e0f2fe"
        intensity={tsArcIntensity}
        angle={0.90}
        penumbra={0.60}
        distance={16}
        decay={1.5}
        castShadow={false}
      />

      {/* ── 2. STAGE BACK LIGHTS (Pruned in LIGHT mode) ── */}
      {quality !== "LIGHT" && (
        <>
          <TargetedSpotLight
            position={[-7.5, 8.5, -5.0]}
            targetPosition={[0, 3.0, -6.5]}
            intensity={(isVeDichDimmed ? 2.0 : 5.5) * liveFactor}
            color={stageBackColor}
            angle={0.65}
            penumbra={0.5}
            distance={20}
            castShadow={false}
          />
          <TargetedSpotLight
            position={[7.5, 8.5, -5.0]}
            targetPosition={[0, 3.0, -6.5]}
            intensity={(isVeDichDimmed ? 2.0 : 5.5) * liveFactor}
            color={stageBackColor}
            angle={0.65}
            penumbra={0.5}
            distance={20}
            castShadow={false}
          />

          {/* Broadcast Wing Cyc Wash & Halo Light (Unified fixture for smooth atmospheric stage wash and 60 FPS performance) */}
          <pointLight
            position={[0, 5.5, -5.5]}
            color={screenWashColor}
            intensity={THREE.MathUtils.lerp(0.5, isVeDichDimmed ? 1.2 : 3.5, 1.0 - effectiveIdleFade)}
            distance={18}
          />
        </>
      )}

      {/* ── 3 & 3B. UNIFIED CONTESTANT CEILING BEAMS, VỀ ĐÍCH CENTER SPOTLIGHT & 0.5S PAIRED CHASE ── */}
      <KhoiDongCeilingBeams
        totalSeats={totalSeats}
        kdStartCooldownUntil={kdStartCooldownUntil}
        currentRound={currentRound}
        activeMainContestantSeat={activeMainContestantSeat}
        isContestantDimmed={isVeDichDimmed}
        isSoloKd={isSoloKd}
        is5sBuzzerChasing={is5sBuzzerChasing}
        spotlightChaseIndices={spotlightChaseIndices}
        lockedSpotlightSeat={lockedSpotlightSeat}
        isIdle={Boolean(isIdle)}
        quality={quality}
        serverNow={serverNow}
      />

      {/* ── 4. AUDIENCE AMPHITHEATER LIGHTS & CONTESTANT ENTRANCE CONTRAST ── */}
      <TargetedSpotLight
        position={[0, 7.2, 1.2]}
        targetPosition={[0, 1.5, 10.6]}
        intensity={(isEntranceActive ? 6.0 : 9.5) * grandstandLightFactor}
        color={audienceFrontKeyColor}
        angle={0.95}
        penumbra={0.55}
        distance={24}
        decay={1.05}
        castShadow={false}
      />
      <TargetedSpotLight
        position={[0, 9.0, 4.0]}
        targetPosition={[0, 2.0, 12.0]}
        intensity={(isEntranceActive ? 3.8 : 6.0) * grandstandLightFactor}
        color={audienceWashColor}
        angle={0.85}
        penumbra={0.6}
        distance={24}
        decay={1.15}
        castShadow={false}
      />

      {/* DEDICATED CONTESTANT ENTRANCE FOLLOW SPOTLIGHT */}
      {/* High-intensity crisp warm follow spotlight tracking the central entrance staircase & walkway */}
      <TargetedSpotLight
        position={[0.0, 8.50, 4.80]}
        targetPosition={[0.0, 1.30, 9.80]}
        intensity={isEntranceActive ? 16.0 : 0.0}
        color="#fffbeb"
        angle={0.32}
        penumbra={0.35}
        distance={22}
        decay={1.1}
        castShadow={false}
      />
      {/* Contestant Backlight / Rim Separation from Grandstand */}
      <TargetedSpotLight
        position={[0.0, 6.80, 13.50]}
        targetPosition={[0.0, 1.20, 9.50]}
        intensity={isEntranceActive ? 8.5 : 0.0}
        color="#e0f2fe"
        angle={0.40}
        penumbra={0.45}
        distance={18}
        decay={1.2}
        castShadow={false}
      />

      {/* ── 6. STUDIO ENVIRONMENT GEOMETRY ── */}
      <StudioFloor
        stageFadeProgress={stageFadeProgress}
        quality={quality}
        liveFactor={liveFactor}
        introStartedAt={introStartedAt}
        isIdle={isIdle}
        serverNow={serverNow}
      />
      <StudioWalls stageFadeProgress={stageFadeProgress} liveFactor={liveFactor} />
      <StudioCeilingRig
        isDimmed={isVeDichDimmed}
        liveFactor={liveFactor}
        quality={quality}
        currentRound={currentRound}
        stageFadeProgress={stageFadeProgress}
        screenFadeProgress={screenFadeProgress}
        isAwardsActive={isAwardsActive}
      />
      <AudienceAmphitheater
        audienceFadeProgress={audienceFadeProgress}
        quality={quality}
        liveFactor={Math.max(liveFactor, grandstandLightFactor)}
        camAngle={camAngle}
        isEntranceActive={isEntranceActive}
        introStartedAt={introStartedAt}
        ptzYaw={ptzYaw}
      />
      <BroadcastCameras
        camAngle={camAngle}
        ptzZoom={ptzZoom}
        pushInProgress={pushInProgress}
        totalSeats={totalSeats}
      />
    </group>
  );
}
