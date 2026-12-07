import test from "node:test";
import assert from "node:assert/strict";
import {
  CENTER_MC_DESK_OBB,
  LAUREL_VITRINE_CIRCLE,
  MC_PORTAL_OBB,
  SCIENCE_WALL_RADIUS,
  buildAwardsContestantFloorWaypoints,
  distancePointToObb2D,
  distancePointToVictoryPodium2D,
  evaluateMcAwardsWalkTrajectory,
  evaluateMcReturnWalkTrajectory,
  evaluateRoundedPolyline3D,
  getDeskStandWorldPos,
  minClearanceToContestantPodiums,
} from "./studio-collision";
import { STAGE_CENTER_Z } from "./entrance-geometry";
import {
  degradeQuestionForBot,
  filterVcnvMemoryWindow,
  isSurrenderOrExcuseAnswer,
  normalizeBotSkillLevel,
  resolveBotLlmTiering,
} from "./bot-cognitive-tiering";

test("3D Studio Anti-Clipping: MC return walk (Center -> Desk) clears CenterMcDesk, MC Portal, Podiums & Science Wall", () => {
  let minKvDesk = Infinity;
  let minNhDesk = Infinity;
  let minPortal = Infinity;
  let maxWallR = 0;

  for (let i = 0; i <= 100; i++) {
    const u = i / 100;
    const { kv, nh } = evaluateMcReturnWalkTrajectory(u);
    for (const [label, pt] of [
      ["kv", kv.pos],
      ["nh", nh.pos],
    ] as const) {
      const dDesk = distancePointToObb2D(
        pt[0],
        pt[2],
        CENTER_MC_DESK_OBB.cx,
        CENTER_MC_DESK_OBB.cz,
        CENTER_MC_DESK_OBB.rotY,
        CENTER_MC_DESK_OBB.halfW,
        CENTER_MC_DESK_OBB.halfD
      );
      if (label === "kv") minKvDesk = Math.min(minKvDesk, dDesk);
      else minNhDesk = Math.min(minNhDesk, dDesk);

      // Endpoints behind desk sit ~0.18-0.25m behind rear desk edge; mid-walk must keep wide flank clearance
      if (u < 0.88) {
        assert.ok(
          dDesk >= 0.3,
          `${label} clipped CenterMcDesk at u=${u.toFixed(2)}: pos=[${pt[0].toFixed(2)},${pt[2].toFixed(2)}], d=${dDesk.toFixed(3)}m`
        );
      } else {
        assert.ok(dDesk >= 0.12, `${label} penetrated CenterMcDesk at u=${u.toFixed(2)}: d=${dDesk.toFixed(3)}m`);
      }

      const dPortal = distancePointToObb2D(
        pt[0],
        pt[2],
        MC_PORTAL_OBB.cx,
        MC_PORTAL_OBB.cz,
        MC_PORTAL_OBB.rotY,
        MC_PORTAL_OBB.halfW,
        MC_PORTAL_OBB.halfD
      );
      minPortal = Math.min(minPortal, dPortal);
      assert.ok(dPortal >= 0.35, `${label} clipped MC Portal at u=${u.toFixed(2)}: d=${dPortal.toFixed(3)}m`);

      const dPod = minClearanceToContestantPodiums(pt[0], pt[2], 8);
      assert.ok(dPod >= 0.4, `${label} clipped contestant podium (N=8) at u=${u.toFixed(2)}: d=${dPod.toFixed(3)}m`);

      const wallR = Math.hypot(pt[0], pt[2] - STAGE_CENTER_Z);
      maxWallR = Math.max(maxWallR, wallR);
      assert.ok(wallR <= SCIENCE_WALL_RADIUS - 0.6, `${label} clipped Science Wall: r=${wallR.toFixed(2)}m`);
    }
  }
  assert.ok(minKvDesk > 0 && minNhDesk > 0 && minPortal >= 0.35 && maxWallR < SCIENCE_WALL_RADIUS);
});

test("3D Studio Anti-Clipping: MC Awards walk (Desk -> Victory Podium flanks) clears CenterMcDesk, VictoryPodium3D & Laurel Vitrine", () => {
  for (let i = 0; i <= 100; i++) {
    const u = i / 100;
    const { kv, nh } = evaluateMcAwardsWalkTrajectory(u);
    for (const [label, pt] of [
      ["kv", kv.pos],
      ["nh", nh.pos],
    ] as const) {
      const dDesk = distancePointToObb2D(
        pt[0],
        pt[2],
        CENTER_MC_DESK_OBB.cx,
        CENTER_MC_DESK_OBB.cz,
        CENTER_MC_DESK_OBB.rotY,
        CENTER_MC_DESK_OBB.halfW,
        CENTER_MC_DESK_OBB.halfD
      );
      if (u > 0.08) {
        assert.ok(dDesk >= 0.3, `Awards ${label} clipped CenterMcDesk at u=${u.toFixed(2)}: d=${dDesk.toFixed(3)}m`);
      } else {
        assert.ok(dDesk > 0, `Awards ${label} penetrated CenterMcDesk at u=${u.toFixed(2)}`);
      }

      const dVic = distancePointToVictoryPodium2D(pt[0], pt[2]);
      assert.ok(
        dVic >= 0.12,
        `Awards ${label} clipped VictoryPodium3D at u=${u.toFixed(2)}: pos=[${pt[0].toFixed(2)},${pt[2].toFixed(2)}], d=${dVic.toFixed(3)}m`
      );

      const dLaurel =
        Math.hypot(pt[0] - LAUREL_VITRINE_CIRCLE.cx, pt[2] - LAUREL_VITRINE_CIRCLE.cz) -
        LAUREL_VITRINE_CIRCLE.radius;
      assert.ok(dLaurel >= 0.4, `Awards ${label} clipped Laurel Vitrine at u=${u.toFixed(2)}`);
    }
  }
});

test("3D Studio Anti-Clipping: Contestant Awards walk clears ALL contestant podiums, CenterMcDesk, VictoryPodium3D & Wall for N=2..8", () => {
  const sampleApproaches: Array<[number, number, number]> = [
    [0.0, 0.22, 0.35],
    [-0.95, 0.22, 0.55],
    [0.95, 0.22, 0.55],
  ];
  for (const n of [2, 4, 6, 8]) {
    for (let sid = 0; sid < n; sid++) {
      const [dx, dz] = getDeskStandWorldPos(sid, n);
      const approach = sampleApproaches[sid % sampleApproaches.length];
      const wps = buildAwardsContestantFloorWaypoints(sid, n, dx, dz, approach);
      for (let i = 0; i <= 80; i++) {
        const u = i / 80;
        const { pos } = evaluateRoundedPolyline3D(wps, u);
        const dPod = minClearanceToContestantPodiums(pos[0], pos[2], n, u < 0.04 ? sid : undefined);
        assert.ok(
          dPod >= 0.04,
          `Awards contestant N=${n} sid=${sid} u=${u.toFixed(2)} clipped booth: d=${dPod.toFixed(3)}m`
        );
        const dDesk = distancePointToObb2D(
          pos[0],
          pos[2],
          CENTER_MC_DESK_OBB.cx,
          CENTER_MC_DESK_OBB.cz,
          CENTER_MC_DESK_OBB.rotY,
          CENTER_MC_DESK_OBB.halfW,
          CENTER_MC_DESK_OBB.halfD
        );
        assert.ok(dDesk >= 0.4, `Awards contestant N=${n} sid=${sid} clipped CenterMcDesk`);
        const dVic = distancePointToVictoryPodium2D(pos[0], pos[2]);
        assert.ok(
          dVic >= 0.15,
          `Awards contestant N=${n} sid=${sid} u=${u.toFixed(2)} clipped VictoryPodium3D: d=${dVic.toFixed(3)}m`
        );
        const wallR = Math.hypot(pos[0], pos[2] - STAGE_CENTER_Z);
        assert.ok(wallR <= SCIENCE_WALL_RADIUS - 0.5, `Awards contestant clipped Science Wall: r=${wallR.toFixed(2)}m`);
      }
    }
  }
});

test("AI Bot Cognitive Tiering (Algorithms 1–4): Degradation, VCNV Memory Window, Temp/Model Tiering & Surrender Filter", async () => {
  // 1a. Keyword masking only degrades weak bots (L < 0.5)
  const q = "Năm 1945, Chủ tịch Hồ Chí Minh đọc bản Tuyên ngôn Độc lập tại Quảng trường Ba Đình?";
  assert.equal(degradeQuestionForBot(q, 0.85, "strong").maskedCount, 0);
  const weakDeg = degradeQuestionForBot(q, 0.2, "weak-1");
  assert.ok(weakDeg.maskedCount >= 1 && weakDeg.degradedText.includes("[...]"));

  // 1b. VCNV Memory Window
  const rows = ["Hàng 1", "Hàng 2", "Hàng 3", "Hàng 4"];
  assert.equal(filterVcnvMemoryWindow(rows, 0.9, "s").length, 4);
  const weakRows = filterVcnvMemoryWindow(rows, 0.3, "w");
  assert.ok(weakRows.length >= 1 && weakRows.length <= 2);

  // 2 & 3. Temperature formula 0.2 + (1 - L) * 1.1, Model Routing & Reasoning Budget
  const strongCfg = resolveBotLlmTiering(normalizeBotSkillLevel(90), "hard");
  assert.equal(strongCfg.temperature, 0.31);
  assert.equal(strongCfg.model, "gemini-2.0-flash");
  assert.equal(strongCfg.allowThoughtScratchpad, true);

  const weakCfg = resolveBotLlmTiering(normalizeBotSkillLevel(20), "hard");
  assert.equal(weakCfg.temperature, 1.08);
  assert.equal(weakCfg.model, "gemini-2.5-flash-lite");
  assert.equal(weakCfg.allowThoughtScratchpad, false);
  assert.equal(weakCfg.thinkingBudget, 0);

  // 4. Surrender & Excuse Detection
  assert.equal(isSurrenderOrExcuseAnswer("Em không biết câu này ạ"), true);
  assert.equal(isSurrenderOrExcuseAnswer("Xin bỏ qua"), true);
  assert.equal(isSurrenderOrExcuseAnswer("Nguyễn Du"), false);

  // 5. VCNV Bell Stakes Analysis & Contestant Explanation Speed Boost
  const { buildVcnvBellStakesAnalysis } = await import("./tts");
  const { resolveContestantVoiceSpec } = await import("./bot-engine");
  const stakesLead = buildVcnvBellStakesAnalysis({
    botName: "Minh Anh",
    spokenKeyword: "HỒ CHÍ MINH",
    currentScore: 100,
    leaderScore: 130,
    cnvPoints: 50,
    totalPendingBells: 2,
    otherBellNames: ["Quốc Bảo"],
    isEarlyBuzz: true,
    seed: 1,
  });
  assert.ok(stakesLead.includes("50 điểm") && stakesLead.includes("150") && stakesLead.includes("Quốc Bảo"));

  const stakesMatch = buildVcnvBellStakesAnalysis({
    botName: "Quốc Bảo",
    spokenKeyword: "HỒ CHÍ MINH",
    currentScore: 90,
    leaderScore: 130,
    cnvPoints: 50,
    totalPendingBells: 2,
    matchingEarlierName: "Minh Anh",
  });
  assert.ok(stakesMatch.includes("chung đáp án") && stakesMatch.includes("Minh Anh"));

  const normalSpec = resolveContestantVoiceSpec({ seatId: 0, gender: "female" });
  const explainSpec = resolveContestantVoiceSpec({ seatId: 0, gender: "female", isExplanation: true });
  assert.ok(explainSpec.rate > normalSpec.rate + 0.15, "Contestant explanation must speak noticeably faster");
});
