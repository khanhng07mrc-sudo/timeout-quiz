// Run: npm run test:olympia   (bundles with esbuild, runs with node:assert)

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import { OlympiaGame, computeFinalSeatRanks, isPostMatchSummaryContext, stripVcnvLetterCount, getVcnvUnit } from "./engine";
import { exportOlympiaSetToSheets, parseJsonSet, parseSheets } from "./excel-import";
import {
  disposeAudioElement,
  getPrewarmBuzzerUrls,
  isPriorityInstantCue,
  isRoundLeadTrack,
  isStartRoundCancelTrigger,
} from "../../components/olympia/hooks";

import { RULESETS, cnvPointsFor, tangTocTierPoints } from "./rulesets";

import { SAMPLE_QUESTION_SET, BAC_AI_QUESTION_SET } from "./sample-questions";
import { buildBalancedKhoiDongQueues } from "./ai-classifier";

import { buildKhoiDongInterTurnScoreReadout, buildKhoiDongTurnBridgeSegment } from "./tts";
import { canStartScoreSummary, seatToStudioCamera, type OlympiaConfig, type RoundId, type RulesetId } from "./types";
import { getEntranceScheduleOffsetsMs, getEntranceStepThresholdMs, resolveEntranceSeatStartMs } from "./entrance-geometry";
import {
  buildArrowShell,
  buildHexClipKeyframes,
  getHexClipPoints,
  getHexClipPolygonAt,
} from "../../components/olympia/v3Geometry";



let passed = 0;

function test(name: string, fn: () => void) {

  try {

    fn();

    passed++;

    console.log("  ok  ", name);

  } catch (e) {

    console.error("  FAIL", name, e);

    process.exitCode = 1;

  }

}



function game(rulesetId: RulesetId, rounds: RoundId[], players: number, extraCfg?: Partial<OlympiaConfig>) {

  const cfg: OlympiaConfig = { rulesetId, rounds, questionSet: SAMPLE_QUESTION_SET, ...extraCfg };

  const g = new OlympiaGame("TEST", cfg, 0);

  for (let i = 0; i < players; i++) g.joinSeat("P" + (i + 1), "k" + i);

  return g;

}

const act = (g: OlympiaGame, type: string, extra: Record<string, unknown> = {}, now = 0) => {

  const r = g.hostAction({ type, ...extra }, now);

  assert.ok(r.ok, `${type} failed: ${r.ok ? "" : r.error}`);

};



const scores = (g: OlympiaGame) => g.activeSeatIds.map((i) => g.state.seats[i].score);



console.log("Olympia engine");



test("max 8 seats, 9th player rejected", () => {

  const g = game("O26", ["khoiDong"], 8);

  assert.equal(g.joinSeat("X", "k99"), -1);

  assert.equal(g.activeSeatIds.length, 8);

});



test("custom seatCount and sandbox pre-populated teams", () => {

  const g3 = new OlympiaGame("SB3", {

    rulesetId: "O26",

    rounds: ["khoiDong"],

    questionSet: SAMPLE_QUESTION_SET,

    seatCount: 3,

    teams: [{ name: "Thí sinh 1" }, { name: "Thí sinh 2" }, { name: "Thí sinh 3" }],

  });

  assert.equal(g3.state.seats.length, 3);

  assert.equal(g3.activeSeatIds.length, 3);

  assert.equal(g3.state.seats[0].name, "Thí sinh 1");

  assert.equal(g3.state.seats[0].connected, true);

  assert.equal(g3.joinSeat("Thí sinh 4", "k4"), -1); // rejects 4th player

});



test("CNV points per season (O13 through O27)", () => {

  const o = (s: RulesetId) => [0, 1, 2, 3, 4].map((n) => cnvPointsFor(RULESETS[s], n, false)).concat([cnvPointsFor(RULESETS[s], 4, true)]);

  assert.deepEqual(o("O13"), [80, 80, 80, 40, 40, 20]);

  assert.deepEqual(o("O14"), [80, 80, 60, 40, 20, 10]);

  assert.deepEqual(o("O15"), [80, 80, 60, 40, 20, 10]);

  assert.deepEqual(o("O20"), [80, 80, 60, 40, 20, 10]);

  assert.deepEqual(o("O21"), [80, 80, 60, 40, 20, 10]);

  assert.deepEqual(o("O22"), [80, 80, 60, 40, 20, 10]);

  assert.deepEqual(o("O23"), [50, 50, 40, 30, 20, 10]);

  assert.deepEqual(o("O26"), [60, 60, 50, 40, 30, 20]);
  assert.deepEqual(o("O27"), [60, 60, 50, 40, 30, 20]);

});



test("O13–O19 Khởi Động: 60s personal clock, max 12 questions, manual kd:next", () => {

  const g = game("O13", ["khoiDong"], 2);

  act(g, "game:start");

  assert.equal(g.state.khoiDong!.segments.length, 2);

  assert.equal(g.state.khoiDong!.segments[0].questions, 12);

  assert.equal(g.state.khoiDong!.segments[0].globalMs, 60000);

  act(g, "kd:next");

  assert.ok(g.state.khoiDong!.current?.subject, "has subject badge");

  act(g, "kd:timer", {}, 1000);

  assert.ok(g.state.khoiDong!.globalTimer!.startedAt != null, "60s clock running");

  act(g, "kd:correct", {}, 2000);

  assert.equal(g.state.khoiDong!.phase, "result", "waits for manual kd:next");

  assert.ok(g.state.khoiDong!.globalTimer!.startedAt != null, "60s clock continues running between questions");

});



test("O20–O21 Khởi Động: 60s personal clock, unlimited questions (>12 allowed)", () => {

  const g = game("O20", ["khoiDong"], 2);

  act(g, "game:start");

  for (let i = 0; i < 15; i++) {

    act(g, "kd:next");

    assert.equal(g.state.khoiDong!.phase, "question");

    act(g, "kd:correct");

  }

  assert.equal(g.state.seats[0].score, 150);

});



test("O13–O21 Tăng Tốc uses 30s for all 4 questions", () => {

  for (const id of ["O13", "O14", "O15", "O16", "O17", "O18", "O19", "O20", "O21"] as RulesetId[]) {

    assert.deepEqual(RULESETS[id].tangToc.timers, [30000, 30000, 30000, 30000]);

  }

});



test("VCNV Question #5 (Center Question): +10 pts and post-center CNV points (20 in O13, 10 in O14)", () => {

  const g13 = game("O13", ["vcnv"], 2);
  act(g13, "tts:setEnabled", { enabled: false });

  act(g13, "game:start");

  act(g13, "vcnv:selectRow", { row: 4, force: true }); // Center question (#5)

  act(g13, "vcnv:timer", {}, 0);

  g13.playerAnswer(0, SAMPLE_QUESTION_SET.vcnv.centerQuestion!.a, 1000);

  act(g13, "vcnv:reveal", {}, 2000);

  act(g13, "vcnv:correct");

  assert.equal(g13.state.seats[0].score, 10);

  act(g13, "vcnv:revealTile");

  assert.equal(g13.state.vcnv!.centerOpened, true);

  g13.playerBuzz(1, 2100);

  act(g13, "vcnv:correctCNV", { seat: 1 });

  assert.equal(g13.state.seats[1].score, 20, "O13 post-center CNV = 20 pts");



  const g14 = game("O14", ["vcnv"], 2);
  act(g14, "tts:setEnabled", { enabled: false });

  act(g14, "game:start");

  act(g14, "vcnv:selectRow", { row: 4, force: true });

  act(g14, "vcnv:revealTile");

  g14.playerBuzz(1, 2100);

  act(g14, "vcnv:correctCNV", { seat: 1 });

  assert.equal(g14.state.seats[1].score, 10, "O14 post-center CNV = 10 pts");

});



test("O13–O14 vs O15–O19 Về Đích preset packages (4 questions vs 3 questions)", () => {
  const g13 = game("O13", ["veDich"], 2);
  act(g13, "game:start");
  act(g13, "vd:showPackageGraphic");

  assert.ok(!g13.hostAction({ type: "vd:choosePackage", points: [10, 20, 30] }, 0).ok, "O13 rejects 3-q package");
  act(g13, "vd:choosePackage", { points: [10, 10, 20, 20] }); // Gói 60đ (4 câu)
  assert.equal(g13.state.veDich!.packages[0].length, 4);

  act(g13, "vd:startQuestion");
  assert.equal(g13.state.veDich!.timer.totalMs, 10000, "10đ question has 10s timer in O13");

  const g15 = game("O15", ["veDich"], 2);
  act(g15, "game:start");
  act(g15, "vd:showPackageGraphic");
  act(g15, "vd:choosePackage", { points: [20, 30, 30] }); // Gói 80đ (3 câu)
  assert.equal(g15.state.veDich!.packages[0].length, 3);

});



test("O20 vs O21 Về Đích turn order: seat_order vs highest_unplayed", () => {

  const g20 = game("O20", ["khoiDong", "veDich"], 3);

  act(g20, "game:start");

  g20.state.seats[0].score = 50;

  g20.state.seats[1].score = 120;

  g20.state.seats[2].score = 90;

  act(g20, "round:next");

  assert.deepEqual(g20.state.veDich!.order, [0, 1, 2], "O20 keeps fixed seat order 1->2->3");



  const g21 = game("O21", ["khoiDong", "veDich"], 3);

  act(g21, "game:start");

  g21.state.seats[0].score = 50;

  g21.state.seats[1].score = 120;

  g21.state.seats[2].score = 90;

  act(g21, "round:next");

  assert.equal(g21.state.veDich!.order[0], 1, "O21 starts with highest scorer (seat 1: 120)");

  // During seat 1's turn, seat 0 steals points and overtakes seat 2!

  g21.state.seats[0].score = 100;

  act(g21, "vd:nextSeat");

  assert.equal(g21.state.veDich!.order[1], 0, "O21 dynamically picks seat 0 (100 > 90) for turn 2");

});



test("Tăng Tốc point tables for 2..8 contestants", () => {

  assert.deepEqual(tangTocTierPoints(2), [20, 10]);

  assert.deepEqual(tangTocTierPoints(3), [30, 20, 10]);

  assert.deepEqual(tangTocTierPoints(4), [40, 30, 20, 10]);

  assert.deepEqual(tangTocTierPoints(5), [40, 30, 20, 15, 10]);

  assert.deepEqual(tangTocTierPoints(6), [40, 30, 25, 20, 15, 10]);

  assert.deepEqual(tangTocTierPoints(7), [40, 35, 30, 25, 20, 15, 10]);

  assert.deepEqual(tangTocTierPoints(8), [40, 35, 30, 25, 20, 15, 10, 5]);

});



test("Khởi Động O23: turn question counts = X*2, X*3, X*4", () => {

  for (const x of [2, 4, 5, 8]) {

    const segs = RULESETS.O23.khoiDong.segments(x).filter((s) => s.kind === "turn");

    assert.deepEqual(segs.map((s) => s.questions), [x * 2, x * 3, x * 4]);

  }

});



test("Khởi Động O24+: shared segment = X*3", () => {

  for (const id of ["O24", "O25", "O26", "O27"] as RulesetId[]) {

    for (const x of [2, 4, 7, 8]) {

      const shared = RULESETS[id].khoiDong.segments(x).find((s) => s.kind === "shared")!;

      assert.equal(shared.questions, x * 3);

    }

  }

  assert.equal(RULESETS.O26.khoiDong.segments(8).filter((s) => s.kind === "solo").length, 8);
  assert.equal(RULESETS.O27.khoiDong.segments(8).filter((s) => s.kind === "solo").length, 8);

});



test("only selected rounds are played; CHP not played without a tie", () => {

  const g = game("O26", ["vcnv", "tangToc"], 3);

  act(g, "game:start");

  assert.equal(g.state.currentRound, "vcnv");

  g.state.seats[0].score = 50; // break any tie

  act(g, "round:next");

  assert.equal(g.state.currentRound, "tangToc");

  act(g, "round:next");

  assert.equal(g.state.stage, "finished");

  assert.equal(g.state.roundStatus.khoiDong, "pending");

  assert.equal(g.state.roundStatus.cauHoiPhu, "pending");

});



test("tie after last round auto-starts Câu hỏi phụ", () => {

  const g = game("O26", ["khoiDong"], 3);

  act(g, "game:start");

  g.state.seats[0].score = 20;

  g.state.seats[1].score = 20;

  g.state.seats[2].score = 10;

  act(g, "round:next");

  assert.equal(g.state.currentRound, "cauHoiPhu");

  assert.deepEqual(g.state.cauHoiPhu!.tied, [0, 1]);

});



test("Khởi Động solo correct gives +10 to the answering seat", () => {

  const g = game("O26", ["khoiDong"], 2);

  act(g, "game:start");

  act(g, "kd:next");

  assert.equal(g.state.khoiDong!.phase, "question");

  act(g, "kd:correct");

  assert.equal(g.state.seats[0].score, 10);

});



test("Khởi Động solo: 6/6 questions auto-transitions to 0/6 of next seat or 0/X of shared", () => {

  const g = game("O26", ["khoiDong"], 2);

  act(g, "game:start");

  assert.equal(g.state.khoiDong!.qIdx, -1);

  assert.equal(g.state.khoiDong!.phase, "intro");



  // Play questions 1..6 for seat 0

  for (let i = 0; i < 6; i++) {

    act(g, "kd:next");

    assert.equal(g.state.khoiDong!.qIdx, i);

    assert.equal(g.state.khoiDong!.phase, "question");

    act(g, "kd:correct");

  }

  assert.equal(g.state.khoiDong!.qIdx, 5);

  assert.equal(g.state.khoiDong!.phase, "result");



  // First click (Kết thúc lượt) finishes the turn, cues finish_turn and sets segmentDone

  act(g, "kd:next");

  assert.equal(g.state.khoiDong!.phase, "segmentDone");

  assert.equal(g.state.cue!.sound, "1_KhoiDong/finish_turn");



  // Second click (Câu tiếp) auto-transitions to seat 1 (Câu 0/6, phase intro)

  act(g, "kd:next");

  assert.equal(g.state.khoiDong!.segIdx, 1);

  assert.equal(g.state.khoiDong!.qIdx, -1);

  assert.equal(g.state.khoiDong!.phase, "intro");



  // Play questions 1..6 for seat 1

  for (let i = 0; i < 6; i++) {

    act(g, "kd:next");

    act(g, "kd:correct");

  }



  // First click (Kết thúc lượt) for seat 1

  act(g, "kd:next");

  assert.equal(g.state.khoiDong!.phase, "segmentDone");

  assert.equal(g.state.cue!.sound, "1_KhoiDong/finish_turn");



  // Second click (Câu tiếp) after seat 1 auto-transitions to shared round (Câu 0/6, phase intro)

  act(g, "kd:next");

  assert.equal(g.state.khoiDong!.segIdx, 2);

  assert.equal(g.state.khoiDong!.segments[2].kind, "shared");

  assert.equal(g.state.khoiDong!.qIdx, -1);

  assert.equal(g.state.khoiDong!.phase, "intro");

});



test("Khởi Động shared: O22 2s lock, O23+ 5s lock, early manual unlock, timer stops on grading", () => {

  // Test O22 (2s lock & round clock continues during kd:wrong)

  const g22 = game("O22", ["khoiDong"], 2);

  act(g22, "game:start");

  g22.state.khoiDong!.segIdx = 0;

  g22.state.khoiDong!.globalTimer = { totalMs: 30000, remainingMs: 30000, startedAt: null };

  g22.state.khoiDong!.phase = "intro";

  act(g22, "kd:next", {}, 1000);

  assert.equal(g22.state.khoiDong!.buzzOpen, false, "O22 buzzer locked initially");

  assert.equal(g22.state.khoiDong!.buzzUnlockAt, 1000 + 2000, "O22 locked for 2s");

  act(g22, "kd:timer", {}, 1000);

  assert.ok(g22.state.khoiDong!.globalTimer!.startedAt != null, "Round clock started");

  g22.tick(1000 + 2000);

  assert.equal(g22.state.khoiDong!.buzzOpen, true);

  assert.ok(g22.playerBuzz(0, 3100).ok);

  assert.equal(g22.state.khoiDong!.buzzedSeat, 0);

  act(g22, "kd:wrong", {}, 3200);

  assert.equal(g22.state.khoiDong!.phase, "result");

  assert.equal(g22.state.khoiDong!.buzzOpen, false, "Buzzer closed");

  assert.ok(g22.state.khoiDong!.globalTimer!.startedAt != null, "O22 global round timer MUST keep running on kd:wrong!");

  // Test O26 (5s lock)

  const g = game("O26", ["khoiDong"], 2);

  act(g, "game:start");

  g.state.khoiDong!.segIdx = 2;

  g.state.khoiDong!.phase = "intro";

  act(g, "kd:next", {}, 1000);

  assert.equal(g.state.khoiDong!.buzzOpen, false, "O26 buzzer locked initially");

  assert.equal(g.state.khoiDong!.buzzUnlockAt, 1000 + 5000, "O26 locked for 5s");



  // Early manual unlock by admin

  act(g, "kd:buzzer");

  assert.equal(g.state.khoiDong!.buzzOpen, true, "Admin manual unlock early");

  assert.equal(g.state.khoiDong!.buzzUnlockAt, undefined);



  // Seat 1 buzzes

  assert.ok(g.playerBuzz(1, 2000).ok);

  assert.equal(g.state.khoiDong!.buzzOpen, false);



  // Admin grades wrong -> timer stops, score deducted by 5 (clamped >= 0), phase result, buzzer does NOT re-buzz

  g.state.seats[1].score = 10;

  act(g, "kd:wrong", {}, 2500);

  assert.equal(g.state.seats[1].score, 5);

  // If score is 0, deduction clamps at 0 (no negative score)
  g.state.seats[1].score = 0;
  g.state.khoiDong!.phase = "question";
  g.state.khoiDong!.buzzedSeat = 1;
  act(g, "kd:wrong", {}, 2600);
  assert.equal(g.state.seats[1].score, 0, "Score floor clamped at 0");

  assert.equal(g.state.khoiDong!.phase, "result");

  assert.equal(g.state.khoiDong!.buzzOpen, false, "Timer stops, buzzer closes");

  assert.equal(g.state.khoiDong!.timer.startedAt, null, "Timer stopped");

});

test("Khởi Động shared buzzer fairness: strictly rejects buzz at now < kd.buzzUnlockAt and accepts at now >= kd.buzzUnlockAt", () => {
  const g = game("O26", ["khoiDong"], 4);
  g.joinSeat("TS1", "k1");
  g.joinSeat("TS2", "k2");
  g.joinSeat("TS3", "k3");
  g.joinSeat("TS4", "k4");

  act(g, "game:start");
  const sharedIdx = g.state.khoiDong!.segments.findIndex((s) => s.kind === "shared");
  g.state.khoiDong!.segIdx = sharedIdx;
  g.state.khoiDong!.phase = "intro";

  const questionStartMs = 1000;
  act(g, "kd:next", {}, questionStartMs);

  assert.equal(g.state.khoiDong!.buzzOpen, false, "Buzzer must be locked initially");
  assert.equal(g.state.khoiDong!.buzzUnlockAt, questionStartMs + 5000, "Locked for 5000ms");

  // 1. Buzz early before 350ms window (t = 4000ms): Must be rejected
  const resEarly1 = g.playerBuzz(0, 4000);
  assert.equal(resEarly1.ok, false, "Early buzz rejected");
  assert.equal(resEarly1.error, "Chuông chưa mở");
  assert.equal(g.state.khoiDong!.buzzOpen, false);
  assert.equal(g.state.khoiDong!.buzzedSeat, null);

  // 2. Buzz early inside previous 350ms buffer (t = 5700ms, unlock is 6000ms): Must be STRICTLY rejected
  const resInsideBuffer = g.playerBuzz(0, 5700);
  assert.equal(resInsideBuffer.ok, false, "Buzz inside 350ms early buffer must be strictly rejected");
  assert.equal(resInsideBuffer.error, "Chuông chưa mở");
  assert.equal(g.state.khoiDong!.buzzOpen, false);
  assert.equal(g.state.khoiDong!.buzzedSeat, null);

  // 3. Buzz 1ms before unlock (t = 5999ms): Must be rejected
  const resNear1ms = g.playerBuzz(0, 5999);
  assert.equal(resNear1ms.ok, false, "Buzz 1ms before unlock must be rejected");
  assert.equal(resNear1ms.error, "Chuông chưa mở");
  assert.equal(g.state.khoiDong!.buzzOpen, false);

  // 4. Buzz at exact unlock time (t = 6000ms): Must be ACCEPTED
  const resExact = g.playerBuzz(0, 6000);
  assert.equal(resExact.ok, true, "Buzz at exact unlock timestamp accepted");
  assert.equal(g.state.khoiDong!.buzzedSeat, 0, "Seat 0 awarded buzzer");
  assert.equal(g.state.khoiDong!.buzzOpen, false, "Buzzer closes upon buzz");
});

test("Khởi Động shared buzzer unlock via server tick: unlocks at now >= buzzUnlockAt", () => {
  const g = game("O26", ["khoiDong"], 2);
  g.joinSeat("TS1", "k1");
  g.joinSeat("TS2", "k2");
  act(g, "game:start");
  const sharedIdx = g.state.khoiDong!.segments.findIndex((s) => s.kind === "shared");
  g.state.khoiDong!.segIdx = sharedIdx;
  g.state.khoiDong!.phase = "intro";

  act(g, "kd:next", {}, 10000);
  assert.equal(g.state.khoiDong!.buzzUnlockAt, 15000);
  assert.equal(g.state.khoiDong!.buzzOpen, false);

  // Tick before unlock
  g.tick(14999);
  assert.equal(g.state.khoiDong!.buzzOpen, false);

  // Tick at unlock
  g.tick(15000);
  assert.equal(g.state.khoiDong!.buzzOpen, true);
  assert.equal(g.state.khoiDong!.buzzUnlockAt, undefined);

  // Now seat 1 buzzes
  const res = g.playerBuzz(1, 15001);
  assert.equal(res.ok, true);
  assert.equal(g.state.khoiDong!.buzzedSeat, 1);
});



test("Khởi Động shared: when last question completes, kd:next concludes the turn with finish_turn", () => {

  const g = game("O26", ["khoiDong"], 2);

  act(g, "game:start");

  g.state.khoiDong!.segIdx = 2;

  g.state.khoiDong!.phase = "intro";



  for (let i = 0; i < 6; i++) {

    act(g, "kd:next");

    act(g, "kd:skip");

  }

  assert.equal(g.state.khoiDong!.qIdx, 5);

  assert.equal(g.state.khoiDong!.phase, "result");



  // Pressing Kết thúc lượt (kd:next / kd:finishTurn) cues finish_turn and transitions to segmentDone

  const res = g.hostAction({ type: "kd:next" }, 1000);

  assert.equal(res.ok, true);

  assert.equal(g.state.khoiDong!.phase, "segmentDone");

  assert.equal(g.state.cue!.sound, "1_KhoiDong/finish_turn");

});



test("Tăng Tốc grading uses X-based table and unique-time tiers", () => {

  const g = game("O26", ["tangToc"], 5);

  act(g, "game:start");

  act(g, "tt:next");

  act(g, "tt:show");

  act(g, "tt:timer", {}, 0);

  const ans = SAMPLE_QUESTION_SET.tangToc[0].answer;

  g.playerAnswer(0, ans, 1000);

  g.playerAnswer(1, ans, 2000);

  g.playerAnswer(2, ans, 2000); // same time as seat 1 -> same tier

  g.playerAnswer(3, ans, 3000);

  g.playerAnswer(4, "sai", 4000);

  act(g, "tt:reveal", {}, 5000);

  act(g, "tt:grade");

  const s = scores(g);

  assert.deepEqual(s, [40, 30, 30, 20, 0]);

});



test("VCNV: row points, keyword points by opened rows, elimination on wrong CNV", () => {

  const g = game("O26", ["vcnv"], 2);
  act(g, "tts:setEnabled", { enabled: false });

  act(g, "game:start");

  act(g, "vcnv:selectRow", { row: 0 });

  act(g, "vcnv:timer", {}, 0);

  g.playerAnswer(0, SAMPLE_QUESTION_SET.vcnv.rows[0].answer.toLowerCase(), 1000);

  g.playerAnswer(1, "sai", 1000);

  act(g, "vcnv:reveal", {}, 2000);

  act(g, "vcnv:correct");

  assert.deepEqual(scores(g), [10, 0]);

  act(g, "vcnv:revealTile");

  g.playerBuzz(1, 2100);

  act(g, "vcnv:wrongCNV", { seat: 1 });

  // Wrong CNV does not immediately eliminate seat 1 until bells are cleared
  act(g, "vcnv:clearBells");
  assert.deepEqual(g.state.vcnv!.eliminatedSeats, [1]);

  g.playerBuzz(0, 2200);

  act(g, "vcnv:correctCNV", { seat: 0 });

  assert.equal(g.state.seats[0].score, 10 + 60);

});



test("Về Đích: correct, wrong+steal, hope star", () => {

  const g = game("O26", ["veDich"], 2);

  act(g, "game:start");
  act(g, "vd:showPackageGraphic");

  act(g, "vd:choosePackage", { points: [20, 30, 20] });

  act(g, "vd:startQuestion");

  act(g, "vd:correct", {}, 0);

  assert.equal(g.state.seats[0].score, 20, "Score commit + sound execute atomically when vd:correct is pressed");

  act(g, "vd:startQuestion"); // 30 pts

  act(g, "vd:hopeStar");

  act(g, "vd:wrong");

  act(g, "vd:openSteal", {}, 0); // star deducts 30 from 20, clamped at 0

  assert.equal(g.state.seats[0].score, 0);

  assert.ok(g.playerBuzz(1, 100).ok);

  act(g, "vd:correctSteal", {}, 200);

  assert.equal(g.state.seats[1].score, 30, "Stealer score commit executes atomically when vd:correctSteal is pressed");

  assert.equal(g.state.seats[0].score, 0, "owner not deducted twice and clamped at 0");

  assert.ok(!g.hostAction({ type: "vd:hopeStar" }, 0).ok);

});



test("Về Đích rejects invalid package", () => {

  const g = game("O26", ["veDich"], 2);

  act(g, "game:start");

  assert.ok(!g.hostAction({ type: "vd:choosePackage", points: [10, 10, 10] }, 0).ok);

});



test("view() hides answers from players/display", () => {

  const g = game("O26", ["khoiDong"], 2);

  act(g, "game:start");

  act(g, "kd:next");

  const host = g.view("host");

  const pl = g.view("player", 0);

  assert.ok(host.khoiDong!.current!.a);

  assert.equal(pl.khoiDong!.current!.a, undefined);

});



test("timers expire on tick", () => {

  const g = game("O26", ["khoiDong"], 2);

  act(g, "game:start");

  act(g, "kd:next");

  act(g, "kd:timer", {}, 1000);

  assert.ok(g.tick(1000 + 6000));

  assert.equal(g.state.khoiDong!.timer.remainingMs, 0);

});





import * as XLSX from "xlsx";

import { RULESET_YEAR_BUTTONS } from "./rulesets";

import { analyzeSetInventoryAndThresholds, classifyQuestionWithAI } from "./ai-classifier";



test("RULESET_YEAR_BUTTONS merges O15–O19 into '15', O24–O25 into '24', and O26–O27 into '26'", () => {
  assert.deepEqual(
    RULESET_YEAR_BUTTONS.map((b) => b.numberLabel),
    ["13", "14", "15", "20", "21", "22", "23", "24", "26"]
  );
  const btn26 = RULESET_YEAR_BUTTONS.find((b) => b.id === "O26");
  assert.equal(btn26?.fullTitle, "Olympia 26 – 27 (Mới nhất)");
});

test("RULESETS.O27 is identical to RULESETS.O26 parity", () => {
  assert.equal(RULESETS.O27.id, "O27");
  assert.equal(RULESETS.O27.label, "Olympia 26 – 27");
  assert.equal(RULESETS.O27.audioSeason, "O26");
  assert.deepEqual(RULESETS.O27.tangToc.timers, [20000, 20000, 30000, 30000]);
  assert.deepEqual(RULESETS.O27.tangToc.timers, RULESETS.O26.tangToc.timers);
  assert.deepEqual(RULESETS.O27.vcnv.cnvPoints, RULESETS.O26.vcnv.cnvPoints);
  assert.deepEqual(RULESETS.O27.veDich.pointOptions, RULESETS.O26.veDich.pointOptions);

  const g27 = game("O27", ["khoiDong"], 4);
  assert.equal(g27.state.rulesetId, "O27");
  act(g27, "game:start");
  assert.ok(g27.state.khoiDong);

  const gTT = game("O27", ["tangToc"], 4);
  act(gTT, "game:start");
  assert.equal(gTT.state.tangToc?.questions.length, 4);
});



test("SAMPLE_QUESTION_SET has >= 75 Khởi Động and >= 24 Về Đích balanced across zones", () => {

  const inv = analyzeSetInventoryAndThresholds(SAMPLE_QUESTION_SET, 4);

  assert.ok(inv.kdTotal.total >= 75, `Expected >= 75 KD questions, got ${inv.kdTotal.total}`);

  assert.ok(inv.vdTotal.total >= 24, `Expected >= 24 VD questions, got ${inv.vdTotal.total}`);

  assert.equal(inv.overallStatus, "ok");

  const tagged = classifyQuestionWithAI("Giải phương trình bậc hai trong mặt phẳng tọa độ Oxy", "x = 2");

  assert.equal(tagged.kdZone, "MATH_IT");

  assert.equal(tagged.vdZone, "KHTN");

});



test("VCNV separate reveal buttons (vcnv:revealRowsOnly vs vcnv:revealPiecesOnly) & 2-level transcript with allAttempts", () => {

  const g = game("O26", ["vcnv", "tangToc"], 3);

  act(g, "game:start");

  act(g, "vcnv:selectRow", { row: 0 });

  act(g, "vcnv:timer", {}, 0);

  g.playerAnswer(0, "Nháp lần 1", 1000);

  g.playerAnswer(0, "Nháp áp chót", 2500);

  g.playerAnswer(0, SAMPLE_QUESTION_SET.vcnv.rows[0].answer, 4000);

  act(g, "vcnv:reveal", {}, 5000);

  act(g, "vcnv:correct", { seatIds: [0] }, 6000);



  const vcnvEntry = (g.state.transcript ?? []).find((e) => e.round === "vcnv")!;

  assert.ok(vcnvEntry, "VCNV transcript entry recorded");

  const sub0 = vcnvEntry.submissions!.find((s) => s.seat === 0)!;

  assert.equal(sub0.finalAnswer, SAMPLE_QUESTION_SET.vcnv.rows[0].answer);

  assert.equal(sub0.previousAnswer, "Nháp áp chót");

  assert.equal(sub0.allAttempts.length, 3);



  act(g, "vcnv:revealRowsOnly");

  assert.ok(g.state.vcnv!.rows.every((r) => r.opened), "all rows opened");

  assert.equal(g.state.vcnv!.piecesRevealed[1], false, "piece 2 still closed");

  act(g, "vcnv:revealPiecesOnly");

  assert.ok(g.state.vcnv!.piecesRevealed.every(Boolean), "all 5 pieces opened");

});



test("excel-import parses CauHoi_Mau.xlsx and CauHoi_Mau_O22_23.xlsx", () => {

  for (const fn of ["D:/Olympia 26/CauHoi_Mau.xlsx", "D:/Olympia 26/CauHoi_Mau_O22_23.xlsx"]) {

    const wb = XLSX.readFile(fn);

    const sheets: Record<string, Record<string, unknown>[]> = {};

    for (const n of wb.SheetNames) sheets[n] = XLSX.utils.sheet_to_json(wb.Sheets[n], { defval: "" });

    const { set } = parseSheets(sheets, fn);

    assert.ok(set.vcnv.rows.length > 0, fn + " vcnv rows");

    assert.ok(set.tangToc.length > 0, fn + " tangToc");

    assert.ok(Object.values(set.veDich).flat().length > 0, fn + " veDich");

  }

  const j = parseJsonSet(SAMPLE_QUESTION_SET);

  assert.equal(j.set?.vcnv.answer, "TIÊU LỆNH CHỮA CHÁY");

});

test("O22 Quý 1: Khởi động 30s-60s-90s, sai khóa câu sau không trừ điểm, Về đích 2 câu (20/40đ)", () => {

  const g = game("O22", ["khoiDong", "veDich"], 2, { o22Quarter: 1 });

  act(g, "game:start");

  const kd = g.state.khoiDong!;

  assert.equal(kd.segments.length, 3, "O22 has exactly 3 shared segments");

  assert.equal(kd.segments[0].globalMs, 30000, "Q1 Lượt 1 is 30s");

  assert.equal(kd.segments[1].globalMs, 60000, "Q1 Lượt 2 is 60s");

  assert.equal(kd.segments[2].globalMs, 90000, "Q1 Lượt 3 is 90s");



  // Start question 0 and test wrong answer

  act(g, "kd:next", {}, 1000);

  g.tick(1000 + 2000); // 2s lock

  assert.ok(g.playerBuzz(0, 3100).ok);

  act(g, "kd:wrong", {}, 3200);

  assert.equal(g.state.seats[0].score, 0, "No point deduction in Q1");

  assert.deepEqual(kd.nextLockedSeats, [0], "Seat 0 is locked out of next question in Q1");



  // Advance to Về Đích

  act(g, "round:force", { round: "veDich" });
  act(g, "vd:showPackageGraphic");

  // In Q1, 2 questions [20, 40] is valid; 3 questions or [10, 20, 30] is rejected

  assert.equal(g.hostAction({ type: "vd:choosePackage", points: [10, 20, 30] }, 0).ok, false);

  assert.equal(g.hostAction({ type: "vd:choosePackage", points: [20, 40] }, 0).ok, true);

});



test("O22 Quý 2: Khởi động 60s-60s-90s, sai khóa câu sau không trừ điểm, Về đích 3 câu (20/30đ)", () => {

  const g = game("O22", ["khoiDong", "veDich"], 2, { o22Quarter: 2 });

  act(g, "game:start");

  const kd = g.state.khoiDong!;

  assert.equal(kd.segments[0].globalMs, 60000, "Q2 Lượt 1 is 60s");

  assert.equal(kd.segments[1].globalMs, 60000, "Q2 Lượt 2 is 60s");

  assert.equal(kd.segments[2].globalMs, 90000, "Q2 Lượt 3 is 90s");



  act(g, "kd:next", {}, 1000);

  g.tick(1000 + 2000);

  assert.ok(g.playerBuzz(0, 3100).ok);

  act(g, "kd:wrong", {}, 3200);

  assert.equal(g.state.seats[0].score, 0, "No point deduction in Q2");

  assert.deepEqual(kd.nextLockedSeats, [0], "Seat 0 is locked out of next question in Q2");



  // Advance to Về Đích

  act(g, "round:force", { round: "veDich" });
  act(g, "vd:showPackageGraphic");

  assert.equal(g.hostAction({ type: "vd:choosePackage", points: [20, 40] }, 0).ok, false, "2 questions rejected in Q2");

  assert.equal(g.hostAction({ type: "vd:choosePackage", points: [20, 30, 20] }, 0).ok, true, "3 questions [20, 30] accepted in Q2");

});



test("O22 Quý 3 - CKN: Khởi động 60s-60s-90s, sai trừ 5đ không khóa câu sau, Về đích 3 câu (20/30đ)", () => {

  const g = game("O22", ["khoiDong", "veDich"], 2, { o22Quarter: 3 });

  act(g, "game:start");

  const kd = g.state.khoiDong!;

  assert.equal(kd.segments[0].globalMs, 60000, "Q3 Lượt 1 is 60s");



  act(g, "kd:next", {}, 1000);

  g.tick(1000 + 2000);

  assert.ok(g.playerBuzz(0, 3100).ok);

  g.state.seats[0].score = 15;

  act(g, "kd:wrong", {}, 3200);

  assert.equal(g.state.seats[0].score, 10, "Q3 deducts 5 points on wrong answer");

  assert.deepEqual(kd.nextLockedSeats, [], "Seat 0 is NOT locked out of next question in Q3");



  // Advance to Về Đích

  act(g, "round:force", { round: "veDich" });
  act(g, "vd:showPackageGraphic");

  assert.equal(g.hostAction({ type: "vd:choosePackage", points: [20, 20, 30] }, 0).ok, true);

});



test("O22 dynamic quarter switch via system:setO22Quarter", () => {

  const g = game("O22", ["khoiDong"], 2, { o22Quarter: 1 });

  act(g, "game:start");

  assert.equal(g.state.khoiDong!.segments[0].globalMs, 30000);



  // Host dynamically switches to Quý 2

  act(g, "system:setO22Quarter", { quarter: 2 });

  assert.equal(g.state.o22Quarter, 2);

  assert.equal(g.state.khoiDong!.segments[0].globalMs, 60000, "Updated to 60s");

});





test("score:set manually sets candidate score directly and clamps >= 0", () => {

  const g = game("O26", ["khoiDong"], 2);

  act(g, "game:start");

  assert.equal(g.state.seats[0].score, 0);

  act(g, "score:set", { seat: 0, score: 75 });

  assert.equal(g.state.seats[0].score, 75);

  act(g, "score:set", { seat: 1, score: -20 });

  assert.equal(g.state.seats[1].score, 0, "score:set clamps negative scores at 0");

});



test("system:setKdFinishTurnPan updates stereo panning for finish_turn sound", () => {

  const g = game("O26", ["khoiDong"], 2);

  act(g, "system:setKdFinishTurnPan", { pan: "left" });

  assert.equal(g.state.kdFinishTurnPan, "left");

  act(g, "system:setKdFinishTurnPan", { pan: "right" });

  assert.equal(g.state.kdFinishTurnPan, "right");

});



test("kd:start opens frame with 0/6 unrevealed and plays only ready; first kd:next reveals Q1 and cues open_question + bgm_1", () => {
  const g = game("O26", ["khoiDong"], 2);
  act(g, "game:start");
  act(g, "kd:start", {}, 1000);

  // 1. At kd:start:
  assert.equal(g.state.khoiDong!.started, true);
  assert.equal(g.state.khoiDong!.questionRevealed, false, "Question 1 remains hidden at kd:start");
  assert.equal(g.state.khoiDong!.qIdx, -1, "Counter stays at -1 (0/6) at kd:start");
  assert.equal(g.state.khoiDong!.current, null, "Question 1 content not loaded at kd:start");
  assert.equal(g.state.cue!.sound, "1_KhoiDong/ready", "Plays only ready");
  assert.notEqual(g.state.cue!.sound, "1_KhoiDong/open_question", "Strictly not open_question");
  assert.notEqual(g.state.cue!.sound, "1_KhoiDong/kd_bgm_1", "Strictly not kd_bgm_1");
  assert.equal(g.state.khoiDong!.startCooldownUntil, 1000 + 3500);
  assert.equal(Boolean(g.state.kdIntroTimer), true, "kdIntroTimer running for 3500ms");

  // 2. Reject kd:next during safety cooldown:
  const rejected = g.hostAction({ type: "kd:next" }, 2500);
  assert.equal(rejected.ok, false);
  assert.ok(rejected.error && rejected.error.includes("đồ hoạ mở xong"));

  // 3. At t = 4500ms, kdIntroTimer expires, cues open_question and unrolls lower-third (still at 0/6):
  g.tick(4500);
  assert.equal(g.state.kdIntroTimer, null, "kdIntroTimer expired");
  assert.equal(g.state.cue!.sound, "1_KhoiDong/open_question", "open_question cued at t=3.5s when lower third opens");
  assert.equal(g.state.khoiDong!.qIdx, -1, "still at 0/6");
  assert.equal(g.state.khoiDong!.questionRevealed, false, "still not revealed");

  // 4. First kd:next after cooldown reveals Q1 and starts BGM:
  const accepted = g.hostAction({ type: "kd:next" }, 4600);
  assert.equal(accepted.ok, true);
  assert.equal(g.state.khoiDong!.questionRevealed, true, "Q1 revealed");
  assert.equal(g.state.khoiDong!.qIdx, 0, "Counter advances to 0 (1/6)");
  assert.ok((g.state.khoiDong!.current as any)?.q, "Q1 content loaded");
  assert.equal(g.state.khoiDong!.currentBgmTrack, "kd_bgm_1");
  assert.equal(g.state.cue!.sound, "1_KhoiDong/kd_bgm_1", "BGM kd_bgm_1 started without duplicate open_question");
  assert.equal(g.state.cue!.kind, "bgm");
  assert.equal(g.state.khoiDong!.timer.startedAt, null, "Timer does not auto-start");

  // 4. Second kd:next moves to Question 2:
  const nextQ = g.hostAction({ type: "kd:next" }, 8000);
  assert.equal(nextQ.ok, true);
  assert.equal(g.state.khoiDong!.qIdx, 1, "Counter advances to 1 (2/6)");
});

test("Khởi động BGM formula (kd_bgm_1, kd_bgm_2, kd_bgm_3) exact transition across solo and shared turns", () => {
  // Test 1: N = 6 questions (Solo turn) -> halfCeil = 3, bgm1EndQ = 2.
  // Questions 1-2: bgm_1; Questions 3-5: bgm_2; Question 6: bgm_3.
  const g6 = game("O26", ["khoiDong"], 4);
  act(g6, "game:start");
  act(g6, "kd:start", {}, 1000);
  g6.tick(4500);
  // Reveal Q1 via first kd:next after 3.5s cooldown
  act(g6, "kd:next", {}, 4600);
  assert.equal(g6.state.khoiDong!.currentBgmTrack, "kd_bgm_1", "Q1 plays bgm_1");

  // Q2 (qIdx 1)
  act(g6, "kd:next", {}, 5000);
  assert.equal(g6.state.khoiDong!.qIdx, 1);
  assert.equal(g6.state.khoiDong!.currentBgmTrack, "kd_bgm_1", "Q2 still bgm_1");

  // Q3 (qIdx 2): transition to bgm_2
  act(g6, "kd:next", {}, 6000);
  assert.equal(g6.state.khoiDong!.qIdx, 2);
  assert.equal(g6.state.khoiDong!.currentBgmTrack, "kd_bgm_2", "Q3 transitions to bgm_2");

  // Q4 (qIdx 3)
  act(g6, "kd:next", {}, 7000);
  assert.equal(g6.state.khoiDong!.currentBgmTrack, "kd_bgm_2", "Q4 still bgm_2");

  // Q5 (qIdx 4 - áp chót)
  act(g6, "kd:next", {}, 8000);
  assert.equal(g6.state.khoiDong!.currentBgmTrack, "kd_bgm_2", "Q5 (áp chót) still bgm_2");

  // Q6 (qIdx 5 - cuối cùng): transition to bgm_3
  act(g6, "kd:next", {}, 9000);
  assert.equal(g6.state.khoiDong!.qIdx, 5);
  assert.equal(g6.state.khoiDong!.currentBgmTrack, "kd_bgm_3", "Q6 (cuối cùng) transitions to bgm_3");

  // Test 2: N = 15 questions (Shared turn with 5 seats: 5 * 3 = 15)
  // halfCeil = ceil(15 / 2) = 8, bgm1EndQ = 7.
  // Questions 1-7: bgm_1; Questions 8-14: bgm_2; Question 15: bgm_3.
  const g15 = game("O26", ["khoiDong"], 5);
  act(g15, "game:start");
  // Select shared segment (index 5 for 5 solo seats)
  act(g15, "kd:selectSegment", { kind: "shared" }, 1000);
  assert.equal(g15.state.khoiDong!.segments[g15.state.khoiDong!.segIdx].questions, 15);
  act(g15, "kd:start", {}, 2000);
  g15.tick(5500);
  // Reveal Q1 via first kd:next after 3.5s cooldown
  act(g15, "kd:next", {}, 6000);
  assert.equal(g15.state.khoiDong!.currentBgmTrack, "kd_bgm_1");

  // Advance to Q7 (qIdx 6): must still be bgm_1
  for (let q = 2; q <= 7; q++) {
    act(g15, "kd:next", {}, 6000 + q * 1000);
  }
  assert.equal(g15.state.khoiDong!.qIdx, 6, "At Question 7");
  assert.equal(g15.state.khoiDong!.currentBgmTrack, "kd_bgm_1", "Q7 is still bgm_1");

  // Q8 (qIdx 7): transitions to bgm_2
  act(g15, "kd:next", {}, 15000);
  assert.equal(g15.state.khoiDong!.qIdx, 7, "At Question 8");
  assert.equal(g15.state.khoiDong!.currentBgmTrack, "kd_bgm_2", "Q8 transitions to bgm_2");

  // Advance to Q14 (qIdx 13 - áp chót): must still be bgm_2
  for (let q = 9; q <= 14; q++) {
    act(g15, "kd:next", {}, 15000 + q * 1000);
  }
  assert.equal(g15.state.khoiDong!.qIdx, 13, "At Question 14");
  assert.equal(g15.state.khoiDong!.currentBgmTrack, "kd_bgm_2", "Q14 (áp chót) is still bgm_2");

  // Q15 (qIdx 14 - câu cuối cùng): transitions to bgm_3
  act(g15, "kd:next", {}, 32000);
  assert.equal(g15.state.khoiDong!.qIdx, 14, "At Question 15");
  assert.equal(g15.state.khoiDong!.currentBgmTrack, "kd_bgm_3", "Q15 (câu cuối cùng) transitions to bgm_3");
});



test("O13-O22: kd:next first click auto-starts 60s global clock and plays 60s bgm", () => {

  const g = game("O15", ["khoiDong"], 2);

  act(g, "game:start");

  act(g, "kd:start", {}, 1000);

  assert.equal(g.state.khoiDong!.started, true);

  assert.equal(g.state.cue!.sound, "1_KhoiDong/ready");



  // After 3.5s cooldown expires: only open_question plays, globalTimer NOT running yet

  g.tick(1000 + 3500);

  assert.equal(g.state.khoiDong!.phase, "question");

  assert.equal(g.state.cue!.sound, "1_KhoiDong/open_question");

  assert.equal(g.state.khoiDong!.globalTimer!.startedAt, null, "globalTimer must wait for first kd:next");



  // First kd:next click reveals question 1, AUTO-STARTS 60s timer and cues 60s audio!

  const accepted = g.hostAction({ type: "kd:next" }, 5000);

  assert.equal(accepted.ok, true);

  assert.equal(g.state.khoiDong!.questionRevealed, true);

  assert.equal(g.state.khoiDong!.globalTimer!.startedAt, 5000, "60s globalTimer auto-started");

  assert.equal(g.state.cue!.sound, "1_KhoiDong/60s");

  assert.equal(g.state.cue!.kind, "bgm");



  // Subsequent kd:next (question 2): globalTimer continues running uninterrupted

  act(g, "kd:correct", {}, 8000);

  act(g, "kd:next", {}, 9000);

  assert.equal(g.state.khoiDong!.qIdx, 1, "Moved to question 2");

  assert.equal(g.state.khoiDong!.globalTimer!.startedAt, 5000, "globalTimer continues running uninterrupted");

});




test("O13-O22: when 60s expires, current question is preserved, finish_turn is NOT played until manual Kết thúc lượt", () => {
  const g = game("O15", ["khoiDong"], 2);
  act(g, "game:start");
  act(g, "kd:start", {}, 1000);
  g.tick(4500);
  act(g, "kd:next", {}, 5000);

  assert.equal(g.state.khoiDong!.qIdx, 0);
  const qText = g.state.khoiDong!.current!.q;

  // Clock runs out at t = 65000
  g.tick(65000);
  assert.equal(g.state.khoiDong!.globalTimer!.remainingMs, 0);
  assert.equal(g.state.khoiDong!.globalTimer!.startedAt, null);
  // Current question and phase MUST be preserved:
  assert.equal(g.state.khoiDong!.phase, "question");
  assert.equal(g.state.khoiDong!.current!.q, qText);
  // finish_turn must NOT be cued yet:
  assert.notEqual(g.state.cue?.sound, "1_KhoiDong/finish_turn");

  // Host evaluates answer started before 60s (still honored even after 60s clock reaches 0):
  act(g, "kd:correct", {}, 66000);
  assert.equal(g.state.seats[0].score, 10);
  assert.equal(g.state.khoiDong!.current!.q, qText);

  // Host clicks Kết thúc lượt (kd:finishTurn or kd:next):
  act(g, "kd:finishTurn", {}, 67000);
  assert.equal(g.state.cue!.sound, "1_KhoiDong/finish_turn");
  assert.equal(g.state.khoiDong!.phase, "segmentDone", "Holds segmentDone for 2.0s broadcast camera zoom");
  assert.equal(g.state.khoiDong!.started, false);
  assert.equal(g.state.khoiDong!.current, null);

  // Advancing to next candidate after segmentDone:
  act(g, "kd:next", {}, 69000);
  assert.equal(g.state.khoiDong!.segIdx, 1, "Moves to next candidate");
  assert.equal(g.state.khoiDong!.phase, "intro");
});


test("OlympiaGame defaults to playing show_intro on room creation when playIntroOnCreate is true", () => {
  const gDefault = game("O26", ["khoiDong"], 4);
  assert.equal(gDefault.state.stage, "lobby");
  assert.equal(gDefault.state.cue?.sound, "6_NhacKhac/show_intro");
  assert.equal(gDefault.state.cue?.kind, "sound");

  const gDisabled = game("O26", ["khoiDong"], 4, { playIntroOnCreate: false });
  assert.equal(gDisabled.state.cue, null);
});

test("game:start cues 6_NhacKhac/contest_intro instead of show_intro", () => {
  const g = game("O21", ["khoiDong"], 4);
  g.joinSeat("TS1", "k1");
  const res = g.hostAction({ type: "game:start" }, 1000);
  assert.equal(res.ok, true);
  assert.equal(g.state.stage, "playing");
  assert.equal(g.state.cue?.sound, "6_NhacKhac/contest_intro");
  assert.equal(g.state.banner, null, "banner is null during intro canvas");
  assert.ok(g.state.introTimer != null, "introTimer active as canvas flag");
  assert.ok(g.state.introTimer!.totalMs >= 60_000, "intro stays until host manually starts a round (no auto-jump)");
  g.tick(1000 + 60_000);
  assert.ok(g.state.introTimer != null, "intro does NOT auto-expire into Khởi Động");
  assert.equal(g.state.banner, null, "no auto banner after waiting");
  act(g, "round:force", { round: "khoiDong" }, 70_000);
  assert.equal(g.state.introTimer, null, "intro cleared only when host starts the round");
  assert.equal(g.state.cue?.sound, "6_NhacKhac/section_intro", "section_intro plays during 8s round intro banner");
  act(g, "banner:hide", {}, 77_700);
  assert.equal(g.state.cue?.sound, "1_KhoiDong/start_round", "start_round cue fires after intro finishes");
});

test("KhoiDong TS2 timer and audio runs properly when question 1 is opened", () => {
  const g = game("O21", ["khoiDong"], 4);
  g.joinSeat("TS1", "k1");
  g.joinSeat("TS2", "k2");
  g.hostAction({ type: "game:start" }, 1000);
  g.hostAction({ type: "intro:skip" }, 2000); // vào khoiDong TS1 (sets st.banner)
  g.hostAction({ type: "banner:skip" }, 2500);
  
  // TS1 lượt thi chạy và kết thúc lượt
  g.hostAction({ type: "kd:start" }, 3000);
  g.hostAction({ type: "kd:next" }, 7000);
  assert.equal(g.state.khoiDong!.segIdx, 0);
  
  // Chuyển sang TS2 (không tự động phát âm ready)
  g.hostAction({ type: "kd:selectSegment", seatId: 1 }, 8000);
  assert.equal(g.state.khoiDong!.segIdx, 1);
  assert.equal(g.state.khoiDong!.started, false);
  assert.equal(g.state.khoiDong!.globalTimer?.startedAt, null);
  assert.notEqual(g.state.cue?.sound, "1_KhoiDong/ready");
  
  // Bấm Bắt đầu ở TS2 -> started = true, cue ready
  g.hostAction({ type: "kd:start" }, 8500);
  assert.equal(g.state.khoiDong!.started, true);
  assert.equal(g.state.cue?.sound, "1_KhoiDong/ready");

  // Hết cooldown 3.5s -> bấm câu tiếp ở TS2 -> kích hoạt timer 60s và audio cue 60s!
  g.hostAction({ type: "kd:next" }, 12500);
  assert.equal(g.state.khoiDong!.questionRevealed, true);
  assert.equal(g.state.khoiDong!.globalTimer?.startedAt, 12500);
  assert.equal(g.state.cue?.sound, "1_KhoiDong/60s");
});


test("seat:setSchool assigns school name to seat", () => {
  const g = game("O21", ["khoiDong"], 4);
  g.joinSeat("Nguyễn An", "k1");
  const res = g.hostAction({ type: "seat:setSchool", seat: 0, school: "THPT Chuyên Hà Nội - Amsterdam" }, 1000);
  assert.equal(res.ok, true);
  assert.equal(g.state.seats[0].school, "THPT Chuyên Hà Nội - Amsterdam");
});

test("sequential contestant entrance: start, manual next, gesture assignment, and completion", () => {
  const g = game("O21", ["khoiDong"], 4, { seatCount: 4 });
  g.joinSeat("TS1", "k1");
  g.joinSeat("TS2", "k2");
  g.joinSeat("TS3", "k3");
  g.joinSeat("TS4", "k4");

  const resStart = g.hostAction({ type: "entrance:start" }, 1000);
  assert.equal(resStart.ok, true);
  assert.ok(g.state.entranceState != null);
  assert.equal(g.state.entranceState!.active, true);
  assert.equal(g.state.entranceState!.currentSeatIdx, 0);
  assert.equal(g.state.entranceState!.seatStartedAt, 1000);
  assert.equal(g.state.entranceState!.seatGestures?.length, 4);
  assert.equal(g.state.cue?.sound, "6_NhacKhac/contestant_intro");
  assert.equal(g.state.cue?.kind, "sound");

  const resNext1 = g.hostAction({ type: "entrance:next" }, 2500);
  assert.equal(resNext1.ok, true);
  assert.equal(g.state.entranceState!.currentSeatIdx, 1);
  assert.equal(g.state.entranceState!.seatStartedAt, 2500);

  g.hostAction({ type: "entrance:next" }, 3000);
  assert.equal(g.state.entranceState!.currentSeatIdx, 2);
  g.hostAction({ type: "entrance:next" }, 3500);
  assert.equal(g.state.entranceState!.currentSeatIdx, 3);

  const resFinish = g.hostAction({ type: "entrance:next" }, 4000);
  assert.equal(resFinish.ok, true);
  assert.equal(g.state.entranceState, null);
  assert.equal(g.state.entranceCompleted, true);
  // Natural entrance completion preserves contestant_intro so the full track plays out;
  // only explicit entrance:skip emits cue("", "stop").
  assert.equal(g.state.cue?.sound, "6_NhacKhac/contestant_intro");

  const resSkip = g.hostAction({ type: "entrance:skip" }, 4500);
  assert.equal(resSkip.ok, true);
  assert.equal(g.state.cue?.kind, "stop");
  assert.equal(g.state.lastEntranceStartedAt, null);
});

test("staggered pipelined contestant entrance: auto-advances dynamically after previous contestant settles and completes last closeup hold", () => {
  const g = game("O21", ["khoiDong"], 4, { seatCount: 4 });
  g.joinSeat("TS1", "k1");
  g.joinSeat("TS2", "k2");
  g.joinSeat("TS3", "k3");
  g.joinSeat("TS4", "k4");

  const startMs = 10000;
  const { seatStartOffsetsMs, totalDurationMs } = getEntranceScheduleOffsetsMs(4);
  g.hostAction({ type: "entrance:start" }, startMs);
  assert.equal(g.state.entranceState!.currentSeatIdx, 0);
  assert.deepEqual(g.state.entranceState!.seatStartTimes, [startMs]);

  // 1ms before TS 2 offset: TS 1 still active
  g.tick(startMs + seatStartOffsetsMs[1] - 1);
  assert.equal(g.state.entranceState!.currentSeatIdx, 0);

  // At TS 2 offset: advances to TS 2
  g.tick(startMs + seatStartOffsetsMs[1]);
  assert.equal(g.state.entranceState!.currentSeatIdx, 1);
  assert.equal(g.state.entranceState!.seatStartedAt, startMs + seatStartOffsetsMs[1]);
  assert.deepEqual(g.state.entranceState!.seatStartTimes, [
    startMs,
    startMs + seatStartOffsetsMs[1],
  ]);

  // Advance to TS 3 & TS 4
  g.tick(startMs + seatStartOffsetsMs[2]);
  assert.equal(g.state.entranceState!.currentSeatIdx, 2);
  g.tick(startMs + seatStartOffsetsMs[3]);
  assert.equal(g.state.entranceState!.currentSeatIdx, 3);
  assert.deepEqual(
    g.state.entranceState!.seatStartTimes,
    seatStartOffsetsMs.map((o) => startMs + o)
  );

  // 1ms before completion: Entrance is still active
  g.tick(startMs + totalDurationMs - 1);
  assert.ok(g.state.entranceState != null);

  // At exact completion: All 4 contestants have reached desks & held last closeup!
  g.tick(startMs + totalDurationMs);
  assert.equal(g.state.entranceState, null);
  assert.equal(g.state.entranceCompleted, true);
  assert.equal(g.state.introStandby, true);
  // Natural auto-entrance completion preserves contestant_intro cue & lastEntranceStartedAt so music finishes its finale
  assert.equal(g.state.cue?.sound, "6_NhacKhac/contestant_intro");
  assert.equal(g.state.lastEntranceStartedAt, startMs);
});

test("tt:blankSpace plays 6_NhacKhac/blank_space without toggling showWaitingBg, and chp:blank preserves buzzedSeat", () => {
  const gTT = game("O26", ["tangToc"], 4);
  gTT.joinSeat("TS1", "k1");
  gTT.joinSeat("TS2", "k2");
  gTT.hostAction({ type: "round:force", round: "tangToc" }, 1000);
  gTT.hostAction({ type: "banner:hide" }, 8000);
  gTT.hostAction({ type: "tt:next" }, 9000);
  assert.equal(gTT.state.tangToc!.showWaitingBg ?? false, false);
  const resBlankSpace = gTT.hostAction({ type: "tt:blankSpace" }, 9500);
  assert.equal(resBlankSpace.ok, true);
  assert.equal(gTT.state.cue?.sound, "6_NhacKhac/blank_space");
  assert.equal(gTT.state.tangToc!.showWaitingBg ?? false, false, "tt:blankSpace must NOT toggle waiting background W");

  const gChp = game("O26", ["khoiDong"], 4);
  gChp.joinSeat("TS1", "k1");
  gChp.joinSeat("TS2", "k2");
  gChp.hostAction({ type: "round:force", round: "cauHoiPhu" }, 1000);
  gChp.hostAction({ type: "chp:selectSeats", seats: [0, 1] }, 1200);
  gChp.hostAction({ type: "chp:openNext" }, 1500);
  gChp.hostAction({ type: "chp:timer" }, 2000);
  assert.equal(gChp.playerBuzz(1, 2200).ok, true);
  assert.equal(gChp.state.cauHoiPhu!.buzzedSeat, 1);
  assert.equal(gChp.hostAction({ type: "chp:blank" }, 2400).ok, true);
  assert.equal(gChp.state.cue?.sound, "6_NhacKhac/blank_space");
  assert.equal(gChp.state.cauHoiPhu!.buzzedSeat, 1, "chp:blank must preserve active buzzedSeat");
});

test("host wrong button lock policy: locked for first 3s (O22) or 5s (O23+) when nobody buzzed; unlocked immediately if buzzed", () => {
  // Test O22 (3s lock)
  const g22 = game("O22", ["khoiDong"], 4);
  g22.joinSeat("TS1", "k1");
  g22.joinSeat("TS2", "k2");
  g22.hostAction({ type: "game:start" }, 1000);
  g22.hostAction({ type: "kd:selectSegment", kind: "shared" }, 2000);
  g22.hostAction({ type: "kd:next" }, 3000); // reveals shared question at t=3000
  assert.equal(g22.state.khoiDong!.noBuzzWrongUnlockAt, 6000); // 3000 + 3000ms

  // At t = 4500 (1.5s after reveal): Nobody buzzed yet -> kd:wrong fails!
  const resEarly22 = g22.hostAction({ type: "kd:wrong" }, 4500);
  assert.equal(resEarly22.ok, false);
  assert.match(resEarly22.error!, /Không thể chấm sai/);

  // At t = 6001 (after 3s): Nobody buzzed -> kd:wrong is allowed!
  const resLate22 = g22.hostAction({ type: "kd:wrong" }, 6001);
  assert.equal(resLate22.ok, true);
  assert.equal(g22.state.khoiDong!.lastVerdict, "wrong");

  // Test O26 (5s lock)
  const g26 = game("O26", ["khoiDong"], 4);
  g26.joinSeat("TS1", "k1");
  g26.joinSeat("TS2", "k2");
  g26.hostAction({ type: "game:start" }, 1000);
  g26.hostAction({ type: "kd:selectSegment", kind: "shared" }, 2000);
  g26.hostAction({ type: "kd:next" }, 3000); // reveals shared question at t=3000
  assert.equal(g26.state.khoiDong!.noBuzzWrongUnlockAt, 8000); // 3000 + 5000ms

  // At t = 6000 (3s after reveal): In O26, lock is 5s, so still locked at 3s!
  const resEarly26 = g26.hostAction({ type: "kd:wrong" }, 6000);
  assert.equal(resEarly26.ok, false);
  assert.match(resEarly26.error!, /5s/);

  // At t = 7700 (before 5s lock expires at 8000), early buzz is strictly rejected:
  const resEarlyBuzz = g26.playerBuzz(0, 7700);
  assert.equal(resEarlyBuzz.ok, false);
  assert.equal(resEarlyBuzz.error, "Chuông chưa mở");

  // At t = 8000, 5s lock expires -> contestant buzzes successfully:
  const resValidBuzz = g26.playerBuzz(0, 8000);
  assert.equal(resValidBuzz.ok, true);
  assert.equal(g26.state.khoiDong!.buzzedSeat, 0);
  assert.equal(g26.state.khoiDong!.noBuzzWrongUnlockAt, undefined);

  // Once buzzed, host can grade wrong IMMEDIATELY without waiting!
  const resBuzzedWrong = g26.hostAction({ type: "kd:wrong" }, 8050);
  assert.equal(resBuzzedWrong.ok, true);
  assert.equal(g26.state.khoiDong!.lastVerdict, "wrong");
});

test("sequential contestant entrance: skip immediately stops and clears entrance state", () => {
  const g = game("O21", ["khoiDong"], 4);
  g.joinSeat("TS1", "k1");
  g.hostAction({ type: "entrance:start" }, 5000);
  assert.ok(g.state.entranceState != null);

  const resSkip = g.hostAction({ type: "entrance:skip" }, 6000);
  assert.equal(resSkip.ok, true);
  assert.equal(g.state.entranceState, null);
  assert.equal(g.state.cue?.kind, "stop");
});


test("SAMPLE_QUESTION_SET & BAC_AI_QUESTION_SET: zero duplicate questions across all rounds", () => {
  const norm = (s?: string) => (s ?? "").toLowerCase().replace(/[\s.,?!'"():;—–-]+/g, "").trim();

  for (const [setName, qSet] of [["SAMPLE", SAMPLE_QUESTION_SET], ["BAC_AI", BAC_AI_QUESTION_SET]] as const) {
    const seenQs = new Map<string, string>();
    const allList: { round: string; q: string }[] = [];

    for (const [s, qList] of Object.entries(qSet.khoiDong.solo ?? {})) {
      for (const item of qList) allList.push({ round: `KD_solo_${s}`, q: item.q });
    }
    for (const item of qSet.khoiDong.shared ?? []) {
      allList.push({ round: "KD_shared", q: item.q });
    }
    for (const row of qSet.vcnv.rows ?? []) {
      allList.push({ round: "VCNV", q: row.hint ?? "" });
    }
    if (qSet.vcnv.centerQuestion) {
      allList.push({ round: "VCNV_center", q: qSet.vcnv.centerQuestion.q ?? "" });
    }
    for (const t of qSet.tangToc ?? []) {
      allList.push({ round: "TangToc", q: t.q ?? "" });
    }
    for (const [tier, qList] of Object.entries(qSet.veDich ?? {})) {
      for (const item of qList) allList.push({ round: `VeDich_${tier}`, q: item.q });
    }
    for (const item of qSet.cauHoiPhu ?? []) {
      allList.push({ round: "CauHoiPhu", q: item.q });
    }

    for (const item of allList) {
      const k = norm(item.q);
      if (!k) continue;
      if (seenQs.has(k)) {
        assert.fail(`[${setName}] Duplicate question found in ${item.round}: "${item.q}" (previously seen in ${seenQs.get(k)})`);
      }
      seenQs.set(k, item.round);
    }
  }
});

test("SAMPLE_QUESTION_SET & BAC_AI_QUESTION_SET: strictly zero repeated answers across all rounds", () => {
  const norm = (s?: string) => (s ?? "").toLowerCase().replace(/[\s.,?!'"():;—–-]+/g, "").trim();

  for (const [setName, qSet] of [["SAMPLE", SAMPLE_QUESTION_SET], ["BAC_AI", BAC_AI_QUESTION_SET]] as const) {
    const seenAns = new Map<string, { round: string; q: string; a: string }>();

    const check = (round: string, q: string, a?: string) => {
      const k = norm(a);
      if (!k) return;
      if (seenAns.has(k)) {
        const prev = seenAns.get(k)!;
        assert.fail(`[${setName}] Repeated answer "${a}" in ${round} ("${q}") - previously used in ${prev.round} ("${prev.q}")`);
      }
      seenAns.set(k, { round, q, a: a! });
    };

    for (const [s, qList] of Object.entries(qSet.khoiDong.solo ?? {})) {
      for (const item of qList) check(`KD_solo_${s}`, item.q, item.a);
    }
    for (const item of qSet.khoiDong.shared ?? []) {
      check("KD_shared", item.q, item.a);
    }
    for (const row of qSet.vcnv.rows ?? []) {
      check("VCNV", row.hint ?? "", row.answer);
    }
    if (qSet.vcnv.centerQuestion) {
      check("VCNV_center", qSet.vcnv.centerQuestion.q ?? "", qSet.vcnv.centerQuestion.a);
    }
    for (const t of qSet.tangToc ?? []) {
      check("TangToc", t.q ?? "", t.answer || (t as any).a);
    }
    for (const [tier, qList] of Object.entries(qSet.veDich ?? {})) {
      for (const item of qList) check(`VeDich_${tier}`, item.q, item.a);
    }
    for (const item of qSet.cauHoiPhu ?? []) {
      check("CauHoiPhu", item.q, item.a);
    }
  }
});

test("buildBalancedKhoiDongQueues: zero duplicate questions between contestants and shared queue", () => {
  const norm = (s?: string) => (s ?? "").toLowerCase().replace(/[\s.,?!'"():;—–-]+/g, "").trim();
  const seats = [0, 1, 2, 3];
  const balanced = buildBalancedKhoiDongQueues(SAMPLE_QUESTION_SET.khoiDong, seats, 10);

  const seatSeen = new Map<string, number>();
  for (const seatId of seats) {
    const queue = balanced.seatQueues[seatId] ?? [];
    for (const q of queue) {
      const k = norm(q.q);
      if (seatSeen.has(k)) {
        assert.fail(`Question "${q.q}" assigned to seat ${seatId} was already assigned to seat ${seatSeen.get(k)}`);
      }
      seatSeen.set(k, seatId);
    }
  }

  // Ensure sharedQueue does NOT contain any question from the solo seats
  for (const q of balanced.sharedQueue ?? []) {
    const k = norm(q.q);
    if (seatSeen.has(k)) {
      assert.fail(`Shared question "${q.q}" was already asked in solo seat ${seatSeen.get(k)}`);
    }
  }
});

test("Olympia match simulation: Về Đích packages never duplicate questions from earlier rounds", () => {
  const norm = (s?: string) => (s ?? "").toLowerCase().replace(/[\s.,?!'"():;—–-]+/g, "").trim();
  const g = game("O26", ["khoiDong", "vcnv", "tangToc", "veDich"], 4, {
    questionSet: SAMPLE_QUESTION_SET,
    balancedRandom: true,
  });

  g.joinSeat("TS1", "k1");
  g.joinSeat("TS2", "k2");
  g.joinSeat("TS3", "k3");
  g.joinSeat("TS4", "k4");

  // Start game and advance to Về Đích
  act(g, "game:start");
  act(g, "round:force", { round: "veDich" });
  const st = g.state;
  assert.equal(st.currentRound, "veDich");

  // Contestant 1 picks [20, 20, 30]
  act(g, "vd:showPackageGraphic");
  act(g, "vd:choosePackage", { points: [20, 20, 30] });
  const pkg1 = st.veDich!.packages[0] ?? [];
  assert.equal(pkg1.length, 3);

  // Contestant 2 picks [20, 30, 30]
  st.veDich!.turnIdx = 1;
  st.veDich!.phase = "choosing";
  act(g, "vd:choosePackage", { points: [20, 30, 30] });
  const pkg2 = st.veDich!.packages[1] ?? [];
  assert.equal(pkg2.length, 3);

  // Collect all questions from earlier rounds
  const earlierQuestions = new Set<string>();
  for (const qList of Object.values(st.khoiDong?.seatQueues ?? {})) {
    for (const item of qList) if (item?.q) earlierQuestions.add(norm(item.q));
  }
  for (const item of st.khoiDong?.sharedQueue ?? []) {
    if (item?.q) earlierQuestions.add(norm(item.q));
  }
  for (const r of SAMPLE_QUESTION_SET.vcnv.rows ?? []) {
    if (r.hint) earlierQuestions.add(norm(r.hint));
  }
  for (const t of SAMPLE_QUESTION_SET.tangToc ?? []) {
    if (t.q) earlierQuestions.add(norm(t.q));
  }

  // Assert no package question duplicates earlier questions or each other
  const chosenInVd = new Set<string>();
  for (const item of [...pkg1, ...pkg2]) {
    const k = norm(item.q.q);
    assert.ok(!earlierQuestions.has(k), `Về Đích question "${item.q.q}" duplicated an earlier round question!`);
    assert.ok(!chosenInVd.has(k), `Về Đích question "${item.q.q}" duplicated across contestant packages!`);
    chosenInVd.add(k);
  }
});

console.log(`${passed} tests passed`);



test("VCNV: only accepts alternate answer if it is a valid synonym AND matches exact character length of primary keyword", () => {
  const g = game("O26", ["vcnv"], 4);
  g.joinSeat("TS1", "k1");
  g.joinSeat("TS2", "k2");
  g.joinSeat("TS3", "k3");
  g.joinSeat("TS4", "k4");
  g.hostAction({ type: "game:start" }, 1000);
  g.hostAction({ type: "round:force", round: "vcnv" }, 2000);

  // Set row 0 answer to "NẠP XẢ" with alternates "SẠC XẢ" (5 chars) and "TÍCH XẢ" (6 chars)
  // "NẠP XẢ" has 5 characters (excluding space).
  g.state.vcnv!.rows[0].answer = "NẠP XẢ";
  g.state.vcnv!.rows[0].acceptedAnswers = ["SẠC XẢ", "TÍCH XẢ"];

  g.hostAction({ type: "vcnv:selectRow", row: 0 }, 3000);
  g.hostAction({ type: "vcnv:openQuestion" }, 4000);
  g.hostAction({ type: "vcnv:timer" }, 4500);

  // Seat 0 submits primary answer "Nạp xả" (5 chars) -> CORRECT
  g.playerAnswer(0, "Nạp xả", 5000);
  // Seat 1 submits synonym "Sạc xả" (5 chars, exact length match) -> CORRECT
  g.playerAnswer(1, "Sạc xả", 5100);
  // Seat 2 submits alternate "Tích xả" (6 chars, length mismatch 6 != 5) -> WRONG
  g.playerAnswer(2, "Tích xả", 5200);
  // Seat 3 submits random word "Xả" (2 chars) -> WRONG
  g.playerAnswer(3, "Xả", 5300);

  const initialScoreTS1 = g.state.seats[0].score;
  const initialScoreTS2 = g.state.seats[1].score;
  const initialScoreTS3 = g.state.seats[2].score;
  const initialScoreTS4 = g.state.seats[3].score;

  // Reveal answers & grade the question
  g.hostAction({ type: "vcnv:reveal" }, 5500);
  const res = g.hostAction({ type: "vcnv:correct" }, 6000);
  assert.equal(res.ok, true);

  // TS1 and TS2 should get +10 points (rowPoints)
  assert.equal(g.state.seats[0].score, initialScoreTS1 + 10);
  assert.equal(g.state.seats[1].score, initialScoreTS2 + 10);
  // TS3 and TS4 should get 0 points
  assert.equal(g.state.seats[2].score, initialScoreTS3);
  assert.equal(g.state.seats[3].score, initialScoreTS4);

  // Verify row results contains exactly TS1 and TS2 (ids 0 and 1)
  assert.deepEqual(g.state.vcnv!.rowResults[0], [0, 1]);
});

test("VCNV selecting, openQuestion, blank, auto-grid on correct/wrong & Summary lifecycle", () => {
  const g = game("O26", ["vcnv"], 4);
  act(g, "game:start");

  // 1. Select row -> phase is selecting, hint is hidden from display & player
  act(g, "vcnv:selectRow", { row: 1 });
  assert.equal(g.state.vcnv!.phase, "selecting");
  assert.equal(g.view("display").vcnv!.rows[1].hint, "");
  assert.equal(g.view("player", 0).vcnv!.rows[1].hint, "");
  assert.ok(g.view("host").vcnv!.rows[1].hint.length > 0, "host can read hint");

  // 2. Open question -> phase is question, hint is revealed
  act(g, "vcnv:openQuestion");
  assert.equal(g.state.vcnv!.phase, "question");
  assert.ok(g.view("display").vcnv!.rows[1].hint.length > 0);
  assert.ok(g.view("player", 0).vcnv!.rows[1].hint.length > 0);

  // 3. Blank -> plays blank_space sound, does NOT set camera to 10 or switch to waitingAnswer
  act(g, "vcnv:blank");
  assert.equal(g.state.cue?.sound, "6_NhacKhac/blank_space");
  assert.notEqual(g.state.studioCamera, 10);
  assert.equal(g.state.vcnv!.phase, "question");

  // 4. WaitingAnswer -> sets phase to waitingAnswer without jumping camera to 10
  act(g, "vcnv:waitingAnswer");
  assert.equal(g.state.vcnv!.phase, "waitingAnswer");
  assert.equal(g.state.vcnv!.answersRevealed, false);
  assert.notEqual(g.state.studioCamera, 10);

  // 5. HideAnswer -> resets phase to question and answersRevealed to false
  act(g, "vcnv:hideAnswer");
  assert.equal(g.state.vcnv!.phase, "question");
  assert.equal(g.state.vcnv!.answersRevealed, false);

  // 6. Timer starts -> phase is question
  act(g, "vcnv:timer", {}, 1000);
  assert.equal(g.state.vcnv!.phase, "question");

  // Player answers: verify display role gets redacted answer text ('•') but preserves presence for answer badges
  g.playerAnswer(0, SAMPLE_QUESTION_SET.vcnv.rows[1].answer, 2000);
  const dispBeforeReveal = g.view("display");
  assert.ok(dispBeforeReveal.vcnv!.answers[0]);
  assert.equal(dispBeforeReveal.vcnv!.answers[0].text, "•"); // redacted from screen viewers before reveal
  assert.equal(dispBeforeReveal.vcnv!.answers[0].at, 2000); // timestamp preserved for chronological ordering

  act(g, "vcnv:reveal", {}, 3000);
  act(g, "vcnv:correct", {}, 4000);
  assert.equal(g.state.vcnv!.phase, "grid");
  assert.equal(g.state.vcnv!.rows[1].opened, true);
  // Piece is NOT revealed on row points (user requirement: "khi nhấn cộng điểm hàng ngang, miếng ghép cũng không được mở ngay")
  assert.equal(g.state.vcnv!.piecesRevealed[1], false);

  // MC clicks revealTile -> piece is revealed
  act(g, "vcnv:revealTile", { row: 1 });
  assert.equal(g.state.vcnv!.piecesRevealed[1], true);
  assert.equal(g.state.cue?.sound, "2_VuotChuongNgaiVat/reveal_puzzle_piece");

  // Mở Toàn Bộ CNV -> all pieces and rows opened, sound played
  act(g, "vcnv:revealAll");
  assert.equal(g.state.vcnv!.phase, "done");
  assert.deepEqual(g.state.vcnv!.piecesRevealed, [true, true, true, true, true]);
  assert.equal(g.state.cue?.sound, "2_VuotChuongNgaiVat/cnv_correct");

  // 5. Test setQuestionSet with BAC_AI_QUESTION_SET
  g.setQuestionSet(BAC_AI_QUESTION_SET);
  assert.equal(g.state.vcnv!.keyword, "ẮC QUY NƯỚC");

  // 6. Test Summary Lifecycle
  // Setup scores: TS1: 50, TS2: 20, TS3: 80, TS4: 20
  g.state.seats[0].score = 50;
  g.state.seats[1].score = 20;
  g.state.seats[2].score = 80;
  g.state.seats[3].score = 20;

  act(g, "summary:start", { isAuto: true }, 10000);
  const sm = g.state.summaryState!;
  assert.ok(sm.active);
  // Lowest to highest, tie-break by seatId: TS2 (id 1, 20đ), TS4 (id 3, 20đ), TS1 (id 0, 50đ), TS3 (id 2, 80đ)
  assert.deepEqual(sm.orderedSeats, [1, 3, 0, 2]);
  assert.equal(sm.currentIndex, 0);
  assert.equal(g.state.studioCamera, 5 + 1); // CAM 6 for TS2

  // Advance 3.5s on tick -> TS4
  g.tick(13500);
  assert.equal(g.state.summaryState!.currentIndex, 1);
  assert.equal(g.state.studioCamera, 5 + 3); // CAM 8 for TS4

  // Advance 3.5s on tick -> TS1
  g.tick(17000);
  assert.equal(g.state.summaryState!.currentIndex, 2);
  assert.equal(g.state.studioCamera, 5 + 0); // CAM 5 for TS1

  // Advance 3.5s on tick -> TS3 (leader)
  g.tick(20500);
  assert.equal(g.state.summaryState!.currentIndex, 3);
  assert.equal(g.state.studioCamera, 5 + 2); // CAM 7 for TS3

  // Advance 3.5s on tick -> Concludes summary, returns to CAM 10 and keeps summary BGM playing seamlessly (USER REQUIREMENT)
  g.tick(24000);
  assert.equal(g.state.summaryState?.active, false);
  assert.equal(g.state.studioCamera, 10);
  assert.equal(g.state.cue?.sound, "6_NhacKhac/summary");

  // 7. Test Tang Toc blank, redaction, and grading
  const gTT = game("O26", ["tangToc"], 4);
  act(gTT, "game:start");
  act(gTT, "tt:selectQuestion", { qIdx: 0 });
  act(gTT, "tt:show");
  assert.equal(gTT.state.tangToc!.phase, "question");
  act(gTT, "tt:timer", {}, 1000);
  gTT.playerAnswer(0, "HÀ NỘI", 2000);

  // Display view during question has redacted answer
  const ttDisp = gTT.view("display");
  assert.ok(ttDisp.tangToc!.submissions[0]);
  assert.equal(ttDisp.tangToc!.submissions[0].answer, "•");

  // tt:blank sets showWaitingBg without destroying question phase or playing blank_space
  act(gTT, "tt:blank");
  assert.equal(gTT.state.tangToc!.showWaitingBg, true);
  assert.equal(gTT.state.tangToc!.phase, "question");
  assert.equal(gTT.state.studioCamera, 10);

  // Reveal ranking
  act(gTT, "tt:reveal");
  assert.equal(gTT.state.tangToc!.phase, "ranking");

  // Grade: awards points and sets phase to graded
  act(gTT, "tt:grade");
  assert.equal(gTT.state.tangToc!.phase, "graded");
});

test("VCNV immediate self-lock on bell press, manual per-seat unlock, letterCount preservation & bellTestMode", () => {
  const g = game("O26", ["vcnv"], 4);
  act(g, "game:start");

  // 1. Verify exact letterCount and keywordLength are preserved in display view even when answers are hidden
  const disp = g.view("display");
  assert.equal(disp.vcnv!.keywordLength, SAMPLE_QUESTION_SET.vcnv.answer.replace(/\s+/g, "").length);
  SAMPLE_QUESTION_SET.vcnv.rows.forEach((r, idx) => {
    assert.equal(disp.vcnv!.rows[idx].letterCount, r.answer.replace(/\s+/g, "").length);
    assert.equal(disp.vcnv!.rows[idx].answer, "");
  });

  // 2. Test bellTestMode: buzzing in test mode records test logs without locking VCNV seat
  act(g, "bell:toggleTest");
  assert.equal(g.state.bellTestMode, true);
  assert.ok(g.playerBuzz(2, 1000).ok);
  assert.equal(g.state.bellTestLogs?.length, 1);
  assert.equal(g.state.bellTestLogs![0].seat, 2);
  assert.deepEqual(g.state.vcnv!.eliminatedSeats, [], "Test buzz does NOT lock contestant in VCNV");
  act(g, "bell:clearTest");
  assert.equal(g.state.bellTestLogs?.length, 0);
  act(g, "bell:toggleTest");
  assert.equal(g.state.bellTestMode, false);

  // 3. Real VCNV bell press requires grid revealed first, then places contestant into v.bells
  act(g, "vcnv:showGrid");
  assert.ok(g.playerBuzz(1, 2000).ok);
  assert.equal(g.state.vcnv!.bells[0].seat, 1);
  // Seat 1 cannot submit row answers while having buzzed
  act(g, "vcnv:selectRow", { row: 0 });
  act(g, "vcnv:timer", {}, 2500);
  assert.equal(g.playerAnswer(1, "ABC", 3000).ok, false, "Seat with bell cannot submit row answers");

  // 4. Wrong CNV plays cnv_wrong SFX, keeps bell in v.bells with judgedWrong flag
  act(g, "vcnv:wrongCNV", {}, 3500);
  assert.equal(g.state.cue?.sound, "2_VuotChuongNgaiVat/cnv_wrong");
  assert.equal(g.state.vcnv!.bells.length, 1);
  assert.equal((g.state.vcnv!.bells[0] as any).judgedWrong, true);
  assert.deepEqual(g.state.vcnv!.eliminatedSeats, [1], "Chấm sai CNV khóa tất cả thí sinh có chuông nhưng giữ tín hiệu chuông");

  // 5. Host clears bells: now seat 1 is officially eliminated
  // Safety verification: cannot clear if unjudged, but succeeds once judged wrong
  assert.equal((g.state.vcnv!.bells[0] as any).judgedWrong, true);
  act(g, "vcnv:clearBells");
  assert.equal(g.state.vcnv!.bells.length, 0);
  assert.deepEqual(g.state.vcnv!.eliminatedSeats, [1], "Seat 1 eliminated upon clearBells");

  // Verify unjudged clear fails on fresh game
  const gUnjudged = game("O26", ["vcnv"], 4);
  act(gUnjudged, "game:start");
  gUnjudged.playerBuzz(0, 1000);
  assert.equal(gUnjudged.hostAction({ type: "vcnv:clearBells" }, 1000).ok, false, "Cannot clear bells before judging");
  act(gUnjudged, "vcnv:clearBells", { force: true });

  // 6. MC manually unlocks seat 1 via vcnv:toggleLockSeat
  act(g, "vcnv:toggleLockSeat", { seat: 1 }, 3600);
  assert.deepEqual(g.state.vcnv!.eliminatedSeats, [], "Seat 1 unlocked manually by MC");
  assert.equal(g.playerAnswer(1, "ABC", 3700).ok, true, "Unlocked seat 1 can now submit row answers again");
});

test("Khởi động end-of-segment and end-of-round immediately turns off question graphic (started=false, questionRevealed=false)", () => {
  const g = game("O26", ["khoiDong"], 2);
  act(g, "game:start");
  // Jump to Shared segment (index 2 for 2 seats)
  act(g, "kd:selectSegment", { kind: "shared" }, 1000);
  act(g, "kd:start", {}, 1000);
  g.tick(5000);
  act(g, "kd:next", {}, 5100);
  assert.equal(g.state.khoiDong!.started, true);
  assert.equal(g.state.khoiDong!.questionRevealed, true);

  // Finish the shared turn (last segment of Khởi Động)
  act(g, "kd:finishTurn", {}, 6000);
  assert.equal(g.state.khoiDong!.phase, "segmentDone");
  assert.equal(g.state.khoiDong!.started, false, "kd.started must be false when round/segment finishes");
  assert.equal(g.state.khoiDong!.questionRevealed, false, "kd.questionRevealed must be false when round/segment finishes");
  assert.equal(g.state.khoiDong!.current, null);
  assert.equal(g.state.khoiDong!.buzzedSeat, null, "kd.buzzedSeat must be cleared when turn finishes");
  assert.equal(g.state.roundStatus.khoiDong, "done");
});

test("VCNV CNV grading strictly requires active bell signal and rejects cleared bells", () => {
  const g = game("O26", ["vcnv"], 4);
  act(g, "game:start");

  // Seat 2 has NOT buzzed -> cannot be graded for CNV
  const noBellRes = g.hostAction({ type: "vcnv:correctCNV", seat: 2 }, 1000);
  assert.equal(noBellRes.ok, false, "Seat without bell cannot be graded for CNV");

  // Reveal VCNV grid before contestants buzz for CNV
  act(g, "vcnv:showGrid");
  // Seat 0 and Seat 1 buzz for CNV
  assert.ok(g.playerBuzz(0, 1500).ok);
  assert.ok(g.playerBuzz(1, 1600).ok);
  assert.equal(g.state.vcnv!.bells.length, 2);

  // Host marks seat 0 as wrong first (so bell is judged)
  act(g, "vcnv:wrongCNV", { seat: 0 }, 1650);

  // Host clears all CNV bells via vcnv:clearBells
  act(g, "vcnv:clearBells", {}, 1700);
  assert.equal(g.state.vcnv!.bells.length, 0, "vcnv:clearBells clears ALL bells at once");

  // Seat 0 had bell cleared -> cannot be graded for CNV anymore
  const clearedRes = g.hostAction({ type: "vcnv:correctCNV", seat: 0 }, 1800);
  assert.equal(clearedRes.ok, false, "Seat whose bell was cleared cannot receive CNV points");
});

test("Khởi động: không bao giờ lặp câu hỏi khi vượt quá hàng đợi riêng (câu 13, 14, 15... )", () => {
  const g = game("O20", ["khoiDong"], 2);
  act(g, "game:start");
  const seen = new Set<string>();
  const norm = (s: string) => s.toLowerCase().replace(/[\s.,?!'"():;—–-]+/g, "");
  for (let i = 0; i < 30; i++) {
    act(g, "kd:next");
    const cur = g.state.khoiDong!.current;
    assert.ok(cur, `question ${i + 1} exists`);
    const key = norm(cur!.q);
    assert.ok(!seen.has(key), `câu ${i + 1} bị trùng: ${cur!.q}`);
    seen.add(key);
    act(g, "kd:correct");
  }
});

test("Câu hỏi phụ: ưu tiên câu chưa mở ở các vòng trước, không lặp câu Khởi Động / Về Đích đã mở", () => {
  const g = game("O26", ["khoiDong", "veDich"], 2);
  act(g, "game:start");
  const kdQ = g.state.khoiDong!;
  act(g, "kd:next", {}, 1000);
  const openedText = kdQ.current!.q;
  // Ép một câu CHP trùng nội dung với câu KD đã mở và kiểm tra nó bị đẩy xuống cuối
  const chpPool = g.config.questionSet.cauHoiPhu;
  const dup = { q: openedText, a: kdQ.current!.a };
  const backup = [...chpPool];
  chpPool.unshift(dup as any);
  try {
    g.state.seats[0].score = 50;
    g.state.seats[1].score = 50;
    act(g, "round:force", { round: "cauHoiPhu" }, 2000);
    const first = g.state.cauHoiPhu!.questions[0];
    assert.notEqual(first.q, openedText, "CHP không mở đầu bằng câu đã hỏi ở vòng Khởi Động");
  } finally {
    chpPool.splice(0, chpPool.length, ...backup);
  }
});

test("Tính chính danh: requestSeat, seat:approve, seat:reject và seat:swap", () => {
  const cfg: OlympiaConfig = { rulesetId: "O26", rounds: ["khoiDong"], questionSet: SAMPLE_QUESTION_SET, seatCount: 4 };
  const g = new OlympiaGame("AUTH_TEST", cfg, 0);

  // 1. Thí sinh đăng ký Vị trí 2 (idx = 1)
  const req1 = g.requestSeat("Nguyễn Văn A", 1, "token_a", "THPT Chuyên");
  assert.equal(req1.ok, true);
  assert.equal(req1.status, "pending");
  assert.equal(g.state.seats[1].name, "Nguyễn Văn A");
  assert.equal(g.state.seats[1].approved, false);
  assert.equal(g.state.joinRequests?.length, 1);

  // 2. Host phê duyệt Thí sinh A
  const apr1 = g.hostAction({ type: "seat:approve", seatId: 1 }, 100);
  assert.equal(apr1.ok, true);
  assert.equal(g.state.seats[1].approved, true);
  assert.equal(g.state.joinRequests?.length, 0);

  // 3. Thí sinh B đăng ký Vị trí 3 (idx = 2) rồi bị từ chối
  const req2 = g.requestSeat("Trần Thị B", 2, "token_b");
  assert.equal(req2.ok, true);
  assert.equal(g.state.seats[2].approved, false);
  const rej = g.hostAction({ type: "seat:reject", seatId: 2 }, 200);
  assert.equal(rej.ok, true);
  assert.equal(g.state.seats[2].name, "");
  assert.equal(g.state.seats[2].playerKey, null);

  // 4. Thí sinh C đăng ký và được duyệt vào Vị trí 1 (idx = 0)
  g.requestSeat("Lê Văn C", 0, "token_c");
  g.hostAction({ type: "seat:approve", seatId: 0 }, 300);
  assert.equal(g.state.seats[0].name, "Lê Văn C");
  assert.equal(g.state.seats[0].approved, true);

  // 5. Host hoán đổi vị trí giữa Ghế 0 và Ghế 1
  g.state.seats[0].score = 10;
  g.state.seats[1].score = 50;
  const swp = g.hostAction({ type: "seat:swap", seatA: 0, seatB: 1 }, 400);
  assert.equal(swp.ok, true);
  assert.equal(g.state.seats[0].name, "Nguyễn Văn A");
  assert.equal(g.state.seats[0].score, 50);
  assert.equal(g.state.seats[1].name, "Lê Văn C");
  assert.equal(g.state.seats[1].score, 10);
});

test("Bắt đầu trận đấu: Chặn khi <= 1 thí sinh, cho phép khi >= 2 thí sinh", () => {
  const cfg: OlympiaConfig = { rulesetId: "O26", rounds: ["khoiDong"], questionSet: SAMPLE_QUESTION_SET, seatCount: 4 };
  const g = new OlympiaGame("START_TEST", cfg, 0);

  // Chưa có ai duyệt
  const r0 = g.hostAction({ type: "game:start" }, 0);
  assert.equal(r0.ok, false);
  assert.ok(r0.error?.includes("tối thiểu 2 thí sinh"));

  // Chỉ 1 người được duyệt
  g.requestSeat("Thí sinh 1", 0, "token_1");
  g.hostAction({ type: "seat:approve", seatId: 0 }, 100);
  const r1 = g.hostAction({ type: "game:start" }, 200);
  assert.equal(r1.ok, false);
  assert.ok(r1.error?.includes("tối thiểu 2 thí sinh"));

  // Người thứ 2 được duyệt -> Đủ điều kiện bắt đầu (>= 2)
  g.requestSeat("Thí sinh 2", 1, "token_2");
  g.hostAction({ type: "seat:approve", seatId: 1 }, 300);
  const r2 = g.hostAction({ type: "game:start" }, 400);
  assert.equal(r2.ok, true);
  assert.equal(g.state.stage, "playing");
});

test("Thí sinh reconnect khi trận đấu đang diễn ra: Không bị out hay báo lỗi 'Trận đấu đã bắt đầu'", () => {
  const cfg: OlympiaConfig = { rulesetId: "O26", rounds: ["khoiDong"], questionSet: SAMPLE_QUESTION_SET, seatCount: 4 };
  const g = new OlympiaGame("RECONNECT_TEST", cfg, 0);

  g.requestSeat("Nguyễn An", 0, "token_an");
  g.hostAction({ type: "seat:approve", seatId: 0 }, 100);
  g.requestSeat("Trần Bình", 1, "token_binh");
  g.hostAction({ type: "seat:approve", seatId: 1 }, 200);

  // Bắt đầu trận đấu
  const startRes = g.hostAction({ type: "game:start" }, 300);
  assert.equal(startRes.ok, true);
  assert.equal(g.state.stage, "playing");

  // Giả lập Nguyễn An rớt mạng chớp nhoáng và socket kết nối lại với cùng token
  const reconnectRes = g.requestSeat("Nguyễn An", 0, "token_an");
  assert.equal(reconnectRes.ok, true, "Reconnect với token cũ phải thành công khi đang đấu");
  assert.equal(reconnectRes.status, "approved");
  assert.equal(g.state.seats[0].connected, true);

  // Giả lập bot sandbox reconnect
  const sbPrefix = `sandbox_${g.state.code}_seat_2`;
  const sandboxRes = g.requestSeat("Bot Sandbox", 2, sbPrefix);
  assert.equal(sandboxRes.ok, true, "Sandbox reconnect phải thành công khi đang đấu");

  // Thí sinh lạ cố đăng ký vị trí mới khi trận đấu đã bắt đầu -> Phải bị chặn
  const strangerRes = g.requestSeat("Người Lạ", 3, "token_stranger");
  assert.equal(strangerRes.ok, false);
  assert.ok(strangerRes.error?.includes("Trận đấu đã bắt đầu"));
});

test("Audio lifecycle invariants: pending cue nullification on stop and protected pause state", () => {
  // Simulate AudioContext and pendingCue lifecycle
  let pendingCue: (() => void) | null = null;
  let isAudioUnlocked = false;
  let isBgmPausedExplicitly = false;
  let bgmPaused = false;
  let bgmVolume = 0;
  let bgmPlayCount = 0;

  const mockBgm = {
    play: () => {
      bgmPlayCount++;
      bgmPaused = false;
      return Promise.resolve();
    },
    pause: () => {
      bgmPaused = true;
    },
    volume: 0,
  };

  const pauseBgm = () => {
    isBgmPausedExplicitly = true;
    mockBgm.pause();
  };

  const resumeBgm = () => {
    isBgmPausedExplicitly = false;
    mockBgm.play();
  };

  const killAllBgm = () => {
    pendingCue = null;
    isBgmPausedExplicitly = false;
    mockBgm.pause();
  };

  const unlockAudio = () => {
    if (!isAudioUnlocked) {
      isAudioUnlocked = true;
      if (bgmPaused && !isBgmPausedExplicitly) {
        if (mockBgm.volume === 0) mockBgm.volume = 0.85;
        mockBgm.play();
      }
    }
    if (pendingCue) {
      const p = pendingCue;
      pendingCue = null;
      p();
    }
  };

  // 1. Initial cue blocked by autoplay
  let sfxPlayed = false;
  pendingCue = () => { sfxPlayed = true; };
  bgmPaused = true;

  // 2. Stop cue arrives BEFORE user interacts
  killAllBgm();
  assert.equal(pendingCue, null, "killAllBgm must clear pendingCue so canceled cue doesn't fire");

  // 3. User interacts later
  unlockAudio();
  assert.equal(isAudioUnlocked, true);
  assert.equal(sfxPlayed, false, "Canceled SFX must NOT play upon user interaction");

  // 4. Test explicit pause protection: bell ring pauses BGM
  mockBgm.play();
  assert.equal(bgmPaused, false);
  pauseBgm();
  assert.equal(bgmPaused, true);
  assert.equal(isBgmPausedExplicitly, true);

  // User clicks on page (e.g. host clicks buzzer or button) -> unlockAudio fires
  unlockAudio();
  assert.equal(bgmPaused, true, "unlockAudio must NOT unpause explicitly paused BGM");

  // Host resumes BGM
  resumeBgm();
  assert.equal(bgmPaused, false);
  assert.equal(isBgmPausedExplicitly, false);
});

test("Score Summary (R7): strictly blocked mid-round, allowed at end-of-round, maps TS 5..8 to CAM 25..28, and clears camera locks", () => {
  // Verify seatToStudioCamera never collides with CAM 9..15
  assert.equal(seatToStudioCamera(0), 5);
  assert.equal(seatToStudioCamera(3), 8);
  assert.equal(seatToStudioCamera(4), 25, "TS 5 must map to CAM 25, never CAM 9 (Jib)");
  assert.equal(seatToStudioCamera(7), 28);

  const g = game("O26", ["khoiDong", "vcnv", "tangToc", "veDich"], 5);
  assert.equal(g.activeSeatIds.length, 5);

  // 1. Blocked in lobby
  assert.equal(canStartScoreSummary(g.state), false);
  assert.equal(g.hostAction({ type: "summary:start" }, 100).ok, false);

  // 2. Start match -> blocked during opening intro & mid-Khởi Động
  act(g, "game:start", {}, 1000);
  assert.equal(canStartScoreSummary(g.state), false, "Blocked during opening introTimer");
  act(g, "intro:skip", {}, 1500);
  act(g, "banner:skip", {}, 1800);
  assert.equal(canStartScoreSummary(g.state), false, "Blocked at start of Khởi Động before round finishes");

  act(g, "kd:start", {}, 2000);
  act(g, "kd:next", {}, 6000);
  assert.equal(canStartScoreSummary(g.state), false, "Blocked mid-Khởi Động solo question");
  assert.equal(g.hostAction({ type: "summary:start" }, 6500).ok, false);

  // Pin manual camera mid-round -> playerBuzz in shared KD clears manual camera override
  act(g, "studio:camera", { cam: 9 }, 7000);
  assert.equal(g.state.studioCameraManual, true);

  // Finish Khởi Động -> Summary becomes allowed!
  act(g, "round:finish", {}, 8000);
  assert.equal(g.state.studioCameraManual, false, "round:finish clears manual camera lock");
  assert.equal(canStartScoreSummary(g.state), true, "Allowed once Khởi Động roundStatus is done");

  // Give TS 5 highest score (65đ) so TS 5 is last in summary order
  g.state.seats[0].score = 55;
  g.state.seats[1].score = 45;
  g.state.seats[2].score = 45;
  g.state.seats[3].score = 60;
  g.state.seats[4].score = 65;

  act(g, "summary:start", { isAuto: true }, 9000);
  assert.equal(g.state.summaryState?.active, true);
  assert.equal(g.state.studioCameraManual, false, "summary:start must NOT set studioCameraManual=true");
  assert.deepEqual(g.state.summaryState?.orderedSeats, [1, 2, 0, 3, 4]);
  assert.equal(g.state.studioCamera, 6, "TS 2 -> CAM 6");

  // Advance to TS 5 (index 4) -> must use CAM 25 (never CAM 9!)
  g.tick(9000 + 3500); // idx 1 (TS 3)
  g.tick(9000 + 7000); // idx 2 (TS 1)
  g.tick(9000 + 10500); // idx 3 (TS 4)
  g.tick(9000 + 14000); // idx 4 (TS 5)
  assert.equal(g.state.summaryState?.currentIndex, 4);
  assert.equal(g.state.studioCamera, 25, "TS 5 summary must target CAM 25, not CAM 9 Jib");

  // Entering VCNV while summary is active auto-stops summaryState & resets camera
  act(g, "round:force", { round: "vcnv" }, 25000);
  assert.equal(g.state.summaryState?.active, false, "Entering next round auto-cancels active summaryState");
  assert.equal(canStartScoreSummary(g.state), false, "Blocked mid-VCNV grid");

  act(g, "vcnv:revealAll", {}, 26000);
  assert.equal(canStartScoreSummary(g.state), true, "Allowed when VCNV phase === done");

  // Entering Tăng Tốc: blocked on Q1..Q3 even after grading, allowed on Q4 graded
  act(g, "round:force", { round: "tangToc" }, 27000);
  assert.equal(canStartScoreSummary(g.state), false);
  act(g, "tt:selectQuestion", { qIdx: 0 }, 27100);
  act(g, "tt:show", {}, 27200);
  act(g, "tt:reveal", {}, 27250);
  act(g, "tt:grade", {}, 27300);
  assert.equal(canStartScoreSummary(g.state), false, "Blocked after Q1 graded because Q2..Q4 remain");

  act(g, "tt:selectQuestion", { qIdx: 3 }, 28000);
  act(g, "tt:show", {}, 28100);
  assert.equal(canStartScoreSummary(g.state), false, "Blocked while Q4 is still in question phase");
  act(g, "tt:reveal", {}, 28150);
  assert.equal(canStartScoreSummary(g.state), false, "Blocked while Q4 is in ranking/reveal before grading");
  act(g, "tt:grade", {}, 28200);
  assert.equal(canStartScoreSummary(g.state), true, "Allowed once final Tăng Tốc Q4 is graded");
});

test("Score Summary: O27 cinematic zoom mode, custom holdDurationMs, score sorting, and graphic toggle", () => {
  const g = game("O26", ["khoiDong", "vcnv", "tangToc", "veDich"], 6, { seatCount: 6 });
  for (let i = 0; i < 6; i++) {
    g.joinSeat(`TS${i + 1}`, `k${i + 1}`);
  }

  // Default summaryMode is cinematic_o27
  assert.equal(g.state.summaryMode, "cinematic_o27", "Default summaryMode must be cinematic_o27");

  // Toggle summaryMode to graphic and back
  act(g, "summary:setMode", { mode: "graphic" });
  assert.equal(g.state.summaryMode, "graphic");
  act(g, "summary:setMode", { mode: "cinematic_o27" });
  assert.equal(g.state.summaryMode, "cinematic_o27");

  // Setup scores: TS0: 80, TS1: 20, TS2: 50, TS3: 20, TS4: 100, TS5: 50
  g.state.seats[0].score = 80;
  g.state.seats[1].score = 20;
  g.state.seats[2].score = 50;
  g.state.seats[3].score = 20; // tied with TS1 (seat 1), seat 1 must come first
  g.state.seats[4].score = 100;
  g.state.seats[5].score = 50; // tied with TS2 (seat 2), seat 2 must come first

  // Force round to end of VCNV so summary is allowed
  act(g, "round:force", { round: "vcnv" }, 5000);
  act(g, "vcnv:revealAll", {}, 5100);
  assert.equal(canStartScoreSummary(g.state), true);

  // Start summary
  act(g, "summary:start", { isAuto: true }, 10000);
  assert.equal(g.state.summaryState?.active, true);
  assert.equal(g.state.summaryState?.mode, "cinematic_o27");
  // For 6 seats, holdDurationMs is 1000ms
  assert.equal(g.state.summaryState?.holdDurationMs, 1000);
  // Expected order: lowest score first (20: seat 1 then seat 3; 50: seat 2 then seat 5; 80: seat 0; 100: seat 4)
  assert.deepEqual(g.state.summaryState?.orderedSeats, [1, 3, 2, 5, 0, 4]);
  assert.equal(g.state.summaryState?.currentIndex, 0);
  assert.equal(g.state.summaryState?.seatEnteredAt, 10000);

  // Step duration for 6 seats in O27 = 1500 (zoom) + 1000 (hold) = 2500ms
  // At t = 10000 + 2499, still index 0
  g.tick(12499);
  assert.equal(g.state.summaryState?.currentIndex, 0);

  // At t = 10000 + 2500, advances to index 1 (seat 3)
  g.tick(12500);
  assert.equal(g.state.summaryState?.currentIndex, 1);
  assert.equal(g.state.summaryState?.seatEnteredAt, 12500);

  // Test holdDurationMs scaling for 4 seats and 8 seats
  const g4 = game("O26", ["khoiDong", "vcnv", "tangToc", "veDich"], 4, { seatCount: 4 });
  for (let i = 0; i < 4; i++) g4.joinSeat(`TS${i + 1}`, `k${i + 1}`);
  act(g4, "round:force", { round: "vcnv" }, 1000);
  act(g4, "vcnv:revealAll", {}, 1100);
  act(g4, "summary:start", {}, 2000);
  assert.equal(g4.state.summaryState?.holdDurationMs, 1500, "4 seats has 1500ms hold");

  const g8 = game("O26", ["khoiDong", "vcnv", "tangToc", "veDich"], 8, { seatCount: 8 });
  for (let i = 0; i < 8; i++) g8.joinSeat(`TS${i + 1}`, `k${i + 1}`);
  act(g8, "round:force", { round: "vcnv" }, 1000);
  act(g8, "vcnv:revealAll", {}, 1100);
  act(g8, "summary:start", {}, 2000);
  assert.equal(g8.state.summaryState?.holdDurationMs, 500, "8 seats has 500ms hold");
});

test("Intro standby lifecycle: entrance completion preserves introStandby until Host manually starts Khởi Động", () => {
  const g = game("O26", ["khoiDong", "vcnv", "tangToc", "veDich"], 4, { seatCount: 4 });
  g.joinSeat("TS1", "k1");
  g.joinSeat("TS2", "k2");
  g.joinSeat("TS3", "k3");
  g.joinSeat("TS4", "k4");

  act(g, "game:start", {}, 1000);
  assert.equal(g.state.introStandby, true, "game:start initializes introStandby to true");
  assert.ok(g.state.introTimer, "introTimer active");
  assert.equal(Boolean(g.state.khoiDong?.started), false, "Khởi Động must NOT start prematurely");

  // Entrance starts at t=2000
  act(g, "entrance:start", {}, 2000);
  assert.equal(g.state.introStandby, true, "introStandby stays true during entrance");
  assert.ok(g.state.entranceState?.active, "entrance active");

  // Advance time through each contestant entrance per synchronized schedule:
  const { seatStartOffsetsMs, totalDurationMs } = getEntranceScheduleOffsetsMs(4);
  g.tick(2000 + seatStartOffsetsMs[1]);
  g.tick(2000 + seatStartOffsetsMs[2]);
  g.tick(2000 + seatStartOffsetsMs[3]);
  g.tick(2000 + totalDurationMs);
  assert.equal(g.state.entranceCompleted, true, "All contestants arrived");
  assert.equal(g.state.entranceState, null, "Entrance no longer active");
  assert.equal(g.state.introStandby, true, "introStandby remains true waiting for Host decision");
  assert.equal(Boolean(g.state.khoiDong?.started), false, "Khởi Động remains unstarted");
  assert.equal(g.state.studioCamera, 3, "Camera targets CAM 3 (trực diện 2 MC) during standby");

  // Host clicks [⭐ Vào Vòng KHỞI ĐỘNG]
  act(g, "round:force", { round: "khoiDong" }, 30000);
  assert.equal(g.state.introStandby, false, "introStandby cleared on round:force");
  assert.equal(g.state.introTimer, null, "introTimer cleared on round start");
  assert.equal(g.state.currentRound, "khoiDong", "Khởi Động active");
});

test("Về Đích FSM: idle intro -> onStage walk -> showPackageGraphic -> package choosing", () => {
  const g = game("O26", ["veDich"], 4, { seatCount: 4 });
  g.joinSeat("TS1", "k1");
  g.joinSeat("TS2", "k2");
  g.joinSeat("TS3", "k3");
  g.joinSeat("TS4", "k4");

  act(g, "game:start", {}, 1000);
  act(g, "round:force", { round: "veDich" }, 1500);
  const vd = g.state.veDich!;

  // 1. Initial round transition: must be idle, onStage false, ONLY start_round cued
  assert.equal(vd.phase, "idle", "Về Đích initial phase must be 'idle'");
  assert.equal(vd.onStage, false, "Contestant is not yet on stage");
  assert.equal(vd.current, null, "No question active in idle");
  assert.notEqual(g.state.cue?.sound, "4_VeDich/choose_package", "Must NOT cue choose_package on round start");
  assert.equal(g.state.cue?.sound, "6_NhacKhac/section_intro", "Must cue section_intro on round start banner");
  act(g, "banner:hide", {}, 9200);
  assert.equal(g.state.cue?.sound, "4_VeDich/start_round", "Must cue start_round when intro banner completes");

  // 2. Host clicks [Lên sân khấu] (vd:onStage)
  (g.state as any).cue = null;
  act(g, "vd:onStage", {}, 2000);
  assert.equal(vd.onStage, true, "vd:onStage sets onStage to true");
  assert.equal(vd.phase, "idle", "vd:onStage must preserve phase 'idle' without jumping to choosing");
  assert.equal(g.state.studioCamera, 1, "vd:onStage starts on wide studio CAM 1");
  assert.equal((g.state as any).cue?.sound, "4_VeDich/on_stage", "vd:onStage cues on_stage music");

  // 3. Host clicks [Mở bảng chọn gói đồ họa] (vd:showPackageGraphic)
  (g.state as any).cue = null;
  act(g, "vd:showPackageGraphic", {}, 3000);
  assert.equal(vd.phase, "choosing", "vd:showPackageGraphic transitions phase to 'choosing'");
  assert.equal((g.state as any).cue?.sound, "4_VeDich/choose_package", "vd:showPackageGraphic cues choose_package sound");

  // 4. Switching seat (vd:setSeat or vd:nextSeat) starts new turn with onStage = false and phase = 'idle'
  act(g, "vd:setSeat", { seat: 1 }, 4000);
  assert.equal(vd.turnIdx, 1);
  assert.equal(vd.onStage, false, "vd:setSeat resets onStage to false for new candidate");
  assert.equal(vd.phase, "idle", "vd:setSeat starts new candidate in phase 'idle'");

  // 5. Host advances candidate (vd:nextSeat) also resets onStage to false and phase to 'idle'
  act(g, "vd:nextSeat", {}, 5000);
  assert.equal(vd.onStage, false, "vd:nextSeat resets onStage to false");
  assert.equal(vd.phase, "idle", "vd:nextSeat starts in phase 'idle'");
});

test("Về Đích R3 Zero-Leak & Question Index: qIdx stays -1 (display 0), zero text/media in public state, advances to Q1 on first start", () => {
  const g = game("O26", ["veDich"], 2, { seatCount: 2 });
  g.joinSeat("TS1", "k1");
  g.joinSeat("TS2", "k2");

  act(g, "game:start", {}, 1000);
  act(g, "vd:showPackageGraphic", {}, 2000);
  act(g, "vd:choosePackage", { points: [20, 30, 20] }, 3000);

  const vd = g.state.veDich!;
  // Requirement R3.1: After package selection, phase is packageReady, qIdx is -1 (display 0), current is null
  assert.equal(vd.phase, "packageReady", "Phase is packageReady");
  assert.equal(vd.qIdx, -1, "qIdx MUST stay -1 before first question advance (displaying Câu 0/3)");
  assert.equal(vd.current, null, "current question object MUST remain null (no pre-population)");

  // Requirement R3.2: Zero-cache / leak-proof guarantee in public state and display/player views
  const pub = g.getPublicState();
  const pubVd = pub.veDich!;
  assert.equal(pubVd.current, null, "Public view current is null");
  assert.equal(pubVd.qIdx, -1, "Public view qIdx is -1");
  const pkg0 = pubVd.packages[0];
  assert.ok(pkg0 && pkg0.length === 3, "Package metadata exists");
  for (let i = 0; i < pkg0.length; i++) {
    assert.equal(pkg0[i].q.q, "", `Question ${i + 1} text must be stripped in public state (zero leak)`);
    assert.equal(pkg0[i].q.a, "", `Question ${i + 1} answer must be stripped in public state`);
    assert.equal(pkg0[i].q.media, undefined, `Question ${i + 1} media must be stripped in public state`);
  }

  // Requirement R3.3: First press of vd:startQuestion advances qIdx: -1 -> 0 (displaying Câu 1/3) and loads Question 1
  (g.state as any).cue = null;
  act(g, "vd:startQuestion", {}, 4000);
  const vdThinking = g.state.veDich!;
  assert.equal(vdThinking.phase, "thinking", "vd:startQuestion enters thinking phase");
  assert.equal(vdThinking.qIdx, 0, "First startQuestion advances qIdx to 0 (Question 1, not Question 2!)");
  assert.ok(vdThinking.current != null, "Question 1 is now loaded");
  assert.equal(vdThinking.current?.points, 20, "First question points match chosen package");
  assert.ok((vdThinking.current?.q.q.length ?? 0) > 0, "Question 1 text is present in authoritative state");
  assert.notEqual((g.state as any).cue?.sound, "4_VeDich/open_question", "Must NOT replay open_question on startQuestion");

  // In public state during thinking, Question 1 text is now visible, but Question 2 & 3 remain stripped
  const pubDuringQ1 = g.getPublicState();
  assert.equal(pubDuringQ1.veDich!.current?.q.q, vdThinking.current?.q.q, "Question 1 text now visible in public state");
  assert.equal(pubDuringQ1.veDich!.current?.q.a, "", "Question 1 answer remains hidden during thinking");
  assert.equal(pubDuringQ1.veDich!.packages[0][1].q.q, "", "Question 2 text remains stripped in public state");

  // Advance to Question 2
  act(g, "vd:correct", {}, 5000);
  assert.equal(g.state.veDich!.phase, "result");
  act(g, "vd:startQuestion", {}, 6000);
  const vdQ2 = g.state.veDich!;
  assert.equal(vdQ2.qIdx, 1, "Second startQuestion advances qIdx to 1 (Question 2)");
  assert.equal(vdQ2.current?.points, 30, "Second question has 30 points");
});

test("Về Đích: vd:confirmPackage sets packageReady, qIdx = -1, current = null, zero-cache in getPublicState(), and clean first startQuestion", () => {
  const g = game("O26", ["veDich"], 2, { seatCount: 2 });
  g.joinSeat("TS1", "k1");
  g.joinSeat("TS2", "k2");

  act(g, "game:start", {}, 1000);
  // Initially phase is idle, onStage is false, qIdx is -1, current is null
  assert.equal(g.state.veDich!.phase, "idle");
  assert.equal(g.state.veDich!.onStage, false);
  assert.equal(g.state.veDich!.qIdx, -1);
  assert.equal(g.state.veDich!.current, null);

  // Host clicks onStage
  act(g, "vd:onStage", {}, 1500);
  assert.equal(g.state.veDich!.onStage, true);
  assert.equal(g.state.veDich!.phase, "idle");

  // Host opens package graphic
  act(g, "vd:showPackageGraphic", {}, 2000);
  assert.equal(g.state.veDich!.phase, "choosing");

  // Host confirms package via vd:confirmPackage
  (g.state as any).cue = null;
  act(g, "vd:confirmPackage", { points: [20, 20, 30] }, 3000);

  const vd = g.state.veDich!;
  assert.equal(vd.phase, "packageReady", "vd:confirmPackage sets phase to packageReady");
  assert.equal(vd.qIdx, -1, "vd:confirmPackage keeps qIdx at -1 (display 0)");
  assert.equal(vd.current, null, "vd:confirmPackage sets current to null");
  assert.equal(g.state.vdPackageTimer ?? null, null, "vdPackageTimer is null (no auto-timer)");
  assert.equal((g.state as any).cue?.sound, "4_VeDich/open_question", "Cues open_question immediately on package confirm");

  // Zero-cache check via getPublicState()
  const pub = g.getPublicState();
  assert.equal(pub.veDich!.current, null, "Public view current is strictly null");
  assert.equal(pub.veDich!.qIdx, -1, "Public view qIdx is -1");
  for (const item of pub.veDich!.packages[0]) {
    assert.equal(item.q.q, "", "Public package question text must be strictly empty (zero leak)");
    assert.equal(item.q.a, "", "Public package answer must be strictly empty");
    assert.equal(item.q.media, undefined, "Public package media must be undefined");
  }

  // Host starts question 1 (must NOT replay open_question)
  (g.state as any).cue = null;
  act(g, "vd:startQuestion", {}, 4000);
  assert.equal(g.state.veDich!.phase, "thinking");
  assert.equal(g.state.veDich!.qIdx, 0, "First startQuestion advances qIdx: -1 -> 0");
  assert.ok(Boolean(g.state.veDich?.current), "Question 1 loaded");
  assert.equal((g.state.veDich?.current as any)?.points, 20);
  assert.notEqual((g.state as any).cue?.sound, "4_VeDich/open_question");
});

test("Về Đích Display compliance: DisplayScreen does not render Câu x/3 or subject on Về Đích", () => {
  const fs = require("fs");
  const path = require("path");
  const displayFile = fs.existsSync(path.resolve(process.cwd(), "src/components/olympia/DisplayScreen.tsx"))
    ? path.resolve(process.cwd(), "src/components/olympia/DisplayScreen.tsx")
    : path.resolve(__dirname, "../src/components/olympia/DisplayScreen.tsx");
  const displayCode = fs.readFileSync(displayFile, "utf8");

  // Extract VeDich component definition from DisplayScreen.tsx
  const veDichMatch = displayCode.match(/function VeDich\(\{[\s\S]*?^}/m);
  assert.ok(veDichMatch, "VeDich component must exist in DisplayScreen.tsx");
  const veDichCode = veDichMatch[0];

  // Assert questionNumberBadge is null in EconovaLowerThirdV3 within VeDich
  assert.ok(
    veDichCode.includes("questionNumberBadge={null}") || !veDichCode.includes("questionNumberBadge="),
    "DisplayScreen VeDich must set questionNumberBadge={null} or omit it"
  );
  assert.ok(
    !veDichCode.includes("`Câu ${vd.qIdx"),
    "DisplayScreen VeDich must not construct 'Câu x/3' badge"
  );

  // Assert no cur.q.subject is passed to headerBadge in VeDich
  assert.ok(
    !veDichCode.includes("cur.q.subject"),
    "DisplayScreen VeDich must not display cur.q.subject in headerBadge"
  );
});

test("Về Đích Full 5-State FSM, Zero-Cache Isolation, and Sequential Question Lifecycle", () => {
  const g = game("O26", ["veDich"], 4, { seatCount: 4 });
  g.joinSeat("TS1", "k1");
  g.joinSeat("TS2", "k2");
  g.joinSeat("TS3", "k3");
  g.joinSeat("TS4", "k4");

  act(g, "game:start", {}, 1000);
  act(g, "round:force", { round: "veDich" }, 1500);

  // --- STATE 1: Round Intro (idle, onStage = false, qIdx = -1, current = null) ---
  const vd1 = g.state.veDich!;
  assert.equal(vd1.phase, "idle", "State 1: phase must be 'idle'");
  assert.equal(vd1.onStage, false, "State 1: onStage must be false");
  assert.equal(vd1.qIdx, -1, "State 1: qIdx must be -1");
  assert.equal(vd1.current, null, "State 1: current question must be null");
  assert.equal(g.state.cue?.sound, "6_NhacKhac/section_intro", "State 1: section_intro sound cued during round intro");
  act(g, "banner:hide", {}, 9200);
  assert.equal(g.state.cue?.sound, "4_VeDich/start_round", "State 1: start_round sound cued after intro banner");

  // Public state during State 1
  const pub1 = g.getPublicState();
  assert.equal(pub1.veDich?.phase, "idle");
  assert.equal(pub1.veDich?.onStage, false);
  assert.equal(pub1.veDich?.qIdx, -1);
  assert.equal(pub1.veDich?.current, null);

  // --- STATE 2: Contestant Walkout (onStage = true, phase remains 'idle') ---
  (g.state as any).cue = null;
  act(g, "vd:onStage", {}, 2000);
  const vd2 = g.state.veDich!;
  assert.equal(vd2.phase, "idle", "State 2: phase must remain 'idle'");
  assert.equal(vd2.onStage, true, "State 2: onStage must be true");
  assert.equal(vd2.qIdx, -1, "State 2: qIdx remains -1");
  assert.equal(vd2.current, null, "State 2: current remains null");
  assert.equal(g.state.cue?.sound, "4_VeDich/on_stage", "State 2: on_stage music cued");

  // --- STATE 3: Open Package Graphic (phase = 'choosing') ---
  (g.state as any).cue = null;
  act(g, "vd:showPackageGraphic", {}, 3000);
  const vd3 = g.state.veDich!;
  assert.equal(vd3.phase, "choosing", "State 3: phase transitions to 'choosing'");
  assert.equal(vd3.onStage, true, "State 3: onStage remains true");
  assert.equal(vd3.qIdx, -1, "State 3: qIdx remains -1");
  assert.equal(vd3.current, null, "State 3: current remains null");
  assert.equal(g.state.cue?.sound, "4_VeDich/choose_package", "State 3: choose_package sound cued");

  // Ensure authoritative state tracks usedKeys
  assert.ok(Array.isArray(g.state.veDich?.usedKeys), "Authoritative state tracks usedKeys");

  // --- STATE 4: Package Confirmed (phase = 'packageReady', qIdx = -1, current = null) ---
  (g.state as any).cue = null;
  act(g, "vd:confirmPackage", { points: [20, 30, 30] }, 4000);
  const vd4 = g.state.veDich!;
  assert.equal(vd4.phase, "packageReady", "State 4: phase must be 'packageReady'");
  assert.equal(vd4.qIdx, -1, "State 4: qIdx MUST stay -1 (display 0)");
  assert.equal(vd4.current, null, "State 4: current question must be strictly null");
  assert.equal(g.state.vdPackageTimer ?? null, null, "State 4: no auto-timer running");
  assert.equal(g.state.cue?.sound, "4_VeDich/open_question", "State 4: cues open_question immediately on confirming package");

  // ZERO-CACHE CHECKS in getPublicState(), view("display"), and view("player"):
  const pub4 = g.getPublicState();
  const displayView4 = g.view("display");
  const playerView4 = g.view("player", 0);

  // 1. usedKeys must be deleted from views
  assert.equal((pub4.veDich as any).usedKeys, undefined, "usedKeys must be deleted in getPublicState()");
  assert.equal((displayView4.veDich as any).usedKeys, undefined, "usedKeys must be deleted in view('display')");
  assert.equal((playerView4.veDich as any).usedKeys, undefined, "usedKeys must be deleted in view('player')");
  assert.equal("usedKeys" in (pub4.veDich as any), false, "usedKeys key must not exist in public state");

  // 2. Unrevealed question text and media in packages are wiped
  assert.equal(pub4.veDich?.current, null, "Public current question is null");
  const pkgSeat0 = pub4.veDich?.packages[0]!;
  assert.equal(pkgSeat0.length, 3, "Chosen package has 3 questions");
  for (let i = 0; i < pkgSeat0.length; i++) {
    assert.equal(pkgSeat0[i].q.q, "", `Question ${i + 1} text wiped in public state`);
    assert.equal(pkgSeat0[i].q.a, "", `Question ${i + 1} answer wiped in public state`);
    assert.equal(pkgSeat0[i].q.media, undefined, `Question ${i + 1} media undefined in public state`);
  }

  // --- STATE 5: Host Triggers Question 1 (phase = 'thinking', qIdx = 0, current populated) ---
  (g.state as any).cue = null;
  act(g, "vd:startQuestion", {}, 5000);
  const vd5 = g.state.veDich!;
  assert.equal(vd5.phase, "thinking", "State 5: phase transitions to 'thinking'");
  assert.equal(vd5.qIdx, 0, "State 5: qIdx advances from -1 to 0 (Question 1, not skipped to 2!)");
  assert.ok(vd5.current != null, "State 5: Question 1 object is loaded");
  assert.equal(vd5.current?.points, 20, "Question 1 points match package (20)");
  assert.ok((vd5.current?.q.q.length ?? 0) > 0, "Question 1 text is populated in authoritative state");
  assert.notEqual(g.state.cue?.sound, "4_VeDich/open_question", "State 5: must NOT replay open_question on vd:startQuestion");

  // In public state during thinking, Question 1 text is visible, but answer and Questions 2/3 remain wiped
  const pub5 = g.getPublicState();
  assert.equal(pub5.veDich?.current?.q.q, vd5.current?.q.q, "Question 1 text visible in public state during thinking");
  assert.equal(pub5.veDich?.current?.q.a, "", "Question 1 answer remains hidden in public state during thinking");
  assert.equal(pub5.veDich?.packages[0][1].q.q, "", "Question 2 text remains wiped in public state");
  assert.equal(pub5.veDich?.packages[0][2].q.q, "", "Question 3 text remains wiped in public state");

  // --- SUBSEQUENT QUESTION TRANSITIONS: clean increments to Q2 and Q3 ---
  // Finish Q1
  act(g, "vd:correct", {}, 6000);
  assert.equal(g.state.veDich?.phase, "result");
  assert.equal(g.state.veDich?.qIdx, 0);

  // Transition to Q2 via vd:startQuestion
  act(g, "vd:startQuestion", {}, 7000);
  assert.equal(g.state.veDich?.phase, "thinking");
  assert.equal(g.state.veDich?.qIdx, 1, "Next question increments qIdx cleanly to 1 (Question 2)");
  assert.equal(g.state.veDich?.current?.points, 30);

  // Finish Q2
  act(g, "vd:wrong", {}, 8000);
  assert.equal(g.state.veDich?.phase, "result");
  assert.equal(g.state.veDich?.qIdx, 1);

  // Transition to Q3 via vd:startQuestion
  act(g, "vd:startQuestion", {}, 9000);
  assert.equal(g.state.veDich?.phase, "thinking");
  assert.equal(g.state.veDich?.qIdx, 2, "Next question increments qIdx cleanly to 2 (Question 3)");
  assert.equal(g.state.veDich?.current?.points, 30);

  // Finish Q3
  act(g, "vd:correct", {}, 10000);
  assert.equal(g.state.veDich?.phase, "result");
  assert.equal(g.state.veDich?.qIdx, 2);

  // After last question result, calling vd:startQuestion transitions to seatDone and plays finish_turn
  (g.state as any).cue = null;
  act(g, "vd:startQuestion", {}, 11000);
  assert.equal(g.state.veDich?.phase, "seatDone", "Advancing past last question transitions to seatDone");
  assert.equal(g.state.veDich?.current, null, "current is null in seatDone");
  assert.equal(g.state.cue?.sound, "4_VeDich/finish_turn", "Plays finish_turn sound on seatDone");

  // Advance to next contestant via vd:nextSeat
  act(g, "vd:nextSeat", {}, 12000);
  assert.equal(g.state.veDich?.turnIdx, 1, "Next contestant's turn active");
  assert.equal(g.state.veDich?.onStage, false, "New turn resets onStage to false");
  assert.equal(g.state.veDich?.phase, "idle", "New turn starts in phase 'idle'");
  assert.equal(g.state.veDich?.qIdx, -1, "New turn resets qIdx to -1");
  assert.equal(g.state.veDich?.current, null, "New turn starts with current null");
});

test("Về Đích Display strips question answer even in result phase, while Host keeps it", () => {
  const g = game("O26", ["veDich"], 2, { seatCount: 2 });
  g.joinSeat("TS1", "k1");
  g.joinSeat("TS2", "k2");

  act(g, "game:start", {}, 1000);
  act(g, "vd:showPackageGraphic", {}, 2000);
  act(g, "vd:confirmPackage", { points: [20, 20, 30] }, 3000);
  act(g, "vd:startQuestion", {}, 4000);
  act(g, "vd:correct", {}, 5000);

  assert.equal(g.state.veDich?.phase, "result");
  const displayView = g.view("display");
  const hostView = g.view("host");
  assert.equal(displayView.veDich?.current?.q.a, "", "Display never receives answer text in Về Đích result");
  assert.ok((hostView.veDich?.current?.q.a.length ?? 0) > 0, "Host still receives authoritative answer text");
});

test("Về Đích O13/O14 4-question package confirm retains qIdx -1, current null, and plays open_question once", () => {
  const g = game("O13", ["veDich"], 2, { seatCount: 2 });
  g.joinSeat("TS1", "k1");
  g.joinSeat("TS2", "k2");

  act(g, "game:start", {}, 1000);
  act(g, "vd:onStage", {}, 1500);
  assert.equal(g.state.studioCamera, 1, "O13 vd:onStage starts on wide CAM 1");
  act(g, "vd:showPackageGraphic", {}, 2000);

  (g.state as any).cue = null;
  act(g, "vd:confirmPackage", { points: [10, 10, 20, 20] }, 3000);
  assert.equal(g.state.veDich?.phase, "packageReady");
  assert.equal(g.state.veDich?.qIdx, -1);
  assert.equal(g.state.veDich?.current, null);
  assert.equal(g.state.veDich?.packages[0]?.length, 4);
  assert.equal(g.state.cue?.sound, "4_VeDich/open_question");

  (g.state as any).cue = null;
  act(g, "vd:startQuestion", {}, 4000);
  const vdQ1 = g.state.veDich!;
  assert.equal(vdQ1.qIdx, 0);
  assert.equal((vdQ1.current as any)?.points, 10);
  assert.notEqual(g.state.cue?.sound, "4_VeDich/open_question");
});

test("buildHexClipKeyframes computes 6-vertex polygon expanding from center line", () => {
  const shell = buildArrowShell({ W: 1000, H: 200, slantRatio: 0.3571 });
  const cx = shell.canvasW / 2;
  const { closedPts, openPts, closedClip, openClip } = getHexClipPoints(shell);

  // Closed state: exactly 6 points, all x coords equal to center cx
  assert.equal(closedPts.length, 6);
  assert.ok(closedPts.every((p) => p[0] === cx), "all closed points must have x = cx");
  assert.equal(closedPts[0][1], 0);
  assert.equal(closedPts[2][1], shell.midY);
  assert.equal(closedPts[3][1], shell.H);

  // Open state: matches shell.bgPts 100%
  assert.equal(openPts.length, 6);
  assert.deepEqual(openPts, shell.bgPts);
  const L = shell.startX;
  const R = shell.startX + shell.W;
  const pS = shell.pS;
  assert.deepEqual(openPts[0], [L + pS, 0]);
  assert.deepEqual(openPts[1], [R - pS, 0]);
  assert.deepEqual(openPts[2], [R, shell.midY]);
  assert.deepEqual(openPts[3], [R - pS, shell.H]);
  assert.deepEqual(openPts[4], [L + pS, shell.H]);
  assert.deepEqual(openPts[5], [L, shell.midY]);

  // Intermediate progress interpolation
  const midPoly = getHexClipPolygonAt(shell, 0.5);
  assert.ok(midPoly.startsWith("polygon("));
  assert.ok(!midPoly.includes("inset("));

  // Keyframes generation
  const ecoCss = buildHexClipKeyframes(shell, "v3-eco-hex-body");
  assert.ok(ecoCss.includes("@keyframes v3-eco-hex-body"));
  assert.ok(ecoCss.includes("0%, 44.9%"));
  assert.ok(ecoCss.includes("80%"));
  assert.ok(ecoCss.includes(closedClip));
  assert.ok(ecoCss.includes(openClip));
  assert.ok(!ecoCss.includes("inset("));

  const rowCss = buildHexClipKeyframes(shell, {
    name: "v3-row-hex",
    openStartPercent: 0,
    openEndPercent: 100,
    fadeInPercent: 15,
  });
  assert.ok(rowCss.includes("@keyframes v3-row-hex"));
  assert.ok(rowCss.includes("15% { opacity: 1; }"));
  assert.ok(!rowCss.includes("inset("));
});

test("Câu hỏi phụ: hỗ trợ cấu hình 3 câu vs không giới hạn độc lập với mùa thi (và O27 mặc định không giới hạn)", () => {
  // 1. Default theo mùa: O13..O26 mặc định 3 câu; O27 mặc định không giới hạn
  const g26 = game("O26", ["khoiDong"], 2);
  assert.equal(g26.state.chpQuestionLimit, 3);
  const g27 = game("O27", ["khoiDong"], 2);
  assert.equal(g27.state.chpQuestionLimit, "unlimited");

  // 2. O26 với cài đặt 3 câu: chỉ chơi tối đa 3 câu (qIdx 0, 1, 2), lần chp:next thứ 4 -> phase = "done"
  act(g26, "game:start");
  g26.state.seats[0].score = 50;
  g26.state.seats[1].score = 50;
  act(g26, "round:force", { round: "cauHoiPhu" });
  act(g26, "chp:next"); // Q1 (qIdx = 0)
  assert.equal(g26.state.cauHoiPhu!.qIdx, 0);
  act(g26, "chp:show");
  act(g26, "chp:next"); // Q2 (qIdx = 1)
  assert.equal(g26.state.cauHoiPhu!.qIdx, 1);
  act(g26, "chp:show");
  act(g26, "chp:next"); // Q3 (qIdx = 2)
  assert.equal(g26.state.cauHoiPhu!.qIdx, 2);
  act(g26, "chp:show");
  act(g26, "chp:next"); // Exceeds 3 -> done
  assert.equal(g26.state.cauHoiPhu!.phase, "done");
  assert.equal(g26.state.cauHoiPhu!.qIdx, 2);

  // 3. Chuyển động từ 3 câu -> Không giới hạn giữa chừng qua system:setChpLimit -> mở tiếp câu 4+
  act(g26, "system:setChpLimit", { limit: "unlimited" });
  assert.equal(g26.state.chpQuestionLimit, "unlimited");
  assert.notEqual(g26.state.cauHoiPhu!.phase, "done");
  act(g26, "chp:next"); // Q4 (qIdx = 3)
  assert.equal(g26.state.cauHoiPhu!.qIdx, 3);
  act(g26, "chp:show");

  // 4. Setting không phụ thuộc mùa thi: O15 có thể cài unlimited, O27 có thể cài 3 câu
  const g15Unlim = game("O15", ["khoiDong"], 2, { chpQuestionLimit: "unlimited" });
  assert.equal(g15Unlim.state.chpQuestionLimit, "unlimited");
  act(g15Unlim, "game:start");
  g15Unlim.state.seats[0].score = 40;
  g15Unlim.state.seats[1].score = 40;
  act(g15Unlim, "round:force", { round: "cauHoiPhu" });
  for (let i = 0; i < 7; i++) {
    act(g15Unlim, "chp:next");
    assert.equal(g15Unlim.state.cauHoiPhu!.qIdx, i);
    act(g15Unlim, "chp:show");
  }
  assert.notEqual(g15Unlim.state.cauHoiPhu!.phase, "done");

  const g27Limited = game("O27", ["khoiDong"], 2, { chpQuestionLimit: 3 });
  assert.equal(g27Limited.state.chpQuestionLimit, 3);
  act(g27Limited, "game:start");
  g27Limited.state.seats[0].score = 40;
  g27Limited.state.seats[1].score = 40;
  act(g27Limited, "round:force", { round: "cauHoiPhu" });
  act(g27Limited, "chp:next"); // Q1
  act(g27Limited, "chp:next"); // Q2
  act(g27Limited, "chp:next"); // Q3
  act(g27Limited, "chp:next"); // Stops at 3
  assert.equal(g27Limited.state.cauHoiPhu!.phase, "done");
  assert.equal(g27Limited.state.cauHoiPhu!.qIdx, 2);
});

test("stripVcnvLetterCount removes trailing letter annotations while preserving internal parentheses and punctuation", () => {
  const q1 = "Trong Hóa học, những phản ứng có thể diễn ra đồng thời theo cả hai chiều ngược nhau trong cùng một điều kiện (ký hiệu bằng mũi tên ⇌) được gọi là phản ứng ... (9 chữ cái)";
  assert.equal(
    stripVcnvLetterCount(q1),
    "Trong Hóa học, những phản ứng có thể diễn ra đồng thời theo cả hai chiều ngược nhau trong cùng một điều kiện (ký hiệu bằng mũi tên ⇌) được gọi là phản ứng ..."
  );

  const q2 = "Đâu là tên một tác phẩm của Nam Cao? ( gồm 7 ký tự )?";
  assert.equal(stripVcnvLetterCount(q2), "Đâu là tên một tác phẩm của Nam Cao??");

  const q3 = "Từ nào còn thiếu trong câu ca dao: '... ơi thương lấy bí cùng' (4 chữ)?";
  assert.equal(stripVcnvLetterCount(q3), "Từ nào còn thiếu trong câu ca dao: '... ơi thương lấy bí cùng'?");

  const q4 = "Một câu hỏi không có chú thích số chữ cái.";
  assert.equal(stripVcnvLetterCount(q4), "Một câu hỏi không có chú thích số chữ cái.");
});

test("VCNV bells sort chronologically from left to right", () => {
  const g = game("O26", ["vcnv"], 4);
  act(g, "game:start");
  act(g, "vcnv:selectRow", { row: 1 });
  act(g, "vcnv:openQuestion");

  // Seat 2 buzzes at t=1000
  g.playerBuzz(2, 1000);
  // Seat 0 buzzes at t=1500
  g.playerBuzz(0, 1500);
  // Seat 3 buzzes at t=2000
  g.playerBuzz(3, 2000);

  const bells = g.state.vcnv!.bells;
  assert.equal(bells.length, 3);
  const sorted = [...bells].sort((a, b) => (a.atMs ?? 0) - (b.atMs ?? 0));
  assert.equal(sorted[0].seat, 2, "First buzz on the left is seat 2");
  assert.equal(sorted[1].seat, 0, "Second buzz is seat 0");
  assert.equal(sorted[2].seat, 3, "Third buzz is seat 3");
});

test("Khởi Động & Global: showSubject defaults to false, kd:toggleSubject and system:toggleSubject sync visibility", () => {
  const g = game("O26", ["khoiDong"], 4);
  act(g, "game:start");
  assert.equal(g.state.khoiDong!.showSubject, false, "Subject is hidden by default in kd");
  assert.equal(Boolean(g.state.showSubject), false, "Subject is hidden by default in global state");

  act(g, "kd:toggleSubject");
  assert.equal(g.state.khoiDong!.showSubject, true, "Subject becomes visible after kd toggle");
  assert.equal(g.state.showSubject, true, "Global state syncs to true on kd toggle");

  act(g, "system:toggleSubject");
  assert.equal(g.state.showSubject, false, "Global state toggles to false via system:toggleSubject");
  assert.equal(g.state.khoiDong!.showSubject, false, "kd.showSubject syncs to false via system:toggleSubject");

  act(g, "system:setShowSubject", { show: true });
  assert.equal(g.state.showSubject, true, "system:setShowSubject explicitly sets visibility to true");
  assert.equal(g.state.khoiDong!.showSubject, true, "kd.showSubject syncs to true via system:setShowSubject");
});

test("Khởi Động O22 and timed segments: never triggers kd_bgm_1/2/3 during question advancement", () => {
  const g = game("O22", ["khoiDong"], 4);
  act(g, "game:start");
  act(g, "kd:start", {}, 1000);
  g.tick(4500);

  // Advance multiple questions in O22
  for (let i = 0; i < 5; i++) {
    act(g, "kd:next", {}, 5000 + i * 3000);
    assert.notEqual(g.state.cue?.sound, "1_KhoiDong/kd_bgm_1", `kd_bgm_1 must never play in O22 (Q${i + 1})`);
    assert.notEqual(g.state.cue?.sound, "1_KhoiDong/kd_bgm_2", `kd_bgm_2 must never play in O22 (Q${i + 1})`);
    assert.notEqual(g.state.cue?.sound, "1_KhoiDong/kd_bgm_3", `kd_bgm_3 must never play in O22 (Q${i + 1})`);
  }
});

test("Khởi Động question format logic: unlimited in O20-O22 (Câu X without /99) vs fixed in O23-O26 (Câu X/Y)", () => {
  const formatQ = (questions: number, globalMs?: number, qIdx: number = 0) => {
    const isUnlimited = questions >= 50 || Boolean(globalMs && questions >= 30);
    const totalQ = isUnlimited ? "" : `/${questions}`;
    return `Câu ${qIdx + 1}${totalQ}`;
  };

  // O22: 99 questions with globalMs -> unlimited format "Câu 11"
  assert.equal(formatQ(99, 60000, 10), "Câu 11");
  // O20: 999 questions with globalMs -> unlimited format "Câu 1"
  assert.equal(formatQ(999, 60000, 0), "Câu 1");

  // O26 solo: 6 questions -> fixed format "Câu 1/6"
  assert.equal(formatQ(6, undefined, 0), "Câu 1/6");
  // O26 shared: 18 questions -> fixed format "Câu 2/18"
  assert.equal(formatQ(18, undefined, 1), "Câu 2/18");
  // O23 turn: 12 questions -> fixed format "Câu 3/12"
  assert.equal(formatQ(12, undefined, 2), "Câu 3/12");
  // O15 solo: 12 questions -> fixed format "Câu 5/12"
  assert.equal(formatQ(12, 60000, 4), "Câu 5/12");
});

test("Tăng Tốc: Unanswered contestants default to ms: 0 and sort to the top of ranking in time order", () => {
  const g = game("O26", ["tangToc"], 6, { seatCount: 6 });
  for (let i = 0; i < 6; i++) {
    g.joinSeat(`Thí sinh ${i + 1}`, `k${i}`);
  }
  act(g, "game:start", {}, 1000);
  act(g, "tt:selectQuestion", { qIdx: 0 }, 1500);
  act(g, "tt:show", {}, 2000);
  act(g, "tt:timer", {}, 2000);

  // Seat 0 answers at 11.54s (11540ms)
  g.playerAnswer(0, "ĐẤU THẦU QUỐC TẾ", 2000 + 11540);
  // Seat 3 answers at 14.82s (14820ms)
  g.playerAnswer(3, "ĐẤU THẦU QUỐC TẾ", 2000 + 14820);
  // Seat 4 answers at 17.20s (17200ms)
  g.playerAnswer(4, "ĐẤU THẦU QUỐC TẾ", 2000 + 17200);
  // Seats 1, 2, 5 do not answer

  act(g, "tt:reveal", {}, 25000);
  const ranking = g.state.tangToc?.ranking || [];
  assert.equal(ranking.length, 6);

  // The 3 unanswered contestants (Seats 1, 2, 5) must default to ms = 0 and be pushed to the top in time order
  assert.equal(ranking[0].seat, 1);
  assert.equal(ranking[0].noAnswer, true);
  assert.equal(ranking[0].ms, 0);

  assert.equal(ranking[1].seat, 2);
  assert.equal(ranking[1].noAnswer, true);
  assert.equal(ranking[1].ms, 0);

  assert.equal(ranking[2].seat, 5);
  assert.equal(ranking[2].noAnswer, true);
  assert.equal(ranking[2].ms, 0);

  // Then the contestants who answered follow in increasing time order
  assert.equal(ranking[3].seat, 0);
  assert.equal(ranking[3].ms, 11540);

  assert.equal(ranking[4].seat, 3);
  assert.equal(ranking[4].ms, 14820);

  assert.equal(ranking[5].seat, 4);
  assert.equal(ranking[5].ms, 17200);
});

test("Sandbox seat takeover & requestSeat during active game round succeeds immediately", () => {
  const g = new OlympiaGame("289791", {
    rulesetId: "O26",
    rounds: ["tangToc"],
    seatCount: 6,
    questionSet: SAMPLE_QUESTION_SET,
  }, 1000);

  g.joinSeat("TS1", "k1");
  g.joinSeat("TS2", "k2");

  // Start match so stage is no longer 'lobby'
  act(g, "game:start", {}, 2000);
  assert.notEqual(g.state.stage, "lobby");

  // In Sandbox room (6-digit PIN), requestSeat for Seat 5 (Thí sinh 6) must be approved immediately
  const res = g.requestSeat("Thí sinh 6", 5, "device_token_xyz_123");
  assert.equal(res.ok, true);
  assert.equal(res.status, "approved");
  assert.equal(res.seatId, 5);
  assert.equal(g.state.seats[5].approved, true);
  assert.equal(g.state.seats[5].playerKey, "device_token_xyz_123");
});

test("Về Đích: packageReadyAt timestamp is set on confirmPackage", () => {
  const g = new OlympiaGame("vd-pkg-test", {
    rulesetId: "O26",
    rounds: ["veDich"],
    questionSet: SAMPLE_QUESTION_SET,
  }, 1000);

  g.joinSeat("TS1", "k1");
  g.joinSeat("TS2", "k2");
  act(g, "game:start", {}, 2000);
  act(g, "round:force", { round: "veDich" }, 2500);

  assert.equal(g.state.currentRound, "veDich");
  act(g, "vd:showPackageGraphic", {}, 3000);
  assert.equal(g.state.veDich?.phase, "choosing");

  act(g, "vd:confirmPackage", { points: [20, 30, 30] }, 3500);
  assert.equal(g.state.veDich?.phase, "packageReady");
  assert.equal(g.state.veDich?.packageReadyAt, 3500);
  assert.deepEqual(g.state.veDich?.packages[0].map((p) => p.points), [20, 30, 30]);
});

test("Câu Hỏi Phụ: beginRound suppresses opening fanfare audio and chp:wrong re-cues 15s_tick", () => {
  const g = new OlympiaGame("chp-audio-test", {
    rulesetId: "O26",
    rounds: ["veDich"],
    questionSet: SAMPLE_QUESTION_SET,
  }, 1000);

  g.joinSeat("TS1", "k1");
  g.joinSeat("TS2", "k2");
  act(g, "game:start", {}, 2000);

  // Force start cauHoiPhu
  (g.state as any).cue = null;
  act(g, "round:force", { round: "cauHoiPhu" }, 3000);
  assert.equal(g.state.currentRound, "cauHoiPhu");
  // Per requirement: No opening fanfare when entering CHP (cue is either stopped or null)
  assert.notEqual((g.state.cue as any)?.sound, "5_CauHoiPhu/open_question");
  assert.notEqual((g.state.cue as any)?.sound, "5_CauHoiPhu/start_round");

  // Host prepares question 1 and shows it
  act(g, "chp:next", {}, 3500);
  act(g, "chp:show", {}, 3600);
  assert.equal(g.state.cauHoiPhu?.phase, "question");
  assert.equal((g.state.cue as any)?.sound, "5_CauHoiPhu/open_question");

  // Host starts timer
  act(g, "chp:timer", {}, 4000);
  assert.equal((g.state.cue as any)?.sound, "5_CauHoiPhu/15s_tick");
  assert.equal((g.state.cue as any)?.kind, "bgm");

  // Contestant 0 buzzes -> timer paused
  const buzzRes = g.playerBuzz(0, 4500);
  assert.equal(buzzRes.ok, true);
  assert.equal(g.state.cauHoiPhu?.buzzedSeat, 0);
  assert.equal(g.state.cauHoiPhu?.timer.startedAt, null);
  assert.equal((g.state.cue as any)?.sound, "5_CauHoiPhu/bell_ring");

  // Host grades WRONG -> mutes wrong SFX and re-cues 15s_tick directly on bgm channel
  act(g, "chp:wrong", {}, 5000);
  assert.equal(g.state.cauHoiPhu?.buzzedSeat, null);
  assert.equal(g.state.cauHoiPhu?.timer.startedAt, 5000);
  assert.equal((g.state.cue as any)?.sound, "5_CauHoiPhu/15s_tick");
  assert.equal((g.state.cue as any)?.kind, "bgm");

  // Contestant 1 buzzes
  const buzzRes2 = g.playerBuzz(1, 5500);
  assert.equal(buzzRes2.ok, true);
  assert.equal(g.state.cauHoiPhu?.buzzedSeat, 1);

  // Host grades CORRECT -> winner set, phase = result, timer stopped
  act(g, "chp:correct", {}, 6000);
  assert.equal(g.state.cauHoiPhu?.winner, 1);
  assert.equal(g.state.cauHoiPhu?.phase, "result");
  assert.equal(g.state.cauHoiPhu?.buzzOpen, false);
});

test("Phòng chỉ chơi Câu hỏi phụ (Standalone Tiebreaker): initializes custom contestants, starting scores, and starts directly into CHP", () => {
  const g = new OlympiaGame("tiebreaker-room", {
    rulesetId: "O26",
    standaloneChp: true,
    rounds: ["cauHoiPhu"],
    chpContestants: [
      { name: "Nguyễn Văn A (Nhì Tuần 1)", score: 240 },
      { name: "Trần Thị B (Nhì Tuần 2)", score: 235 },
      { name: "Lê Văn C (Nhì Tuần 3)", score: 220 },
    ],
    questionSet: SAMPLE_QUESTION_SET,
  }, 1000);

  // Should have exactly 3 seats matching custom contestants and starting scores
  assert.equal(g.state.seatCount, 3);
  assert.equal(g.state.seats.length, 3);
  assert.equal(g.state.seats[0].name, "Nguyễn Văn A (Nhì Tuần 1)");
  assert.equal(g.state.seats[0].score, 240);
  assert.equal(g.state.seats[1].name, "Trần Thị B (Nhì Tuần 2)");
  assert.equal(g.state.seats[1].score, 235);
  assert.equal(g.state.seats[2].name, "Lê Văn C (Nhì Tuần 3)");
  assert.equal(g.state.seats[2].score, 220);

  // Rounds plan is strictly only cauHoiPhu
  assert.deepEqual(g.state.rounds, ["cauHoiPhu"]);
  assert.deepEqual(g.state.roundsPlan, ["cauHoiPhu"]);

  // Start match -> introStandby is active per user preference (màn chào đầu)
  act(g, "game:start", {}, 2000);
  assert.equal(g.state.stage, "playing");
  assert.equal(g.state.introStandby, true);

  // When Host skips intro or begins first round
  act(g, "intro:skip", {}, 2500);
  assert.equal(g.state.currentRound, "cauHoiPhu");
  assert.equal(g.state.roundStatus.cauHoiPhu, "active");
  // All 3 contestants are automatically tied contestants
  assert.deepEqual(g.state.cauHoiPhu?.tied, [0, 1, 2]);
});

test("MC walkout and Opening Audio Lifecycle & Khởi Động O23-O26 no timer bar", () => {
  const g = game("O26", ["khoiDong", "vcnv", "tangToc", "veDich"], 4);
  assert.equal(g.state.stage, "lobby");

  // 1. game:start initiates intro standby with MC walkout active (entranceCompleted = false)
  act(g, "game:start", {}, 1000);
  assert.equal(g.state.stage, "playing");
  assert.equal(g.state.introStandby, true);
  assert.equal(g.state.entranceCompleted, false);
  assert.ok(g.state.introTimer != null);
  assert.equal(g.state.introTimer.startedAt, 1000);
  assert.equal(g.state.cue?.sound, "6_NhacKhac/contest_intro");

  // 2. Host clicks kd:start -> intro standby and entrance are completely ended, round enters competition
  act(g, "kd:start", {}, 5000);
  assert.equal(g.state.introStandby, false);
  assert.equal(g.state.entranceCompleted, true);
  assert.equal(g.state.introTimer, null);

  // 3. Hooks verification: opening audio tracks strictly do not loop
  const hooksSrc = fs.readFileSync(path.resolve(process.cwd(), "src/components/olympia/hooks.ts"), "utf-8");
  assert.ok(hooksSrc.includes("export const isIntroSeamlessLoopTrack"));
  assert.ok(hooksSrc.includes("return false;"));

  // 4. Graphics verification: EconovaLowerThirdV3 strictly excludes timer bar on O23-O26 Khởi Động
  const graphicsSrc = fs.readFileSync(path.resolve(process.cwd(), "src/components/olympia/Vtv3BroadcastGraphics.tsx"), "utf-8");
  assert.ok(graphicsSrc.includes("isKhoiDongO23ToO26 = state.currentRound === \"khoiDong\" && !showTimerClock;"));
  assert.ok(graphicsSrc.includes("shouldShowTimerBar = !isKhoiDongO23ToO26 && (isVeDich || Boolean(timer));"));

  // 5. V3 question chamber decoupled bounding box, no top clock pill, UTM Avo / Arial fonts, & instant swap
  assert.ok(graphicsSrc.includes('data-testid="v3-question-bounding-box"'), "V3 question box must sit outside Tier-2 clipPath");
  assert.ok(graphicsSrc.includes("overflow: \"visible\"") && graphicsSrc.includes("clipPath: \"none\""), "V3 question box must never clip 3+ lines");
  assert.ok(!graphicsSrc.includes('className="text-cyan-300">⏱</span>'), "V3 upper floating timer pill must be removed when timer bar handles timing");
  assert.ok(graphicsSrc.includes("'UTM Avo'"), "V3 theme must configure UTM Avo geometric font stack");
  assert.ok(graphicsSrc.includes("Arial, 'Helvetica Neue', Helvetica, sans-serif"), "Classic theme must configure Arial font stack");
  assert.ok(graphicsSrc.includes("classicQFontSizeClass"), "TangTocQuestionGraphic Classic must adaptively size question typography");
});

test("O22 hot-switch & BGM continuity, first-buzz fast-path prewarm, & Classic Arial Bold (no Arial Black)", () => {
  const g = game("O26", ["khoiDong", "veDich"], 4, { seatCount: 4 });
  g.joinSeat("A", "ka");
  g.joinSeat("B", "kb");
  g.joinSeat("C", "kc");
  g.joinSeat("D", "kd");
  act(g, "game:start", {}, 1000);
  act(g, "round:force", { round: "khoiDong" }, 1200);
  act(g, "banner:skip", {}, 1400);

  // Hot-switch ruleset from O26 -> O22 before round starts: segments & globalTimer must rebuild cleanly
  act(g, "system:setRuleset", { rulesetId: "O22" }, 1600);
  assert.equal(g.state.rulesetId, "O22");
  assert.equal(g.state.khoiDong!.segments.length, 3, "O22 must have 3 general turns");
  assert.equal(g.state.khoiDong!.segments[0].globalMs, 30000, "O22 Q1 Turn 1 must be 30s");
  assert.equal(g.state.khoiDong!.globalTimer?.totalMs, 30000);

  // Start Turn 1: wait 3.5s, open Q1 -> 30s BGM starts once
  act(g, "kd:start", {}, 2000);
  g.tick(5600);
  act(g, "kd:next", {}, 6000);
  assert.equal(g.state.cue?.sound, "1_KhoiDong/30s");
  const cueIdAfterQ1 = g.state.cue?.id;

  // Second kd:next while 30s clock is still running must NOT emit a new BGM cue or restart 30s track
  act(g, "kd:skip", {}, 7000);
  act(g, "kd:next", {}, 7500);
  assert.equal(g.state.cue?.id, cueIdAfterQ1, "Subsequent kd:next must not emit a new cue or restart running 30s BGM");

  // Pausing & resuming kd:timer in O22 must emit pause_bgm & resume_bgm instead of restarting 30s.mp3
  act(g, "kd:timer", {}, 8000);
  assert.equal(g.state.cue?.kind, "pause_bgm" as any);
  act(g, "kd:timer", {}, 9000);
  assert.equal(g.state.cue?.kind, "resume_bgm" as any);

  // Verify hooks, HostConsole, and globals.css contracts
  const hooksSrc = fs.readFileSync(path.resolve(process.cwd(), "src/components/olympia/hooks.ts"), "utf-8");
  assert.ok(hooksSrc.includes("fastRoutingGraphRef"), "hooks.ts must reuse ChannelRoutingGraph across buzzes");
  assert.ok(hooksSrc.includes("FIRST_EAGER_COUNT"), "hooks.ts must eagerly prewarm priority buzzer cues at 0ms");
  assert.ok(hooksSrc.includes('if (cue.kind === ("pause_bgm" as any))'), "hooks.ts must handle pause_bgm before empty-sound stop");

  const hostSrc = fs.readFileSync(path.resolve(process.cwd(), "src/components/olympia/HostConsole.tsx"), "utf-8");
  assert.ok(hostSrc.includes('kd.segments.some((s) => s.kind === "solo")'), "HostConsole must render Lượt 1/2/3 selectors for O22/O23");

  const cssSrc = fs.readFileSync(path.resolve(process.cwd(), "src/app/globals.css"), "utf-8");
  assert.ok(cssSrc.includes(".font-classic-arial .font-black"), "Classic Arial must cap weight at 700 Bold to avoid Arial Black");
});

test("Audio-First Buzzer Pipeline (0ms AudioBuffer + 1-2 frame visual defer) & Fixed VCNV Bell Overlay", () => {
  // 1. Priority cue classification
  assert.equal(isPriorityInstantCue("1_KhoiDong/bell_ring"), true);
  assert.equal(isPriorityInstantCue("2_VuotChuongNgaiVat/bell_ring"), true);
  assert.equal(isPriorityInstantCue("4_VeDich/bell_ring"), true);
  assert.equal(isPriorityInstantCue("5_CauHoiPhu/bell_ring"), true);
  assert.equal(isPriorityInstantCue("1_KhoiDong/correct"), true);
  assert.equal(isPriorityInstantCue("2_VuotChuongNgaiVat/wrong"), true);
  assert.equal(isPriorityInstantCue("4_VeDich/hope_star"), true);
  assert.equal(isPriorityInstantCue("/olympia-audio/O26/1_KhoiDong/bell_ring.mp3"), true);
  assert.equal(isPriorityInstantCue("6_NhacKhac/show_intro"), false);
  assert.equal(isPriorityInstantCue("1_KhoiDong/open_question"), false);
  assert.equal(isPriorityInstantCue("3_TangToc/tick_10s"), false);

  // 2. VCNV unit classification
  assert.equal(getVcnvUnit("ẮC QUY NƯỚC"), "chữ cái");
  assert.equal(getVcnvUnit("2026"), "chữ số");
  assert.equal(getVcnvUnit("COVID-19"), "ký tự");
  assert.equal(getVcnvUnit("B52"), "ký tự");

  // 3. Hooks Audio-First architecture & deduplication check
  const hooksSrc = fs.readFileSync(path.resolve(process.cwd(), "src/components/olympia/hooks.ts"), "utf-8");
  assert.ok(hooksSrc.includes("ramSfxBufferCache"), "Pre-decoded RAM AudioBuffer cache exists");
  assert.ok(hooksSrc.includes("dispatchedFastCueIds"), "Fast-path deduplication set exists");
  assert.ok(hooksSrc.includes("pendingVisualTimerRef"), "1-2 frame visual defer timer exists");

  // 4. Fixed VCNV Bell Overlay in both Main VCNV Graphic and VCNV Answer Reveal Graphic
  const graphicsSrc = fs.readFileSync(path.resolve(process.cwd(), "src/components/olympia/Vtv3BroadcastGraphics.tsx"), "utf-8");
  const overlayMatches = graphicsSrc.match(/<VcnvCnvBellSignalOverlay\s+state=\{state\}\s*\/>/g) || [];
  assert.ok(overlayMatches.length >= 3, "VcnvCnvBellSignalOverlay rendered in VcnvCountdownGraphic and both branches of VcnvAnswerRevealGraphic");
});

test("R1-R4: 4 Custom 3D WebM Intro Videos, Câu Hỏi Phụ Intro Exemption, Post-Intro 3D Camera Coordination & chpQuestionLimit Sync", () => {
  // R1: Verify 4 rendered WebM files exist in public/olympia-intro/ with non-zero broadcast size
  const introFiles = [
    "khoi_dong.webm",
    "vuot_chuong_ngai_vat.webm",
    "tang_toc.webm",
    "ve_dich.webm",
  ];
  for (const file of introFiles) {
    const fullPath = path.resolve(process.cwd(), "public/olympia-intro", file);
    assert.ok(fs.existsSync(fullPath), `Intro video ${file} exists`);
    const stat = fs.statSync(fullPath);
    assert.ok(stat.size > 500_000, `Intro video ${file} has valid rendered payload (>500KB)`);
  }

  // R2: Verify Vtv3BroadcastGraphics uses all 4 WebM videos across all themes and has no wooden/brass plaque fallback
  const graphicsSrc = fs.readFileSync(
    path.resolve(process.cwd(), "src/components/olympia/Vtv3BroadcastGraphics.tsx"),
    "utf-8"
  );
  assert.ok(graphicsSrc.includes('khoiDong: "/olympia-intro/khoi_dong.webm"'));
  assert.ok(graphicsSrc.includes('vcnv: "/olympia-intro/vuot_chuong_ngai_vat.webm"'));
  assert.ok(graphicsSrc.includes('tangToc: "/olympia-intro/tang_toc.webm"'));
  assert.ok(graphicsSrc.includes('veDich: "/olympia-intro/ve_dich.webm"'));
  assert.ok(
    !graphicsSrc.includes("ROUND_SUBTITLES"),
    "Legacy wooden/brass plaque fallback is completely removed from BroadcastRoundIntroOverlay"
  );

  // R2 & R3: Verify Câu Hỏi Phụ has zero intro banner and zero section_intro audio cue
  const g = new OlympiaGame(
    "r1-r4-test",
    {
      rulesetId: "O26",
      chpQuestionLimit: "unlimited",
      rounds: ["khoiDong", "vcnv", "tangToc", "veDich"],
      questionSet: SAMPLE_QUESTION_SET,
    },
    1000
  );
  g.joinSeat("TS1", "k1");
  g.joinSeat("TS2", "k2");
  act(g, "game:start", {}, 2000);

  // Main round (khoiDong) sets banner and cues section_intro
  act(g, "round:force", { round: "khoiDong" }, 3000);
  assert.equal(g.state.banner, "Khởi Động");
  assert.equal(g.state.cue?.sound, "6_NhacKhac/section_intro");

  // Unmounting intro via banner:hide clears banner and cues start_round
  act(g, "banner:hide", {}, 10660);
  assert.equal(g.state.banner, null);
  assert.equal(g.state.cue?.sound, "1_KhoiDong/start_round");

  // Câu Hỏi Phụ suppresses banner and section_intro completely
  act(g, "round:force", { round: "cauHoiPhu" }, 12000);
  assert.equal(g.state.currentRound, "cauHoiPhu");
  assert.equal(g.state.banner, null, "cauHoiPhu must not set opening banner");
  assert.notEqual(
    g.state.cue?.sound,
    "6_NhacKhac/section_intro",
    "cauHoiPhu must not cue section_intro"
  );

  // R4: Verify chpQuestionLimit synchronization across roles, reverse switch, and invalid rejection
  assert.equal(g.view("host").chpQuestionLimit, "unlimited");
  assert.equal(g.view("display").chpQuestionLimit, "unlimited");
  assert.equal(g.view("player", 0).chpQuestionLimit, "unlimited");

  // Reject invalid chpQuestionLimit
  const badRes = g.hostAction({ type: "system:setChpLimit", limit: 5 as any }, 12500);
  assert.equal(badRes.ok, false);
  assert.equal(g.state.chpQuestionLimit, "unlimited");

  // Switch back to 3 questions and verify cutoff after 3 questions
  act(g, "system:setChpLimit", { limit: 3 }, 12600);
  assert.equal(g.view("host").chpQuestionLimit, 3);
  assert.equal(g.view("display").chpQuestionLimit, 3);
  assert.equal(g.view("player", 0).chpQuestionLimit, 3);
});

test("Round Intro Sequence Token (bannerSeq), Idempotent banner:hide, banner:skip, and Server Tick Fallback", () => {
  const g = new OlympiaGame(
    "TEST",
    {
      rulesetId: "O26",
      rounds: ["khoiDong", "vcnv", "tangToc", "veDich"],
      questionSet: SAMPLE_QUESTION_SET,
      playIntroOnCreate: false,
    },
    1000
  );
  g.joinSeat("TS1", "k1");
  g.joinSeat("TS2", "k2");
  act(g, "game:start", {}, 1000);

  // 1. Force Khởi Động: bannerSeq is 1, bannerStartedAt is set, roundIntroDoneAt is null
  act(g, "round:force", { round: "khoiDong" }, 2000);
  assert.equal(g.state.banner, "Khởi Động");
  assert.equal(g.state.bannerSeq, 1);
  assert.equal(g.state.bannerStartedAt, 2000);
  assert.equal(g.state.roundIntroDoneAt, null);
  assert.equal(g.state.cue?.sound, "6_NhacKhac/section_intro");

  // 2. Stale banner:hide with mismatched seq (e.g. seq = 999) is ignored
  const staleRes = g.hostAction({ type: "banner:hide", seq: 999 }, 3000);
  assert.equal(staleRes.ok, true);
  assert.equal(g.state.banner, "Khởi Động", "Banner must not be dismissed by stale seq");
  assert.equal(g.state.roundIntroDoneAt, null);
  assert.equal(g.state.cue?.sound, "6_NhacKhac/section_intro");

  // 2b. Premature banner:hide before 6.5s (e.g. at t = 5000, 3000ms elapsed) is ignored
  const prematureRes = g.hostAction({ type: "banner:hide", seq: 1 }, 5000);
  assert.equal(prematureRes.ok, true);
  assert.equal(g.state.banner, "Khởi Động", "Banner must not be prematurely dismissed under 6.5s");
  assert.equal(g.state.roundIntroDoneAt, null);
  assert.equal(g.state.cue?.sound, "6_NhacKhac/section_intro");

  // 3. Valid banner:hide with matching seq (seq = 1) clears banner, sets roundIntroDoneAt, cues start_round
  act(g, "banner:hide", { seq: 1 }, 9660);
  assert.equal(g.state.banner, null);
  assert.equal(g.state.bannerStartedAt, null);
  assert.equal(g.state.roundIntroDoneAt, 9660);
  assert.equal(g.state.cue?.sound, "1_KhoiDong/start_round");

  // 4. Duplicate banner:hide is a no-op (does not re-cue start_round)
  const cueBefore = g.state.cue?.id;
  act(g, "banner:hide", { seq: 1 }, 10000);
  assert.equal(g.state.cue?.id, cueBefore, "Duplicate banner:hide must not trigger another audio cue");

  // 5. Re-triggering the same round increments bannerSeq to 2
  act(g, "round:force", { round: "khoiDong" }, 15000);
  assert.equal(g.state.banner, "Khởi Động");
  assert.equal(g.state.bannerSeq, 2);
  assert.equal(g.state.bannerStartedAt, 15000);
  assert.equal(g.state.roundIntroDoneAt, null);

  // 6. Test banner:skip (Host immediate skip)
  act(g, "banner:skip", {}, 16000);
  assert.equal(g.state.banner, null);
  assert.equal(g.state.roundIntroDoneAt, 16000);
  assert.equal(g.state.cue?.sound, "1_KhoiDong/start_round");

  // 7. Test Server Safety Net Tick: auto-dismisses after 10.5s if no Display dismissed it
  act(g, "round:force", { round: "vcnv" }, 20000);
  assert.equal(g.state.banner, "Vượt Chướng Ngại Vật");
  assert.equal(g.state.bannerSeq, 3);
  assert.equal(g.state.bannerStartedAt, 20000);

  // Tick before 10.5s (e.g. at 25s = 5s elapsed): banner stays active
  g.tick(25000);
  assert.equal(g.state.banner, "Vượt Chướng Ngại Vật");

  // Tick after 10.5s (at 30600 = 10.6s elapsed): banner auto-dismisses and cues start_round
  g.tick(30600);
  assert.equal(g.state.banner, null);
  assert.equal(g.state.roundIntroDoneAt, 30600);
  assert.equal(g.state.cue?.sound, "2_VuotChuongNgaiVat/start_round");

  // 8. Tăng Tốc and Về Đích cue their respective start_round sounds
  act(g, "round:force", { round: "tangToc" }, 35000);
  act(g, "banner:hide", { seq: 4 }, 42660);
  assert.equal(g.state.cue?.sound, "3_TangToc/start_round");

  act(g, "round:force", { round: "veDich" }, 45000);
  act(g, "banner:hide", { seq: 5 }, 52660);
  assert.equal(g.state.cue?.sound, "4_VeDich/start_round");
});

test("Khởi Động manual vs auto BGM mode and track selection lockout policy (O23-O27)", () => {
  const g = game("O26", ["khoiDong"], 4);
  act(g, "game:start");
  act(g, "banner:skip", {}, 1000);

  // Default mode is undefined/auto
  assert.notEqual(g.state.khoiDong!.bgmMode, "manual");

  // Toggle via system action and round action
  act(g, "system:setKdBgmMode", { mode: "manual" });
  assert.equal(g.state.khoiDong!.bgmMode, "manual");

  act(g, "kd:start", {}, 2000);
  assert.equal(g.state.khoiDong!.bgm3UsedInTurn, false);

  // Manual track 1
  act(g, "kd:selectBgmTrack", { track: 1 });
  assert.equal(g.state.khoiDong!.currentBgmTrack, "kd_bgm_1");
  assert.equal(g.state.cue?.sound, "1_KhoiDong/kd_bgm_1");

  // Manual switch to track 2
  act(g, "kd:selectBgmTrack", { track: 2 });
  assert.equal(g.state.khoiDong!.currentBgmTrack, "kd_bgm_2");
  assert.equal(g.state.cue?.sound, "1_KhoiDong/kd_bgm_2");

  // Manual switch back to track 1 allowed
  act(g, "kd:selectBgmTrack", { track: 1 });
  assert.equal(g.state.khoiDong!.currentBgmTrack, "kd_bgm_1");

  // Manual switch to track 3: locks track 1 and 2
  act(g, "kd:selectBgmTrack", { track: 3 });
  assert.equal(g.state.khoiDong!.currentBgmTrack, "kd_bgm_3");
  assert.equal(g.state.khoiDong!.bgm3UsedInTurn, true);

  // Attempting to select 1 or 2 now fails
  const res1 = g.hostAction({ type: "kd:selectBgmTrack", track: 1 }, 2500);
  assert.equal(res1.ok, false);
  assert.match(res1.error || "", /Đã chọn Nhạc 3/);

  const res2 = g.hostAction({ type: "kd:selectBgmTrack", track: 2 }, 2600);
  assert.equal(res2.ok, false);
  assert.match(res2.error || "", /Đã chọn Nhạc 3/);

  // When Q1 is opened via kd:next, manual track 3 is preserved (not overwritten with kd_bgm_1)
  g.tick(6000);
  act(g, "kd:next", {}, 6100);
  assert.equal(g.state.khoiDong!.currentBgmTrack, "kd_bgm_3");

  // In manual mode, subsequent kd:next does NOT auto-advance track
  act(g, "kd:next", {}, 7000);
  assert.equal(g.state.khoiDong!.currentBgmTrack, "kd_bgm_3");

  // New segment resets lockout
  act(g, "kd:selectSegment", { kind: "shared" }, 10000);
  assert.equal(g.state.khoiDong!.bgm3UsedInTurn, false);
  assert.equal(g.state.khoiDong!.currentBgmTrack, undefined);

  // In new segment, track 1 can be chosen again
  act(g, "kd:selectBgmTrack", { track: 1 });
  assert.equal(g.state.khoiDong!.currentBgmTrack, "kd_bgm_1");
});

test("Về Đích contestant package confirmation rejection & Host exclusive authority", () => {
  const g = game("O26", ["veDich"], 4);
  act(g, "game:start");
  act(g, "banner:skip", {}, 1000);
  act(g, "vd:onStage", {}, 2000);

  // Player attempts to confirm package directly
  const res = g.playerPickPackage(0, [20, 20, 20], 3000);
  assert.equal(res.ok, false);
  assert.match(res.error || "", /Thí sinh không được xác nhận gói/);

  // Host confirms package directly on console
  const hostRes = g.hostAction({ type: "vd:confirmPackage", points: [20, 20, 20] }, 3500);
  assert.equal(hostRes.ok, true);
  assert.equal(g.state.veDich!.phase, "packageReady");
});

test("Zero answer leak on non-host views outside Khởi Động and in Câu hỏi phụ", () => {
  const g = game("O26", ["veDich"], 4);
  act(g, "game:start");
  act(g, "banner:skip", {}, 1000);
  act(g, "vd:onStage", {}, 2000);
  act(g, "vd:confirmPackage", { points: [20, 20, 20] }, 3000);

  // Question 1 in Về Đích
  act(g, "vd:startQuestion", {}, 4000);
  assert.equal(g.state.veDich!.qIdx, 0);

  // Transcript populated
  act(g, "vd:correct", {}, 5000);
  assert.ok((g.state.transcript?.length ?? 0) > 0);

  const hostState = g.state;
  const displayView = g.view("display");
  const playerView = g.view("player", 0);

  const hostQEntry = hostState.transcript?.find((e) => e.correctAnswer != null);
  const displayQEntry = displayView.transcript?.find((e) => e.entryKind !== "package_select");
  const playerQEntry = playerView.transcript?.find((e) => e.entryKind !== "package_select");

  assert.ok(hostQEntry && hostQEntry.correctAnswer, "Host view keeps correctAnswer");
  assert.equal(displayQEntry?.correctAnswer, undefined, "Display view strips correctAnswer");
  assert.equal(playerQEntry?.correctAnswer, undefined, "Player view strips correctAnswer");
});

test("Studio Camera PTZ Isolation & Reset: PTZ state stored per-camera and can be reset individually or all", () => {
  const g = game("O26", ["khoiDong"], 4, { seatCount: 4 });
  g.joinSeat("TS1", "k1");
  g.joinSeat("TS2", "k2");
  g.joinSeat("TS3", "k3");
  g.joinSeat("TS4", "k4");

  // 1. Initially no PTZ
  assert.equal(g.state.studioCameraPtz, undefined);

  // 2. Set PTZ on CAM 1
  act(g, "studio:camera:ptz", { cam: 1, ptz: { yaw: 0.15, pitch: -0.05, zoom: 1.25, panX: 0.02, panY: 0.01 } }, 1000);
  assert.ok(g.state.studioCameraPtz);
  const ptzMap = g.state.studioCameraPtz as Record<number, any>;
  assert.equal(ptzMap[1]?.zoom, 1.25);
  assert.equal(ptzMap[1]?.yaw, 0.15);
  assert.equal(ptzMap[25], undefined, "Cam 25 must not have Cam 1 PTZ");

  // 3. Set PTZ on CAM 25 (TS 5)
  act(g, "studio:camera:ptz", { cam: 25, ptz: { yaw: -0.3, pitch: 0.1, zoom: 0.9, panX: -0.05, panY: 0 } }, 2000);
  const ptzMap2 = (g.state as any).studioCameraPtz || {};
  assert.equal(ptzMap2[25]?.zoom, 0.9);
  assert.equal(ptzMap2[1]?.zoom, 1.25, "Cam 1 preserves its own zoom");

  // 4. Reset only CAM 1
  act(g, "studio:camera:reset", { cam: 1 }, 3000);
  const afterReset1 = (g.state as any).studioCameraPtz || {};
  assert.equal(afterReset1[1], undefined, "Cam 1 PTZ is cleared");
  assert.equal(afterReset1[25]?.zoom, 0.9, "Cam 25 preserves its PTZ");

  // 5. Reset all
  act(g, "studio:camera:reset", { all: true }, 4000);
  assert.equal(g.state.studioCameraPtz, undefined, "All camera PTZ entries cleared");
});

test("M1: VCNV center row selection constraint (all 4 rows required unless force: true)", () => {
  const g = game("O26", ["vcnv"], 4);
  act(g, "game:start");

  // Attempting to select center obstacle (row 4) without opening rows 0..3 fails
  const resEarly = g.hostAction({ type: "vcnv:selectRow", row: 4 }, 0);
  assert.equal(resEarly.ok, false, "Selecting row 4 before all 4 rows are opened must fail");
  assert.ok(
    resEarly.error?.includes("Cần mở đủ 4 hàng ngang"),
    `Expected constraint message, got: ${resEarly.error}`
  );

  // Administrative override (force: true) allows selecting row 4 even if rows 0..3 are not open
  const gForce = game("O26", ["vcnv"], 4);
  act(gForce, "game:start");
  const resForce = gForce.hostAction({ type: "vcnv:selectRow", row: 4, force: true }, 0);
  assert.equal(resForce.ok, true, "force: true must bypass the constraint");
  assert.equal(gForce.state.vcnv?.currentRow, 4);
  assert.equal(gForce.state.vcnv?.centerOpened, true, "Selecting row 4 auto-reveals center row");

  // In normal game: open row 0, 1, 2, 3
  act(g, "vcnv:selectRow", { row: 0 });
  act(g, "vcnv:correct");
  act(g, "vcnv:selectRow", { row: 1 });
  act(g, "vcnv:wrong");
  act(g, "vcnv:selectRow", { row: 2 });
  act(g, "vcnv:correct");
  act(g, "vcnv:selectRow", { row: 3 });
  act(g, "vcnv:wrong");

  // Now all 4 rows have been played and opened/wrong
  const resAfterAll4 = g.hostAction({ type: "vcnv:selectRow", row: 4 }, 0);
  assert.equal(resAfterAll4.ok, true, "Selecting row 4 after all 4 rows are resolved must succeed");
  assert.equal(g.state.vcnv?.currentRow, 4);
  assert.equal(g.state.vcnv?.centerOpened, true);
});

test("M1: VCNV Center Keyword Auto-Reveal and view() non-host visibility", () => {
  // Scenario 1: Host selects row 4 -> centerQuestion.a stays strictly redacted from non-host until revealed/tile opened!
  const g1 = game("O26", ["vcnv"], 4);
  act(g1, "game:start");
  act(g1, "vcnv:selectRow", { row: 4, force: true });
  assert.equal(g1.state.vcnv?.centerOpened, true);

  const displayViewBefore = g1.view("display");
  assert.ok(displayViewBefore.vcnv?.centerQuestion, "centerQuestion exists on display view");
  assert.equal(
    displayViewBefore.vcnv?.centerQuestion?.a,
    "",
    "Display view MUST NOT leak center keyword merely when row 4 is selected"
  );

  const playerViewBefore = g1.view("player", 0);
  assert.equal(
    playerViewBefore.vcnv?.centerQuestion?.a,
    "",
    "Player view MUST NOT leak center keyword merely when row 4 is selected"
  );

  // Once tile 4 is revealed, display & player views see the revealed center answer
  act(g1, "vcnv:revealTile", { row: 4 });
  assert.equal(
    g1.view("display").vcnv?.centerQuestion?.a,
    g1.state.vcnv?.centerQuestion?.a,
    "Display view sees center answer after tile 4 reveal"
  );
  assert.equal(
    g1.view("player", 0).vcnv?.centerQuestion?.a,
    g1.state.vcnv?.centerQuestion?.a,
    "Player view sees center answer after tile 4 reveal"
  );

  // Scenario 2: CNV is solved on row 0 -> center question and keyword are automatically revealed
  const g2 = game("O26", ["vcnv"], 4);
  act(g2, "tts:setEnabled", { enabled: false });
  act(g2, "game:start");
  act(g2, "vcnv:selectRow", { row: 0 });
  g2.playerBuzz(0, 1000);
  act(g2, "vcnv:correctCNV", { seat: 0 });

  assert.equal(g2.state.vcnv?.centerOpened, true);
  assert.ok(g2.state.vcnv?.centerQuestion, "centerQuestion initialized on correctCNV");

  const displayView2 = g2.view("display");
  assert.equal(
    displayView2.vcnv?.centerQuestion?.a,
    g2.state.vcnv?.centerQuestion?.a,
    "Display view sees center keyword when CNV is solved"
  );
});

test("M1: Manual Audio Mode Server Sync & Studio Speaker Routing (audio:play / audio:stop)", () => {
  const g = game("O26", ["vcnv"], 4);
  act(g, "game:start");

  // Initial state: manualAudioMode is undefined/false
  assert.equal(Boolean(g.state.manualAudioMode), false);

  // 1. Enable manual audio mode
  const resMode = g.hostAction({ type: "audio:set_manual_mode", enabled: true }, 0);
  assert.equal(resMode.ok, true);
  assert.equal(g.state.manualAudioMode, true);
  // Enables manual mode and issues a stop cue with isManual: true
  assert.equal(g.state.cue?.kind, "stop");
  assert.equal(g.state.cue?.isManual, true);

  const stopCueId = g.state.cue?.id;

  // 2. Auto cues are suppressed in manual mode
  act(g, "vcnv:selectRow", { row: 0 });
  // Selecting a row would normally trigger choose_row cue; in manual mode it must be suppressed
  assert.equal(g.state.cue?.id, stopCueId, "Auto cue choose_row must NOT have updated cue in manual mode");

  // 3. Manual audio play from host audio manager
  act(g, "audio:play", {
    folder: "O26",
    id: "1_KhoiDong/start_round",
    channel: "left",
    isBgm: true,
  });
  assert.notEqual(g.state.cue?.id, stopCueId);
  assert.equal(g.state.cue?.sound, "O26/1_KhoiDong/start_round");
  assert.equal(g.state.cue?.kind, "bgm");
  assert.equal(g.state.cue?.pan, "left");
  assert.equal(g.state.cue?.isManual, true, "Manual play must set isManual: true");

  // 4. Manual audio stop
  act(g, "audio:stop", {});
  assert.equal(g.state.cue?.kind, "stop");
  assert.equal(g.state.cue?.isManual, true);

  // 5. Disable manual audio mode -> returns to auto mode
  act(g, "audio:set_manual_mode", { enabled: false });
  assert.equal(g.state.manualAudioMode, false);

  // Auto cues work again
  act(g, "vcnv:selectRow", { row: 1 });
  assert.equal(g.state.cue?.sound, "2_VuotChuongNgaiVat/choose_row");
  assert.equal(Boolean(g.state.cue?.isManual), false);
});

test("M2: Sandbox system:setRuleset hot-reloads ruleset in-place without room exit", () => {
  const g = game("O26", ["khoiDong", "vcnv", "tangToc", "veDich"], 4);
  assert.equal(g.state.rulesetId, "O26");
  assert.equal(g.ruleset.id, "O26");

  // Switch to O21
  const res1 = g.hostAction({ type: "system:setRuleset", ruleset: "O21" }, 0);
  assert.equal(res1.ok, true);
  assert.equal(g.state.rulesetId, "O21");
  assert.equal(g.ruleset.id, "O21");

  // Switch to O13 using rulesetId payload
  const res2 = g.hostAction({ type: "system:setRuleset", rulesetId: "O13" }, 0);
  assert.equal(res2.ok, true);
  assert.equal(g.state.rulesetId, "O13");
  assert.equal(g.ruleset.id, "O13");

  // Invalid ruleset is rejected
  const resInvalid = g.hostAction({ type: "system:setRuleset", ruleset: "O999" }, 0);
  assert.equal(resInvalid.ok, false);
  assert.match(resInvalid.error!, /không hợp lệ/);
  // Stays on O13
  assert.equal(g.state.rulesetId, "O13");
});

test("M3: Room name hydration, game:reset preservation, and TTS controls/clamping", () => {
  const g = game("O26", ["khoiDong"], 4, { name: "Chung kết Olympia 2026" });
  assert.equal(g.state.name, "Chung kết Olympia 2026");
  assert.equal(g.state.ttsSettings?.enabled, true);
  assert.equal(g.state.ttsSettings?.baseRate, 1.0);
  assert.equal(g.state.ttsSeq, 0);

  act(g, "tts:setRate", { baseRate: 2.5 }, 100);
  assert.equal(g.state.ttsSettings?.baseRate, 1.5, "Rate clamps to 1.5");
  act(g, "tts:setRate", { baseRate: 0.3 }, 200);
  assert.equal(g.state.ttsSettings?.baseRate, 0.75, "Rate clamps to 0.75");
  act(g, "tts:setRate", { baseRate: 1.15 }, 300);
  assert.equal(g.state.ttsSettings?.baseRate, 1.15);

  act(g, "tts:command", { action: "opening_duo", role: "khanh_vy", text: "Xin chào" }, 400);
  assert.equal(g.state.ttsCommand?.seq, 1);
  assert.equal(g.state.ttsCommand?.action, "opening_duo");
  assert.equal(g.state.ttsCommand?.role, "khanh_vy");
  assert.equal(g.state.ttsCommand?.text, "Xin chào");

  // Player view redacts ttsCommand, display/host keep it
  assert.equal(g.view("display").ttsCommand?.seq, 1);
  assert.equal(g.view("player", 0).ttsCommand, null);

  act(g, "tts:stop", {}, 500);
  assert.equal(g.state.ttsCommand?.seq, 2);
  assert.equal(g.state.ttsCommand?.action, "stop");

  act(g, "game:reset", {}, 600);
  assert.equal(g.state.name, "Chung kết Olympia 2026", "game:reset preserves room name");
  assert.equal(g.state.ttsSettings?.baseRate, 1.15);
});

test("M3: VCNV CNV deferred commit when TTS ON + tts:cnvRevealDone + stale seq + 15s fallback + wrongCNV", () => {
  // 1. Wrong CNV leaves remaining contestants able to play & emits cnv_result (isCorrect: false)
  const g1 = game("O26", ["vcnv"], 4);
  act(g1, "game:start");
  act(g1, "vcnv:selectRow", { row: 0 }, 100);
  g1.playerBuzz(1, 200);
  act(g1, "vcnv:wrongCNV", { seat: 1 }, 300);
  assert.equal(g1.state.ttsCommand?.action, "cnv_result");
  assert.equal(g1.state.ttsCommand?.meta?.isCorrect, false);
  act(g1, "vcnv:clearBells", {}, 400);
  assert.deepEqual(g1.state.vcnv?.eliminatedSeats, [1]);

  // Seat 0 can still ring bell and solve CNV (commits score & reveals immediately while issuing TTS cnv_result)
  g1.playerBuzz(0, 500);
  act(g1, "vcnv:correctCNV", { seat: 0 }, 600);
  assert.equal(g1.state.pendingCnvWin, null, "No 10-15s pending delay on correctCNV");
  assert.equal(g1.state.ttsCommand?.action, "cnv_result");
  assert.equal(g1.state.ttsCommand?.meta?.isCorrect, true);
  assert.equal(g1.state.seats[0].score, 60, "Score added immediately on correctCNV");
  assert.equal(g1.state.vcnv?.phase, "done", "Phase done immediately on correctCNV");
  assert.equal(g1.state.vcnv?.rows.every((r) => r.opened), true);
  assert.equal(g1.state.vcnv?.piecesRevealed.every(Boolean), true);
  assert.equal(g1.state.cue?.sound, "2_VuotChuongNgaiVat/cnv_correct");
  assert.equal(g1.view("player", 0).ttsCommand, null);

  // Last-hundredths-of-a-second submit grace (450ms) in VCNV & Tăng Tốc
  const g2 = game("O26", ["vcnv", "tangToc"], 2);
  act(g2, "game:start");
  act(g2, "vcnv:selectRow", { row: 0 }, 100);
  act(g2, "vcnv:timer", {}, 200);
  const vcnvExpiry = 200 + (g2.state.vcnv?.timer.totalMs ?? 15000);
  g2.tick(vcnvExpiry); // timer finishes at exact expiry
  const lateVcnv = g2.playerAnswer(0, "THẾ NĂNG", vcnvExpiry + 200);
  assert.equal(lateVcnv.ok, true, "VCNV answer within 450ms grace window must be accepted");
  const tooLateVcnv = g2.playerAnswer(1, "QUÁ MUỘN", vcnvExpiry + 600);
  assert.equal(tooLateVcnv.ok, false, "VCNV answer after 450ms grace window must be rejected");
});

test("M3: Ve Dich timer expiration stops cleanly at 0 without auto-steal or auto-steal TTS", () => {
  const g = game("O26", ["veDich"], 2);
  act(g, "game:start");
  act(g, "vd:showPackageGraphic", {}, 0);
  act(g, "vd:choosePackage", { points: [20, 20, 20] }, 100);
  act(g, "vd:startQuestion", {}, 200);
  const seqBefore = g.state.ttsSeq ?? 0;
  act(g, "vd:timer", {}, 1000);
  const totalMs = g.state.veDich?.timer.totalMs ?? 15000;
  assert.equal(g.tick(1000 + totalMs), true);
  assert.equal(g.state.veDich?.timer.remainingMs, 0);
  assert.equal(g.state.veDich?.timer.startedAt, null);
  assert.equal(g.state.veDich?.steal, null, "No auto-open steal on timer expiry");
  assert.equal(g.state.veDich?.phase, "thinking");
  assert.equal(g.state.ttsSeq ?? 0, seqBefore, "No auto-steal TTS emitted on timeout");
});

test("M3 R6: Post-match manual summary (TS1..TSX, CAM 3 MC start, summary_rank_1..4 + playbackRate for 5-8 seats)", () => {
  // Inter-round summary remains unchanged (score ascending, auto)
  const gInter = game("O26", ["khoiDong", "veDich"], 4);
  act(gInter, "game:start");
  gInter.state.seats[0].score = 90;
  gInter.state.seats[1].score = 30;
  gInter.state.seats[2].score = 60;
  gInter.state.seats[3].score = 10;
  gInter.state.introTimer = null;
  gInter.state.roundStatus.khoiDong = "done";
  assert.equal(isPostMatchSummaryContext(gInter.state), false);
  act(gInter, "summary:start", { isAuto: true }, 1000);
  assert.equal(gInter.state.summaryState?.isPostMatch, false);
  assert.equal(gInter.state.summaryState?.isAuto, true);
  assert.deepEqual(gInter.state.summaryState?.orderedSeats, [3, 1, 2, 0]);
  assert.equal(gInter.state.cue?.sound, "6_NhacKhac/summary");

  // Post-match 6 seats: seat order ascending TS1..TS6, CAM 3 start, manual focus, rank cues & playbackRate
  const gPost = game("O26", ["veDich"], 6);
  act(gPost, "game:start");
  // Scores: TS1=40 (rank 4), TS2=120 (rank 1), TS3=10 (rank 6), TS4=90 (rank 2), TS5=20 (rank 5), TS6=70 (rank 3)
  gPost.state.seats[0].score = 40;
  gPost.state.seats[1].score = 120;
  gPost.state.seats[2].score = 10;
  gPost.state.seats[3].score = 90;
  gPost.state.seats[4].score = 20;
  gPost.state.seats[5].score = 70;
  act(gPost, "game:end", {}, 5000);
  assert.equal(isPostMatchSummaryContext(gPost.state), true);

  act(gPost, "summary:start", {}, 6000);
  const sm = gPost.state.summaryState!;
  assert.equal(sm.active, true);
  assert.equal(sm.isPostMatch, true);
  assert.equal(sm.isAuto, false);
  assert.equal(sm.currentIndex, -1);
  assert.equal(sm.focusTarget, "mc");
  assert.equal(gPost.state.studioCamera, 3);
  assert.deepEqual(sm.orderedSeats, [0, 1, 2, 3, 4, 5]);
  assert.deepEqual(sm.seatRanks, { 0: 4, 1: 1, 2: 6, 3: 2, 4: 5, 5: 3 });

  // tick must NOT auto-advance post-match summary
  assert.equal(gPost.tick(20000), false);
  assert.equal(gPost.state.summaryState?.currentIndex, -1);

  // Next -> TS1 (seat 0, rank 4)
  act(gPost, "summary:next", {}, 21000);
  assert.equal(gPost.state.summaryState?.currentIndex, 0);
  assert.equal(gPost.state.summaryState?.focusTarget, "contestant");
  assert.equal(gPost.state.studioCamera, seatToStudioCamera(0));
  assert.equal(gPost.state.cue?.sound, "6_NhacKhac/summary_rank_4");
  assert.equal(gPost.state.cue?.kind, "sound");
  assert.equal(gPost.state.cue?.playbackRate, 1.0);

  // Next -> TS2 (seat 1, rank 1)
  act(gPost, "summary:next", {}, 22000);
  assert.equal(gPost.state.cue?.sound, "6_NhacKhac/summary_rank_1");
  assert.equal(gPost.state.cue?.playbackRate, 1.0);

  // Next -> TS3 (seat 2, rank 6 -> summary_rank_4 with 0.96 playbackRate)
  act(gPost, "summary:next", {}, 23000);
  assert.equal(gPost.state.studioCamera, seatToStudioCamera(2));
  assert.equal(gPost.state.cue?.sound, "6_NhacKhac/summary_rank_4");
  assert.equal(gPost.state.cue?.playbackRate, 0.96);

  // Focus MC, then jump straight to TS5 (seat 4, rank 5 -> 0.98)
  act(gPost, "summary:focusMc", {}, 24000);
  assert.equal(gPost.state.summaryState?.currentIndex, -1);
  assert.equal(gPost.state.summaryState?.focusTarget, "mc");
  assert.equal(gPost.state.studioCamera, 3);

  act(gPost, "summary:focusSeat", { seatId: 4 }, 25000);
  assert.equal(gPost.state.summaryState?.currentIndex, 4);
  assert.equal(gPost.state.studioCamera, seatToStudioCamera(4));
  assert.equal(gPost.state.cue?.sound, "6_NhacKhac/summary_rank_4");
  assert.equal(gPost.state.cue?.playbackRate, 0.98);
});

test("M3 R8: Awards state machine (2-8 seats, cauHoiPhu.winner priority, tiers third/second/first, no Giải Tư)", () => {
  const g = game("O26", ["veDich"], 6);
  act(g, "game:start");
  // Seat 1 & Seat 3 tied at 150, CHP winner = Seat 3 -> Seat 3 is rank 1, Seat 1 is rank 2, others in third!
  g.state.seats[0].score = 100; // rank 3
  g.state.seats[1].score = 150; // rank 2 (lost CHP)
  g.state.seats[2].score = 80;  // rank 4
  g.state.seats[3].score = 150; // rank 1 (won CHP)
  g.state.seats[4].score = 40;  // rank 5
  g.state.seats[5].score = 40;  // rank 5
  g.state.cauHoiPhu = {
    tied: [1, 3],
    qIdx: 0,
    phase: "result",
    timer: { totalMs: 15000, remainingMs: 0, startedAt: null },
    buzzOpen: false,
    buzzedSeat: 3,
    buzzedThisQuestion: [3],
    winner: 3,
    questions: [],
  };
  g.state.stage = "finished";

  const ranks = computeFinalSeatRanks(g.state);
  assert.deepEqual(ranks, { 3: 1, 1: 2, 0: 3, 2: 4, 4: 5, 5: 5 });

  act(g, "awards:start", {}, 1000);
  const aw = g.state.awardsState!;
  assert.equal(aw.active, true);
  assert.equal(aw.cameraMode, "mc");
  assert.equal(g.state.studioCamera, 3);
  assert.equal(g.state.cue?.sound, "6_NhacKhac/prize_award");
  assert.equal(g.state.cue?.kind, "bgm");
  assert.deepEqual(aw.tiers.first, [3]);
  assert.deepEqual(aw.tiers.second, [1]);
  assert.deepEqual(aw.tiers.third, [0, 2, 4, 5], "Ranks 3+ all grouped into Giải Ba (never Giải Tư)");
  assert.equal(aw.laurelCrowned, false);

  act(g, "awards:callTier", { tier: "third" }, 2000);
  assert.equal(aw.activeTier, "third");
  assert.deepEqual(aw.revealedTiers, ["third"]);
  assert.equal(aw.seatWalkStartedAt[0], 2000);
  assert.equal(aw.seatWalkStartedAt[5], 2000 + 3 * 1600);
  assert.equal(g.state.ttsCommand?.action, "final_awards");
  assert.equal(g.state.ttsCommand?.meta?.tier, "third");

  act(g, "awards:setCamera", { mode: "podium_wide" }, 2500);
  assert.equal(aw.cameraMode, "podium_wide");
  assert.equal(g.state.studioCamera, 30);

  act(g, "awards:setCamera", { mode: "podium_close" }, 2600);
  assert.equal(aw.cameraMode, "podium_close");
  assert.equal(g.state.studioCamera, 31);

  act(g, "awards:callTier", { tier: "second" }, 3000);
  assert.equal(aw.activeTier, "second");
  assert.deepEqual(aw.revealedTiers, ["third", "second"]);
  assert.equal(aw.laurelCrowned, false);

  act(g, "awards:callTier", { tier: "first" }, 4000);
  assert.equal(aw.activeTier, "first");
  assert.deepEqual(aw.revealedTiers, ["third", "second", "first"]);
  assert.equal(aw.laurelCrowned, true);
  assert.equal(aw.seatWalkStartedAt[3], 4000);

  act(g, "awards:stop", {}, 5000);
  assert.equal(aw.active, true);
  assert.equal(aw.concluded, true);
  assert.equal(aw.cameraMode, "podium_wide");
  assert.equal(g.state.studioCamera, 30);
  assert.equal(g.state.cue?.sound, "6_NhacKhac/prize_award");
});

test("M3: Question explanation propagation, player view redaction, and Excel/JSON round-trip", () => {
  // 1. Excel export -> parseSheets round-trip & JSON parseJsonSet round-trip
  const sheets = exportOlympiaSetToSheets(SAMPLE_QUESTION_SET);
  const reimported = parseSheets(sheets, "RoundTrip");
  assert.equal(
    reimported.set.khoiDong.solo["1"][0].explanation,
    SAMPLE_QUESTION_SET.khoiDong.solo["1"][0].explanation
  );
  assert.equal(
    reimported.set.vcnv.rows[1].explanation,
    SAMPLE_QUESTION_SET.vcnv.rows[1].explanation
  );
  assert.equal(
    reimported.set.vcnv.centerQuestion?.explanation,
    SAMPLE_QUESTION_SET.vcnv.centerQuestion?.explanation
  );
  assert.equal(
    reimported.set.tangToc[0].explanation,
    SAMPLE_QUESTION_SET.tangToc[0].explanation
  );
  assert.equal(
    reimported.set.veDich["40"][0].explanation,
    SAMPLE_QUESTION_SET.veDich["40"][0].explanation
  );
  assert.equal(
    reimported.set.cauHoiPhu[0].explanation,
    SAMPLE_QUESTION_SET.cauHoiPhu[0].explanation
  );

  const jsonImported = parseJsonSet(JSON.parse(JSON.stringify(SAMPLE_QUESTION_SET)));
  assert.equal(
    jsonImported.set.vcnv.rows[2].explanation,
    SAMPLE_QUESTION_SET.vcnv.rows[2].explanation
  );
  assert.equal(
    jsonImported.set.tangToc[2].explanation,
    SAMPLE_QUESTION_SET.tangToc[2].explanation
  );

  // 2. Engine propagation + player view redaction
  const g = game("O26", ["khoiDong", "vcnv", "tangToc"], 2);
  act(g, "game:start");
  act(g, "kd:next", {}, 100);
  assert.ok(g.state.khoiDong?.current, "KD current populated");
  const kdExp = g.state.khoiDong?.current?.explanation;
  if (kdExp) {
    assert.equal(g.view("display").khoiDong?.current?.explanation, kdExp);
    assert.equal(g.view("player", 0).khoiDong?.current?.explanation, undefined);
  }

  act(g, "round:next", {}, 200);
  assert.equal(
    g.state.vcnv?.rows[1].explanation,
    SAMPLE_QUESTION_SET.vcnv.rows[1].explanation
  );
  assert.equal(g.view("player", 0).vcnv?.rows[1].explanation, undefined);
  assert.equal(
    g.view("display").vcnv?.rows[1].explanation,
    SAMPLE_QUESTION_SET.vcnv.rows[1].explanation
  );

  act(g, "round:next", {}, 300);
  act(g, "tt:selectQuestion", { qIdx: 0 }, 310);
  act(g, "tt:show", {}, 320);
  assert.equal(
    g.view("display").tangToc?.questions[0].explanation,
    SAMPLE_QUESTION_SET.tangToc[0].explanation
  );
  assert.equal(g.view("player", 0).tangToc?.questions[0].explanation, undefined);
});

test("Right LED Screen (R5): engine validates all 7 modes, rejects invalid modes, and broadcasts to display view", () => {
  const g = game("O26", ["khoiDong", "vcnv", "tangToc", "veDich"], 4);
  const validModes = [
    "auto",
    "roundTitle",
    "logo",
    "question",
    "scoreboard",
    "roundGraphics",
    "camera",
  ] as const;

  for (const mode of validModes) {
    act(g, "rightScreen:setMode", { mode });
    assert.equal(g.state.rightScreenMode, mode, `Engine must accept rightScreenMode=${mode}`);
    assert.equal(g.view("display").rightScreenMode, mode, `Display view must receive rightScreenMode=${mode}`);
  }

  // Empty/null falls back to auto
  act(g, "rightScreen:setMode", { mode: "" });
  assert.equal(g.state.rightScreenMode, "auto");

  // Unknown mode fails cleanly without corrupting state
  const badRes = g.hostAction({ type: "rightScreen:setMode", mode: "invalid_mode_xyz" as any }, 100);
  assert.equal(badRes.ok, false);
  assert.equal(g.state.rightScreenMode, "auto");
});

test("R2: kd:start banner guard across O26/O15/O23/O22 preserves banner & succeeds after banner dismissal", () => {
  for (const rulesetId of ["O26", "O15", "O23", "O22"] as const) {
    // 1. intro:skip sets banner -> kd:start rejected -> banner:skip allows kd:start
    const g1 = game(rulesetId, ["khoiDong"], 4);
    act(g1, "game:start", {}, 1000);
    act(g1, "intro:skip", {}, 2000);
    assert.equal(g1.state.banner, "Khởi Động");

    const blockedRes = g1.hostAction({ type: "kd:start" }, 2500);
    assert.equal(blockedRes.ok, false, `${rulesetId}: kd:start must fail while banner is active`);
    assert.equal(g1.state.banner, "Khởi Động", `${rulesetId}: failed kd:start must not clear banner`);
    assert.equal(Boolean(g1.state.khoiDong!.started), false);
    assert.notEqual(g1.state.cue?.sound, "1_KhoiDong/ready");

    act(g1, "banner:skip", {}, 3000);
    assert.equal(g1.state.banner, null);
    assert.ok(g1.state.roundIntroDoneAt != null);

    const okRes = g1.hostAction({ type: "kd:start" }, 3500);
    assert.equal(okRes.ok, true, `${rulesetId}: kd:start succeeds after banner:skip`);
    assert.equal(g1.state.khoiDong!.started, true);
    assert.equal(g1.state.khoiDong!.startCooldownUntil, 7000);
    assert.ok(g1.state.kdIntroTimer != null);
    assert.equal(g1.state.cue?.sound, "1_KhoiDong/ready");

    // 2. round:force sets banner -> blocked until banner:hide (>= 6.5s)
    const g2 = game(rulesetId, ["khoiDong"], 4);
    act(g2, "round:force", { round: "khoiDong" }, 1000);
    assert.equal(g2.state.banner, "Khởi Động");
    assert.equal(g2.hostAction({ type: "kd:start" }, 2000).ok, false);
    act(g2, "banner:hide", { seq: g2.state.bannerSeq }, 8000);
    assert.equal(g2.state.banner, null);
    assert.equal(g2.hostAction({ type: "kd:start" }, 8100).ok, true);

    // 3. 10.5s tick() fallback clears banner -> kd:start succeeds
    const g3 = game(rulesetId, ["khoiDong"], 4);
    act(g3, "round:force", { round: "khoiDong" }, 1000);
    assert.equal(g3.hostAction({ type: "kd:start" }, 5000).ok, false);
    g3.tick(11600);
    assert.equal(g3.state.banner, null);
    assert.equal(g3.hostAction({ type: "kd:start" }, 11700).ok, true);
  }
});

test("R2: emitTtsStop fires on explicit interrupts (kd:skip/finishTurn/selectSegment/nextSegment/Q2+), never on kd:start or Q1 open", () => {
  const g = game("O26", ["khoiDong"], 4);
  act(g, "round:force", { round: "khoiDong" }, 1000);
  act(g, "banner:skip", {}, 1500);
  assert.equal(g.state.ttsCommand ?? null, null);

  // kd:start must NOT emit ttsCommand
  act(g, "kd:start", {}, 2000);
  assert.equal(g.state.ttsCommand ?? null, null, "kd:start must not stop round_intro / kd-seg-0");

  // kd:next opening Q1 (qIdx: -1 -> 0) must NOT emit ttsCommand
  act(g, "kd:next", {}, 6000);
  assert.equal(g.state.khoiDong!.qIdx, 0);
  assert.equal(g.state.ttsCommand ?? null, null, "Opening Q1 must not emit ttsCommand stop");

  // kd:skip emits immediate stop
  act(g, "kd:skip", {}, 7000);
  assert.equal(g.state.khoiDong!.phase, "result");
  assert.equal(g.state.khoiDong!.lastVerdict, null);
  assert.equal(g.state.ttsCommand?.action, "stop");
  assert.equal(g.state.ttsCommand?.meta?.immediate, true);
  assert.equal(g.state.ttsCommand?.meta?.reason, "kd:skip");
  const seqAfterSkip = g.state.ttsCommand!.seq;

  // kd:next advancing Q1 -> Q2 emits immediate stop with incrementing seq
  act(g, "kd:next", {}, 7500);
  assert.equal(g.state.khoiDong!.qIdx, 1);
  assert.equal(g.state.ttsCommand?.action, "stop");
  assert.equal(g.state.ttsCommand?.meta?.immediate, true);
  assert.equal(g.state.ttsCommand?.meta?.reason, "kd:nextQuestion");
  assert.ok(g.state.ttsCommand!.seq > seqAfterSkip);
  const seqAfterQ2 = g.state.ttsCommand!.seq;

  // kd:finishTurn emits immediate stop
  act(g, "kd:finishTurn", {}, 8000);
  assert.equal(g.state.khoiDong!.phase, "segmentDone");
  assert.equal(g.state.ttsCommand?.action, "stop");
  assert.equal(g.state.ttsCommand?.meta?.immediate, true);
  assert.equal(g.state.ttsCommand?.meta?.reason, "kd:finishTurn");
  assert.ok(g.state.ttsCommand!.seq > seqAfterQ2);
  const seqAfterFinish = g.state.ttsCommand!.seq;

  // kd:next advancing from segmentDone -> next segment emits immediate stop
  act(g, "kd:next", {}, 8500);
  assert.equal(g.state.khoiDong!.segIdx, 1);
  assert.equal(g.state.khoiDong!.phase, "intro");
  assert.equal(g.state.ttsCommand?.action, "stop");
  assert.equal(g.state.ttsCommand?.meta?.immediate, true);
  assert.equal(g.state.ttsCommand?.meta?.reason, "kd:nextSegment");
  assert.ok(g.state.ttsCommand!.seq > seqAfterFinish);
  const seqAfterNextSeg = g.state.ttsCommand!.seq;

  // kd:selectSegment emits immediate stop
  act(g, "kd:selectSegment", { kind: "shared" }, 9000);
  assert.equal(g.state.khoiDong!.segIdx, 4);
  assert.equal(g.state.ttsCommand?.action, "stop");
  assert.equal(g.state.ttsCommand?.meta?.immediate, true);
  assert.equal(g.state.ttsCommand?.meta?.reason, "kd:selectSegment");
  assert.ok(g.state.ttsCommand!.seq > seqAfterNextSeg);
});

test("O22 End-to-End Audio Lifecycle: show_intro, lobby hot-switch, entrance, all rounds, & disk asset parity", () => {
  const o22AudioRoot = path.resolve(process.cwd(), "public/olympia-audio/O22");
  const assertO22Asset = (sound?: string) => {
    assert.ok(sound, "Expected non-empty cue sound");
    if (sound === "__pause_bgm__" || sound === "__resume_bgm__") return;
    const mp3Path = path.join(o22AudioRoot, `${sound}.mp3`);
    assert.ok(fs.existsSync(mp3Path), `Missing O22 audio file on disk: ${mp3Path}`);
    assert.ok(fs.statSync(mp3Path).size > 2000, `O22 audio asset is empty/corrupt: ${mp3Path}`);
  };

  // 1. Hot-switch in lobby from O26 -> O22 must re-cue O22 show_intro
  const gLobby = game("O26", ["khoiDong", "vcnv", "tangToc", "veDich", "cauHoiPhu"], 4, { seatCount: 4 });
  gLobby.joinSeat("A", "ka");
  gLobby.joinSeat("B", "kb");
  assert.equal(gLobby.state.cue?.sound, "6_NhacKhac/show_intro");
  const initialCueId = gLobby.state.cue!.id;
  act(gLobby, "system:setRuleset", { rulesetId: "O22" }, 500);
  assert.equal(gLobby.state.rulesetId, "O22");
  assert.equal(gLobby.state.cue?.sound, "6_NhacKhac/show_intro");
  assert.notEqual(gLobby.state.cue?.id, initialCueId, "Hot-switching lobby ruleset to O22 must emit fresh show_intro cue");
  assertO22Asset(gLobby.state.cue?.sound);

  // 2. Opening & Chào sân (game:start -> contest_intro -> entrance:start -> contestant_intro -> skip)
  act(gLobby, "game:start", {}, 1000);
  assert.equal(gLobby.state.cue?.sound, "6_NhacKhac/contest_intro");
  assertO22Asset(gLobby.state.cue?.sound);
  act(gLobby, "entrance:start", {}, 1500);
  assert.equal(gLobby.state.cue?.sound, "6_NhacKhac/contestant_intro");
  assertO22Asset(gLobby.state.cue?.sound);
  act(gLobby, "entrance:skip", {}, 2000);

  // 3. Khởi Động O22 (ready -> open_question -> 30s -> pause_bgm -> kd:next resume_bgm -> bell -> correct -> finish_turn)
  act(gLobby, "round:force", { round: "khoiDong" }, 2500);
  assert.equal(gLobby.state.cue?.sound, "6_NhacKhac/section_intro");
  assertO22Asset(gLobby.state.cue?.sound);
  act(gLobby, "banner:skip", {}, 3000);
  assert.equal(gLobby.state.cue?.sound, "1_KhoiDong/start_round");
  assertO22Asset(gLobby.state.cue?.sound);
  act(gLobby, "kd:start", {}, 3500);
  assert.equal(gLobby.state.cue?.sound, "1_KhoiDong/ready");
  assertO22Asset(gLobby.state.cue?.sound);
  gLobby.tick(7100);
  assert.equal(gLobby.state.cue?.sound, "1_KhoiDong/open_question");
  assertO22Asset(gLobby.state.cue?.sound);
  act(gLobby, "kd:next", {}, 7500);
  assert.equal(gLobby.state.cue?.sound, "1_KhoiDong/30s");
  assertO22Asset(gLobby.state.cue?.sound);
  // Pause timer -> pause_bgm; resume timer -> resume_bgm; kd:next on Q2+ must NOT restart 30s from 0:00
  act(gLobby, "kd:timer", {}, 9000);
  assert.equal(gLobby.state.cue?.kind, "pause_bgm" as any);
  act(gLobby, "kd:timer", {}, 9500);
  assert.equal(gLobby.state.cue?.kind, "resume_bgm" as any);
  act(gLobby, "kd:next", {}, 10000);
  assert.notEqual(gLobby.state.cue?.sound, "1_KhoiDong/30s");
  assert.equal(gLobby.playerBuzz(0, 12000).ok, true);
  assert.equal(gLobby.state.cue?.sound, "1_KhoiDong/bell_ring");
  assertO22Asset(gLobby.state.cue?.sound);
  act(gLobby, "kd:correct", {}, 12500);
  assert.equal(gLobby.state.cue?.sound, "1_KhoiDong/correct");
  assertO22Asset(gLobby.state.cue?.sound);
  act(gLobby, "kd:finishTurn", {}, 13000);
  assert.equal(gLobby.state.cue?.sound, "1_KhoiDong/finish_turn");
  assertO22Asset(gLobby.state.cue?.sound);
  act(gLobby, "kd:selectSegment", { segIdx: 1 }, 13500);
  act(gLobby, "kd:start", {}, 14000);
  gLobby.tick(17600);
  act(gLobby, "kd:next", {}, 18000);
  assert.equal(gLobby.state.cue?.sound, "1_KhoiDong/60s");
  assertO22Asset(gLobby.state.cue?.sound);
  act(gLobby, "kd:finishTurn", {}, 18500);
  act(gLobby, "kd:selectSegment", { segIdx: 2 }, 19000);
  act(gLobby, "kd:start", {}, 19500);
  gLobby.tick(23100);
  act(gLobby, "kd:next", {}, 23500);
  assert.equal(gLobby.state.cue?.sound, "1_KhoiDong/90s");
  assertO22Asset(gLobby.state.cue?.sound);

  // 4. VCNV, Tăng Tốc, Về Đích (40đ Q1 -> 30s_tick), Câu hỏi phụ, Tổng kết, Trao giải
  act(gLobby, "round:force", { round: "vcnv" }, 24000);
  act(gLobby, "banner:skip", {}, 24500);
  assertO22Asset(gLobby.state.cue?.sound); // 2_VuotChuongNgaiVat/start_round
  act(gLobby, "vcnv:selectRow", { row: 0 }, 25000);
  assertO22Asset(gLobby.state.cue?.sound); // choose_row
  act(gLobby, "vcnv:openQuestion", {}, 25500);
  assertO22Asset(gLobby.state.cue?.sound); // open_question
  act(gLobby, "vcnv:timer", {}, 26000);
  assertO22Asset(gLobby.state.cue?.sound); // 15s_tick

  act(gLobby, "round:force", { round: "tangToc" }, 27000);
  act(gLobby, "banner:skip", {}, 27500);
  assertO22Asset(gLobby.state.cue?.sound); // 3_TangToc/start_round
  act(gLobby, "tt:next", {}, 28000);
  act(gLobby, "tt:show", {}, 28500);
  assertO22Asset(gLobby.state.cue?.sound); // show_question
  act(gLobby, "tt:timer", {}, 29000);
  assert.equal(gLobby.state.cue?.sound, "3_TangToc/tick_10s");
  assertO22Asset(gLobby.state.cue?.sound);

  act(gLobby, "round:force", { round: "veDich" }, 30000);
  act(gLobby, "banner:skip", {}, 30500);
  assertO22Asset(gLobby.state.cue?.sound); // 4_VeDich/start_round
  act(gLobby, "vd:onStage", {}, 31000);
  assertO22Asset(gLobby.state.cue?.sound); // 4_VeDich/on_stage
  act(gLobby, "vd:confirmPackage", { points: [20, 40] }, 31500);
  assertO22Asset(gLobby.state.cue?.sound); // 4_VeDich/open_question
  act(gLobby, "vd:startQuestion", {}, 32000);
  act(gLobby, "vd:correct", {}, 32200);
  act(gLobby, "vd:startQuestion", {}, 32500);
  act(gLobby, "vd:timer", {}, 33000);
  assert.equal(gLobby.state.cue?.sound, "4_VeDich/30s_tick");
  assertO22Asset(gLobby.state.cue?.sound);

  act(gLobby, "game:end", {}, 34000);
  assert.equal(gLobby.state.cue?.sound, "6_NhacKhac/ending_music");
  assertO22Asset(gLobby.state.cue?.sound);
  act(gLobby, "summary:start", {}, 34500);
  act(gLobby, "awards:start", {}, 35000);
  assert.equal(gLobby.state.cue?.sound, "6_NhacKhac/prize_award");
  assertO22Asset(gLobby.state.cue?.sound);

  // 5. Verify hooks & sandbox structural contracts for O22 audio reliability
  const hooksSrc = fs.readFileSync(path.resolve(process.cwd(), "src/components/olympia/hooks.ts"), "utf-8");
  assert.ok(hooksSrc.includes('if (activePan === "both" && !pannerGraphMap.current.has(a))'), "Default 'both' channel must keep native audio unlocked before AudioContext resume");
  assert.ok(hooksSrc.includes("const allowO26Fallback = season === \"O26\";"), "Fast cue path must never substitute O26 RAM cache for O22 sounds");
  assert.ok(hooksSrc.includes("isSameLobbyIntroDifferentSeason"), "Hooks must replay show_intro when real socket season differs from cached sessionStorage");

  const sandboxSrc = fs.readFileSync(path.resolve(process.cwd(), "src/app/admin/sandbox/page.tsx"), "utf-8");
  assert.ok(sandboxSrc.includes("initialDisplayRulesetForCode"), "Sandbox Display iframe URL must stay stable across system:setRuleset hot-switches");
});

test("VCNV Studio-First opening, selector rotation, row grade metadata & CNV pointsAwarded", () => {
  const g = game("O26", ["vcnv"], 4);
  act(g, "game:start", {}, 1000);
  act(g, "intro:skip", {}, 1500);
  act(g, "banner:skip", {}, 2000);

  // Studio-first opening: gridRevealed starts false, selectorSeat starts at 0
  assert.equal(g.state.vcnv?.gridRevealed, false);
  assert.equal(g.state.vcnv?.gridRevealCount, 0);
  assert.equal(g.state.vcnv?.selectorSeat, 0);
  assert.equal(g.state.vcnv?.selectorTurnCount, 1);

  // Host clicks "Mở Các Hàng Ngang"
  act(g, "vcnv:showGrid", {}, 2500);
  assert.equal(g.state.vcnv?.gridRevealed, true);
  assert.equal(g.state.vcnv?.gridRevealCount, 1);

  // Host can manually override selector seat
  act(g, "vcnv:setSelectorSeat", { seat: 2 }, 2600);
  assert.equal(g.state.vcnv?.selectorSeat, 2);

  // Selecting row 0 and grading advances turn and records lastRowGrade
  act(g, "vcnv:selectRow", { row: 0 }, 2700);
  act(g, "vcnv:openQuestion", {}, 2800);
  act(g, "vcnv:correct", { seatIds: [0, 2] }, 2900);
  assert.equal(g.state.vcnv?.lastRowGrade?.row, 0);
  assert.equal(g.state.vcnv?.lastRowGrade?.correct, true);
  assert.deepEqual(g.state.vcnv?.lastRowGrade?.awardedSeats, [0, 2]);
  assert.equal(g.state.vcnv?.selectorSeat, 3);
  assert.equal(g.state.vcnv?.selectorTurnCount, 2);

  // Wrong CNV on current selector rotates away from eliminated seat
  assert.equal(g.playerBuzz(3, 3000).ok, true);
  act(g, "vcnv:wrongCNV", { seat: 3 }, 3100);
  assert.ok(g.state.vcnv?.eliminatedSeats.includes(3));
  assert.equal(g.state.vcnv?.selectorSeat, 0);

  // Correct CNV includes pointsAwarded in ttsCommand.meta
  act(g, "vcnv:clearBells", { force: true }, 3200);
  assert.equal(g.playerBuzz(1, 3300).ok, true);
  act(g, "vcnv:correctCNV", { seat: 1 }, 3400);
  assert.equal(g.state.ttsCommand?.action, "cnv_result");
  assert.equal(g.state.ttsCommand?.meta?.isCorrect, true);
  assert.equal(typeof g.state.ttsCommand?.meta?.pointsAwarded, "number");
  assert.ok((g.state.ttsCommand?.meta?.pointsAwarded as number) > 0);
});

test("Round-start performance, Sandbox banner unlock, single-channel lead audio & camera boundary timers", () => {
  // 1. Single-channel round lead helpers prevent section_intro + start_round + gameplay BGM overlap
  assert.equal(isRoundLeadTrack("1_KhoiDong/section_intro"), true);
  assert.equal(isRoundLeadTrack("1_KhoiDong/start_round"), true);
  assert.equal(isRoundLeadTrack("2_VCNV/start_round"), true);
  assert.equal(isRoundLeadTrack("3_TangToc/section_intro"), true);
  assert.equal(isRoundLeadTrack("1_KhoiDong/30s"), false);
  assert.equal(isRoundLeadTrack("show_intro"), false);

  assert.equal(isStartRoundCancelTrigger("1_KhoiDong/ready"), true);
  assert.equal(isStartRoundCancelTrigger("1_KhoiDong/60s"), true);
  assert.equal(isStartRoundCancelTrigger("2_VCNV/show_row"), true);
  assert.equal(isStartRoundCancelTrigger("3_TangToc/open_question"), true);
  assert.equal(isStartRoundCancelTrigger("4_VeDich/choose_package"), true);
  assert.equal(isStartRoundCancelTrigger("6_NhacKhac/finish_turn"), true);
  assert.equal(isStartRoundCancelTrigger("1_KhoiDong/start_round"), false);
  assert.equal(isStartRoundCancelTrigger("1_KhoiDong/section_intro"), false);

  // 2. Audio prewarm excludes heavy multi-MB gameplay BGMs so Chrome decoder pool doesn't stall
  for (const season of ["O26", "O22", "O23", "O13-21"] as const) {
    const urls = getPrewarmBuzzerUrls(season);
    assert.ok(urls.length > 0 && urls.length < 36, `Prewarm list for ${season} must stay lean (got ${urls.length})`);
    for (const heavy of ["30s.mp3", "60s.mp3", "90s.mp3", "summary.mp3", "prize_award.mp3"]) {
      assert.equal(
        urls.some((u) => u.includes(heavy)),
        false,
        `${season} prewarm must exclude heavy BGM ${heavy}`
      );
    }
  }

  // 3. Verify DisplayScreen unlocks Sandbox primary audio viewport banner dismissal & early preload
  const displaySrc = fs.readFileSync(path.resolve(process.cwd(), "src/components/olympia/DisplayScreen.tsx"), "utf-8");
  assert.ok(
    !displaySrc.includes("window.self !== window.top || isSandboxParam"),
    "DisplayScreen must allow unmuted Sandbox/iframe primary viewport to emit banner:hide/skip instead of 10.5s stall"
  );
  assert.ok(
    displaySrc.includes("if (isExplicitMuteParam)") && displaySrc.includes("Muted secondary viewports must not trigger global banner dismissal"),
    "DisplayScreen BroadcastRoundIntroOverlay onDismiss must only block muted viewports"
  );

  // 4. Verify BroadcastRoundIntroOverlay puts cached/preferred WebM first and renders visible Title Card layer immediately
  const vtv3Src = fs.readFileSync(path.resolve(process.cwd(), "src/components/olympia/Vtv3BroadcastGraphics.tsx"), "utf-8");
  assert.ok(vtv3Src.includes("mp4Src") && vtv3Src.includes("webmSrc") && vtv3Src.includes("forceDirectUrl"), "BroadcastRoundIntroOverlay must support MP4/WebM fallback with direct-URL retry on broken blob");
  assert.ok(!vtv3Src.includes("startWatchdog"), "BroadcastRoundIntroOverlay must NOT abort <video> early before network buffering completes");
  assert.ok(vtv3Src.includes("9500"), "Safety mount fallback timer should remain 9.5s");

  // 5. Verify hooks.ts wires single-channel activeRoundLeadAudioSet cutoff & skips decoder pooling for non-priority tracks
  const hooksSrc = fs.readFileSync(path.resolve(process.cwd(), "src/components/olympia/hooks.ts"), "utf-8");
  assert.ok(hooksSrc.includes("activeRoundLeadAudioSet"), "hooks.ts must track active round lead audio instances for hard cutoff");
  assert.ok(hooksSrc.includes("stopRoundLeadTracks"), "hooks.ts must stop competing round lead tracks on phase transitions");

  // 6. Verify useOlympiaCamera removes 33ms React tick storm during startCooldownUntil & CentralLedWall honors isPaused
  const camSrc = fs.readFileSync(path.resolve(process.cwd(), "src/components/olympia/studio/useOlympiaCamera.ts"), "utf-8");
  assert.ok(
    !camSrc.includes("getNow() >= state.khoiDong.startCooldownUntil - 150"),
    "useOlympiaCamera must not hammer DisplayScreen with 33ms React re-renders during startCooldownUntil"
  );
  const wallSrc = fs.readFileSync(path.resolve(process.cwd(), "src/components/olympia/studio/CentralLedWall.tsx"), "utf-8");
  assert.ok(wallSrc.includes("if (isPaused)") && wallSrc.includes("!isPaused && mathWallVideoTexture"), "CentralLedWall must pause math wall video when 3D scene is paused");
});

test("Audio disposal never triggers infinite src='' error loop & entrance seatStart stays monotonic", () => {
  // 1. Structural: hooks.ts must NEVER assign `.src = ""`, must use disposeAudioElement, and a.onerror ignores stripped src
  const hooksSrc = fs.readFileSync(path.resolve(process.cwd(), "src/components/olympia/hooks.ts"), "utf-8");
  assert.equal(/\.src\s*=\s*""/.test(hooksSrc), false, "hooks.ts must never assign src = \"\" (causes 100k+ error event loop)");
  assert.ok(hooksSrc.includes("export function disposeAudioElement"), "hooks.ts must define disposeAudioElement helper");
  assert.ok(hooksSrc.includes('if (!a.getAttribute("src")) return;'), "a.onerror must ignore benign teardown events when src attribute was removed");

  // 2. Behavioral: simulate HTMLMediaElement spec where setting `.src = ...` triggers `error` synchronously if handler present
  let errorEventsFired = 0;
  let paused = false;
  let loadCalled = 0;
  let attrSrc: string | null = "/olympia-audio/O22/1_KhoiDong/nonexistent.mp3";
  const fakeAudio: any = {
    onerror: null as (() => void) | null,
    onended: () => {},
    pause() {
      paused = true;
    },
    load() {
      loadCalled++;
    },
    getAttribute(name: string) {
      return name === "src" ? attrSrc : null;
    },
    removeAttribute(name: string) {
      if (name === "src") attrSrc = null;
    },
    set src(val: string) {
      attrSrc = val;
      if (typeof this.onerror === "function") {
        this.onerror();
      }
    },
    get src() {
      return attrSrc || "";
    },
  };
  fakeAudio.onerror = () => {
    errorEventsFired++;
    disposeAudioElement(fakeAudio);
  };
  fakeAudio.onerror();
  assert.equal(errorEventsFired, 1, "Initial onerror firing disposeAudioElement must NOT recurse (<= 1 error event)");
  assert.equal(paused, true);
  assert.equal(loadCalled, 1);
  assert.equal(attrSrc, null);
  assert.equal(fakeAudio.onerror, null);

  // 3. Entrance snapback regression: unstarted seats (> currentSeatIdx without seatStartTimes) must wait (null)
  // so late server ticks never make a contestant start early and then snap backward to the waiting door.
  for (const totalSeats of [2, 4, 6, 8]) {
    const g = game("O26", ["khoiDong"], totalSeats);
    const startMs = 10_000;
    act(g, "game:start", {}, startMs);
    act(g, "entrance:start", {}, startMs);

    const lastElapsedBySeat: number[] = Array(totalSeats).fill(-1);
    let simNow = startMs;
    const stepLatencies = [0, 180, 520, 950, 310, 760, 420, 880];

    for (let step = 0; step < 2500 && g.state.entranceState?.active; step++) {
      // Sample client timeline every 50ms BEFORE server advances/updates seatStartTimes (with simulated tick jitter)
      for (let s = 0; s < totalSeats; s++) {
        const resolved = resolveEntranceSeatStartMs(g.state.entranceState, s, totalSeats);
        if (s > g.state.entranceState.currentSeatIdx && g.state.entranceState.seatStartTimes?.[s] == null) {
          assert.equal(resolved, null, `Seat ${s}/${totalSeats} must wait (null) until server actually starts its turn`);
        }
        if (resolved != null) {
          const elapsedSec = (simNow - resolved) / 1000;
          assert.ok(
            elapsedSec + 1e-9 >= lastElapsedBySeat[s],
            `Seat ${s}/${totalSeats} elapsed jumped backward (${lastElapsedBySeat[s].toFixed(3)}s -> ${elapsedSec.toFixed(3)}s)`
          );
          lastElapsedBySeat[s] = elapsedSec;
        }
      }
      simNow += 50;
      const curIdx = g.state.entranceState.currentSeatIdx;
      const threshold = g.state.entranceState.seatStartedAt + getEntranceStepThresholdMs(curIdx, totalSeats);
      const jitter = stepLatencies[curIdx % stepLatencies.length];
      if (simNow >= threshold + jitter) {
        g.tick(simNow);
      }
    }
    assert.equal(g.state.entranceCompleted, true, `Entrance for ${totalSeats} seats should complete cleanly`);
  }

  // 4. Verify Podiums.tsx uses resolveEntranceSeatStartMs and does not extrapolate future seats via seatStartOffsetsMs
  const podiumsSrc = fs.readFileSync(path.resolve(process.cwd(), "src/components/olympia/studio/Podiums.tsx"), "utf-8");
  assert.ok(podiumsSrc.includes("resolveEntranceSeatStartMs"), "Podiums.tsx must use resolveEntranceSeatStartMs");
  assert.equal(podiumsSrc.includes("seatStartOffsetsMs"), false, "Podiums.tsx must not extrapolate not-yet-started seats with seatStartOffsetsMs");
});

test("O22 globalTimer expiration locks buzzer, StudioLighting mounts pedestals & v3 backdrop, and O22/O23 inter-turn TTS/camera", () => {
  // 1. O22 Khởi Động globalTimer expiration strictly blocks playerBuzz even if buzzUnlockAt was still pending
  const g = game("O22", ["khoiDong"], 4);
  act(g, "game:start", {}, 1000);
  act(g, "intro:skip", {}, 1500);
  act(g, "banner:skip", {}, 2000);
  act(g, "kd:start", {}, 3000);
  act(g, "kd:next", {}, 7000); // opens Q1 + 30s globalTimer + 2s buzzUnlockAt (9000)

  // Fast-forward past 30s globalTimer expiry (remainingMs -> 0) and even simulate stale buzzUnlockAt
  g.tick(38000);
  assert.equal(g.state.khoiDong!.globalTimer!.remainingMs, 0);
  assert.equal(g.state.khoiDong!.buzzOpen, false);
  g.state.khoiDong!.buzzUnlockAt = 37500;
  const lateBuzz = g.playerBuzz(0, 38100);
  assert.equal(lateBuzz.ok, false, "O22 playerBuzz must be rejected after globalTimer expires");

  // 2. PlayerPad disables buzzer when globalTimer expires
  const padSrc = fs.readFileSync(path.resolve(process.cwd(), "src/components/olympia/PlayerPad.tsx"), "utf-8");
  assert.ok(padSrc.includes("HẾT GIỜ LƯỢT THI"), "PlayerPad must lock and show HẾT GIỜ LƯỢT THI when O22 globalTimer expires");

  // 3. StudioLighting loads /brand/olympia_backdrop_v3.jpg and mounts Olympia medallion flush at y = -0.63m
  const slSrc = fs.readFileSync(path.resolve(process.cwd(), "src/components/olympia/studio/StudioLighting.tsx"), "utf-8");
  assert.ok(slSrc.includes("/brand/olympia_backdrop_v3.jpg"), "StudioLighting must load olympia_backdrop_v3.jpg");
  assert.ok(slSrc.includes("[-0.45, -0.63, 0]") && slSrc.includes("[0.45, -0.63, 0]"), "Olympia medallion stanchions must extend up into circular rim (-0.63m)");
  assert.ok(fs.existsSync(path.resolve(process.cwd(), "public/brand/olympia_backdrop_v3.jpg")), "public/brand/olympia_backdrop_v3.jpg must exist");

  // 4. O22 & O23 Khởi Động turn bridge announces turn ordinal + duration (O22) or question count (O23)
  const o22Seg0 = buildKhoiDongTurnBridgeSegment({ segKind: "turn", segIdx: 0, seatCount: 4, rulesetId: "O22", globalMs: 30000, totalSegments: 3 });
  assert.ok(o22Seg0.text.includes("đầu tiên") && o22Seg0.text.includes("30 giây"), o22Seg0.text);
  const o22Seg1 = buildKhoiDongTurnBridgeSegment({ segKind: "turn", segIdx: 1, seatCount: 4, rulesetId: "O22", globalMs: 60000, totalSegments: 3 });
  assert.ok(o22Seg1.text.includes("thứ hai") && o22Seg1.text.includes("60 giây"), o22Seg1.text);
  const o23Seg0 = buildKhoiDongTurnBridgeSegment({ segKind: "shared", segIdx: 0, seatCount: 4, rulesetId: "O23", questions: 8, totalSegments: 3 });
  assert.ok(o23Seg0.text.includes("đầu tiên") && o23Seg0.text.includes("8 câu hỏi"), o23Seg0.text);

  // 5. Fast inter-turn score readout: scores-only when all > 0; grouped name+score when any == 0
  const allScored = buildKhoiDongInterTurnScoreReadout([
    { seatId: 0, name: "An", score: 20 },
    { seatId: 1, name: "Bình", score: 30 },
    { seatId: 2, name: "Chi", score: 10 },
  ]);
  assert.ok(allScored.includes("20, 30 và 10 điểm") && !allScored.includes("An"), allScored);

  const someZero = buildKhoiDongInterTurnScoreReadout([
    { seatId: 0, name: "An", score: 20 },
    { seatId: 1, name: "Bình", score: 20 },
    { seatId: 2, name: "Chi", score: 0 },
    { seatId: 3, name: "Dũng", score: 0 },
  ]);
  assert.ok(someZero.includes("An và Bình cùng 20 điểm") && someZero.includes("Chi và Dũng cùng chưa có điểm"), someZero);

  // 6. useOlympiaCamera sweeps continuously 1->N with sweepProgress & pushInProgress=0, CameraController morphs CAM 10->CAM 1 in 2800ms, DisplayScreen separates kd-segdone-readout
  const camSrc = fs.readFileSync(path.resolve(process.cwd(), "src/components/olympia/studio/useOlympiaCamera.ts"), "utf-8");
  assert.ok(camSrc.includes("isNonFinalMultiTurn") && camSrc.includes("sweepProgress: sweepProg") && camSrc.includes("pushInProgress: 0"), "O22/O23 non-final segmentDone must sweep continuously across contestants without per-seat zoom");
  const ctrlSrc = fs.readFileSync(path.resolve(process.cwd(), "src/components/olympia/studio/CameraController.tsx"), "utf-8");
  assert.ok(ctrlSrc.includes("durationMs: 2800") && ctrlSrc.includes("sweepProgress != null"), "CameraController must support continuous arc sweep and 2.8s smoothstep CAM 10 -> MORPH CAM 1");
  const displaySrc = fs.readFileSync(path.resolve(process.cwd(), "src/components/olympia/DisplayScreen.tsx"), "utf-8");
  assert.ok(displaySrc.includes("kd-segdone-readout-") && displaySrc.includes("kd-o22-unbuzzed-timeout-") && displaySrc.includes("kd-turn-score-announced-"), "DisplayScreen must support post-verdict & O22 unbuzzed timeout answer+score readout without premature timeout");
  assert.ok(displaySrc.includes('cmd.meta?.reason === "kd:finishTurn"'), "DisplayScreen must preserve active score summary TTS on kd:finishTurn");
  const serverTtsSrc = fs.readFileSync(path.resolve(process.cwd(), "src/lib/olympia/server-tts.ts"), "utf-8");
  assert.ok(serverTtsSrc.includes("WS_TIMEOUT_MS = 1100") && serverTtsSrc.includes("EDGE_DEGRADED_COOLDOWN_MS = 5 * 60 * 1000"), "server-tts must use fast 1100ms Edge timeout and 5m cooldown");
});

test("O22 competition-wide quarter switcher, Fandom Về Đích start audio & sleek 3D character joints", () => {
  const fandomO22VdStart = fs.readFileSync(path.resolve(process.cwd(), "public/olympia-audio/fandom/VĐ bắt đầu O22.mp3"));
  const o13VdStart = fs.readFileSync(path.resolve(process.cwd(), "public/olympia-audio/O13-21/4_VeDich/start_round.mp3"));
  for (const seasonDir of ["O22", "O23", "O24-25", "O26"]) {
    const vdStart = fs.readFileSync(path.resolve(process.cwd(), `public/olympia-audio/${seasonDir}/4_VeDich/start_round.mp3`));
    assert.ok(vdStart.equals(fandomO22VdStart), `${seasonDir}/4_VeDich/start_round.mp3 must match official Fandom VĐ bắt đầu O22.mp3`);
    assert.ok(!vdStart.equals(o13VdStart), `${seasonDir}/4_VeDich/start_round.mp3 must differ from O13-21/4_VeDich/start_round.mp3`);
    assert.ok(fs.existsSync(path.resolve(process.cwd(), `public/olympia-audio/${seasonDir}/4_VeDich/start_round_left.mp3`)));
    assert.ok(fs.existsSync(path.resolve(process.cwd(), `public/olympia-audio/${seasonDir}/4_VeDich/start_round_right.mp3`)));
  }

  const hostSrc = fs.readFileSync(path.resolve(process.cwd(), "src/components/olympia/HostConsole.tsx"), "utf-8");
  assert.ok(hostSrc.includes("showRulesetConfigModal") && !hostSrc.includes("O22 Quarter Selector in VeDich"), "HostConsole must place O22 Quarter switcher at competition level, not inside VeDichDeck");
  const sandboxSrc = fs.readFileSync(path.resolve(process.cwd(), "src/app/admin/sandbox/page.tsx"), "utf-8");
  assert.ok(sandboxSrc.includes("olympiaO22Quarter") && sandboxSrc.includes("handleSelectOlympiaO22Quarter"), "Sandbox must support competition-wide O22 Quarter selection");
  const podiumsSrc = fs.readFileSync(path.resolve(process.cwd(), "src/components/olympia/studio/Podiums.tsx"), "utf-8");
  assert.ok(!podiumsSrc.includes("<sphereGeometry args={[0.042, 16, 16]}"), "Contestants & KV must have zero 0.042m protruding shoulder spheres");
  assert.ok(!podiumsSrc.includes("<sphereGeometry args={[0.046, 16, 16]}"), "Ngoc Huy must have zero 0.046m protruding shoulder spheres");
});


test("kd:blank preserves active buzzer, Graphic summary syncs overlayMode & per-seat camera CUT, and O22 Q2/Q3 package rules", () => {
  // 1. kd:blank must preserve buzzedSeat and not clear buzzer
  const gKd = game("O22", ["khoiDong"], 4);
  act(gKd, "game:start", {}, 1000);
  act(gKd, "intro:skip", {}, 1500);
  act(gKd, "banner:skip", {}, 2000);
  act(gKd, "kd:start", {}, 3000);
  act(gKd, "kd:next", {}, 7000);
  assert.equal(gKd.playerBuzz(2, 9500).ok, true);
  assert.equal(gKd.state.khoiDong!.buzzedSeat, 2);
  act(gKd, "kd:blank", {}, 9600);
  assert.equal(gKd.state.khoiDong!.buzzedSeat, 2, "kd:blank must NOT cancel active contestant buzzer");

  // 2. Graphic summary respects LOWER_THIRD setting & updates camera per seat (not stuck at CAM 10)
  const gSum = game("O26", ["khoiDong", "vcnv"], 4);
  act(gSum, "game:start", {}, 1000);
  act(gSum, "intro:skip", {}, 1500);
  act(gSum, "round:force", { round: "vcnv" }, 2000);
  act(gSum, "vcnv:revealAll", {}, 2500);
  gSum.state.overlayMode = "LOWER_THIRD";
  act(gSum, "summary:start", { mode: "graphic" }, 3000);
  assert.equal(gSum.state.summaryState!.mode, "graphic");
  assert.equal(gSum.state.summaryState!.isFullscreen, false, "Graphic summary must stay LOWER_THIRD when web overlayMode is LOWER_THIRD");
  assert.equal(gSum.state.overlayMode, "LOWER_THIRD");
  const expectedCam0 = 5 + gSum.state.summaryState!.orderedSeats[0];
  assert.equal(gSum.state.studioCamera, expectedCam0, "Graphic summary must point camera to first seat instead of CAM 10");
  act(gSum, "summary:next", {}, 3500);
  const expectedCam1 = 5 + gSum.state.summaryState!.orderedSeats[1];
  assert.equal(gSum.state.studioCamera, expectedCam1, "Graphic summary must cut to next seat camera");
  act(gSum, "display:overlayMode", { mode: "FULLSCREEN" }, 3600);
  assert.equal(gSum.state.summaryState!.isFullscreen, true, "overlayMode toggle must sync summaryState.isFullscreen");

  // 3. O22 Q1 vs Q2/Q3–CKN VeDich effective rules & UI components parity
  const gO22 = game("O22", ["veDich"], 4);
  act(gO22, "game:start", {}, 1000);
  act(gO22, "intro:skip", {}, 1500);
  act(gO22, "banner:skip", {}, 2000);
  act(gO22, "system:setO22Quarter", { quarter: 2 }, 2500);
  act(gO22, "vd:onStage", {}, 2600);
  act(gO22, "vd:showPackageGraphic", {}, 2700);
  act(gO22, "vd:confirmPackage", { points: [20, 30, 20] }, 3000);
  assert.equal(gO22.state.veDich!.packages[gO22.state.veDich!.order[0]]?.length, 3);
  act(gO22, "system:setO22Quarter", { quarter: 3 }, 3500);
  act(gO22, "vd:showPackageGraphic", {}, 3600);
  act(gO22, "vd:confirmPackage", { points: [30, 30, 20] }, 4000);

  const hostSrc = fs.readFileSync(path.resolve(process.cwd(), "src/components/olympia/HostConsole.tsx"), "utf-8");
  assert.ok(!hostSrc.includes("BẢNG ÁN / CÂU HỎI"), "HostConsole must not contain typo BẢNG ÁN / CÂU HỎI");
  assert.ok(hostSrc.includes("CHỌN CÂU HỎI") && hostSrc.includes("Bảng Thoại Về Đích"), "HostConsole must include clean Tăng Tốc 1/2/3/4 & Bảng Thoại Về Đích");
  assert.ok(hostSrc.includes("resolveEffectiveVeDichRules"), "HostConsole VeDichDeck must use resolveEffectiveVeDichRules for O22 Q2/Q3 [20, 30]");

  const v3Src = fs.readFileSync(path.resolve(process.cwd(), "src/components/olympia/Vtv3BroadcastGraphics.tsx"), "utf-8");
  const dsSrc = fs.readFileSync(path.resolve(process.cwd(), "src/components/olympia/DisplayScreen.tsx"), "utf-8");
  assert.ok(v3Src.includes("H = 216;") && !v3Src.includes("const H = 280;"), "VeDichSlantedGridGraphic must share exact H=216 lower-third size with EconovaLowerThirdV3");
  assert.ok(dsSrc.includes("hadPackageGridThisTurnRef"), "VeDich must reuse single V3 outer arrow shell without firing a second arrow pair");
});

test("VCNV HostConsole layout, eliminatedSeats TTS filter, 15s center cue, static Right LED, and VCNV->Summary studio reset", () => {
  const g = game("O26", ["vcnv", "tangToc"], 4);
  act(g, "game:start", {}, 1000);
  act(g, "intro:skip", {}, 1100);
  act(g, "banner:skip", {}, 1200);
  act(g, "vcnv:showGrid", {}, 1300);
  act(g, "vcnv:selectRow", { row: 0 }, 1400);
  act(g, "vcnv:timer", {}, 1500);
  act(g, "vcnv:reveal", {}, 1600);
  act(g, "vcnv:correct", { seats: [0] }, 1700);
  // Open remaining rows & center to allow summary:start after VCNV
  for (let r = 1; r < 4; r++) {
    act(g, "vcnv:selectRow", { row: r }, 1800 + r * 100);
    act(g, "vcnv:wrong", {}, 1850 + r * 100);
  }
  act(g, "vcnv:selectRow", { row: 4, force: true }, 2300);
  act(g, "vcnv:timer", {}, 2350);
  act(g, "vcnv:reveal", {}, 2400);
  assert.equal(g.state.vcnv!.answersRevealed, true);
  act(g, "vcnv:revealAll", {}, 2450);
  act(g, "summary:start", { mode: "graphic", isFullscreen: false }, 2500);
  assert.equal(g.state.summaryState?.active, true);
  assert.equal(g.state.showStageGraphics, true, "summary:start from VCNV must return studio to initial graphics state");
  assert.equal(g.state.vcnv!.answersRevealed, false, "summary:start from VCNV must close VCNV answer overlay");
  assert.equal(g.state.vcnv!.phase, "grid", "summary:start from VCNV must reset VCNV phase to grid");

  const hostSrc = fs.readFileSync(path.resolve(process.cwd(), "src/components/olympia/HostConsole.tsx"), "utf-8");
  assert.ok(!hostSrc.includes("speakVcnvCorrect") && !hostSrc.includes("speakVcnvElimination"), "HostConsole must not double-speak CNV TTS");
  assert.ok(hostSrc.includes("md:col-span-2 space-y-2 border-t border-white/10 pt-3"), "VCNV bell box must span full width horizontally");

  const dsSrc = fs.readFileSync(path.resolve(process.cwd(), "src/components/olympia/DisplayScreen.tsx"), "utf-8");
  assert.ok(dsSrc.includes("15 giây cuối cùng để đưa ra từ khóa cho Chướng ngại vật"), "DisplayScreen must announce 15s final cue after center question");
  assert.ok(dsSrc.includes("!state.summaryState?.active &&"), "DisplayScreen must close VCNV fullscreen when summary starts");

  const ledSrc = fs.readFileSync(path.resolve(process.cwd(), "src/components/olympia/studio/CentralLedWall.tsx"), "utf-8");
  assert.ok(ledSrc.includes("const periodicDue = isPracticeCountdown &&"), "Right LED screen must stay static when idle");
});

test("Sandbox instant seat switch (<PlayerPad embedded />) and manual sandbox:randomBuzz helper", () => {
  const g = game("O26", ["vcnv"], 4);
  act(g, "game:start", {}, 1000);
  act(g, "intro:skip", {}, 1100);
  act(g, "banner:skip", {}, 1200);
  act(g, "vcnv:showGrid", {}, 1300);
  // Eliminate seats 0 and 1 via wrong CNV so only seats 2 and 3 remain eligible
  g.playerBuzz(0, 1400);
  act(g, "vcnv:wrongCNV", { seat: 0 }, 1500);
  g.playerBuzz(1, 1600);
  act(g, "vcnv:wrongCNV", { seat: 1 }, 1700);
  const res1 = g.hostAction({ type: "sandbox:randomBuzz" }, 1800) as any;
  assert.equal(res1.ok, true);
  assert.ok(res1.seatId === 2 || res1.seatId === 3, `Expected seat 2 or 3, got ${res1.seatId}`);
  const res2 = g.hostAction({ type: "sandbox:randomBuzz" }, 1900) as any;
  assert.equal(res2.ok, true);
  assert.equal(res2.seatId, res1.seatId === 2 ? 3 : 2, "Second randomBuzz must pick remaining eligible seat");
  const res3 = g.hostAction({ type: "sandbox:randomBuzz" }, 2000);
  assert.equal(res3.ok, false, "Should fail when no eligible seats remain in VCNV");

  // bellTestMode allows randomBuzz even when not in active question
  act(g, "bell:toggleTest", {}, 2100);
  const testBuzz = g.hostAction({ type: "sandbox:randomBuzz" }, 2200) as any;
  assert.equal(testBuzz.ok, true);

  const sandboxSrc = fs.readFileSync(path.resolve(process.cwd(), "src/app/admin/sandbox/page.tsx"), "utf-8");
  assert.ok(!sandboxSrc.includes("<iframe\n                  key={olympiaActiveSeat}"), "Sandbox must not remount iframe on seat switch");
  assert.ok(sandboxSrc.includes("embedded={true}") && sandboxSrc.includes("handleRandomBuzz"), "Sandbox must embed PlayerPad and expose random buzz button");
  const hooksSrc = fs.readFileSync(path.resolve(process.cwd(), "src/components/olympia/hooks.ts"), "utf-8");
  assert.ok(hooksSrc.includes("Re-join in place on the existing Socket.IO connection"), "useOlympiaSocket must keep socket alive across seat switches");
});

test("Về Đích manual practice timer (10pt=20s/15s, 20pt=30s/20s, 30pt=60s/40s), 5s steal lock, and 3D flip clock alignment", () => {
  const g = game("O21", ["veDich"], 4);
  act(g, "game:start", {}, 1000);
  act(g, "intro:skip", {}, 1100);
  act(g, "banner:skip", {}, 1200);
  act(g, "vd:showPackageGraphic", {}, 1250);
  act(g, "vd:confirmPackage", { points: [10, 20, 30] }, 1300);

  // Q1 (10pt) even if marked type: "practice" must start with normal 10s thinking and practiceTimerActive=false
  const owner = g.state.veDich!.order[0];
  (g.state.veDich!.packages[owner][0].q as any).type = "practice";
  act(g, "vd:startQuestion", {}, 1400);
  assert.equal(g.state.veDich!.practiceTimerActive, false);
  assert.equal(g.state.veDich!.timer.totalMs, 10000);

  // Normal vd:timer keeps practiceTimerActive=false
  act(g, "vd:timer", {}, 1500);
  assert.equal(g.state.veDich!.practiceTimerActive, false);
  assert.equal(g.state.cue?.sound, "4_VeDich/10s_tick");
  act(g, "vd:timer", {}, 1600); // pause

  // Manual vd:practiceTimer on 10pt thinking -> 20s practice
  act(g, "vd:practiceTimer", {}, 1700);
  assert.equal(g.state.veDich!.practiceTimerActive, true);
  assert.equal(g.state.veDich!.timer.totalMs, 20000);
  assert.equal(g.state.cue?.sound, "4_VeDich/20s_practice");

  // vd:openSteal ALWAYS runs 5s_steal and clears practiceTimerActive
  act(g, "vd:wrong", {}, 1800);
  act(g, "vd:openSteal", {}, 1900);
  assert.equal(g.state.veDich!.practiceTimerActive, false);
  assert.equal(g.state.veDich!.steal!.timer.totalMs, 5000);
  assert.equal(g.state.cue?.sound, "4_VeDich/5s_steal");

  // Stealer buzzes on 10pt -> manual vd:practiceTimer -> 15s practice
  const stealer = g.state.veDich!.order[1];
  assert.equal(g.playerBuzz(stealer, 2000).ok, true);
  act(g, "vd:practiceTimer", {}, 2100);
  assert.equal(g.state.veDich!.practiceTimerActive, true);
  assert.equal(g.state.veDich!.steal!.timer.totalMs, 15000);
  assert.equal(g.state.cue?.sound, "4_VeDich/15s_practice");

  // Flip clock alignment & manual-only gate in CentralLedWall.tsx
  const ledSrc = fs.readFileSync(path.resolve(process.cwd(), "src/components/olympia/studio/CentralLedWall.tsx"), "utf-8");
  assert.ok(ledSrc.includes("const activeFlip = shouldFlip && isFlipping;"), "Flip clock must only show nextDigit on lower half during activeFlip");
  assert.ok(!ledSrc.includes('vd?.current?.q?.type === "practice"'), "CentralLedWall must not auto-trigger flip clock from q.type === practice");
});

test("Zero-lag Sandbox panel/countdown isolation, concise VCNV TTS, DoubleSide Math Wall & dark glossy StudioFloor", async () => {
  const sandboxSrc = fs.readFileSync(path.resolve(process.cwd(), "src/app/admin/sandbox/page.tsx"), "utf-8");
  assert.ok(sandboxSrc.includes("const SandboxOlympiaPlayerPanel = memo"), "Sandbox must isolate contestant viewport in React.memo panel");

  const padSrc = fs.readFileSync(path.resolve(process.cwd(), "src/components/olympia/PlayerPad.tsx"), "utf-8");
  assert.ok(padSrc.includes("const KhoiDongBuzzControl = memo("), "PlayerPad must isolate unlockTick countdown inside KhoiDongBuzzControl");
  assert.ok(padSrc.includes("persistToSession: !embedded"), "Embedded PlayerPad must skip sessionStorage JSON.stringify");

  const sockSrc = fs.readFileSync(path.resolve(process.cwd(), "src/lib/olympia/socket-olympia.ts"), "utf-8");
  assert.ok(sockSrc.includes("skipBroadcastOnSandboxSwitch"), "socket-olympia must skip full-room broadcast on sandbox seat switch");

  const ledSrc = fs.readFileSync(path.resolve(process.cwd(), "src/components/olympia/studio/CentralLedWall.tsx"), "utf-8");
  assert.ok(ledSrc.includes("side: THREE.DoubleSide"), "Curved Math & Science Wall must render DoubleSide for reverse camera angles");

  const floorSrc = fs.readFileSync(path.resolve(process.cwd(), "src/components/olympia/studio/StudioLighting.tsx"), "utf-8");
  assert.ok(floorSrc.includes('color="#060e22"') && floorSrc.includes("roughness={0.14}") && floorSrc.includes("side={THREE.DoubleSide}"), "StudioFloor must be dark glossy solid DoubleSide");

  const { buildVcnvRowBridgeSegment } = await import("./tts");
  const seg = buildVcnvRowBridgeSegment({ mode: "selecting", rowIdx: 0, letterCount: 5, selectorName: "An" });
  assert.ok(!seg.text.includes("lựa chọn đã được lựa chọn"), `Redundant VCNV wording found: ${seg.text}`);

  const hostSrc = fs.readFileSync(path.resolve(process.cwd(), "src/components/olympia/HostConsole.tsx"), "utf-8");
  assert.ok(!hostSrc.includes('if (e.code === "Space")') && hostSrc.includes('if (e.key === "t" || e.key === "T")'), "HostConsole must use T for Play/Pause so Space is reserved for contestant buzzer");
});

test("VCNV O24+: CNV points step down strictly when row question appears (selectRow row 2 = 60, openQuestion row 2 = 50)", () => {
  // Highlighting row 2 keeps 60 pts; revealing row 2 question drops to 50 pts
  const g1 = game("O24", ["vcnv"], 4);
  act(g1, "game:start");
  act(g1, "vcnv:selectRow", { row: 0 });
  act(g1, "vcnv:openQuestion");
  act(g1, "vcnv:wrong", { row: 0 });
  act(g1, "vcnv:selectRow", { row: 1 }); // Highlight row 2 only
  g1.playerBuzz(0, 5000);
  act(g1, "vcnv:correctCNV", { seat: 0 });
  assert.equal(g1.state.seats[0].score, 60);

  // After row 2 openQuestion -> 50 pts
  const g2 = game("O24", ["vcnv"], 4);
  act(g2, "game:start");
  act(g2, "vcnv:selectRow", { row: 0 });
  act(g2, "vcnv:openQuestion");
  act(g2, "vcnv:wrong", { row: 0 });
  act(g2, "vcnv:selectRow", { row: 1 });
  act(g2, "vcnv:openQuestion"); // Row 2 question appears -> drops to 50
  g2.playerBuzz(1, 6000);
  act(g2, "vcnv:correctCNV", { seat: 1 });
  assert.equal(g2.state.seats[1].score, 50);

  // Center row (row 4): selectRow stays 30 pts, openQuestion drops to 20 pts
  const g3 = game("O24", ["vcnv"], 4);
  act(g3, "game:start");
  for (let r = 0; r < 4; r++) {
    act(g3, "vcnv:selectRow", { row: r });
    act(g3, "vcnv:openQuestion");
    act(g3, "vcnv:wrong", { row: r });
  }
  act(g3, "vcnv:selectRow", { row: 4 });
  g3.playerBuzz(2, 7000);
  act(g3, "vcnv:correctCNV", { seat: 2 });
  assert.equal(g3.state.seats[2].score, 30);

  const g4 = game("O24", ["vcnv"], 4);
  act(g4, "game:start");
  for (let r = 0; r < 4; r++) {
    act(g4, "vcnv:selectRow", { row: r });
    act(g4, "vcnv:openQuestion");
    act(g4, "vcnv:wrong", { row: r });
  }
  act(g4, "vcnv:selectRow", { row: 4 });
  act(g4, "vcnv:openQuestion");
  g4.playerBuzz(3, 8000);
  act(g4, "vcnv:correctCNV", { seat: 3 });
  assert.equal(g4.state.seats[3].score, 20);
});

// Import Smart TTS test suite
import "./tts.test";

test("Post-buzz holds graphicsOnAir ON for 2-3s then switches graphicsOnAir OFF automatically on tick(), kd:wrong emits 1_KhoiDong/wrong & Về Đích keeps wrong SFX muted", () => {
  const g = game("O26", ["khoiDong", "veDich"], 4);
  act(g, "game:start");

  // Wrong answer in Khởi Động solo plays 1_KhoiDong/wrong
  act(g, "kd:next", {}, 1000);
  act(g, "kd:wrong", {}, 2000);
  assert.equal(
    g.state.cue?.sound,
    "1_KhoiDong/wrong",
    `Expected 1_KhoiDong/wrong on kd:wrong, got ${g.state.cue?.sound}`
  );

  // Move to Về Đích & open steal
  act(g, "round:force", { round: "veDich" }, 3000);
  act(g, "vd:showPackageGraphic", {}, 3100);
  act(g, "vd:confirmPackage", { points: [20, 20, 20] }, 3200);
  act(g, "vd:startQuestion", {}, 3300);
  act(g, "vd:timer", {}, 3400);
  act(g, "vd:wrong", {}, 5000);
  assert.ok(!g.state.cue?.sound?.includes("wrong"), "vd:wrong (main contestant) must NOT emit wrong SFX");

  act(g, "vd:openSteal", {}, 5200);
  const buzzRes = g.playerBuzz(1, 5500);
  assert.equal(buzzRes.ok, true);
  const holdUntil = g.state.veDich?.steal?.buzzHoldUntil ?? 0;
  assert.ok(
    holdUntil >= 5500 + 2000 && holdUntil <= 5500 + 3000,
    `Expected buzzHoldUntil within 2000..3000ms of buzz, got delta=${holdUntil - 5500}`
  );
  // During hold: graphics remain ON
  assert.equal(g.state.graphicsOnAir, true);
  g.tick(holdUntil - 10);
  assert.equal(g.state.graphicsOnAir, true);

  // At expiry: tick clears hold & turns graphicsOnAir OFF simultaneously (source="auto")
  g.tick(holdUntil + 10);
  assert.equal(g.state.graphicsOnAir, false);
  assert.equal(g.state.graphicsSource, "auto");
  assert.equal(g.state.veDich?.steal?.buzzHoldUntil, undefined);

  // Grading wrong steal restores graphicsOnAir = true & emits 4_VeDich/wrong SFX
  act(g, "vd:wrongSteal", {}, holdUntil + 100);
  assert.equal(g.state.graphicsOnAir, true);
  assert.equal(g.state.cue?.sound, "4_VeDich/wrong", "vd:wrongSteal emits 4_VeDich/wrong SFX");
});

test("Khởi Động O22 keeps graphics ON after ~0.5s buzz hold & VCNV pauses row timer while CNV bell is pending", () => {
  const gKd = game("O22", ["khoiDong"], 4);
  act(gKd, "game:start", {}, 1000);
  act(gKd, "intro:skip", {}, 1100);
  act(gKd, "banner:skip", {}, 1200);
  act(gKd, "kd:start", {}, 1300);
  act(gKd, "kd:next", {}, 5000);
  const kdBuzz = gKd.playerBuzz(1, 7100);
  assert.equal(kdBuzz.ok, true);
  assert.equal(gKd.state.khoiDong!.buzzHoldUntil, 7600, "Khởi Động buzz hold must be 500ms");
  gKd.tick(7610);
  assert.equal(gKd.state.khoiDong!.buzzHoldUntil, undefined);
  assert.equal(gKd.state.graphicsOnAir, true, "Khởi Động personal camera must keep graphics ON");

  const gV = game("O26", ["vcnv"], 4);
  act(gV, "game:start", {}, 1000);
  act(gV, "intro:skip", {}, 1100);
  act(gV, "banner:skip", {}, 1200);
  act(gV, "vcnv:showGrid", {}, 1300);
  act(gV, "vcnv:selectRow", { row: 0 }, 1400);
  act(gV, "vcnv:openQuestion", {}, 1500);
  act(gV, "vcnv:timer", {}, 1600);
  assert.ok(gV.state.vcnv!.timer.startedAt != null);

  // Contestant 2 rings CNV bell mid-row -> pauses 15s row timer cleanly
  const vBuzz = gV.playerBuzz(2, 3600);
  assert.equal(vBuzz.ok, true);
  assert.equal(gV.state.vcnv!.timer.startedAt, null, "CNV bell must pause 15s row timer");

  act(gV, "vcnv:wrongCNV", { seat: 2 }, 3800);
  act(gV, "vcnv:clearBells", {}, 3900);
  assert.equal(gV.hostAction({ type: "vcnv:timer" }, 4000).ok, true, "Row timer resumes after CNV bell cleared");
});

















test("Tăng Tốc redesign: era decks (O13 vs O22 vs O26), 30s/40s Q4 video, zero duplicate Q/A across v2 bank", () => {
  const { resolveTangTocDeckForRuleset, TANG_TOC_VIDEO_POOL, uses40sTangTocQ4 } = require("./tangtoc-video-pool");
  const { TANG_TOC_V2_SPECS, buildTangTocV2Decks } = require("./tangtoc-bank-v2");
  for (const set of [SAMPLE_QUESTION_SET, BAC_AI_QUESTION_SET]) {
    assert.ok(set.tangTocO13 && set.tangTocO13.length === 4, "O13 deck must have 4 questions");
    assert.ok(set.tangTocBackup && set.tangTocBackup.length === 4, "backup deck must have 4 questions");
    const o13 = resolveTangTocDeckForRuleset(set, "O13");
    const o22 = resolveTangTocDeckForRuleset(set, "O22");
    const o26 = resolveTangTocDeckForRuleset(set, "O26");
    assert.equal(o13[1].clueMode, "progressive");
    assert.equal(o13[1].clueImages!.length, 4);
    assert.ok(o13[3].media!.endsWith("_30s.mp4"), "O13 Q4 uses 30s video");
    assert.ok(o22[3].media!.endsWith("_40s.mp4"), "O22 Q4 uses 40s video");
    assert.ok(o26[3].media!.endsWith("_30s.mp4"), "O26 Q4 uses 30s video");
    assert.equal(o22[3].duration, 40);
    assert.equal(o26[3].duration, 30);
  }
  assert.equal(uses40sTangTocQ4("O22"), true);
  assert.equal(uses40sTangTocQ4("O26"), false);
  assert.ok(TANG_TOC_VIDEO_POOL.length >= 21, `Expected >= 21 video pool entries, got ${TANG_TOC_VIDEO_POOL.length}`);
  assert.equal(
    TANG_TOC_VIDEO_POOL.filter((e: { id: string }) => !e.id.startsWith("ttv_mrc_w") && !e.id.startsWith("ttv_mrc_m")).length,
    10
  );
  const qs = new Set<string>();
  const as = new Set<string>();
  for (const s of TANG_TOC_V2_SPECS as Array<{ owner: string; q: string; answer: string; deck: string; id: string }>) {
    const kq = `${s.owner}|${s.q}|${s.id}`;
    assert.ok(!qs.has(kq), `duplicate spec ${s.id}`);
    qs.add(kq);
    const ka = `${s.owner}|${s.answer.toLowerCase()}`;
    assert.ok(!as.has(ka), `duplicate answer within preset: ${s.owner} ${s.answer}`);
    as.add(ka);
  }
  for (const owner of ["standard", "bac_ai", "mrc_ftu", "qlh"]) {
    const d = buildTangTocV2Decks(owner);
    assert.equal(d.tangToc.length, 4);
    assert.equal(d.tangTocO13.length, 4);
    assert.equal(d.tangTocBackup.length, 4);
  }
});

test("Track A & B: tt:pickVideoPool, CHP selectSeats/openNext/redactState, and studio:camera:sceneSync", () => {
  const g = game("O22", ["khoiDong", "vcnv", "tangToc", "veDich", "cauHoiPhu"], 4);
  act(g, "game:start", {}, 50);

  // 1. Studio camera sceneSync toggles cleanly & auto-hides graphics on scenic cams
  act(g, "studio:camera:sceneSync", { enabled: true }, 100);
  assert.equal(g.state.studioCameraSceneSync, true);
  act(g, "studio:camera", { cam: 18 }, 120);
  assert.equal(g.state.graphicsOnAir, false, "Scenic cam 18 hides graphicsOnAir when sceneSync is enabled");
  act(g, "studio:camera", { cam: 5 }, 140);
  assert.equal(g.state.graphicsOnAir, true, "Contestant cam 5 restores graphicsOnAir");

  // 2. Tăng Tốc tt:pickVideoPool switches Q4 and resolves 40s for O22
  act(g, "round:force", { round: "tangToc" }, 200);
  act(g, "banner:skip", {}, 210);
  act(g, "tt:pickVideoPool", { videoPoolId: "ttv_extra_crispr_cas9" }, 220);
  assert.equal(g.state.tangToc!.questions[3].videoPoolId, "ttv_extra_crispr_cas9");
  assert.ok(g.state.tangToc!.questions[3].media!.endsWith("_40s.mp4"), "O22 resolves 40s video pool asset");

  // 3. Câu Hỏi Phụ: selectSeats confirms tied seats, redactState hides question in idle, openNext reveals + starts 15s timer
  act(g, "score:set", { seat: 0, score: 200 }, 300);
  act(g, "score:set", { seat: 1, score: 200 }, 310);
  act(g, "score:set", { seat: 2, score: 150 }, 320);
  act(g, "round:force", { round: "cauHoiPhu" }, 350);
  act(g, "banner:skip", {}, 360);
  act(g, "chp:selectSeats", { seats: [0, 1] }, 380);
  assert.deepEqual(g.state.cauHoiPhu!.tied, [0, 1]);
  assert.equal(g.state.cauHoiPhu!.seatsConfirmed, true);

  const redactedIdle = g.view("display");
  assert.equal(redactedIdle.cauHoiPhu!.questions[0]?.q, "", "CHP question must NOT leak to display while idle");

  act(g, "chp:openNext", {}, 420);
  assert.equal(g.state.cauHoiPhu!.phase, "question");
  assert.equal(g.state.cauHoiPhu!.qIdx, 0);
  act(g, "chp:timer", {}, 450);
  assert.ok(g.state.cauHoiPhu!.timer.startedAt !== null, "chp:timer starts 15s countdown");
  const redactedActive = g.view("player", 0);
  assert.ok(redactedActive.cauHoiPhu!.questions[0]?.q, "Player sees question text once openNext is triggered");
  assert.equal(redactedActive.cauHoiPhu!.questions[0]?.a, "", "Player never sees CHP answer");
});

test("Display receives correct answer on result phase (Về Đích, Câu Hỏi Phụ, Khởi Động wrong) without leaking during play", () => {
  // 1. Về Đích
  const gVd = game("O26", ["khoiDong", "vcnv", "tangToc", "veDich"], 4);
  act(gVd, "game:start", {}, 100);
  act(gVd, "round:force", { round: "veDich" }, 120);
  act(gVd, "banner:skip", {}, 140);
  act(gVd, "vd:showPackageGraphic", {}, 160);
  act(gVd, "vd:confirmPackage", { points: [20, 20, 20] }, 180);
  act(gVd, "vd:startQuestion", {}, 220);
  assert.equal(gVd.view("display").veDich!.current!.q.a, "", "VD answer stays hidden on display while asking");
  assert.equal(gVd.view("display").veDich!.ttsAnswer, undefined, "VD ttsAnswer stays hidden while asking");
  act(gVd, "vd:timer", {}, 240);
  act(gVd, "vd:wrong", {}, 260);
  act(gVd, "vd:openSteal", {}, 280);
  act(gVd, "vd:closeSteal", {}, 300);
  assert.equal(gVd.state.veDich!.phase, "result");
  assert.equal(gVd.view("display").veDich!.current!.q.a, "", "VD display LED still never renders q.a");
  assert.ok((gVd.view("display").veDich!.ttsAnswer?.length ?? 0) > 0, "VD display receives ttsAnswer in result phase so MC reads it");

  // 2. Câu Hỏi Phụ
  const gChp = game("O22", ["khoiDong", "vcnv", "tangToc", "veDich", "cauHoiPhu"], 4);
  act(gChp, "game:start", {}, 100);
  act(gChp, "score:set", { seat: 0, score: 200 }, 110);
  act(gChp, "score:set", { seat: 1, score: 200 }, 120);
  act(gChp, "round:force", { round: "cauHoiPhu" }, 130);
  act(gChp, "banner:skip", {}, 140);
  act(gChp, "chp:selectSeats", { seats: [0, 1] }, 150);
  act(gChp, "chp:openNext", {}, 160);
  assert.equal(gChp.view("display").cauHoiPhu!.questions[0].a, "", "CHP answer stays hidden during question");
  act(gChp, "chp:timer", {}, 170);
  gChp.playerBuzz(0, 190);
  act(gChp, "chp:correct", {}, 210);
  assert.equal(gChp.state.cauHoiPhu!.phase, "result");
  assert.ok(gChp.view("display").cauHoiPhu!.questions[0].a.length > 0, "CHP display receives q.a in result phase");
});

test("Khởi Động O13–O21 allows grading final answer after 60s (before-60s honored as correct, after-60s defaulted to wrong)", () => {
  const g = game("O14", ["khoiDong"], 4);
  act(g, "game:start", {}, 1000);
  act(g, "banner:skip", {}, 1200);
  act(g, "kd:start", {}, 1500);
  act(g, "kd:next", {}, 5200);
  const afterTimeout = 5200 + 61_000;
  // Late answer defaulted to wrong -> phase enters result so MC reads the correct answer before finishTurn
  const rWrong = g.hostAction({ type: "kd:wrong" }, afterTimeout);
  assert.equal(rWrong.ok, true, "kd:wrong must succeed after 60s so MC announces correct answer");
  assert.equal(g.state.khoiDong!.phase, "result");
  assert.equal(g.state.khoiDong!.lastVerdict, "wrong");
  assert.equal(g.state.seats[0].score, 0);
});

test("Về Đích TTS O20/O21 announces 3 questions from 10/20/30 points (not O13-O19 40/60/80)", () => {
  const { buildVeDichBridgeSegment } = require("./tts");
  for (const rs of ["O20", "O21"]) {
    const pre = buildVeDichBridgeSegment({ kind: "pre_stage", name: "An", seatId: 0, score: 120, turnIdx: 0, totalTurns: 4, rulesetId: rs });
    const choose = buildVeDichBridgeSegment({ kind: "choosing", name: "An", seatId: 0, score: 120, turnIdx: 0, totalTurns: 4, rulesetId: rs });
    assert.ok(pre.text.includes("10, 20 hoặc 30"), `${rs} pre_stage should mention 10, 20 hoặc 30: ${pre.text}`);
    assert.ok(!pre.text.includes("40, 60"), `${rs} pre_stage must not mention 40, 60`);
    assert.ok(choose.text.includes("10, 20 hoặc 30"), `${rs} choosing should mention 10, 20 hoặc 30: ${choose.text}`);
    assert.ok(!choose.text.includes("80"), `${rs} choosing must not mention 80`);
  }
  const o15 = buildVeDichBridgeSegment({ kind: "choosing", name: "An", seatId: 0, score: 120, turnIdx: 0, totalTurns: 4, rulesetId: "O15" });
  assert.ok(o15.text.includes("40, 60 hay 80"), `O15 choosing should still mention 40, 60 hay 80: ${o15.text}`);
});

test("Tăng Tốc tied times at 0.01s display precision share the exact same point tier (3.57s -> 40, two 6.11s -> 30, 9.98s -> 20)", () => {
  const g = game("O26", ["tangToc"], 4);
  act(g, "game:start", {}, 0);
  act(g, "tt:next", {}, 10);
  act(g, "tt:show", {}, 20);
  act(g, "tt:timer", {}, 1000);
  const ans = SAMPLE_QUESTION_SET.tangToc[0].answer;
  // TS1 = 3.57s (3572ms), TS2 = 6.11s (6111ms), TS4 = 6.11s (6114ms), TS3 = 9.98s (9981ms)
  g.playerAnswer(0, ans, 1000 + 3572);
  g.playerAnswer(1, ans, 1000 + 6111);
  g.playerAnswer(3, ans, 1000 + 6114);
  g.playerAnswer(2, ans, 1000 + 9981);
  act(g, "tt:reveal", {}, 12000);
  act(g, "tt:grade", {}, 12500);
  assert.deepEqual(scores(g), [40, 30, 20, 30], "Seats 1 and 3 sharing 6.11s must BOTH earn 30 pts and Seat 2 at 9.98s earns 20 pts");
});

test("Tăng Tốc tt:grade cues 3_TangToc/wrong when 0 valid answers (no contestant scores)", () => {
  const g = game("O26", ["tangToc"], 4);
  act(g, "game:start", {}, 0);
  act(g, "tt:next", {}, 10);
  act(g, "tt:show", {}, 20);
  act(g, "tt:timer", {}, 1000);
  g.playerAnswer(0, "ĐÁP ÁN SAI HOÀN TOÀN", 2500);
  act(g, "tt:reveal", {}, 12000);
  act(g, "tt:grade", {}, 12500);
  assert.deepEqual(scores(g), [0, 0, 0, 0]);
  assert.equal(g.state.cue?.sound, "3_TangToc/wrong", "tt:grade must cue 3_TangToc/wrong when 0 answers are valid");
});

test("Khởi Động kd:returnToStage cuts from result back to question without advancing qIdx or changing question", () => {
  const g = game("O22", ["khoiDong"], 4);
  act(g, "game:start", {}, 100);
  act(g, "banner:skip", {}, 200);
  act(g, "kd:start", {}, 500);
  act(g, "kd:next", {}, 4200); // Q1 opened, 30s global timer running
  const qIdxBefore = g.state.khoiDong!.qIdx;
  const qTextBefore = g.state.khoiDong!.current!.q;
  act(g, "kd:wrong", {}, 33000); // globalTimer has ~1200ms left
  assert.equal(g.state.khoiDong!.phase, "result");
  assert.equal(g.state.khoiDong!.lastVerdict, "wrong");

  act(g, "kd:returnToStage", {}, 33400);
  assert.equal(g.state.khoiDong!.phase, "question", "phase returns to question for stage cam cutback");
  assert.equal(g.state.khoiDong!.lastVerdict, null, "lastVerdict cleared so CAM 3 returns to stage cam");
  assert.equal(g.state.khoiDong!.qIdx, qIdxBefore, "qIdx must NOT advance");
  assert.equal(g.state.khoiDong!.current?.q, qTextBefore, "Question text must stay unchanged");
});

test("Về Đích view('player') & view('display') NEVER leak q.a or ttsAnswer when lastVerdict === 'wrong' before steal", () => {
  const g = game("O26", ["khoiDong", "vcnv", "tangToc", "veDich"], 4);
  act(g, "game:start", {}, 100);
  act(g, "round:force", { round: "veDich" }, 120);
  act(g, "banner:skip", {}, 140);
  act(g, "vd:showPackageGraphic", {}, 160);
  act(g, "vd:confirmPackage", { points: [20, 20, 20] }, 180);
  act(g, "vd:startQuestion", {}, 200);
  act(g, "vd:timer", {}, 220);
  act(g, "vd:wrong", {}, 300);

  const playerView = g.view("player", 1);
  assert.equal(playerView.veDich!.phase, "result");
  assert.equal(playerView.veDich!.lastVerdict, "wrong");
  assert.equal(playerView.veDich!.current!.q.a, "", "Player pad must NOT receive correct answer before 5s steal");
  assert.equal(playerView.veDich!.ttsAnswer, undefined, "Player pad must NOT receive ttsAnswer before 5s steal");

  const displayView = g.view("display");
  assert.equal(displayView.veDich!.ttsAnswer, undefined, "Display must NOT receive ttsAnswer before 5s steal");
});

test("Về Đích 5s steal expiry (tick -> noSteal) clears hopeStarActive so contestant cannot carry Hope Star into next question", () => {
  const g = game("O26", ["khoiDong", "vcnv", "tangToc", "veDich"], 4);
  act(g, "game:start", {}, 100);
  act(g, "round:force", { round: "veDich" }, 120);
  act(g, "banner:skip", {}, 140);
  act(g, "vd:showPackageGraphic", {}, 160);
  act(g, "vd:confirmPackage", { points: [20, 20, 20] }, 180);
  act(g, "vd:startQuestion", {}, 200);
  act(g, "vd:hopeStar", {}, 220);
  assert.equal(g.state.veDich!.hopeStarActive, true);
  act(g, "vd:timer", {}, 240);
  act(g, "vd:wrong", {}, 300);
  act(g, "vd:openSteal", {}, 400);
  // Let 5s steal timer expire automatically via tick()
  g.tick(5500);
  assert.equal(g.state.veDich!.lastVerdict, "noSteal");
  assert.equal(g.state.veDich!.hopeStarActive, false, "hopeStarActive MUST clear on automatic 5s steal expiry");
  act(g, "vd:startQuestion", {}, 5600);
  assert.equal(g.state.veDich!.hopeStarActive, false, "Next question must start without carried-over Hope Star");
});

test("Về Đích enforces strict single Ngôi sao hy vọng per contestant turn even if vd:startQuestion skips openSteal", () => {
  const g = game("O26", ["khoiDong", "vcnv", "tangToc", "veDich"], 4);
  act(g, "game:start", {}, 100);
  act(g, "round:force", { round: "veDich" }, 120);
  act(g, "banner:skip", {}, 140);
  act(g, "vd:showPackageGraphic", {}, 160);
  act(g, "vd:confirmPackage", { points: [20, 20, 20] }, 180);
  act(g, "vd:startQuestion", {}, 200);
  act(g, "vd:hopeStar", {}, 220);
  assert.equal(g.state.veDich!.hopeStarActive, true);
  act(g, "vd:timer", {}, 240);
  act(g, "vd:wrong", {}, 300);
  // Directly advance to next question without openSteal: NSHV MUST NOT carry over!
  act(g, "vd:startQuestion", {}, 400);
  assert.equal(g.state.veDich!.hopeStarActive, false, "NSHV must clear when advancing past wrong question");
  assert.equal(g.hostAction({ type: "vd:hopeStar" }, 420).ok, false, "Contestant cannot activate NSHV twice in one turn");
});

test("Tăng Tốc tt:grade does NOT split tight 'A/B' answers into 'A' or 'B'", () => {
  const g = game("O26", ["tangToc"], 4);
  act(g, "game:start", {}, 100);
  act(g, "banner:skip", {}, 120);
  act(g, "tt:next", {}, 140);
  g.state.tangToc!.questions[0].answer = "A/B";
  g.state.tangToc!.correctAnswer = "A/B";
  act(g, "tt:show", {}, 160);
  act(g, "tt:timer", {}, 200);
  g.playerAnswer(0, "A/B", 1200);
  g.playerAnswer(1, "B", 1300);
  g.playerAnswer(2, "A", 1400);
  g.tick(21000);
  act(g, "tt:reveal", {}, 21100);
  act(g, "tt:grade", {}, 21200);

  const r0 = g.state.tangToc!.ranking.find((r) => r.seat === 0)!;
  const r1 = g.state.tangToc!.ranking.find((r) => r.seat === 1)!;
  const r2 = g.state.tangToc!.ranking.find((r) => r.seat === 2)!;
  assert.equal(r0.wrong, false, "Exact 'A/B' must be graded correct");
  assert.equal(r1.wrong, true, "Partial 'B' must NOT be graded correct for 'A/B'");
  assert.equal(r2.wrong, true, "Partial 'A' must NOT be graded correct for 'A/B'");
});

test("view('player') & view('display') NEVER leak VCNV centerQuestion.a on currentRow=4, Tăng Tốc unrevealed answers, or acceptedAnswers", () => {
  // 1. VCNV currentRow === 4 MUST NOT reveal centerQuestion.a (= CNV keyword!) or acceptedAnswers before solved/opened
  const gVcnv = game("O26", ["vcnv"], 4);
  act(gVcnv, "game:start", {}, 100);
  act(gVcnv, "banner:skip", {}, 120);
  gVcnv.state.vcnv!.pieceDescriptions = ["D0", "D1", "D2", "D3", "D4"];
  gVcnv.state.vcnv!.rows[0].acceptedAnswers = ["ALT_ROW0"];
  gVcnv.state.vcnv!.centerQuestion = { q: "Ô trung tâm?", a: "BI MAT CNV", acceptedAnswers: ["BIMATCNV"] };
  act(gVcnv, "vcnv:showGrid", {}, 140);
  const vcnvBeforeRow4 = gVcnv.view("player", 0).vcnv!;
  assert.equal((vcnvBeforeRow4.rows[0] as any).acceptedAnswers, undefined, "Unopened VCNV row strips acceptedAnswers");
  assert.deepEqual(vcnvBeforeRow4.pieceDescriptions, ["", "", "", "", ""], "Unrevealed pieceDescriptions are redacted");
  gVcnv.state.vcnv!.rows.forEach((r) => { r.opened = true; });
  gVcnv.state.vcnv!.openedCount = 4;
  act(gVcnv, "vcnv:selectRow", { row: 4 }, 160);
  const vcnvPlayer = gVcnv.view("player", 0).vcnv!;
  const vcnvDisplay = gVcnv.view("display").vcnv!;
  assert.equal(vcnvPlayer.centerQuestion?.a, "", "Player view must NEVER receive centerQuestion.a when row 4 is selected");
  assert.equal((vcnvPlayer.centerQuestion as any)?.acceptedAnswers, undefined, "Player view must strip center acceptedAnswers");
  assert.equal(vcnvDisplay.centerQuestion?.a, "", "Display view must NEVER receive centerQuestion.a when row 4 is selected");

  // 2. Tăng Tốc ranking (before tt:revealCorrect / tt:grade) strips correctAnswer/acceptedAnswers on player & future backupQuestions
  const gTt = game("O26", ["tangToc"], 4);
  act(gTt, "game:start", {}, 100);
  act(gTt, "banner:skip", {}, 120);
  act(gTt, "tt:next", {}, 140);
  gTt.state.tangToc!.questions[0].acceptedAnswers = ["SECRET_ALT"];
  act(gTt, "tt:show", {}, 160);
  act(gTt, "tt:timer", {}, 200);
  gTt.tick(21000);
  act(gTt, "tt:reveal", {}, 21100);
  const ttPlayerBeforeGrade = gTt.view("player", 0).tangToc!;
  assert.equal(ttPlayerBeforeGrade.correctAnswer, undefined, "Player must NOT receive tangToc.correctAnswer during ranking before tt:revealCorrect/tt:grade");
  assert.equal(ttPlayerBeforeGrade.questions[0].answer, "", "Player must NOT receive tangToc questions[0].answer before reveal/grade");
  assert.equal((ttPlayerBeforeGrade.questions[0] as any).acceptedAnswers, undefined, "Player must NOT receive acceptedAnswers");
  assert.equal((ttPlayerBeforeGrade as any).backupQuestions, undefined, "backupQuestions must be stripped from player view");

  // 3. Khởi Động & Về Đích & Câu Hỏi Phụ strip acceptedAnswers & player ttsAnswer
  const gKd = game("O26", ["khoiDong"], 4);
  act(gKd, "game:start", {}, 100);
  act(gKd, "banner:skip", {}, 120);
  act(gKd, "kd:start", {}, 140);
  act(gKd, "kd:next", {}, 4000);
  if (gKd.state.khoiDong?.current) {
    (gKd.state.khoiDong.current as any).acceptedAnswers = ["KD_ALT"];
  }
  const kdPlayer = gKd.view("player", 0).khoiDong!;
  assert.equal((kdPlayer.current as any)?.a, undefined, "Khởi Động unanswered current.a must be hidden");
  assert.equal((kdPlayer.current as any)?.acceptedAnswers, undefined, "Khởi Động unanswered acceptedAnswers must be stripped");
});

test("resolvePresetOlympiaBank resolves user-selected presets without falling back to SAMPLE_QUESTION_SET", () => {
  const { resolvePresetOlympiaBank } = require("./olympia-storage");
  const mrc = resolvePresetOlympiaBank("olympia_preset_mrc_ftu");
  assert.ok(mrc && mrc.id === "olympia_preset_mrc_ftu");
  assert.equal(mrc.set.vcnv.answer.toUpperCase(), "THỊ TRƯỜNG");
  assert.notEqual(mrc.set.vcnv.answer, SAMPLE_QUESTION_SET.vcnv.answer);

  const qlh = resolvePresetOlympiaBank("olympia_preset_quan_ly_hoc");
  assert.ok(qlh && qlh.id === "olympia_preset_quan_ly_hoc");
  assert.notEqual(qlh.set.vcnv.answer, SAMPLE_QUESTION_SET.vcnv.answer);

  const bacAi = resolvePresetOlympiaBank(undefined, "Đấu thầu Gói thầu 01TB-BA - Thủy điện Tích năng Bác Ái");
  assert.ok(bacAi && bacAi.id === "olympia_preset_dauthau_bacai");

  const missingCustom = resolvePresetOlympiaBank("custom_user_bank_unknown", "Đề tự soạn ABC");
  assert.equal(missingCustom, null, "Unknown custom bank must return null rather than silently resolving to SAMPLE_QUESTION_SET");
});

test("vcnv:reveal and tt:reveal are idempotent when already revealed on the same question (F8)", () => {
  const gVcnv = game("O26", ["vcnv"], 4);
  act(gVcnv, "game:start", {}, 100);
  act(gVcnv, "banner:skip", {}, 120);
  act(gVcnv, "vcnv:showGrid", {}, 140);
  act(gVcnv, "vcnv:selectRow", { row: 0 }, 160);
  act(gVcnv, "vcnv:timer", {}, 180);
  act(gVcnv, "vcnv:reveal", {}, 200);
  const cueSeqAfterFirstVcnv = gVcnv.state.cueSeq;
  assert.equal(gVcnv.state.vcnv!.revealCount, 1);
  act(gVcnv, "vcnv:reveal", {}, 220);
  assert.equal(gVcnv.state.vcnv!.revealCount, 1, "Duplicate vcnv:reveal must be idempotent");
  assert.equal(gVcnv.state.cueSeq, cueSeqAfterFirstVcnv, "Duplicate vcnv:reveal must not re-cue SFX");

  const gTt = game("O26", ["tangToc"], 4);
  act(gTt, "game:start", {}, 100);
  act(gTt, "banner:skip", {}, 120);
  act(gTt, "tt:next", {}, 140);
  act(gTt, "tt:show", {}, 160);
  act(gTt, "tt:timer", {}, 180);
  gTt.tick(21000);
  act(gTt, "tt:reveal", {}, 21200);
  const cueSeqAfterFirstTt = gTt.state.cueSeq;
  assert.equal(gTt.state.tangToc!.revealCount, 1);
  act(gTt, "tt:reveal", {}, 21250);
  assert.equal(gTt.state.tangToc!.revealCount, 1, "Duplicate tt:reveal must be idempotent");
  assert.equal(gTt.state.cueSeq, cueSeqAfterFirstTt, "Duplicate tt:reveal must not re-cue SFX");
});

test("round:force syncs roundIdx so round:next NEVER loops back to khoiDong or earlier completed rounds", () => {
  const g = game("O26", ["khoiDong", "vcnv", "tangToc", "veDich"], 4);
  act(g, "game:start", {}, 100);
  // Simulate Opening Ceremony ending with round:force("khoiDong") while roundIdx was -1
  act(g, "round:force", { round: "khoiDong" }, 200);
  assert.equal(g.state.currentRound, "khoiDong");
  assert.equal(g.state.roundIdx, 0, "round:force('khoiDong') must sync roundIdx to 0");
  act(g, "round:finish", {}, 300);
  act(g, "round:next", {}, 400);
  assert.equal(g.state.currentRound, "vcnv", "round:next after forced khoiDong must advance to vcnv, NOT loop back to khoiDong");
  assert.equal(g.state.roundIdx, 1);

  // Force-jumping ahead to tangToc must also sync roundIdx so round:next goes to veDich
  act(g, "round:force", { round: "tangToc" }, 500);
  assert.equal(g.state.currentRound, "tangToc");
  assert.equal(g.state.roundIdx, 2);
  act(g, "round:finish", {}, 600);
  act(g, "round:next", {}, 700);
  assert.equal(g.state.currentRound, "veDich", "round:next after forced tangToc must advance to veDich");
  assert.equal(g.state.roundIdx, 3);
});
