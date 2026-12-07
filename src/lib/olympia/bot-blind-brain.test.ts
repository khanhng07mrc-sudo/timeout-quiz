import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  buildBotMemoryPerception,
  buildSeatSystemInstruction,
  computeBotReadingDelayMs,
  getSeatAcademicProfile,
  isOpenEndedExplanationQuestion,
  resolveBotLlmTiering,
} from "./bot-cognitive-tiering";
import {
  createBotProfile,
  createInitialMentalState,
  evaluateBotMentalState,
  planBlindBotBuzzDecision,
} from "./bot-engine";
import { fastPathJudgeAnswer, inferMatchTierFromBotTiers } from "./judge-client";

test("Static Zero-Leak Guard: useOlympiaSandboxBots NEVER uses generateNaturalCorrectAnswer or legacy cur.a planBotBuzzDecision", () => {
  const hookPath = path.resolve(
    process.cwd(),
    "src/components/olympia/useOlympiaSandboxBots.ts"
  );
  const src = fs.readFileSync(hookPath, "utf8");
  assert.equal(
    src.includes("generateNaturalCorrectAnswer"),
    false,
    "useOlympiaSandboxBots.ts must NEVER import or call generateNaturalCorrectAnswer (zero cur.a peeking)"
  );
  assert.equal(
    /\bplanBotBuzzDecision\s*\(/.test(src),
    false,
    "useOlympiaSandboxBots.ts must use planBlindBotBuzzDecision (zero cur.a peeking), not legacy planBotBuzzDecision"
  );
  assert.ok(
    src.includes("planBlindBotBuzzDecision("),
    "useOlympiaSandboxBots.ts must invoke planBlindBotBuzzDecision"
  );
  assert.ok(
    src.includes("judgeContestantAnswer("),
    "useOlympiaSandboxBots.ts must delegate grading to isolated judgeContestantAnswer"
  );
});

test("Full-Screen Reading Speed scales with wordCount, speed/playstyle & emotion, with natural O22 skimming rush", () => {
  const shortQ = "Thủ đô của nước Pháp là thành phố nào?";
  const longQ =
    "Trong lịch sử phong kiến Việt Nam thế kỷ XV, sau khi đánh tan quân Minh xâm lược vào năm 1427 và lên ngôi hoàng đế năm 1428, vị vua nào đã đặt quốc hiệu nước ta là Đại Việt và cho ban hành bộ luật Hồng Đức sau này?";

  const shortRead = computeBotReadingDelayMs({
    questionText: shortQ,
    speed: 65,
    boldness: 55,
    composure: 60,
    playstyle: "toan_dien",
    mood: "calm",
    isO22: true,
    rng: () => 0.5,
  });
  const longRead = computeBotReadingDelayMs({
    questionText: longQ,
    speed: 65,
    boldness: 55,
    composure: 60,
    playstyle: "toan_dien",
    mood: "calm",
    isO22: true,
    rng: () => 0.5,
  });
  assert.ok(
    longRead.readingMs > shortRead.readingMs,
    `Longer question (${longRead.readingMs}ms) must take longer to read on screen than short question (${shortRead.readingMs}ms)`
  );

  const hypedFast = computeBotReadingDelayMs({
    questionText: longQ,
    speed: 92,
    boldness: 88,
    composure: 35,
    playstyle: "toc_do",
    mood: "hyped",
    isO22: true,
    rng: () => 0.5,
  });
  const nervousSlow = computeBotReadingDelayMs({
    questionText: longQ,
    speed: 55,
    boldness: 40,
    composure: 35,
    playstyle: "cau_kho",
    mood: "nervous",
    isO22: true,
    rng: () => 0.5,
  });
  assert.ok(
    hypedFast.readingMs < nervousSlow.readingMs,
    "Hyped fast reader must finish scanning faster than nervous slower reader"
  );
  assert.equal(
    hypedFast.isSkimmingRush,
    true,
    "Hyped bold low-composure speedster in O22 must trigger isSkimmingRush"
  );
});

test("Bounded Academic Brain preserves 100% question ending (no prefix truncation) and applies tier/domain/emotion memory fuzziness", () => {
  const q =
    "Năm 1945, nhà vật lý Enrico Fermi cùng các cộng sự tại phòng thí nghiệm Los Alamos đã tham gia dự án Manhattan ở quốc gia nào?";

  const tapSu = buildBotMemoryPerception({
    questionText: q,
    botLevel: 0.35,
    tier: "tap_su",
    seatId: 1,
    domain: "ly",
    playstyle: "truc_quan",
    mood: "nervous",
    seedKey: "test-tap-su",
  });
  assert.ok(
    tapSu.perceivedText.endsWith("quốc gia nào?"),
    "Perceived question must ALWAYS keep full ending (never truncate the question on screen)"
  );
  assert.ok(tapSu.maskedCount >= 1, "Tập sự weak/nervous bot should experience selective memory blur");

  const ckNam = buildBotMemoryPerception({
    questionText: q,
    botLevel: 0.92,
    tier: "chung_ket_nam",
    seatId: 0,
    domain: "ly",
    playstyle: "cau_kho",
    mood: "clutch",
    seedKey: "test-ckn",
  });
  assert.equal(ckNam.maskedCount, 0, "Chung kết Năm in clutch mode must retain 100% crisp question");
  assert.equal(ckNam.perceivedText, q);

  const profile0 = getSeatAcademicProfile(0, "cau_kho");
  const profile1 = getSeatAcademicProfile(1, "truc_quan");
  assert.notDeepEqual(
    profile0.strongDomains,
    profile1.strongDomains,
    "Different seats/playstyles should have distinct academic strong/weak domains"
  );

  const instr = buildSeatSystemInstruction({
    seatId: 1,
    tier: "tuan",
    playstyle: "truc_quan",
    knowledge: 58,
    mood: "nervous",
    isWeakDomain: true,
    isStrongDomain: false,
    isSkimmingRush: true,
  });
  assert.ok(instr.includes("tư duy logic đa tầng"));
  assert.ok(instr.includes("MẢNG SỞ ĐOẢN"));
  assert.ok(instr.includes("ĐỌC LƯỚT RẤT NHANH"));
});

test("Emotion-Reactive LLM Tiering & Open-Ended Explanation detection", () => {
  const calmCfg = resolveBotLlmTiering(0.65, "medium", { tier: "tuan", mood: "calm" });
  const nervousCfg = resolveBotLlmTiering(0.65, "medium", { tier: "tuan", mood: "nervous" });
  const clutchCfg = resolveBotLlmTiering(0.65, "medium", { tier: "tuan", mood: "clutch" });

  assert.ok(nervousCfg.temperature > calmCfg.temperature + 0.25, "Nervous mood must bump temperature by ~+0.30");
  assert.ok(nervousCfg.thinkingBudget < calmCfg.thinkingBudget, "Nervous mood must narrow working-memory thinkingBudget");
  assert.ok(clutchCfg.temperature < calmCfg.temperature, "Clutch mood must lower temperature for focus");

  assert.equal(
    isOpenEndedExplanationQuestion("Tại sao bầu trời vào ban ngày thường có màu xanh lam?", "veDich"),
    true
  );
  assert.equal(
    isOpenEndedExplanationQuestion("Tại sao bầu trời có màu xanh?", "vcnv"),
    false,
    "VCNV horizontal rows are always short keywords, never long explanations"
  );
  assert.equal(
    isOpenEndedExplanationQuestion("Sông nào dài nhất thế giới?", "khoiDong"),
    false
  );
});

test("planBlindBotBuzzDecision operates with ZERO correctAnswer and supports multi-layer subjective buzzing", () => {
  const boldBot = createBotProfile(0, "tuan", true);
  boldBot.boldness = 90;
  boldBot.speed = 88;
  boldBot.composure = 38;
  const hypedMental = evaluateBotMentalState(
    boldBot,
    { streak: 3, recentMissCount: 0, mood: "hyped", pressureLevel: 0.3 },
    { round: "khoiDong", seatScore: 40, leaderScore: 90 }
  );

  // Bold/hyped bot with a deduced distractor hypothesis can buzz in O22 without knowing cur.a!
  const boldBuzz = planBlindBotBuzzDecision({
    profile: boldBot,
    mentalEval: hypedMental,
    questionText: "Nguyên tố hóa học nào có ký hiệu là Fe?",
    domain: "ly_hoa",
    maxWindowMs: 2800,
    rulesetId: "O22",
    seatScore: 40,
    isOpponentDominating: true,
    aiCandidateAnswer: null,
    aiShouldPass: true,
    aiDistractors: ["Đồng", "Kẽm"],
    rng: () => 0.1,
  });
  assert.equal(boldBuzz.shouldBuzz, true, "Bold/hyped trailing bot should be able to buzz on its own deductive hypothesis in O22");
  assert.equal(boldBuzz.spokenAnswer, "Đồng");

  // Cautious bot with shouldPass=true & low boldness refrains from buzzing
  const cautiousBot = createBotProfile(2, "tuan", true);
  cautiousBot.boldness = 25;
  cautiousBot.composure = 82;
  const calmMental = evaluateBotMentalState(cautiousBot, createInitialMentalState(), {
    round: "khoiDong",
    seatScore: 80,
    leaderScore: 80,
  });
  const cautiousBuzz = planBlindBotBuzzDecision({
    profile: cautiousBot,
    mentalEval: calmMental,
    questionText: "Tác phẩm nào đạt giải Nobel Văn học năm 1954?",
    domain: "van_su",
    maxWindowMs: 2800,
    rulesetId: "O22",
    seatScore: 80,
    aiCandidateAnswer: null,
    aiShouldPass: true,
    aiDistractors: ["Ông già và biển cả"],
    rng: () => 0.5,
  });
  assert.equal(cautiousBuzz.shouldBuzz, false, "Cautious bot with shouldPass=true must not buzz blindly");

  // Tactical blocking in late Về Đích steal: leader (210đ) blocks rival (195đ) on a 20đ steal
  // even without knowing the answer (taking -10đ still stays 200đ > 195đ, preventing rival from reaching 215đ!)
  const blockerBot = createBotProfile(1, "quy", true);
  blockerBot.boldness = 65;
  const blockerMental = evaluateBotMentalState(blockerBot, createInitialMentalState(), {
    round: "veDich",
    seatScore: 210,
    leaderScore: 210,
  });
  const tacticalBlock = planBlindBotBuzzDecision({
    profile: blockerBot,
    mentalEval: blockerMental,
    questionText: "Tác giả của bức họa Đêm đầy sao là ai?",
    domain: "van_su",
    maxWindowMs: 4500,
    isSteal: true,
    questionPoints: 20,
    seatScore: 210,
    opponents: [{ seatId: 2, score: 195, eligibleToAnswer: true, knowledge: 78 }],
    lookahead: {
      round: "veDich",
      rulesetId: "O26",
      remainingSharedQuestions: 0,
      remainingTurnsAfterMe: 0,
      seatScore: 210,
      leaderScore: 210,
    },
    aiCandidateAnswer: null,
    aiShouldPass: true,
    aiDistractors: ["Claude Monet"],
    rng: () => 0.25,
  });
  assert.equal(
    tacticalBlock.shouldBuzz,
    true,
    "Leader should be able to tactically block a rival's +20pt steal overtake by risking -10pt even when unsure"
  );
  assert.equal(tacticalBlock.spokenAnswer, "Claude Monet");
});

test("Isolated AI Host Judge fast-path & match tier inference work accurately", () => {
  assert.equal(inferMatchTierFromBotTiers(["tap_su", "tuan"]), "tuan");
  assert.equal(inferMatchTierFromBotTiers(["tuan", "thang"]), "thang");
  assert.equal(inferMatchTierFromBotTiers(["thang", "quy"]), "quy");
  assert.equal(inferMatchTierFromBotTiers(["tuan", "chung_ket_nam"]), "chung_ket_nam");

  const exactRes = fastPathJudgeAnswer({
    questionText: "Thủ đô của Nhật Bản là gì?",
    officialAnswer: "Tokyo",
    contestantAnswer: "Tokyo",
    round: "khoiDong",
    matchTier: "tuan",
  });
  assert.equal(exactRes?.isCorrect, true);
  assert.equal(exactRes?.source, "fast_path");

  const skipRes = fastPathJudgeAnswer({
    questionText: "Thủ đô của Nhật Bản là gì?",
    officialAnswer: "Tokyo",
    contestantAnswer: "Bỏ qua ạ!",
    round: "khoiDong",
    matchTier: "tuan",
  });
  assert.equal(skipRes?.isCorrect, false);
  assert.equal(skipRes?.source, "fast_path");

  const paraphrasedRes = fastPathJudgeAnswer({
    questionText: "Tại sao bầu trời có màu xanh lam?",
    officialAnswer: "Do hiện tượng tán xạ Rayleigh của ánh sáng mặt trời trong khí quyển",
    contestantAnswer: "Vì ánh sáng bước sóng ngắn màu xanh bị các phân tử khí trong khí quyển tán xạ mạnh hơn",
    round: "veDich",
    matchTier: "quy",
  });
  assert.equal(
    paraphrasedRes,
    null,
    "Non-exact paraphrased Về Đích explanation must return null from fast-path to delegate to semantic AI Host Judge"
  );
});
