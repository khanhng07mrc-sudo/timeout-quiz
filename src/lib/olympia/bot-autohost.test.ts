import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { OlympiaGame } from "./engine";
import { SAMPLE_QUESTION_SET } from "./sample-questions";
import { estimateReadingMs, planNextAutoHostAction } from "./bot-autohost";
import { evaluateVeDichCameraState } from "../../components/olympia/studio/useOlympiaCamera";
import {
  chooseBotVeDichPackage,
  createBotProfile,
  createInitialMentalState,
  evaluateBotMentalState,
  formatNaturalSpokenAnswer,
} from "./bot-engine";

function makeActiveRoundGame(rulesetId: "O26" | "O14" | "O22" = "O26", round: "khoiDong" | "vcnv" | "tangToc" | "veDich" = "khoiDong") {
  const g = new OlympiaGame("SANDBOX", {
    rulesetId,
    rounds: ["khoiDong", "vcnv", "tangToc", "veDich"],
    questionSet: SAMPLE_QUESTION_SET,
    seatCount: 4,
    teams: [
      { name: "Bạn (TS1)" },
      { name: "Bot Tuần" },
      { name: "Bot Tháng" },
      { name: "Bot CKN" },
    ],
  });
  let now = 1_000_000;
  g.hostAction({ type: "game:start" }, now);
  now += 500;
  g.hostAction({ type: "round:force", round }, now);
  now += 500;
  g.hostAction({ type: "banner:skip" }, now);
  // Advance past post-banner MC lead-in breather (3.2s)
  now += 3500;
  return { g, now };
}

test("Non-repeating VTV3 Opening Ceremony: lobby -> game:start (once) -> 12s MC intro -> entrance:start -> round:force(R1) -> banner -> kd:start", () => {
  const g = new OlympiaGame("SANDBOX", {
    rulesetId: "O26",
    rounds: ["khoiDong", "vcnv", "tangToc", "veDich"],
    questionSet: SAMPLE_QUESTION_SET,
    seatCount: 4,
    teams: [{ name: "TS1" }, { name: "TS2" }, { name: "TS3" }, { name: "TS4" }],
  });
  const botSeats = new Set([1, 2, 3]);
  let now = 2_000_000;

  // 1. In Lobby: triggers game:start ONCE (exits lobby, sets introStandby=true, triggers 2-MC Opening Duo)
  const s1 = planNextAutoHostAction(g.state, botSeats, now);
  assert.equal(s1.step?.actionType, "game:start");
  assert.equal(g.hostAction({ type: "game:start" }, now).ok, true);
  assert.equal(g.state.stage, "playing");
  assert.equal(g.state.introStandby, true);

  // 2. At +5s during introStandby: MUST NOT jump to kd:start or repeat intro!
  const s2 = planNextAutoHostAction(g.state, botSeats, now + 5000);
  assert.equal(s2.step, null);

  // 3. At +12.5s: triggers entrance:start (contestant walk-down)
  now += 12500;
  const s3 = planNextAutoHostAction(g.state, botSeats, now);
  assert.equal(s3.step?.actionType, "entrance:start");
  assert.equal(g.hostAction({ type: "entrance:start" }, now).ok, true);
  assert.equal(g.state.entranceState?.active, true);

  // 4. While contestants walk down: waits patiently
  const s4 = planNextAutoHostAction(g.state, botSeats, now + 2000);
  assert.equal(s4.step, null);

  // 5. After entrance completes: waits until full 27.562s contestant_intro finishes, then triggers round:force("khoiDong")!
  g.state.entranceState = null;
  g.state.entranceCompleted = true;
  assert.equal(planNextAutoHostAction(g.state, botSeats, now + 20000).step, null);
  now += 28000;
  const s5 = planNextAutoHostAction(g.state, botSeats, now);
  assert.equal(s5.step?.actionType, "round:force");
  assert.equal(s5.step?.payload?.round, "khoiDong");
  assert.equal(g.hostAction({ type: "round:force", round: "khoiDong" }, now).ok, true);
  assert.equal(g.state.introStandby, false);
  assert.ok(g.state.banner, "official Round 1 intro banner must be active");

  // 6. While Round 1 banner is playing: waits patiently
  const s6 = planNextAutoHostAction(g.state, botSeats, now + 1000);
  assert.equal(s6.step, null);

  // 7. After banner completes + MC lead-in breather: finally starts kd:start!
  g.hostAction({ type: "banner:skip" }, now + 8000);
  const s7 = planNextAutoHostAction(g.state, botSeats, now + 11500);
  assert.equal(s7.step?.actionType, "kd:start");
});

test("End-of-round Summary -> Next Round -> Post-match Awards Ceremony runs automatically", () => {
  const { g, now: t0 } = makeActiveRoundGame("O26", "tangToc");
  let now = t0;
  const botSeats = new Set([0, 1, 2, 3]);
  const completedSummaries = new Set<string>();

  // Simulate Q4 of Tăng Tốc already graded
  g.state.tangToc!.qIdx = g.state.tangToc!.questions.length - 1;
  g.state.tangToc!.phase = "graded";
  g.state.seats[0].score = 120;
  g.state.seats[1].score = 90;
  g.state.seats[2].score = 60;
  g.state.seats[3].score = 40;

  // 1a. After Q4 is graded, Auto-Host calls `tt:next` first to exit Q4 answer-reveal cleanly back to 3D studio
  const sExit = planNextAutoHostAction(g.state, botSeats, now, completedSummaries);
  assert.equal(sExit.step?.actionType, "tt:next");
  assert.equal(g.hostAction({ type: "tt:next" }, now).ok, true);
  assert.equal(g.state.roundStatus.tangToc, "done");

  // 1b. Then triggers summary:start after Tăng Tốc finishes
  now += 2000;
  const s1 = planNextAutoHostAction(g.state, botSeats, now, completedSummaries);
  assert.equal(s1.step?.actionType, "summary:start");
  assert.equal(g.hostAction({ type: "summary:start" }, now).ok, true);
  assert.equal(g.state.summaryState?.active, true);

  // 2. Steps through summary:next until last seat, then summary:stop
  let guard = 0;
  while (g.state.summaryState?.active && guard++ < 10) {
    now += 3500;
    const stepEval = planNextAutoHostAction(g.state, botSeats, now, completedSummaries);
    assert.ok(stepEval.step);
    if (stepEval.step!.markSummaryRound) {
      completedSummaries.add(stepEval.step!.markSummaryRound);
    }
    assert.equal(g.hostAction({ type: stepEval.step!.actionType }, now).ok, true);
  }
  assert.equal(g.state.summaryState?.active, false);

  // 3. After summary completes -> automatically advances to Về Đích via round:force("veDich")!
  now += 2500;
  const sNext = planNextAutoHostAction(g.state, botSeats, now, completedSummaries);
  assert.equal(sNext.step?.actionType, "round:force");
  assert.equal(sNext.step?.payload?.round, "veDich");
  assert.equal(g.hostAction({ type: "round:force", round: "veDich" }, now).ok, true);
  assert.equal(g.state.currentRound, "veDich");

  // 4. Simulate Về Đích finished & summary done -> triggers awards:start -> third -> second -> champion
  g.hostAction({ type: "banner:skip" }, now + 100);
  now += 4000;
  g.state.veDich!.turnIdx = g.state.veDich!.order.length - 1;
  g.state.veDich!.phase = "seatDone";
  completedSummaries.add(`veDich:${g.state.roundIdx}`);

  const awStart = planNextAutoHostAction(g.state, botSeats, now, completedSummaries);
  assert.equal(awStart.step?.actionType, "awards:start");
  assert.equal(g.hostAction({ type: "awards:start" }, now).ok, true);

  const aw3 = planNextAutoHostAction(g.state, botSeats, now + 3500, completedSummaries);
  assert.equal(aw3.step?.actionType, "awards:callTier");
  assert.equal(aw3.step?.payload?.tier, "third");
  assert.equal(g.hostAction({ type: "awards:callTier", tier: "third" }, now + 3500).ok, true);

  const aw2 = planNextAutoHostAction(g.state, botSeats, now + 8000, completedSummaries);
  assert.equal(aw2.step?.payload?.tier, "second");
  assert.equal(g.hostAction({ type: "awards:callTier", tier: "second" }, now + 8000).ok, true);

  const aw1 = planNextAutoHostAction(g.state, botSeats, now + 13000, completedSummaries);
  assert.equal(aw1.step?.payload?.tier, "first");
  assert.equal(g.hostAction({ type: "awards:callTier", tier: "first" }, now + 13000).ok, true);
  assert.equal(g.state.awardsState?.laurelCrowned, true);
});

test("Dynamic reading rhythm estimateReadingMs scales naturally with text length & TTS mode", () => {
  const shortTts = estimateReadingMs("Thủ đô của Việt Nam là gì?", true);
  const longTts = estimateReadingMs(
    "Trong lịch sử đấu tranh dựng nước và giữ nước của dân tộc Việt Nam, chiến thắng nào vào năm 1954 đã kết thúc ách đô hộ của thực dân Pháp và mở ra kỷ nguyên mới?",
    true
  );
  const longSilent = estimateReadingMs(
    "Trong lịch sử đấu tranh dựng nước và giữ nước của dân tộc Việt Nam, chiến thắng nào vào năm 1954 đã kết thúc ách đô hộ của thực dân Pháp và mở ra kỷ nguyên mới?",
    false
  );
  assert.ok(longTts > shortTts + 2500, "longer question takes significantly longer to read with TTS");
  assert.ok(longTts > longSilent, "TTS reading takes longer than silent reading");
});

test("Khởi Động O26 solo enforces strict 5s timeout -> kd:wrong", () => {
  const { g, now: t0 } = makeActiveRoundGame("O26", "khoiDong");
  g.state.ttsSettings = { enabled: false, baseRate: 1 };
  let now = t0;
  const botSeats = new Set([0, 1, 2, 3]);

  assert.equal(g.hostAction({ type: "kd:start" }, now).ok, true);
  now += 4000;
  assert.equal(g.hostAction({ type: "kd:next" }, now).ok, true);

  const timerStep = planNextAutoHostAction(g.state, botSeats, now + 100);
  assert.equal(timerStep.step?.actionType, "kd:timer");
  assert.equal(g.hostAction({ type: "kd:timer" }, now + 100).ok, true);

  const mid = planNextAutoHostAction(g.state, botSeats, now + 2000);
  assert.equal(mid.step, null);

  const timeoutEval = planNextAutoHostAction(g.state, botSeats, now + 5200);
  assert.equal(timeoutEval.step?.actionType, "kd:wrong");
});

test("VCNV Auto-Host triggers vcnv:revealTile after horizontal row is opened", () => {
  const { g, now: t0 } = makeActiveRoundGame("O26", "vcnv");
  let now = t0;
  const botSeats = new Set([0, 1, 2, 3]);

  assert.equal(g.hostAction({ type: "vcnv:showGrid" }, now).ok, true);
  assert.equal(g.hostAction({ type: "vcnv:selectRow", row: 0 }, now + 500).ok, true);
  assert.equal(g.hostAction({ type: "vcnv:openQuestion" }, now + 1000).ok, true);
  assert.equal(g.hostAction({ type: "vcnv:timer" }, now + 1500).ok, true);
  const rowAns = g.state.vcnv!.rows[0].answer;
  g.playerAnswer(1, rowAns, now + 3000);
  assert.equal(g.hostAction({ type: "vcnv:reveal" }, now + 17000).ok, true);
  assert.equal(g.hostAction({ type: "vcnv:correct" }, now + 18000).ok, true);

  g.state.vcnv!.phase = "grid";
  g.state.vcnv!.piecesRevealed[0] = false;
  const tileEval = planNextAutoHostAction(g.state, botSeats, now + 19000);
  assert.equal(tileEval.step?.actionType, "vcnv:revealTile");
  assert.equal(tileEval.step?.payload?.row, 0);
});

test("Auto-Host cleanly PAUSES for Human TS1 solo Khởi Động turn", () => {
  const { g, now: t0 } = makeActiveRoundGame("O26", "khoiDong");
  let now = t0;
  const botSeats = new Set([1, 2, 3]); // TS1 (0) is Human!

  const e1 = planNextAutoHostAction(g.state, botSeats, now);
  assert.equal(e1.step?.actionType, "kd:start");
  assert.equal(g.hostAction({ type: "kd:start" }, now).ok, true);

  const e2 = planNextAutoHostAction(g.state, botSeats, now + 500);
  assert.equal(e2.step?.actionType, "kd:next");
  now += 500 + (e2.step?.delayMs ?? 4000);
  assert.equal(g.hostAction({ type: "kd:next" }, now).ok, true);

  const e3Timer = planNextAutoHostAction(g.state, botSeats, now + 500);
  assert.equal(e3Timer.step?.actionType, "kd:timer");
  assert.equal(g.hostAction({ type: "kd:timer" }, now + 500).ok, true);

  const e3 = planNextAutoHostAction(g.state, botSeats, now + 1000);
  assert.equal(e3.step, null);
  assert.equal(e3.waitingForHuman, true);
});

test("Auto-Host drives Về Đích O14 Bot turn (onStage -> showPackage -> Bot picks 4q -> startQuestion -> timer -> wrong -> openSteal)", () => {
  const { g, now: t0 } = makeActiveRoundGame("O14", "veDich");
  let now = t0;
  const botSeats = new Set([0, 1, 2, 3]);

  assert.equal(planNextAutoHostAction(g.state, botSeats, now).step?.actionType, "vd:onStage");
  assert.equal(g.hostAction({ type: "vd:onStage" }, now).ok, true);

  now += 1500;
  assert.equal(planNextAutoHostAction(g.state, botSeats, now).step?.actionType, "vd:showPackageGraphic");
  assert.equal(g.hostAction({ type: "vd:showPackageGraphic" }, now).ok, true);

  const bot0 = createBotProfile(0, "chung_ket_nam", true);
  const mental = evaluateBotMentalState(bot0, createInitialMentalState(), {
    round: "veDich",
    seatScore: 100,
    leaderScore: 150,
  });
  const pts = chooseBotVeDichPackage({
    profile: bot0,
    mentalEval: mental,
    rulesetId: "O14",
    seatScore: 100,
    leaderScore: 150,
  });
  assert.equal(pts.length, 4);
  assert.equal(g.hostAction({ type: "vd:confirmPackage", points: pts }, now).ok, true);

  now += 1600;
  assert.equal(planNextAutoHostAction(g.state, botSeats, now).step?.actionType, "vd:startQuestion");
  assert.equal(g.hostAction({ type: "vd:startQuestion" }, now).ok, true);

  now += 1800;
  assert.equal(planNextAutoHostAction(g.state, botSeats, now).step?.actionType, "vd:timer");
  assert.equal(g.hostAction({ type: "vd:timer" }, now).ok, true);

  assert.equal(g.hostAction({ type: "vd:wrong" }, now + 2000).ok, true);
  assert.equal(planNextAutoHostAction(g.state, botSeats, now + 2500).step?.actionType, "vd:openSteal");
});

test("VCNV strictly blocks CNV bell before grid/graphics open, after solved, auto-clears judged-wrong bells, and supports global Undo", () => {
  const { g, now } = makeActiveRoundGame("O26", "vcnv");
  const botSeats = new Set([0, 1, 2, 3]);

  // Before grid is revealed -> bell MUST be blocked
  g.state.vcnv!.gridRevealed = false;
  assert.equal(g.playerBuzz(0, now + 50).ok, false);

  // Reveal grid, hide graphics -> bell MUST be blocked
  assert.equal(g.hostAction({ type: "vcnv:showGrid" }, now + 100).ok, true);
  g.state.graphicsOnAir = false;
  assert.equal(g.playerBuzz(0, now + 150).ok, false);

  // Restore graphics -> bell succeeds
  g.state.graphicsOnAir = true;
  assert.equal(g.playerBuzz(1, now + 200).ok, true);

  // Judge wrong -> Auto-Host automatically emits vcnv:clearBells!
  assert.equal(g.hostAction({ type: "vcnv:wrongCNV", seat: 1 }, now + 300).ok, true);
  const clearEval = planNextAutoHostAction(g.state, botSeats, now + 400);
  assert.equal(clearEval.step?.actionType, "vcnv:clearBells");
  assert.equal(g.hostAction({ type: "vcnv:clearBells" }, now + 500).ok, true);
  assert.equal(g.state.vcnv!.bells.length, 0);

  // Another seat rings and gets judged CORRECT -> VCNV stops immediately & blocks further bells or rows
  assert.equal(g.playerBuzz(2, now + 600).ok, true);
  assert.equal(g.hostAction({ type: "vcnv:correctCNV", seat: 2 }, now + 700).ok, true);
  assert.equal(g.state.vcnv!.phase, "done");
  assert.equal(g.state.roundStatus.vcnv, "done");
  assert.equal(g.playerBuzz(3, now + 800).ok, false);
  assert.equal(g.hostAction({ type: "vcnv:selectRow", row: 0 }, now + 850).ok, false);

  // Global system:undo reverses vcnv:correctCNV and re-enables buzzing!
  assert.equal(g.hostAction({ type: "system:undo" }, now + 900).ok, true);
  assert.equal(g.state.vcnv!.solvedBy, null);
  assert.notEqual(g.state.vcnv!.phase, "done");
  assert.equal(g.playerBuzz(3, now + 950).ok, true);
});

test("Tăng Tốc Auto-Host strictly waits until timer expires before tt:reveal (never reveals early even if all bots submitted)", () => {
  const { g, now: t0 } = makeActiveRoundGame("O26", "tangToc");
  let now = t0;
  const botSeats = new Set([0, 1, 2, 3]);

  assert.equal(g.hostAction({ type: "tt:next" }, now).ok, true);
  assert.equal(g.hostAction({ type: "tt:show" }, now + 100).ok, true);
  assert.equal(g.hostAction({ type: "tt:timer" }, now + 200).ok, true);
  now += 200;

  // All 4 bots submit within 3s of a 20s/30s timer
  for (let i = 0; i < 4; i++) {
    g.playerAnswer(i, "Đáp án", now + 1000 + i * 200);
  }
  // At +4s, timer is still running -> MUST NOT call tt:reveal yet!
  const midEval = planNextAutoHostAction(g.state, botSeats, now + 4000);
  assert.equal(midEval.step, null);

  // After timer expires -> calls tt:reveal!
  const endEval = planNextAutoHostAction(g.state, botSeats, now + 31000);
  assert.equal(endEval.step?.actionType, "tt:reveal");
});

test("Khởi Động last segment segmentDone triggers round:finish -> summary:start automatically & natural spoken phrasing works", () => {
  const { g, now } = makeActiveRoundGame("O26", "khoiDong");
  const botSeats = new Set([0, 1, 2, 3]);
  g.state.khoiDong!.segIdx = g.state.khoiDong!.segments.length - 1;
  g.state.khoiDong!.phase = "segmentDone";

  const eFinish = planNextAutoHostAction(g.state, botSeats, now);
  assert.equal(eFinish.step?.actionType, "round:finish");
  assert.equal(g.hostAction({ type: "round:finish" }, now).ok, true);

  const eSummary = planNextAutoHostAction(g.state, botSeats, now + 500);
  assert.equal(eSummary.step?.actionType, "summary:start");

  const rapid = formatNaturalSpokenAnswer({ rawAnswer: "1975", isCorrect: true, mood: "calm", rapidFire: true });
  assert.ok(rapid.includes("1975"));
  const nervous = formatNaturalSpokenAnswer({ rawAnswer: "Oxy", isCorrect: true, mood: "nervous", rapidFire: false, rng: () => 0.1 });
  assert.ok(nervous.includes("Oxy") && nervous.length > 5);
});

test("VCNV unlocks Score Summary (summary:start) on revealAll, all rows+center done, solved CNV, and all contestants eliminated", () => {
  const { g, now } = makeActiveRoundGame("O26", "vcnv");
  const botSeats = new Set([0, 1, 2, 3]);

  // 1. All rows + center finished while phase is still grid -> summary:start MUST succeed!
  g.state.vcnv!.rows.forEach((r) => { r.opened = true; });
  g.state.vcnv!.centerOpened = true;
  g.state.vcnv!.phase = "grid";
  assert.equal(g.hostAction({ type: "summary:start" }, now + 100).ok, true);
  assert.equal(g.hostAction({ type: "summary:stop" }, now + 200).ok, true);

  // 2. Fresh VCNV: all contestants eliminated -> Auto-Host calls vcnv:revealAll -> summary:start succeeds even after stop/reopen
  const { g: g2, now: t2 } = makeActiveRoundGame("O26", "vcnv");
  g2.state.vcnv!.eliminatedSeats = [0, 1, 2, 3];
  g2.state.vcnv!.bells = [];
  const revEval = planNextAutoHostAction(g2.state, botSeats, t2 + 100);
  assert.equal(revEval.step?.actionType, "vcnv:revealAll");
  assert.equal(g2.hostAction({ type: "vcnv:revealAll" }, t2 + 200).ok, true);
  assert.equal(g2.state.roundStatus.vcnv, "done");
  assert.equal(g2.hostAction({ type: "summary:start" }, t2 + 300).ok, true);
  assert.equal(g2.hostAction({ type: "summary:stop" }, t2 + 400).ok, true);
  assert.equal(g2.hostAction({ type: "summary:start" }, t2 + 500).ok, true);
});

test("O22 Khởi Động expired clock waits for buzzed answer/MC readout & VCNV summary waits for closing TTS", () => {
  const { g: gKd, now: kdNow0 } = makeActiveRoundGame("O22", "khoiDong");
  let now = kdNow0;
  const botSeats = new Set([0, 1, 2, 3]);
  assert.equal(gKd.hostAction({ type: "kd:start" }, now).ok, true);
  now += 3600; // clear startCooldownUntil
  assert.equal(gKd.hostAction({ type: "kd:next" }, now).ok, true);
  now += 2100; // clear O22 2s buzzUnlockAt lock
  assert.equal(gKd.playerBuzz(1, now).ok, true);

  // Simulate turn clock hitting 0 while seat 1 is still answering
  gKd.state.khoiDong!.globalTimer!.remainingMs = 0;
  gKd.state.khoiDong!.globalTimer!.startedAt = null;
  const waitBuzzed = planNextAutoHostAction(gKd.state, botSeats, now + 500);
  assert.equal(waitBuzzed.step, null, "Must NOT abort buzzed Khởi Động question on expired clock");

  // Once graded into result while globalTimer expired -> wait ~2.1s for MC answer announcement
  assert.equal(gKd.hostAction({ type: "kd:correct" }, now + 600).ok, true);
  const waitResult = planNextAutoHostAction(gKd.state, botSeats, now + 700);
  assert.equal(waitResult.step?.actionType, "kd:next");
  assert.ok((waitResult.step?.delayMs ?? 0) >= 2000, "Expired-clock Khởi Động result must give MC time to announce");

  // VCNV summary waits >= 6000ms when TTS enabled so congratulation + closing bridge never clip
  const { g: gV, now: vNow } = makeActiveRoundGame("O26", "vcnv");
  assert.equal(gV.hostAction({ type: "vcnv:showGrid" }, vNow + 100).ok, true);
  assert.equal(gV.playerBuzz(0, vNow + 200).ok, true);
  // Pending bell pauses auto-host row progression
  const pausedBell = planNextAutoHostAction(gV.state, botSeats, vNow + 300);
  assert.equal(pausedBell.step, null);
  assert.equal(gV.hostAction({ type: "vcnv:correctCNV", seat: 0 }, vNow + 400).ok, true);
  const vSum = planNextAutoHostAction(gV.state, botSeats, vNow + 500);
  assert.equal(vSum.step?.actionType, "summary:start");
  assert.ok((vSum.step?.delayMs ?? 0) >= 6000, "VCNV summary:start must allow MC CNV congratulation + closing speech to finish");
});

test("Auto-Host drives Câu Hỏi Phụ (chp:selectSeats -> chp:openNext -> chp:wrong -> chp:correct -> winner finish)", () => {
  const g = new OlympiaGame("CHP_AUTO", {
    rulesetId: "O22",
    rounds: ["khoiDong", "vcnv", "tangToc", "veDich", "cauHoiPhu"],
    questionSet: SAMPLE_QUESTION_SET,
    seatCount: 4,
    teams: [{ name: "TS1" }, { name: "TS2" }, { name: "TS3" }, { name: "TS4" }],
  });
  let now = 2_000_000;
  g.hostAction({ type: "game:start" }, now);
  now += 500;
  g.hostAction({ type: "score:set", seat: 0, score: 220 }, now);
  g.hostAction({ type: "score:set", seat: 1, score: 220 }, now);
  g.hostAction({ type: "score:set", seat: 2, score: 150 }, now);
  g.hostAction({ type: "round:force", round: "cauHoiPhu" }, now);
  now += 500;
  g.hostAction({ type: "banner:skip" }, now);
  now += 4000;

  const botSeats = new Set([0, 1, 2, 3]);

  // Step 1: idle without seatsConfirmed -> chp:selectSeats
  const s1 = planNextAutoHostAction(g.state, botSeats, now);
  assert.equal(s1.step?.actionType, "chp:selectSeats", `Expected chp:selectSeats, got ${s1.step?.actionType}`);
  g.hostAction({ type: s1.step!.actionType, ...(s1.step!.payload ?? {}) }, now + 500);
  assert.equal(g.state.cauHoiPhu!.seatsConfirmed, true);

  // Step 2: idle with seatsConfirmed -> chp:openNext (or chp:show)
  now += 2500;
  const s2 = planNextAutoHostAction(g.state, botSeats, now);
  assert.ok(
    s2.step && (s2.step.actionType === "chp:openNext" || s2.step.actionType === "chp:show"),
    `Expected chp:openNext or chp:show, got ${s2.step?.actionType}`
  );
  g.hostAction({ type: s2.step!.actionType, ...(s2.step!.payload ?? {}) }, now + 500);
  assert.equal(g.state.cauHoiPhu!.phase, "question");
  if (g.state.cauHoiPhu!.timer.startedAt == null) {
    g.hostAction({ type: "chp:timer" }, now + 900);
  }

  // Step 3: seat 0 buzzes and wins -> chp:correct -> winner set
  now += 1500;
  const buzzRes = g.playerBuzz(0, now);
  assert.equal(buzzRes.ok, true, "Tied seat 0 can buzz in CHP");
  g.hostAction({ type: "chp:correct" }, now + 500);
  assert.equal(g.state.cauHoiPhu!.winner, 0);

  // Step 4: after winner, Auto-Host finishes CHP cleanly
  now += 5000;
  const s4 = planNextAutoHostAction(g.state, botSeats, now);
  assert.ok(
    s4.step && (s4.step.actionType === "chp:finish" || s4.step.actionType === "round:finish" || s4.step.actionType === "awards:start" || s4.step.actionType === "summary:start"),
    `Expected chp:finish/round:finish/awards/summary after CHP winner, got ${s4.step?.actionType}`
  );
});

test("Auto-Host waits ~2s after 'Câu tiếp' unlocks (post-cooldown & O26 result) and ends O13-O21 immediately at 60s", () => {
  // 1. Post-cooldown 'Câu tiếp' breather >= waitCooldown + 2000ms
  const { g, now } = makeActiveRoundGame("O26", "khoiDong");
  const botSeats = new Set([0, 1, 2, 3]);
  g.hostAction({ type: "kd:start" }, now);
  const sReveal = planNextAutoHostAction(g.state, botSeats, now + 500);
  assert.equal(sReveal.step?.actionType, "kd:next");
  const remCooldown = Math.max(0, (g.state.khoiDong!.startCooldownUntil ?? 0) - (now + 500));
  assert.ok(
    (sReveal.step?.delayMs ?? 0) >= remCooldown + 2000,
    `Expected post-cooldown kd:next delay >= ${remCooldown + 2000}ms, got ${sReveal.step?.delayMs}`
  );

  // 2. O26 result -> next question has >= 2200ms breather
  g.hostAction({ type: "kd:next" }, now + 5000);
  g.hostAction({ type: "kd:correct" }, now + 6500);
  const sNextO26 = planNextAutoHostAction(g.state, botSeats, now + 6600);
  assert.equal(sNextO26.step?.actionType, "kd:next");
  assert.ok(
    (sNextO26.step?.delayMs ?? 0) >= 2200,
    `Expected O26 kd:next breather >= 2200ms, got ${sNextO26.step?.delayMs}`
  );

  // 3. O14 mid-clock kd:wrong advances briskly & balanced (<= 1000ms) while post-60s turn-end waits cleanly (>= 2000ms)
  const { g: gO14, now: now14 } = makeActiveRoundGame("O14", "khoiDong");
  gO14.hostAction({ type: "kd:start" }, now14);
  gO14.hostAction({ type: "kd:next" }, now14 + 4000);
  gO14.hostAction({ type: "kd:wrong" }, now14 + 5500);
  const sMidWrong = planNextAutoHostAction(gO14.state, botSeats, now14 + 5700);
  assert.equal(sMidWrong.step?.actionType, "kd:next");
  assert.ok(
    (sMidWrong.step?.delayMs ?? 0) >= 550 && (sMidWrong.step?.delayMs ?? 0) <= 1000,
    `Expected balanced fast O14 mid-clock kd:next (550-1000ms), got ${sMidWrong.step?.delayMs}`
  );

  // When 60s globalTimer expires while in question -> defaults to kd:wrong, and after kd:wrong waits for MC answer before ending turn
  const gO14Exp = makeActiveRoundGame("O14", "khoiDong").g;
  gO14Exp.hostAction({ type: "kd:start" }, now14);
  gO14Exp.hostAction({ type: "kd:next" }, now14 + 4000);
  const sTimeout = planNextAutoHostAction(gO14Exp.state, botSeats, now14 + 66_000);
  assert.equal(sTimeout.step?.actionType, "kd:wrong");
  // After kd:wrong enters result phase -> Auto-Host waits for MC to read answer, then advances/finishes turn
  gO14Exp.hostAction({ type: "kd:wrong" }, now14 + 67_000);
  const sAfterWrong = planNextAutoHostAction(gO14Exp.state, botSeats, now14 + 67_200);
  assert.equal(sAfterWrong.step?.actionType, "kd:next");
  assert.ok((sAfterWrong.step?.delayMs ?? 0) >= 2000, `Expected >= 2000ms at turn-end after kd:wrong, got ${sAfterWrong.step?.delayMs}`);

  // Về Đích openSteal invites remaining contestants promptly (<= 900ms)
  const { g: gVd, now: nowVd } = makeActiveRoundGame("O26", "veDich");
  assert.equal(gVd.hostAction({ type: "vd:onStage" }, nowVd).ok, true);
  assert.equal(gVd.hostAction({ type: "vd:showPackageGraphic" }, nowVd + 500).ok, true);
  assert.equal(gVd.hostAction({ type: "vd:confirmPackage", points: [20, 20, 30] }, nowVd + 1000).ok, true);
  assert.equal(gVd.hostAction({ type: "vd:startQuestion" }, nowVd + 2000).ok, true);
  assert.equal(gVd.hostAction({ type: "vd:timer" }, nowVd + 3000).ok, true);
  assert.equal(gVd.hostAction({ type: "vd:wrong" }, nowVd + 6000).ok, true);
  const sOpenSteal = planNextAutoHostAction(gVd.state, botSeats, nowVd + 6100);
  assert.equal(sOpenSteal.step?.actionType, "vd:openSteal");
  assert.ok((sOpenSteal.step?.delayMs ?? 0) >= 3800, `Expected suspenseful Về Đích vd:openSteal (>= 3800ms with TTS), got ${sOpenSteal.step?.delayMs}`);
});

test("Auto-Host & camera sync eliminate Về Đích onStage/steal and Khởi Động orbit/segmentDone jitter", () => {
  const botSeats = new Set([0, 1, 2, 3]);

  // 1. Về Đích: vd:showPackageGraphic waits >= 4600ms (minDelayMs) so 4.5s CAM 1 -> CAM 17 sweep finishes cleanly
  const { g: gVd, now: tVd } = makeActiveRoundGame("O26", "veDich");
  assert.equal(gVd.hostAction({ type: "vd:onStage" }, tVd).ok, true);
  const pkgStep = planNextAutoHostAction(gVd.state, botSeats, tVd + 500).step;
  assert.equal(pkgStep?.actionType, "vd:showPackageGraphic");
  assert.ok((pkgStep?.minDelayMs ?? 0) >= 4000, `Expected vd:showPackageGraphic minDelayMs >= 4000ms, got ${pkgStep?.minDelayMs}`);

  // While lastVerdict === "wrong" && !steal, camera stays on CAM 17 up to 3.5s instead of 2.0s CAM 3 flash
  const wrongPendingSteal = { phase: "result", lastVerdict: "wrong", turnIdx: 0 } as any;
  assert.equal(evaluateVeDichCameraState(wrongPendingSteal, 22400, 20000, 10000, 4).camAngle, 17);

  // Về Đích onStage holds steady CAM 1 throughout idle walk-up (never flashes CAM 17 mid-phase)
  const onStageIdle = { phase: "idle", onStage: true, onStageAt: 10000, turnIdx: 0 } as any;
  assert.equal(evaluateVeDichCameraState(onStageIdle, 11000, 10000, 10000, 4).camAngle, 1);
  assert.equal(evaluateVeDichCameraState(onStageIdle, 16000, 10000, 10000, 4).camAngle, 1);

  // Về Đích camera-coupled graphics & live MC/contestant transitions:
  const expiredThinking = { phase: "thinking", turnIdx: 0, order: [0, 1, 2, 3], timer: { startedAt: null, remainingMs: 0, totalMs: 20000 } } as any;
  const mcPostThink = evaluateVeDichCameraState(expiredThinking, 10000, 5000, 1000, 4, undefined, undefined, undefined, { speakingSeat: null });
  assert.equal(mcPostThink.camAngle, 3);
  assert.equal(mcPostThink.isOverlayHidden, true, "CAM 3 MC must have NO question graphics");

  const contestantFollowUp = evaluateVeDichCameraState(expiredThinking, 10500, 5000, 1000, 4, undefined, undefined, undefined, { speakingSeat: 0 });
  assert.equal(contestantFollowUp.camAngle, 17);
  assert.equal(contestantFollowUp.isOverlayHidden, true, "Contestant follow-up re-answer must have NO question graphics");

  const stealCorrectRes = { phase: "result", lastVerdict: "stealCorrect", turnIdx: 0, order: [0, 1, 2, 3], steal: { buzzedSeat: 2 } } as any;
  const stealerCamRes = evaluateVeDichCameraState(stealCorrectRes, 21000, 20000, 1000, 4, undefined, undefined, undefined, { isMcSpeaking: false });
  assert.equal(stealerCamRes.camAngle, 7);
  assert.equal(stealerCamRes.isOverlayHidden, false, "Stealer result camera must show full scoreboard");
  const mcAfterStealRes = evaluateVeDichCameraState(stealCorrectRes, 23500, 20000, 1000, 4, undefined, undefined, undefined, { isMcSpeaking: true });
  assert.equal(mcAfterStealRes.camAngle, 3);
  assert.equal(mcAfterStealRes.isOverlayHidden, true, "MC continuation after stealer result must hide graphics");

  // 2. Khởi Động solo: Q1 reveal waits through 3.5s CAM 14 + 2.5s curved orbit; segmentDone waits >= 4600ms for CAM 18 -> MORPH CAM 1
  const { g: gKd, now: tKd } = makeActiveRoundGame("O26", "khoiDong");
  assert.equal(gKd.hostAction({ type: "kd:start" }, tKd).ok, true);
  const kdRev = planNextAutoHostAction(gKd.state, botSeats, tKd + 200).step;
  assert.equal(kdRev?.actionType, "kd:next");
  assert.ok((kdRev?.minDelayMs ?? 0) >= 5800, `Expected solo kd:next minDelayMs >= 5800ms across 3.5s+2.5s orbit, got ${kdRev?.minDelayMs}`);

  gKd.state.khoiDong!.phase = "segmentDone";
  const kdNextSeg = planNextAutoHostAction(gKd.state, botSeats, tKd + 10000).step;
  assert.equal(kdNextSeg?.actionType, "kd:selectSegment");
  assert.ok((kdNextSeg?.minDelayMs ?? 0) >= 4600, `Expected segmentDone kd:selectSegment minDelayMs >= 4600ms, got ${kdNextSeg?.minDelayMs}`);
});

test("Khởi Động protects against early turn-end while keeping CAM 3 MC verdict cuts, and Classic/PlayerPad UI separation holds", () => {
  // 1. O13-O21 60s expiry with Human TS1 pauses cleanly instead of forcing kd:wrong
  const { g: gO14Human, now: tH } = makeActiveRoundGame("O14", "khoiDong");
  const botsOnlyOther3 = new Set([1, 2, 3]); // seat 0 is Human
  assert.equal(gO14Human.hostAction({ type: "kd:start" }, tH).ok, true);
  assert.equal(gO14Human.hostAction({ type: "kd:next" }, tH + 4000).ok, true);
  const humanExpired = planNextAutoHostAction(gO14Human.state, botsOnlyOther3, tH + 66_000);
  assert.equal(humanExpired.step, null, "Must pause for Human contestant on 60s expiry instead of auto-failing");
  assert.equal(humanExpired.waitingForHuman, true);

  // 2. O14 turn-end waits >= 3000ms even when ttsEnabled is false (previously dropped to 450ms!)
  const { g: gO14Silent, now: tS } = makeActiveRoundGame("O14", "khoiDong");
  gO14Silent.state.ttsSettings = { enabled: false, baseRate: 1 };
  const allBots = new Set([0, 1, 2, 3]);
  assert.equal(gO14Silent.hostAction({ type: "kd:start" }, tS).ok, true);
  assert.equal(gO14Silent.hostAction({ type: "kd:next" }, tS + 4000).ok, true);
  gO14Silent.state.khoiDong!.qIdx = (gO14Silent.state.khoiDong!.segments[0].questions || 12) - 1;
  assert.equal(gO14Silent.hostAction({ type: "kd:correct" }, tS + 20_000).ok, true);
  const silentEndStep = planNextAutoHostAction(gO14Silent.state, allBots, tS + 20_200).step;
  assert.equal(silentEndStep?.actionType, "kd:next");
  assert.ok((silentEndStep?.minDelayMs ?? 0) >= 3000, `Expected turn-end minDelayMs >= 3000ms when silent, got ${silentEndStep?.minDelayMs}`);

  // 3. O26 solo never cuts off contestant before 5s timer runs (safety fallback buffered beyond bare read+5s)
  const { g: gO26, now: t26 } = makeActiveRoundGame("O26", "khoiDong");
  gO26.state.ttsSettings = { enabled: true, baseRate: 1 };
  assert.equal(gO26.hostAction({ type: "kd:start" }, t26).ok, true);
  assert.equal(gO26.hostAction({ type: "kd:next" }, t26 + 4000).ok, true);
  const readMs = estimateReadingMs(gO26.state.khoiDong!.current?.q, true);
  // Timer NOT started yet: right at readMs + 5100ms, Auto-Host schedules kd:timer (never kd:wrong prematurely)
  const preTimerStep = planNextAutoHostAction(gO26.state, allBots, t26 + 4000 + readMs + 5100).step;
  assert.equal(preTimerStep?.actionType, "kd:timer", "Must start 5s timer instead of auto-marking wrong before timer runs");

  // 4. Camera keeps CAM 3 cut on Khởi Động result across all seasons (no isRapidActiveStreak suppression)
  const camSrc = fs.readFileSync(path.resolve(process.cwd(), "src/components/olympia/studio/useOlympiaCamera.ts"), "utf8");
  assert.ok(!camSrc.includes("isRapidActiveStreak"), "Khởi Động must always cut to CAM 3 on result verdict");

  // 5. Classic Khởi Động result & Về Đích package selection decoupled from nameplate/score bars + PlayerPad VCNV unified
  const displaySrc = fs.readFileSync(path.resolve(process.cwd(), "src/components/olympia/DisplayScreen.tsx"), "utf8");
  const kdFnStart = displaySrc.indexOf("function KhoiDong(");
  const kdFnEnd = displaySrc.indexOf("function Vcnv(", kdFnStart);
  const kdBody = displaySrc.slice(kdFnStart, kdFnEnd);
  const resultCheckPos = kdBody.indexOf('if (kd.phase === "result")');
  const classicCheckPos = kdBody.indexOf('if (state.themeMode === "o26_classic")');
  assert.ok(resultCheckPos > 0 && resultCheckPos < classicCheckPos, "KhoiDong must separate result UnifiedOlympiaAnswerOverlay BEFORE ClassicUnifiedLowerThird");
  assert.ok(kdBody.includes("answerReveal={null}"), "ClassicUnifiedLowerThird in KhoiDong must no longer embed inline answerReveal");

  const gfxSrc = fs.readFileSync(path.resolve(process.cwd(), "src/components/olympia/Vtv3BroadcastGraphics.tsx"), "utf8");
  const tabletStart = gfxSrc.indexOf("export function ClassicVeDichGoldenTabletsGraphic");
  const tabletEnd = gfxSrc.indexOf("export function VeDichSlantedGridGraphic", tabletStart);
  const tabletBody = gfxSrc.slice(tabletStart, tabletEnd);
  assert.ok(!tabletBody.includes("seats.map(") && !tabletBody.includes("CHỌN GÓI"), "ClassicVeDichGoldenTabletsGraphic must not embed contestant nameplate/score shelf");

  const padSrc = fs.readFileSync(path.resolve(process.cwd(), "src/components/olympia/PlayerPad.tsx"), "utf8");
  assert.ok(!padSrc.includes("vcnvTab") && !padSrc.includes("Miếng ghép & CNV"), "PlayerPad VCNV must unify into one view without duplicate Hàng ngang / Miếng ghép & CNV tabs");

  // 6. Timer bars & circles mount synchronously with useLayoutEffect and zero-lag skew compensation (pct >= 0, >= 0.4% seed)
  assert.ok(gfxSrc.includes("export function computeZeroLagElapsedMs("), "Vtv3BroadcastGraphics must export computeZeroLagElapsedMs helper");
  assert.ok(!gfxSrc.includes("if (safePct > 0 && safePct < 100") && !gfxSrc.includes("if (pct > 0 && pct < 100") && !gfxSrc.includes("if (elapsedPct > 0 && elapsedPct < 100"), "Timer circle/pearl must show immediately on pct >= 0 at run start, never hidden until pct > 0");
  assert.ok(displaySrc.includes("computeZeroLagElapsedMs") && displaySrc.includes("useLayoutEffect(() => {"), "DisplayTimerBar must use useLayoutEffect and computeZeroLagElapsedMs with zero fade-in delay");
});

test("Khởi Động low remaining time cuts back to stage cam without advancing question (O22 < 1.5s always, O13-O21 < 0.5s probabilistic)", () => {
  const bots = new Set([0, 1, 2, 3]);

  // 1. O22 with 1100ms remaining (< 1.5s) ALWAYS selects kd:returnToStage
  const { g: g22, now: t22 } = makeActiveRoundGame("O22", "khoiDong");
  assert.equal(g22.hostAction({ type: "kd:start" }, t22).ok, true);
  assert.equal(g22.hostAction({ type: "kd:next" }, t22 + 3600).ok, true);
  assert.equal(g22.hostAction({ type: "kd:wrong" }, t22 + 7000).ok, true);
  assert.equal(g22.state.khoiDong!.phase, "result");
  g22.state.khoiDong!.globalTimer!.startedAt = t22 + 7000;
  g22.state.khoiDong!.globalTimer!.remainingMs = 1100;
  const o22Step = planNextAutoHostAction(g22.state, bots, t22 + 7000).step;
  assert.equal(o22Step?.actionType, "kd:returnToStage", "O22 < 1.5s must always cut back via kd:returnToStage");

  // 2. O14 with < 500ms remaining selects kd:returnToStage probabilistically across qIdx variations
  const { g: g14, now: t14 } = makeActiveRoundGame("O14", "khoiDong");
  assert.equal(g14.hostAction({ type: "kd:start" }, t14).ok, true);
  assert.equal(g14.hostAction({ type: "kd:next" }, t14 + 3600).ok, true);
  assert.equal(g14.hostAction({ type: "kd:correct" }, t14 + 5000).ok, true);
  let sawReturn = false;
  let sawNext = false;
  for (let qi = 0; qi < 10; qi++) {
    g14.state.khoiDong!.qIdx = qi;
    g14.state.khoiDong!.globalTimer!.startedAt = t14 + 5000;
    g14.state.khoiDong!.globalTimer!.remainingMs = 320;
    const act = planNextAutoHostAction(g14.state, bots, t14 + 5000).step?.actionType;
    if (act === "kd:returnToStage") sawReturn = true;
    if (act === "kd:next") sawNext = true;
  }
  assert.ok(sawReturn && sawNext, "O14 < 500ms should probabilistically pick kd:returnToStage without advancing every time");

  // 3. After kd:returnToStage on already-graded O14 question, globalTimer expiry goes directly to kd:finishTurn (not duplicate kd:wrong)
  assert.equal(g14.hostAction({ type: "kd:returnToStage" }, t14 + 5100).ok, true);
  g14.state.khoiDong!.globalTimer!.remainingMs = 0;
  g14.state.khoiDong!.globalTimer!.startedAt = null;
  const finishStep = planNextAutoHostAction(g14.state, bots, t14 + 5400).step;
  assert.equal(finishStep?.actionType, "kd:finishTurn", "Already-graded question after kd:returnToStage must finish turn directly on expiry");
});

test("Classic Arial CSS override, Tăng Tốc XX.XX format without s, and frozen GPU Ve Dich steal bar", () => {
  const cssSrc = fs.readFileSync(path.resolve(process.cwd(), "src/app/globals.css"), "utf8");
  assert.ok(cssSrc.includes(".font-classic-arial") && cssSrc.includes("!important"), "globals.css must enforce Arial across all Classic descendants");

  const gfxSrc = fs.readFileSync(path.resolve(process.cwd(), "src/components/olympia/Vtv3BroadcastGraphics.tsx"), "utf8");
  assert.ok(gfxSrc.includes('.padStart(5, "0")') && !gfxSrc.includes('${sec}s'), "Tăng Tốc Classic time formatting must pad XX.XX without trailing s");
  assert.ok(gfxSrc.includes("scaleX(") && gfxSrc.includes("translate3d("), "Broadcast timer bars & pearls must animate via GPU transform scaleX + translate3d");

  const displaySrc = fs.readFileSync(path.resolve(process.cwd(), "src/components/olympia/DisplayScreen.tsx"), "utf8");
  assert.ok(
    !displaySrc.includes("vd.steal?.timer") && displaySrc.includes("? vd.timer"),
    "Về Đích Classic & V3 must keep main vd.timer frozen during 5s steal instead of running vd.steal.timer"
  );
  assert.ok(
    displaySrc.includes('state.currentRound === "khoiDong" ||') &&
      displaySrc.includes('state.currentRound === "tangToc"') &&
      displaySrc.includes("vdVerdictTimerRef"),
    "DisplayScreen must queue Khởi Động/Tăng Tốc questions after active MC speech and stabilize verdict timers via ref"
  );
  assert.ok(displaySrc.includes("scaleX(") && displaySrc.includes("translate3d("), "DisplayTimerBar must use GPU scaleX + translate3d");
});

test("O23-O27 Auto-Host Khởi Động presses kd:timer in Solo & Shared (after buzz/read) while preserving buzzer unlock delay", () => {
  const { g: g26, now: startNow } = makeActiveRoundGame("O26", "khoiDong");
  let now = startNow;
  assert.equal(g26.hostAction({ type: "kd:start" }, now).ok, true);
  now += 4200;
  assert.equal(g26.hostAction({ type: "kd:next" }, now).ok, true);
  assert.equal(g26.state.khoiDong!.questionRevealed, true);
  assert.equal(g26.state.khoiDong!.timer.startedAt, null);

  // 1. O26 Solo: Auto-Host plans kd:timer after MC finishes reading
  const soloTimerStep = planNextAutoHostAction(g26.state, new Set([0, 1, 2, 3]), now + 100).step;
  assert.equal(soloTimerStep?.actionType, "kd:timer");
  assert.equal(g26.hostAction({ type: "kd:timer" }, now + 100).ok, true);
  assert.ok(g26.state.khoiDong!.timer.startedAt != null, "Solo 5s timer started via kd:timer");

  // Once 5s expires, Auto-Host plans kd:wrong (soloTimeout)
  const soloTimeoutStep = planNextAutoHostAction(g26.state, new Set([0, 1, 2, 3]), now + 5200).step;
  assert.equal(soloTimeoutStep?.actionType, "kd:wrong");

  // 2. O26 Shared: preserves buzzUnlockAt (5s) when kd:timer is pressed, and plans kd:timer on buzz or after read
  g26.hostAction({ type: "kd:selectSegment", kind: "shared" }, now + 6000);
  const sharedStart = now + 6500;
  assert.equal(g26.hostAction({ type: "kd:next" }, sharedStart).ok, true);
  assert.equal(g26.state.khoiDong!.buzzUnlockAt, sharedStart + 5000);

  const sharedTimerStep = planNextAutoHostAction(g26.state, new Set([0, 1, 2, 3]), sharedStart + 100).step;
  assert.equal(sharedTimerStep?.actionType, "kd:timer");
  // Pressing kd:timer at 3000ms (before buzzUnlockAt 5000ms) MUST NOT prematurely open buzzOpen
  assert.equal(g26.hostAction({ type: "kd:timer" }, sharedStart + 3000).ok, true);
  assert.equal(g26.state.khoiDong!.buzzOpen, false, "Buzzer delay stays locked until buzzUnlockAt");

  // After buzzUnlockAt expires (while 3s timer is still active) and seat 1 buzzes, playerBuzz pauses kd.timer; Auto-Host plans kd:timer (buzzTimer)
  g26.tick(sharedStart + 5000);
  assert.equal(g26.state.khoiDong!.buzzOpen, true);
  // Reset timer to full 3s paused state to simulate buzz before read-end timer
  g26.state.khoiDong!.timer = { totalMs: 3000, remainingMs: 3000, startedAt: null };
  assert.equal(g26.playerBuzz(1, sharedStart + 5100).ok, true);
  const buzzTimerStep = planNextAutoHostAction(g26.state, new Set([0, 1, 2, 3]), sharedStart + 5200).step;
  assert.equal(buzzTimerStep?.actionType, "kd:timer");
  assert.ok(buzzTimerStep?.key.startsWith("ah:kd:buzzTimer:"));
});

test("Score summary never loops: engine summaryCompletedRounds blocks re-opening summary:start even with empty ref", () => {
  const { g, now } = makeActiveRoundGame("O26", "vcnv");
  assert.equal(g.hostAction({ type: "round:finish" }, now).ok, true);
  assert.equal(g.hostAction({ type: "summary:start" }, now + 100).ok, true);
  assert.ok(g.state.summaryCompletedRounds?.includes(`vcnv:${g.state.roundIdx}`));
  assert.equal(g.hostAction({ type: "summary:stop" }, now + 500).ok, true);

  // Even if client-side completedSummaryRounds Set is fresh/empty (e.g. reconnect/refresh), Auto-Host advances to next round instead of looping summary:start
  const nextEval = planNextAutoHostAction(g.state, new Set([0, 1, 2, 3]), now + 1000, new Set());
  assert.notEqual(nextEval.step?.actionType, "summary:start", "Must never re-trigger summary:start for same round");
  assert.equal(nextEval.step?.actionType, "round:force");
});

test("Tăng Tốc Q4 tt:next resets qIdx to -1 (0/4, never 5/4) and Auto-Host transitions to summary -> Về Đích", () => {
  const { g, now } = makeActiveRoundGame("O26", "tangToc");
  // Jump to Q4 (qIdx = 3)
  g.state.tangToc!.qIdx = 3;
  g.state.tangToc!.phase = "graded";
  assert.equal(g.hostAction({ type: "tt:next" }, now).ok, true);
  assert.equal(g.state.tangToc!.qIdx, -1, "Post-Q4 tt:next must reset qIdx to -1 (0/4) instead of 4 (5/4)");
  assert.equal(g.state.roundStatus.tangToc, "done");

  const sSum = planNextAutoHostAction(g.state, new Set([0, 1, 2, 3]), now + 500);
  assert.equal(sSum.step?.actionType, "summary:start");
  assert.equal(g.hostAction({ type: "summary:start" }, now + 500).ok, true);
  assert.equal(g.hostAction({ type: "summary:stop" }, now + 1000).ok, true);

  const sNextRound = planNextAutoHostAction(g.state, new Set([0, 1, 2, 3]), now + 1500);
  assert.equal(sNextRound.step?.actionType, "round:force");
  assert.equal(sNextRound.step?.payload?.round, "veDich");
});

test("Về Đích round:finish schedules post-match summary:start BEFORE awards:start", () => {
  const { g, now } = makeActiveRoundGame("O26", "veDich");
  g.state.seats[0].score = 250; // clear 1st-place leader so post-summary goes to awards:start instead of CHP
  assert.equal(g.hostAction({ type: "round:finish" }, now).ok, true);
  assert.equal(g.state.roundStatus.veDich, "done");

  // With empty completedSummaryRounds (summary has not started yet), Auto-Host MUST plan summary:start first
  const completedRef = new Set<string>();
  const sSummary = planNextAutoHostAction(g.state, new Set([0, 1, 2, 3]), now + 500, completedRef);
  assert.equal(sSummary.step?.actionType, "summary:start");

  // Re-evaluating before summary:start executes (simulating scheduleTtsAware recheck) MUST still plan summary:start, NOT awards:start
  const sRecheck = planNextAutoHostAction(g.state, new Set([0, 1, 2, 3]), now + 3700, completedRef);
  assert.equal(sRecheck.step?.actionType, "summary:start");

  // Once summary:start actually runs and closes via summary:stop, Auto-Host advances to awards:start
  assert.equal(g.hostAction({ type: "summary:start" }, now + 3700).ok, true);
  completedRef.add(`veDich:${g.state.roundIdx}`);
  assert.equal(g.hostAction({ type: "summary:stop" }, now + 4500).ok, true);

  const sAwards = planNextAutoHostAction(g.state, new Set([0, 1, 2, 3]), now + 5000, completedRef);
  assert.equal(sAwards.step?.actionType, "awards:start");
});

test("Về Đích 1st-place tie jumps straight to round:force(cauHoiPhu) without premature summary, then runs summary -> awards after CHP", () => {
  const { g, now } = makeActiveRoundGame("O26", "veDich");
  // Simulate 2 tied top-scorers AND roundIdx=0 (as happens when rounds were entered via round:force)
  g.state.roundIdx = 0;
  g.state.seats[0].score = 220;
  g.state.seats[1].score = 220;
  g.state.seats[2].score = 150;
  g.state.seats[3].score = 120;
  assert.equal(g.hostAction({ type: "round:finish" }, now).ok, true);

  const completedRef = new Set<string>();
  const tieEval = planNextAutoHostAction(g.state, new Set([0, 1, 2, 3]), now + 500, completedRef);
  assert.equal(tieEval.step?.actionType, "round:force", "Must use round:force (never round:next which can jump to VCNV)");
  assert.equal(tieEval.step?.payload?.round, "cauHoiPhu");

  // Enter Câu Hỏi Phụ -> win -> finish -> summary:start -> summary:stop -> awards:start
  assert.equal(g.hostAction({ type: "round:force", round: "cauHoiPhu" }, now + 1000).ok, true);
  assert.equal(g.state.currentRound, "cauHoiPhu");
  if (g.state.banner) g.hostAction({ type: "banner:hide" }, now + 8000);
  assert.equal(g.hostAction({ type: "chp:selectSeats", seats: [0, 1] }, now + 8200).ok, true);
  assert.equal(g.hostAction({ type: "chp:openNext" }, now + 8400).ok, true);
  if (g.state.cauHoiPhu!.timer.startedAt == null) {
    assert.equal(g.hostAction({ type: "chp:timer" }, now + 8600).ok, true);
  }
  assert.equal(g.playerBuzz(0, now + 8800).ok, true);
  assert.equal(g.hostAction({ type: "chp:correct" }, now + 9000).ok, true);
  assert.equal(g.hostAction({ type: "chp:finish" }, now + 9200).ok, true);

  const postChpSum = planNextAutoHostAction(g.state, new Set([0, 1, 2, 3]), now + 9500, completedRef);
  assert.equal(postChpSum.step?.actionType, "summary:start");
  assert.equal(g.hostAction({ type: "summary:start" }, now + 9500).ok, true);
  completedRef.add(`cauHoiPhu:${g.state.roundIdx}`);
  assert.equal(g.hostAction({ type: "summary:stop" }, now + 10000).ok, true);

  const postChpAwards = planNextAutoHostAction(g.state, new Set([0, 1, 2, 3]), now + 10500, completedRef);
  assert.equal(postChpAwards.step?.actionType, "awards:start");
});

test("Khởi Động inter-turn transition (kd:finishTurn -> kd:selectSegment -> kd:start -> kd:next) is clock-skew safe and never stalls between turns", () => {
  const { g, now: baseNow } = makeActiveRoundGame("O26", "khoiDong");
  let now = baseNow;
  // Finish turn 0 -> segmentDone
  assert.equal(g.hostAction({ type: "kd:start" }, now).ok, true);
  assert.equal(g.hostAction({ type: "kd:finishTurn" }, now + 4000).ok, true);
  assert.equal(g.state.khoiDong!.phase, "segmentDone");
  assert.equal(g.state.khoiDong!.segIdx, 0);

  // Plan next segment (segIdx 0 -> 1)
  const stepNextSeg = planNextAutoHostAction(g.state, new Set([0, 1, 2, 3]), now + 4500);
  assert.equal(stepNextSeg.step?.actionType, "kd:selectSegment");
  assert.equal(stepNextSeg.step?.payload?.segIdx, 1);
  assert.equal(g.hostAction({ type: "kd:selectSegment", segIdx: 1 }, now + 9500).ok, true);
  assert.equal(g.state.khoiDong!.segIdx, 1);

  // Plan kd:start for segIdx 1
  const stepStart = planNextAutoHostAction(g.state, new Set([0, 1, 2, 3]), now + 9600);
  assert.equal(stepStart.step?.actionType, "kd:start");
  assert.equal(g.hostAction({ type: "kd:start" }, now + 11500).ok, true);
  assert.ok(g.state.kdIntroTimer != null, "kdIntroTimer must be running for 3.5s");

  // Even if client clock is 10s ahead of server (`now + 21500`), while kdIntroTimer exists, minDelayMs >= 6250ms
  const stepRevealSkewed = planNextAutoHostAction(g.state, new Set([0, 1, 2, 3]), now + 21500);
  assert.equal(stepRevealSkewed.step?.actionType, "kd:next");
  assert.ok(
    (stepRevealSkewed.step?.minDelayMs ?? 0) >= 6250,
    `Expected clock-skew guard minDelayMs >= 6250ms when kdIntroTimer active, got ${stepRevealSkewed.step?.minDelayMs}`
  );
  // Advance server clock past 3.5s intro timer and verify kd:next succeeds cleanly
  g.tick(now + 15500);
  assert.equal(g.hostAction({ type: "kd:next" }, now + 18000).ok, true);
  assert.equal(g.state.khoiDong!.questionRevealed, true);
});

test("Auto-Host waits for full contestant_intro music duration before transitioning to Round 1 (N=2, N=4, N=6)", () => {
  // 1. Standard 4-seat game: walk completes at ~24.79s, music finishes at 27.562s
  const g4 = new OlympiaGame("AH-INTRO-4", {
    rulesetId: "O26",
    rounds: ["khoiDong"],
    seatCount: 4,
    questionSet: SAMPLE_QUESTION_SET,
  });
  for (let i = 0; i < 4; i++) g4.joinSeat(`TS${i + 1}`, `k${i + 1}`);
  g4.hostAction({ type: "game:start" }, 1000);
  const start4 = 15000;
  g4.hostAction({ type: "entrance:start" }, start4);
  // Simulate 3D walk finishing at t = start4 + 24790ms (< 27562ms)
  g4.state.entranceState = null;
  g4.state.entranceCompleted = true;

  const early4 = planNextAutoHostAction(g4.state, new Set([0, 1, 2, 3]), start4 + 25000);
  assert.equal(early4.step, null, "Must wait while 27.562s contestant_intro finale is still playing");

  const done4 = planNextAutoHostAction(g4.state, new Set([0, 1, 2, 3]), start4 + 27600);
  assert.equal(done4.step?.actionType, "round:force");

  // 2. 6-seat game: walk completes at ~33.3s, extended phrase music finishes at ~39.262s
  const g6 = new OlympiaGame("AH-INTRO-6", {
    rulesetId: "O26",
    rounds: ["khoiDong"],
    seatCount: 6,
    questionSet: SAMPLE_QUESTION_SET,
  });
  for (let i = 0; i < 6; i++) g6.joinSeat(`TS${i + 1}`, `k${i + 1}`);
  g6.hostAction({ type: "game:start" }, 1000);
  const start6 = 15000;
  g6.hostAction({ type: "entrance:start" }, start6);
  g6.state.entranceState = null;
  g6.state.entranceCompleted = true;

  const early6 = planNextAutoHostAction(g6.state, new Set([0, 1, 2, 3, 4, 5]), start6 + 35000);
  assert.equal(early6.step, null, "Must wait until ~39.26s extended contestant_intro finishes for 6 seats");

  const done6 = planNextAutoHostAction(g6.state, new Set([0, 1, 2, 3, 4, 5]), start6 + 39300);
  assert.equal(done6.step?.actionType, "round:force");

  // 3. Manual entrance:skip clears lastEntranceStartedAt and proceeds without waiting for music
  g4.hostAction({ type: "entrance:skip" }, start4 + 18000);
  const skipped4 = planNextAutoHostAction(g4.state, new Set([0, 1, 2, 3]), start4 + 18100);
  assert.equal(skipped4.step?.actionType, "round:force");
});
