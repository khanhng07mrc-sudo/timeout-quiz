import test from "node:test";
import assert from "node:assert/strict";
import { OlympiaGame } from "./engine";
import { SAMPLE_QUESTION_SET } from "./sample-questions";
import { planNextAutoHostAction } from "./bot-autohost";
import { chooseBotVeDichPackage, createBotProfile, createInitialMentalState, evaluateBotMentalState } from "./bot-engine";

function makeSandboxGame(rulesetId: "O26" | "O14" = "O26") {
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
  // Dismiss round intro banner + advance past 1.8s post-banner MC lead-in breather
  g.hostAction({ type: "banner:skip" }, now);
  now += 2000;
  return { g, now };
}

test("Lobby Opening Ceremony follows VTV3 order: intro:start -> 12s wait -> entrance:start -> entranceCompleted -> game:start", () => {
  const g = new OlympiaGame("SANDBOX", {
    rulesetId: "O26",
    rounds: ["khoiDong", "vcnv", "tangToc", "veDich"],
    questionSet: SAMPLE_QUESTION_SET,
    seatCount: 4,
    teams: [{ name: "TS1" }, { name: "TS2" }, { name: "TS3" }, { name: "TS4" }],
  });
  const botSeats = new Set([1, 2, 3]);
  let now = 2_000_000;

  // 1. Triggers 12s MC intro first (never jumps straight to game:start!)
  const s1 = planNextAutoHostAction(g.state, botSeats, now);
  assert.equal(s1.step?.actionType, "intro:start");
  assert.equal(g.hostAction({ type: "intro:start" }, now).ok, true);

  // 2. At +5s, still waits for 12s MC intro
  const s2 = planNextAutoHostAction(g.state, botSeats, now + 5000);
  assert.equal(s2.step, null);

  // 3. At +12.5s, triggers entrance:start
  now += 12500;
  const s3 = planNextAutoHostAction(g.state, botSeats, now);
  assert.equal(s3.step?.actionType, "entrance:start");
  assert.equal(g.hostAction({ type: "entrance:start" }, now).ok, true);

  // 4. While entranceState.active is true, waits patiently
  const s4 = planNextAutoHostAction(g.state, botSeats, now + 2000);
  assert.equal(s4.step, null);

  // 5. After entrance completes, triggers game:start
  g.state.entranceState = null;
  g.state.entranceCompleted = true;
  const s5 = planNextAutoHostAction(g.state, botSeats, now + 20000);
  assert.equal(s5.step?.actionType, "game:start");
  assert.equal(g.hostAction({ type: "game:start" }, now + 20000).ok, true);
  assert.equal(g.state.stage, "playing");
});

test("Khởi Động O26 solo enforces strict 5s timeout -> kd:wrong", () => {
  const { g, now: t0 } = makeSandboxGame("O26");
  let now = t0;
  const botSeats = new Set([0, 1, 2, 3]);

  assert.equal(g.hostAction({ type: "kd:start" }, now).ok, true);
  now += 4000;
  assert.equal(g.hostAction({ type: "kd:next" }, now).ok, true);

  // At +2s (within 5s window): still waiting
  const mid = planNextAutoHostAction(g.state, botSeats, now + 2000);
  assert.equal(mid.step, null);

  // At +5.2s (after 5s expired): auto-marks kd:wrong!
  const timeoutEval = planNextAutoHostAction(g.state, botSeats, now + 5200);
  assert.equal(timeoutEval.step?.actionType, "kd:wrong");
});

test("VCNV Auto-Host triggers vcnv:revealTile after horizontal row is opened", () => {
  const { g, now: t0 } = makeSandboxGame("O26");
  let now = t0;
  const botSeats = new Set([0, 1, 2, 3]);

  g.hostAction({ type: "round:force", round: "vcnv" }, now);
  g.hostAction({ type: "banner:skip" }, now + 100);
  now += 2200;

  assert.equal(g.hostAction({ type: "vcnv:showGrid" }, now).ok, true);
  assert.equal(g.hostAction({ type: "vcnv:selectRow", row: 0 }, now + 500).ok, true);
  assert.equal(g.hostAction({ type: "vcnv:openQuestion" }, now + 1000).ok, true);
  assert.equal(g.hostAction({ type: "vcnv:timer" }, now + 1500).ok, true);
  const rowAns = g.state.vcnv!.rows[0].answer;
  g.playerAnswer(1, rowAns, now + 3000);
  assert.equal(g.hostAction({ type: "vcnv:reveal" }, now + 17000).ok, true);
  assert.equal(g.hostAction({ type: "vcnv:correct" }, now + 18000).ok, true);

  // Row 0 is opened, piece 0 not revealed yet -> Auto-Host MUST call vcnv:revealTile!
  g.state.vcnv!.phase = "grid";
  g.state.vcnv!.piecesRevealed[0] = false;
  const tileEval = planNextAutoHostAction(g.state, botSeats, now + 19000);
  assert.equal(tileEval.step?.actionType, "vcnv:revealTile");
  assert.equal(tileEval.step?.payload?.row, 0);
});

test("Auto-Host drives Khởi Động start -> next and cleanly PAUSES for Human TS1 solo turn", () => {
  const { g, now: t0 } = makeSandboxGame("O26");
  let now = t0;
  const botSeats = new Set([1, 2, 3]); // TS1 (0) is Human!

  // Step 1: kd:start
  const e1 = planNextAutoHostAction(g.state, botSeats, now);
  assert.equal(e1.step?.actionType, "kd:start");
  assert.equal(g.hostAction({ type: e1.step!.actionType }, now).ok, true);

  // Step 2: kd:next to reveal Q1 (advance by Auto-Host's calculated cooldown delay!)
  const e2 = planNextAutoHostAction(g.state, botSeats, now + 500);
  assert.equal(e2.step?.actionType, "kd:next");
  now += 500 + (e2.step?.delayMs ?? 4000);
  assert.equal(g.hostAction({ type: e2.step!.actionType }, now).ok, true);

  // Step 3: Q1 is revealed for Human TS1 -> Auto-Host MUST pause and wait for Human!
  now += 500;
  const e3 = planNextAutoHostAction(g.state, botSeats, now);
  assert.equal(e3.step, null);
  assert.equal(e3.waitingForHuman, true);
});

test("Auto-Host automates full Tăng Tốc question lifecycle (next -> timer -> Bot answers -> reveal -> grade -> next)", () => {
  const { g, now: t0 } = makeSandboxGame("O26");
  let now = t0;
  const botSeats = new Set([0, 1, 2, 3]); // All 4 bots

  g.hostAction({ type: "round:force", round: "tangToc" }, now);
  g.hostAction({ type: "banner:skip" }, now + 100);
  now += 2200;

  // 1. tt:next -> tt:show
  const e1 = planNextAutoHostAction(g.state, botSeats, now);
  assert.equal(e1.step?.actionType, "tt:next");
  assert.equal(g.hostAction({ type: "tt:next" }, now).ok, true);

  now += 1300;
  const e1b = planNextAutoHostAction(g.state, botSeats, now);
  assert.equal(e1b.step?.actionType, "tt:show");
  assert.equal(g.hostAction({ type: "tt:show" }, now).ok, true);

  // 2. tt:timer
  now += 1500;
  const e2 = planNextAutoHostAction(g.state, botSeats, now);
  assert.equal(e2.step?.actionType, "tt:timer");
  assert.equal(g.hostAction({ type: "tt:timer" }, now).ok, true);

  // 3. All 4 bots submit answers (Bot 3 gets it right!)
  const correctAns = g.state.tangToc!.questions[0].answer;
  g.playerAnswer(0, "Sai 1", now + 2000);
  g.playerAnswer(1, "Sai 2", now + 2500);
  g.playerAnswer(2, correctAns, now + 3000);
  g.playerAnswer(3, correctAns, now + 1800);

  // 4. All bots submitted -> Auto-Host triggers tt:reveal
  now += 3500;
  const e3 = planNextAutoHostAction(g.state, botSeats, now);
  assert.equal(e3.step?.actionType, "tt:reveal");
  assert.equal(g.hostAction({ type: "tt:reveal" }, now).ok, true);

  // 5. Auto-Host triggers tt:grade -> Bot 3 (+40) and Bot 2 (+30) score points!
  now += 2000;
  const e4 = planNextAutoHostAction(g.state, botSeats, now);
  assert.equal(e4.step?.actionType, "tt:grade");
  assert.equal(g.hostAction({ type: "tt:grade" }, now).ok, true);
  assert.equal(g.state.seats[3].score, 40);
  assert.equal(g.state.seats[2].score, 30);

  // 6. Auto-Host advances to Q2
  now += 3200;
  const e5 = planNextAutoHostAction(g.state, botSeats, now);
  assert.equal(e5.step?.actionType, "tt:next");
});

test("Auto-Host drives Về Đích O14 Bot turn (onStage -> showPackage -> Bot picks 4q package -> startQuestion -> timer -> wrong -> openSteal)", () => {
  const { g, now: t0 } = makeSandboxGame("O14");
  let now = t0;
  const botSeats = new Set([0, 1, 2, 3]);

  g.hostAction({ type: "round:force", round: "veDich" }, now);
  g.hostAction({ type: "banner:skip" }, now + 100);
  now += 2200;

  // 1. vd:onStage
  const e1 = planNextAutoHostAction(g.state, botSeats, now);
  assert.equal(e1.step?.actionType, "vd:onStage");
  assert.equal(g.hostAction({ type: "vd:onStage" }, now).ok, true);

  // 2. vd:showPackageGraphic
  now += 1500;
  const e2 = planNextAutoHostAction(g.state, botSeats, now);
  assert.equal(e2.step?.actionType, "vd:showPackageGraphic");
  assert.equal(g.hostAction({ type: "vd:showPackageGraphic" }, now).ok, true);

  // 3. Bot picks valid 4-question O14 package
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

  // 4. Auto-Host triggers vd:startQuestion -> vd:timer
  now += 1600;
  const e3 = planNextAutoHostAction(g.state, botSeats, now);
  assert.equal(e3.step?.actionType, "vd:startQuestion");
  assert.equal(g.hostAction({ type: "vd:startQuestion" }, now).ok, true);

  now += 1800;
  const e4 = planNextAutoHostAction(g.state, botSeats, now);
  assert.equal(e4.step?.actionType, "vd:timer");
  assert.equal(g.hostAction({ type: "vd:timer" }, now).ok, true);

  // 5. Bot answers wrong -> Auto-Host opens 5s steal window!
  assert.equal(g.hostAction({ type: "vd:wrong" }, now + 2000).ok, true);
  const e5 = planNextAutoHostAction(g.state, botSeats, now + 2500);
  assert.equal(e5.step?.actionType, "vd:openSteal");
  assert.equal(g.hostAction({ type: "vd:openSteal" }, now + 2500).ok, true);
});
