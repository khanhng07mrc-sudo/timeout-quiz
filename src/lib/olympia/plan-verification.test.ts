import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { MRC_FTU_QUESTION_SET } from "./preset-mrc-ftu";
import { markQuestionsUsedInSet, resetAllUsedInSet } from "./olympia-storage";
import { OlympiaGame } from "./engine";
import { computeTangTocAnswerTailSec, resolveTangTocDeckForRuleset } from "./tangtoc-video-pool";
import {
  buildBotMemoryPerception,
  computeBotReadingDelayMs,
  resolveBotLlmTiering,
} from "./bot-cognitive-tiering";
import { planNextAutoHostAction } from "./bot-autohost";
import { fastPathJudgeAnswer } from "./judge-client";
import { detectBankTaxonomyProfile } from "./domain-taxonomy";
import { resolveVideoPoolVisualClues } from "./media-perception";
import { loadServerMediaParts, resolveSafePublicMediaPath } from "./server-media-loader";
import { pickBalancedVeDichPackage } from "./ai-classifier";
import {
  chooseBotVeDichPackage,
  classifyQuestionDomain,
  classifyQuestionEntityType,
  createBotProfile,
  createInitialMentalState,
  evaluateBotMentalState,
  evaluateMatchLookahead,
  evaluateVcnvKeywordLengthMismatch,
  generateBlindContestantGuess,
  isBlindAnswerCorrect,
  planBlindBotBuzzDecision,
} from "./bot-engine";
import { evaluateVeDichCameraState } from "../../components/olympia/studio/useOlympiaCamera";

test("Part 2: MRC FTU preset bank covers 4 consecutive non-repeating matches (3 Weekly + 1 Monthly)", () => {
  let bankSet = resetAllUsedInSet(MRC_FTU_QUESTION_SET);
  const soloCount = Object.values(bankSet.khoiDong.solo).reduce((acc, arr) => acc + arr.length, 0);
  const kdTotal = soloCount + bankSet.khoiDong.shared.length;
  const vdTotal = Object.values(bankSet.veDich).reduce((acc, arr) => acc + arr.length, 0);

  assert.ok(kdTotal >= 360, `Expected >= 360 KD questions, got ${kdTotal}`);
  assert.equal(bankSet.vcnvSets?.length, 4, "Expected 4 complete VCNV sets");
  assert.equal(bankSet.tangToc.length, 16, "Expected 16 Tang Toc questions (4 matches x 4)");
  assert.ok(vdTotal >= 80, `Expected >= 80 Ve Dich questions, got ${vdTotal}`);
  assert.ok(bankSet.cauHoiPhu.length >= 12, `Expected >= 12 Cau Hoi Phu, got ${bankSet.cauHoiPhu.length}`);

  const seenVcnvKeywords = new Set<string>();
  const seenTangTocQ = new Set<string>();

  for (let matchIdx = 0; matchIdx < 4; matchIdx++) {
    const game = new OlympiaGame(
      `MRC_M${matchIdx + 1}`,
      {
        rulesetId: "O26",
        rounds: ["khoiDong", "vcnv", "tangToc", "veDich", "cauHoiPhu"],
        questionSet: bankSet,
      },
      1000
    );
    for (let i = 0; i < 4; i++) game.joinSeat(`TS${i + 1}`, `k${i}`);
    game.hostAction({ type: "game:start" }, 1100);
    game.hostAction({ type: "round:force", round: "vcnv" }, 1200);

    const usedInThisMatch: string[] = [];

    // 1. VCNV selection should rotate to a brand-new unused set each match
    const vcnv = game.state.vcnv!;
    assert.ok(!seenVcnvKeywords.has(vcnv.keyword), `VCNV keyword repeated on match ${matchIdx + 1}: ${vcnv.keyword}`);
    seenVcnvKeywords.add(vcnv.keyword);
    vcnv.rows.forEach((r) => usedInThisMatch.push(r.hint));

    // 2. Tang Toc selection should pick 4 brand-new unused questions each match
    const ttDeck = resolveTangTocDeckForRuleset(bankSet, "O26");
    assert.equal(ttDeck.length, 4);
    for (const q of ttDeck) {
      const key = (q.q ?? "").trim().toLowerCase();
      assert.ok(key && !seenTangTocQ.has(key), `Tang Toc question repeated on match ${matchIdx + 1}: ${q.q}`);
      seenTangTocQ.add(key);
      if (q.q) usedInThisMatch.push(q.q);
    }

    // Mark match questions as used before next match
    bankSet = markQuestionsUsedInSet(bankSet, usedInThisMatch, true);
  }

  assert.equal(seenVcnvKeywords.size, 4);
  assert.equal(seenTangTocQ.size, 16);
});

test("Part 3: computeTangTocAnswerTailSec strictly stays within [1.0, 3.0]s", () => {
  const samples = [
    computeTangTocAnswerTailSec(30, "AI"),
    computeTangTocAnswerTailSec(30, "Định vị thương hiệu"),
    computeTangTocAnswerTailSec(30, "Một đáp án rất dài hơn hai mươi tám ký tự trong chương trình Olympia"),
    computeTangTocAnswerTailSec(40, "Kaizen"),
    computeTangTocAnswerTailSec(40, "Kính thiên văn không gian James Webb (JWST)"),
  ];
  for (const tail of samples) {
    assert.ok(tail >= 1.0 && tail <= 3.0, `Expected answer tail in [1.0, 3.0]s, got ${tail}`);
  }
  assert.ok(
    computeTangTocAnswerTailSec(40, "Định vị thương hiệu") > computeTangTocAnswerTailSec(30, "Định vị thương hiệu"),
    "40s video should give slightly more answer reveal time than 30s for the same answer"
  );
});

test("Part 4: AI bot lookahead exposes ruleset min/max question points and adapts Ve Dich package tactics", () => {
  const profile = createBotProfile(0, "tuan");
  const standings = [
    { seatId: 0, score: 110, playedVeDich: false },
    { seatId: 1, score: 170, playedVeDich: true },
    { seatId: 2, score: 130, playedVeDich: true },
    { seatId: 3, score: 120, playedVeDich: true },
  ];

  const lookO14 = evaluateMatchLookahead(profile, {
    rulesetId: "O14",
    round: "veDich",
    seatId: 0,
    seatScore: 110,
    leaderScore: 170,
    standings,
    remainingTurnsAfterMe: 0,
  });

  const lookO26 = evaluateMatchLookahead(profile, {
    rulesetId: "O26",
    round: "veDich",
    seatId: 0,
    seatScore: 110,
    leaderScore: 170,
    standings,
    remainingTurnsAfterMe: 0,
  });

  assert.equal(lookO14.minQuestionPoints, 10);
  assert.equal(lookO14.maxQuestionPoints, 30);
  assert.equal(lookO14.minPackagePoints, 40);
  assert.equal(lookO14.maxPackagePoints, 80);

  assert.equal(lookO26.minQuestionPoints, 20);
  assert.equal(lookO26.maxQuestionPoints, 30);
  assert.equal(lookO26.minPackagePoints, 60);
  assert.equal(lookO26.maxPackagePoints, 90);

  const mentalEval = evaluateBotMentalState(profile, createInitialMentalState(), {
    seatScore: 110,
    leaderScore: 170,
    round: "veDich",
  });

  // Trailing by 60 points (>= minPackagePoints) -> should escalate to include 30pt questions
  const pkgO26 = chooseBotVeDichPackage({
    profile,
    mentalEval,
    rulesetId: "O26",
    seatScore: 110,
    leaderScore: 170,
    remainingTurnsAfterMe: 0,
    lookahead: {
      rulesetId: "O26",
      round: "veDich",
      seatId: 0,
      seatScore: 110,
      leaderScore: 170,
      standings,
      remainingTurnsAfterMe: 0,
    },
    rng: () => 0.5,
  });
  assert.equal(pkgO26.length, 3);
  assert.ok(pkgO26.includes(30), `Trailing bot on O26 should include 30pt questions, got ${pkgO26.join(",")}`);
});

test("Part 5: Ve Dich camera holds CAM 10 on noSteal and stays decisively on CAM 3 (MC) after verdict", () => {
  const baseVd = {
    phase: "result",
    onStage: true,
    turnIdx: 0,
    order: [0, 1, 2, 3],
    qIdx: 0,
    lastVerdict: "noSteal",
    lastVerdictAt: 1000,
    steal: null,
  } as any;

  // Right after 5s steal expires with no buzz (0.8s elapsed < 2.2s hold) -> must hold CAM 10 (all podiums), NOT CAM 2
  const noStealState = evaluateVeDichCameraState(
    baseVd,
    1800,
    1000,
    0,
    4,
    undefined,
    undefined,
    undefined,
    { isMcSpeaking: false }
  );
  assert.equal(noStealState.camAngle, 10, "noSteal must hold CAM 10 (all contestant podiums)");

  // Once 3.2s+ elapsed -> cuts decisively to MC CAM 3 and does NOT flicker back when isMcSpeaking is false
  const mcHoldState = evaluateVeDichCameraState(
    { ...baseVd, lastVerdict: "correct", lastVerdictAt: 1000 },
    5000,
    1000,
    0,
    4,
    undefined,
    undefined,
    undefined,
    { isMcSpeaking: false }
  );
  assert.equal(mcHoldState.camAngle, 3, "After verdict beat, camera must hold decisively on MC CAM 3 even if isMcSpeaking drops");
});

test("Part 6: Khoi Dong fast-reflex LLM tiering disables thinking & Ve Dich awaits per-seat blind intel", () => {
  const kdTuan = resolveBotLlmTiering(0.65, "medium", { tier: "tuan", mood: "calm", round: "khoiDong" });
  const kdCkn = resolveBotLlmTiering(0.95, "hard", { tier: "chung_ket_nam", mood: "clutch", round: "khoiDong" });
  const vdCkn = resolveBotLlmTiering(0.95, "hard", { tier: "chung_ket_nam", mood: "clutch", round: "veDich" });

  assert.equal(kdTuan.thinkingBudget, 0, "KD must use thinkingBudget=0 for fast reflex");
  assert.equal(kdTuan.allowThoughtScratchpad, false, "KD must skip scratchpad for low latency");
  assert.equal(kdCkn.thinkingBudget, 0, "Even CKN on KD must use thinkingBudget=0 to avoid 2-3s timeouts");
  assert.ok(vdCkn.thinkingBudget > 0, "Ve Dich CKN should retain deep reasoning budget");

  const botHookSrc = fs.readFileSync(
    path.join(process.cwd(), "src/components/olympia/useOlympiaSandboxBots.ts"),
    "utf8"
  );
  assert.ok(botHookSrc.includes("vd-prefetch:"), "Ve Dich must prefetch all seats as soon as question opens");
  assert.ok(
    botHookSrc.includes("fetchBotIntelForSeat({") && botHookSrc.includes("tier: ownerBot.tier"),
    "Ve Dich owner must await fetchBotIntelForSeat with ownerBot.tier"
  );
  assert.ok(
    botHookSrc.includes("missingStealers"),
    "Ve Dich stealers must await missing seat intel instead of reading null cache synchronously"
  );
});

test("Part 7: 4-match MRC Tang Toc provides 8 distinct 30s videos + 4 distinct 40s videos across O13-O21, O22-O25, and O26-O27", () => {
  // 1. O14 (O13-O21): 2 x 30s videos per match (Q2 & Q4) -> 8 distinct 30s videos across 4 matches
  let bankO14 = resetAllUsedInSet(MRC_FTU_QUESTION_SET);
  const o14Videos = new Set<string>();
  for (let m = 0; m < 4; m++) {
    const deck = resolveTangTocDeckForRuleset(bankO14, "O14");
    assert.equal(deck.length, 4);
    assert.equal(deck[1].type, "video", `O14 Match ${m + 1} Q2 must be 30s video`);
    assert.equal(deck[3].type, "video", `O14 Match ${m + 1} Q4 must be 30s video`);
    assert.equal(deck[1].duration, 30);
    assert.equal(deck[3].duration, 30);
    assert.ok(deck[1].media?.endsWith("_30s.mp4"), `O14 Q2 should use _30s.mp4, got ${deck[1].media}`);
    assert.ok(deck[3].media?.endsWith("_30s.mp4"), `O14 Q4 should use _30s.mp4, got ${deck[3].media}`);
    o14Videos.add(deck[1].videoPoolId!);
    o14Videos.add(deck[3].videoPoolId!);
    bankO14 = markQuestionsUsedInSet(bankO14, deck.map((q) => q.q || ""), true);
  }
  assert.equal(o14Videos.size, 8, "O13-O21 must have 8 distinct 30s videos across 4 matches");

  // 2. O24 (O22-O25): ONLY 1 video (Q4 = dedicated 40s video), Q3 remains 30s logic/calculation!
  let bankO24 = resetAllUsedInSet(MRC_FTU_QUESTION_SET);
  const o24Videos40 = new Set<string>();
  for (let m = 0; m < 4; m++) {
    const deck = resolveTangTocDeckForRuleset(bankO24, "O24");
    assert.notEqual(deck[2].type, "video", `O24 Match ${m + 1} Q3 must be Logic/Calculation (NOT video)`);
    assert.equal(deck[2].duration, 30);
    assert.equal(deck[3].type, "video", `O24 Match ${m + 1} Q4 must be 40s video`);
    assert.equal(deck[3].duration, 40);
    assert.ok(deck[3].media?.endsWith("_40s.mp4"), `O24 Q4 must strictly use _40s.mp4, got ${deck[3].media}`);
    o24Videos40.add(deck[3].videoPoolId!);
    bankO24 = markQuestionsUsedInSet(bankO24, deck.map((q) => q.q || ""), true);
  }
  assert.equal(o24Videos40.size, 4, "O22-O25 must have 4 distinct dedicated 40s videos at Q4");
  for (const id40 of o24Videos40) {
    assert.ok(!o14Videos.has(id40), `Dedicated 40s video ${id40} must not overlap with the 8 x 30s video topics`);
  }

  // 3. O26 (O26-O27): Q3 = Logic 30s, Q4 = 30s video (4 distinct 30s videos across 4 matches)
  let bankO26 = resetAllUsedInSet(MRC_FTU_QUESTION_SET);
  const o26Videos = new Set<string>();
  for (let m = 0; m < 4; m++) {
    const deck = resolveTangTocDeckForRuleset(bankO26, "O26");
    assert.notEqual(deck[2].type, "video", `O26 Match ${m + 1} Q3 must be Logic/Calculation`);
    assert.equal(deck[2].duration, 30);
    assert.equal(deck[3].type, "video");
    assert.equal(deck[3].duration, 30);
    assert.ok(deck[3].media?.endsWith("_30s.mp4"));
    o26Videos.add(deck[3].videoPoolId!);
    bankO26 = markQuestionsUsedInSet(bankO26, deck.map((q) => q.q || ""), true);
  }
  assert.equal(o26Videos.size, 4, "O26-O27 must have 4 distinct 30s videos at Q4");
});

test("Part 8: 4 VCNV sets diversify numeric/acronym rows without CNV hint leakage & pilot KD/VD media files exist", () => {
  const sets = MRC_FTU_QUESTION_SET.vcnvSets ?? [];
  assert.equal(sets.length, 4);
  const allRowAnswers = sets.flatMap((s) => s.rows.map((r) => r.answer));
  assert.ok(allRowAnswers.some((a) => /^\d+$/.test(a)), "VCNV sets must include numeric/calculation row answers");
  assert.ok(allRowAnswers.some((a) => /^[A-Z0-9]{2,4}$/.test(a)), "VCNV sets must include acronym/alphanumeric row answers");

  // Ensure row hints do not directly leak the CNV keyword itself
  for (const s of sets) {
    const kw = s.answer.trim().toLowerCase();
    for (const r of s.rows) {
      assert.ok(
        !r.hint.toLowerCase().includes(kw),
        `VCNV row hint should not leak CNV keyword "${s.answer}": ${r.hint}`
      );
    }
  }

  // Pilot image/audio questions in KD & VD should be low probability (< 8%) and all media files must exist on disk
  const kdAll = [
    ...Object.values(MRC_FTU_QUESTION_SET.khoiDong.solo).flat(),
    ...MRC_FTU_QUESTION_SET.khoiDong.shared,
  ];
  const kdMedia = kdAll.filter((q) => q.media);
  assert.ok(kdMedia.length >= 4 && kdMedia.length / kdAll.length < 0.08, `Expected subtle KD media ratio, got ${kdMedia.length}/${kdAll.length}`);

  const vdAll = Object.values(MRC_FTU_QUESTION_SET.veDich).flat();
  const vdPilotNonVideo = vdAll.filter((q) => q.media && q.mediaType !== "video");
  assert.ok(vdPilotNonVideo.length >= 2 && vdPilotNonVideo.length / vdAll.length < 0.08, `Expected subtle VD image/audio ratio, got ${vdPilotNonVideo.length}/${vdAll.length}`);

  for (const q of [...kdMedia, ...vdPilotNonVideo]) {
    const rel = String(q.media).replace(/^\/+/, "");
    const abs = path.join(process.cwd(), "public", rel);
    assert.ok(fs.existsSync(abs), `Missing pilot media file on disk: ${abs}`);
  }
});

test("Part 9: 8 MRC Ve Dich video questions (4 EN + 4 VI) end with Good luck!/Chúc các bạn thành công! & drive Auto-Host video lifecycle", () => {
  const vdAll = Object.values(MRC_FTU_QUESTION_SET.veDich).flat();
  const vdVideos = vdAll.filter((q) => q.mediaType === "video");
  assert.equal(vdVideos.length, 8, "Expected 8 MRC Ve Dich video questions (4 EN + 4 VI)");

  const enVideos = vdVideos.filter((q) => q.answerLanguage === "en");
  const viVideos = vdVideos.filter((q) => q.answerLanguage === "vi");
  assert.equal(enVideos.length, 4);
  assert.equal(viVideos.length, 4);

  for (const q of enVideos) {
    assert.equal(q.q, "Bạn hãy trả lời câu hỏi sau bằng tiếng Anh.");
    assert.ok(q.videoTranscript?.endsWith("Good luck!"), `EN video must end with 'Good luck!': ${q.media}`);
  }
  for (const q of viVideos) {
    assert.equal(q.q, "Bạn hãy trả lời câu hỏi sau của chương trình.");
    assert.ok(q.videoTranscript?.endsWith("Chúc các bạn thành công!"), `VI video must end with 'Chúc các bạn thành công!': ${q.media}`);
  }

  // Verify Auto-Host flow: thinking(not played) -> vd:playVideo -> thinking(open) -> vd:closeVideo -> thinking(playedOnce) -> vd:timer
  const sampleVideoQ = enVideos[0];
  const baseState = {
    stage: "playing",
    rulesetId: "O26",
    currentRound: "veDich",
    roundStatus: { khoiDong: "done", vcnv: "done", tangToc: "done", veDich: "active", cauHoiPhu: "pending" },
    seats: [{ id: 0, name: "TS1", score: 100, active: true, connected: true }],
    veDich: {
      order: [0],
      turnIdx: 0,
      phase: "thinking",
      onStage: true,
      qIdx: 0,
      packages: { 0: [{ points: 20, q: sampleVideoQ }] },
      current: { points: 20, q: sampleVideoQ },
      timer: { totalMs: 15000, remainingMs: 15000, startedAt: null },
      videoModal: { open: false, playing: false, playedOnce: false, autoClose: true, startedAt: null },
      steal: null,
      hopeStarUsed: [],
      hopeStarActive: false,
      deductedOnSteal: false,
      pointers: {},
      lastVerdict: null,
    },
  } as any;

  const botSeats = new Set([0]);
  const step1 = planNextAutoHostAction(baseState, botSeats, 1000);
  assert.equal(step1.step?.actionType, "vd:playVideo", "Auto-Host must play Ve Dich video first");

  const openState = {
    ...baseState,
    veDich: { ...baseState.veDich, videoModal: { open: true, playing: true, playedOnce: false, autoClose: true, startedAt: 2000 } },
  };
  const step2 = planNextAutoHostAction(openState, botSeats, 3000);
  assert.equal(step2.step?.actionType, "vd:closeVideo", "Auto-Host must wait & schedule safety vd:closeVideo while video plays");

  const closedState = {
    ...baseState,
    veDich: { ...baseState.veDich, videoModal: { open: false, playing: false, playedOnce: true, autoClose: true, startedAt: null } },
  };
  const step3 = planNextAutoHostAction(closedState, botSeats, 25000);
  assert.equal(step3.step?.actionType, "vd:timer", "After video closes, Auto-Host must start vd:timer");
});

test("Part 10: Answer judge handles category lead-ins, parens, thousand-separators, and semantic AI config", () => {
  assert.equal(isBlindAnswerCorrect("Xanh dương", "Màu xanh dương"), true, "Xanh dương must match Màu xanh dương");
  assert.equal(isBlindAnswerCorrect("Dạ đáp án là màu xanh dương ạ", "Xanh dương"), true);
  assert.equal(isBlindAnswerCorrect("Ag", "Bạc (Ag)"), true, "Parenthetical symbol Ag must match");
  assert.equal(isBlindAnswerCorrect("Oát", "Oát (W)"), true, "Without parenthetical unit must match");
  assert.equal(isBlindAnswerCorrect("Pareto", "Nguyên lý Pareto"), true, "Category prefix Nguyên lý must strip");
  assert.equal(isBlindAnswerCorrect("1000", "1.000"), true, "Thousand separators must normalize");
  assert.equal(isBlindAnswerCorrect("Nguyễn Huệ", "Quang Trung"), false, "Historical alias requires semantic judge (not blindly matched by string)");

  const fp = fastPathJudgeAnswer({
    questionText: "Màu sắc nào được ưu tiên nhất?",
    officialAnswer: "Màu xanh dương",
    contestantAnswer: "Xanh dương",
    matchTier: "tuan",
  });
  assert.equal(fp?.isCorrect, true);
  assert.equal(fp?.source, "fast_path");

  const judgeRouteSrc = fs.readFileSync(
    path.join(process.cwd(), "src/app/api/olympia/judge-answer/route.ts"),
    "utf8"
  );
  assert.ok(judgeRouteSrc.includes("thinkingBudget: 0"), "judge-answer must disable Gemini 2.5 thinking budget for sub-second grading");
  assert.ok(judgeRouteSrc.includes("Nguyễn Huệ"), "judge-answer prompt must explicitly cover valid historical aliases like Nguyễn Huệ / Quang Trung");
});

test("Part 11: Unified per-bank Taxonomy Profiles preserve specialized domains without Lĩnh vực khác collapse", () => {
  const mrcProfile = detectBankTaxonomyProfile(MRC_FTU_QUESTION_SET);
  assert.equal(mrcProfile.id, "mrc_ftu");
  assert.equal(mrcProfile.preserveCustomLabels, true);

  const allMrcKd = [
    ...Object.values(MRC_FTU_QUESTION_SET.khoiDong.solo).flat(),
    ...MRC_FTU_QUESTION_SET.khoiDong.shared,
  ];
  const fallbackCount = allMrcKd.filter((q) => q.subject === "Lĩnh vực khác").length;
  assert.equal(fallbackCount, 0, `MRC FTU Khởi Động must preserve specialized labels (0 'Lĩnh vực khác'), got ${fallbackCount}`);
  assert.equal(classifyQuestionDomain("Thống kê", "Tính trung vị mẫu"), "toan_tin");
  assert.equal(classifyQuestionDomain("Marketing", "4P gồm những yếu tố nào?"), "hieu_biet_chung");
});

test("Part 12: Sandbox socket listener updates full timer state, tuan perception is crisp, and VCNV wrong count is swiftly rejected", () => {
  const sandboxPageSrc = fs.readFileSync(
    path.join(process.cwd(), "src/app/admin/sandbox/page.tsx"),
    "utf8"
  );
  assert.ok(
    !sandboxPageSrc.includes("prev.stage === s.stage &&\n          prev.currentRound === s.currentRound"),
    "sock.on('state') must not short-circuit and drop nested kd.timer/qIdx updates"
  );

  const tuanPerception = buildBotMemoryPerception({
    questionText: "Năm 1995, Philip Kotler xuất bản cuốn sách kinh điển nào về Quản trị Marketing?",
    botLevel: 0.62,
    tier: "tuan",
    seatId: 0,
    domain: "hieu_biet_chung",
    playstyle: "san_toc_do",
    mood: "calm",
    seedKey: "test-tuan-calm",
  });
  assert.equal(tuanPerception.maskedCount, 0, "Calm Tuần bot must receive full unmasked question text");

  const checkLetters = evaluateVcnvKeywordLengthMismatch("Kinh tế", "Thị trường", 9);
  assert.equal(checkLetters.isMismatch, true);
  assert.equal(checkLetters.unitLabel, "chữ cái");
  assert.equal(checkLetters.spokenLength, 6);
  assert.equal(checkLetters.expectedLength, 9);

  const checkDigits = evaluateVcnvKeywordLengthMismatch("1945", "30041975", 8);
  assert.equal(checkDigits.isMismatch, true);
  assert.equal(checkDigits.unitLabel, "chữ số");

  const botsHookSrc = fs.readFileSync(
    path.join(process.cwd(), "src/components/olympia/useOlympiaSandboxBots.ts"),
    "utf8"
  );
  assert.ok(botsHookSrc.includes("đã đếm tổng số ${lenCheck.unitLabel} chưa ạ?"));
  assert.ok(botsHookSrc.includes("À chết, em sai rồi!"));
  assert.ok(botsHookSrc.includes("Rất tiếc, từ khoá của em không chính xác."));
});

test("Part 13: Answer-Blind Multimodal Video/Image/Audio perception excludes answers and blocks fake 'Hình 1 / Phương án A'", () => {
  const midSnap = resolveVideoPoolVisualClues("ttv_sample_alan_turing", 0.5);
  const lateSnap = resolveVideoPoolVisualClues("ttv_sample_alan_turing", 0.85);
  assert.ok(midSnap && lateSnap);
  assert.ok(lateSnap.revealedCount > midSnap.revealedCount, "85% checkpoint must reveal strictly more beats than 50% checkpoint");
  const joinedMid = midSnap.visualClueTexts.join(" ");
  assert.ok(!joinedMid.includes("Alan Turing"), "Visual beats MUST NOT leak official answer 'Alan Turing'");

  // Server media loader: resolves local PNG/MP3 cleanly and blocks path traversal
  assert.equal(resolveSafePublicMediaPath("/../../etc/passwd"), null);
  const imgParts = loadServerMediaParts({ mediaUrl: "/olympia/tangtoc_v2/mrc_m1.png" });
  assert.equal(imgParts.length, 1);
  assert.ok("inlineData" in imgParts[0] && imgParts[0].inlineData.mimeType === "image/png");

  const audioParts = loadServerMediaParts({ mediaUrl: "/olympia/presets/mrc_ftu/audio/kd_audio_morse_sos.mp3" });
  assert.equal(audioParts.length, 1);
  assert.ok("inlineData" in audioParts[0] && audioParts[0].inlineData.mimeType === "audio/mpeg");

  // Fake fallback "Hình 1" / "Phương án A" must NEVER appear for open-ended Tăng Tốc visual concepts
  for (let i = 0; i < 8; i++) {
    const fallbackGuess = generateBlindContestantGuess({
      domain: "hieu_biet_chung",
      mode: "tangToc",
      questionText: "Đây là khái niệm chiến lược marketing nào? Theo dõi chuỗi dữ kiện và mô hình minh họa để đưa ra tên gọi chính xác.",
      forceConcreteGuess: true,
    });
    assert.ok(
      !/^(?:Hình|Phương án)\s*[A-D1-4]$/i.test(fallbackGuess),
      `Must never output fake placeholder '${fallbackGuess}'`
    );
  }
});

test("Part 14: Interrogative entity classification avoids % hijack, bots read faster, and Display/PlayerPad enlarge question images", () => {
  const entityR2 = classifyQuestionEntityType(
    "Trong phân tích hồi quy tuyến tính, hệ số xác định R-squared phản ánh tỷ lệ phần trăm biến thiên của biến nào được giải thích bởi mô hình?",
    "Thống kê"
  );
  assert.equal(entityR2, "general", "Question asking 'của biến nào' must classify as 'general' concept, NEVER 'percent' or 'number'");

  const entityActualPct = classifyQuestionEntityType("Tỷ lệ thất nghiệp năm 2024 là bao nhiêu phần trăm?");
  assert.equal(entityActualPct, "percent");

  const readSpeed = computeBotReadingDelayMs({
    questionText:
      "Trong phân tích hồi quy tuyến tính, hệ số xác định R-squared phản ánh tỷ lệ phần trăm biến thiên của biến nào được giải thích bởi mô hình?",
    speed: 55,
    boldness: 50,
    composure: 55,
    playstyle: "truc_quan",
    mood: "calm",
  });
  assert.ok(readSpeed.readingWps >= 11, `Expected competitive reading speed >= 11 wps, got ${readSpeed.readingWps}`);
  assert.ok(readSpeed.readingMs <= 2400, `Expected capped reading latency <= 2400ms, got ${readSpeed.readingMs}`);

  const displaySrc = fs.readFileSync(
    path.join(process.cwd(), "src/components/olympia/DisplayScreen.tsx"),
    "utf8"
  );
  assert.ok(displaySrc.includes("broadcast-stage-question-image"), "DisplayScreen must show prominent stage image card for static image questions");

  const padSrc = fs.readFileSync(
    path.join(process.cwd(), "src/components/olympia/PlayerPad.tsx"),
    "utf8"
  );
  assert.ok(padSrc.includes("max-h-[clamp(170px,36vh,250px)]"), "PlayerPad Sandbox must enlarge question image for legibility");

  const vtvGraphicsSrc = fs.readFileSync(
    path.join(process.cwd(), "src/components/olympia/Vtv3BroadcastGraphics.tsx"),
    "utf8"
  );
  assert.ok(
    vtvGraphicsSrc.includes("preferWebmFirst") && vtvGraphicsSrc.includes("playStartedRef"),
    "BroadcastRoundIntroOverlay must freeze URLs per bannerSeq and guard duplicate play triggers"
  );
});

test("Part 15: Về Đích video never cuts off at 750ms, syncs unmuted cleanly, draws higher video rate, and bots spam steal buzzes quickly", () => {
  const botsHookSrc = fs.readFileSync(
    path.join(process.cwd(), "src/components/olympia/useOlympiaSandboxBots.ts"),
    "utf8"
  );
  assert.ok(
    botsHookSrc.includes('step.actionType !== "vd:closeVideo"') &&
      botsHookSrc.includes("OLYMPIA_VD_VIDEO_ENDED") &&
      botsHookSrc.includes("vd-pre-steal-buzz:"),
    "useOlympiaSandboxBots must NOT clamp vd:closeVideo to 750ms, must listen to OLYMPIA_VD_VIDEO_ENDED, and must start steal spam pre-unlock"
  );

  const vdVideoState = {
    stage: "playing",
    rulesetId: "O26",
    currentRound: "veDich",
    roundStatus: { khoiDong: "done", vcnv: "done", tangToc: "done", veDich: "active", cauHoiPhu: "pending" },
    seats: [{ id: 0, name: "TS1", score: 100, active: true, connected: true }],
    veDich: {
      order: [0],
      turnIdx: 0,
      phase: "thinking",
      onStage: true,
      qIdx: 0,
      packages: { 0: [{ points: 20, q: { q: "Video Q", a: "MT", media: "/v.mp4", mediaType: "video", videoDurationSec: 29 } }] },
      current: { points: 20, q: { q: "Video Q", a: "MT", media: "/v.mp4", mediaType: "video", videoDurationSec: 29 } },
      timer: { totalMs: 15000, remainingMs: 15000, startedAt: null },
      videoModal: { open: true, playing: true, playedOnce: false, autoClose: true, startedAt: 2000 },
      steal: null,
      hopeStarUsed: [],
      hopeStarActive: false,
      deductedOnSteal: false,
      pointers: {},
      lastVerdict: null,
    },
  } as any;
  const closeStep = planNextAutoHostAction(vdVideoState, new Set([0]), 3000);
  assert.equal(closeStep.step?.actionType, "vd:closeVideo");
  assert.ok(
    (closeStep.step?.minDelayMs ?? 0) >= 31000,
    `vd:closeVideo must enforce minDelayMs >= videoDuration + 2.5s (got ${closeStep.step?.minDelayMs})`
  );

  // Pick 4 turns with 20/30 packages on MRC FTU -> verify video questions are prioritized >= 1 per turn
  const used = new Set<string>();
  let totalVideosDrawn = 0;
  for (let t = 0; t < 4; t++) {
    const pkg = pickBalancedVeDichPackage(MRC_FTU_QUESTION_SET.veDich, [20, 20, 30], used, t, () => 0.42);
    if (pkg.some((item) => item.q.mediaType === "video")) totalVideosDrawn += 1;
  }
  assert.ok(totalVideosDrawn >= 4, `Expected >= 4 Về Đích turns with a video question in 1 MRC match, got ${totalVideosDrawn}`);

  // Fast Về Đích steal reflex: must buzz within 60..400ms (no re-reading readingMs delay)
  const p = createBotProfile(1, "tuan", true, "toan_dien");
  const m = evaluateBotMentalState(p, createInitialMentalState(), { round: "veDich", seatScore: 100, leaderScore: 120, isStealAttempt: true });
  const stealBuzz = planBlindBotBuzzDecision({
    profile: p,
    mentalEval: m,
    questionText: "Trong phân tích hồi quy tuyến tính, hệ số xác định R-squared phản ánh tỷ lệ phần trăm biến thiên của biến nào được giải thích bởi mô hình?",
    domain: "hieu_biet_chung",
    maxWindowMs: 4500,
    isSteal: true,
    questionPoints: 20,
    aiCandidateAnswer: "Biến phụ thuộc",
    aiConfidence: 0.78,
    rng: () => 0.5,
  });
  assert.equal(stealBuzz.shouldBuzz, true);
  assert.ok(stealBuzz.delayMs < 400, `Về Đích steal buzzer must be fast (< 400ms), got ${stealBuzz.delayMs}ms`);

  const uiSrc = fs.readFileSync(path.join(process.cwd(), "src/components/olympia/ui.tsx"), "utf8");
  assert.ok(uiSrc.includes("muted = false"), "MediaView must default to unmuted outside Tăng Tốc");
  const padSrc = fs.readFileSync(path.join(process.cwd(), "src/components/olympia/PlayerPad.tsx"), "utf8");
  assert.ok(padSrc.includes("VeDichSyncedVideoPanel") && padSrc.includes("SyncedQuestionVideo"));
  const displaySrc = fs.readFileSync(path.join(process.cwd(), "src/components/olympia/DisplayScreen.tsx"), "utf8");
  assert.ok(displaySrc.includes("muted={isMuted}") && displaySrc.includes("OLYMPIA_VD_VIDEO_ENDED"));
});

test("Part 16: Câu Hỏi Phụ fast buzz, >5.5s answer timeout yield, AI decision & fixed-cut deep camera", async () => {
  const { OlympiaGame } = await import("./engine");
  const { SAMPLE_QUESTION_SET } = await import("./sample-questions");
  const { getChpGroupCameraPreset, isRoundPostIntroStandby } = await import("../../components/olympia/studio/CameraController");

  // 1. Engine fast buzzHoldUntil (<= 600ms) + buzzedAt tracking + chp:wrong yield
  const g = new OlympiaGame("CHP16", {
    rulesetId: "O26",
    rounds: ["khoiDong", "vcnv", "tangToc", "veDich"],
    seatCount: 4,
    questionSet: SAMPLE_QUESTION_SET,
    teams: [{ name: "An" }, { name: "Bình" }, { name: "Chi" }, { name: "Dũng" }],
  });
  g.hostAction({ type: "game:start" }, 100);
  g.hostAction({ type: "score:set", seat: 1, score: 210 }, 150);
  g.hostAction({ type: "score:set", seat: 2, score: 210 }, 160);
  g.hostAction({ type: "round:force", round: "cauHoiPhu" }, 200);
  g.hostAction({ type: "chp:selectSeats", seats: [1, 2] }, 300);
  g.hostAction({ type: "chp:openNext" }, 400);
  g.hostAction({ type: "chp:timer" }, 500);

  const buzzOk = g.playerBuzz(1, 1000);
  assert.equal(buzzOk.ok, true);
  assert.equal(g.state.cauHoiPhu?.buzzedAt, 1000);
  assert.ok(
    (g.state.cauHoiPhu?.buzzHoldUntil ?? 9999) <= 1600,
    `CHP buzzHoldUntil must be crisp <= 600ms, got ${(g.state.cauHoiPhu?.buzzHoldUntil ?? 0) - 1000}ms`
  );

  // Auto-Host plans 5.6s human answer timeout -> chp:wrong yield!
  const ahTimeout = planNextAutoHostAction(g.state, new Set([0, 2, 3]), 2000);
  assert.equal(ahTimeout.step?.actionType, "chp:wrong");
  assert.ok(ahTimeout.step?.key.startsWith("ah:chp:answerTimeout:"));
  assert.ok((ahTimeout.step?.delayMs ?? 0) <= 5000 && (ahTimeout.step?.delayMs ?? 0) >= 4000);

  // Execute timeout wrong -> yields to remaining tied seat 2 with >= 2500ms timer
  g.hostAction({ type: "chp:wrong", reason: "timeout" }, 6600);
  assert.equal(g.state.cauHoiPhu?.phase, "question");
  assert.equal(g.state.cauHoiPhu?.buzzOpen, true);
  assert.equal(g.state.cauHoiPhu?.buzzedAt, undefined);
  assert.ok((g.state.cauHoiPhu?.timer?.remainingMs ?? 0) >= 2500);

  // Remaining seat buzzes & times out too -> enters result & Auto-Host advances to Q2!
  assert.equal(g.playerBuzz(2, 7000).ok, true);
  g.hostAction({ type: "chp:wrong", reason: "timeout" }, 12600);
  assert.equal(g.state.cauHoiPhu?.phase, "result");
  const ahNext = planNextAutoHostAction(g.state, new Set([0, 2, 3]), 12700);
  assert.equal(ahNext.step?.actionType, "chp:openNext");

  // 2. Fast CHP bot reflex
  const botP = createBotProfile(2, "tuan", true, "toan_dien");
  const botM = evaluateBotMentalState(botP, createInitialMentalState(), {
    round: "cauHoiPhu",
    seatScore: 210,
    leaderScore: 210,
    isCauHoiPhu: true,
  });
  const chpDecision = planBlindBotBuzzDecision({
    profile: botP,
    mentalEval: botM,
    questionText: "Triều đại phong kiến nào tồn tại lâu dài nhất trong lịch sử Việt Nam?",
    domain: "van_su",
    maxWindowMs: 5000,
    isCauHoiPhu: true,
    aiCandidateAnswer: "Nhà Hậu Lê",
    aiConfidence: 0.85,
    rng: () => 0.4,
  });
  assert.equal(chpDecision.shouldBuzz, true);
  assert.ok(chpDecision.delayMs < 400, `Expected fast CHP buzz < 400ms, got ${chpDecision.delayMs}ms`);

  // 3. No MC rotation standby on cauHoiPhu + tight zoomed group camera clipping unused podiums
  assert.equal(isRoundPostIntroStandby(g.state, 250), false, "CHP must NEVER activate post-intro MC rotation standby");
  const chpCam2of4 = getChpGroupCameraPreset([1, 2], 4);
  assert.ok((chpCam2of4.fov ?? 99) <= 32, `Expected tight zoomed FOV <= 32 for 2/4 CHP podiums, got ${chpCam2of4.fov}`);
  const camHookSrc = fs.readFileSync(path.join(process.cwd(), "src/components/olympia/studio/useOlympiaCamera.ts"), "utf8");
  assert.ok(camHookSrc.includes('round !== "cauHoiPhu"'), "useOlympiaCamera must exclude cauHoiPhu from roundIntroDoneAt MC sweep");
});

test("Part 17: Câu Hỏi Phụ Draw-Lots (Bốc thăm sau 3 câu O26) shared state, redaction, buzz order & reveal", async () => {
  const { OlympiaGame } = await import("./engine");
  const { SAMPLE_QUESTION_SET } = await import("./sample-questions");

  const g = new OlympiaGame("CHP_DRAW17", {
    rulesetId: "O26",
    rounds: ["khoiDong", "vcnv", "tangToc", "veDich"],
    seatCount: 4,
    questionSet: SAMPLE_QUESTION_SET,
    teams: [{ name: "An" }, { name: "Bình" }, { name: "Chi" }, { name: "Dũng" }],
  });
  g.hostAction({ type: "game:start" }, 100);
  g.hostAction({ type: "score:set", seat: 0, score: 220 }, 120);
  g.hostAction({ type: "score:set", seat: 1, score: 220 }, 130);
  g.hostAction({ type: "score:set", seat: 2, score: 220 }, 140);
  g.hostAction({ type: "round:force", round: "cauHoiPhu" }, 200);
  g.hostAction({ type: "chp:selectSeats", seats: [0, 1, 2] }, 300);

  // Run through 3 CHP questions with nobody answering
  for (let i = 0; i < 3; i++) {
    assert.equal(g.hostAction({ type: "chp:openNext" }, 1000 + i * 20000).ok, true);
    assert.equal(g.hostAction({ type: "chp:timer" }, 1200 + i * 20000).ok, true);
    assert.equal(g.playerBuzz(0, 1500 + i * 20000).ok, true);
    assert.equal(g.hostAction({ type: "chp:wrong" }, 2000 + i * 20000).ok, true);
    assert.equal(g.playerBuzz(1, 2500 + i * 20000).ok, true);
    assert.equal(g.hostAction({ type: "chp:wrong" }, 3000 + i * 20000).ok, true);
    assert.equal(g.playerBuzz(2, 3500 + i * 20000).ok, true);
    assert.equal(g.hostAction({ type: "chp:wrong" }, 4000 + i * 20000).ok, true);
    assert.equal(g.state.cauHoiPhu?.phase, "result");
  }

  // After 3 unresolved CHP questions under O26 (limit = 3), Auto-Host transitions to chp:drawStart!
  const ahDraw = planNextAutoHostAction(g.state, new Set([0, 1, 2, 3]), 50000);
  assert.equal(ahDraw.step?.actionType, "chp:drawStart");
  assert.equal(g.hostAction({ type: "chp:drawStart" }, 50500).ok, true);
  assert.equal(g.state.cauHoiPhu?.phase, "drawLots");
  assert.equal(g.state.cauHoiPhu?.drawLots?.cards.length, 3);

  // Redaction check: display & player MUST NOT know which card is "winner" before reveal
  const dispBefore = g.view("display").cauHoiPhu!.drawLots!;
  assert.ok(dispBefore.cards.every((c) => c.outcome === "hidden"), "Unrevealed draw card outcomes must be redacted");
  const pBefore = g.view("player", 0).cauHoiPhu!.drawLots!;
  assert.ok(pBefore.cards.every((c) => c.outcome === "hidden"), "Player view must also redact draw outcomes before reveal");

  // Auto-Host opens draw-order bell -> tied contestants buzz in order [2, 0, 1]
  const ahOpenBell = planNextAutoHostAction(g.state, new Set([0, 1, 2, 3]), 51000);
  assert.equal(ahOpenBell.step?.actionType, "chp:drawOpenBell");
  assert.equal(g.hostAction({ type: "chp:drawOpenBell" }, 51500).ok, true);
  assert.equal(g.playerBuzz(2, 51700).ok, true);
  assert.equal(g.playerBuzz(0, 51800).ok, true);
  // Non-tied seat 3 cannot buzz
  assert.equal(g.playerBuzz(3, 51850).ok, false);
  assert.equal(g.playerBuzz(1, 51900).ok, true);
  assert.equal(g.state.cauHoiPhu?.drawLots?.phase, "picking");
  assert.deepEqual(g.state.cauHoiPhu?.drawLots?.buzzOrder, [2, 0, 1]);

  // Strict pick order enforcement: seat 0 cannot pick before seat 2!
  assert.equal(g.playerPickChpDraw(0, 0, 52000).ok, false);
  assert.equal(g.playerPickChpDraw(2, 1, 52100).ok, true);
  assert.equal(g.playerPickChpDraw(0, 2, 52200).ok, true);
  assert.equal(g.playerPickChpDraw(1, 0, 52300).ok, true);

  // Once all picked, Auto-Host reveals all cards -> exactly 1 winner & N-1 thanks, crowns cp.winner!
  const ahReveal = planNextAutoHostAction(g.state, new Set([0, 1, 2, 3]), 52500);
  assert.equal(ahReveal.step?.actionType, "chp:drawReveal");
  assert.equal(g.hostAction({ type: "chp:drawReveal" }, 53000).ok, true);
  const dispAfter = g.view("display").cauHoiPhu!;
  assert.equal(dispAfter.drawLots?.phase, "revealed");
  assert.equal(dispAfter.drawLots?.cards.filter((c) => c.outcome === "winner").length, 1);
  assert.equal(dispAfter.drawLots?.cards.filter((c) => c.outcome === "thanks").length, 2);
  assert.ok(dispAfter.winner != null && [0, 1, 2].includes(dispAfter.winner));

  // Shared board component & clean unlimited labels & MC rules/computer cue checks
  const drawCompSrc = fs.readFileSync(path.join(process.cwd(), "src/components/olympia/ChpDrawLotsBoard.tsx"), "utf8");
  assert.ok(drawCompSrc.includes("Bạn là người chiến thắng!") && drawCompSrc.includes("Cảm ơn đã tham gia chương trình!"));
  const displaySrc = fs.readFileSync(path.join(process.cwd(), "src/components/olympia/DisplayScreen.tsx"), "utf8");
  const padSrc = fs.readFileSync(path.join(process.cwd(), "src/components/olympia/PlayerPad.tsx"), "utf8");
  assert.ok(!displaySrc.includes("/${chpLimitLabel}") && !displaySrc.includes('${chpLimitLabel}'), "DisplayScreen must never render /∞");
  assert.ok(!padSrc.includes('${state.chpQuestionLimit === "unlimited" ? "∞" : "3"}'), "PlayerPad must never render /∞ on unlimited CHP");
  const hostSrc = fs.readFileSync(path.join(process.cwd(), "src/components/olympia/HostConsole.tsx"), "utf8");
  assert.ok(hostSrc.includes("Bốc thăm may mắn (Hết 3 câu)"), "HostConsole center button switches cleanly after Q3 instead of Câu 4/3");
  const botsSrc = fs.readFileSync(path.join(process.cwd(), "src/components/olympia/useOlympiaSandboxBots.ts"), "utf8");
  assert.ok(
    botsSrc.includes("Các bạn đã sẵn sàng chưa ạ?") &&
      botsSrc.includes("Sẵn sàng ạ!") &&
      botsSrc.includes("hướng mắt về màn hình máy tính"),
    "Bots orchestrator includes MC rules briefing + unison chorus + computer screen draw cue"
  );
});

test("Part 18: Resilient Gemini model cascade & deprecated 2.0/2.5-lite remapping across Judge & Bot routes", async () => {
  const { buildOrderedGeminiCascade, normalizeGeminiModelName } = await import("./gemini-resilient");
  assert.equal(normalizeGeminiModelName("gemini-2.5-flash-lite"), "gemini-3.6-flash");
  assert.equal(normalizeGeminiModelName("gemini-2.0-flash"), "gemini-3.6-flash");
  const cascade = buildOrderedGeminiCascade(["gemini-2.5-flash", "gemini-2.5-flash-lite"]);
  assert.equal(cascade[0], "gemini-2.5-flash");
  assert.ok(cascade.includes("gemini-3.6-flash"));
  assert.ok(!cascade.includes("gemini-2.5-flash-lite"));

  for (const rel of [
    "src/app/api/olympia/judge-answer/route.ts",
    "src/app/api/olympia/bot-intel/route.ts",
    "src/app/api/olympia/bot-intel/batch/route.ts",
  ]) {
    const src = fs.readFileSync(path.join(process.cwd(), rel), "utf8");
    assert.ok(src.includes("callGeminiWithCascade"), `${rel} must delegate to shared callGeminiWithCascade helper`);
  }
});
