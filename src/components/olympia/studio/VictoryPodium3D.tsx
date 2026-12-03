import React, { useMemo, useRef } from "react";
import * as THREE from "three";
import { useFrame } from "@react-three/fiber";
import type { OlympiaAwardsState, OlympiaAwardTier } from "../../../lib/olympia/types";

export interface VictoryPodium3DProps {
  awardsState?: OlympiaAwardsState | null;
  totalSeats?: number;
}

// ── TRUE SEAMLESS CONCENTRIC CIRCULAR ARC PODIUM GEOMETRY CONSTANTS ──
// Root is placed at world [0, 0.22, -0.60].
// Center of curvature sits in front toward audience (+Z), so the podium curves smoothly
// as a real concave /-\ broadcast arc embracing the studio camera with ZERO gaps between tiers:
//   x(theta) = R * sin(theta)
//   z_local(theta) = ARC_CENTER_Z_LOCAL - R * cos(theta)
//   z_world(theta) = PODIUM_ROOT_Z + z_local(theta)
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

/**
 * Computes the angular position (radians) of a contestant along the seamless circular arc podium.
 */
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
    const mid = (TIER2_START_ANG + -TIER1_HALF_ANG) / 2; // -29.5°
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
 * Calculates world coordinates for contestants standing on the seamless 3-tier curved arc Victory Podium.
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
 * Calculates the Y rotation (radians) so each contestant on the curved arc faces gently toward the studio center/camera.
 */
export function getVictoryPodiumSlotRotationY(
  seatId: number,
  awardsState?: OlympiaAwardsState | null,
  _totalSeats: number = 4
): number {
  if (!awardsState) return 0;
  const { theta } = getContestantArcTheta(seatId, awardsState);
  // Facing radially inward toward the arc center (+Z) corresponds to rotY = -theta
  return +(-theta * 0.78).toFixed(3);
}

/**
 * Builds a true extruded circular-arc sector mesh (zero seams between adjacent tiers).
 * Shape is drawn in XY (X = world X, Y = -world Z_local) then rotated -PI/2 around X so extrusion goes upward (+Y).
 */
function createArcSectorGeometry(
  thetaStart: number,
  thetaEnd: number,
  rIn: number,
  rOut: number,
  height: number,
  segments = 28
): THREE.ExtrudeGeometry {
  const shape = new THREE.Shape();
  // Outer arc from thetaStart -> thetaEnd
  for (let i = 0; i <= segments; i++) {
    const th = thetaStart + (i / segments) * (thetaEnd - thetaStart);
    const x = rOut * Math.sin(th);
    const zLocal = ARC_CENTER_Z_LOCAL - rOut * Math.cos(th);
    const sy = -zLocal;
    if (i === 0) shape.moveTo(x, sy);
    else shape.lineTo(x, sy);
  }
  // Inner arc back from thetaEnd -> thetaStart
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
  // Rotate so +Z extrusion becomes +Y upward, and shape Y (-zLocal) becomes +zLocal
  geom.rotateX(-Math.PI / 2);
  geom.computeVertexNormals();
  return geom;
}

/**
 * Creates a crisp CanvasTexture for an authentic Olympia Award Board / Tier Emblem ("GIẢI NHẤT", "GIẢI NHÌ", "GIẢI BA").
 */
const _plaqueTextureCache = new Map<string, THREE.CanvasTexture>();
function getOlympiaPlaqueTexture(tier: OlympiaAwardTier, isBoard = true): THREE.CanvasTexture | null {
  if (typeof document === "undefined") return null;
  const key = `${tier}_${isBoard ? "board" : "riser"}`;
  const existing = _plaqueTextureCache.get(key);
  if (existing) return existing;

  const canvas = document.createElement("canvas");
  canvas.width = isBoard ? 512 : 256;
  canvas.height = isBoard ? 320 : 256;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;

  const palette =
    tier === "first"
      ? { bg1: "#0f214d", bg2: "#071029", border: "#fbbf24", accent: "#fde047", label: "GIẢI NHẤT", sub: "QUÁN QUÂN", num: "1" }
      : tier === "second"
      ? { bg1: "#132952", bg2: "#091630", border: "#cbd5e1", accent: "#93c5fd", label: "GIẢI NHÌ", sub: "Á QUÂN", num: "2" }
      : { bg1: "#12264a", bg2: "#08142b", border: "#60a5fa", accent: "#38bdf8", label: "GIẢI BA", sub: "ĐƯỜNG LÊN ĐỈNH OLYMPIA", num: "3" };

  const grad = ctx.createLinearGradient(0, 0, canvas.width, canvas.height);
  grad.addColorStop(0, palette.bg1);
  grad.addColorStop(1, palette.bg2);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  // Outer & inner metallic border
  ctx.strokeStyle = palette.border;
  ctx.lineWidth = isBoard ? 14 : 10;
  ctx.strokeRect(10, 10, canvas.width - 20, canvas.height - 20);
  ctx.strokeStyle = palette.accent;
  ctx.lineWidth = 3;
  ctx.strokeRect(24, 24, canvas.width - 48, canvas.height - 48);

  if (isBoard) {
    // Header ribbon
    ctx.fillStyle = palette.border;
    ctx.font = "bold 24px 'Arial', sans-serif";
    ctx.textAlign = "center";
    ctx.fillText("ĐƯỜNG LÊN ĐỈNH OLYMPIA", canvas.width / 2, 68);

    // Golden laurel arc emblem
    ctx.strokeStyle = palette.accent;
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.arc(canvas.width / 2, 134, 34, 0.25 * Math.PI, 0.75 * Math.PI, true);
    ctx.stroke();
    ctx.fillStyle = palette.accent;
    ctx.font = "bold 36px 'Arial', sans-serif";
    ctx.fillText(palette.num, canvas.width / 2, 146);

    // Main Award Tier Label
    ctx.fillStyle = "#ffffff";
    ctx.font = "900 54px 'Arial', sans-serif";
    ctx.fillText(palette.label, canvas.width / 2, 232);

    // Subtitle
    ctx.fillStyle = palette.accent;
    ctx.font = "bold 20px 'Arial', sans-serif";
    ctx.fillText(palette.sub, canvas.width / 2, 274);
  } else {
    // Front podium riser badge
    ctx.strokeStyle = palette.accent;
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.arc(128, 110, 62, 0, Math.PI * 2);
    ctx.stroke();

    ctx.fillStyle = palette.accent;
    ctx.font = "900 84px 'Arial', sans-serif";
    ctx.textAlign = "center";
    ctx.fillText(palette.num, 128, 138);

    ctx.fillStyle = "#ffffff";
    ctx.font = "900 28px 'Arial', sans-serif";
    ctx.fillText(palette.label, 128, 214);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  _plaqueTextureCache.set(key, tex);
  return tex;
}

/**
 * Hand-held Olympia Award Board ("Bảng giải thưởng / Kỷ niệm chương") carried by contestants on the Victory Podium.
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
  const tex = useMemo(() => getOlympiaPlaqueTexture(tier, true), [tier]);
  const frameColor = tier === "first" ? "#fbbf24" : tier === "second" ? "#cbd5e1" : "#60a5fa";

  return (
    <group position={position} rotation={rotation} scale={scale}>
      {/* Backing plate */}
      <mesh castShadow>
        <boxGeometry args={[0.38, 0.24, 0.016]} />
        <meshStandardMaterial color={frameColor} metalness={0.75} roughness={0.22} />
      </mesh>
      {/* Front printed Olympia Award Face */}
      {tex && (
        <mesh position={[0, 0, 0.009]}>
          <planeGeometry args={[0.36, 0.22]} />
          <meshStandardMaterial map={tex} roughness={0.35} metalness={0.15} />
        </mesh>
      )}
    </group>
  );
}

/**
 * Articulated 3D VIP / BTC Award Presenter in formal suit who walks out to present
 * the Olympia Award Board & Golden Laurel Wreath to each tier on the Victory Podium.
 */
function AwardPresenterFigure({ awardsState }: { awardsState?: OlympiaAwardsState | null }) {
  const groupRef = useRef<THREE.Group>(null);
  const leftArmRef = useRef<THREE.Group>(null);
  const rightArmRef = useRef<THREE.Group>(null);
  const leftLegRef = useRef<THREE.Group>(null);
  const rightLegRef = useRef<THREE.Group>(null);
  const curPosRef = useRef(new THREE.Vector3(3.4, 0, -1.1));
  const curRotYRef = useRef(-Math.PI / 2);

  const active = Boolean(awardsState?.active);
  const activeTier = awardsState?.activeTier ?? null;
  const concluded = Boolean(awardsState?.concluded);
  const hasRevealed = (awardsState?.revealedTiers?.length ?? 0) > 0;

  // Compute target standing spot in front of the active podium tier (in local podium coords)
  const targetSpec = useMemo(() => {
    if (!active || !hasRevealed) {
      // Waiting politely on stage right wing
      return { x: 3.35, z: -0.65, rotY: -0.75, presenting: false };
    }
    if (concluded || !activeTier) {
      // Concluded: stand politely to the right front of the podium applauding
      return { x: 2.25, z: 0.95, rotY: -0.52, presenting: false };
    }
    const tierTheta =
      activeTier === "first" ? 0.14 : activeTier === "second" ? -24 * DEG : 26 * DEG;
    const [tx, , tz] = arcPointLocal(tierTheta, ARC_R_IN - 0.52, 0);
    return {
      x: tx,
      z: tz,
      // Face toward the contestant on the podium (radial outward -Z)
      rotY: Math.PI - tierTheta * 0.7,
      presenting: true,
    };
  }, [active, activeTier, concluded, hasRevealed]);

  useFrame(({ clock }, delta) => {
    if (!groupRef.current) return;
    const safeDelta = Math.min(typeof delta === "number" && delta > 0 ? delta : 0.016, 0.05);
    const t = clock.getElapsedTime();

    const dx = targetSpec.x - curPosRef.current.x;
    const dz = targetSpec.z - curPosRef.current.z;
    const dist = Math.hypot(dx, dz);
    const isWalking = dist > 0.06;

    if (isWalking) {
      const step = Math.min(dist, safeDelta * 1.45);
      curPosRef.current.x += (dx / dist) * step;
      curPosRef.current.z += (dz / dist) * step;
      const walkYaw = Math.atan2(dx, dz);
      curRotYRef.current = THREE.MathUtils.lerp(curRotYRef.current, walkYaw, Math.min(1, safeDelta * 7));
    } else {
      curRotYRef.current = THREE.MathUtils.lerp(curRotYRef.current, targetSpec.rotY, Math.min(1, safeDelta * 6));
    }

    const bounce = isWalking ? Math.abs(Math.sin(t * 9.5)) * 0.022 : 0;
    groupRef.current.position.set(curPosRef.current.x, bounce, curPosRef.current.z);
    groupRef.current.rotation.y = curRotYRef.current;

    // Articulated leg & arm animation
    if (leftLegRef.current && rightLegRef.current) {
      const legSwing = isWalking ? Math.sin(t * 9.5) * 0.42 : 0;
      leftLegRef.current.rotation.x = THREE.MathUtils.lerp(leftLegRef.current.rotation.x, legSwing, Math.min(1, safeDelta * 10));
      rightLegRef.current.rotation.x = THREE.MathUtils.lerp(rightLegRef.current.rotation.x, -legSwing, Math.min(1, safeDelta * 10));
    }
    if (leftArmRef.current && rightArmRef.current) {
      const targetArmX = isWalking
        ? -Math.sin(t * 9.5) * 0.32
        : targetSpec.presenting
        ? -0.82 + Math.sin(t * 2.5) * 0.04 // Presenting plaque / wreath forward
        : concluded
        ? -0.62 + Math.sin(t * 8.0) * 0.08 // Applauding gently
        : 0.04;
      const targetRightArmX = isWalking ? Math.sin(t * 9.5) * 0.32 : targetArmX;
      leftArmRef.current.rotation.x = THREE.MathUtils.lerp(leftArmRef.current.rotation.x, targetArmX, Math.min(1, safeDelta * 8));
      rightArmRef.current.rotation.x = THREE.MathUtils.lerp(rightArmRef.current.rotation.x, targetRightArmX, Math.min(1, safeDelta * 8));
    }
  });

  const showHeldPlaque = targetSpec.presenting && activeTier != null;

  return (
    <group ref={groupRef} position={[3.4, 0, -1.1]} visible={active}>
      {/* Shoes & Legs (Formal Dark Suit Trousers) */}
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

      {/* Suit Jacket Torso */}
      <mesh position={[0, 1.12, 0]} castShadow>
        <cylinderGeometry args={[0.175, 0.145, 0.56, 16]} />
        <meshStandardMaterial color="#111c33" roughness={0.55} metalness={0.12} />
      </mesh>
      {/* White Dress Shirt V-Front & Crimson Silk Tie */}
      <mesh position={[0, 1.24, 0.125]}>
        <boxGeometry args={[0.11, 0.24, 0.03]} />
        <meshStandardMaterial color="#f8fafc" roughness={0.45} />
      </mesh>
      <mesh position={[0, 1.21, 0.142]}>
        <boxGeometry args={[0.034, 0.23, 0.012]} />
        <meshStandardMaterial color="#b91c1c" roughness={0.35} metalness={0.15} />
      </mesh>

      {/* Left & Right Suit Arms */}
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

      {/* Neck, Head & Neat Executive Hair */}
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

      {/* Presenting Award Board in Hands */}
      {showHeldPlaque && activeTier && (
        <OlympiaAwardPlaqueBoard tier={activeTier} position={[0, 1.18, 0.34]} rotation={[-0.25, 0, 0]} scale={0.92} />
      )}
    </group>
  );
}

/**
 * Instanced Confetti Particles (Golden metallic glints, ribbons & stars celebrating champion)
 */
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
 * - True continuous circular arc (/-\) with ZERO seams between Tier 2 (Left), Tier 1 (Center), and Tier 3 (Right)
 * - Authentic Olympia riser emblems ("GIẢI NHẤT", "GIẢI NHÌ", "GIẢI BA"), Golden Laurel Halo & Trophy Stand
 * - 3D VIP Award Presenter walking out to present awards
 */
export function VictoryPodium3D({ awardsState, totalSeats = 4 }: VictoryPodium3DProps) {
  const rootRef = useRef<THREE.Group>(null);
  const active = Boolean(awardsState?.active);
  const laurelCrowned = Boolean(awardsState?.laurelCrowned);
  const thirdCount = awardsState?.tiers.third.length ?? Math.max(2, totalSeats - 2);
  const tier3EndAng = getTier3EndAng(thirdCount);

  // Seamless concentric arc geometries (shared exact R_in, R_out & angle boundaries)
  const geometries = useMemo(() => {
    const lipH = 0.022;
    const t1Body = createArcSectorGeometry(-TIER1_HALF_ANG, TIER1_HALF_ANG, ARC_R_IN, ARC_R_OUT, TIER1_HEIGHT, 24);
    const t1Lip = createArcSectorGeometry(-TIER1_HALF_ANG, TIER1_HALF_ANG, ARC_R_IN - 0.02, ARC_R_OUT + 0.02, lipH, 24);

    const t2Body = createArcSectorGeometry(TIER2_START_ANG, -TIER1_HALF_ANG, ARC_R_IN, ARC_R_OUT, TIER2_HEIGHT, 24);
    const t2Lip = createArcSectorGeometry(TIER2_START_ANG, -TIER1_HALF_ANG, ARC_R_IN - 0.02, ARC_R_OUT + 0.02, lipH, 24);

    const t3Body = createArcSectorGeometry(TIER1_HALF_ANG, tier3EndAng, ARC_R_IN, ARC_R_OUT, TIER3_HEIGHT, 28);
    const t3Lip = createArcSectorGeometry(TIER1_HALF_ANG, tier3EndAng, ARC_R_IN - 0.02, ARC_R_OUT + 0.02, lipH, 28);

    // Continuous sweeping outer base plinth connecting all 3 tiers into one monolithic curved dais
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

  const riserTex1 = useMemo(() => getOlympiaPlaqueTexture("first", false), []);
  const riserTex2 = useMemo(() => getOlympiaPlaqueTexture("second", false), []);
  const riserTex3 = useMemo(() => getOlympiaPlaqueTexture("third", false), []);

  // Front riser emblem positions (tangent to the inner front arc at R = ARC_R_IN - 0.015)
  const tier1EmblemPos = useMemo(() => arcPointLocal(0, ARC_R_IN - 0.018, TIER1_HEIGHT * 0.52), []);
  const tier2MidAng = (TIER2_START_ANG + -TIER1_HALF_ANG) / 2;
  const tier2EmblemPos = useMemo(() => arcPointLocal(tier2MidAng, ARC_R_IN - 0.018, TIER2_HEIGHT * 0.52), [tier2MidAng]);
  const tier3MidAng = (TIER1_HALF_ANG + tier3EndAng) / 2;
  const tier3EmblemPos = useMemo(() => arcPointLocal(tier3MidAng, ARC_R_IN - 0.018, TIER3_HEIGHT * 0.56), [tier3MidAng]);

  // Smooth clamped podium elevation animation on open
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

  const haloPos = useMemo(() => arcPointLocal(0, ARC_R_MID, 2.08), []);

  return (
    <group ref={rootRef} position={[0, -1.0, PODIUM_ROOT_Z]} visible={false}>
      {/* ── 0. MONOLITHIC CURVED BASE PLINTH ── */}
      <mesh geometry={geometries.basePlinth} receiveShadow>
        <meshStandardMaterial color="#0b1326" roughness={0.35} metalness={0.55} />
      </mesh>

      {/* ── 1. CENTER ARC TIER: 1ST PLACE (QUÁN QUÂN) ── */}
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
      {riserTex1 && (
        <mesh position={tier1EmblemPos} rotation={[0, 0, 0]}>
          <planeGeometry args={[0.34, 0.34]} />
          <meshStandardMaterial map={riserTex1} roughness={0.28} metalness={0.3} />
        </mesh>
      )}

      {/* ── 2. LEFT ARC TIER: 2ND PLACE (GIẢI NHÌ) — Seamless join at -15° ── */}
      <mesh geometry={geometries.t2Body} castShadow receiveShadow>
        <meshStandardMaterial color="#172544" roughness={0.28} metalness={0.48} />
      </mesh>
      <mesh geometry={geometries.t2Lip} position={[0, TIER2_HEIGHT - 0.012, 0]}>
        <meshStandardMaterial
          color="#cbd5e1"
          emissive="#60a5fa"
          emissiveIntensity={awardsState?.revealedTiers?.includes("second") ? 0.85 : 0.45}
          roughness={0.18}
          metalness={0.85}
        />
      </mesh>
      {riserTex2 && (
        <mesh position={tier2EmblemPos} rotation={[0, -tier2MidAng, 0]}>
          <planeGeometry args={[0.25, 0.25]} />
          <meshStandardMaterial map={riserTex2} roughness={0.3} metalness={0.25} />
        </mesh>
      )}

      {/* ── 3. RIGHT ARC TIER: 3RD PLACE / ĐỒNG GIẢI BA — Seamless join at +15° ── */}
      <mesh geometry={geometries.t3Body} castShadow receiveShadow>
        <meshStandardMaterial color="#172544" roughness={0.28} metalness={0.48} />
      </mesh>
      <mesh geometry={geometries.t3Lip} position={[0, TIER3_HEIGHT - 0.012, 0]}>
        <meshStandardMaterial
          color="#60a5fa"
          emissive="#3b82f6"
          emissiveIntensity={awardsState?.revealedTiers?.includes("third") ? 0.78 : 0.4}
          roughness={0.22}
          metalness={0.82}
        />
      </mesh>
      {riserTex3 && (
        <mesh position={tier3EmblemPos} rotation={[0, -tier3MidAng, 0]}>
          <planeGeometry args={[0.16, 0.16]} />
          <meshStandardMaterial map={riserTex3} roughness={0.3} metalness={0.25} />
        </mesh>
      )}

      {/* ── 4. 3D VIP AWARD PRESENTER (NGƯỜI TRAO GIẢI) ── */}
      <AwardPresenterFigure awardsState={awardsState} />

      {/* ── 5. LAUREL HALO, CELEBRATION LIGHT & CONFETTI ── */}
      <group position={haloPos} visible={laurelCrowned}>
        <mesh rotation={[Math.PI / 2.4, 0, 0]}>
          <torusGeometry args={[0.38, 0.026, 16, 48]} />
          <meshStandardMaterial
            color="#fde047"
            emissive="#f59e0b"
            emissiveIntensity={1.6}
            metalness={0.92}
            roughness={0.12}
          />
        </mesh>
      </group>
      <pointLight position={[0, 2.55, 0.4]} intensity={laurelCrowned ? 3.2 : active ? 1.4 : 0} distance={6} color="#fde047" />
      <LaurelConfettiParticles
        active={laurelCrowned || Boolean(awardsState?.concluded) || (active && (awardsState?.revealedTiers?.length ?? 0) > 0)}
      />
    </group>
  );
}
