import React, { useMemo, useRef } from "react";
import * as THREE from "three";
import { useFrame } from "@react-three/fiber";
import type { OlympiaAwardsState, OlympiaAwardTier, Seat } from "../../../lib/olympia/types";

export interface VictoryPodium3DProps {
  awardsState?: OlympiaAwardsState | null;
  seats?: Seat[] | null;
  totalSeats?: number;
}

// ── TRUE SEAMLESS CONCENTRIC CIRCULAR ARC PODIUM GEOMETRY CONSTANTS ──
// Root is placed at world [0, 0.22, -0.60].
// Center of curvature sits in front toward audience (+Z), so the podium curves smoothly
// as a real concave /-\ broadcast arc embracing the studio camera with ZERO gaps between tiers.
const PODIUM_ROOT_Y = 0.22;
const PODIUM_ROOT_Z = -0.60;
const ARC_CENTER_Z_LOCAL = 3.10;
const ARC_R_IN = 2.65;
const ARC_R_OUT = 3.65;
const ARC_R_MID = (ARC_R_IN + ARC_R_OUT) / 2; // 3.15m

const TIER1_HEIGHT = 0.48; // Surface Y = 0.22 + 0.48 = 0.70m
const TIER2_HEIGHT = 0.32; // Surface Y = 0.22 + 0.32 = 0.54m
const TIER3_HEIGHT = 0.18; // Surface Y = 0.22 + 0.18 = 0.40m

const DEG = Math.PI / 180;
const TIER1_HALF_ANG = 15 * DEG; // [-15°, +15°]
const TIER2_START_ANG = -44 * DEG; // [-44°, -15°] seamlessly joined to Tier 1 at -15°

function getTier3EndAng(thirdCount: number): number {
  if (thirdCount >= 4) return 56 * DEG;
  if (thirdCount === 3) return 49 * DEG;
  return 44 * DEG; // [+15°, +44°] seamlessly joined to Tier 1 at +15°
}

function arcPointWorld(theta: number, r: number, y: number): [number, number, number] {
  const x = r * Math.sin(theta);
  const zLocal = ARC_CENTER_Z_LOCAL - r * Math.cos(theta);
  return [+x.toFixed(3), +y.toFixed(3), +(PODIUM_ROOT_Z + zLocal).toFixed(3)];
}

function arcPointLocal(theta: number, r: number, y: number): [number, number, number] {
  const x = r * Math.sin(theta);
  const zLocal = ARC_CENTER_Z_LOCAL - r * Math.cos(theta);
  return [+x.toFixed(3), +y.toFixed(3), +zLocal.toFixed(3)];
}

function getContestantArcTheta(
  seatId: number,
  awardsState?: OlympiaAwardsState | null
): { theta: number; surfaceY: number } {
  if (!awardsState) return { theta: 0, surfaceY: PODIUM_ROOT_Y + TIER1_HEIGHT };
  const { first, second, third } = awardsState.tiers;

  if (first.includes(seatId)) {
    const idx = first.indexOf(seatId);
    const count = Math.max(1, first.length);
    const span = count > 1 ? Math.min(20 * DEG, (count - 1) * 9 * DEG) : 0;
    const theta = count > 1 ? -span / 2 + (idx / (count - 1)) * span : 0;
    return { theta, surfaceY: PODIUM_ROOT_Y + TIER1_HEIGHT };
  }

  if (second.includes(seatId)) {
    const idx = second.indexOf(seatId);
    const count = Math.max(1, second.length);
    const mid = (TIER2_START_ANG + -TIER1_HALF_ANG) / 2;
    const span = count > 1 ? Math.min(18 * DEG, (count - 1) * 9 * DEG) : 0;
    const theta = count > 1 ? mid - span / 2 + (idx / (count - 1)) * span : mid;
    return { theta, surfaceY: PODIUM_ROOT_Y + TIER2_HEIGHT };
  }

  if (third.includes(seatId)) {
    const idx = third.indexOf(seatId);
    const count = Math.max(1, third.length);
    const endAng = getTier3EndAng(count);
    const mid = (TIER1_HALF_ANG + endAng) / 2;
    const maxSpan = endAng - TIER1_HALF_ANG - 10 * DEG;
    const span = count > 1 ? Math.min(maxSpan, (count - 1) * 9.5 * DEG) : 0;
    const theta = count > 1 ? mid - span / 2 + (idx / (count - 1)) * span : mid;
    return { theta, surfaceY: PODIUM_ROOT_Y + TIER3_HEIGHT };
  }

  return { theta: 0, surfaceY: PODIUM_ROOT_Y };
}

/**
 * World coordinates for contestants standing on the seamless 3-tier curved arc Victory Podium.
 */
export function getVictoryPodiumSlotWorldPos(
  seatId: number,
  awardsState?: OlympiaAwardsState | null,
  _totalSeats: number = 4
): [number, number, number] {
  if (!awardsState) return [0, PODIUM_ROOT_Y, PODIUM_ROOT_Z];
  const { theta, surfaceY } = getContestantArcTheta(seatId, awardsState);
  return arcPointWorld(theta, ARC_R_MID, surfaceY);
}

/**
 * Clear floor-level approach point directly in front of each contestant's Victory Podium step
 * so contestants walk around to the front and step UP onto the podium without EVER clipping through it.
 */
export function getVictoryPodiumApproachWorldPos(
  seatId: number,
  awardsState?: OlympiaAwardsState | null
): [number, number, number] {
  if (!awardsState) return [0, PODIUM_ROOT_Y, 0.8];
  const { theta } = getContestantArcTheta(seatId, awardsState);
  return arcPointWorld(theta, ARC_R_IN - 0.62, PODIUM_ROOT_Y);
}

export function getVictoryPodiumSlotRotationY(
  seatId: number,
  awardsState?: OlympiaAwardsState | null,
  _totalSeats: number = 4
): number {
  if (!awardsState) return 0;
  const { theta } = getContestantArcTheta(seatId, awardsState);
  return +(-theta * 0.78).toFixed(3);
}

function createArcSectorGeometry(
  thetaStart: number,
  thetaEnd: number,
  rIn: number,
  rOut: number,
  height: number,
  segments = 28
): THREE.ExtrudeGeometry {
  const shape = new THREE.Shape();
  for (let i = 0; i <= segments; i++) {
    const th = thetaStart + (i / segments) * (thetaEnd - thetaStart);
    const x = rOut * Math.sin(th);
    const zLocal = ARC_CENTER_Z_LOCAL - rOut * Math.cos(th);
    const sy = -zLocal;
    if (i === 0) shape.moveTo(x, sy);
    else shape.lineTo(x, sy);
  }
  for (let i = segments; i >= 0; i--) {
    const th = thetaStart + (i / segments) * (thetaEnd - thetaStart);
    const x = rIn * Math.sin(th);
    const zLocal = ARC_CENTER_Z_LOCAL - rIn * Math.cos(th);
    const sy = -zLocal;
    shape.lineTo(x, sy);
  }
  shape.closePath();

  const geom = new THREE.ExtrudeGeometry(shape, {
    depth: height,
    bevelEnabled: false,
    curveSegments: segments,
  });
  geom.rotateX(-Math.PI / 2);
  geom.computeVertexNormals();
  return geom;
}

const VI_FONT = "'Be Vietnam Pro', 'Segoe UI', 'Roboto', 'Helvetica Neue', Arial, sans-serif";

/**
 * Crisp Vietnamese CanvasTexture for hand-held Olympia Award Board ("GIẢI NHẤT", "GIẢI NHÌ", "GIẢI BA").
 */
const _plaqueTextureCache = new Map<string, THREE.CanvasTexture>();
function getOlympiaPlaqueTexture(tier: OlympiaAwardTier): THREE.CanvasTexture | null {
  if (typeof document === "undefined") return null;
  const key = `board_v2_${tier}`;
  const existing = _plaqueTextureCache.get(key);
  if (existing) return existing;

  const canvas = document.createElement("canvas");
  canvas.width = 640;
  canvas.height = 400;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;

  const palette =
    tier === "first"
      ? { bg1: "#10275c", bg2: "#06112b", border: "#fbbf24", accent: "#fde047", label: "GIẢI NHẤT", sub: "QUÁN QUÂN", num: "1" }
      : tier === "second"
      ? { bg1: "#132d5e", bg2: "#081733", border: "#e2e8f0", accent: "#93c5fd", label: "GIẢI NHÌ", sub: "Á QUÂN", num: "2" }
      : { bg1: "#102854", bg2: "#07142e", border: "#60a5fa", accent: "#38bdf8", label: "GIẢI BA", sub: "NHÀ LEO NÚI", num: "3" };

  const grad = ctx.createLinearGradient(0, 0, canvas.width, canvas.height);
  grad.addColorStop(0, palette.bg1);
  grad.addColorStop(1, palette.bg2);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  ctx.strokeStyle = palette.border;
  ctx.lineWidth = 14;
  ctx.strokeRect(12, 12, canvas.width - 24, canvas.height - 24);
  ctx.strokeStyle = palette.accent;
  ctx.lineWidth = 3;
  ctx.strokeRect(28, 28, canvas.width - 56, canvas.height - 56);

  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = palette.border;
  ctx.font = `700 28px ${VI_FONT}`;
  ctx.fillText("ĐƯỜNG LÊN ĐỈNH OLYMPIA", canvas.width / 2, 74);

  // Golden laurel ring + tier number
  ctx.strokeStyle = palette.accent;
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.arc(canvas.width / 2, 162, 42, 0.2 * Math.PI, 0.8 * Math.PI, true);
  ctx.stroke();
  ctx.fillStyle = palette.accent;
  ctx.font = `800 44px ${VI_FONT}`;
  ctx.fillText(palette.num, canvas.width / 2, 166);

  ctx.fillStyle = "#ffffff";
  ctx.font = `800 66px ${VI_FONT}`;
  ctx.fillText(palette.label, canvas.width / 2, 272);

  ctx.fillStyle = palette.accent;
  ctx.font = `700 24px ${VI_FONT}`;
  ctx.fillText(palette.sub, canvas.width / 2, 336);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  _plaqueTextureCache.set(key, tex);
  return tex;
}

/**
 * Electronic LED Riser Name Display Texture mounted along the front foot of each Victory Podium tier.
 * Shows contestant name(s) + tier label with authentic LED pixel scanlines and neon framing.
 */
function createLedRiserNameTexture(
  tier: OlympiaAwardTier,
  contestantNames: string,
  isRevealed: boolean
): THREE.CanvasTexture | null {
  if (typeof document === "undefined") return null;
  const key = `led_riser_${tier}_${contestantNames}_${isRevealed ? 1 : 0}`;
  const existing = _plaqueTextureCache.get(key);
  if (existing) return existing;

  const canvas = document.createElement("canvas");
  canvas.width = 768;
  canvas.height = 192;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;

  const palette =
    tier === "first"
      ? { border: "#fbbf24", glow: "#fde047", bgTop: "#1a1405", bgBot: "#090d1c", tierText: "QUÁN QUÂN · GIẢI NHẤT" }
      : tier === "second"
      ? { border: "#93c5fd", glow: "#bae6fd", bgTop: "#0a1c3d", bgBot: "#040b1a", tierText: "GIẢI NHÌ" }
      : { border: "#38bdf8", glow: "#7dd3fc", bgTop: "#081a38", bgBot: "#040b1a", tierText: "GIẢI BA" };

  const grad = ctx.createLinearGradient(0, 0, 0, canvas.height);
  grad.addColorStop(0, palette.bgTop);
  grad.addColorStop(1, palette.bgBot);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  // Subtle horizontal LED matrix scanlines for authentic electronic feel
  ctx.fillStyle = "rgba(255, 255, 255, 0.045)";
  for (let y = 0; y < canvas.height; y += 6) {
    ctx.fillRect(0, y, canvas.width, 2);
  }

  // Electronic neon border
  ctx.strokeStyle = palette.border;
  ctx.lineWidth = 8;
  ctx.strokeRect(8, 8, canvas.width - 16, canvas.height - 16);

  ctx.textAlign = "center";
  ctx.textBaseline = "middle";

  // Top electronic tier label
  ctx.fillStyle = palette.glow;
  ctx.font = `800 32px ${VI_FONT}`;
  ctx.fillText(palette.tierText, canvas.width / 2, 54);

  // Main bright LED contestant name(s)
  const displayName = isRevealed && contestantNames.trim() ? contestantNames.toUpperCase() : "ĐƯỜNG LÊN ĐỈNH OLYMPIA";
  const fontSize = displayName.length > 26 ? 34 : displayName.length > 18 ? 42 : 52;
  ctx.fillStyle = "#ffffff";
  ctx.shadowColor = palette.border;
  ctx.shadowBlur = 14;
  ctx.font = `800 ${fontSize}px ${VI_FONT}`;
  ctx.fillText(displayName, canvas.width / 2, 128, canvas.width - 48);
  ctx.shadowBlur = 0;

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  _plaqueTextureCache.set(key, tex);
  return tex;
}

/**
 * Hand-held Olympia Award Board carried by contestants on the Victory Podium.
 */
export function OlympiaAwardPlaqueBoard({
  tier,
  position = [0, 1.08, 0.22],
  rotation = [-0.14, 0, 0],
  scale = 1,
}: {
  tier: OlympiaAwardTier;
  position?: [number, number, number];
  rotation?: [number, number, number];
  scale?: number;
}) {
  const tex = useMemo(() => getOlympiaPlaqueTexture(tier), [tier]);
  const frameColor = tier === "first" ? "#fbbf24" : tier === "second" ? "#cbd5e1" : "#60a5fa";

  return (
    <group position={position} rotation={rotation} scale={scale}>
      <mesh castShadow>
        <boxGeometry args={[0.38, 0.24, 0.016]} />
        <meshStandardMaterial color={frameColor} metalness={0.75} roughness={0.22} />
      </mesh>
      {tex && (
        <mesh position={[0, 0, 0.009]}>
          <planeGeometry args={[0.36, 0.22]} />
          <meshStandardMaterial map={tex} roughness={0.32} metalness={0.12} />
        </mesh>
      )}
    </group>
  );
}

/**
 * Miniature 3D Golden Laurel Wreath carried in the VIP Presenter's hands from the pedestal to the Champion.
 */
function HeldLaurelWreathProp() {
  return (
    <group position={[0, 1.32, 0.34]} rotation={[Math.PI / 2.2, 0, 0]}>
      <mesh>
        <torusGeometry args={[0.145, 0.016, 10, 28]} />
        <meshStandardMaterial
          color="#fbbf24"
          emissive="#f59e0b"
          emissiveIntensity={0.65}
          metalness={0.92}
          roughness={0.14}
        />
      </mesh>
    </group>
  );
}

/**
 * Articulated 3D VIP / BTC Award Presenter in formal suit:
 * - For 3rd / 2nd place: walks to front of active tier and presents the Olympia Award Board.
 * - For 1st place (laurelCrowned): walks to the Laurel Wreath Pedestal ([1.8, 0, 3.2] local = [1.8, 0.22, 2.6] world),
 *   picks up the Golden Laurel Wreath, carries it to Tier 1, raises arms to crown the Champion, then steps aside to applaud!
 */
function AwardPresenterFigure({ awardsState }: { awardsState?: OlympiaAwardsState | null }) {
  const groupRef = useRef<THREE.Group>(null);
  const leftArmRef = useRef<THREE.Group>(null);
  const rightArmRef = useRef<THREE.Group>(null);
  const leftLegRef = useRef<THREE.Group>(null);
  const rightLegRef = useRef<THREE.Group>(null);
  const heldWreathRef = useRef<THREE.Group>(null);
  // Start cleanly inside the unobstructed front-right apron (r < ARC_R_IN, clear of VictoryPodium3D & Laurel Pedestal)
  const curPosRef = useRef(new THREE.Vector3(2.15, 0, 1.95));
  const curRotYRef = useRef(-2.4);
  const crownStartedAtRef = useRef<number | null>(null);

  const active = Boolean(awardsState?.active);
  const activeTier = awardsState?.activeTier ?? null;
  const concluded = Boolean(awardsState?.concluded);
  const laurelCrowned = Boolean(awardsState?.laurelCrowned);
  const hasRevealed = (awardsState?.revealedTiers?.length ?? 0) > 0;

  useFrame(({ clock }, delta) => {
    if (!groupRef.current) return;
    const safeDelta = Math.min(typeof delta === "number" && delta > 0 ? delta : 0.016, 0.05);
    const t = clock.getElapsedTime();

    if (laurelCrowned && crownStartedAtRef.current == null) {
      crownStartedAtRef.current = t;
    } else if (!laurelCrowned) {
      crownStartedAtRef.current = null;
    }

    const crownElapsed = crownStartedAtRef.current != null ? Math.max(0, t - crownStartedAtRef.current) : 0;

    // Determine dynamic waypoint:
    // During first 4.8s of laurelCrowned:
    //   0.0s -> 1.8s: Walk to Laurel Pedestal local [1.65, 0, 2.75] to pick up Laurel Wreath
    //   1.8s -> 4.2s: Carry Golden Laurel Wreath to Tier 1 front local [0.16, 0, 0.08]
    //   4.2s -> 5.8s: Raise both arms to place Laurel Wreath gently onto Champion's head
    //   > 5.8s: Step politely aside to [2.25, 0, 0.95] applauding
    let tx = 2.15;
    let tz = 1.95;
    let targetRotY = -2.4;
    let presenting = false;
    let raisingCrown = false;
    let carryingWreath = false;

    if (!active || !hasRevealed) {
      tx = 2.15;
      tz = 1.95;
      targetRotY = -2.4;
    } else if (laurelCrowned && !concluded && crownElapsed < 5.8) {
      if (crownElapsed < 1.8) {
        // Walk to Laurel Wreath Pedestal
        tx = 1.65;
        tz = 2.65;
        targetRotY = 0.25;
        carryingWreath = crownElapsed >= 1.35;
      } else if (crownElapsed < 4.2) {
        // Carry wreath back to Tier 1 Champion
        const [p1x, , p1z] = arcPointLocal(0.08, ARC_R_IN - 0.56, 0);
        tx = p1x;
        tz = p1z;
        targetRotY = Math.PI - 0.08;
        carryingWreath = true;
        presenting = true;
      } else {
        // Crowning moment: raising wreath onto Champion's head
        const [p1x, , p1z] = arcPointLocal(0.08, ARC_R_IN - 0.56, 0);
        tx = p1x;
        tz = p1z;
        targetRotY = Math.PI - 0.08;
        raisingCrown = true;
        carryingWreath = crownElapsed < 4.75;
      }
    } else if (concluded || !activeTier || (laurelCrowned && crownElapsed >= 5.8)) {
      tx = 2.25;
      tz = 0.95;
      targetRotY = -0.52;
    } else {
      const tierTheta = activeTier === "second" ? -24 * DEG : 26 * DEG;
      const [px, , pz] = arcPointLocal(tierTheta, ARC_R_IN - 0.55, 0);
      tx = px;
      tz = pz;
      targetRotY = Math.PI - tierTheta * 0.7;
      presenting = true;
    }

    if (heldWreathRef.current) {
      heldWreathRef.current.visible = carryingWreath;
    }

    const dx = tx - curPosRef.current.x;
    const dz = tz - curPosRef.current.z;
    const dist = Math.hypot(dx, dz);
    const isWalking = dist > 0.06;

    if (isWalking) {
      const step = Math.min(dist, safeDelta * 1.85);
      curPosRef.current.x += (dx / dist) * step;
      curPosRef.current.z += (dz / dist) * step;
      const walkYaw = Math.atan2(dx, dz);
      curRotYRef.current = THREE.MathUtils.lerp(curRotYRef.current, walkYaw, Math.min(1, safeDelta * 7));
    } else {
      curRotYRef.current = THREE.MathUtils.lerp(curRotYRef.current, targetRotY, Math.min(1, safeDelta * 6));
    }

    const bounce = isWalking ? Math.abs(Math.sin(t * 9.5)) * 0.022 : 0;
    groupRef.current.position.set(curPosRef.current.x, bounce, curPosRef.current.z);
    groupRef.current.rotation.y = curRotYRef.current;

    if (leftLegRef.current && rightLegRef.current) {
      const legSwing = isWalking ? Math.sin(t * 9.5) * 0.42 : 0;
      leftLegRef.current.rotation.x = THREE.MathUtils.lerp(leftLegRef.current.rotation.x, legSwing, Math.min(1, safeDelta * 10));
      rightLegRef.current.rotation.x = THREE.MathUtils.lerp(rightLegRef.current.rotation.x, -legSwing, Math.min(1, safeDelta * 10));
    }
    if (leftArmRef.current && rightArmRef.current) {
      const targetArmX = raisingCrown
        ? -1.48 // Raising arms high to crown the Champion
        : carryingWreath
        ? -0.95 // Carrying Golden Laurel Wreath in front
        : isWalking
        ? -Math.sin(t * 9.5) * 0.32
        : presenting
        ? -0.82 + Math.sin(t * 2.5) * 0.04
        : concluded || (laurelCrowned && crownElapsed >= 5.8)
        ? -0.62 + Math.sin(t * 8.0) * 0.08
        : 0.04;
      const targetRightArmX = isWalking && !carryingWreath ? Math.sin(t * 9.5) * 0.32 : targetArmX;
      leftArmRef.current.rotation.x = THREE.MathUtils.lerp(leftArmRef.current.rotation.x, targetArmX, Math.min(1, safeDelta * 8));
      rightArmRef.current.rotation.x = THREE.MathUtils.lerp(rightArmRef.current.rotation.x, targetRightArmX, Math.min(1, safeDelta * 8));
    }
  });

  const showHeldPlaque = Boolean(!laurelCrowned && activeTier && activeTier !== "first" && !concluded && hasRevealed);

  return (
    <group ref={groupRef} position={[3.35, 0, -0.65]} visible={active}>
      {/* Legs */}
      <group ref={leftLegRef} position={[-0.085, 0.82, 0]}>
        <mesh position={[0, -0.40, 0]} castShadow>
          <cylinderGeometry args={[0.068, 0.056, 0.80, 12]} />
          <meshStandardMaterial color="#0f172a" roughness={0.65} />
        </mesh>
        <mesh position={[0, -0.80, 0.03]}>
          <boxGeometry args={[0.09, 0.055, 0.17]} />
          <meshStandardMaterial color="#090d16" roughness={0.35} metalness={0.2} />
        </mesh>
      </group>
      <group ref={rightLegRef} position={[0.085, 0.82, 0]}>
        <mesh position={[0, -0.40, 0]} castShadow>
          <cylinderGeometry args={[0.068, 0.056, 0.80, 12]} />
          <meshStandardMaterial color="#0f172a" roughness={0.65} />
        </mesh>
        <mesh position={[0, -0.80, 0.03]}>
          <boxGeometry args={[0.09, 0.055, 0.17]} />
          <meshStandardMaterial color="#090d16" roughness={0.35} metalness={0.2} />
        </mesh>
      </group>

      {/* Suit Torso */}
      <mesh position={[0, 1.12, 0]} castShadow>
        <cylinderGeometry args={[0.175, 0.145, 0.56, 16]} />
        <meshStandardMaterial color="#111c33" roughness={0.55} metalness={0.12} />
      </mesh>
      <mesh position={[0, 1.24, 0.125]}>
        <boxGeometry args={[0.11, 0.24, 0.03]} />
        <meshStandardMaterial color="#f8fafc" roughness={0.45} />
      </mesh>
      <mesh position={[0, 1.21, 0.142]}>
        <boxGeometry args={[0.034, 0.23, 0.012]} />
        <meshStandardMaterial color="#b91c1c" roughness={0.35} metalness={0.15} />
      </mesh>

      {/* Suit Arms */}
      <group ref={leftArmRef} position={[-0.21, 1.34, 0]}>
        <mesh position={[0, -0.25, 0]} castShadow>
          <cylinderGeometry args={[0.052, 0.044, 0.50, 10]} />
          <meshStandardMaterial color="#111c33" roughness={0.55} />
        </mesh>
        <mesh position={[0, -0.52, 0]}>
          <sphereGeometry args={[0.042, 10, 10]} />
          <meshStandardMaterial color="#e8be9e" roughness={0.6} />
        </mesh>
      </group>
      <group ref={rightArmRef} position={[0.21, 1.34, 0]}>
        <mesh position={[0, -0.25, 0]} castShadow>
          <cylinderGeometry args={[0.052, 0.044, 0.50, 10]} />
          <meshStandardMaterial color="#111c33" roughness={0.55} />
        </mesh>
        <mesh position={[0, -0.52, 0]}>
          <sphereGeometry args={[0.042, 10, 10]} />
          <meshStandardMaterial color="#e8be9e" roughness={0.6} />
        </mesh>
      </group>

      {/* Head */}
      <mesh position={[0, 1.44, 0]}>
        <cylinderGeometry args={[0.05, 0.058, 0.10, 12]} />
        <meshStandardMaterial color="#e8be9e" roughness={0.58} />
      </mesh>
      <mesh position={[0, 1.58, 0]} castShadow>
        <sphereGeometry args={[0.115, 16, 16]} />
        <meshStandardMaterial color="#e8be9e" roughness={0.55} />
      </mesh>
      <mesh position={[0, 1.63, -0.02]}>
        <sphereGeometry args={[0.118, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.58]} />
        <meshStandardMaterial color="#1e293b" roughness={0.75} />
      </mesh>

      {/* Carried Golden Laurel Wreath (visible while walking from Pedestal -> Tier 1 Champion) */}
      <group ref={heldWreathRef} visible={false}>
        <HeldLaurelWreathProp />
      </group>

      {/* Presenting Award Board for 2nd / 3rd tiers */}
      {showHeldPlaque && activeTier && (
        <OlympiaAwardPlaqueBoard tier={activeTier} position={[0, 1.18, 0.34]} rotation={[-0.25, 0, 0]} scale={0.92} />
      )}
    </group>
  );
}

function LaurelConfettiParticles({ active = false }: { active?: boolean }) {
  const count = 180;
  const meshRef = useRef<THREE.InstancedMesh>(null);
  const dummy = useMemo(() => new THREE.Object3D(), []);

  const particles = useMemo(() => {
    return Array.from({ length: count }, () => ({
      x: (Math.random() - 0.5) * 5.4,
      y: 0.70 + Math.random() * 3.5,
      z: (Math.random() - 0.5) * 3.2,
      speedY: 0.55 + Math.random() * 0.75,
      rotX: Math.random() * Math.PI * 2,
      rotY: Math.random() * Math.PI * 2,
      rotZ: Math.random() * Math.PI * 2,
      rotSpeed: (Math.random() - 0.5) * 3.8,
      scale: 0.04 + Math.random() * 0.04,
    }));
  }, []);

  useFrame((_, delta) => {
    if (!meshRef.current || !active) return;
    const dt = Math.min(0.05, delta);

    particles.forEach((p, i) => {
      p.y -= p.speedY * dt;
      p.rotX += p.rotSpeed * dt;
      p.rotY += p.rotSpeed * 0.8 * dt;
      if (p.y < 0.15) {
        p.y = 4.2 + Math.random() * 0.5;
        p.x = (Math.random() - 0.5) * 5.0;
        p.z = (Math.random() - 0.5) * 3.0;
      }
      dummy.position.set(p.x, p.y, p.z);
      dummy.rotation.set(p.rotX, p.rotY, p.rotZ);
      dummy.scale.set(p.scale, p.scale * 1.5, p.scale * 0.2);
      dummy.updateMatrix();
      meshRef.current!.setMatrixAt(i, dummy.matrix);
    });

    meshRef.current.instanceMatrix.needsUpdate = true;
  });

  return (
    <instancedMesh ref={meshRef} args={[undefined, undefined, count]} castShadow={false} visible={active}>
      <planeGeometry args={[1, 1]} />
      <meshStandardMaterial
        color="#fbbf24"
        emissive="#f59e0b"
        emissiveIntensity={0.6}
        roughness={0.2}
        metalness={0.8}
        side={THREE.DoubleSide}
      />
    </instancedMesh>
  );
}

/**
 * 3D Olympic Broadcast Seamless Curved Arc Victory Podium
 * - True continuous circular arc (/-\) with ZERO seams between tiers
 * - Electronic LED Contestant Name Displays mounted along the front riser of each tier
 * - 3D VIP Presenter picking up Golden Laurel Wreath from pedestal to crown the Champion
 */
export function VictoryPodium3D({ awardsState, seats, totalSeats = 4 }: VictoryPodium3DProps) {
  const rootRef = useRef<THREE.Group>(null);
  const active = Boolean(awardsState?.active);
  const laurelCrowned = Boolean(awardsState?.laurelCrowned);
  const thirdCount = awardsState?.tiers.third.length ?? Math.max(2, totalSeats - 2);
  const tier3EndAng = getTier3EndAng(thirdCount);

  const geometries = useMemo(() => {
    const lipH = 0.022;
    const t1Body = createArcSectorGeometry(-TIER1_HALF_ANG, TIER1_HALF_ANG, ARC_R_IN, ARC_R_OUT, TIER1_HEIGHT, 24);
    const t1Lip = createArcSectorGeometry(-TIER1_HALF_ANG, TIER1_HALF_ANG, ARC_R_IN - 0.02, ARC_R_OUT + 0.02, lipH, 24);

    const t2Body = createArcSectorGeometry(TIER2_START_ANG, -TIER1_HALF_ANG, ARC_R_IN, ARC_R_OUT, TIER2_HEIGHT, 24);
    const t2Lip = createArcSectorGeometry(TIER2_START_ANG, -TIER1_HALF_ANG, ARC_R_IN - 0.02, ARC_R_OUT + 0.02, lipH, 24);

    const t3Body = createArcSectorGeometry(TIER1_HALF_ANG, tier3EndAng, ARC_R_IN, ARC_R_OUT, TIER3_HEIGHT, 28);
    const t3Lip = createArcSectorGeometry(TIER1_HALF_ANG, tier3EndAng, ARC_R_IN - 0.02, ARC_R_OUT + 0.02, lipH, 28);

    const basePlinth = createArcSectorGeometry(
      TIER2_START_ANG - 2 * DEG,
      tier3EndAng + 2 * DEG,
      ARC_R_IN - 0.14,
      ARC_R_OUT + 0.14,
      0.04,
      48
    );

    return { t1Body, t1Lip, t2Body, t2Lip, t3Body, t3Lip, basePlinth };
  }, [tier3EndAng]);

  const formatNames = (ids: number[] | undefined) =>
    (ids || [])
      .map((id) => seats?.[id]?.name || `TS ${id + 1}`)
      .join(" · ");

  const firstNames = formatNames(awardsState?.tiers.first);
  const secondNames = formatNames(awardsState?.tiers.second);
  const thirdNames = formatNames(awardsState?.tiers.third);

  const revealedFirst = Boolean(awardsState?.revealedTiers?.includes("first"));
  const revealedSecond = Boolean(awardsState?.revealedTiers?.includes("second"));
  const revealedThird = Boolean(awardsState?.revealedTiers?.includes("third"));

  const ledTex1 = useMemo(() => createLedRiserNameTexture("first", firstNames, revealedFirst), [firstNames, revealedFirst]);
  const ledTex2 = useMemo(() => createLedRiserNameTexture("second", secondNames, revealedSecond), [secondNames, revealedSecond]);
  const ledTex3 = useMemo(() => createLedRiserNameTexture("third", thirdNames, revealedThird), [thirdNames, revealedThird]);

  // Electronic LED Name Riser positions cleanly clear of concave arc sagitta (~0.05m) so text NEVER clips into podium!
  const tier1LedPos = useMemo(() => arcPointLocal(0, ARC_R_IN - 0.095, TIER1_HEIGHT * 0.50), []);
  const tier2MidAng = (TIER2_START_ANG + -TIER1_HALF_ANG) / 2;
  const tier2LedPos = useMemo(() => arcPointLocal(tier2MidAng, ARC_R_IN - 0.095, TIER2_HEIGHT * 0.52), [tier2MidAng]);
  const tier3MidAng = (TIER1_HALF_ANG + tier3EndAng) / 2;
  const tier3LedPos = useMemo(() => arcPointLocal(tier3MidAng, ARC_R_IN - 0.095, TIER3_HEIGHT * 0.56), [tier3MidAng]);

  useFrame((_, delta) => {
    if (!rootRef.current) return;
    const safeDelta = Math.min(typeof delta === "number" && delta > 0 ? delta : 0.016, 0.05);
    if (active) {
      rootRef.current.visible = true;
      rootRef.current.position.y = THREE.MathUtils.lerp(
        rootRef.current.position.y,
        PODIUM_ROOT_Y,
        Math.min(1, safeDelta * 5.0)
      );
    } else {
      rootRef.current.position.y = THREE.MathUtils.lerp(
        rootRef.current.position.y,
        -1.0,
        Math.min(1, safeDelta * 7.0)
      );
      if (rootRef.current.position.y < -0.95) {
        rootRef.current.visible = false;
      }
    }
  });

  return (
    <group ref={rootRef} position={[0, -1.0, PODIUM_ROOT_Z]} visible={false}>
      {/* ── 0. MONOLITHIC CURVED BASE PLINTH ── */}
      <mesh geometry={geometries.basePlinth} receiveShadow>
        <meshStandardMaterial color="#0b1326" roughness={0.35} metalness={0.55} />
      </mesh>

      {/* ── 1. CENTER ARC TIER: 1ST PLACE (QUÁN QUÂN) + ELECTRONIC LED NAME BOARD ── */}
      <mesh geometry={geometries.t1Body} castShadow receiveShadow>
        <meshStandardMaterial color="#172544" roughness={0.28} metalness={0.48} />
      </mesh>
      <mesh geometry={geometries.t1Lip} position={[0, TIER1_HEIGHT - 0.012, 0]}>
        <meshStandardMaterial
          color="#fbbf24"
          emissive="#fbbf24"
          emissiveIntensity={laurelCrowned ? 1.35 : 0.65}
          roughness={0.14}
          metalness={0.9}
        />
      </mesh>
      {ledTex1 && (
        <mesh position={tier1LedPos} rotation={[0, 0, 0]}>
          <planeGeometry args={[1.18, 0.30]} />
          <meshStandardMaterial map={ledTex1} emissive="#ffffff" emissiveMap={ledTex1} emissiveIntensity={0.42} roughness={0.2} metalness={0.2} />
        </mesh>
      )}

      {/* ── 2. LEFT ARC TIER: 2ND PLACE (GIẢI NHÌ) + ELECTRONIC LED NAME BOARD ── */}
      <mesh geometry={geometries.t2Body} castShadow receiveShadow>
        <meshStandardMaterial color="#172544" roughness={0.28} metalness={0.48} />
      </mesh>
      <mesh geometry={geometries.t2Lip} position={[0, TIER2_HEIGHT - 0.012, 0]}>
        <meshStandardMaterial
          color="#cbd5e1"
          emissive="#60a5fa"
          emissiveIntensity={revealedSecond ? 0.85 : 0.45}
          roughness={0.18}
          metalness={0.85}
        />
      </mesh>
      {ledTex2 && (
        <mesh position={tier2LedPos} rotation={[0, -tier2MidAng, 0]}>
          <planeGeometry args={[1.06, 0.23]} />
          <meshStandardMaterial map={ledTex2} emissive="#ffffff" emissiveMap={ledTex2} emissiveIntensity={0.38} roughness={0.2} metalness={0.2} />
        </mesh>
      )}

      {/* ── 3. RIGHT ARC TIER: 3RD PLACE / ĐỒNG GIẢI BA + ELECTRONIC LED NAME BOARD ── */}
      <mesh geometry={geometries.t3Body} castShadow receiveShadow>
        <meshStandardMaterial color="#172544" roughness={0.28} metalness={0.48} />
      </mesh>
      <mesh geometry={geometries.t3Lip} position={[0, TIER3_HEIGHT - 0.012, 0]}>
        <meshStandardMaterial
          color="#60a5fa"
          emissive="#3b82f6"
          emissiveIntensity={revealedThird ? 0.78 : 0.4}
          roughness={0.22}
          metalness={0.82}
        />
      </mesh>
      {ledTex3 && (
        <mesh position={tier3LedPos} rotation={[0, -tier3MidAng, 0]}>
          <planeGeometry args={[1.14, 0.14]} />
          <meshStandardMaterial map={ledTex3} emissive="#ffffff" emissiveMap={ledTex3} emissiveIntensity={0.38} roughness={0.2} metalness={0.2} />
        </mesh>
      )}

      {/* ── 4. 3D VIP AWARD PRESENTER (NGƯỜI TRAO GIẢI & LẤY VÒNG NGUYỆT QUẾ TỪ BỆ ĐỨNG) ── */}
      <AwardPresenterFigure awardsState={awardsState} />

      {/* ── 5. CELEBRATION LIGHT & CONFETTI (no floating angel-halo ring) ── */}
      <pointLight position={[0, 2.55, 0.4]} intensity={laurelCrowned ? 3.0 : active ? 1.4 : 0} distance={6} color="#fde047" />
      <LaurelConfettiParticles
        active={laurelCrowned || Boolean(awardsState?.concluded) || (active && (awardsState?.revealedTiers?.length ?? 0) > 0)}
      />
    </group>
  );
}
