import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  FORBIDDEN_SECRET_KEYS,
  PRESET_BANKS,
  analyzeBroadcastAntiDuplication,
  analyzeVeDichTelemetry,
  buildInlineTestPngDataUri,
  buildOverhaulQuestionSet,
  decodePng,
  evaluateHopeStarPlacement,
  validateBotIntelBlindResponse,
  validateTierCatalogCoverage,
} from "./harness.mjs";
import * as tier1 from "../tier1-features.mjs";
import * as tier2 from "../tier2-boundaries.mjs";
import * as tier3 from "../tier3-combinations.mjs";
import * as tier4 from "../tier4-e2e-match.mjs";

function makeCleanVeDichTelemetry() {
  const samples = [];
  // 0..15000ms at ~60fps (step 250ms = 61 samples)
  for (let ms = 0; ms <= 15000; ms += 250) {
    const pct = ms / 15000;
    const isPhase2 = ms >= 7000;
    const camPos = isPhase2
      ? {
          // CAM 17 slow zoom-in toward contestant stand [-0.20, 0.188, -0.25]
          x: 1.9 - (ms - 7000) * 0.00004,
          y: 1.5,
          z: -0.8 - (ms - 7000) * 0.00002,
        }
      : {
          // Phase 1 continuous front-right pan (+X) past laurel wreath
          x: 0.4 + (ms / 7000) * 1.1,
          y: 1.45,
          z: 3.1 - (ms / 7000) * 0.25,
        };
    samples.push({
      ts: 1700000000000 + ms,
      elapsedMs: ms,
      scaleX: Number(pct.toFixed(4)),
      translatePct: Number((pct * 100).toFixed(2)),
      camPos,
      camFov: isPhase2 ? 32 : 45,
      dskHidden: false,
      dotVisible: true,
    });
  }
  return samples;
}

describe("validateBotIntelBlindResponse", () => {
  it("accepts valid M1 blind response for expected entityType", () => {
    const res = validateBotIntelBlindResponse(
      {
        entityType: "person",
        candidateAnswer: "Hoàng Xuân Vinh",
        wrongGuesses: ["Trần Quốc Cường", "Phạm Quang Huy"],
        confidence: 0.91,
        shouldPass: false,
      },
      ["person"]
    );
    assert.equal(res.ok, true);
    assert.equal(res.mode, "m1_blind");
  });

  it("handles no_api_key fallback according to strictGemini flag", () => {
    const fallbackBody = { fallback: true, reason: "no_api_key" };
    const nonStrict = validateBotIntelBlindResponse(fallbackBody, ["person"], { strictGemini: false });
    assert.equal(nonStrict.ok, true);
    assert.equal(nonStrict.mode, "no_api_key_fallback");

    const strict = validateBotIntelBlindResponse(fallbackBody, ["person"], { strictGemini: true });
    assert.equal(strict.ok, false);
    assert.match(strict.errors[0], /GEMINI_API_KEY/i);
  });

  it("rejects mismatched entityType, out-of-range confidence, and non-boolean shouldPass", () => {
    const res = validateBotIntelBlindResponse(
      {
        entityType: "work",
        candidateAnswer: "song thất lục bát",
        wrongGuesses: [123],
        confidence: 1.5,
        shouldPass: "no",
      },
      ["person"]
    );
    assert.equal(res.ok, false);
    assert.ok(res.errors.length >= 4);
  });

  it("rejects cross-entity banned answer ('song thất lục bát') on person question", () => {
    const res = validateBotIntelBlindResponse(
      {
        entityType: "person",
        candidateAnswer: "song thất lục bát",
        wrongGuesses: [],
        confidence: 0.7,
        shouldPass: false,
      },
      ["person"],
      { bannedCrossEntityAnswers: ["song thất lục bát"] }
    );
    assert.equal(res.ok, false);
    assert.ok(res.errors.some((e) => e.includes("song thất lục bát")));
  });

  it("rejects responses that echo any forbidden secret key", () => {
    for (const key of FORBIDDEN_SECRET_KEYS) {
      const res = validateBotIntelBlindResponse(
        {
          entityType: "place",
          candidateAnswer: "Hà Nội",
          wrongGuesses: [],
          confidence: 0.9,
          shouldPass: false,
          [key]: "Hà Nội",
        },
        ["place"]
      );
      assert.equal(res.ok, false, `Expected key ${key} to fail validation`);
    }
  });
});

describe("analyzeVeDichTelemetry", () => {
  it("passes clean 2-phase 15s Ve Dich trace with monotonic scaleX and single ~7s cut", () => {
    const trace = makeCleanVeDichTelemetry();
    const res = analyzeVeDichTelemetry(trace);
    assert.equal(res.ok, true, `Unexpected errors: ${res.errors.join("; ")}`);
    assert.equal(res.metrics.scaleXRegressions, 0);
    assert.equal(res.metrics.translateRegressions, 0);
    assert.equal(res.metrics.cutsInPhase1, 0);
    assert.equal(res.metrics.cutsInWindow, 1);
    assert.equal(res.metrics.cutsAfterWindow, 0);
    assert.equal(res.metrics.prematureDskHides, 0);
    assert.ok(res.metrics.phase1DeltaX > 0.5);
  });

  it("detects scaleX timer bar jitter regression", () => {
    const trace = makeCleanVeDichTelemetry();
    trace[12].scaleX = trace[11].scaleX - 0.05;
    const res = analyzeVeDichTelemetry(trace);
    assert.equal(res.ok, false);
    assert.ok(res.errors.some((e) => e.includes("scaleX")));
  });

  it("detects mid-countdown camera cut in Phase 2 (>8.2s)", () => {
    const trace = makeCleanVeDichTelemetry();
    for (let i = 0; i < trace.length; i++) {
      if (trace[i].elapsedMs >= 10500) {
        trace[i].camPos = { x: -2.0, y: 2.4, z: 3.5 };
      }
    }
    const res = analyzeVeDichTelemetry(trace);
    assert.equal(res.ok, false);
    assert.ok(res.metrics.cutsAfterWindow >= 1);
  });

  it("detects premature DSK hide during thinking countdown", () => {
    const trace = makeCleanVeDichTelemetry();
    trace[20].dskHidden = true;
    const res = analyzeVeDichTelemetry(trace);
    assert.equal(res.ok, false);
    assert.ok(res.metrics.prematureDskHides === 1);
  });

  it("rejects empty or undersampled traces", () => {
    const res = analyzeVeDichTelemetry([]);
    assert.equal(res.ok, false);
  });
});

describe("evaluateHopeStarPlacement", () => {
  it("passes right-edge aligned Star of Hope in both v3_arrow and o26_classic", () => {
    const boxRect = { left: 160, top: 760, right: 1760, bottom: 960, width: 1600, height: 200 };
    const starRect = { left: 1660, top: 700, right: 1824, bottom: 864, width: 164, height: 164 };
    const v3 = evaluateHopeStarPlacement(boxRect, starRect, "v3_arrow");
    const classic = evaluateHopeStarPlacement(boxRect, starRect, "o26_classic");
    assert.equal(v3.ok, true);
    assert.equal(classic.ok, true);
    assert.ok(v3.metrics.rightEdgeOffset <= 56);
  });

  it("fails inset placement matching pre-fix Screenshot 8 geometry", () => {
    const boxRect = { left: 160, top: 760, right: 1760, bottom: 960, width: 1600, height: 200 };
    const insetStar = { left: 1460, top: 700, right: 1624, bottom: 864, width: 164, height: 164 };
    const res = evaluateHopeStarPlacement(boxRect, insetStar, "o26_classic");
    assert.equal(res.ok, false);
    assert.ok(res.metrics.rightEdgeOffset > 100);
  });

  it("fails empty/zero bounding rects", () => {
    const res = evaluateHopeStarPlacement({ width: 0, height: 0 }, { width: 164, height: 164 }, "v3_arrow");
    assert.equal(res.ok, false);
  });
});

describe("analyzeBroadcastAntiDuplication", () => {
  it("passes clean unique speechIds, early hope_star_declared suppression, and clean Q4 zero-correct padding", () => {
    const events = [
      {
        ts: 1000,
        channel: "quizorra_olympia_bot_speech",
        direction: "out",
        speechId: "sp_1",
        kind: "hope_star_declared",
        round: "veDich",
        turnIdx: 0,
        qIdx: 0,
        seatId: 0,
        text: "Em xin chọn Ngôi sao hy vọng ạ!",
      },
      {
        ts: 1500,
        channel: "quizorra_olympia_tts_speaker",
        direction: "out",
        speechId: "sp_2",
        kind: "mc_line",
        text: "Chúc bạn thành công và may mắn với lựa chọn này.",
      },
      {
        ts: 2000,
        channel: "quizorra_olympia_bot_speech",
        direction: "out",
        speechId: "sp_3",
        kind: "mc_pre_verdict",
        round: "tangToc",
        turnIdx: 0,
        qIdx: 3,
        seatId: null,
        text: "Cả bốn thí sinh đã hoàn thành phần trả lời của mình.",
      },
    ];
    const res = analyzeBroadcastAntiDuplication(events, {
      q4ZeroCorrectAnswer: "Urani",
      ttRevealTs: 3000,
      earlyHopeStarTs: 1000,
    });
    assert.equal(res.ok, true);
  });

  it("flags duplicate speechIds, Q4 pre-reveal spoiler, and repeated Hope Star prompt", () => {
    const events = [
      {
        ts: 1000,
        channel: "quizorra_olympia_bot_speech",
        direction: "out",
        speechId: "dup_1",
        kind: "answer",
        round: "tangToc",
        qIdx: 3,
        seatId: 0,
        text: "Đáp án chính xác là Urani!",
      },
      {
        ts: 1200,
        channel: "quizorra_olympia_bot_speech",
        direction: "out",
        speechId: "dup_1",
        kind: "answer",
        round: "tangToc",
        qIdx: 3,
        seatId: 0,
        text: "Bạn có chọn Ngôi sao hy vọng không?",
      },
    ];
    const res = analyzeBroadcastAntiDuplication(events, {
      q4ZeroCorrectAnswer: "Urani",
      ttRevealTs: 2000,
      earlyHopeStarTs: 500,
    });
    assert.equal(res.ok, false);
    assert.ok(res.metrics.duplicateSpeechIds >= 1);
    assert.ok(res.errors.some((e) => e.includes("Urani")));
    assert.ok(res.errors.some((e) => e.includes("buildVeDichHopeStarPrompt")));
  });
});

describe("buildOverhaulQuestionSet & inline PNG", () => {
  it("produces distinct VCNV, Rio 2016 shooting, poetry cross-entity, and valid inline PNG media", () => {
    const qs = buildOverhaulQuestionSet();
    for (const preset of Object.values(PRESET_BANKS)) {
      assert.notEqual(qs.vcnv.answer, preset.expectedVcnvAnswer);
    }
    const solo1 = qs.khoiDong.solo["1"];
    assert.ok(solo1.some((q) => q.a === "song thất lục bát"));
    assert.ok(solo1.some((q) => q.a === "Hoàng Xuân Vinh" && q.q.includes("Rio 2016")));
    assert.equal(qs.tangToc.length, 4);

    const vd20First = qs.veDich["20"][0];
    assert.equal(vd20First.mediaType, "image");
    assert.ok(vd20First.media.startsWith("data:image/png;base64,"));

    const b64 = vd20First.media.slice("data:image/png;base64,".length);
    const png = decodePng(Buffer.from(b64, "base64"));
    assert.equal(png.width, 320);
    assert.equal(png.height, 180);

    const customUri = buildInlineTestPngDataUri(64, 64);
    const customPng = decodePng(Buffer.from(customUri.slice("data:image/png;base64,".length), "base64"));
    assert.equal(customPng.width, 64);
    assert.equal(customPng.height, 64);
  });
});

describe("Tier 1-4 catalog completeness", () => {
  it("covers F1-F15, R1-R4, and all TEST_INFRA minimum case thresholds", () => {
    const check = validateTierCatalogCoverage([
      { tier: 1, mod: tier1 },
      { tier: 2, mod: tier2 },
      { tier: 3, mod: tier3 },
      { tier: 4, mod: tier4 },
    ]);
    assert.equal(check.ok, true, `Catalog errors: ${check.errors.join("; ")}`);
    assert.ok(check.tierCounts[1] >= 20);
    assert.ok(check.tierCounts[2] >= 20);
    assert.ok(check.tierCounts[3] >= 15);
    assert.ok(check.tierCounts[4] >= 7);
  });
});
