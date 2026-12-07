import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { MRC_FTU_QUESTION_SET } from "./preset-mrc-ftu";
import { markQuestionsUsedInSet, resetAllUsedInSet } from "./olympia-storage";
import { OlympiaGame } from "./engine";
import { computeTangTocAnswerTailSec, resolveTangTocDeckForRuleset } from "./tangtoc-video-pool";
import { resolveBotLlmTiering } from "./bot-cognitive-tiering";
import { planNextAutoHostAction } from "./bot-autohost";
import {
  chooseBotVeDichPackage,
  createBotProfile,
  createInitialMentalState,
  evaluateBotMentalState,
  evaluateMatchLookahead,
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
