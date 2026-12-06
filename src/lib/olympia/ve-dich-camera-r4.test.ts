import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import * as THREE from "three";
import type { OlympiaState } from "./types";
import {
  evaluateVeDichCameraState,
  shouldRunVeDichCameraTicker,
} from "../../components/olympia/studio/useOlympiaCamera";
import { evaluateVeDichChoreographyFrame } from "../../components/olympia/studio/CameraController";

type VeDichTestSlice = NonNullable<OlympiaState["veDich"]>;

function makeVeDich(overrides: Partial<VeDichTestSlice>): VeDichTestSlice {
  return {
    phase: "idle",
    order: [0, 1, 2, 3],
    turnIdx: 0,
    qIdx: 0,
    onStage: false,
    packages: {},
    selectedCount: 0,
    ...overrides,
  } as VeDichTestSlice;
}

function projectWorldToNdc(
  frame: ReturnType<typeof evaluateVeDichChoreographyFrame>,
  worldPt: [number, number, number],
  aspect = 16 / 9
) {
  const cam = new THREE.PerspectiveCamera(frame.fov, aspect, 0.1, 100);
  cam.position.set(...frame.pos);
  cam.lookAt(...frame.target);
  cam.updateMatrixWorld(true);
  const v = new THREE.Vector3(...worldPt).project(cam);
  return { x: v.x, y: v.y, z: v.z };
}

test("shouldRunVeDichCameraTicker disables 10Hz ticker for thinking/choosing/packageReady/idle/result/seatDone", () => {
  assert.equal(shouldRunVeDichCameraTicker(null), false);
  assert.equal(
    shouldRunVeDichCameraTicker({ currentRound: "khoiDong", veDich: null }),
    false
  );
  assert.equal(
    shouldRunVeDichCameraTicker({
      currentRound: "veDich",
      veDich: makeVeDich({ phase: "idle", onStage: true }),
    }),
    false
  );
  assert.equal(
    shouldRunVeDichCameraTicker({
      currentRound: "veDich",
      veDich: makeVeDich({ phase: "choosing", onStage: true }),
    }),
    false
  );
  assert.equal(
    shouldRunVeDichCameraTicker({
      currentRound: "veDich",
      veDich: makeVeDich({ phase: "packageReady", onStage: true }),
    }),
    false
  );
  assert.equal(
    shouldRunVeDichCameraTicker({
      currentRound: "veDich",
      veDich: makeVeDich({
        phase: "thinking",
        onStage: true,
        timer: { startedAt: 1000, remainingMs: 15000, totalMs: 15000 },
      }),
    }),
    false
  );
  assert.equal(
    shouldRunVeDichCameraTicker({
      currentRound: "veDich",
      veDich: makeVeDich({ phase: "result", onStage: true }),
    }),
    false
  );
  assert.equal(
    shouldRunVeDichCameraTicker({
      currentRound: "veDich",
      veDich: makeVeDich({ phase: "seatDone", onStage: false }),
    }),
    false
  );
  assert.equal(
    shouldRunVeDichCameraTicker({
      currentRound: "veDich",
      veDich: makeVeDich({
        phase: "stealing",
        onStage: true,
        steal: {
          open: true,
          timer: { startedAt: 1000, remainingMs: 5000, totalMs: 5000 },
          buzzedSeat: null,
        },
      }),
    }),
    false
  );
  assert.equal(
    shouldRunVeDichCameraTicker({
      currentRound: "veDich",
      veDich: makeVeDich({
        phase: "stealing",
        onStage: true,
        steal: {
          open: true,
          timer: { startedAt: 1000, remainingMs: 5000, totalMs: 5000 },
          buzzedSeat: 2,
        },
      }),
    }),
    true
  );
});

test("evaluateVeDichChoreographyFrame: zero snap at vd:timer start, ~7s laurel pan, clean cut to CAM 17 zoom-in", () => {
  // Pre-timer question reading holds exact Phase 1 start pose
  const preTimer = evaluateVeDichChoreographyFrame(
    { timerStartedAt: null, timerRemainingMs: 15000, timerTotalMs: 15000 },
    10_000
  );
  const timerT0 = evaluateVeDichChoreographyFrame(
    { timerStartedAt: 10_000, timerRemainingMs: 15000, timerTotalMs: 15000 },
    10_000
  );
  assert.equal(preTimer.phaseMode, "widePan");
  assert.equal(preTimer.elSec, 0);
  assert.deepEqual(preTimer.pos, timerT0.pos);
  assert.deepEqual(preTimer.target, timerT0.target);
  assert.equal(preTimer.fov, timerT0.fov);

  // Laurel Wreath center [1.8, 0.98, 2.6] starts above lower-third and sweeps off bottom-left by 7.0s
  const wreathT0 = projectWorldToNdc(timerT0, [1.8, 0.98, 2.6]);
  assert.ok(wreathT0.y > -0.44, `Laurel wreath should start above lower-third (ndcY=${wreathT0.y})`);
  assert.ok(Math.abs(wreathT0.x) < 0.35, `Laurel wreath should start near center (ndcX=${wreathT0.x})`);

  const midPan = evaluateVeDichChoreographyFrame(
    { timerStartedAt: 10_000, timerRemainingMs: 15000, timerTotalMs: 15000 },
    13_500
  );
  assert.equal(midPan.phaseMode, "widePan");
  assert.ok(midPan.fov < timerT0.fov && midPan.fov > 40);

  const justBeforeCut = evaluateVeDichChoreographyFrame(
    { timerStartedAt: 10_000, timerRemainingMs: 15000, timerTotalMs: 15000 },
    16_990
  );
  assert.equal(justBeforeCut.phaseMode, "widePan");
  const wreathEnd = projectWorldToNdc(justBeforeCut, [1.8, 0.98, 2.6]);
  assert.ok(wreathEnd.x < -1.0, `Laurel wreath should sweep off left edge by ~7s (ndcX=${wreathEnd.x})`);

  // Single 0ms hard cut at 7.0s to CAM 17 zoom-in across 15s, 20s, 30s, and 6.5s for 10s
  for (const totalMs of [10_000, 15_000, 20_000, 30_000]) {
    const cutSec = Math.min(7.0, Math.max(2.5, (totalMs / 1000) * 0.65));
    const atCut = evaluateVeDichChoreographyFrame(
      { timerStartedAt: 10_000, timerRemainingMs: totalMs, timerTotalMs: totalMs },
      10_000 + cutSec * 1000
    );
    const atMidZoom = evaluateVeDichChoreographyFrame(
      { timerStartedAt: 10_000, timerRemainingMs: totalMs, timerTotalMs: totalMs },
      10_000 + ((cutSec + totalMs / 1000) / 2) * 1000
    );
    const atEnd = evaluateVeDichChoreographyFrame(
      { timerStartedAt: 10_000, timerRemainingMs: totalMs, timerTotalMs: totalMs },
      10_000 + totalMs
    );
    assert.equal(atCut.phaseMode, "cam17Zoom");
    assert.equal(atMidZoom.phaseMode, "cam17Zoom");
    assert.equal(atEnd.phaseMode, "cam17Zoom");
    assert.ok(Math.abs(atCut.fov - 34) < 1e-6);
    assert.ok(atMidZoom.fov < atCut.fov && atEnd.fov < atMidZoom.fov);
    assert.ok(Math.abs(atEnd.fov - 27) < 1e-6);
  }
});

test("evaluateVeDichChoreographyFrame preserves position across pause/resume and adapts portrait FOV", () => {
  // Paused at 4.0s elapsed (11000ms remaining of 15000ms)
  const paused = evaluateVeDichChoreographyFrame(
    { timerStartedAt: null, timerRemainingMs: 11_000, timerTotalMs: 15_000 },
    50_000
  );
  assert.equal(paused.elSec, 4);
  assert.equal(paused.phaseMode, "widePan");

  // Resumed at 60000ms -> at 63000ms elapsed is 7.0s (Phase 2 cut)
  const resumedAtCut = evaluateVeDichChoreographyFrame(
    { timerStartedAt: 60_000, timerRemainingMs: 11_000, timerTotalMs: 15_000 },
    63_000
  );
  assert.equal(resumedAtCut.elSec, 7);
  assert.equal(resumedAtCut.phaseMode, "cam17Zoom");

  // Portrait aspect widens FOV cleanly
  const landscape = evaluateVeDichChoreographyFrame(
    { timerStartedAt: null, timerRemainingMs: 15_000, timerTotalMs: 15_000 },
    1000,
    16 / 9
  );
  const portrait = evaluateVeDichChoreographyFrame(
    { timerStartedAt: null, timerRemainingMs: 15_000, timerTotalMs: 15_000 },
    1000,
    9 / 16
  );
  assert.ok(portrait.fov > landscape.fov && portrait.fov <= 72);
});

test("evaluateVeDichCameraState syncs seatDone 480ms collapse, eliminates result 0..1.1s flicker, and preserves expiredThinking", () => {
  // seatDone holds CAM 17 + overlay visible during 480ms collapse, then cuts to CAM 1 + hidden
  const seatDoneEarly = evaluateVeDichCameraState(
    makeVeDich({ phase: "seatDone", onStage: false }),
    10_200,
    10_000,
    5_000,
    4
  );
  assert.equal(seatDoneEarly.camAngle, 17);
  assert.equal(seatDoneEarly.isOverlayHidden, false);

  const seatDoneAfter = evaluateVeDichCameraState(
    makeVeDich({ phase: "seatDone", onStage: false }),
    10_480,
    10_000,
    5_000,
    4
  );
  assert.equal(seatDoneAfter.camAngle, 1);
  assert.equal(seatDoneAfter.isOverlayHidden, true);

  // result (correct): no 0..1.1s CAM 3 flicker even when MC is speaking
  const resEarly = evaluateVeDichCameraState(
    makeVeDich({ phase: "result", lastVerdict: "correct" }),
    10_400,
    10_000,
    5_000,
    4,
    undefined,
    undefined,
    undefined,
    { isMcSpeaking: true, speakingSeat: null }
  );
  assert.equal(resEarly.camAngle, 17);
  assert.equal(resEarly.isOverlayHidden, false);

  const resAfter32 = evaluateVeDichCameraState(
    makeVeDich({ phase: "result", lastVerdict: "correct" }),
    13_200,
    10_000,
    5_000,
    4,
    undefined,
    undefined,
    undefined,
    { isMcSpeaking: true, speakingSeat: null }
  );
  assert.equal(resAfter32.camAngle, 3);
  assert.equal(resAfter32.isOverlayHidden, true);

  // expiredThinking preserved for bot-autohost contract
  const expiredMc = evaluateVeDichCameraState(
    makeVeDich({
      phase: "thinking",
      timer: { startedAt: null, remainingMs: 0, totalMs: 15000 },
    }),
    25_000,
    10_000,
    5_000,
    4,
    undefined,
    undefined,
    undefined,
    { speakingSeat: null }
  );
  assert.equal(expiredMc.camAngle, 3);
  assert.equal(expiredMc.isOverlayHidden, true);

  const expiredOwner = evaluateVeDichCameraState(
    makeVeDich({
      phase: "thinking",
      timer: { startedAt: null, remainingMs: 0, totalMs: 15000 },
    }),
    25_000,
    10_000,
    5_000,
    4,
    undefined,
    undefined,
    undefined,
    { speakingSeat: 0 }
  );
  assert.equal(expiredOwner.camAngle, 17);
  assert.equal(expiredOwner.isOverlayHidden, true);
});

test("R4 graphics sync, Star of Hope right-edge, and PlayerPad Portal lightbox invariants", () => {
  const displaySrc = fs.readFileSync(
    path.join(process.cwd(), "src/components/olympia/DisplayScreen.tsx"),
    "utf8"
  );
  assert.ok(!displaySrc.includes("isEarlyLowerThird"), "isEarlyLowerThird must be removed");
  assert.ok(displaySrc.includes("hadPackageGridThisTurnRef"), "hadPackageGridThisTurnRef must be preserved");
  assert.ok(displaySrc.includes("kd:selectSegment"), "R1 kd:selectSegment fix must remain intact");

  const gfxSrc = fs.readFileSync(
    path.join(process.cwd(), "src/components/olympia/Vtv3BroadcastGraphics.tsx"),
    "utf8"
  );
  assert.ok(gfxSrc.includes("shell.endX + 68"), "V3 Star of Hope shifted to outer right edge");
  assert.ok(gfxSrc.includes("right-[-66px] sm:right-[-84px]"), "Classic Star of Hope shifted to outer right edge");

  const padSrc = fs.readFileSync(
    path.join(process.cwd(), "src/components/olympia/PlayerPad.tsx"),
    "utf8"
  );
  assert.ok(padSrc.includes("createPortal("), "PlayerPad lightbox uses React Portal");
  assert.ok(padSrc.includes('typeof document !== "undefined"'), "SSR-safe document guard");
});
