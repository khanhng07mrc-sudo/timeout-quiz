import test from "node:test";
import assert from "node:assert/strict";
import {
  BOT_TIER_ORDER,
  BOT_TIER_PRESETS,
  chooseBotVeDichPackage,
  classifyQuestionDomain,
  computeCorrectProbability,
  createBotProfile,
  createInitialMentalState,
  evaluateBotMentalState,
  generatePlausibleWrongAnswer,
  planBotBuzzDecision,
  planBotCnvBell,
  planBotTypedAnswer,
  planRapidKhoiDongTiming,
  shouldBotUseHopeStar,
  updateMentalAfterResult,
} from "./bot-engine";
import { cleanVcnvWord, normalizeAnswer } from "./engine";
import { classifyOlympiaQuestion } from "./ai-classifier";

test("5 Olympia tier presets increase monotonically in knowledge, speed, boldness, composure", () => {
  for (let i = 1; i < BOT_TIER_ORDER.length; i++) {
    const prev = BOT_TIER_PRESETS[BOT_TIER_ORDER[i - 1]];
    const curr = BOT_TIER_PRESETS[BOT_TIER_ORDER[i]];
    assert.ok(curr.knowledge > prev.knowledge, `${curr.id} knowledge > ${prev.id}`);
    assert.ok(curr.speed > prev.speed, `${curr.id} speed > ${prev.id}`);
    assert.ok(curr.boldness > prev.boldness, `${curr.id} boldness > ${prev.id}`);
    assert.ok(curr.composure > prev.composure, `${curr.id} composure > ${prev.id}`);
  }
});

test("Strong ('Tủ' +18%) and Weak ('Lệch tủ' -22%) domain modifiers create realistic contrasts", () => {
  const bot = {
    ...createBotProfile(0, "quy", true),
    knowledge: 80,
    strongDomains: ["toan_tin" as const],
    weakDomain: "van_su" as const,
  };
  const calmMental = evaluateBotMentalState(bot, createInitialMentalState(), {
    round: "khoiDong",
    seatScore: 50,
    leaderScore: 50,
  });

  const pStrong = computeCorrectProbability({
    profile: bot,
    mentalEval: calmMental,
    domain: "toan_tin",
  });
  const pNeutral = computeCorrectProbability({
    profile: bot,
    mentalEval: calmMental,
    domain: "sinh_dia",
  });
  const pWeak = computeCorrectProbability({
    profile: bot,
    mentalEval: calmMental,
    domain: "van_su",
  });

  assert.ok(pStrong >= 0.95, `expected strong domain ~95%+, got ${pStrong}`);
  assert.ok(pStrong > pNeutral && pNeutral > pWeak, "strong > neutral > weak");
  assert.ok(pWeak <= 0.62, `expected weak domain <= 62%, got ${pWeak}`);
});

test("Stage psychology: streaks boost hype, NSHV/CHP pressure hurts low-composure more than CKN", () => {
  const nervousBot = createBotProfile(0, "tap_su", true);
  const steelBot = createBotProfile(1, "chung_ket_nam", true);

  let hypedState = createInitialMentalState();
  hypedState = updateMentalAfterResult(hypedState, true);
  hypedState = updateMentalAfterResult(hypedState, true);
  const hypedEval = evaluateBotMentalState(steelBot, hypedState, {
    round: "khoiDong",
    seatScore: 80,
    leaderScore: 80,
  });
  assert.equal(hypedEval.mental.mood, "hyped");
  assert.ok(hypedEval.accuracyDelta > 0);
  assert.ok(hypedEval.delayMultiplier < 1);

  const nervousEval = evaluateBotMentalState(nervousBot, createInitialMentalState(), {
    round: "veDich",
    isHopeStar: true,
    seatScore: 40,
    leaderScore: 100,
  });
  const steelEval = evaluateBotMentalState(steelBot, createInitialMentalState(), {
    round: "veDich",
    isHopeStar: true,
    seatScore: 40,
    leaderScore: 100,
  });
  assert.equal(nervousEval.mental.mood, "nervous");
  assert.ok(nervousEval.accuracyDelta < steelEval.accuracyDelta, "low composure suffers more under NSHV");
  assert.equal(steelEval.mental.mood, "clutch", "high composure + trailing triggers clutch");
});

test("Domain classifier maps Vietnamese Olympia subjects accurately", () => {
  assert.equal(classifyQuestionDomain("Toán học", "Số nguyên tố nhỏ nhất"), "toan_tin");
  assert.equal(classifyQuestionDomain("Vật lý", "Đơn vị điện trở Ohm"), "ly_hoa");
  assert.equal(classifyQuestionDomain("Sinh học", "ADN trong tế bào"), "sinh_dia");
  assert.equal(classifyQuestionDomain("Lịch sử", "Chiến thắng Điện Biên Phủ"), "van_su");
  assert.equal(classifyQuestionDomain("Tiếng Anh", "Find synonym"), "anh_nghe_thuat");
});

test("Plausible wrong answer generator produces valid non-matching distractors for VCNV, numeric, and sequence Tăng Tốc", () => {
  const fixedRng = () => 0.2;

  const wrongNum = generatePlausibleWrongAnswer({
    correctAnswer: "1975",
    domain: "van_su",
    mode: "tangToc",
    rng: fixedRng,
  });
  assert.notEqual(normalizeAnswer(wrongNum), "1975");
  assert.match(wrongNum, /^\d{4}$/);

  const wrongSeq = generatePlausibleWrongAnswer({
    correctAnswer: "A-C-B-D",
    domain: "hieu_biet_chung",
    mode: "tangToc",
    rng: fixedRng,
  });
  assert.notEqual(normalizeAnswer(wrongSeq), normalizeAnswer("A-C-B-D"));
  assert.ok(wrongSeq.includes("-"));

  const wrongVcnv = generatePlausibleWrongAnswer({
    correctAnswer: "HÀ NỘI",
    domain: "sinh_dia",
    mode: "vcnv",
    rng: fixedRng,
  });
  assert.notEqual(normalizeAnswer(wrongVcnv), normalizeAnswer("HÀ NỘI"));
  assert.ok(Math.abs(cleanVcnvWord(wrongVcnv).length - cleanVcnvWord("HÀ NỘI").length) <= 1);
});

test("Về Đích package picker respects O13-O14 (4q), O15-O19 (3q), O22 Q1 (2q), and O26 (3q) rulesets", () => {
  const ckn = createBotProfile(0, "chung_ket_nam", true);
  const mental = evaluateBotMentalState(ckn, createInitialMentalState(), {
    round: "veDich",
    seatScore: 100,
    leaderScore: 160,
  });

  const pkgO14 = chooseBotVeDichPackage({
    profile: ckn,
    mentalEval: mental,
    rulesetId: "O14",
    seatScore: 100,
    leaderScore: 160,
  });
  assert.equal(pkgO14.length, 4);
  assert.equal(pkgO14.reduce((a, b) => a + b, 0), 80);

  const pkgO18 = chooseBotVeDichPackage({
    profile: ckn,
    mentalEval: mental,
    rulesetId: "O18",
    seatScore: 100,
    leaderScore: 160,
  });
  assert.equal(pkgO18.length, 3);
  assert.equal(pkgO18.reduce((a, b) => a + b, 0), 80);

  const pkgO22Q1 = chooseBotVeDichPackage({
    profile: ckn,
    mentalEval: mental,
    rulesetId: "O22",
    o22Quarter: 1,
    seatScore: 100,
    leaderScore: 160,
  });
  assert.equal(pkgO22Q1.length, 2);
  assert.ok(pkgO22Q1.every((p) => p === 20 || p === 40));

  const pkgO26 = chooseBotVeDichPackage({
    profile: ckn,
    mentalEval: mental,
    rulesetId: "O26",
    seatScore: 100,
    leaderScore: 160,
  });
  assert.equal(pkgO26.length, 3);
  assert.ok(pkgO26.every((p) => p === 20 || p === 30));
});

test("Typed answer, buzzer, CNV bell, and Hope Star planners behave within valid timing bounds", () => {
  const bot = createBotProfile(1, "thang", true);
  const mental = evaluateBotMentalState(bot, createInitialMentalState(), {
    round: "tangToc",
    seatScore: 80,
    leaderScore: 90,
  });

  const typed = planBotTypedAnswer({
    profile: bot,
    mentalEval: mental,
    mode: "tangToc",
    correctAnswer: "Quang hợp",
    domain: "sinh_dia",
    timerMs: 30000,
    rng: () => 0.1,
  });
  assert.ok(typed.initialDelayMs >= 1400 && typed.initialDelayMs < 29000);

  const buzz = planBotBuzzDecision({
    profile: bot,
    mentalEval: mental,
    correctAnswer: "Newton",
    domain: "ly_hoa",
    maxWindowMs: 4500,
    rng: () => 0.1,
  });
  assert.ok(buzz.delayMs >= 100 && buzz.delayMs <= 4200);

  const noClueBell = planBotCnvBell({
    profile: bot,
    mentalEval: mental,
    keyword: "VIỆT NAM",
    openedRowsCount: 0,
    piecesRevealedCount: 0,
  });
  assert.equal(noClueBell.shouldRing, false);

  const starAlreadyUsed = shouldBotUseHopeStar({
    profile: bot,
    mentalEval: mental,
    qIdx: 2,
    totalQuestions: 3,
    questionPoints: 30,
    domain: bot.strongDomains[0],
    alreadyUsed: true,
    seatScore: 50,
    leaderScore: 120,
  });
  assert.equal(starAlreadyUsed, false);
});

test("Rapid Khởi Động & Buzzer use organic 3-tier timing distributions (fast, medium, slow/hesitant)", () => {
  const bot = createBotProfile(0, "quy", true);
  const mental = evaluateBotMentalState(bot, createInitialMentalState(), {
    round: "khoiDong",
    seatScore: 40,
    leaderScore: 60,
  });

  // Fast tier (low roll, correct, strong domain)
  const fast = planRapidKhoiDongTiming({
    profile: bot,
    mentalEval: mental,
    domain: bot.strongDomains[0],
    isCorrect: true,
    questionLength: 40,
    remainingClockMs: 45000,
    rng: () => 0.05,
  });
  assert.equal(fast.waitForMc, false);
  assert.ok(fast.delayMs >= 600 && fast.delayMs <= 1450);

  // Medium tier (mid roll)
  const medium = planRapidKhoiDongTiming({
    profile: bot,
    mentalEval: mental,
    domain: "hieu_biet_chung",
    isCorrect: true,
    questionLength: 85,
    remainingClockMs: 45000,
    rng: () => 0.55,
  });
  assert.ok(medium.delayMs >= 1050 && medium.delayMs <= 2600);

  // Slow/hesitant tier (high roll, weak domain, wrong)
  const slow = planRapidKhoiDongTiming({
    profile: bot,
    mentalEval: mental,
    domain: bot.weakDomain ?? "van_su",
    isCorrect: false,
    questionLength: 90,
    remainingClockMs: 45000,
    rng: () => 0.96,
  });
  assert.equal(slow.waitForMc, true);
  assert.ok(slow.delayMs >= 1100 && slow.delayMs <= 3900);

  // Buzzer 3-tier: fast vs late
  const fastBuzz = planBotBuzzDecision({
    profile: bot,
    mentalEval: mental,
    correctAnswer: "Oxy",
    domain: bot.strongDomains[0],
    maxWindowMs: 3000,
    rng: () => 0.05,
  });
  const lateBuzz = planBotBuzzDecision({
    profile: bot,
    mentalEval: mental,
    correctAnswer: "Oxy",
    domain: bot.weakDomain ?? "van_su",
    maxWindowMs: 3000,
    isOpponentDominating: true,
    rng: () => 0.96,
  });
  assert.ok(fastBuzz.delayMs < 450, `Expected fast buzz < 450ms, got ${fastBuzz.delayMs}`);
  assert.ok(lateBuzz.delayMs >= 1200, `Expected late buzz >= 1200ms, got ${lateBuzz.delayMs}`);
});

test("AI Classifier & semantic distractor prevent mis-tagging 'hiện đại' as Sử and never output 'Truyện Kiều' for management Qs", () => {
  const qText =
    "Phong cách lãnh đạo trong đó nhà quản lý vừa chú trọng kết quả công việc vừa quan tâm hỗ trợ nhân viên theo mô hình hiện đại gọi là phong cách gì?";
  const classified = classifyOlympiaQuestion(qText, "Lãnh đạo hỗ trợ", "Chương 7");
  assert.equal(classified.subject, "Lĩnh vực khác");

  const botDomain = classifyQuestionDomain("Sử", qText);
  assert.equal(botDomain, "hieu_biet_chung");

  for (let i = 0; i < 25; i++) {
    const wrong = generatePlausibleWrongAnswer({
      correctAnswer: "Lãnh đạo hỗ trợ",
      domain: botDomain,
      mode: "oral",
      questionText: qText,
    });
    assert.ok(
      !/truyện kiều|trần hưng đạo|nguyễn du/i.test(wrong),
      `Unexpected off-context distractor: ${wrong}`
    );
  }
});
