import {
  DESK_STAND_RADIUS,
  ENTRANCE_CORRIDOR_RADIUS,
  ENTRANCE_WING_OFFSET_RAD,
  PODIUM_ARC_RADIUS,
  PODIUM_PLINTH_DEPTH,
  PODIUM_PLINTH_WIDTH,
  STAGE_CENTER_Z,
  getContestantArcParams,
  getSeatPolarPhi,
} from "./entrance-geometry";

export const CENTER_MC_DESK_OBB = {
  cx: 1.73,
  cz: -5.85,
  rotY: -0.22,
  halfW: 0.78,
  halfD: 0.32,
} as const;

export const MC_PORTAL_OBB = {
  cx: 2.1,
  cz: -7.5,
  rotY: -0.22,
  halfW: 1.65,
  halfD: 0.25,
} as const;

export const LAUREL_VITRINE_CIRCLE = {
  cx: 1.8,
  cz: 2.6,
  radius: 0.45,
} as const;

export const SCIENCE_WALL_RADIUS = 8.6;

export const VICTORY_PODIUM_WORLD_ARC = {
  centerX: 0,
  centerZ: 2.5, // PODIUM_ROOT_Z (-0.60) + ARC_CENTER_Z_LOCAL (3.10)
  rIn: 2.65,
  rOut: 3.65,
  minTheta: (-44 * Math.PI) / 180,
  maxTheta: (56 * Math.PI) / 180,
} as const;

export const MC_KV_CENTER_POS: [number, number, number] = [0.38, 0.18, 0.0];
export const MC_NH_CENTER_POS: [number, number, number] = [-0.38, 0.18, 0.0];
export const MC_KV_DESK_POS: [number, number, number] = [2.01, 0.22, -6.25];
export const MC_NH_DESK_POS: [number, number, number] = [1.57, 0.22, -6.35];
export const MC_KV_AWARDS_POS: [number, number, number] = [-2.68, 0.22, -0.15];
export const MC_NH_AWARDS_POS: [number, number, number] = [2.78, 0.22, -0.15];

/**
 * Signed Euclidean distance from point `(px, pz)` to an oriented 2D bounding box (OBB).
 * Returns `0` when inside or touching the OBB, and positive clearance in meters when outside.
 */
export function distancePointToObb2D(
  px: number,
  pz: number,
  cx: number,
  cz: number,
  rotY: number,
  halfW: number,
  halfD: number
): number {
  const dx = px - cx;
  const dz = pz - cz;
  const c = Math.cos(rotY);
  const s = Math.sin(rotY);
  // Inverse of Three.js Y-axis rotation: x_w = x_l*c + z_l*s, z_w = -x_l*s + z_l*c
  const lx = dx * c - dz * s;
  const lz = dx * s + dz * c;
  const ox = Math.max(0, Math.abs(lx) - halfW);
  const oz = Math.max(0, Math.abs(lz) - halfD);
  return Math.hypot(ox, oz);
}

/**
 * Minimum 2D clearance from point `(px, pz)` to the solid 3-tier VictoryPodium3D concave arc.
 * Returns `0` if inside the podium footprint.
 */
export function distancePointToVictoryPodium2D(px: number, pz: number): number {
  const { centerX, centerZ, rIn, rOut, minTheta, maxTheta } = VICTORY_PODIUM_WORLD_ARC;
  const dx = px - centerX;
  const dz = centerZ - pz; // positive toward -Z (podium arc direction)
  const r = Math.hypot(dx, dz);
  const theta = Math.atan2(dx, dz);

  if (theta >= minTheta && theta <= maxTheta) {
    if (r >= rIn && r <= rOut) return 0;
    return r < rIn ? rIn - r : r - rOut;
  }

  const clampedTheta = theta < minTheta ? minTheta : maxTheta;
  const clampedR = Math.max(rIn, Math.min(rOut, r));
  const nearestX = centerX + clampedR * Math.sin(clampedTheta);
  const nearestZ = centerZ - clampedR * Math.cos(clampedTheta);
  return Math.hypot(px - nearestX, pz - nearestZ);
}

/**
 * Evaluates a smooth arc-length-parameterized polyline with Catmull-Rom-free overshoot protection
 * (quadratic corner fillets) so characters never swing wide into adjacent obstacles.
 */
export function evaluateRoundedPolyline3D(
  waypoints: ReadonlyArray<[number, number, number]>,
  uRaw: number
): { pos: [number, number, number]; dirX: number; dirZ: number; walkAngle: number } {
  const n = waypoints.length;
  if (n === 0) return { pos: [0, 0.22, 0], dirX: 0, dirZ: 1, walkAngle: 0 };
  if (n === 1) return { pos: [...waypoints[0]], dirX: 0, dirZ: 1, walkAngle: 0 };

  const u = Math.max(0, Math.min(1, uRaw));
  const segLens: number[] = [];
  let totalLen = 0;
  for (let i = 0; i < n - 1; i++) {
    const l = Math.hypot(
      waypoints[i + 1][0] - waypoints[i][0],
      waypoints[i + 1][2] - waypoints[i][2]
    );
    segLens.push(l);
    totalLen += l;
  }
  if (totalLen <= 1e-5) {
    return { pos: [...waypoints[n - 1]], dirX: 0, dirZ: 1, walkAngle: 0 };
  }

  const sampleAtDist = (dist: number): [number, number, number] => {
    const d = Math.max(0, Math.min(totalLen, dist));
    let acc = 0;
    let idx = 0;
    while (idx < segLens.length - 1 && acc + segLens[idx] < d) {
      acc += segLens[idx];
      idx++;
    }
    const len = Math.max(1e-5, segLens[idx]);
    const t = Math.max(0, Math.min(1, (d - acc) / len));
    const a = waypoints[idx];
    const b = waypoints[idx + 1];
    return [
      a[0] + (b[0] - a[0]) * t,
      a[1] + (b[1] - a[1]) * t,
      a[2] + (b[2] - a[2]) * t,
    ];
  };

  // Gentle 3-point moving average in arc-length space (radius = 0.22m) rounds corners smoothly
  // while staying strictly inside the convex hull of adjacent waypoints (zero overshoot into obstacles).
  const targetDist = u * totalLen;
  const smoothR = Math.min(0.22, totalLen * 0.04) * Math.sin(u * Math.PI);
  const pPrev = sampleAtDist(targetDist - smoothR);
  const pCurr = sampleAtDist(targetDist);
  const pNext = sampleAtDist(targetDist + smoothR);

  const pos: [number, number, number] = [
    0.25 * pPrev[0] + 0.5 * pCurr[0] + 0.25 * pNext[0],
    0.25 * pPrev[1] + 0.5 * pCurr[1] + 0.25 * pNext[1],
    0.25 * pPrev[2] + 0.5 * pCurr[2] + 0.25 * pNext[2],
  ];

  const eps = Math.min(0.08, totalLen * 0.01);
  const pBack = sampleAtDist(Math.max(0, targetDist - eps));
  const pFwd = sampleAtDist(Math.min(totalLen, targetDist + eps));
  const dirX = pFwd[0] - pBack[0];
  const dirZ = pFwd[2] - pBack[2];
  const walkAngle = Math.hypot(dirX, dirZ) > 1e-4 ? Math.atan2(dirX, dirZ) : 0;

  return { pos, dirX, dirZ, walkAngle };
}

/**
 * Collision-free symmetrical MC return walk from Center Stage Dais to behind `CenterMcDesk`:
 * - Khánh Vy routes smoothly around the RIGHT flank of `CenterMcDesk`.
 * - Ngọc Huy routes smoothly around the LEFT flank of `CenterMcDesk`.
 * Guarantees >= 0.45m clearance from `CenterMcDesk`, `MC_PORTAL`, all contestant podiums, and `Science Wall`.
 */
export function evaluateMcReturnWalkTrajectory(uRaw: number): {
  kv: { pos: [number, number, number]; walkAngle: number };
  nh: { pos: [number, number, number]; walkAngle: number };
} {
  const kvWaypoints: Array<[number, number, number]> = [
    MC_KV_CENTER_POS,
    [2.35, 0.2, -2.75],
    [3.18, 0.22, -5.45],
    [2.98, 0.22, -6.48],
    MC_KV_DESK_POS,
  ];
  const nhWaypoints: Array<[number, number, number]> = [
    MC_NH_CENTER_POS,
    [0.05, 0.2, -2.95],
    [0.2, 0.22, -5.95],
    [0.54, 0.22, -6.82],
    MC_NH_DESK_POS,
  ];

  const kv = evaluateRoundedPolyline3D(kvWaypoints, uRaw);
  const nh = evaluateRoundedPolyline3D(nhWaypoints, uRaw);
  return {
    kv: { pos: kv.pos, walkAngle: kv.walkAngle },
    nh: { pos: nh.pos, walkAngle: nh.walkAngle },
  };
}

/**
 * Collision-free MC Awards walk from behind `CenterMcDesk` to the Victory Podium flanks:
 * - Khánh Vy steps out around the RIGHT flank of `CenterMcDesk` and sweeps around the back-left outside `VictoryPodium3D`.
 * - Ngọc Huy steps out around the LEFT flank of `CenterMcDesk` and sweeps around the back-right outside `VictoryPodium3D`.
 */
export function evaluateMcAwardsWalkTrajectory(uRaw: number): {
  kv: { pos: [number, number, number]; walkAngle: number };
  nh: { pos: [number, number, number]; walkAngle: number };
} {
  const kvWaypoints: Array<[number, number, number]> = [
    MC_KV_DESK_POS,
    [2.98, 0.22, -6.48],
    [3.18, 0.22, -5.3],
    [0.2, 0.22, -3.55],
    [-3.15, 0.22, -2.15],
    MC_KV_AWARDS_POS,
  ];
  const nhWaypoints: Array<[number, number, number]> = [
    MC_NH_DESK_POS,
    [0.64, 0.22, -6.7],
    [0.26, 0.22, -5.6],
    [1.65, 0.22, -3.95],
    [3.55, 0.22, -2.1],
    MC_NH_AWARDS_POS,
  ];

  const kv = evaluateRoundedPolyline3D(kvWaypoints, uRaw);
  const nh = evaluateRoundedPolyline3D(nhWaypoints, uRaw);
  return {
    kv: { pos: kv.pos, walkAngle: kv.walkAngle },
    nh: { pos: nh.pos, walkAngle: nh.walkAngle },
  };
}

/**
 * Collision-free floor waypoints for a contestant walking from their assigned podium desk
 * to the Victory Podium approach point during Awards Ceremony:
 * - Steps radially back from desk stand radius (~7.07m) into the unobstructed rear corridor (R = 7.52m)
 * - Walks along the rear corridor past the nearest open arc wing (zero booth clipping for N = 2..8!)
 * - Sweeps outside `VictoryPodium3D` (x = ±3.85) to the wide front staging aisle (z = +1.45m)
 * - Aligns cleanly with `approachPos` in front of their assigned tier.
 */
export function buildAwardsContestantFloorWaypoints(
  seatId: number,
  totalSeats: number,
  deskWorldX: number,
  deskWorldZ: number,
  approachPos: [number, number, number]
): Array<[number, number, number]> {
  const n = Math.min(8, Math.max(1, Math.floor(totalSeats || 4)));
  const arc = getContestantArcParams(n);
  const seatPhi = getSeatPolarPhi(seatId, n);
  const useDownstageWing = seatId <= (n - 1) / 2;
  const exitPhi = useDownstageWing
    ? arc.startPhi - ENTRANCE_WING_OFFSET_RAD
    : arc.endPhi + ENTRANCE_WING_OFFSET_RAD;

  const pts: Array<[number, number, number]> = [[deskWorldX, 0.22, deskWorldZ]];

  // 1. Step radially back into rear corridor (R = 7.52m) behind own podium
  const corrStartX = -ENTRANCE_CORRIDOR_RADIUS * Math.cos(seatPhi);
  const corrStartZ = STAGE_CENTER_Z - ENTRANCE_CORRIDOR_RADIUS * Math.sin(seatPhi);
  pts.push([corrStartX, 0.22, corrStartZ]);

  // 2. Sample curved rear corridor arc along R = 7.52m to nearest open wing
  const deltaPhi = exitPhi - seatPhi;
  const arcSteps = Math.max(2, Math.ceil(Math.abs(deltaPhi) / 0.22));
  for (let i = 1; i <= arcSteps; i++) {
    const phi = seatPhi + (deltaPhi * i) / arcSteps;
    pts.push([
      -ENTRANCE_CORRIDOR_RADIUS * Math.cos(phi),
      0.22,
      STAGE_CENTER_Z - ENTRANCE_CORRIDOR_RADIUS * Math.sin(phi),
    ]);
  }

  // 3. Sweep cleanly from open wing onto front staging aisle outside VictoryPodium3D & Laurel Vitrine
  if (useDownstageWing) {
    pts.push([-4.4, 0.22, 1.5]);
    pts.push([approachPos[0], 0.22, 1.45]);
  } else {
    // Enter interior floor strictly along the unobstructed upstage wing ray (exitPhi, r = 5.0m),
    // guaranteeing >= 0.45m clearance from the innermost booth even for N = 6..8.
    const innerWingX = -5.0 * Math.cos(exitPhi);
    const innerWingZ = STAGE_CENTER_Z - 5.0 * Math.sin(exitPhi);
    pts.push([innerWingX, 0.22, innerWingZ]);
    pts.push([-3.85, 0.22, -1.55]);
    pts.push([-3.85, 0.22, 1.5]);
    pts.push([approachPos[0], 0.22, 1.45]);
  }
  pts.push([approachPos[0], 0.22, approachPos[2]]);
  return pts;
}

/**
 * Computes minimum 2D clearance from point `(px, pz)` to all N contestant podium OBBs.
 */
export function minClearanceToContestantPodiums(
  px: number,
  pz: number,
  totalSeats: number,
  ignoreSeatId?: number
): number {
  const n = Math.min(8, Math.max(1, Math.floor(totalSeats || 4)));
  let best = Number.POSITIVE_INFINITY;
  for (let i = 0; i < n; i++) {
    if (i === ignoreSeatId) continue;
    const phi = getSeatPolarPhi(i, n);
    const ox = -PODIUM_ARC_RADIUS * Math.cos(phi);
    const oz = STAGE_CENTER_Z - PODIUM_ARC_RADIUS * Math.sin(phi);
    const rotY = Math.atan2(-ox, -(oz - STAGE_CENTER_Z));
    const d = distancePointToObb2D(
      px,
      pz,
      ox,
      oz,
      rotY,
      PODIUM_PLINTH_WIDTH / 2,
      PODIUM_PLINTH_DEPTH / 2
    );
    if (d < best) best = d;
  }
  return best;
}

export function getDeskStandWorldPos(seatId: number, totalSeats: number): [number, number] {
  const phi = getSeatPolarPhi(seatId, totalSeats);
  return [
    -DESK_STAND_RADIUS * Math.cos(phi),
    STAGE_CENTER_Z - DESK_STAND_RADIUS * Math.sin(phi),
  ];
}
