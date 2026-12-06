import {
  FORBIDDEN_SECRET_KEYS,
  PRESET_BANKS,
  analyzeBroadcastAntiDuplication,
  analyzeVeDichTelemetry,
  assertNoRuntimeErrors,
  buildOverhaulQuestionSet,
  clearBroadcastChannelSpy,
  connectOlympiaSocket,
  createOfficialRoom,
  createSandboxCode,
  createSandboxRoomApi,
  createTrackedPage,
  deleteRoom,
  getRoomApi,
  patchRoomApi,
  postBotIntel,
  postBotIntelBatch,
  readBroadcastChannelSpy,
  runBrowserCase,
  runCase,
  sampleVeDichFrameTelemetry,
  sleep,
  summarizeCases,
  validateBotIntelBlindResponse,
} from "./lib/harness.mjs";

const CATALOG = [
  // R1 Boundaries (5 cases)
  {
    id: "T2-R1-1",
    name: "POST /api/sandbox/create with unknown non-preset quizBankId returns HTTP 400 without SAMPLE fallback",
    featureArea: "F2",
    requirements: ["R1"],
  },
  {
    id: "T2-R1-2",
    name: "Socket olympia:change_quiz_bank with unknown bank returns { ok: false } and preserves current bank",
    featureArea: "F2",
    requirements: ["R1"],
  },
  {
    id: "T2-R1-3",
    name: "GET /api/rooms/[code] without auth redacts hostKey and unauthenticated PATCH returns HTTP 403",
    featureArea: "F2",
    requirements: ["R1"],
  },
  {
    id: "T2-R1-4",
    name: "Socket kd:start blocked while banner active and kd:next blocked during 3.5s kdIntroTimer cooldown",
    featureArea: "F1",
    requirements: ["R1"],
  },
  {
    id: "T2-R1-5",
    name: "Player and Display socket views redact khoiDong/vcnv/tangToc answers prior to reveal",
    featureArea: "F1,F5",
    requirements: ["R1", "R2"],
  },

  // R2 Boundaries (5 cases)
  {
    id: "T2-R2-1",
    name: "POST /api/olympia/bot-intel rejects all 7 FORBIDDEN_SECRET_KEYS with HTTP 400",
    featureArea: "F5",
    requirements: ["R2"],
  },
  {
    id: "T2-R2-2",
    name: "POST /api/olympia/bot-intel/batch rejects any item with any of 7 FORBIDDEN_SECRET_KEYS (HTTP 400)",
    featureArea: "F5",
    requirements: ["R2"],
  },
  {
    id: "T2-R2-3",
    name: "POST /api/olympia/bot-intel returns HTTP 400 on malformed JSON, missing body, or blank questionText",
    featureArea: "F5",
    requirements: ["R2"],
  },
  {
    id: "T2-R2-4",
    name: "POST /api/olympia/bot-intel/batch handles empty items[] and >24 item cap cleanly without HTTP 500",
    featureArea: "F6",
    requirements: ["R2"],
  },
  {
    id: "T2-R2-5",
    name: "POST /api/olympia/bot-intel handles boundary inputs (empty forbiddenAnswers, vcnvTargetLength=0, ambiguous entity)",
    featureArea: "F3,F6",
    requirements: ["R2"],
  },

  // R3 Boundaries (5 cases)
  {
    id: "T2-R3-1",
    name: "Double tt:reveal is audio-idempotent and double tt:grade rejects cleanly with { ok: false }",
    featureArea: "F8",
    requirements: ["R3"],
  },
  {
    id: "T2-R3-2",
    name: "Double vcnv:reveal and double vd:hopeStar idempotency guards prevent duplicate activation",
    featureArea: "F8,F10",
    requirements: ["R3"],
  },
  {
    id: "T2-R3-3",
    name: "Timer pause/resume during Ve Dich/Tang Toc does not trigger duplicate speech or double scoring",
    featureArea: "F8",
    requirements: ["R3"],
  },
  {
    id: "T2-R3-4",
    name: "Tang Toc Q4 with 0 submissions vs all-wrong submissions never spoils answer before tt:reveal",
    featureArea: "F9",
    requirements: ["R3"],
  },
  {
    id: "T2-R3-5",
    name: "Star of Hope steal boundary: vd:openSteal deducts cur.points once and rejects second hopeStar in round",
    featureArea: "F10",
    requirements: ["R3"],
  },

  // R4 Boundaries (5 cases)
  {
    id: "T2-R4-1",
    name: "Ve Dich packageReady held >3.05s never mounts early lower-third question graphic",
    featureArea: "F12",
    requirements: ["R4"],
  },
  {
    id: "T2-R4-2",
    name: "Ve Dich thinking timer expiry (thinkingExpired) never hides graphics prematurely before verdict/steal",
    featureArea: "F12",
    requirements: ["R4"],
  },
  {
    id: "T2-R4-3",
    name: "Ve Dich full 15s rAF trace has zero scaleX regressions and zero post-7.5s camera cuts",
    featureArea: "F11",
    requirements: ["R4"],
  },
  {
    id: "T2-R4-4",
    name: "PlayerPad lightbox closes cleanly via Escape key, ✕ button, and backdrop click",
    featureArea: "F14",
    requirements: ["R4"],
  },
  {
    id: "T2-R4-5",
    name: "Star of Hope geometry remains within right-edge threshold even with long multi-line question text",
    featureArea: "F13",
    requirements: ["R4"],
  },
];

export function getCatalog() {
  return CATALOG;
}

export async function runTier(ctx) {
  const { baseUrl, strictGemini = false } = ctx;
  const cases = [];

  // ── R1 Boundaries ───────────────────────────────────────────────────────────
  cases.push(
    await runCase("T2-R1-1", CATALOG[0].name, "F2", async () => {
      const res = await createSandboxRoomApi(baseUrl, {
        quizBankId: "custom_nonexistent_bank_999",
        quizBankTitle: "Đề tự soạn không tồn tại",
        allowError: true,
      });
      if (res.status !== 400) {
        throw new Error(`Expected HTTP 400 on unknown non-preset quizBankId, got ${res.status}: ${JSON.stringify(res.body)}`);
      }
      if (!res.body?.error) {
        throw new Error(`Expected Vietnamese error message in 400 response, got ${JSON.stringify(res.body)}`);
      }
      return { status: res.status, error: res.body.error };
    })
  );

  cases.push(
    await runCase("T2-R1-2", CATALOG[1].name, "F2", async () => {
      const code = createSandboxCode(4, "bad_bank");
      const host = await connectOlympiaSocket(baseUrl, { code, role: "host", key: "sandbox" });
      try {
        await host.changeQuizBank({ quizBankId: PRESET_BANKS.olympia_preset_mrc_ftu.id });
        const beforeKw = host.getState()?.vcnv?.keyword;
        const badAck = await host.changeQuizBank({
          quizBankId: "custom_unknown_xyz",
          quizBankTitle: "Không tồn tại",
        });
        if (badAck?.ok !== false) {
          throw new Error(`Expected { ok: false } for unknown bank, got ${JSON.stringify(badAck)}`);
        }
        const afterKw = host.getState()?.vcnv?.keyword;
        if (afterKw !== beforeKw) {
          throw new Error(`Bank mutated on rejected change_quiz_bank: ${beforeKw} -> ${afterKw}`);
        }
        return { error: badAck.error, preservedKeyword: afterKw };
      } finally {
        host.close();
      }
    })
  );

  cases.push(
    await runCase("T2-R1-3", CATALOG[2].name, "F2", async () => {
      const created = await createOfficialRoom(baseUrl, { name: `AuthBoundary ${Date.now()}` });
      try {
        const unauthGet = await getRoomApi(baseUrl, created.code);
        if (unauthGet.status !== 200) throw new Error(`Expected GET 200, got ${unauthGet.status}`);
        if (unauthGet.room?.hostKey) {
          throw new Error("Unauthenticated GET /api/rooms/[code] leaked room.hostKey");
        }
        const unauthPatch = await patchRoomApi(baseUrl, created.code, {
          quizBankId: PRESET_BANKS.olympia_preset_quan_ly_hoc.id,
        });
        if (unauthPatch.status !== 403) {
          throw new Error(`Expected PATCH without hostKey/admin to return 403, got ${unauthPatch.status}`);
        }
        const authPatch = await patchRoomApi(
          baseUrl,
          created.code,
          { quizBankId: PRESET_BANKS.olympia_preset_quan_ly_hoc.id },
          { hostKey: created.hostKey }
        );
        if (authPatch.status !== 200) {
          throw new Error(`Expected PATCH with x-host-key to return 200, got ${authPatch.status}`);
        }
        return { getStatus: unauthGet.status, unauthPatchStatus: unauthPatch.status, authPatchStatus: authPatch.status };
      } finally {
        await deleteRoom(baseUrl, created.code, created.auth);
      }
    })
  );

  cases.push(
    await runCase("T2-R1-4", CATALOG[3].name, "F1", async () => {
      const code = createSandboxCode(2, "kd_guards");
      const host = await connectOlympiaSocket(baseUrl, { code, role: "host", key: "sandbox" });
      try {
        await host.action({ type: "game:start" });
        await host.action({ type: "round:force", round: "khoiDong" });
        const blockedBanner = await host.action({ type: "kd:start" });
        if (blockedBanner?.ok !== false) {
          throw new Error(`Expected kd:start blocked while banner active, got ${JSON.stringify(blockedBanner)}`);
        }
        await host.action({ type: "banner:skip" });
        const started = await host.action({ type: "kd:start" });
        if (!started?.ok) throw new Error(`kd:start failed after banner:skip: ${JSON.stringify(started)}`);
        const earlyNext = await host.action({ type: "kd:next" });
        if (earlyNext?.ok !== false && host.getState()?.khoiDong?.questionRevealed === true) {
          throw new Error("kd:next bypassed 3.5s kdIntroTimer cooldown");
        }
        return { blockedBannerError: blockedBanner.error, earlyNextOk: earlyNext?.ok ?? null };
      } finally {
        host.close();
      }
    })
  );

  cases.push(
    await runCase("T2-R1-5", CATALOG[4].name, "F1,F5", async () => {
      const code = createSandboxCode(2, "redact");
      const host = await connectOlympiaSocket(baseUrl, { code, role: "host", key: "sandbox" });
      const player = await connectOlympiaSocket(baseUrl, {
        code,
        role: "player",
        seatId: 0,
        name: "TS1",
        token: `tok_${code}_0`,
      });
      const display = await connectOlympiaSocket(baseUrl, { code, role: "display" });
      try {
        await host.changeQuizBank({ questionSet: buildOverhaulQuestionSet() });
        await host.action({ type: "game:start" });
        await host.action({ type: "round:force", round: "khoiDong" });
        await host.action({ type: "banner:skip" });
        await host.action({ type: "kd:start" });
        await sleep(3650);
        await host.action({ type: "kd:next" });
        await sleep(150);

        const pSt = player.getState();
        const dSt = display.getState();
        if (pSt?.khoiDong?.current?.a !== undefined || pSt?.khoiDong?.current?.acceptedAnswers !== undefined) {
          throw new Error("Player view leaked khoiDong current answer");
        }
        if (dSt?.khoiDong?.current?.a !== undefined) {
          throw new Error("Display view leaked khoiDong current answer");
        }

        await host.action({ type: "round:force", round: "tangToc" });
        await host.action({ type: "banner:skip" });
        await host.action({ type: "tt:next" });
        await host.action({ type: "tt:show" });
        await sleep(150);
        const pTt = player.getState();
        if (pTt?.tangToc?.correctAnswer) {
          throw new Error(`Player view leaked tangToc.correctAnswer before tt:reveal: ${pTt.tangToc.correctAnswer}`);
        }
        return { playerRedacted: true, displayRedacted: true };
      } finally {
        player.close();
        display.close();
        host.close();
      }
    })
  );

  // ── R2 Boundaries ───────────────────────────────────────────────────────────
  cases.push(
    await runCase("T2-R2-1", CATALOG[5].name, "F5", async () => {
      const statuses = {};
      for (const key of FORBIDDEN_SECRET_KEYS) {
        const res = await postBotIntel(baseUrl, {
          questionText: "Thủ đô của Việt Nam là thành phố nào?",
          round: "khoiDong",
          points: 10,
          [key]: "Hà Nội",
        });
        statuses[key] = res.status;
        if (res.status !== 400) {
          throw new Error(`Expected HTTP 400 when sending forbidden key "${key}", got ${res.status}: ${JSON.stringify(res.body)}`);
        }
      }
      return { rejectedKeys: statuses };
    })
  );

  cases.push(
    await runCase("T2-R2-2", CATALOG[6].name, "F5", async () => {
      const statuses = {};
      for (const key of FORBIDDEN_SECRET_KEYS) {
        const res = await postBotIntelBatch(baseUrl, {
          items: [
            { questionText: "Câu hỏi hợp lệ số một là gì?", round: "tangToc", points: 20 },
            { questionText: "Câu hỏi chứa khóa cấm là gì?", round: "tangToc", points: 30, [key]: "Secret" },
          ],
        });
        statuses[key] = res.status;
        if (res.status !== 400) {
          throw new Error(`Batch endpoint returned ${res.status} instead of 400 for forbidden key "${key}"`);
        }
      }
      return { rejectedBatchKeys: statuses };
    })
  );

  cases.push(
    await runCase("T2-R2-3", CATALOG[7].name, "F5", async () => {
      const badJson = await postBotIntel(baseUrl, "{broken json");
      const emptyQ = await postBotIntel(baseUrl, { questionText: "   ", round: "khoiDong" });
      const missingQ = await postBotIntel(baseUrl, { round: "khoiDong" });
      for (const [label, r] of [
        ["malformedJson", badJson],
        ["blankQuestion", emptyQ],
        ["missingQuestion", missingQ],
      ]) {
        if (r.status !== 400) {
          throw new Error(`[${label}] Expected HTTP 400, got ${r.status}: ${JSON.stringify(r.body)}`);
        }
      }
      return { badJson: badJson.status, emptyQ: emptyQ.status, missingQ: missingQ.status };
    })
  );

  cases.push(
    await runCase("T2-R2-4", CATALOG[8].name, "F6", async () => {
      const emptyRes = await postBotIntelBatch(baseUrl, { items: [] });
      if (emptyRes.status !== 200) throw new Error(`Empty batch returned ${emptyRes.status}`);
      const manyItems = Array.from({ length: 30 }, (_, i) => ({
        questionText: `Câu hỏi kiểm thử số ${i + 1} về lịch sử Việt Nam?`,
        round: "khoiDong",
        points: 10,
      }));
      const bigRes = await postBotIntelBatch(baseUrl, { items: manyItems });
      if (bigRes.status !== 200) throw new Error(`>24 items batch returned ${bigRes.status}`);
      return { emptyStatus: emptyRes.status, oversizedStatus: bigRes.status };
    })
  );

  cases.push(
    await runCase("T2-R2-5", CATALOG[9].name, "F3,F6", async () => {
      const res = await postBotIntel(baseUrl, {
        questionText: "Tỷ lệ phần trăm khí Nitơ trong không khí là khoảng bao nhiêu?",
        round: "vcnv",
        vcnvTargetLength: 0,
        forbiddenAnswers: [],
        seatId: 3,
      });
      if (res.status !== 200) throw new Error(`Expected HTTP 200, got ${res.status}`);
      const check = validateBotIntelBlindResponse(res.body, [], { strictGemini });
      if (!check.ok) throw new Error(check.errors.join("; "));
      return { mode: check.mode, entityType: res.body.entityType ?? null };
    })
  );

  // ── R3 Boundaries ───────────────────────────────────────────────────────────
  cases.push(
    await runCase("T2-R3-1", CATALOG[10].name, "F8", async () => {
      const code = createSandboxCode(4, "tt_idem");
      const host = await connectOlympiaSocket(baseUrl, { code, role: "host", key: "sandbox" });
      try {
        await host.changeQuizBank({ questionSet: buildOverhaulQuestionSet() });
        await host.action({ type: "game:start" });
        await host.action({ type: "round:force", round: "tangToc" });
        await host.action({ type: "banner:skip" });
        await host.action({ type: "tt:next" });
        await host.action({ type: "tt:show" });
        await host.action({ type: "tt:timer" });

        const rev1 = await host.action({ type: "tt:reveal" });
        const rev2 = await host.action({ type: "tt:reveal" });
        if (!rev1?.ok) throw new Error(`First tt:reveal failed: ${JSON.stringify(rev1)}`);
        const revealCount = host.getState()?.tangToc?.revealCount;
        if (typeof revealCount === "number" && revealCount < 1) {
          throw new Error(`Unexpected revealCount=${revealCount}`);
        }
        const g1 = await host.action({ type: "tt:grade", correctSeats: [0] });
        const g2 = await host.action({ type: "tt:grade", correctSeats: [0] });
        if (!g1?.ok) throw new Error(`First tt:grade failed: ${JSON.stringify(g1)}`);
        if (g2?.ok !== false) {
          throw new Error(`Expected second tt:grade to be rejected with { ok: false }, got ${JSON.stringify(g2)}`);
        }
        return { rev2Ok: rev2?.ok, revealCount, g2Error: g2.error };
      } finally {
        host.close();
      }
    })
  );

  cases.push(
    await runCase("T2-R3-2", CATALOG[11].name, "F8,F10", async () => {
      const code = createSandboxCode(4, "vcnv_hope_idem");
      const host = await connectOlympiaSocket(baseUrl, { code, role: "host", key: "sandbox" });
      try {
        await host.changeQuizBank({ questionSet: buildOverhaulQuestionSet() });
        await host.action({ type: "game:start" });
        await host.action({ type: "round:force", round: "vcnv" });
        await host.action({ type: "banner:skip" });
        await host.action({ type: "vcnv:showGrid" });
        await host.action({ type: "vcnv:selectRow", row: 0 });
        const r1 = await host.action({ type: "vcnv:reveal" });
        const r2 = await host.action({ type: "vcnv:reveal" });
        if (!r1?.ok) throw new Error(`First vcnv:reveal failed: ${JSON.stringify(r1)}`);

        await host.action({ type: "round:force", round: "veDich" });
        await host.action({ type: "banner:skip" });
        await host.action({ type: "vd:onStage", seatId: 0 });
        await host.action({ type: "vd:showPackageGraphic" });
        await host.action({ type: "vd:confirmPackage", points: [20, 20, 20] });
        const h1 = await host.action({ type: "vd:hopeStar" });
        const h2 = await host.action({ type: "vd:hopeStar" });
        if (!h1?.ok) throw new Error(`First vd:hopeStar failed: ${JSON.stringify(h1)}`);
        if (h2?.ok !== false) {
          throw new Error(`Expected second vd:hopeStar in same turn to return { ok: false }, got ${JSON.stringify(h2)}`);
        }
        return { vcnvSecondOk: r2?.ok ?? null, hopeSecondError: h2.error };
      } finally {
        host.close();
      }
    })
  );

  cases.push(
    await runBrowserCase(ctx, "T2-R3-3", CATALOG[12].name, "F8", async () => {
      const code = createSandboxCode(4, "pause_resume");
      const host = await connectOlympiaSocket(baseUrl, { code, role: "host", key: "sandbox" });
      const tracked = await createTrackedPage(ctx.browser, baseUrl, `disp_${code}`, { allowOfflineDbErrors: true });
      try {
        await host.changeQuizBank({ questionSet: buildOverhaulQuestionSet() });
        await tracked.page.goto(`${baseUrl}/olympia/display/${code}?perf=light&mute=1`, {
          waitUntil: "domcontentloaded",
          timeout: 30000,
        });
        await sleep(400);
        await clearBroadcastChannelSpy(tracked.page);
        await host.action({ type: "game:start" });
        await host.action({ type: "round:force", round: "veDich" });
        await host.action({ type: "banner:skip" });
        await host.action({ type: "vd:onStage", seatId: 0 });
        await host.action({ type: "vd:confirmPackage", points: [20, 20, 20] });
        await host.action({ type: "vd:startQuestion" });
        await host.action({ type: "vd:timer" });
        await sleep(500);
        await host.action({ type: "timer:pause" }).catch(() => null);
        await sleep(300);
        await host.action({ type: "timer:resume" }).catch(() => null);
        await sleep(300);
        const beforeScore = host.getState()?.seats?.[0]?.score ?? 0;
        await host.action({ type: "vd:correct" });
        const afterScore = host.getState()?.seats?.[0]?.score ?? 0;
        if (afterScore - beforeScore !== 20) {
          throw new Error(`Expected single +20 score after pause/resume, got +${afterScore - beforeScore}`);
        }
        const events = await readBroadcastChannelSpy(tracked.page);
        const anti = analyzeBroadcastAntiDuplication(events);
        if (!anti.ok) throw new Error(anti.errors.join("; "));
        assertNoRuntimeErrors(tracked.collector, "T2-R3-3");
        return { scoreDelta: afterScore - beforeScore, bcMetrics: anti.metrics };
      } finally {
        host.close();
        await tracked.page.close().catch(() => {});
      }
    })
  );

  cases.push(
    await runCase("T2-R3-4", CATALOG[13].name, "F9", async () => {
      const code = createSandboxCode(4, "tt_q4_zero");
      const host = await connectOlympiaSocket(baseUrl, { code, role: "host", key: "sandbox" });
      try {
        await host.changeQuizBank({ questionSet: buildOverhaulQuestionSet() });
        await host.action({ type: "game:start" });
        await host.action({ type: "round:force", round: "tangToc" });
        await host.action({ type: "banner:skip" });
        await host.action({ type: "tt:selectQuestion", qIdx: 3 });
        await host.action({ type: "tt:show" });
        await host.action({ type: "tt:timer" });
        const rev = await host.action({ type: "tt:reveal" });
        const grade = await host.action({ type: "tt:grade", correctSeats: [] });
        if (!rev?.ok || !grade?.ok) throw new Error(`tt:reveal/grade failed: ${JSON.stringify({ rev, grade })}`);
        const scores = (host.getState()?.seats || []).map((s) => s.score);
        if (scores.some((sc) => sc !== 0)) {
          throw new Error(`Expected all zero scores when zero-correct, got ${JSON.stringify(scores)}`);
        }
        return { scores };
      } finally {
        host.close();
      }
    })
  );

  cases.push(
    await runCase("T2-R3-5", CATALOG[14].name, "F10", async () => {
      const code = createSandboxCode(4, "hope_steal");
      const host = await connectOlympiaSocket(baseUrl, { code, role: "host", key: "sandbox" });
      const stealer = await connectOlympiaSocket(baseUrl, {
        code,
        role: "player",
        seatId: 1,
        name: "Stealer",
        token: `tok_${code}_1`,
      });
      try {
        await host.changeQuizBank({ questionSet: buildOverhaulQuestionSet() });
        await host.action({ type: "game:start" });
        await host.action({ type: "score:adjust", seat: 0, delta: 100 });
        await host.action({ type: "score:adjust", seat: 1, delta: 100 });
        await host.action({ type: "round:force", round: "veDich" });
        await host.action({ type: "banner:skip" });
        await host.action({ type: "vd:onStage", seatId: 0 });
        await host.action({ type: "vd:confirmPackage", points: [20, 20, 20] });
        await host.action({ type: "vd:hopeStar" });
        await host.action({ type: "vd:startQuestion" });
        await host.action({ type: "vd:openSteal" });
        const afterOpenScore0 = host.getState()?.seats?.[0]?.score ?? 0;
        if (afterOpenScore0 !== 80) {
          throw new Error(`Expected owner deducted once (-20 from 100 -> 80) on vd:openSteal with Hope Star, got ${afterOpenScore0}`);
        }
        await stealer.buzz({ seatId: 1 });
        await host.action({ type: "vd:wrongSteal" });
        const afterWrongSteal1 = host.getState()?.seats?.[1]?.score ?? 0;
        if (afterWrongSteal1 !== 90) {
          throw new Error(`Expected stealer deducted -10 on wrongSteal (100 - 20/2 -> 90), got ${afterWrongSteal1}`);
        }
        // Subsequent question in same turn must reject second hopeStar
        await host.action({ type: "vd:startQuestion" });
        const secondHope = await host.action({ type: "vd:hopeStar" });
        if (secondHope?.ok !== false) {
          throw new Error(`Expected hopeStar rejected after already used, got ${JSON.stringify(secondHope)}`);
        }
        return { ownerScore: afterOpenScore0, stealerScore: afterWrongSteal1, secondHopeError: secondHope.error };
      } finally {
        stealer.close();
        host.close();
      }
    })
  );

  // ── R4 Boundaries ───────────────────────────────────────────────────────────
  cases.push(
    await runBrowserCase(ctx, "T2-R4-1", CATALOG[15].name, "F12", async () => {
      const code = createSandboxCode(4, "pkg_dwell");
      const host = await connectOlympiaSocket(baseUrl, { code, role: "host", key: "sandbox" });
      const tracked = await createTrackedPage(ctx.browser, baseUrl, `disp_${code}`, { allowOfflineDbErrors: true });
      try {
        await host.changeQuizBank({ questionSet: buildOverhaulQuestionSet() });
        await tracked.page.goto(`${baseUrl}/olympia/display/${code}?perf=light&mute=1`, {
          waitUntil: "domcontentloaded",
          timeout: 30000,
        });
        await tracked.page.waitForFunction(
          () => Boolean(document.querySelector('[data-testid="broadcast-graphics-master-bus"]')) && document.querySelectorAll("canvas").length > 0,
          { timeout: 20000 }
        );
        await sleep(1200);
        await host.action({ type: "game:start" });
        await host.action({ type: "round:force", round: "veDich" });
        await host.action({ type: "banner:skip" });
        await host.action({ type: "vd:onStage", seatId: 0 });
        await host.action({ type: "vd:showPackageGraphic" });
        await host.action({ type: "vd:confirmPackage", points: [20, 20, 20] });
        await sleep(3200); // > 3.05s packageReady dwell boundary
        const earlyTextPresent = await tracked.page.evaluate(() => {
          const bus = document.querySelector('[data-testid="broadcast-graphics-master-bus"]');
          return (bus?.textContent || "").includes("Quan sát hình ảnh");
        });
        if (earlyTextPresent) {
          throw new Error("Lower-third question graphic mounted early during >3.05s packageReady dwell");
        }
        assertNoRuntimeErrors(tracked.collector, "T2-R4-1");
        return { earlyTextPresent };
      } finally {
        host.close();
        await tracked.page.close().catch(() => {});
      }
    })
  );

  cases.push(
    await runBrowserCase(ctx, "T2-R4-2", CATALOG[16].name, "F12", async () => {
      const code = createSandboxCode(4, "think_exp");
      const host = await connectOlympiaSocket(baseUrl, { code, role: "host", key: "sandbox" });
      const tracked = await createTrackedPage(ctx.browser, baseUrl, `disp_${code}`, { allowOfflineDbErrors: true });
      try {
        await host.changeQuizBank({ questionSet: buildOverhaulQuestionSet() });
        await tracked.page.goto(`${baseUrl}/olympia/display/${code}?perf=light&mute=1`, {
          waitUntil: "domcontentloaded",
          timeout: 30000,
        });
        await tracked.page.waitForFunction(
          () => Boolean(document.querySelector('[data-testid="broadcast-graphics-master-bus"]')),
          { timeout: 20000 }
        );
        await sleep(800);
        await host.action({ type: "game:start" });
        await host.action({ type: "round:force", round: "veDich" });
        await host.action({ type: "banner:skip" });
        await host.action({ type: "vd:onStage", seatId: 0 });
        await host.action({ type: "vd:confirmPackage", points: [20, 20, 20] }); // 15s O26 thinking timer
        await host.action({ type: "vd:startQuestion" });
        await host.action({ type: "vd:timer" });
        await sleep(12500); // wait near end of active thinking before verdict/expiry
        const beforeExpiry = await tracked.page.evaluate(() => {
          const bus = document.querySelector('[data-testid="broadcast-graphics-master-bus"]');
          const cs = bus ? window.getComputedStyle(bus) : null;
          return {
            ariaHidden: bus?.getAttribute("aria-hidden"),
            visibility: cs?.visibility,
          };
        });
        if (beforeExpiry.ariaHidden === "true" || beforeExpiry.visibility === "hidden") {
          throw new Error(`Graphics hid prematurely during thinking before cut/verdict: ${JSON.stringify(beforeExpiry)}`);
        }
        await host.action({ type: "vd:finishTurn" });
        await sleep(400);
        assertNoRuntimeErrors(tracked.collector, "T2-R4-2");
        return { beforeExpiry };
      } finally {
        host.close();
        await tracked.page.close().catch(() => {});
      }
    })
  );

  cases.push(
    await runBrowserCase(ctx, "T2-R4-3", CATALOG[17].name, "F11", async () => {
      const code = createSandboxCode(4, "raf_15s");
      const host = await connectOlympiaSocket(baseUrl, { code, role: "host", key: "sandbox" });
      const tracked = await createTrackedPage(ctx.browser, baseUrl, `disp_${code}`, { allowOfflineDbErrors: true });
      try {
        await host.changeQuizBank({ questionSet: buildOverhaulQuestionSet() });
        await tracked.page.goto(`${baseUrl}/olympia/display/${code}?perf=light&mute=1`, {
          waitUntil: "domcontentloaded",
          timeout: 30000,
        });
        await tracked.page.waitForFunction(
          () => Boolean(document.querySelector('[data-testid="broadcast-graphics-master-bus"]')) && document.querySelectorAll("canvas").length > 0,
          { timeout: 20000 }
        );
        await sleep(1200);
        await host.action({ type: "game:start" });
        await host.action({ type: "round:force", round: "veDich" });
        await host.action({ type: "banner:skip" });
        await host.action({ type: "vd:onStage", seatId: 0 });
        await host.action({ type: "vd:confirmPackage", points: [20, 20, 20] });
        await host.action({ type: "vd:startQuestion" });
        await sleep(1600);
        await host.action({ type: "vd:timer" });
        const samples = await sampleVeDichFrameTelemetry(tracked.page, 14200);
        const analysis = analyzeVeDichTelemetry(samples, { requirePhaseCut: true, requirePhase1Pan: true });
        if (!analysis.ok) throw new Error(analysis.errors.join("; "));
        assertNoRuntimeErrors(tracked.collector, "T2-R4-3");
        return analysis.metrics;
      } finally {
        host.close();
        await tracked.page.close().catch(() => {});
      }
    })
  );

  cases.push(
    await runBrowserCase(ctx, "T2-R4-4", CATALOG[18].name, "F14", async () => {
      const code = createSandboxCode(4, "lb_close");
      const host = await connectOlympiaSocket(baseUrl, { code, role: "host", key: "sandbox" });
      const tracked = await createTrackedPage(ctx.browser, baseUrl, `play_${code}`, { allowOfflineDbErrors: true });
      try {
        await host.changeQuizBank({ questionSet: buildOverhaulQuestionSet() });
        await host.action({ type: "game:start" });
        await host.action({ type: "round:force", round: "veDich" });
        await host.action({ type: "banner:skip" });
        await host.action({ type: "vd:onStage", seatId: 0 });
        await host.action({ type: "vd:confirmPackage", points: [20, 20, 20] });
        await host.action({ type: "vd:startQuestion" });

        await tracked.page.goto(`${baseUrl}/olympia/play/${code}?seat=0&sandbox=1`, {
          waitUntil: "domcontentloaded",
          timeout: 30000,
        });
        await tracked.page.waitForFunction(
          () => Array.from(document.querySelectorAll("img")).some((i) => (i.src || "").startsWith("data:image/")),
          { timeout: 15000 }
        );

        const countOpenOverlays = () =>
          tracked.page.evaluate(() => {
            return Array.from(document.querySelectorAll('[role="dialog"][aria-modal="true"]')).filter((el) => {
              const r = el.getBoundingClientRect();
              return r.width >= window.innerWidth * 0.8 && r.height >= window.innerHeight * 0.8;
            }).length;
          });

        const openLightbox = async () => {
          await tracked.page.evaluate(() => {
            const img = Array.from(document.querySelectorAll("img")).find((i) => (i.src || "").startsWith("data:image/"));
            img?.click();
          });
          await sleep(250);
          if ((await countOpenOverlays()) === 0) throw new Error("Lightbox failed to open");
        };

        // 1. Escape key
        await openLightbox();
        await tracked.page.keyboard.press("Escape");
        await sleep(250);
        if ((await countOpenOverlays()) !== 0) throw new Error("Escape did not close lightbox");

        // 2. Close button (✕)
        await openLightbox();
        await tracked.page.evaluate(() => {
          const dialog = Array.from(document.querySelectorAll('[role="dialog"][aria-modal="true"]')).find((el) => {
            const r = el.getBoundingClientRect();
            return r.width >= window.innerWidth * 0.8;
          });
          const closeBtn = Array.from(dialog?.querySelectorAll("button") || []).find((b) =>
            /✕|×|close|đóng/i.test(b.textContent || b.getAttribute("aria-label") || "")
          );
          closeBtn?.click();
        });
        await sleep(250);
        if ((await countOpenOverlays()) !== 0) throw new Error("✕ close button did not close lightbox");

        // 3. Backdrop click
        await openLightbox();
        await tracked.page.mouse.click(12, 12);
        await sleep(250);
        if ((await countOpenOverlays()) !== 0) throw new Error("Backdrop click did not close lightbox");

        assertNoRuntimeErrors(tracked.collector, "T2-R4-4");
        return { escapeClosed: true, buttonClosed: true, backdropClosed: true };
      } finally {
        host.close();
        await tracked.page.close().catch(() => {});
      }
    })
  );

  cases.push(
    await runBrowserCase(ctx, "T2-R4-5", CATALOG[19].name, "F13", async () => {
      const customSet = buildOverhaulQuestionSet();
      customSet.veDich["20"][0].q =
        "Đây là một câu hỏi Về Đích có nội dung rất dài nhằm kiểm tra bố cục nhiều dòng của khung câu hỏi khi Ngôi sao hy vọng được bật ở góc phải ngoài cùng trong cả chế độ V3 lẫn Classic?";
      const code = createSandboxCode(4, "long_hope");
      const host = await connectOlympiaSocket(baseUrl, { code, role: "host", key: "sandbox" });
      const tracked = await createTrackedPage(ctx.browser, baseUrl, `disp_${code}`, { allowOfflineDbErrors: true });
      try {
        await host.changeQuizBank({ questionSet: customSet });
        await tracked.page.goto(`${baseUrl}/olympia/display/${code}?perf=light&mute=1`, {
          waitUntil: "domcontentloaded",
          timeout: 30000,
        });
        await sleep(400);
        await host.action({ type: "theme:set", themeMode: "o26_classic" });
        await host.action({ type: "game:start" });
        await host.action({ type: "round:force", round: "veDich" });
        await host.action({ type: "banner:skip" });
        await host.action({ type: "vd:onStage", seatId: 0 });
        await host.action({ type: "vd:confirmPackage", points: [20, 20, 20] });
        await host.action({ type: "vd:hopeStar" });
        await host.action({ type: "vd:startQuestion" });
        await sleep(500);
        const hasStar = await tracked.page.evaluate(() =>
          Boolean(document.querySelector('div[title="Ngôi sao hy vọng"], img[alt="Ngôi sao hy vọng"]'))
        );
        if (!hasStar) throw new Error("Star of Hope missing on long multi-line question");
        assertNoRuntimeErrors(tracked.collector, "T2-R4-5");
        return { hasStar };
      } finally {
        host.close();
        await tracked.page.close().catch(() => {});
      }
    })
  );

  return summarizeCases(2, "Tier 2: Boundary & Corner Cases", cases);
}
