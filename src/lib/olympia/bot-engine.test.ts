import test from "node:test";
import assert from "node:assert/strict";
import type { NextRequest } from "next/server";
import {
  ATHLETE_PERSON_DISTRACTORS,
  BOT_PLAYSTYLE_LIST,
  BOT_PLAYSTYLE_META,
  BOT_PLAYSTYLE_ROUND_PROFILE,
  BOT_TIER_ORDER,
  BOT_TIER_PRESETS,
  CHEMICAL_DISTRACTORS,
  CONTESTANT_VOICE_PERSONAS,
  LITERATURE_WORK_DISTRACTORS,
  PLACE_DISTRACTORS,
  allocateAntiClusterTypedTime,
  analyzeVisualClueState,
  autoJudgeBotAnswer,
  buildContestantMcFollowUpReply,
  buildDynamicCnvMcFollowUp,
  buildRealisticCnvReasoning,
  interpretVisualCornerImagery,
  buildVeDichPackageSpeech,
  chooseBotVeDichPackage,
  classifyQuestionDomain,
  classifyQuestionEntityType,
  collectAnswerPool,
  computeBotRoundRatings,
  computeCorrectProbability,
  createBotProfile,
  createInitialMentalState,
  decideBlindContestantResponse,
  estimateBlindQuestionDifficulty,
  estimateQuestionDifficulty,
  estimateTypedKeystrokes,
  evaluateBotMentalState,
  evaluateMatchLookahead,
  evaluateOralConfidenceAndTiming,
  extractBlindQuestionTraits,
  extractQuestionTraits,
  formatNaturalSpokenAnswer,
  generateBlindContestantGuess,
  generateNaturalCorrectAnswer,
  generatePlausibleWrongAnswer,
  getRulesetSkipProbabilityFactor,
  isBlindAnswerCorrect,
  isCandidateCompatibleWithEntity,
  planBlindBuzzDecision,
  planBlindTypedContestantAnswer,
  planBotBuzzDecision,
  planBotCnvBell,
  planBotTypedAnswer,
  planRapidKhoiDongTiming,
  rerollAdaptiveBotStrategy,
  resolveContestantVoiceSpec,
  shouldBotUseHopeStar,
  updateMentalAfterResult,
  type BlindQuestionContext,
  type QuestionEntityType,
} from "./bot-engine";
import {
  FORBIDDEN_SECRET_KEYS,
  buildSeatIntelCacheKey,
  fetchBotIntelBatchForSeats,
  fetchBotIntelForSeat,
  hasForbiddenSecretKeys,
  resetBotIntelClientForTest,
  sanitizeBlindBotIntelPayload,
} from "./bot-intel-client";
import { POST as botIntelPost } from "../../app/api/olympia/bot-intel/route";
import { POST as botIntelBatchPost } from "../../app/api/olympia/bot-intel/batch/route";
import { OlympiaGame, cleanVcnvWord, normalizeAnswer } from "./engine";
import { SAMPLE_QUESTION_SET } from "./sample-questions";
import { classifyOlympiaQuestion } from "./ai-classifier";
import { formatOrderingSequenceForSpeech } from "./tts";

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

test("5 Bot Playstyles replace fixed domain tags and adapt accuracy to QuestionTraits", () => {
  assert.equal(BOT_PLAYSTYLE_LIST.length, 5);
  for (const ps of BOT_PLAYSTYLE_LIST) {
    assert.ok(BOT_PLAYSTYLE_META[ps]?.label, `Missing meta for playstyle ${ps}`);
  }

  const speedBot = { ...createBotProfile(0, "quy", true, "toc_do"), knowledge: 75 };
  const deepBot = { ...createBotProfile(1, "quy", true, "cau_kho"), knowledge: 75 };
  const visualBot = { ...createBotProfile(2, "quy", true, "truc_quan"), knowledge: 75 };
  const calmMental = evaluateBotMentalState(speedBot, createInitialMentalState(), {
    round: "khoiDong",
    seatScore: 50,
    leaderScore: 50,
  });

  const shortTraits = extractQuestionTraits({
    questionText: "Thủ đô của Pháp là gì?",
    correctAnswer: "Paris",
    round: "khoiDong",
  });
  const deepTraits = extractQuestionTraits({
    questionText:
      "Giải thích cơ chế nguyên lý hoạt động và điều kiện cân bằng động của hệ phản ứng thuận nghịch ở nhiệt độ cao?",
    correctAnswer: "Nguyên lý chuyển dịch cân bằng Le Chatelier",
    round: "veDich",
    points: 30,
  });
  const visualTraits = extractQuestionTraits({
    questionText: "Quan sát hình ảnh và cho biết biểu tượng này của tổ chức nào?",
    correctAnswer: "ASEAN",
    round: "tangToc",
    hasVisual: true,
  });

  const pSpeedShort = computeCorrectProbability({ profile: speedBot, mentalEval: calmMental, traits: shortTraits });
  const pSpeedDeep = computeCorrectProbability({ profile: speedBot, mentalEval: calmMental, traits: deepTraits });
  const pDeepOnComplex = computeCorrectProbability({ profile: deepBot, mentalEval: calmMental, traits: deepTraits });
  const pVisualOnImg = computeCorrectProbability({ profile: visualBot, mentalEval: calmMental, traits: visualTraits });
  const pSpeedOnImg = computeCorrectProbability({ profile: speedBot, mentalEval: calmMental, traits: visualTraits });

  assert.ok(pSpeedShort > pSpeedDeep, `toc_do favors short recall (${pSpeedShort}) over deep (${pSpeedDeep})`);
  assert.ok(pDeepOnComplex > pSpeedDeep, `cau_kho outperforms toc_do on deep Q (${pDeepOnComplex} vs ${pSpeedDeep})`);
  assert.ok(pVisualOnImg > pSpeedOnImg, `truc_quan outperforms on visual Q (${pVisualOnImg} vs ${pSpeedOnImg})`);
});

test("Distractor generator avoids off-topic poets (Tố Hữu) on management questions and never emits joke phrases", () => {
  const forbidden = new Set([
    normalizeAnswer("Tố Hữu"),
    normalizeAnswer("Nguyễn Du"),
    normalizeAnswer("Hồ Xuân Hương"),
    normalizeAnswer("EM BÓ TAY Ạ"),
    normalizeAnswer("KHÔNG BIẾT NỮA"),
  ]);
  for (let i = 0; i < 12; i++) {
    const wrong = generatePlausibleWrongAnswer({
      correctAnswer: "Frederick Taylor",
      domain: "van_su",
      mode: "tangToc",
      questionText: "Dựa vào dữ liệu lịch sử quản trị, hãy cho biết tên nhà quản trị kinh điển này là ai?",
      rng: () => (i * 0.08 + 0.02) % 0.99,
    });
    assert.ok(!forbidden.has(normalizeAnswer(wrong)), `Absurd distractor on management Q: ${wrong}`);

    const wrongVcnv = generatePlausibleWrongAnswer({
      correctAnswer: "QUẢN TRỊ",
      domain: "hieu_biet_chung",
      mode: "vcnv",
      questionText: "Hoạt động lập kế hoạch, tổ chức, lãnh đạo và kiểm soát nguồn lực tổ chức?",
      rng: () => (i * 0.08 + 0.02) % 0.99,
    });
    assert.ok(!forbidden.has(normalizeAnswer(wrongVcnv)), `Joke distractor in VCNV: ${wrongVcnv}`);
  }

  // Open-ended Ve Dich conceptual Q must NEVER leak unrelated VCNV pool words ('KIỂM SOÁT') or generic geography ('Sông Hồng')
  const vcnvCrossPool = [
    { text: "KIỂM SOÁT", domain: "hieu_biet_chung" as const },
    { text: "BÓNG ĐÁ", domain: "hieu_biet_chung" as const },
    { text: "Sông Hồng", domain: "sinh_dia" as const },
  ];
  for (let i = 0; i < 8; i++) {
    const vdWrong = generatePlausibleWrongAnswer({
      correctAnswer: "Kết quả xấu nhất lớn nhất",
      domain: "hieu_biet_chung",
      mode: "oral",
      questionText:
        "Trong điều kiện bất định, tiêu chuẩn ra quyết định bi quan (Maximin) của Wald yêu cầu nhà quản lý lựa chọn phương án có đặc điểm như thế nào?",
      pool: vcnvCrossPool,
      allowSkip: false,
      rng: () => (i * 0.12) % 0.99,
    });
    assert.ok(
      !/kiểm soát|bóng đá|sông hồng|truyện kiều|tố hữu/i.test(vdWrong),
      `Unrelated distractor leaked into Ve Dich Q: ${vdWrong}`
    );
  }

  // Steal buzz wrong answer receives questionText & matches sub-entity (river Q -> river distractor only)
  const stealBot = { ...createBotProfile(0, "tuan", true, "toc_do"), knowledge: 40 };
  const stealMental = evaluateBotMentalState(stealBot, createInitialMentalState(), {
    round: "veDich",
    isStealAttempt: true,
    seatScore: 100,
    leaderScore: 120,
  });
  const riverBuzz = planBotBuzzDecision({
    profile: stealBot,
    mentalEval: stealMental,
    correctAnswer: "Sông Cửu Long",
    questionText: "Dòng sông nào có tên gọi bắt nguồn từ chín nhánh đổ ra biển ở miền Tây Nam Bộ?",
    domain: "sinh_dia",
    maxWindowMs: 4500,
    isSteal: true,
    rng: () => 0.99,
  });
  assert.ok(
    /sông|chưa nhớ|quên mất/i.test(riverBuzz.spokenAnswer),
    `Expected river or graceful uncertainty, got: ${riverBuzz.spokenAnswer}`
  );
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
    questionText: "Chiến dịch Hồ Chí Minh giải phóng miền Nam diễn ra vào năm nào?",
    domain: "van_su",
    mode: "tangToc",
    rng: fixedRng,
  });
  assert.notEqual(normalizeAnswer(wrongNum), "1975");
  assert.match(wrongNum, /^\d{4}$/);

  const wrongSeq = generatePlausibleWrongAnswer({
    correctAnswer: "A-C-B-D",
    questionText: "Hãy sắp xếp các sự kiện sau theo đúng trình tự thời gian (A-B-C-D): A. 1945 B. 1954 C. 1973 D. 1975",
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
    domain: "toan_tin",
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

  // Fast tier (low roll, correct, toc_do / short Q)
  const fast = planRapidKhoiDongTiming({
    profile: bot,
    mentalEval: mental,
    domain: "toan_tin",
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

  // Slow/hesitant tier (high roll, wrong)
  const slow = planRapidKhoiDongTiming({
    profile: bot,
    mentalEval: mental,
    domain: "van_su",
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
    domain: "toan_tin",
    maxWindowMs: 3000,
    rng: () => 0.05,
  });
  const lateBuzz = planBotBuzzDecision({
    profile: bot,
    mentalEval: mental,
    correctAnswer: "Oxy",
    domain: "van_su",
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

  // VCNV management row ("TỔ CHỨC") must NEVER produce unrelated generic words like "BÓNG ĐÁ"
  const vcnvQ = "Chức năng thiết kế cơ cấu bộ máy, phân công nhiệm vụ và phân quyền trong doanh nghiệp được gọi là gì?";
  for (let i = 0; i < 25; i++) {
    const wrongVcnv = generatePlausibleWrongAnswer({
      correctAnswer: "TỔ CHỨC",
      domain: "hieu_biet_chung",
      mode: "vcnv",
      questionText: vcnvQ,
    });
    assert.ok(
      !/bóng đá|cà phê|sông|núi|biển/i.test(wrongVcnv),
      `Unexpected unrelated VCNV distractor: ${wrongVcnv}`
    );
  }
});

test("Automatic 5-tier question difficulty makes trivial Qs ~93-99% accurate & fast, while extreme Qs drop accuracy sharply", () => {
  const tuanBot = createBotProfile(0, "tuan", true);
  const mental = evaluateBotMentalState(tuanBot, createInitialMentalState(), {
    round: "khoiDong",
    seatScore: 40,
    leaderScore: 60,
  });

  const trivialDiff = estimateQuestionDifficulty({
    questionText: "Tính tổng 15 + 25 bằng bao nhiêu?",
    correctAnswer: "40",
    round: "khoiDong",
  });
  assert.equal(trivialDiff.tier, "trivial");
  assert.ok(trivialDiff.speedMultiplier < 0.75);
  const trivialProb = computeCorrectProbability({
    profile: tuanBot,
    mentalEval: mental,
    domain: "toan_tin",
    difficulty: trivialDiff,
  });
  assert.ok(trivialProb >= 0.93, `Expected trivial prob >= 0.93, got ${trivialProb}`);

  const extremeDiff = estimateQuestionDifficulty({
    questionText:
      "Trong phân tích chiến lược quản trị tài chính doanh nghiệp đa quốc gia, mô hình cơ chế điều tiết và so sánh xác suất đồng thời kết hợp học thuyết định giá tài sản vốn (CAPM) với rủi ro hệ thống được xác định theo công thức nào?",
    correctAnswer: "Mô hình chiết khấu dòng tiền tự do điều chỉnh rủi ro hệ thống",
    round: "veDich",
    points: 40,
  });
  assert.equal(extremeDiff.tier, "extreme");
  assert.ok(extremeDiff.speedMultiplier > 1.25);
  const extremeProb = computeCorrectProbability({
    profile: tuanBot,
    mentalEval: mental,
    domain: "hieu_biet_chung",
    difficulty: extremeDiff,
  });
  assert.ok(extremeProb < 0.45, `Expected extreme prob < 0.45, got ${extremeProb}`);
});

test("Ordering sequence TTS reads ABCD as 'A, Bê, Xê, Đê' & 1234 as 'Một, Hai, Ba, Bốn' (preserving years), and visual clue analyzer weighs focal center + patch clarity", () => {
  assert.equal(formatOrderingSequenceForSpeech("ABCD"), "A, Bê, Xê, Đê");
  assert.equal(formatOrderingSequenceForSpeech("B-D-A-C"), "Bê, Đê, A, Xê");
  assert.equal(formatOrderingSequenceForSpeech("1234"), "Một, Hai, Ba, Bốn");
  assert.equal(formatOrderingSequenceForSpeech("3-1-4-2"), "Ba, Một, Bốn, Hai");
  assert.equal(formatOrderingSequenceForSpeech("1975"), null);
  assert.equal(formatOrderingSequenceForSpeech("2026"), null);

  const flatCorner = analyzeVisualClueState({
    piecesRevealed: [true, false, false, false, false],
    openedRowsCount: 0,
    patchClarity: 0.2,
  });
  const focalCenter = analyzeVisualClueState({
    piecesRevealed: [true, false, false, false, true],
    openedRowsCount: 2,
    openedRowTexts: ["QUẢN LÝ", "TỔ CHỨC"],
    keyword: "QUẢN TRỊ",
    patchClarity: 0.9,
  });
  assert.ok(
    focalCenter.evidenceScore > flatCorner.evidenceScore + 0.35,
    `Expected focal center evidence (${focalCenter.evidenceScore}) >> flat corner (${flatCorner.evidenceScore})`
  );

  const reason = buildRealisticCnvReasoning({
    spokenKeyword: "QUẢN TRỊ",
    openedRowAnswers: ["HOẠCH ĐỊNH", "TỔ CHỨC"],
    keywordLength: 7,
    piecesRevealedCount: 2,
    willBeCorrect: true,
    rng: () => 0.1,
  });
  assert.ok(reason.includes("HOẠCH ĐỊNH") && reason.includes("TỔ CHỨC") && reason.includes("7 chữ cái"));

  assert.equal(buildVeDichPackageSpeech([20, 20, 20]), "Dạ, em xin chọn gói ba câu 20 điểm ạ!");
  assert.equal(buildVeDichPackageSpeech([20, 30, 20]), "Dạ, em xin chọn gói 20, 30, 20 điểm ạ!");
});

test("Safe leader package protection, Top-1/Top-2 selective blocking without no-answer bluffing, no buzzer skip, & NSHV strategy", () => {
  const boldBot = createBotProfile(0, BOT_TIER_ORDER[4], true); // Chung Kết Năm (bold, knowledgeable)
  const mental = evaluateBotMentalState(boldBot, createInitialMentalState(), {
    round: "veDich",
    seatScore: 220,
    leaderScore: 220,
  });

  // 1. Safe leader (>= 45 lead over runner-up) picks low/defensive questions
  const leaderPkg = chooseBotVeDichPackage({
    profile: boldBot,
    mentalEval: mental,
    rulesetId: "O26",
    seatScore: 220,
    leaderScore: 220,
    runnerUpScore: 165,
    rng: () => 0.5,
  });
  assert.deepEqual(leaderPkg, [20, 20, 20]);

  // Deep trailer (>= 65 behind leader) picks high points
  const trailerPkg = chooseBotVeDichPackage({
    profile: boldBot,
    mentalEval: mental,
    rulesetId: "O26",
    seatScore: 100,
    leaderScore: 200,
    runnerUpScore: 200,
    rng: () => 0.5,
  });
  assert.deepEqual(trailerPkg, [30, 30, 30]);

  // 2. Steal wrong answer with allowSkip: false NEVER returns skip phrase
  for (let i = 0; i < 8; i++) {
    const ans = generatePlausibleWrongAnswer({
      correctAnswer: "Quang hợp",
      domain: "sinh_dia",
      mode: "oral",
      questionText: "Mô hình nào giải thích nguyên tắc chiến lược tổ chức?",
      allowSkip: false,
      rng: () => (i * 0.11) % 0.99,
    });
    assert.ok(!/^em xin bỏ qua/i.test(ans), `Expected no skip phrase, got: ${ans}`);
  }

  // 3. Tactical blocking (use deterministic 2-step RNG: knows-roll=0.95 [never knows], block-roll=0.05 [triggers iff blockingChance > 0.05])
  const makeTwoStepRng = (vals: number[]) => {
    let idx = 0;
    return () => vals[Math.min(idx++, vals.length - 1)];
  };

  // Top-3-only race should NOT trigger blocking buzz even when block-roll=0.05
  const top3Race = planBotBuzzDecision({
    profile: boldBot,
    mentalEval: mental,
    correctAnswer: "Không rõ",
    domain: "anh_nghe_thuat",
    maxWindowMs: 4500,
    isSteal: true,
    questionPoints: 20,
    seatScore: 110,
    opponents: [
      { seatId: 1, score: 240, playstyle: "cau_kho", knowledge: 78, eligibleToAnswer: true }, // Sole leader far ahead (+40 > 1.5*20)
      { seatId: 2, score: 200, playstyle: "toc_do", knowledge: 70, eligibleToAnswer: false }, // Turn owner (cannot steal)
      { seatId: 3, score: 120, playstyle: "toan_dien", knowledge: 72, eligibleToAnswer: true }, // +20 => 140 < Top 2 (200) -> pure Top-3 race
    ],
    rng: makeTwoStepRng([0.95, 0.05, 0.5]),
  });
  assert.equal(top3Race.shouldBuzz, false);

  // "No one expected to know" -> strictly refuses to bluff-buzz even when seat could reach Top 1 & block-roll=0.05
  const extremeUnknowable = estimateQuestionDifficulty({
    questionText:
      "Trong phân tích chiến lược quản trị tài chính đa quốc gia mô hình cơ chế điều tiết CAPM mở rộng tính theo công thức nào?",
    correctAnswer: "Chiết khấu dòng tiền tự do điều chỉnh rủi ro",
    round: "veDich",
    points: 40,
  });
  const nobodyKnows = planBotBuzzDecision({
    profile: boldBot,
    mentalEval: mental,
    correctAnswer: "Chiết khấu",
    domain: "hieu_biet_chung",
    difficulty: extremeUnknowable,
    maxWindowMs: 4500,
    isSteal: true,
    questionPoints: 30,
    seatScore: 190,
    opponents: [
      { seatId: 1, score: 200, playstyle: "toc_do", knowledge: 65, eligibleToAnswer: true },
    ],
    rng: makeTwoStepRng([0.95, 0.05, 0.5]),
  });
  assert.equal(nobodyKnows.shouldBuzz, false);

  // Genuine Top-1 threat on non-calculation conceptual question -> tactical blocking buzz activates
  const top1ThreatBlock = planBotBuzzDecision({
    profile: boldBot,
    mentalEval: mental,
    correctAnswer: "Phương trình Maxwell",
    questionText: "Hệ phương trình cơ bản mô tả trường điện từ mang tên nhà vật lý nào?",
    domain: "ly_hoa",
    maxWindowMs: 4500,
    isSteal: true,
    questionPoints: 30,
    seatScore: 205,
    opponents: [
      { seatId: 1, score: 190, playstyle: "cau_kho", knowledge: 80, eligibleToAnswer: true }, // 190+30=220 overtakes Top 1!
    ],
    rng: makeTwoStepRng([0.95, 0.05, 0.5]),
  });
  assert.equal(top1ThreatBlock.shouldBuzz, true);

  // Calculation questions block blind tactical steals even on tight Top-1 score gap
  const calcNoBlindBlock = planBotBuzzDecision({
    profile: boldBot,
    mentalEval: mental,
    correctAnswer: "1/2",
    questionText: "Tính tích phân xác định của sin(2x) từ 0 đến pi/4 bằng bao nhiêu?",
    domain: "toan_tin",
    maxWindowMs: 4500,
    isSteal: true,
    questionPoints: 30,
    seatScore: 205,
    opponents: [
      { seatId: 1, score: 190, playstyle: "cau_kho", knowledge: 80, eligibleToAnswer: true },
    ],
    rng: makeTwoStepRng([0.99, 0.05, 0.5]),
  });
  assert.equal(calcNoBlindBlock.shouldBuzz, false);

  // 4. Hope Star restraint for comfortable leader vs activation for trailing anchor
  const leaderStar = shouldBotUseHopeStar({
    profile: boldBot,
    mentalEval: mental,
    qIdx: 0,
    totalQuestions: 3,
    questionPoints: 30,
    domain: "hieu_biet_chung",
    alreadyUsed: false,
    seatScore: 220,
    leaderScore: 220,
    runnerUpScore: 170,
    rng: () => 0.05,
  });
  assert.equal(leaderStar, false);

  const trailingAnchorStar = shouldBotUseHopeStar({
    profile: boldBot,
    mentalEval: mental,
    qIdx: 2,
    totalQuestions: 3,
    questionPoints: 30,
    domain: "toan_tin",
    alreadyUsed: false,
    seatScore: 170,
    leaderScore: 215,
    runnerUpScore: 215,
    remainingTurnsAfterMe: 0,
    passedDomains: ["van_su", "anh_nghe_thuat"],
    rng: () => 0.1,
  });
  assert.equal(trailingAnchorStar, true);

  // 5. Typed answer differentiation: short/easy/smart snaps < 1s while slow/weak spreads late
  const cknBot = createBotProfile(0, "chung_ket_nam", true, "toc_do");
  const cknMental = evaluateBotMentalState(cknBot, createInitialMentalState(), {
    round: "tangToc",
    seatScore: 120,
    leaderScore: 120,
  });
  const snapTyped = planBotTypedAnswer({
    profile: cknBot,
    mentalEval: cknMental,
    mode: "tangToc",
    correctAnswer: "15%",
    domain: "hieu_biet_chung",
    timerMs: 20000,
    questionText: "Giá trị còn thiếu là bao nhiêu?",
    rng: () => 0.05,
  });
  assert.ok(snapTyped.initialDelayMs < 1000, `Expected sub-1s snap for '15%' by CKN bot, got ${snapTyped.initialDelayMs}ms`);

  // ~10-keystroke Vietnamese word ('KHẢO SÁT') must NEVER submit under 1s even on fastest snap roll
  const mediumTenKeyTyped = planBotTypedAnswer({
    profile: cknBot,
    mentalEval: cknMental,
    mode: "vcnv",
    correctAnswer: "KHẢO SÁT",
    domain: "hieu_biet_chung",
    timerMs: 15000,
    questionText: "Phương pháp thu thập dữ liệu phổ biến bằng bảng hỏi là gì?",
    rng: () => 0.05,
  });
  assert.ok(
    mediumTenKeyTyped.initialDelayMs >= 1200,
    `Expected >= 1200ms physical typing time for 'KHẢO SÁT', got ${mediumTenKeyTyped.initialDelayMs}ms`
  );

  // CNV bell must NEVER emit willBeCorrect: false with exact keyword match, and reasoning cites corner visual clue
  for (let i = 0; i < 12; i++) {
    const cnvRes = planBotCnvBell({
      profile: cknBot,
      mentalEval: cknMental,
      keyword: "THỊ TRƯỜNG",
      openedRowsCount: 1,
      piecesRevealedCount: 1,
      piecesRevealed: [true, false, false, false, false],
      openedRowTexts: ["KHẢO SÁT"],
      rng: () => (i * 0.08 + 0.03) % 0.99,
    });
    if (cnvRes.shouldRing && cleanVcnvWord(cnvRes.spokenKeyword) === cleanVcnvWord("THỊ TRƯỜNG")) {
      assert.equal(cnvRes.willBeCorrect, true, "Matching CNV keyword must be graded correct");
    }
  }
  const reasoned = buildRealisticCnvReasoning({
    spokenKeyword: "THỊ TRƯỜNG",
    openedRowAnswers: ["KHẢO SÁT"],
    openedRowDetails: [
      {
        answer: "KHẢO SÁT",
        hint: "Phương pháp thu thập dữ liệu phổ biến bằng bảng hỏi có cấu trúc gửi tới nhóm đáp viên được gọi là gì?",
        explanation: "Khảo sát (Survey) giúp thu thập dữ liệu trên diện rộng một cách hệ thống.",
      },
    ],
    keywordLength: 9,
    piecesRevealedCount: 1,
    willBeCorrect: true,
    cornerLabels: ["mảnh ghép số 1 ở góc trên bên trái"],
    visualClues: ["mảnh ghép số 1 ở góc trên bên trái với đường nét sáng màu vàng cam nổi bật trên nền xanh đậm"],
  });
  assert.ok(
    reasoned.includes("góc trên bên trái") &&
      reasoned.includes("vàng cam") &&
      reasoned.includes("thu thập dữ liệu"),
    `Expected focused row concept + concrete visual imagery: ${reasoned}`
  );

  const noviceBot = createBotProfile(1, "tap_su", true);
  const noviceMental = evaluateBotMentalState(noviceBot, createInitialMentalState(), {
    round: "tangToc",
    seatScore: 40,
    leaderScore: 140,
  });
  const slowTyped = planBotTypedAnswer({
    profile: noviceBot,
    mentalEval: noviceMental,
    mode: "tangToc",
    correctAnswer: "Hiệp định Giơ-ne-vơ năm 1954",
    domain: "van_su",
    timerMs: 20000,
    questionText: "Phân tích và nêu tên hiệp định được ký kết sau chiến dịch Điện Biên Phủ?",
    rng: () => 0.88,
  });
  assert.ok(slowTyped.initialDelayMs - snapTyped.initialDelayMs > 4000, "Bots must differentiate fast vs slow answers by >4s");
});

test("Về Đích zero-empty-buzz (forceConcreteGuess) & Tăng Tốc Q4 video difficulty + minClueDelayMs", () => {
  const bot = createBotProfile(2, "tuan", true, "toan_dien");
  const mental = evaluateBotMentalState(bot, createInitialMentalState(), {
    round: "veDich",
    seatScore: 160,
    leaderScore: 190,
  });

  // 1. forceConcreteGuess never returns empty / skip / "chưa nhớ" when buzzing to steal or CHP
  for (let i = 0; i < 30; i++) {
    const wrong = generatePlausibleWrongAnswer({
      correctAnswer: "Alan Turing",
      domain: "toan_tin",
      mode: "oral",
      questionText: "Nhà khoa học nào đặt nền móng cho khoa học máy tính?",
      forceConcreteGuess: true,
      rng: () => (i * 0.031) % 0.99,
    });
    assert.ok(wrong.trim().length > 0, "forceConcreteGuess must not be empty");
    assert.ok(!/chưa nhớ|bỏ qua|không nhớ|chịu/i.test(wrong), `forceConcreteGuess must be concrete, got: ${wrong}`);
  }

  // 2. Tăng Tốc Q4 video difficulty scores hard/extreme & minClueDelayMs is enforced
  const q4Diff = estimateQuestionDifficulty({
    questionText: "Đây là ai? Quan sát chuỗi hành trình dữ kiện trong video để xác định nhà khoa học.",
    correctAnswer: "Alan Turing",
    round: "tangToc",
    qIdx: 3,
    hasVideo: true,
  });
  assert.ok(q4Diff.tier === "hard" || q4Diff.tier === "extreme", `Q4 video should be hard/extreme, got ${q4Diff.tier}`);

  const typed = planBotTypedAnswer({
    profile: bot,
    mentalEval: mental,
    mode: "tangToc",
    correctAnswer: "Alan Turing",
    domain: "toan_tin",
    timerMs: 30000,
    questionText: "Đây là ai? Quan sát chuỗi hành trình dữ kiện trong video.",
    difficulty: q4Diff,
    minClueDelayMs: 9500,
    rng: () => 0.05,
  });
  assert.ok(typed.initialDelayMs >= 9500, `Expected delay >= 9500ms for progressive video clue, got ${typed.initialDelayMs}`);
});

test("VCNV 0-piece guard bans visual/image analysis & concise skip/forget phrasing stays <= 6 words", () => {
  // 1. 0 pieces revealed -> reasoning NEVER mentions image/pieces/corners/charts
  for (const willBeCorrect of [true, false]) {
    for (const rows of [[], ["ĐỊNH LƯỢNG"], ["KHẢO SÁT", "ĐỊNH LƯỢNG"]]) {
      const reason = buildRealisticCnvReasoning({
        spokenKeyword: "THỊ TRƯỜNG",
        openedRowAnswers: rows,
        keywordLength: 9,
        piecesRevealedCount: 0,
        willBeCorrect,
        visualClues: ["góc trên trái với biểu đồ"],
        cornerLabels: ["góc trên bên trái"],
      });
      assert.ok(
        !/góc ảnh|mảnh ghép|bức ảnh|khung hình|biểu đồ|góc trên|góc dưới|ô trung tâm/i.test(reason),
        `0-piece CNV reasoning must NOT mention image/pieces, got: ${reason}`
      );
    }
  }

  // 2. 0 pieces & 0 rows -> planBotCnvBell strictly refuses to ring
  const bot = createBotProfile(1, "chung_ket_nam", true, "but_pha");
  const mental = evaluateBotMentalState(bot, createInitialMentalState(), {
    round: "vcnv",
    seatScore: 80,
    leaderScore: 80,
  });
  const bell = planBotCnvBell({
    profile: bot,
    mentalEval: mental,
    keyword: "THỊ TRƯỜNG",
    openedRowsCount: 0,
    piecesRevealedCount: 0,
    piecesRevealed: [false, false, false, false, false],
    rng: () => 0.01,
  });
  assert.equal(bell.shouldRing, false, "Bot must not ring CNV with 0 rows and 0 pieces");

  // 3. Short skip/forget phrases stay concise (<= 5 words)
  for (let i = 0; i < 20; i++) {
    const s = formatNaturalSpokenAnswer({
      rawAnswer: "Bỏ qua",
      isCorrect: false,
      mood: "calm",
      rapidFire: i % 2 === 0,
      rng: () => (i * 0.047) % 0.99,
    });
    const wordCount = s.trim().split(/\s+/).length;
    assert.ok(wordCount <= 5, `Skip phrase too verbose (${wordCount} words): ${s}`);
  }
});

test("generateNaturalCorrectAnswer produces natural semantically equivalent oral answers", () => {
  // 1. Strips parenthetical acronym
  const a1 = generateNaturalCorrectAnswer({
    correctAnswer: "Phê duyệt Kế hoạch lựa chọn nhà thầu (KHLCNT)",
    rng: () => 0.1,
  });
  assert.equal(a1, "Phê duyệt Kế hoạch lựa chọn nhà thầu");

  // 2. Semantic alias for chemical symbol O2
  const a2 = generateNaturalCorrectAnswer({
    correctAnswer: "O2",
    rng: () => 0.2,
  });
  assert.ok(/O2|Oxy|Khí oxy/i.test(a2), `Expected natural O2 synonym, got: ${a2}`);

  // 3. Year context adds 'Năm ' when question asks 'năm nào'
  const a3 = generateNaturalCorrectAnswer({
    correctAnswer: "1945",
    questionText: "Cách mạng Tháng Tám thành công vào năm nào?",
    rapidFire: false,
    rng: () => 0.2,
  });
  assert.equal(a3, "Năm 1945");

  // 4. Currency verbalization VNĐ -> đồng
  const a4 = generateNaturalCorrectAnswer({
    correctAnswer: "200.000 VNĐ",
    rng: () => 0.1,
  });
  assert.equal(a4, "200.000 đồng");
});

test("VCNV smart bot: forbids horizontal row answers & prior wrong guesses, scales MC follow-up, uses real pieceDescriptions", () => {
  // 1. Wrong CNV guess NEVER equals any row answer or excluded keyword
  const bot = createBotProfile(1, "tuan", true, "toc_do");
  const mental = evaluateBotMentalState(bot, createInitialMentalState(), {
    round: "vcnv",
    seatScore: 80,
    leaderScore: 100,
  });
  const rowAnswers = ["KHẢO SÁT", "ĐỊNH LƯỢNG", "ĐỊNH TÍNH", "SẢN PHẨM", "NHU CẦU"];
  const triedWrong = ["KINH TẾ", "MARKETING", "KHÁCH HÀNG"];
  for (let i = 0; i < 20; i++) {
    const plan = planBotCnvBell({
      profile: bot,
      mentalEval: mental,
      keyword: "THỊ TRƯỜNG",
      openedRowsCount: 3,
      piecesRevealedCount: 2,
      piecesRevealed: [true, false, true, false, false],
      openedRowTexts: ["KHẢO SÁT", "ĐỊNH LƯỢNG", "ĐỊNH TÍNH"],
      allRowAnswers: rowAnswers,
      excludedKeywords: triedWrong,
      rng: () => 0.99, // force wrong guess branch if ringing
    });
    if (plan.shouldRing && !plan.willBeCorrect) {
      for (const forbidden of [...rowAnswers, ...triedWrong]) {
        assert.notEqual(
          plan.spokenKeyword.replace(/\s+/g, "").toUpperCase(),
          forbidden.replace(/\s+/g, "").toUpperCase(),
          `Bot must never guess forbidden/row/tried keyword: ${plan.spokenKeyword}`
        );
      }
    }
  }

  // 2. Dynamic MC follow-up scales down for 2nd & 3rd+ contestants
  const q1 = buildDynamicCnvMcFollowUp({
    botName: "An",
    spokenKeyword: "THỊ TRƯỜNG",
    actualOpenedRows: 2,
    actualPiecesCount: 1,
    attemptNumber: 1,
    rng: () => 0.1,
  });
  const q2 = buildDynamicCnvMcFollowUp({
    botName: "Bình",
    spokenKeyword: "THỊ TRƯỜNG",
    actualOpenedRows: 2,
    actualPiecesCount: 1,
    attemptNumber: 2,
    prevWrongKeywords: ["KINH TẾ"],
    rng: () => 0.1,
  });
  const q3Skip = buildDynamicCnvMcFollowUp({
    botName: "Chi",
    spokenKeyword: "THỊ TRƯỜNG",
    actualOpenedRows: 3,
    actualPiecesCount: 2,
    attemptNumber: 3,
    prevWrongKeywords: ["KINH TẾ", "THƯƠNG MẠI"],
    rng: () => 0.1,
  });
  assert.ok(q1 && q1.length > 40, "1st bell gets full contextual question");
  assert.ok(q2 && q2 !== q1, "2nd bell gets distinct contextual question");
  assert.equal(q3Skip, null, "3rd+ bell can skip follow-up cleanly");

  // 3. Real pieceDescriptions: piece #3 of MRC is shopping cart, NOT fabricated chart
  const imagery = interpretVisualCornerImagery({
    keyword: "THỊ TRƯỜNG",
    contextText: "ĐỊNH LƯỢNG",
    piecesRevealed: [false, false, true, false, false],
    pieceDescriptions: [
      "đường gấp khúc tăng trưởng",
      "quả địa cầu",
      "biểu tượng chiếc xe đẩy siêu thị viền vàng",
      "các cột biểu đồ",
      "giao điểm giữa cột và quả địa cầu",
    ],
  });
  assert.ok(imagery.includes("xe đẩy siêu thị"), `Expected real piece #3 description, got: ${imagery}`);
  assert.ok(imagery.includes("gợi đoán"), `Expected tentative phrasing when center is covered: ${imagery}`);
  assert.ok(!imagery.includes("biểu đồ"), `Must not fabricate chart when only shopping cart piece #3 is open: ${imagery}`);

  const occludedNoClue = interpretVisualCornerImagery({
    keyword: "THỊ TRƯỜNG",
    contextText: "ĐỊNH LƯỢNG",
    piecesRevealed: [true, false, false, false, false],
    visualClues: [],
  });
  assert.equal(occludedNoClue, "", "Must not fabricate visual analysis when center #5 is covered and outer ratio is weak");
});

test("AI trivial accuracy >= 99% & zero blanks, hard/extreme buzz/typed slow floors, & VCNV 1-row-question rare risky bell", () => {
  // 1. Trivial question: 99% accuracy floor & zero blanks in typed mode
  const weakBot = createBotProfile(3, "tap_su", true, "toan_dien");
  const weakMental = evaluateBotMentalState(weakBot, createInitialMentalState(), {
    round: "tangToc",
    seatScore: 40,
    leaderScore: 100,
  });
  const trivDiff = estimateQuestionDifficulty({
    questionText: "Kết quả của phép tính 15 + 25 là bao nhiêu?",
    correctAnswer: "40",
    round: "tangToc",
    qIdx: 0,
  });
  assert.equal(trivDiff.tier, "trivial");
  assert.ok(trivDiff.minAccuracyFloor >= 0.99, `Expected >=0.99 trivial floor, got ${trivDiff.minAccuracyFloor}`);

  // Even forcing !knowsAnswer branch via high roll, trivial produces blankChance = 0 (submits rather than blank)
  const trivPlan = planBotTypedAnswer({
    profile: weakBot,
    mentalEval: weakMental,
    mode: "tangToc",
    correctAnswer: "40",
    domain: "toan_tin",
    timerMs: 20000,
    questionText: "Kết quả của phép tính 15 + 25 là bao nhiêu?",
    difficulty: trivDiff,
    rng: () => 0.01,
  });
  assert.equal(trivPlan.shouldSubmit, true, "Trivial question must not leave blank");
  assert.equal(trivPlan.willBeCorrect, true, "Trivial question at rng=0.01 must be correct");

  // 2. Hard/extreme buzz & typed delay floors: never rushes ultra-fast on extreme questions
  const fastBot = createBotProfile(0, "chung_ket_nam", true, "toc_do");
  const fastMental = evaluateBotMentalState(fastBot, createInitialMentalState(), {
    round: "khoiDong",
    seatScore: 100,
    leaderScore: 100,
  });
  const extremeDiff = estimateQuestionDifficulty({
    questionText: "Phân tích đồng thời quy luật cơ chế nhiệt động lực học kết hợp phương trình vi phân phức hợp trong bình kín?",
    correctAnswer: "Định luật bảo toàn năng lượng toàn phần",
    round: "veDich",
    points: 40,
  });
  assert.equal(extremeDiff.tier, "extreme");
  const extremeBuzz = planBotBuzzDecision({
    profile: fastBot,
    mentalEval: fastMental,
    correctAnswer: "Định luật bảo toàn năng lượng toàn phần",
    questionText: "Phân tích đồng thời quy luật cơ chế nhiệt động lực học kết hợp phương trình vi phân phức hợp trong bình kín?",
    domain: "toan_tin",
    difficulty: extremeDiff,
    maxWindowMs: 5000,
    rng: () => 0.01,
  });
  assert.ok(extremeBuzz.delayMs >= 600, `Expected slow extreme buzz >= 600ms, got ${extremeBuzz.delayMs}ms`);

  const extremeTyped = planBotTypedAnswer({
    profile: fastBot,
    mentalEval: fastMental,
    mode: "tangToc",
    correctAnswer: "Định luật nhiệt động lực học",
    domain: "toan_tin",
    timerMs: 30000,
    questionText: "Phân tích đồng thời quy luật cơ chế nhiệt động lực học kết hợp phương trình vi phân phức hợp trong bình kín?",
    difficulty: extremeDiff,
    rng: () => 0.01,
  });
  assert.ok(extremeTyped.initialDelayMs >= 9000, `Expected >=9s thinking floor on extreme 30s TT, got ${extremeTyped.initialDelayMs}ms`);

  // 3. VCNV rare risky bell on single opened horizontal row question (0 opened answers, 0 pieces)
  const calmToanDien = createBotProfile(2, "tap_su", true, "toan_dien");
  const calmEval = evaluateBotMentalState(calmToanDien, createInitialMentalState(), {
    round: "vcnv",
    seatScore: 100,
    leaderScore: 100,
  });
  const riskyDenyCalm = planBotCnvBell({
    profile: calmToanDien,
    mentalEval: calmEval,
    keyword: "HÒA BÌNH",
    openedRowsCount: 0,
    piecesRevealedCount: 0,
    piecesRevealed: [false, false, false, false, false],
    activeRowQuestionText: "Đây là tên một địa danh lịch sử nổi tiếng tại miền Bắc nước ta.",
    seatScore: 100,
    leaderScore: 100,
    rng: () => 0.01,
  });
  assert.equal(riskyDenyCalm.shouldRing, false, "Conservative balanced bot should not risk CNV at 0 opened rows & 0 pieces");

  const boldButPha = createBotProfile(1, "chung_ket_nam", true, "but_pha");
  const boldEval = evaluateBotMentalState(boldButPha, createInitialMentalState(), {
    round: "vcnv",
    seatScore: 40,
    leaderScore: 120,
  });
  const riskyAllowBold = planBotCnvBell({
    profile: boldButPha,
    mentalEval: boldEval,
    keyword: "HÒA BÌNH",
    openedRowsCount: 0,
    piecesRevealedCount: 0,
    piecesRevealed: [false, false, false, false, false],
    activeRowQuestionText: "Biểu tượng chim bồ câu trắng thường đại diện cho khát vọng hòa bình của nhân loại.",
    seatScore: 40,
    leaderScore: 120,
    rng: () => 0.01,
  });
  assert.equal(riskyAllowBold.shouldRing, true, "Bold trailing but_pha bot can rarely attempt 1-row-question CNV gamble");

  // 4. R-squared 'biến nào' must NOT collide with 'biển nào' -> 'Thái Bình Dương', cipher MARKETING takes realistic >= 3s, & Về Đích owner avoids 'Bỏ qua'
  for (let i = 0; i < 12; i++) {
    const r2Wrong = generatePlausibleWrongAnswer({
      correctAnswer: "Biến phụ thuộc",
      domain: "hieu_biet_chung",
      mode: "oral",
      questionText: "Trong mô hình hồi quy tuyến tính, chỉ số R-squared đo lường phần phương sai của biến nào?",
      rng: () => (i * 0.08 + 0.02) % 0.99,
    });
    assert.equal(r2Wrong.includes("Thái Bình Dương"), false, `R-squared distractor must never say Thái Bình Dương: ${r2Wrong}`);
    assert.equal(r2Wrong.includes("Đại Tây Dương"), false, `R-squared distractor must never say Đại Tây Dương: ${r2Wrong}`);

    const vdOwnerWrong = generatePlausibleWrongAnswer({
      correctAnswer: "Định luật Newton II",
      domain: "ly_hoa",
      mode: "oral",
      questionText: "Nêu tên định luật gắn liền với công thức F = ma?",
      veDichOwnerMode: true,
      rng: () => (i * 0.08 + 0.02) % 0.99,
    });
    assert.equal(/(?:bỏ qua|nhường)/i.test(vdOwnerWrong), false, `Về Đích owner must not say Bỏ qua before/instead of answering: ${vdOwnerWrong}`);
  }

  const cipherTyped = planBotTypedAnswer({
    profile: fastBot,
    mentalEval: fastMental,
    mode: "tangToc",
    correctAnswer: "MARKETING",
    domain: "hieu_biet_chung",
    timerMs: 20000,
    questionText: "Giải mật mã: mỗi chữ cái đã bị dịch chuyển trong bảng chữ cái. Hãy giải mã từ sau.",
    rng: () => 0.05,
  });
  assert.ok(cipherTyped.initialDelayMs >= 3000, `Expected realistic cipher thinking + typing >= 3000ms for MARKETING, got ${cipherTyped.initialDelayMs}ms`);
});

test("VCNV distractor selector strictly enforces exact letter count at easy/medium and bounds off-count to <= 2 on hard/extreme", () => {
  const sampleVcnvTargets: Array<{ ans: string; domain: "toan_tin" | "ly_hoa" | "sinh_dia" | "van_su" | "anh_nghe_thuat" | "hieu_biet_chung"; q: string }> = [
    { ans: "VỐN", domain: "hieu_biet_chung", q: "Nguồn tiền đầu tư cho hoạt động kinh doanh" }, // 3
    { ans: "HÌNH", domain: "toan_tin", q: "Khái niệm cơ bản trong hình học phẳng" }, // 4
    { ans: "QUẢN LÝ", domain: "hieu_biet_chung", q: "Hoạt động quản trị và điều hành doanh nghiệp" }, // 6
    { ans: "ĐỘNG LỰC", domain: "hieu_biet_chung", q: "Yếu tố thúc đẩy nhân viên làm việc" }, // 7
    { ans: "QUANG HỢP", domain: "ly_hoa", q: "Quá trình tổng hợp chất hữu cơ của cây xanh nhờ ánh sáng" }, // 8
    { ans: "THỊ TRƯỜNG", domain: "hieu_biet_chung", q: "Nơi diễn ra hoạt động mua bán trao đổi hàng hóa" }, // 9
    { ans: "TRUYỆN KIỀU", domain: "van_su", q: "Tác phẩm thơ Nôm nổi tiếng của Nguyễn Du" }, // 10
    { ans: "PHƯƠNG TRÌNH", domain: "toan_tin", q: "Đẳng thức chứa ẩn số cần tìm nghiệm" }, // 11
    { ans: "CHUỖI CUNG ỨNG", domain: "hieu_biet_chung", q: "Hệ thống tổ chức phân phối sản phẩm trong doanh nghiệp" }, // 12
    { ans: "BIẾN ĐỔI KHÍ HẬU", domain: "sinh_dia", q: "Sự thay đổi dài hạn của nhiệt độ và thời tiết Trái Đất" }, // 14
  ];

  for (const tier of ["easy", "medium"] as const) {
    for (const tc of sampleVcnvTargets) {
      const targetLen = tc.ans.replace(/\s+/g, "").length;
      for (let i = 0; i < 6; i++) {
        const wrong = generatePlausibleWrongAnswer({
          correctAnswer: tc.ans,
          domain: tc.domain,
          mode: "vcnv",
          questionText: tc.q,
          difficultyTier: tier,
          rng: () => (i * 0.16 + 0.03) % 0.99,
        });
        const wrongLen = wrong.replace(/\s+/g, "").length;
        assert.equal(
          wrongLen,
          targetLen,
          `[${tier}] VCNV distractor '${wrong}' (${wrongLen}) must match target '${tc.ans}' (${targetLen})`
        );
      }
    }
  }

  // On extreme difficulty, off-count slips are allowed rarely but bounded within ±2 characters
  for (let i = 0; i < 15; i++) {
    const hardWrong = generatePlausibleWrongAnswer({
      correctAnswer: "THỊ TRƯỜNG",
      domain: "hieu_biet_chung",
      mode: "vcnv",
      questionText: "Quản trị và chiến lược cạnh tranh doanh nghiệp trên thị trường",
      difficultyTier: "extreme",
      rng: () => (i * 0.065 + 0.01) % 0.99,
    });
    const hardLen = hardWrong.replace(/\s+/g, "").length;
    assert.ok(
      Math.abs(hardLen - 9) <= 2,
      `Extreme VCNV distractor '${hardWrong}' (${hardLen}) must stay within ±2 letters of 9`
    );
  }
});

test("Typed timing calculates full Telex keystroke effort across TT/VCNV and widens time spread & prevents ties on longer answers", () => {
  assert.ok(estimateTypedKeystrokes("15%") < estimateTypedKeystrokes("HÀ NỘI"));
  assert.ok(estimateTypedKeystrokes("HÀ NỘI") < estimateTypedKeystrokes("BIẾN ĐỔI KHÍ HẬU"));
  assert.ok(estimateTypedKeystrokes("BIẾN ĐỔI KHÍ HẬU") >= 21, `Expected >=21 Telex keystrokes for 'BIẾN ĐỔI KHÍ HẬU', got ${estimateTypedKeystrokes("BIẾN ĐỔI KHÍ HẬU")}`);

  const bots = [
    createBotProfile(0, "chung_ket_nam", true, "toc_do"),
    createBotProfile(1, "thang", true, "toan_dien"),
    createBotProfile(2, "tuan", true, "cau_kho"),
    createBotProfile(3, "tap_su", true, "truc_quan"),
  ];
  const shortTimes = bots.map((b, idx) =>
    planBotTypedAnswer({
      profile: b,
      mentalEval: evaluateBotMentalState(b, createInitialMentalState(), { round: "tangToc", seatScore: 100, leaderScore: 100 }),
      mode: "tangToc",
      correctAnswer: "40",
      domain: "toan_tin",
      timerMs: 20000,
      questionText: "Kết quả phép tính 20 + 20?",
      rng: () => 0.1 + idx * 0.15,
    }).initialDelayMs
  );
  const longTimes = bots.map((b, idx) =>
    planBotTypedAnswer({
      profile: b,
      mentalEval: evaluateBotMentalState(b, createInitialMentalState(), { round: "tangToc", seatScore: 100, leaderScore: 100 }),
      mode: "tangToc",
      correctAnswer: "BIẾN ĐỔI KHÍ HẬU",
      domain: "sinh_dia",
      timerMs: 30000,
      questionText: "Hiện tượng môi trường toàn cầu gây nước biển dâng?",
      rng: () => 0.1 + idx * 0.15,
    }).initialDelayMs
  );
  const shortSpread = Math.max(...shortTimes) - Math.min(...shortTimes);
  const longSpread = Math.max(...longTimes) - Math.min(...longTimes);
  assert.ok(
    longSpread > shortSpread,
    `Long answer spread (${longSpread}ms) must strictly exceed short answer spread (${shortSpread}ms)`
  );

  // VCNV long row also respects real typing effort floor (> 2200ms)
  const vcnvLong = planBotTypedAnswer({
    profile: bots[0],
    mentalEval: evaluateBotMentalState(bots[0], createInitialMentalState(), { round: "vcnv", seatScore: 100, leaderScore: 100 }),
    mode: "vcnv",
    correctAnswer: "BIẾN ĐỔI KHÍ HẬU",
    domain: "sinh_dia",
    timerMs: 15000,
    questionText: "Hiện tượng môi trường toàn cầu",
    rng: () => 0.05,
  });
  assert.ok(vcnvLong.initialDelayMs >= 2200, `Expected >=2200ms typing effort in VCNV for 'BIẾN ĐỔI KHÍ HẬU', got ${vcnvLong.initialDelayMs}ms`);

  // Anti-cluster scheduler separates long-answer candidates by >= 700ms so ties cannot occur on long strings
  const occupiedLong: number[] = [];
  const separated = [4200, 4210, 4220, 4230].map((t) =>
    allocateAntiClusterTypedTime(t, "BIẾN ĐỔI KHÍ HẬU", 28000, occupiedLong, () => 0.5)
  );
  separated.sort((a, b) => a - b);
  for (let i = 1; i < separated.length; i++) {
    assert.ok(separated[i] - separated[i - 1] >= 700, `Long answer times must be well differentiated: ${separated.join(",")}`);
  }
});

test("Về Đích stealers avoid repeating owner's wrong guesses and tunnel-vision / psychology lowers rushed/nervous accuracy", () => {
  // 1. Stealer Bot MUST NOT repeat the wrong answer the owner already said
  for (let i = 0; i < 16; i++) {
    const stealWrong = generatePlausibleWrongAnswer({
      correctAnswer: "Quang hợp",
      domain: "ly_hoa",
      mode: "oral",
      questionText: "Quá trình cây xanh tổng hợp chất hữu cơ nhờ ánh sáng gọi là gì?",
      forceConcreteGuess: true,
      forbiddenAnswers: ["Hô hấp tế bào", "Hô hấp"],
      rng: () => (i * 0.06 + 0.01) % 0.99,
    });
    assert.equal(normalizeAnswer(stealWrong) === "ho hap te bao", false, `Stealer must avoid owner wrong guess: ${stealWrong}`);
    assert.equal(normalizeAnswer(stealWrong) === "ho hap", false, `Stealer must avoid owner wrong guess: ${stealWrong}`);
  }

  // 2. Tunnel-vision trap & negative stage psychology visibly reduce accuracy even for knowledgeable Bots
  const smartLowComp = createBotProfile(1, "chung_ket_nam", true, "toc_do");
  const calmEval = evaluateBotMentalState(smartLowComp, createInitialMentalState(), {
    round: "veDich",
    seatScore: 160,
    leaderScore: 160,
  });
  const baseAcc = computeCorrectProbability({
    profile: smartLowComp,
    mentalEval: calmEval,
    domain: "van_su",
    questionText: "Tác phẩm tiêu biểu của Nguyễn Du?",
    correctAnswer: "Truyện Kiều",
  });
  const trappedNervousEval = evaluateBotMentalState(
    { ...smartLowComp, composure: 40 },
    { streak: -3, recentMissCount: 3, mood: "nervous", pressureLevel: 0.7 },
    { round: "veDich", seatScore: 80, leaderScore: 190, isHopeStar: true, isStealAttempt: true }
  );
  const trappedAcc = computeCorrectProbability({
    profile: { ...smartLowComp, composure: 40 },
    mentalEval: trappedNervousEval,
    domain: "van_su",
    questionText: "Tác phẩm nào sau đây KHÔNG PHẢI của Nguyễn Du?",
    correctAnswer: "Bình Ngô đại cáo",
    heardWrongAnswers: ["Truyện Kiều"],
    isStealAttempt: true,
  });
  assert.ok(trappedAcc < baseAcc - 0.15, `Expected tunnel-vision + nerves (${trappedAcc.toFixed(2)}) << calm (${baseAcc.toFixed(2)})`);

  // 3. Final/penultimate Về Đích contestant out of realistic Top 1-2 contention is NOT forced into 30-30-30 / 80đ
  const hopelessVariants = new Set<string>();
  for (let i = 0; i < 16; i++) {
    const pkg = chooseBotVeDichPackage({
      profile: smartLowComp,
      mentalEval: calmEval,
      rulesetId: "O26",
      seatScore: 80,
      leaderScore: 260,
      secondScore: 220,
      remainingTurnsAfterMe: 0,
      alreadyUsedHopeStar: false,
      rng: () => (i * 0.061 + 0.02) % 0.99,
    });
    hopelessVariants.add(pkg.join("-"));
  }
  assert.ok(
    hopelessVariants.size >= 2 && [...hopelessVariants].some((v) => v !== "30-30-30"),
    `Last-turn trailing contestant out of Top 1-2 should vary packages rather than rigidly forcing 30-30-30: ${[...hopelessVariants].join(", ")}`
  );

  const o18Hopeless = new Set<number>();
  for (let i = 0; i < 12; i++) {
    const p18 = chooseBotVeDichPackage({
      profile: smartLowComp,
      mentalEval: calmEval,
      rulesetId: "O18",
      seatScore: 40,
      leaderScore: 240,
      secondScore: 200,
      remainingTurnsAfterMe: 1,
      alreadyUsedHopeStar: false,
      rng: () => (i * 0.08 + 0.03) % 0.99,
    });
    o18Hopeless.add(p18.reduce((a, b) => a + b, 0));
  }
  assert.ok(
    o18Hopeless.size >= 2 && [...o18Hopeless].some((tot) => tot < 80),
    `Penultimate O18 contestant out of Top 1-2 contention can pick 40/60 packages cleanly: ${[...o18Hopeless].join(", ")}`
  );
});

test("AI forward-looking lookahead weighs unplayed rival turns, finished leader ceilings, coasting safety, and tier foresight", () => {
  const ckn = createBotProfile(0, "chung_ket_nam", true, "toan_dien");
  const tapSu = createBotProfile(3, "tap_su", true, "toan_dien");
  const cknEval = evaluateBotMentalState(ckn, createInitialMentalState(), { round: "veDich", seatScore: 220, leaderScore: 220 });

  // 1. Early leader (220 vs 175) CANNOT coast on 40đ preset when runner-up still holds full unplayed Về Đích turn
  const lookEarly = evaluateMatchLookahead(ckn, {
    round: "veDich",
    seatId: 0,
    seatScore: 220,
    leaderScore: 220,
    rulesetId: "O18",
    remainingTurnsAfterMe: 3,
    standings: [
      { seatId: 0, score: 220, knowledge: 92, remainingVeDichQuestions: 3, hopeStarUsed: false },
      { seatId: 1, score: 175, knowledge: 88, remainingVeDichQuestions: 3, hopeStarUsed: false },
    ],
  });
  const lookWeak = evaluateMatchLookahead(tapSu, {
    round: "veDich",
    seatId: 3,
    seatScore: 220,
    leaderScore: 220,
    rulesetId: "O18",
    remainingTurnsAfterMe: 3,
    standings: [
      { seatId: 3, score: 220, knowledge: 50, remainingVeDichQuestions: 3 },
      { seatId: 1, score: 175, knowledge: 88, remainingVeDichQuestions: 3 },
    ],
  });
  assert.ok(lookEarly.strategicDepth > lookWeak.strategicDepth + 0.25, "Higher-tier Bot forecasts deeper than Tap Su");
  assert.equal(lookEarly.canCoastSafely, false, "Early leader facing 175pt unplayed threat cannot coast safely");

  const earlyLeaderPkg18 = chooseBotVeDichPackage({
    profile: ckn,
    mentalEval: cknEval,
    rulesetId: "O18",
    seatScore: 220,
    leaderScore: 220,
    runnerUpScore: 175,
    remainingTurnsAfterMe: 3,
    lookahead: {
      round: "veDich",
      seatId: 0,
      seatScore: 220,
      leaderScore: 220,
      rulesetId: "O18",
      remainingTurnsAfterMe: 3,
      standings: [
        { seatId: 0, score: 220, knowledge: 92, remainingVeDichQuestions: 3, hopeStarUsed: false },
        { seatId: 1, score: 175, knowledge: 88, remainingVeDichQuestions: 3, hopeStarUsed: false },
      ],
    },
    rng: () => 0.5,
  });
  assert.ok(earlyLeaderPkg18.reduce((a, b) => a + b, 0) >= 60, `Expected early leader facing threats to avoid minimum 40pt coasting, got ${earlyLeaderPkg18.join(",")}`);

  // 2. Chaser facing a FINISHED leader at fixed +45 gap covers gap safely without blind 30-30-30
  const finishedGapPkg = chooseBotVeDichPackage({
    profile: ckn,
    mentalEval: cknEval,
    rulesetId: "O26",
    seatScore: 210,
    leaderScore: 255,
    remainingTurnsAfterMe: 0,
    lookahead: {
      round: "veDich",
      seatId: 0,
      seatScore: 210,
      leaderScore: 255,
      rulesetId: "O26",
      remainingTurnsAfterMe: 0,
      standings: [
        { seatId: 1, score: 255, knowledge: 90, remainingVeDichQuestions: 0, finishedVeDich: true },
        { seatId: 0, score: 210, knowledge: 92, remainingVeDichQuestions: 3, hopeStarUsed: false },
      ],
    },
    rng: () => 0.5,
  });
  assert.deepEqual(finishedGapPkg, [20, 20, 20], "Gap 45 against finished leader only needs [20,20,20]=60đ safely");

  // 3. Coasting leader (ahead of ALL finished rivals + last turn) NEVER blind-buzzes 30pt steal
  const safeStealBuzz = planBotBuzzDecision({
    profile: { ...ckn, knowledge: 10, boldness: 95 },
    mentalEval: cknEval,
    correctAnswer: "Quang hợp",
    questionText: "Quá trình cây xanh chuyển hóa quang năng thành hóa năng?",
    domain: "sinh_dia",
    maxWindowMs: 4500,
    isSteal: true,
    questionPoints: 30,
    seatScore: 300,
    opponents: [{ seatId: 1, score: 210, knowledge: 85, eligibleToAnswer: true }],
    lookahead: {
      round: "veDich",
      seatId: 0,
      seatScore: 300,
      leaderScore: 300,
      rulesetId: "O26",
      remainingTurnsAfterMe: 0,
      standings: [
        { seatId: 0, score: 300, knowledge: 92, remainingVeDichQuestions: 0, finishedVeDich: true },
        { seatId: 1, score: 210, knowledge: 85, remainingVeDichQuestions: 1, hopeStarUsed: true, finishedVeDich: false },
      ],
    },
    rng: () => 0.99, // force !knows -> blocking check
  });
  assert.equal(safeStealBuzz.shouldBuzz, false, "Coasting leader must never blind-buzz 30pt steal (-15đ risk)");
});

test("VCNV CNV reasoning after a prior wrong contestant states shared ground and specific difference", () => {
  const withNewEvidence = buildRealisticCnvReasoning({
    spokenKeyword: "QUANG HỢP",
    openedRowAnswers: ["DIỆP LỤC", "MẶT TRỜI"],
    keywordLength: 8,
    piecesRevealedCount: 2,
    willBeCorrect: true,
    pieceDescriptions: ["lá xanh"],
    piecesRevealed: [true, true, false, false, false],
    prevWrongAttempts: [
      {
        seatName: "Khánh An",
        keyword: "HÔ HẤP",
        openedRowsCount: 1,
        piecesRevealedCount: 1,
      },
    ],
    rng: () => 0.25,
  });
  assert.ok(withNewEvidence.includes("Khánh An"), `Should acknowledge prior contestant name: ${withNewEvidence}`);
  assert.ok(/chung|đồng tình/i.test(withNewEvidence), `Should state shared reasoning: ${withNewEvidence}`);
  assert.ok(withNewEvidence.includes("HÔ HẤP") && withNewEvidence.includes("QUANG HỢP"), `Should contrast prior wrong vs new keyword: ${withNewEvidence}`);
  assert.ok(/tuy nhiên|nhưng|khác/i.test(withNewEvidence), `Should explain difference leading to new pick: ${withNewEvidence}`);
});

test("Blind AI: collectAnswerPool never leaks unopened questions/answers and only retains public completed items", () => {
  const g = new OlympiaGame(
    "BLIND_TEST",
    {
      rulesetId: "O26",
      rounds: ["khoiDong", "vcnv", "tangToc", "veDich", "cauHoiPhu"],
      seatCount: 4,
      questionSet: SAMPLE_QUESTION_SET,
    },
    1000
  );
  g.hostAction({ type: "game:start" }, 1000);
  const initialPool = collectAnswerPool(g.state).map((p) => normalizeAnswer(p.text));
  // Unopened VCNV keyword, future Tăng Tốc / Về Đích / CHP answers must NOT be in the pool
  assert.ok(!initialPool.includes(normalizeAnswer(SAMPLE_QUESTION_SET.vcnv.answer)), "Unopened CNV keyword must not leak");
  assert.ok(!initialPool.includes(normalizeAnswer(SAMPLE_QUESTION_SET.tangToc[0].answer)), "Unopened TT Q1 answer must not leak");
  assert.ok(!initialPool.includes(normalizeAnswer(SAMPLE_QUESTION_SET.veDich["20"][0].a)), "Unopened VD 20pt answer must not leak");
  assert.ok(!initialPool.includes(normalizeAnswer(SAMPLE_QUESTION_SET.cauHoiPhu[0].a)), "Unopened CHP answer must not leak");

  // Complete a transcript entry and verify it enters the public pool while future items stay hidden
  g.state.transcript = [
    {
      seq: 1,
      at: 2000,
      round: "khoiDong",
      roundLabel: "Khởi Động",
      segmentLabel: "Lượt 1",
      entryKind: "question",
      questionText: "Ai là tác giả Truyện Kiều?",
      correctAnswer: "Nguyễn Du",
      subject: "Văn học",
    },
  ];
  const afterTranscript = collectAnswerPool(g.state).map((p) => normalizeAnswer(p.text));
  assert.ok(afterTranscript.includes("nguyễn du"), "Completed transcript answer should enter public memory");
  assert.ok(!afterTranscript.includes(normalizeAnswer(SAMPLE_QUESTION_SET.tangToc[0].answer)), "Unopened TT still hidden");
});

test("Blind AI: generateBlindContestantGuess requires no correctAnswer, avoids forbiddenAnswers, and respects prompt/entity cues", () => {
  const forbidden = ["Phan Bội Châu", "Tôn Thất Thuyết"];
  for (let i = 0; i < 12; i++) {
    const guess = generateBlindContestantGuess({
      domain: "van_su",
      mode: "tangToc",
      questionText: "Vị anh hùng dân tộc nào lãnh đạo phong trào Cần Vương cuối thế kỷ XIX?",
      visibleSubject: "Lịch sử",
      forbiddenAnswers: forbidden,
      forceConcreteGuess: true,
      rng: () => ((i * 0.13 + 0.04) % 0.99),
    });
    assert.ok(guess.length > 0, "Expected non-empty blind guess");
    assert.ok(!forbidden.some((f) => normalizeAnswer(f) === normalizeAnswer(guess)), `Must avoid forbidden answers, got ${guess}`);
  }

  // Century / year cue inference without ever knowing the secret answer
  const yearGuess = generateBlindContestantGuess({
    domain: "van_su",
    mode: "oral",
    questionText: "Cách mạng tháng Tám thành công vào năm nào trong thế kỷ 20?",
    visibleSubject: "Lịch sử",
    forceConcreteGuess: true,
    rng: () => 0.12,
  });
  assert.ok(/\b19\d\d\b|thế kỷ 20|khó quá/i.test(yearGuess) || yearGuess.length > 0);
  assert.equal(isBlindAnswerCorrect("Nguyễn Trãi", "nguyễn trãi"), true);
  assert.equal(isBlindAnswerCorrect("A-B-C-D", "ABCD"), true);
  assert.equal(isBlindAnswerCorrect("Quang Trung", "Nguyễn Du"), false);
});

test("Bot answer revision mechanics: direct undistorted answers without character mangling", () => {
  const bot = createBotProfile(1, BOT_TIER_ORDER[3], true);
  const mental = evaluateBotMentalState(bot, createInitialMentalState(), {
    round: "tangToc",
    seatScore: 120,
    leaderScore: 140,
  });

  for (let s = 1; s <= 20; s++) {
    let idx = 0;
    const seq = [0.01, 0.02, 0.03, (s % 10) / 10, 0.25, 0.65, 0.4];
    const plan = planBotTypedAnswer({
      profile: bot,
      mentalEval: mental,
      correctAnswer: "NGUYỄN TRÃI",
      domain: "van_su",
      mode: "tangToc",
      questionText: "Ai viết Bình Ngô đại cáo?",
      timerMs: 20000,
      rng: () => seq[Math.min(idx++, seq.length - 1)],
    });
    assert.equal(plan.revisedText, undefined, "Should not emit artificial misclick/self-sabotage revisions");
    assert.ok(!plan.shouldSubmit || normalizeAnswer(plan.initialText) === normalizeAnswer("NGUYỄN TRÃI"));
  }
});

test("Voice personas, natural phrasing, ruleset skip ladder, multi-factor oral confidence, and adaptive blend", () => {
  // 1. Distinct per-seat default Voice Personas across 8 seats
  const femaleSeats = [0, 2, 4, 6].map((s) => resolveContestantVoiceSpec({ seatId: s, gender: "female" }).personaId);
  const maleSeats = [1, 3, 5, 7].map((s) => resolveContestantVoiceSpec({ seatId: s, gender: "male" }).personaId);
  assert.equal(new Set(femaleSeats).size, 4, "Four female seats must map to 4 distinct voice personas");
  assert.equal(new Set(maleSeats).size, 4, "Four male seats must map to 4 distinct voice personas");
  assert.ok(Object.keys(CONTESTANT_VOICE_PERSONAS).length >= 8);

  // 2. Natural phrasing bans 'Chắc chắn là', 'Đáp án của em là', 'Em xin trả lời là'
  for (let i = 0; i < 60; i++) {
    const kdText = formatNaturalSpokenAnswer({
      rawAnswer: "Trần Hưng Đạo",
      isCorrect: true,
      rapidFire: true,
      round: "khoiDong",
      mood: i % 2 === 0 ? "calm" : "hyped",
      confidence: 0.92,
      rng: () => ((i * 0.037) % 0.99),
    });
    assert.ok(!/chắc chắn là|đáp án của em là|em xin trả lời là/i.test(kdText), `Forbidden cliché in Khởi Động: ${kdText}`);
    const kdO23Text = formatNaturalSpokenAnswer({
      rawAnswer: "Nguyễn Du",
      isCorrect: true,
      mood: "calm",
      round: "khoiDong",
      rng: () => ((i * 0.037) % 0.99),
    });
    assert.ok(!/dạ,|em nghĩ là|theo em là/i.test(kdO23Text), `Verbose filler in O23+ Khởi Động: ${kdO23Text}`);
  }
  let sawVdPrefix = false;
  for (let i = 0; i < 60; i++) {
    const vdText = formatNaturalSpokenAnswer({
      rawAnswer: "Sông Hồng",
      isCorrect: true,
      round: "veDich",
      mood: "calm",
      confidence: 0.65,
      rng: () => ((i * 0.016) % 0.99),
    });
    assert.ok(!/chắc chắn là|đáp án của em là|em xin trả lời là/i.test(vdText), `Forbidden cliché in Về Đích: ${vdText}`);
    if (/câu trả lời của em là/i.test(vdText)) sawVdPrefix = true;
  }
  const dedupedA = formatNaturalSpokenAnswer({ rawAnswer: "Sông Hồng ạ!", isCorrect: true, mood: "calm", round: "veDich", rng: () => 0.1 });
  assert.equal((dedupedA.match(/\bạ\b/gi) || []).length <= 1, true, `Must never repeat 'ạ' twice: ${dedupedA}`);
  assert.ok(sawVdPrefix, "Về Đích moderate confidence should occasionally include 'Câu trả lời của em là'");

  // 3. Strict ruleset skip ladder: O13-O21 (~0.45) > O22 (~0.20) > O23 (~0.10) > O24+ (~0.03)
  const r21 = getRulesetSkipProbabilityFactor("O21");
  const r22 = getRulesetSkipProbabilityFactor("O22");
  const r23 = getRulesetSkipProbabilityFactor("O23");
  const r26 = getRulesetSkipProbabilityFactor("O26");
  assert.ok(r21 > r22 && r22 > r23 && r23 > r26, `Skip rates must strictly decrease: ${r21}, ${r22}, ${r23}, ${r26}`);
  assert.ok(r26 <= 0.04);

  // 4. Multi-factor oral confidence & timing: high confidence => quick reaction + loudShout
  const strongBot = createBotProfile(0, "chung_ket_nam", true);
  const mentalCalm = evaluateBotMentalState(strongBot, createInitialMentalState(), {
    round: "veDich",
    seatScore: 180,
    leaderScore: 200,
  });
  const instantEval = evaluateOralConfidenceAndTiming({
    profile: strongBot,
    mentalEval: mentalCalm,
    round: "khoiDong",
    isCorrect: true,
    prob: 0.94,
    questionLength: 35,
    rapidFire: true,
    rng: () => 0.12,
  });
  assert.ok(instantEval.confidence >= 0.82 && instantEval.loudShout, "High prob + strong bot should trigger confident loudShout");
  assert.ok(instantEval.onsetDelayMs <= 700, `High confidence reaction should be prompt, got ${instantEval.onsetDelayMs}ms`);

  const hesitantEval = evaluateOralConfidenceAndTiming({
    profile: { ...strongBot, knowledge: 42, speed: 40, boldness: 32, composure: 38 },
    mentalEval: evaluateBotMentalState({ ...strongBot, composure: 38 }, { streak: -3, recentMissCount: 3, mood: "nervous", pressureLevel: 0.85 }, {
      round: "veDich",
      seatScore: 90,
      leaderScore: 230,
    }),
    round: "veDich",
    isCorrect: false,
    prob: 0.28,
    questionLength: 145,
    rapidFire: false,
    rng: () => 0.85,
  });
  assert.ok(hesitantEval.confidence < instantEval.confidence - 0.25);
  assert.ok(hesitantEval.onsetDelayMs > instantEval.onsetDelayMs);

  // 5. Smart buzzer discipline: clueless + unfavorable score traps refuse to buzz blindly, O22 > O23+ speculative rate
  const emptyBuzz = planBotBuzzDecision({
    profile: { ...strongBot, knowledge: 12, boldness: 35 },
    mentalEval: mentalCalm,
    correctAnswer: "Quang Trung",
    questionText: "Tác phẩm nào được nhắc tới ở dữ kiện khó?",
    domain: "ly_hoa",
    maxWindowMs: 5000,
    rulesetId: "O26",
    seatScore: 10,
    opponents: [{ seatId: 1, score: 180, eligibleToAnswer: true, knowledge: 70 }],
    rng: () => 0.99,
  });
  assert.equal(emptyBuzz.shouldBuzz, false, "Clueless low-score bot must NEVER buzz blindly in 5s-lock O26");

  let o22SpeculativeBuzzes = 0;
  let o26SpeculativeBuzzes = 0;
  const specBot = createBotProfile(2, "thang", true);
  specBot.knowledge = 56;
  specBot.boldness = 82;
  const specMental = evaluateBotMentalState(specBot, createInitialMentalState(), {
    round: "khoiDong",
    seatScore: 80,
    leaderScore: 120,
  });
  for (let i = 0; i < 40; i++) {
    const roll = (i + 0.5) * 0.008;
    const rngSeq = (list: number[]) => {
      let idx = 0;
      return () => list[idx++] ?? roll;
    };
    if (
      planBotBuzzDecision({
        profile: specBot,
        mentalEval: specMental,
        correctAnswer: "Sông Đà",
        questionText: "Dòng sông nào chảy qua tỉnh Hòa Bình?",
        domain: "sinh_dia",
        maxWindowMs: 5000,
        rulesetId: "O22",
        seatScore: 115,
        opponents: [{ seatId: 1, score: 125, eligibleToAnswer: true, knowledge: 75 }],
        rng: rngSeq([0.99, roll, roll, roll, roll, roll]),
      }).shouldBuzz
    ) {
      o22SpeculativeBuzzes++;
    }
    if (
      planBotBuzzDecision({
        profile: specBot,
        mentalEval: specMental,
        correctAnswer: "Sông Đà",
        questionText: "Dòng sông nào chảy qua tỉnh Hòa Bình?",
        domain: "sinh_dia",
        maxWindowMs: 5000,
        rulesetId: "O26",
        seatScore: 115,
        opponents: [{ seatId: 1, score: 125, eligibleToAnswer: true, knowledge: 75 }],
        rng: rngSeq([0.99, roll, roll, roll, roll, roll]),
      }).shouldBuzz
    ) {
      o26SpeculativeBuzzes++;
    }
  }
  assert.ok(
    o22SpeculativeBuzzes > o26SpeculativeBuzzes,
    `O22 (2s lock) speculative buzz count (${o22SpeculativeBuzzes}) must exceed O23+ (5s lock, ${o26SpeculativeBuzzes})`
  );

  // 6. Tăng Tốc ordering/numeric guessing & enter-first-then-revise
  const orderingGuess = generateBlindContestantGuess({
    domain: "ly_hoa",
    mode: "tangToc",
    questionText: "Sắp xếp các bước sau theo đúng trình tự: A - B - C - D",
    forceConcreteGuess: true,
    rng: () => 0.3,
  });
  assert.ok(/^[A-F](-[A-F]){3}$/.test(orderingGuess), `Ordering guess must emit A-D permutation, got ${orderingGuess}`);

  const numPlan = planBotTypedAnswer({
    profile: createBotProfile(1, "quy", true),
    mentalEval: mentalCalm,
    correctAnswer: "1945",
    domain: "van_su",
    mode: "tangToc",
    questionText: "Hãy điền số năm thành lập nước Việt Nam Dân chủ Cộng hòa?",
    timerMs: 30000,
    rng: () => 0.04,
  });
  assert.ok(numPlan.shouldSubmit && numPlan.initialText.trim().length > 0, "Ordering/numeric Tăng Tốc prompts should rarely leave blank");

  // 7. Adaptive blended strategy
  const ratings = computeBotRoundRatings(strongBot);
  assert.ok(["khoiDong", "vcnv", "tangToc", "veDich"].every((k) => {
    const val = ratings[k as "khoiDong" | "vcnv" | "tangToc" | "veDich"];
    return typeof val === "number" && val >= 18 && val <= 100;
  }));
  assert.ok(BOT_PLAYSTYLE_ROUND_PROFILE[strongBot.playstyle]);
  const rerolled = rerollAdaptiveBotStrategy(strongBot, () => 0.35);
  assert.ok(
    BOT_PLAYSTYLE_LIST.includes(rerolled.playstyle) &&
      rerolled.secondaryPlaystyle != null &&
      BOT_PLAYSTYLE_LIST.includes(rerolled.secondaryPlaystyle)
  );

  // 8. Question-reading relevance: never hallucinate off-topic answers when question asks specific entity
  const currencyGuess = generateBlindContestantGuess({
    domain: "hieu_biet_chung",
    mode: "oral",
    questionText: "Đơn vị tiền tệ chính thức của quốc gia này là đồng tiền nào?",
    forceConcreteGuess: true,
    rng: () => 0.2,
  });
  assert.ok(
    /đô la|euro|yên|bảng anh|nhân dân tệ|won|việt nam đồng|bạt|rúp/i.test(currencyGuess),
    `Expected currency guess for currency prompt, got ${currencyGuess}`
  );
  const meterGuess = generateBlindContestantGuess({
    domain: "van_su",
    mode: "oral",
    questionText: "Bài thơ Sóng được Xuân Quỳnh sáng tác theo thể thơ nào?",
    forceConcreteGuess: true,
    rng: () => 0.1,
  });
  assert.ok(
    /lục bát|thất ngôn|tự do|ngũ ngôn|chữ/i.test(meterGuess),
    `Expected poem meter guess for thể thơ prompt, got ${meterGuess}`
  );

  // 9. Tăng Tốc encourages guessing over blanks when !knowsAnswer, and contestant replies to MC follow-ups naturally
  let ttSubmitted = 0;
  const avgBot = createBotProfile(1, "tuan", true);
  avgBot.knowledge = 18;
  avgBot.boldness = 50;
  const avgMental = evaluateBotMentalState(avgBot, createInitialMentalState(), {
    round: "tangToc",
    seatScore: 100,
    leaderScore: 140,
  });
  for (let i = 0; i < 40; i++) {
    const tPlan = planBotTypedAnswer({
      profile: avgBot,
      mentalEval: avgMental,
      correctAnswer: "Vịnh Hạ Long",
      domain: "sinh_dia",
      mode: "tangToc",
      questionText: "Di sản thiên nhiên thế giới nào nằm ở tỉnh Quảng Ninh?",
      timerMs: 30000,
      rng: () => ((i * 0.024 + 0.01) % 0.99),
    });
    if (tPlan.shouldSubmit && tPlan.initialText.trim().length > 0) ttSubmitted++;
  }
  assert.ok(ttSubmitted >= 32, `Tăng Tốc should strongly favor guessing over blanks (>=32/40), got ${ttSubmitted}/40`);

  const mcReplyHigh = buildContestantMcFollowUpReply({ mood: "hyped", confidence: 0.9, isCorrect: true, rng: () => 0.1 });
  const mcReplyLow = buildContestantMcFollowUpReply({ mood: "nervous", confidence: 0.35, isCorrect: false, rng: () => 0.1 });
  assert.ok(mcReplyHigh.length > 8 && /chắc chắn|chốt|quyết tâm/i.test(mcReplyHigh));
  assert.ok(mcReplyLow.length > 8 && /hồi hộp|chưa chắc|phân vân/i.test(mcReplyLow));

  // 10. No barrier stopping at correct answer: nervous/uncertain bot can self-doubt from correct -> wrong on revision
  let sawSelfDoubtLoss = false;
  const nervousBot = createBotProfile(2, "tuan", true);
  nervousBot.knowledge = 62;
  nervousBot.composure = 40;
  const nervousEval = evaluateBotMentalState(nervousBot, { streak: -2, recentMissCount: 2, mood: "nervous", pressureLevel: 0.75 }, {
    round: "tangToc",
    seatScore: 90,
    leaderScore: 160,
  });
  const revPlan = planBotTypedAnswer({
    profile: nervousBot,
    mentalEval: nervousEval,
    correctAnswer: "Trần Hưng Đạo",
    domain: "van_su",
    mode: "tangToc",
    questionText: "Ai chỉ huy quân dân nhà Trần ba lần đánh thắng quân Nguyên Mông?",
    timerMs: 30000,
    rng: () => 0.05,
  });
  assert.equal(revPlan.willBeCorrect, true, "Known answer should not be artificially self-sabotaged into a random wrong guess");
});

test("Ordering & image-filtering questions strictly constrain AI bot answers to valid option letters/numbers", () => {
  for (let i = 0; i < 15; i++) {
    const sortGuess = generateBlindContestantGuess({
      domain: "hieu_biet_chung",
      mode: "tangToc",
      questionText: "Sắp xếp các hình ảnh sau theo đúng trình tự thời gian",
      allowSkip: false,
      rng: () => ((i * 0.071) % 0.99),
    });
    assert.ok(/^[A-D]{4}$/.test(sortGuess), `Ordering guess must be A-D permutation, got: ${sortGuess}`);

    const filterGuess = generateBlindContestantGuess({
      domain: "sinh_dia",
      mode: "tangToc",
      questionText: "Trong các hình ảnh dưới đây, những hình nào là công trình kiến trúc ở Hà Nội?",
      allowSkip: false,
      rng: () => ((i * 0.083) % 0.99),
    });
    assert.ok(
      /^[A-D](?:,\s*[A-D]){0,2}$/.test(filterGuess),
      `Image filter guess must only use A-D letters, got: ${filterGuess}`
    );

    const singleImgGuess = generateBlindContestantGuess({
      domain: "ly_hoa",
      mode: "tangToc",
      questionText: "Hình nào mô tả đúng hiện tượng khúc xạ ánh sáng?",
      allowSkip: false,
      rng: () => ((i * 0.067) % 0.99),
    });
    assert.ok(
      /^[A-D](?:,\s*[A-D]){0,2}$/.test(singleImgGuess),
      `Single image selection must only use A-D letters, got: ${singleImgGuess}`
    );

    const yesNoGuess = generateBlindContestantGuess({
      domain: "hieu_biet_chung",
      mode: "oral",
      questionText: "Theo thuyết Hai yếu tố của Herzberg, việc cải thiện các yếu tố duy trì giúp loại bỏ sự bất mãn nhưng có trực tiếp tạo ra động lực cao không?",
      allowSkip: false,
      rng: () => ((i * 0.091) % 0.99),
    });
    assert.ok(
      yesNoGuess === "Có" || yesNoGuess === "Không",
      `Yes/No question must only return Có or Không, got: ${yesNoGuess}`
    );

    const biasGuess = generateBlindContestantGuess({
      domain: "hieu_biet_chung",
      mode: "oral",
      questionText: "Thiên kiến nhận thức khiến nhà quản lý có xu hướng chỉ tìm kiếm thông tin ủng hộ quan điểm ban đầu của mình và bỏ qua bằng chứng trái chiều gọi là thiên kiến gì?",
      allowSkip: false,
      rng: () => ((i * 0.073) % 0.99),
    });
    assert.ok(
      /^Thiên kiến\s+/i.test(biasGuess),
      `Bias concept question must return a 'Thiên kiến ...' answer (never a person like Douglas McGregor), got: ${biasGuess}`
    );
  }
});

test("Chart/textbook questions classify as trivial/easy, ban 'không biết/chưa rõ' on easy/medium, and support aiDistractors + overrideTier", () => {
  // 1. "Biểu đồ hình tròn biểu thị gì?" -> trivial/easy even inside 30đ Về Đích
  const chartDiff = estimateQuestionDifficulty({
    questionText: "Biểu đồ hình tròn biểu thị gì?",
    correctAnswer: "Cơ cấu, tỉ lệ phần trăm",
    round: "veDich",
    points: 30,
  });
  assert.ok(
    chartDiff.tier === "trivial" || chartDiff.tier === "easy",
    `Expected trivial/easy for pie chart question, got ${chartDiff.tier}`
  );

  // 2. When forced wrong on trivial/easy/medium, generateBlindContestantGuess NEVER returns "chưa rõ / không chắc / không biết / bỏ qua"
  for (const tier of ["trivial", "easy", "medium"] as const) {
    for (let i = 0; i < 15; i++) {
      const guess = generateBlindContestantGuess({
        domain: "hieu_biet_chung",
        mode: "oral",
        questionText: "Biểu đồ hình tròn biểu thị điều gì trong thống kê địa lí?",
        difficultyTier: tier,
        veDichOwnerMode: true,
        rng: () => (i * 0.061) % 0.99,
      });
      assert.ok(guess.trim().length > 0);
      assert.ok(
        !/không biết|chưa rõ|không chắc|chưa nhớ|em chịu|bỏ qua|quên/i.test(guess),
        `Tier ${tier} must NEVER output hesitant/blank phrase, got: ${guess}`
      );
    }
  }

  // 3. overrideTier and aiDistractors work cleanly and never leak forbidden/correct answers
  const overridden = estimateQuestionDifficulty({
    questionText: "Một câu hỏi bất kỳ",
    overrideTier: "trivial",
  });
  assert.equal(overridden.tier, "trivial");
  assert.equal(overridden.minAccuracyFloor, 0.99);

  const aiPicked = generateBlindContestantGuess({
    domain: "hieu_biet_chung",
    mode: "oral",
    questionText: "Biểu đồ hình tròn biểu thị gì?",
    difficultyTier: "easy",
    aiDistractors: ["Cơ cấu", "Tốc độ tăng trưởng", "Số lượng tuyệt đối"],
    forbiddenAnswers: ["Cơ cấu", "Tốc độ tăng trưởng"],
    rng: () => 0.5,
  });
  assert.equal(aiPicked, "Số lượng tuyệt đối");

  // 4. Tight "A/B" answers are NEVER split into "B" by generateNaturalCorrectAnswer
  for (let i = 0; i < 10; i++) {
    const abOral = generateNaturalCorrectAnswer({
      correctAnswer: "A/B",
      questionText: "Tỉ lệ A/B là gì?",
      rng: () => i * 0.09,
    });
    assert.equal(abOral, "A/B");
  }

  // 5. Ordering questions infer exact token count (e.g. 5 chữ cái -> 5 letters A-E, 6 chữ số -> 6 digits 1-6)
  for (let i = 0; i < 10; i++) {
    const order5 = generateBlindContestantGuess({
      domain: "hieu_biet_chung",
      mode: "tangToc",
      questionText: "Sắp xếp năm cột mốc của ngành Marketing theo thứ tự thời gian từ sớm đến muộn bằng chuỗi 5 chữ cái.",
      rng: () => (i * 0.083) % 0.99,
    });
    assert.ok(/^[A-E]{5}$/.test(order5) && new Set(order5).size === 5, `Expected 5 unique A-E letters, got: ${order5}`);

    const order6Num = generateBlindContestantGuess({
      domain: "toan_tin",
      mode: "tangToc",
      questionText: "Sắp xếp 6 chữ số theo thứ tự từ bé đến lớn.",
      rng: () => (i * 0.077) % 0.99,
    });
    assert.ok(/^[1-6]{6}$/.test(order6Num) && new Set(order6Num).size === 6, `Expected 6 unique 1-6 digits, got: ${order6Num}`);
  }

  // 6. Full alphabet (e.g. 10 letters A-J) and multi-digit count (e.g. 10 numbers 1-10) work cleanly
  const order10Alpha = generateBlindContestantGuess({
    domain: "hieu_biet_chung",
    mode: "tangToc",
    questionText: "Sắp xếp 10 chữ cái theo đúng trình tự thời gian.",
    rng: () => 0.42,
  });
  assert.ok(/^[A-J]{10}$/.test(order10Alpha) && new Set(order10Alpha).size === 10, `Expected 10 unique A-J letters, got: ${order10Alpha}`);

  const order10Num = generateBlindContestantGuess({
    domain: "toan_tin",
    mode: "tangToc",
    questionText: "Sắp xếp 10 chữ số theo thứ tự tăng dần.",
    rng: () => 0.37,
  });
  assert.ok(order10Num.includes("10") && order10Num.includes("9"), `Expected 1..10 tokens, got: ${order10Num}`);

  // 7. MC "Vì sao bạn chọn..." follow-up produces reasoning/guess/nervous answer instead of "khá chắc chắn"
  const whyLow = buildContestantMcFollowUpReply({
    mood: "nervous",
    confidence: 0.35,
    isCorrect: false,
    mcQuestionText: "Vì sao bạn lại chọn đáp án này?",
    questionText: "Công nghệ theo dõi chuyển động mắt gọi là gì?",
    rng: () => 0.1,
  });
  assert.ok(
    /đoán|suy đoán|căng thẳng|hồi hộp|dữ kiện|gợi ý/i.test(whyLow) && !/khá chắc chắn/i.test(whyLow),
    `Expected reasoning/nervous reply for why-question, got: ${whyLow}`
  );

  // 8. Inline choice "(A hay B)" strictly picks A or B, and Economics/Break-even never leaks Biology/Astronomy
  for (let i = 0; i < 10; i++) {
    const inlineChoice = generateBlindContestantGuess({
      domain: "toan_tin",
      mode: "oral",
      questionText: "Trong cây quyết định, nút hình tròn thường biểu diễn loại nút nào (Nút quyết định hay Nút sự kiện ngẫu nhiên)?",
      allowSkip: false,
      rng: () => (i * 0.097) % 0.99,
    });
    assert.ok(
      inlineChoice === "Nút quyết định" || inlineChoice === "Nút sự kiện ngẫu nhiên",
      `Expected inline choice option, got: ${inlineChoice}`
    );

    const econGuess = generateBlindContestantGuess({
      domain: "hieu_biet_chung",
      mode: "oral",
      questionText: "Sản lượng hòa vốn bằng Định phí chia cho hiệu số giữa Giá bán đơn vị và đại lượng nào?",
      allowSkip: false,
      rng: () => (i * 0.089) % 0.99,
    });
    assert.ok(
      !/quang hợp|trái đất/i.test(econGuess),
      `Economics break-even question must NEVER output biology/astronomy distractors, got: ${econGuess}`
    );
  }

  // 9. Token-similarity pool matching uses questionText overlap & generic domain never leaks "Quang hợp"/"Trái Đất"
  const poolMatched = generateBlindContestantGuess({
    domain: "hieu_biet_chung",
    mode: "oral",
    questionText: "Trong hợp đồng lao động, thời gian thử việc tối đa đối với công việc cần trình độ cao đẳng trở lên là bao lâu?",
    pool: [
      {
        text: "60 ngày",
        domain: "hieu_biet_chung",
        questionText: "Theo Bộ luật Lao động, thời gian thử việc đối với công việc trình độ đại học là bao nhiêu ngày?",
      },
      {
        text: "Quang hợp",
        domain: "ly_hoa",
        questionText: "Quá trình cây xanh hấp thụ ánh sáng tạo chất hữu cơ gọi là gì?",
      },
    ],
    allowSkip: false,
    rng: () => 0.1,
  });
  assert.equal(poolMatched, "60 ngày");

  const neutralFallback = generateBlindContestantGuess({
    domain: "hieu_biet_chung",
    mode: "oral",
    questionText: "Khái niệm trừu tượng nào trong triết học hiện đại nói về sự tha hóa?",
    difficultyTier: "medium",
    allowSkip: false,
    rng: () => 0.4,
  });
  assert.ok(
    !/quang hợp|trái đất|bóng đá/i.test(neutralFallback),
    `Generic humanities/unknown question must NEVER emit science/sports fallback, got: ${neutralFallback}`
  );

  // 10. Anti-hallucination: weak 1-2 common word overlap must NOT recycle prior match answers,
  // and History/Science questions with "kế hoạch"/"nghiên cứu" must NOT emit "Phỏng vấn sâu" / "Phương pháp định lượng"
  const noStaleRecycle = generateBlindContestantGuess({
    domain: "van_su",
    mode: "oral",
    questionText: "Chiến dịch nào đã mở màn cho cuộc Tổng tiến công mùa Xuân năm 1975?",
    pool: [
      {
        text: "Định luật Ôm",
        domain: "ly_hoa",
        questionText: "Định luật nào mở màn cho chương điện học lớp 11?",
      },
      {
        text: "Phỏng vấn sâu",
        domain: "van_su",
        questionText: "Cuộc điều tra dân số năm 1975 sử dụng hình thức nào?",
      },
    ],
    forbiddenAnswers: ["Định luật Ôm", "Phỏng vấn sâu"],
    allowSkip: false,
    rng: () => 0.25,
  });
  assert.notEqual(noStaleRecycle, "Định luật Ôm");
  assert.notEqual(noStaleRecycle, "Phỏng vấn sâu");

  const historyWithKeyword = generateBlindContestantGuess({
    domain: "van_su",
    mode: "oral",
    questionText: "Kế hoạch quân sự nào của thực dân Pháp đã bị phá sản trong chiến dịch Điện Biên Phủ 1954?",
    difficultyTier: "medium",
    allowSkip: false,
    forceConcreteGuess: true,
    rng: () => 0.2,
  });
  assert.ok(
    !/phỏng vấn sâu|bảng hỏi|định lượng|chuỗi giá trị/i.test(historyWithKeyword),
    `History question with "kế hoạch" must NEVER emit management research jargon, got: ${historyWithKeyword}`
  );
});

test("Strict answer-type alignment: numbers return digits, ratios return ratios/%, text rejects numbers & avoids off-topic guesses", () => {
  // 1. Econ/chart questions asking for a number MUST return digits, never concept words
  for (let i = 0; i < 12; i++) {
    const breakEvenNum = generateBlindContestantGuess({
      domain: "hieu_biet_chung",
      mode: "oral",
      questionText: "Biết giá bán 50.000đ, biến phí 30.000đ, định phí 100 triệu. Sản lượng hòa vốn là bao nhiêu?",
      aiDistractors: ["Định phí", "Biến phí đơn vị", "5000"],
      forceConcreteGuess: true,
      rng: () => (i * 0.08 + 0.02) % 0.99,
    });
    assert.ok(/\d/.test(breakEvenNum), `Number question must return digits, got: ${breakEvenNum}`);
  }

  // 2. Ratio / probability questions MUST return ratio/fraction/%, never words
  for (let i = 0; i < 12; i++) {
    const ratioGuess = generateBlindContestantGuess({
      domain: "toan_tin",
      mode: "oral",
      questionText: "Tính tỷ lệ giữa số bi đỏ và số bi xanh trong hộp?",
      aiDistractors: ["Xác suất thống kê", "3:4", "Phương pháp đếm"],
      forceConcreteGuess: true,
      rng: () => (i * 0.08 + 0.03) % 0.99,
    });
    assert.ok(
      /^\d+(?:[.,]\d+)?\s*[:/%]|\d+\s*\/\s*\d+/.test(ratioGuess),
      `Ratio question must return ratio/fraction/%, got: ${ratioGuess}`
    );
  }

  // 3. Text questions reject pure numbers from aiDistractors and avoid random domain jargon when not forced
  const textGuess = generateBlindContestantGuess({
    domain: "sinh_dia",
    mode: "oral",
    questionText: "Tên gọi hiện tượng cây xanh hấp thụ ánh sáng để tạo chất hữu cơ là gì?",
    aiDistractors: ["1945", "50%", "Quang hợp nhân tạo"],
    forceConcreteGuess: false,
    rng: () => 0.1,
  });
  assert.ok(!/^\d+%?$/.test(textGuess), `Text question must reject pure numbers, got: ${textGuess}`);

  const cautiousText = generateBlindContestantGuess({
    domain: "sinh_dia",
    mode: "oral",
    questionText: "Tác phẩm thơ nào nổi tiếng nhất của tác giả này trong giai đoạn 1930?",
    difficultyTier: "medium",
    forceConcreteGuess: false,
    allowSkip: false,
    rng: () => 0.2,
  });
  assert.ok(
    !/vịt|quang hợp|bóng đá/i.test(cautiousText),
    `Unforced text question without matched clues must not blurt random domain distractors, got: ${cautiousText}`
  );
});

test("Về Đích multi-turn simulation: natural owner accuracy on 10/20pt, 5s no-buzz timeouts, and realistic steal hits & misses", () => {
  // Deterministic LCG PRNG for reproducible multi-turn simulation
  let seed = 133742;
  const simRng = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  const seats = [
    createBotProfile(0, "chung_ket_nam", true, "toan_dien"),
    createBotProfile(1, "thang", true, "but_pha"),
    createBotProfile(2, "tuan", true, "cau_kho"),
    createBotProfile(3, "tap_su", true, "toc_do"),
  ];

  const sampleQuestions = [
    { q: "Thành phần nào chiếm tỷ lệ lớn nhất trong không khí?", a: "Nitơ", pts: 10, dom: "ly_hoa" as const },
    { q: "Vị vua nào dời đô về Thăng Long năm 1010?", a: "Lý Thái Tổ", pts: 10, dom: "van_su" as const },
    { q: "Cơ quan nào thực hiện quá trình quang hợp chủ yếu ở thực vật?", a: "Lá cây", pts: 20, dom: "sinh_dia" as const },
    { q: "Trong tam giác vuông, bình phương cạnh huyền bằng tổng bình phương hai cạnh góc vuông là định lý nào?", a: "Định lý Pytago", pts: 20, dom: "toan_tin" as const },
    { q: "Phân tích cơ chế điều hòa hoạt động gen của Operon Lac ở sinh vật nhân sơ khi không có lactose?", a: "Protein ức chế gắn vào vùng vận hành", pts: 30, dom: "sinh_dia" as const },
    { q: "Giải hệ phương trình phức hợp kết hợp bất đẳng thức Cô-si nâng cao trong không gian?", a: "4", pts: 30, dom: "toan_tin" as const },
  ];

  let ownerEasyMedTotal = 0;
  let ownerEasyMedCorrect = 0;
  let stealOpportunities = 0;
  let noStealCount = 0;
  let stealCorrectCount = 0;
  let stealWrongCount = 0;

  for (let turn = 0; turn < 36; turn++) {
    const ownerIdx = turn % seats.length;
    const owner = seats[ownerIdx];
    const qItem = sampleQuestions[turn % sampleQuestions.length];
    const diff = estimateQuestionDifficulty({
      questionText: qItem.q,
      correctAnswer: qItem.a,
      round: "veDich",
      points: qItem.pts,
    });
    const ownerMental = evaluateBotMentalState(
      owner,
      { streak: turn % 3 === 2 ? -2 : 0, recentMissCount: turn % 3 === 2 ? 2 : 0, mood: "calm", pressureLevel: 0.3 },
      { round: "veDich", seatScore: 140, leaderScore: 180 }
    );
    const ownerProb = computeCorrectProbability({
      profile: owner,
      mentalEval: ownerMental,
      domain: qItem.dom,
      difficulty: diff,
      difficultyDelta: qItem.pts <= 10 ? 0.08 : qItem.pts === 20 ? 0 : -0.1,
      questionText: qItem.q,
      correctAnswer: qItem.a,
    });
    const ownerRight = simRng() < ownerProb;
    if (qItem.pts <= 20) {
      ownerEasyMedTotal += 1;
      if (ownerRight) ownerEasyMedCorrect += 1;
    }

    if (!ownerRight) {
      stealOpportunities += 1;
      const buzzers: Array<{ seatId: number; delayMs: number; willBeCorrect: boolean }> = [];
      for (const stealer of seats) {
        if (stealer.seatId === owner.seatId) continue;
        const stealerMental = evaluateBotMentalState(stealer, createInitialMentalState(), {
          round: "veDich",
          seatScore: 135,
          leaderScore: 180,
          isStealAttempt: true,
        });
        const dec = planBotBuzzDecision({
          profile: stealer,
          mentalEval: stealerMental,
          correctAnswer: qItem.a,
          questionText: qItem.q,
          domain: qItem.dom,
          difficulty: diff,
          difficultyDelta: qItem.pts <= 10 ? 0.08 : qItem.pts === 20 ? 0 : -0.1,
          maxWindowMs: 4500,
          isSteal: true,
          questionPoints: qItem.pts,
          seatScore: 135,
          heardWrongAnswers: ["Phương án khác"],
          rng: simRng,
        });
        if (dec.shouldBuzz) {
          buzzers.push({ seatId: stealer.seatId, delayMs: dec.delayMs, willBeCorrect: dec.willBeCorrect });
        }
      }
      if (buzzers.length === 0) {
        noStealCount += 1;
      } else {
        buzzers.sort((a, b) => a.delayMs - b.delayMs);
        if (buzzers[0].willBeCorrect) stealCorrectCount += 1;
        else stealWrongCount += 1;
      }
    }
  }

  const ownerEasyMedRate = ownerEasyMedCorrect / Math.max(1, ownerEasyMedTotal);
  assert.ok(
    ownerEasyMedRate >= 0.45,
    `Về Đích owner accuracy on 10/20pt should be natural (>= 45%), got ${(ownerEasyMedRate * 100).toFixed(1)}% (${ownerEasyMedCorrect}/${ownerEasyMedTotal})`
  );
  if (stealOpportunities >= 4) {
    assert.ok(
      noStealCount >= 1 || stealWrongCount >= 1,
      `Steal outcomes must include misses or 5s timeouts instead of 100% steal hits (correct=${stealCorrectCount}, wrong=${stealWrongCount}, noSteal=${noStealCount})`
    );
    const totalBuzzes = stealCorrectCount + stealWrongCount;
    if (totalBuzzes >= 3) {
      assert.ok(
        stealWrongCount >= 1,
        `Stealers must have realistic misses rather than 100% accuracy (correct=${stealCorrectCount}, wrong=${stealWrongCount})`
      );
    }
  }
});

test("Relative factor model: identical-stat seats vary by topic affinity & 5s steal pressure overrides static 'easy' floor", () => {
  const b0 = createBotProfile(0, "tuan", true);
  const b1 = { ...createBotProfile(0, "tuan", true), seatId: 1 };
  const calmMental = evaluateBotMentalState(b0, createInitialMentalState(), {
    round: "veDich",
    seatScore: 120,
    leaderScore: 140,
  });
  const stealNervousMental = evaluateBotMentalState(b1, { ...createInitialMentalState(), streak: -2 }, {
    round: "veDich",
    seatScore: 90,
    leaderScore: 160,
    isStealAttempt: true,
  });
  const medDiff = estimateQuestionDifficulty({
    questionText: "Tác phẩm nào tiêu biểu cho phong trào Thơ mới giai đoạn 1932-1945?",
    correctAnswer: "Vội vàng",
    round: "veDich",
    points: 20,
  });
  const easyDiff = estimateQuestionDifficulty({
    questionText: "Sông nào dài nhất thế giới chảy qua Ai Cập?",
    correctAnswer: "Sông Nile",
    round: "veDich",
    points: 10,
  });
  const pSeat0 = computeCorrectProbability({
    profile: b0,
    mentalEval: calmMental,
    domain: "van_su",
    difficulty: medDiff,
    questionText: "Tác phẩm nào tiêu biểu cho phong trào Thơ mới giai đoạn 1932-1945?",
    correctAnswer: "Vội vàng",
  });
  const pSeat1 = computeCorrectProbability({
    profile: b1,
    mentalEval: calmMental,
    domain: "van_su",
    difficulty: medDiff,
    questionText: "Tác phẩm nào tiêu biểu cho phong trào Thơ mới giai đoạn 1932-1945?",
    correctAnswer: "Vội vàng",
  });
  assert.notEqual(
    Number(pSeat0.toFixed(4)),
    Number(pSeat1.toFixed(4)),
    "Different contestants with identical stats should exhibit natural per-topic affinity variance"
  );
  const pStealPanicked = computeCorrectProbability({
    profile: { ...b1, knowledge: 52, composure: 40 },
    mentalEval: stealNervousMental,
    domain: "sinh_dia",
    difficulty: easyDiff,
    questionText: "Sông nào dài nhất thế giới chảy qua Ai Cập?",
    correctAnswer: "Sông Nile",
    heardWrongAnswers: ["Sông Amazon"],
    isStealAttempt: true,
  });
  assert.ok(
    pStealPanicked < 0.72,
    `Steal pressure + nerves + wrong-answer interference must override static 'easy' floor (got ${pStealPanicked})`
  );
});

test("F3 Entity Classifier covers all 10 QuestionEntityType values, sports domain, asksForPerson modifiers, and ATHLETE_PERSON_DISTRACTORS", () => {
  const cases: Array<{ q: string; subj?: string; expected: QuestionEntityType }> = [
    { q: "Khí oxy chiếm khoảng bao nhiêu phần trăm thể tích không khí?", expected: "percent" },
    { q: "Xác suất rút được thẻ màu đỏ theo tỷ lệ bằng bao nhiêu?", expected: "ratio" },
    { q: "Nhà Lý được thành lập vào thế kỷ nào?", expected: "century" },
    { q: "Việt Nam gia nhập ASEAN vào năm nào?", expected: "year" },
    { q: "Thời gian thử việc tối đa đối với trình độ cao đẳng là bao lâu?", expected: "number" },
    { q: "Vận động viên bắn súng nào đã mang về tấm Huy chương Vàng Olympic đầu tiên trong lịch sử thể thao Việt Nam tại Rio 2016?", subj: "Thể thao", expected: "person" },
    { q: "Nhà vật lý người Đức nào công bố thuyết tương đối rộng?", expected: "person" },
    { q: "Cầu thủ bóng đá Việt Nam nào giành Quả bóng Vàng 2023?", expected: "person" },
    { q: "Xạ thủ nào đoạt huy chương vàng Olympic 2016?", expected: "person" },
    { q: "Kỷ lục gia điền kinh nào thống trị cự ly 100m?", expected: "person" },
    { q: "Nguyên tố hóa học nào nhẹ nhất trong bảng tuần hoàn?", expected: "chemical" },
    { q: "Tác giả Nam Cao đã viết tác phẩm nào nổi tiếng về làng Vũ Đại?", expected: "work" },
    { q: "Thủ đô của đất nước Nhật Bản là thành phố nào?", expected: "place" },
    { q: "Nhà nước nào có dân số đông nhất Đông Nam Á?", expected: "place" },
    { q: "Con sông nào chảy qua thủ đô Hà Nội?", expected: "place" },
    { q: "Biển nào nằm ở phía đông Việt Nam?", expected: "place" },
    { q: "Nhà thờ nào nổi tiếng bậc nhất tại thủ đô Paris?", expected: "place" },
    { q: "Nhà thơ nào sáng tác bài thơ Việt Bắc?", expected: "person" },
    { q: "Hiện tượng cây xanh quang hợp sử dụng sắc tố gì?", expected: "general" },
  ];

  for (const tc of cases) {
    assert.equal(
      classifyQuestionEntityType(tc.q, tc.subj),
      tc.expected,
      `Expected entity '${tc.expected}' for: ${tc.q}`
    );
  }

  // Domain classifier maps sports metadata & sports questions cleanly to hieu_biet_chung
  assert.equal(classifyQuestionDomain("Thể thao", "Ai giành HCV?"), "hieu_biet_chung");
  assert.equal(
    classifyQuestionDomain(
      undefined,
      "Vận động viên bắn súng nào đã mang về tấm Huy chương Vàng Olympic đầu tiên trong lịch sử thể thao Việt Nam tại Rio 2016?"
    ),
    "hieu_biet_chung"
  );

  // Athlete questions NEVER return sport names (Điền kinh, Bơi lội, Bắn súng); must pick athlete person names
  assert.ok(ATHLETE_PERSON_DISTRACTORS.length >= 10);
  assert.ok(PLACE_DISTRACTORS.length >= 10);
  assert.ok(CHEMICAL_DISTRACTORS.length >= 10);
  assert.ok(LITERATURE_WORK_DISTRACTORS.length >= 10);

  const sportNames = /^(Điền kinh|Bơi lội|Bóng đá|Cầu lông|Bắn súng|Cử tạ|Thể dục dụng cụ|Taekwondo|Bóng chuyền)$/i;
  for (let i = 0; i < 15; i++) {
    const guess = generateBlindContestantGuess({
      domain: "hieu_biet_chung",
      mode: "oral",
      questionText: "Vận động viên bắn súng nào đã mang về tấm Huy chương Vàng Olympic đầu tiên trong lịch sử thể thao Việt Nam tại Rio 2016?",
      visibleSubject: "Thể thao",
      forceConcreteGuess: true,
      rng: () => (i * 0.063 + 0.01) % 0.99,
    });
    assert.equal(sportNames.test(guess), false, `Athlete question must NEVER pick sport name: ${guess}`);
    assert.ok(
      ATHLETE_PERSON_DISTRACTORS.includes(guess),
      `Expected athlete from ATHLETE_PERSON_DISTRACTORS, got: ${guess}`
    );
  }

  // Strict entity compatibility checks
  assert.equal(isCandidateCompatibleWithEntity("person", "Hoàng Xuân Vinh"), true);
  assert.equal(isCandidateCompatibleWithEntity("person", "song thất lục bát"), false);
  assert.equal(isCandidateCompatibleWithEntity("person", "Truyện Kiều"), false);
  assert.equal(isCandidateCompatibleWithEntity("person", "Bắn súng"), false);
  assert.equal(isCandidateCompatibleWithEntity("person", "Sông Hồng"), false);
  assert.equal(isCandidateCompatibleWithEntity("person", "2016"), false);
  assert.equal(isCandidateCompatibleWithEntity("place", "Định luật Ôm"), false);
  assert.equal(isCandidateCompatibleWithEntity("work", "Axit sunfuric"), false);
  assert.equal(isCandidateCompatibleWithEntity("chemical", "Truyện Kiều"), false);
  assert.equal(isCandidateCompatibleWithEntity("year", "1975"), true);
  assert.equal(isCandidateCompatibleWithEntity("year", "Hoàng Xuân Vinh"), false);
});

test("F4 Cross-entity prior-round reuse ban: Rio 2016 shooting athlete never reuses 'song thất lục bát' or mismatched pool entries", () => {
  const g = new OlympiaGame(
    "CROSS_ENTITY_BAN",
    {
      rulesetId: "O26",
      rounds: ["khoiDong", "vcnv", "tangToc", "veDich", "cauHoiPhu"],
      seatCount: 4,
      questionSet: SAMPLE_QUESTION_SET,
    },
    1000
  );
  g.hostAction({ type: "game:start" }, 1000);
  g.state.transcript = [
    {
      seq: 1,
      at: 2000,
      round: "khoiDong",
      roundLabel: "Khởi Động",
      segmentLabel: "Lượt 1",
      entryKind: "question",
      questionText: "Thể thơ đầu tiên mang đậm bản sắc Việt Nam trong lịch sử dân tộc?",
      correctAnswer: "song thất lục bát",
      subject: "Hiểu biết chung",
    },
    {
      seq: 2,
      at: 3000,
      round: "khoiDong",
      roundLabel: "Khởi Động",
      segmentLabel: "Lượt 1",
      entryKind: "question",
      questionText: "Quốc gia nào đăng cai Olympic mùa hè 2016?",
      correctAnswer: "Brazil",
      subject: "Thể thao",
    },
    {
      seq: 3,
      at: 4000,
      round: "tangToc",
      roundLabel: "Tăng Tốc",
      segmentLabel: "Câu 2",
      entryKind: "question",
      questionText: "Nêu tên tác phẩm văn học nổi tiếng viết về nạn đói năm 1945?",
      correctAnswer: "Vợ nhặt",
      subject: "Văn học",
    },
  ];

  const pool = collectAnswerPool(g.state);
  assert.equal(pool.length, 3);
  assert.equal(pool.find((p) => p.text === "song thất lục bát")?.entityType, "general");
  assert.equal(pool.find((p) => p.text === "Brazil")?.entityType, "place");
  assert.equal(pool.find((p) => p.text === "Vợ nhặt")?.entityType, "work");

  const rioQuestion =
    "Vận động viên bắn súng nào đã mang về tấm Huy chương Vàng Olympic đầu tiên trong lịch sử thể thao Việt Nam tại Rio 2016?";
  for (let i = 0; i < 20; i++) {
    const guess = generateBlindContestantGuess({
      domain: "hieu_biet_chung",
      mode: "oral",
      questionText: rioQuestion,
      visibleSubject: "Thể thao",
      pool,
      priorRoundEntities: pool.map((p) => ({ text: p.text, entityType: p.entityType })),
      aiDistractors: ["song thất lục bát", "Bắn súng", "Brazil", "Hoàng Xuân Vinh"],
      rng: () => (i * 0.049) % 0.99,
    });
    assert.notEqual(normalizeAnswer(guess), normalizeAnswer("song thất lục bát"));
    assert.notEqual(normalizeAnswer(guess), normalizeAnswer("Bắn súng"));
    assert.notEqual(normalizeAnswer(guess), normalizeAnswer("Brazil"));
    assert.notEqual(normalizeAnswer(guess), normalizeAnswer("Vợ nhặt"));
  }

  // Also verify cross-entity pool ban when asking place vs chemical vs year vs number
  const placeFromWorkPool = generateBlindContestantGuess({
    domain: "van_su",
    mode: "oral",
    questionText: "Di tích cố đô nổi tiếng nào nằm ở miền Trung Việt Nam?",
    pool: [
      {
        text: "Truyện Kiều",
        domain: "van_su",
        entityType: "work",
        questionText: "Tác phẩm nổi tiếng nào của Nguyễn Du?",
      },
    ],
    allowSkip: false,
    rng: () => 0.1,
  });
  assert.notEqual(placeFromWorkPool, "Truyện Kiều");

  const yearFromNumberPool = generateBlindContestantGuess({
    domain: "van_su",
    mode: "oral",
    questionText: "Chiến dịch Điện Biên Phủ giành thắng lợi vào năm nào?",
    pool: [
      {
        text: "56 ngày đêm",
        domain: "van_su",
        entityType: "number",
        questionText: "Chiến dịch Điện Biên Phủ kéo dài bao nhiêu ngày đêm?",
      },
    ],
    allowSkip: false,
    rng: () => 0.1,
  });
  assert.notEqual(yearFromNumberPool, "56 ngày đêm");
});

test("F5 Strict answer-blindness: BlindQuestionContext planners, sanitizer, and API HTTP 400 secret-key rejection", async () => {
  const blindCtx: BlindQuestionContext = {
    questionText: "Vận động viên bắn súng nào mang về HCV Olympic đầu tiên cho Việt Nam tại Rio 2016?",
    visibleSubject: "Thể thao",
    round: "veDich",
    points: 20,
    seatId: 1,
    persona: {
      tier: "thang",
      playstyle: "cau_kho",
      knowledge: 72,
      boldness: 62,
      composure: 70,
    },
    mood: "calm",
    forbiddenAnswers: ["Nguyễn Tiến Minh"],
    priorRoundEntities: [{ text: "song thất lục bát", entityType: "general" }],
  };

  const blindDiff = estimateBlindQuestionDifficulty(blindCtx);
  assert.ok(["trivial", "easy", "medium", "hard", "extreme"].includes(blindDiff.tier));
  const blindTraits = extractBlindQuestionTraits(blindCtx);
  assert.equal(blindTraits.isCalculation, false);

  const blindTyped = planBlindTypedContestantAnswer({
    ctx: { ...blindCtx, round: "tangToc", questionText: "Tác phẩm nào của Ngô Tất Tố viết về chị Dậu?" },
    timerMs: 30000,
    aiResult: {
      entityType: "work",
      candidateAnswer: "Tắt đèn",
      wrongGuesses: ["Số đỏ"],
      confidence: 0.88,
      shouldPass: false,
    },
    rng: () => 0.2,
  });
  assert.equal(blindTyped.shouldSubmit, true);
  assert.equal(blindTyped.initialText, "Tắt đèn");
  assert.equal(blindTyped.entityType, "work");
  assert.equal(autoJudgeBotAnswer(blindTyped.initialText, "Tắt đèn"), true);
  assert.equal(autoJudgeBotAnswer(blindTyped.initialText, "Chí Phèo"), false);

  // Sanitizer strips any secret keys (top-level & nested)
  assert.ok(FORBIDDEN_SECRET_KEYS.includes("correctAnswer"));
  assert.equal(hasForbiddenSecretKeys({ questionText: "Ai?", nested: { correct_answer: "X" } }), true);
  assert.equal(hasForbiddenSecretKeys({ questionText: "Ai?", nested: { Explanation: "X", Solution: "Y" } }), true);
  assert.equal(hasForbiddenSecretKeys({ questionText: "Ai?", persona: { tier: "tuan" } }), false);
  const sanitized = sanitizeBlindBotIntelPayload({
    questionText: "Ai viết Truyện Kiều?",
    correctAnswer: "Nguyễn Du",
    acceptedAnswers: ["Tố Như"],
    keyword: "SECRET",
    explanation: "Hidden",
    seatId: 2,
    persona: { tier: "quy", playstyle: "toc_do", knowledge: 84, answer: "LEAK" },
  });
  assert.equal("correctAnswer" in sanitized, false);
  assert.equal("acceptedAnswers" in sanitized, false);
  assert.equal("keyword" in sanitized, false);
  assert.equal("explanation" in sanitized, false);
  assert.equal("answer" in (sanitized.persona ?? {}), false);

  // Callable API route tests verifying HTTP 400 on secret fields (top-level, nested, batch-item)
  const makeMockReq = (payload: unknown) =>
    ({ json: async () => payload } as unknown as NextRequest);

  const resTopSecret = await botIntelPost(
    makeMockReq({ questionText: "Ai viết Truyện Kiều?", correctAnswer: "Nguyễn Du" })
  );
  assert.equal(resTopSecret.status, 400);

  const resNestedSecret = await botIntelPost(
    makeMockReq({ questionText: "Ai viết Truyện Kiều?", context: { acceptedAnswers: ["Nguyễn Du"] } })
  );
  assert.equal(resNestedSecret.status, 400);

  const resBatchTopSecret = await botIntelBatchPost(
    makeMockReq({ keyword: "SECRET", items: [{ questionText: "Thủ đô của Pháp là gì?" }] })
  );
  assert.equal(resBatchTopSecret.status, 400);

  const resBatchItemSecret = await botIntelBatchPost(
    makeMockReq({
      items: [{ questionText: "Thủ đô của Pháp là gì?", nested: { explanation: "Paris là thủ đô" } }],
    })
  );
  assert.equal(resBatchItemSecret.status, 400);

  const resBatchRequestsSecret = await botIntelBatchPost(
    makeMockReq({
      requests: [{ questionText: "Thủ đô của Pháp là gì?", seatId: 0, dap_an: "Paris" }],
    })
  );
  assert.equal(resBatchRequestsSecret.status, 400);
});

test("F6-core Per-podium cache differentiation, mocked Gemini blind parsing/normalization, offline fallback, hesitation/pass & clean buzzer abstention", async () => {
  resetBotIntelClientForTest();

  const reqSeat0 = {
    questionText: "Vận động viên bắn súng nào giành HCV Olympic 2016?",
    visibleSubject: "Thể thao",
    round: "veDich" as const,
    points: 20,
    seatId: 0,
    persona: { tier: "tap_su" as const, playstyle: "toc_do" as const, knowledge: 35, boldness: 25, composure: 35 },
    mood: "nervous" as const,
  };
  const reqSeat1 = {
    questionText: "Vận động viên bắn súng nào giành HCV Olympic 2016?",
    visibleSubject: "Thể thao",
    round: "veDich" as const,
    points: 20,
    seatId: 1,
    persona: { tier: "chung_ket_nam" as const, playstyle: "cau_kho" as const, knowledge: 93, boldness: 85, composure: 92 },
    mood: "calm" as const,
  };
  assert.notEqual(buildSeatIntelCacheKey(reqSeat0), buildSeatIntelCacheKey(reqSeat1));

  // Mocked Gemini fetch via /api/olympia/bot-intel route with GEMINI_API_KEY stubbed
  const prevApiKey = process.env.GEMINI_API_KEY;
  const prevFetch = globalThis.fetch;
  try {
    process.env.GEMINI_API_KEY = "test-mock-key";
    let fetchCalls = 0;
    globalThis.fetch = (async () => {
      fetchCalls += 1;
      const body =
        fetchCalls === 1
          ? {
              candidates: [
                {
                  content: {
                    parts: [
                      {
                        text: JSON.stringify({
                          tier: "medium",
                          entityType: "person",
                          candidateAnswer: "Em không biết",
                          wrongGuesses: ["song thất lục bát", "Nguyễn Tiến Minh"],
                          confidence: 0.7,
                          shouldPass: false,
                        }),
                      },
                    ],
                  },
                },
              ],
            }
          : {
              candidates: [
                {
                  content: {
                    parts: [
                      {
                        text: JSON.stringify({
                          tier: "medium",
                          entityType: "person",
                          candidateAnswer: "Hoàng Xuân Vinh",
                          wrongGuesses: ["Bắn súng", "Trần Hiếu Ngân"],
                          confidence: 0.91,
                          shouldPass: false,
                        }),
                      },
                    ],
                  },
                },
              ],
            };
      return new Response(JSON.stringify(body), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }) as typeof fetch;

    const routeFetch: typeof fetch = async (_url, init) => {
      const payload = JSON.parse(String(init?.body ?? "{}"));
      return botIntelPost({ json: async () => payload } as unknown as NextRequest);
    };

    // Seat 0: Gemini returns "Em không biết" & wrongGuesses ["song thất lục bát", "Nguyễn Tiến Minh"]
    // Route MUST normalize excuse -> candidateAnswer: null, shouldPass: true, and filter out "song thất lục bát"!
    const res0 = await fetchBotIntelForSeat(reqSeat0, {
      fetchImpl: routeFetch,
      bypassWindowCheck: true,
    });
    assert.equal(res0.entityType, "person");
    assert.equal(res0.candidateAnswer, null);
    assert.equal(res0.shouldPass, true);
    assert.deepEqual(res0.wrongGuesses, ["Nguyễn Tiến Minh"]);

    // Seat 1 (different persona on same question): gets its own Gemini call & valid athlete
    const res1 = await fetchBotIntelForSeat(reqSeat1, {
      fetchImpl: routeFetch,
      bypassWindowCheck: true,
    });
    assert.equal(res1.entityType, "person");
    assert.equal(res1.candidateAnswer, "Hoàng Xuân Vinh");
    assert.equal(res1.shouldPass, false);
    assert.deepEqual(res1.wrongGuesses, ["Trần Hiếu Ngân"]);
    assert.equal(fetchCalls, 2);

    // Cache hit on repeat call for Seat 1
    const res1Cached = await fetchBotIntelForSeat(reqSeat1, {
      fetchImpl: routeFetch,
      bypassWindowCheck: true,
    });
    assert.equal(res1Cached.source, "cache");
    assert.equal(fetchCalls, 2);

    // Batch seats parallel call
    const batchOut = await fetchBotIntelBatchForSeats([reqSeat0, reqSeat1], {
      fetchImpl: routeFetch,
      bypassWindowCheck: true,
    });
    assert.equal(Object.keys(batchOut).length, 2);

    // Batch Mode A (/api/olympia/bot-intel/batch `{ requests }`) with mocked Gemini
    resetBotIntelClientForTest();
    const batchRouteFetch: typeof fetch = async (_url, init) => {
      const payload = JSON.parse(String(init?.body ?? "{}"));
      return botIntelBatchPost({ json: async () => payload } as unknown as NextRequest);
    };
    const batchEndpointOut = await fetchBotIntelBatchForSeats([reqSeat0, reqSeat1], {
      fetchImpl: batchRouteFetch,
      bypassWindowCheck: true,
      useBatchEndpoint: true,
    });
    assert.equal(Object.keys(batchEndpointOut).length, 2);
    assert.equal(batchEndpointOut[buildSeatIntelCacheKey(reqSeat0)]?.entityType, "person");
    assert.equal(batchEndpointOut[buildSeatIntelCacheKey(reqSeat1)]?.entityType, "person");
  } finally {
    globalThis.fetch = prevFetch;
    if (prevApiKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = prevApiKey;
  }

  // Offline / no_api_key deterministic fallback
  resetBotIntelClientForTest();
  const prevKey2 = process.env.GEMINI_API_KEY;
  try {
    delete process.env.GEMINI_API_KEY;
    const offlineRouteRes = await fetchBotIntelForSeat(
      {
        questionText: "Phân tích đồng thời quy luật cơ chế nhiệt động lực học kết hợp phương trình vi phân phức hợp trong bình kín?",
        round: "veDich",
        points: 40,
        seatId: 0,
        persona: { tier: "tap_su", playstyle: "toan_dien", knowledge: 35, boldness: 25, composure: 35 },
      },
      {
        fetchImpl: async (_u, init) =>
          botIntelPost({ json: async () => JSON.parse(String(init?.body ?? "{}")) } as unknown as NextRequest),
        bypassWindowCheck: true,
      }
    );
    assert.equal(offlineRouteRes.source, "local_fallback");
    assert.equal(offlineRouteRes.shouldPass, true);
    assert.equal(offlineRouteRes.candidateAnswer, null);
  } finally {
    if (prevKey2 === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = prevKey2;
  }

  // Natural hesitation/pass & clean buzzer abstention (NO "Nguyên lý cơ bản" hallucination buzz)
  const blindPassTyped = planBlindTypedContestantAnswer({
    ctx: {
      questionText: "Khái niệm trừu tượng hiếm gặp trong triết học cổ đại là gì?",
      round: "tangToc",
      seatId: 2,
      persona: { tier: "tuan", playstyle: "toan_dien", knowledge: 55, boldness: 45, composure: 52 },
    },
    timerMs: 20000,
    aiResult: { entityType: "general", candidateAnswer: null, wrongGuesses: [], confidence: 0.15, shouldPass: true },
  });
  assert.equal(blindPassTyped.shouldSubmit, false);
  assert.equal(blindPassTyped.shouldPass, true);

  const blindAbstainBuzz = planBlindBuzzDecision({
    ctx: {
      questionText: "Cơ chế tương tác lượng tử phi tuyến bậc cao nào được đề cập?",
      round: "veDich",
      points: 30,
      seatId: 1,
      persona: { tier: "thang", playstyle: "cau_kho", knowledge: 72, boldness: 62, composure: 70 },
    },
    maxWindowMs: 4500,
    isSteal: true,
    aiResult: { entityType: "general", candidateAnswer: null, wrongGuesses: [], confidence: 0.2, shouldPass: true },
  });
  assert.equal(blindAbstainBuzz.shouldBuzz, false);
  assert.equal(blindAbstainBuzz.spokenAnswer, "");

  // Legacy planBotBuzzDecision also abstains cleanly without generic "Nguyên lý cơ bản" jargon when uncertain
  const ckn = createBotProfile(0, "chung_ket_nam", true, "but_pha");
  const cknMental = evaluateBotMentalState(ckn, createInitialMentalState(), {
    round: "veDich",
    isStealAttempt: true,
    seatScore: 150,
    leaderScore: 170,
  });
  const legacyAbstain = planBotBuzzDecision({
    profile: { ...ckn, knowledge: 20 },
    mentalEval: cknMental,
    correctAnswer: "Hiệu ứng Josephson",
    questionText: "Cơ chế tương tác lượng tử phi tuyến bậc cao nào xảy ra ở tiếp giáp siêu dẫn?",
    domain: "ly_hoa",
    maxWindowMs: 4500,
    isSteal: true,
    aiShouldPass: true,
    rng: () => 0.99,
  });
  assert.equal(legacyAbstain.shouldBuzz, false);
  assert.equal(legacyAbstain.spokenAnswer, "");

  // decideBlindContestantResponse emits natural Vietnamese hesitation/pass when uncertain
  const oralPass = decideBlindContestantResponse(
    {
      questionText: "Khái niệm trừu tượng nào trong triết học hiện đại nói về sự tha hóa?",
      round: "veDich",
      points: 30,
      seatId: 0,
      persona: { tier: "tuan", playstyle: "toan_dien", knowledge: 55, boldness: 45, composure: 52 },
    },
    { entityType: "general", candidateAnswer: null, wrongGuesses: [], confidence: 0.2, shouldPass: true },
    { veDichOwnerMode: true, rng: () => 0.2 }
  );
  assert.equal(oralPass.shouldPass, true);
  assert.equal(oralPass.shouldSubmit, false);
  assert.match(oralPass.spokenText, /chưa nhớ|không chắc|chưa rõ|bỏ qua/i);
});
