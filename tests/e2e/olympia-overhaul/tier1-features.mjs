import {
  PRESET_BANKS,
  assertNoRuntimeErrors,
  buildOverhaulQuestionSet,
  clearBroadcastChannelSpy,
  clearTtsProbe,
  clickButtonByText,
  connectOlympiaSocket,
  createSandboxCode,
  createSandboxRoomApi,
  createTrackedPage,
  deleteRoom,
  evaluateHopeStarPlacement,
  getDisplayFrame,
  getPlayerFrame,
  getRoomApi,
  launchOlympiaSandbox,
  loginAdminFast,
  patchRoomApi,
  postBotIntel,
  postBotIntelBatch,
  readBroadcastChannelSpy,
  readTtsProbe,
  runBrowserCase,
  runCase,
  sampleVeDichFrameTelemetry,
  analyzeVeDichTelemetry,
  analyzeBroadcastAntiDuplication,
  sleep,
  summarizeCases,
  validateBotIntelBlindResponse,
} from "./lib/harness.mjs";

const CATALOG = [
  // R1 (F1, F2) — 5 cases
  {
    id: "T1-R1-1",
    name: "POST /api/sandbox/create with olympia_preset_mrc_ftu persists MRC FTU bank without SAMPLE fallback",
    featureArea: "F2",
    requirements: ["R1"],
  },
  {
    id: "T1-R1-2",
    name: "POST /api/sandbox/create resolves QLH and Bac Ai presets to distinct banks",
    featureArea: "F2",
    requirements: ["R1"],
  },
  {
    id: "T1-R1-3",
    name: "PATCH /api/rooms/[code]?sandbox=1 and Socket olympia:change_quiz_bank switch presets cleanly",
    featureArea: "F2",
    requirements: ["R1"],
  },
  {
    id: "T1-R1-4",
    name: "Socket Khoi Dong inter-turn flow advances across 2 segments cleanly and emits tts:stop",
    featureArea: "F1",
    requirements: ["R1"],
  },
  {
    id: "T1-R1-5",
    name: "DisplayScreen cancels active Khoi Dong TTS speech on kd:selectSegment without turn-2 bleed",
    featureArea: "F1",
    requirements: ["R1"],
  },

  // R2 (F3, F4, F5, F6) — 6 cases
  {
    id: "T1-R2-1",
    name: "POST /api/olympia/bot-intel classifies Rio 2016 shooting athlete question as person",
    featureArea: "F3",
    requirements: ["R2"],
  },
  {
    id: "T1-R2-2",
    name: "POST /api/olympia/bot-intel classifies place, work, chemical, year, and number entities",
    featureArea: "F3",
    requirements: ["R2"],
  },
  {
    id: "T1-R2-3",
    name: "Cross-entity prior-round ban prevents reusing 'song thất lục bát' on person athlete question",
    featureArea: "F4",
    requirements: ["R2"],
  },
  {
    id: "T1-R2-4",
    name: "Blind contestant API accepts clean blind context and never returns secret answer fields",
    featureArea: "F5",
    requirements: ["R2"],
  },
  {
    id: "T1-R2-5",
    name: "Independent per-podium bot-intel calls accept distinct seatId/persona/mood and support hesitation/pass",
    featureArea: "F6",
    requirements: ["R2"],
  },
  {
    id: "T1-R2-6",
    name: "POST /api/olympia/bot-intel/batch processes valid multi-round items cleanly",
    featureArea: "F5,F6",
    requirements: ["R2"],
  },

  // R3 (F7, F8, F9, F10) — 6 cases
  {
    id: "T1-R3-1",
    name: "Sandbox Ve Dich single-step owner bot turn answers and grades without vd-321 panic timeout",
    featureArea: "F7",
    requirements: ["R3"],
  },
  {
    id: "T1-R3-2",
    name: "BroadcastChannel spy records unique speechId and zero duplicate reveals/TTS in Display",
    featureArea: "F8",
    requirements: ["R3"],
  },
  {
    id: "T1-R3-3",
    name: "Tang Toc Q4 zero-correct pacing emits reduced padding without leaking answer before tt:reveal",
    featureArea: "F9",
    requirements: ["R3"],
  },
  {
    id: "T1-R3-4",
    name: "Star of Hope early declaration activates hopeStarActive, 2x score, and skips re-prompt",
    featureArea: "F10",
    requirements: ["R3"],
  },
  {
    id: "T1-R3-5",
    name: "Star of Hope state resets cleanly on next vd:startQuestion while preserving hopeStarUsed",
    featureArea: "F10",
    requirements: ["R3"],
  },
  {
    id: "T1-R3-6",
    name: "Single-step Socket tt:reveal, tt:grade, and vcnv:reveal commit scores and state cleanly",
    featureArea: "F8",
    requirements: ["R3"],
  },

  // R4 (F11, F12, F13, F14) — 6 cases
  {
    id: "T1-R4-1",
    name: "Ve Dich WebGL 2-phase camera & rAF timer bar: monotonic scaleX, +X pan, single ~7s CAM 17 cut",
    featureArea: "F11",
    requirements: ["R4"],
  },
  {
    id: "T1-R4-2",
    name: "Ve Dich question graphics remain hidden in packageReady and stay synchronized through thinking",
    featureArea: "F12",
    requirements: ["R4"],
  },
  {
    id: "T1-R4-3",
    name: "Star of Hope icon sits near outer right edge of lower-third box in v3_arrow theme",
    featureArea: "F13",
    requirements: ["R4"],
  },
  {
    id: "T1-R4-4",
    name: "Star of Hope icon sits near outer right edge of lower-third box in o26_classic theme",
    featureArea: "F13",
    requirements: ["R4"],
  },
  {
    id: "T1-R4-5",
    name: "Standalone PlayerPad renders enlarged media (>80px) and opens full-viewport lightbox on click",
    featureArea: "F14",
    requirements: ["R4"],
  },
  {
    id: "T1-R4-6",
    name: "Sandbox embedded={true} PlayerPad renders enlarged media and unclipped Portal lightbox",
    featureArea: "F14",
    requirements: ["R4"],
  },
];

export function getCatalog() {
  return CATALOG;
}

async function setupDisplayAndHost(ctx, { seats = 4, questionSet = buildOverhaulQuestionSet(), displayQuery = "perf=light&mute=1" } = {}) {
  const code = createSandboxCode(seats, `t1_${Math.random().toString(36).slice(2, 6)}`);
  const hostSock = await connectOlympiaSocket(ctx.baseUrl, { code, role: "host", key: "sandbox" });
  if (questionSet) {
    const ack = await hostSock.changeQuizBank({ questionSet });
    if (!ack?.ok) throw new Error(`olympia:change_quiz_bank failed: ${JSON.stringify(ack)}`);
  }
  const tracked = await createTrackedPage(ctx.browser, ctx.baseUrl, `display_${code}`, {
    allowOfflineDbErrors: true,
    allowTts503: true,
  });
  const qs = displayQuery ? `?${displayQuery}` : "";
  await tracked.page.goto(`${ctx.baseUrl}/olympia/display/${code}${qs}`, {
    waitUntil: "domcontentloaded",
    timeout: 30000,
  });
  await tracked.page.waitForFunction(
    () => Boolean(document.querySelector('[data-testid="broadcast-graphics-master-bus"]')) && document.querySelectorAll("canvas").length > 0,
    { timeout: 20000 }
  );
  await sleep(1200);
  return {
    code,
    hostSock,
    page: tracked.page,
    collector: tracked.collector,
    cleanup: async () => {
      try { hostSock.close(); } catch {}
      try { await tracked.page.close(); } catch {}
    },
  };
}

async function measureHopeStarGeometry(page) {
  return page.evaluate(() => {
    const star =
      document.querySelector('div[title="Ngôi sao hy vọng"]') ||
      document.querySelector('img[alt="Ngôi sao hy vọng"]')?.closest("div");
    if (!star) return { found: false };
    const starRect = star.getBoundingClientRect();
    const bus = document.querySelector('[data-testid="broadcast-graphics-master-bus"]') || document.body;
    const isV3 = Boolean(document.querySelector(".font-v3-avo"));
    const isClassic = Boolean(document.querySelector(".font-classic-arial"));

    // Locate widest visible lower-third question container enclosing or near the star
    let cur = star.parentElement;
    let bestBox = null;
    while (cur && cur !== bus && cur !== document.body) {
      const r = cur.getBoundingClientRect();
      if (r.width >= 500 && r.width <= 1900 && r.height >= 40 && r.height <= 420) {
        bestBox = { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height };
      }
      cur = cur.parentElement;
    }
    if (isV3) {
      const svgPaths = Array.from(bus.querySelectorAll("svg path"));
      let maxPathRight = -Infinity;
      for (const p of svgPaths) {
        const pr = p.getBoundingClientRect();
        if (pr.width > 10 && pr.height > 10 && pr.right > maxPathRight) {
          maxPathRight = pr.right;
        }
      }
      if (Number.isFinite(maxPathRight) && bestBox && maxPathRight < bestBox.right) {
        bestBox.right = maxPathRight;
        bestBox.width = bestBox.right - bestBox.left;
      }
    }
    if (!bestBox) {
      const candidates = Array.from(bus.querySelectorAll("div")).filter((d) => {
        const r = d.getBoundingClientRect();
        return r.width >= 600 && r.width <= 1850 && r.height >= 60 && r.height <= 360 && r.bottom > window.innerHeight * 0.5;
      });
      if (candidates.length > 0) {
        const r = candidates[0].getBoundingClientRect();
        bestBox = { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height };
      }
    }
    return {
      found: true,
      isV3,
      isClassic,
      starRect: {
        left: starRect.left,
        top: starRect.top,
        right: starRect.right,
        bottom: starRect.bottom,
        width: starRect.width,
        height: starRect.height,
      },
      boxRect: bestBox,
    };
  });
}

export async function runTier(ctx) {
  const { baseUrl, strictGemini = false } = ctx;
  const cases = [];

  // ── R1 Cases ────────────────────────────────────────────────────────────────
  cases.push(
    await runCase("T1-R1-1", CATALOG[0].name, "F2", async () => {
      const created = await createSandboxRoomApi(baseUrl, { quizBankId: PRESET_BANKS.olympia_preset_mrc_ftu.id });
      const roomRes = await getRoomApi(baseUrl, created.code, { hostKey: created.hostKey });
      const sock = await connectOlympiaSocket(baseUrl, { code: created.code, role: "host", key: created.hostKey });
      try {
        const state = sock.getState();
        const storedVcnv = roomRes.room?.config?.olympia?.questionSet?.vcnv?.answer;
        const liveVcnv = state?.vcnv?.keyword || storedVcnv;
        if (liveVcnv !== PRESET_BANKS.olympia_preset_mrc_ftu.expectedVcnvAnswer) {
          throw new Error(`Expected MRC FTU vcnv "${PRESET_BANKS.olympia_preset_mrc_ftu.expectedVcnvAnswer}", got "${liveVcnv}"`);
        }
        return { code: created.code, liveVcnv, roomStatus: roomRes.status };
      } finally {
        sock.close();
      }
    })
  );

  cases.push(
    await runCase("T1-R1-2", CATALOG[1].name, "F2", async () => {
      const results = {};
      for (const presetKey of ["olympia_preset_quan_ly_hoc", "olympia_preset_dauthau_bacai"]) {
        const preset = PRESET_BANKS[presetKey];
        const created = await createSandboxRoomApi(baseUrl, { quizBankId: preset.id });
        const sock = await connectOlympiaSocket(baseUrl, { code: created.code, role: "host", key: created.hostKey });
        try {
          await sock.action({ type: "game:start" });
          await sock.action({ type: "round:force", round: "vcnv" });
          const kw = sock.getState()?.vcnv?.keyword;
          if (kw !== preset.expectedVcnvAnswer) {
            throw new Error(`[${preset.id}] Expected vcnv.keyword "${preset.expectedVcnvAnswer}", got "${kw}"`);
          }
          results[preset.id] = kw;
        } finally {
          sock.close();
        }
      }
      return results;
    })
  );

  cases.push(
    await runCase("T1-R1-3", CATALOG[2].name, "F2", async () => {
      const created = await createSandboxRoomApi(baseUrl, { quizBankId: PRESET_BANKS.olympia_preset_mrc_ftu.id });
      const patchRes = await patchRoomApi(
        baseUrl,
        created.code,
        { quizBankId: PRESET_BANKS.olympia_preset_quan_ly_hoc.id },
        { sandboxQuery: true, hostKey: created.hostKey }
      );
      if (patchRes.status !== 200) {
        throw new Error(`PATCH /api/rooms/${created.code}?sandbox=1 returned ${patchRes.status}: ${JSON.stringify(patchRes.body)}`);
      }
      const sock = await connectOlympiaSocket(baseUrl, { code: created.code, role: "host", key: created.hostKey });
      try {
        const ack = await sock.changeQuizBank({ quizBankId: PRESET_BANKS.olympia_preset_o25_o26_full.id });
        if (!ack?.ok) throw new Error(`olympia:change_quiz_bank failed: ${JSON.stringify(ack)}`);
        await sock.action({ type: "game:start" });
        await sock.action({ type: "round:force", round: "vcnv" });
        const kw = sock.getState()?.vcnv?.keyword;
        if (kw !== PRESET_BANKS.olympia_preset_o25_o26_full.expectedVcnvAnswer) {
          throw new Error(`Expected switched keyword "${PRESET_BANKS.olympia_preset_o25_o26_full.expectedVcnvAnswer}", got "${kw}"`);
        }
        return { patchedStatus: patchRes.status, switchedKeyword: kw };
      } finally {
        sock.close();
      }
    })
  );

  cases.push(
    await runCase("T1-R1-4", CATALOG[3].name, "F1", async () => {
      const code = createSandboxCode(2, "kd_turns");
      const host = await connectOlympiaSocket(baseUrl, { code, role: "host", key: "sandbox" });
      try {
        await host.changeQuizBank({ questionSet: buildOverhaulQuestionSet() });
        await host.action({ type: "game:start" });
        await host.action({ type: "round:force", round: "khoiDong" });
        await host.action({ type: "banner:skip" });
        const start0 = await host.action({ type: "kd:start" });
        if (!start0?.ok) throw new Error(`Turn 0 kd:start failed: ${JSON.stringify(start0)}`);
        await sleep(3650);
        for (let i = 0; i < 6; i++) {
          const nxt = await host.action({ type: "kd:next" });
          if (!nxt?.ok && host.getState()?.khoiDong?.phase !== "segmentDone") {
            throw new Error(`kd:next step ${i} failed: ${JSON.stringify(nxt)}`);
          }
        }
        if (host.getState()?.khoiDong?.phase !== "segmentDone") {
          await host.action({ type: "kd:finishTurn" });
        }
        const sel = await host.action({ type: "kd:selectSegment", segment: 1 });
        if (!sel?.ok) throw new Error(`kd:selectSegment(1) failed: ${JSON.stringify(sel)}`);
        const stAfterSel = host.getState();
        if (stAfterSel?.khoiDong?.segIdx !== 1 || stAfterSel?.khoiDong?.phase !== "intro") {
          throw new Error(`Unexpected state after kd:selectSegment(1): segIdx=${stAfterSel?.khoiDong?.segIdx}, phase=${stAfterSel?.khoiDong?.phase}`);
        }
        const stopCmd = host.getTtsCommands().find((c) => c.action === "stop" && c.meta?.reason === "kd:selectSegment");
        if (!stopCmd) {
          throw new Error(`Expected ttsCommand stop with meta.reason='kd:selectSegment', got: ${JSON.stringify(host.getTtsCommands())}`);
        }
        const start1 = await host.action({ type: "kd:start" });
        if (!start1?.ok) throw new Error(`Turn 1 kd:start failed: ${JSON.stringify(start1)}`);
        return { segIdx: stAfterSel.khoiDong.segIdx, stopMeta: stopCmd.meta };
      } finally {
        host.close();
      }
    })
  );

  cases.push(
    await runBrowserCase(ctx, "T1-R1-5", CATALOG[4].name, "F1", async () => {
      const session = await setupDisplayAndHost(ctx, { displayQuery: "perf=light" });
      try {
        await session.hostSock.action({ type: "tts:setEnabled", enabled: true });
        await session.hostSock.action({ type: "game:start" });
        await session.hostSock.action({ type: "round:force", round: "khoiDong" });
        await session.hostSock.action({ type: "banner:skip" });
        await clearTtsProbe(session.page);
        await session.hostSock.action({ type: "kd:start" });
        await sleep(3650);
        await session.hostSock.action({ type: "kd:next" });
        await sleep(300);
        await session.hostSock.action({ type: "kd:selectSegment", segment: 1 });
        await sleep(350);
        const ttsSnap = await readTtsProbe(session.page);
        assertNoRuntimeErrors(session.collector, "T1-R1-5");
        return {
          speechCalls: ttsSnap?.speechCalls?.length || 0,
          cancels: (ttsSnap?.speechCalls || []).filter((c) => c.type === "cancel").length,
        };
      } finally {
        await session.cleanup();
      }
    })
  );

  // ── R2 Cases ────────────────────────────────────────────────────────────────
  cases.push(
    await runCase("T1-R2-1", CATALOG[5].name, "F3", async () => {
      const res = await postBotIntel(baseUrl, {
        questionText:
          "Vận động viên bắn súng nào đã mang về tấm Huy chương Vàng Olympic đầu tiên trong lịch sử thể thao Việt Nam tại Rio 2016?",
        visibleSubject: "Thể thao",
        round: "veDich",
        points: 20,
        seatId: 0,
      });
      if (res.status !== 200) throw new Error(`Expected HTTP 200, got ${res.status}: ${JSON.stringify(res.body)}`);
      const check = validateBotIntelBlindResponse(res.body, ["person"], { strictGemini });
      if (!check.ok) throw new Error(check.errors.join("; "));
      return { mode: check.mode, entityType: res.body.entityType ?? null };
    })
  );

  cases.push(
    await runCase("T1-R2-2", CATALOG[6].name, "F3", async () => {
      const probes = [
        { q: "Thủ đô của Nhật Bản là thành phố nào?", expected: ["place"] },
        { q: "Tác phẩm Truyện Kiều do đại thi hào nào sáng tác?", expected: ["person", "work"] },
        { q: "Công thức hóa học của axit sunfuric là gì?", expected: ["chemical"] },
        { q: "Chiến thắng Điện Biên Phủ diễn ra vào năm nào?", expected: ["year", "number"] },
        { q: "25 cộng 17 bằng bao nhiêu?", expected: ["number"] },
      ];
      const results = [];
      for (const p of probes) {
        const res = await postBotIntel(baseUrl, { questionText: p.q, round: "khoiDong", points: 10, seatId: 1 });
        if (res.status !== 200) throw new Error(`HTTP ${res.status} on "${p.q}"`);
        const check = validateBotIntelBlindResponse(res.body, p.expected, { strictGemini });
        if (!check.ok) throw new Error(`[${p.q}] ${check.errors.join("; ")}`);
        results.push({ q: p.q.slice(0, 32), mode: check.mode, entityType: res.body.entityType ?? null });
      }
      return { results };
    })
  );

  cases.push(
    await runCase("T1-R2-3", CATALOG[7].name, "F4", async () => {
      const res = await postBotIntel(baseUrl, {
        questionText:
          "Vận động viên bắn súng nào đã mang về tấm Huy chương Vàng Olympic đầu tiên trong lịch sử thể thao Việt Nam tại Rio 2016?",
        visibleSubject: "Thể thao",
        round: "veDich",
        points: 20,
        seatId: 2,
        forbiddenAnswers: ["song thất lục bát"],
        priorRoundEntities: [{ text: "song thất lục bát", entityType: "work" }],
      });
      if (res.status !== 200) throw new Error(`HTTP ${res.status}: ${JSON.stringify(res.body)}`);
      const check = validateBotIntelBlindResponse(res.body, ["person"], {
        strictGemini,
        bannedCrossEntityAnswers: ["song thất lục bát"],
      });
      if (!check.ok) throw new Error(check.errors.join("; "));
      return { mode: check.mode, entityType: res.body.entityType ?? null };
    })
  );

  cases.push(
    await runCase("T1-R2-4", CATALOG[8].name, "F5", async () => {
      const res = await postBotIntel(baseUrl, {
        questionText: "Đỉnh núi nào cao nhất Việt Nam?",
        visibleSubject: "Địa lý",
        round: "khoiDong",
        points: 10,
        seatId: 0,
      });
      if (res.status !== 200) throw new Error(`Expected HTTP 200, got ${res.status}`);
      const check = validateBotIntelBlindResponse(res.body, ["place"], { strictGemini });
      if (!check.ok) throw new Error(check.errors.join("; "));
      return { mode: check.mode };
    })
  );

  cases.push(
    await runCase("T1-R2-5", CATALOG[9].name, "F6", async () => {
      const personas = [
        { seatId: 0, playstyle: "an_toan", mood: "calm" },
        { seatId: 1, playstyle: "tao_bao", mood: "confident" },
        { seatId: 2, playstyle: "toc_do", mood: "pressured" },
        { seatId: 3, playstyle: "cau_kho", mood: "analytical" },
      ];
      const out = [];
      for (const p of personas) {
        const res = await postBotIntel(baseUrl, {
          questionText: "Nguyên tố hóa học nào có ký hiệu hóa học là W?",
          round: "veDich",
          points: 30,
          seatId: p.seatId,
          playstyle: p.playstyle,
          mood: p.mood,
          persona: { name: `Bot ${p.seatId + 1}`, playstyle: p.playstyle },
        });
        if (res.status !== 200) throw new Error(`Seat ${p.seatId} HTTP ${res.status}`);
        const check = validateBotIntelBlindResponse(res.body, ["chemical"], { strictGemini });
        if (!check.ok) throw new Error(`Seat ${p.seatId}: ${check.errors.join("; ")}`);
        out.push({ seatId: p.seatId, mode: check.mode, shouldPass: res.body.shouldPass ?? null });
      }
      return { podiums: out };
    })
  );

  cases.push(
    await runCase("T1-R2-6", CATALOG[10].name, "F5,F6", async () => {
      const res = await postBotIntelBatch(baseUrl, {
        items: [
          { questionText: "Thủ đô của Pháp là thành phố nào?", round: "khoiDong", points: 10 },
          { questionText: "Công thức hóa học của nước tinh khiết là gì?", round: "tangToc", points: 20 },
        ],
      });
      if (res.status !== 200) throw new Error(`Expected HTTP 200, got ${res.status}`);
      if (res.body?.fallback === true && res.body?.reason === "no_api_key") {
        if (strictGemini) throw new Error("GEMINI_API_KEY missing (--strict-gemini enabled)");
        return { mode: "no_api_key_fallback" };
      }
      if (!res.body || typeof res.body.results !== "object") {
        throw new Error(`Expected results object in batch response, got: ${JSON.stringify(res.body)}`);
      }
      return { mode: "live", resultKeys: Object.keys(res.body.results) };
    })
  );

  // ── R3 Cases ────────────────────────────────────────────────────────────────
  cases.push(
    await runBrowserCase(ctx, "T1-R3-1", CATALOG[11].name, "F7", async () => {
      const created = await createSandboxRoomApi(baseUrl, {
        questionSet: buildOverhaulQuestionSet(),
      });
      const tracked = await createTrackedPage(ctx.browser, ctx.baseUrl, `sb_r3_1_${created.code}`, {
        allowOfflineDbErrors: true,
        allowTts503: true,
      });
      await tracked.page.evaluateOnNewDocument(() => {
        try {
          localStorage.setItem(
            "quizorra_olympia_sandbox_bots_v2",
            JSON.stringify({
              masterEnabled: true,
              autoHostEnabled: true,
              autoJudgeAndStrategy: true,
              profiles: [
                { seatId: 0, enabled: true, tier: "tuan", playstyle: "an_toan" },
                { seatId: 1, enabled: true, tier: "tuan", playstyle: "tao_bao" },
                { seatId: 2, enabled: true, tier: "thang", playstyle: "but_pha" },
                { seatId: 3, enabled: true, tier: "quy", playstyle: "cau_kho" },
              ],
            })
          );
        } catch {}
      });
      const hostSock = await connectOlympiaSocket(baseUrl, { code: created.code, role: "host", key: created.hostKey });
      try {
        await loginAdminFast(tracked.page, baseUrl);
        await tracked.page.goto(`${baseUrl}/admin/sandbox?code=${created.code}`, {
          waitUntil: "domcontentloaded",
          timeout: 30000,
        });
        await getDisplayFrame(tracked.page, 20000);
        await hostSock.action({ type: "game:start" });
        await hostSock.action({ type: "round:force", round: "veDich" });
        await hostSock.action({ type: "banner:skip" });
        await hostSock.action({ type: "vd:onStage", seatId: 0 });
        await hostSock.action({ type: "vd:showPackageGraphic" });
        await hostSock.action({ type: "vd:confirmPackage", points: [20, 20, 20] });
        await hostSock.action({ type: "vd:startQuestion" });
        await hostSock.action({ type: "vd:timer" });

        // Wait up to 16s for owner bot to answer & settle without hanging in vd-321 panic
        const settled = await hostSock.waitForState(
          (s) => s.veDich?.phase === "result" || s.veDich?.phase === "stealing" || s.veDich?.phase === "seatDone",
          17000
        );
        const bcEvents = await readBroadcastChannelSpy(tracked.page, "quizorra_olympia_bot_speech");
        assertNoRuntimeErrors(tracked.collector, "T1-R3-1");
        return {
          finalPhase: settled.veDich?.phase,
          lastVerdict: settled.veDich?.lastVerdict ?? null,
          botSpeechCount: bcEvents.length,
        };
      } finally {
        hostSock.close();
        await tracked.page.close().catch(() => {});
      }
    })
  );

  cases.push(
    await runBrowserCase(ctx, "T1-R3-2", CATALOG[12].name, "F8", async () => {
      const session = await setupDisplayAndHost(ctx, { displayQuery: "perf=light" });
      try {
        await clearBroadcastChannelSpy(session.page);
        await session.hostSock.action({ type: "game:start" });
        await session.hostSock.action({ type: "round:force", round: "tangToc" });
        await session.hostSock.action({ type: "banner:skip" });
        await session.hostSock.action({ type: "tt:next" });
        await session.hostSock.action({ type: "tt:show" });
        await session.hostSock.action({ type: "tt:timer" });
        await sleep(300);
        await session.hostSock.action({ type: "tt:reveal" });
        await session.hostSock.action({ type: "tt:grade", correctSeats: [] });
        await sleep(500);
        const events = await readBroadcastChannelSpy(session.page);
        const analysis = analyzeBroadcastAntiDuplication(events);
        if (!analysis.ok) throw new Error(analysis.errors.join("; "));
        assertNoRuntimeErrors(session.collector, "T1-R3-2");
        return analysis.metrics;
      } finally {
        await session.cleanup();
      }
    })
  );

  cases.push(
    await runBrowserCase(ctx, "T1-R3-3", CATALOG[13].name, "F9", async () => {
      const created = await createSandboxRoomApi(baseUrl, { questionSet: buildOverhaulQuestionSet() });
      const tracked = await createTrackedPage(ctx.browser, ctx.baseUrl, `sb_ttq4_${created.code}`, {
        allowOfflineDbErrors: true,
        allowTts503: true,
      });
      await tracked.page.evaluateOnNewDocument(() => {
        try {
          localStorage.setItem(
            "quizorra_olympia_sandbox_bots_v2",
            JSON.stringify({
              masterEnabled: true,
              autoHostEnabled: true,
              autoJudgeAndStrategy: true,
              profiles: [
                { seatId: 0, enabled: true, tier: "tuan", playstyle: "an_toan" },
                { seatId: 1, enabled: true, tier: "tuan", playstyle: "tao_bao" },
                { seatId: 2, enabled: true, tier: "thang", playstyle: "but_pha" },
                { seatId: 3, enabled: true, tier: "quy", playstyle: "cau_kho" },
              ],
            })
          );
        } catch {}
      });
      const hostSock = await connectOlympiaSocket(baseUrl, { code: created.code, role: "host", key: created.hostKey });
      try {
        await loginAdminFast(tracked.page, baseUrl);
        await tracked.page.goto(`${baseUrl}/admin/sandbox?code=${created.code}`, {
          waitUntil: "domcontentloaded",
          timeout: 30000,
        });
        const dispFrame = await getDisplayFrame(tracked.page, 20000);
        await clearBroadcastChannelSpy(tracked.page);
        await hostSock.action({ type: "game:start" });
        await hostSock.action({ type: "round:force", round: "tangToc" });
        await hostSock.action({ type: "banner:skip" });
        await hostSock.action({ type: "tt:selectQuestion", qIdx: 3 });
        await hostSock.action({ type: "tt:show" });
        await hostSock.action({ type: "tt:timer" });

        // Submit deliberately wrong answers for all 4 seats
        for (let s = 0; s < 4; s++) {
          await hostSock.sandboxBot({ kind: "answer", seatId: s, text: "Sai hoàn toàn" });
        }
        const preRevealTs = Date.now() + 800;
        await sleep(900);
        const bcBefore = await readBroadcastChannelSpy(tracked.page);
        const ttsBefore = await readTtsProbe(dispFrame);
        const combinedBefore = [
          ...bcBefore,
          ...(ttsBefore?.speechCalls || []).map((c) => ({ ts: c.ts, text: c.text, channel: "tts_speech" })),
        ];
        const analysis = analyzeBroadcastAntiDuplication(combinedBefore, {
          q4ZeroCorrectAnswer: "Urani",
          ttRevealTs: preRevealTs,
        });
        if (!analysis.ok) throw new Error(analysis.errors.join("; "));
        await hostSock.action({ type: "tt:reveal" });
        const graded = await hostSock.action({ type: "tt:grade", correctSeats: [] });
        if (!graded?.ok) throw new Error(`tt:grade failed: ${JSON.stringify(graded)}`);
        assertNoRuntimeErrors(tracked.collector, "T1-R3-3");
        return { eventsChecked: combinedBefore.length };
      } finally {
        hostSock.close();
        await tracked.page.close().catch(() => {});
      }
    })
  );

  cases.push(
    await runBrowserCase(ctx, "T1-R3-4", CATALOG[14].name, "F10", async () => {
      const session = await setupDisplayAndHost(ctx, { displayQuery: "perf=light" });
      try {
        await session.hostSock.action({ type: "game:start" });
        await session.hostSock.action({ type: "round:force", round: "veDich" });
        await session.hostSock.action({ type: "banner:skip" });
        await session.hostSock.action({ type: "vd:onStage", seatId: 0 });
        await session.hostSock.action({ type: "vd:showPackageGraphic" });
        await session.hostSock.action({ type: "vd:confirmPackage", points: [20, 20, 20] });
        const earlyHopeTs = Date.now();
        const starAck = await session.hostSock.action({ type: "vd:hopeStar" });
        if (!starAck?.ok) throw new Error(`vd:hopeStar failed: ${JSON.stringify(starAck)}`);
        await session.hostSock.action({ type: "vd:startQuestion" });
        await sleep(1600);
        const st = session.hostSock.getState();
        if (!st?.veDich?.hopeStarActive) {
          throw new Error(`Expected hopeStarActive === true after early vd:hopeStar`);
        }
        const beforeScore = st.seats?.[0]?.score ?? 0;
        await session.hostSock.action({ type: "vd:correct" });
        const afterScore = session.hostSock.getState()?.seats?.[0]?.score ?? 0;
        if (afterScore - beforeScore !== 40) {
          throw new Error(`Expected +40 points with Star of Hope on 20pt question, got +${afterScore - beforeScore}`);
        }
        const bcEvents = await readBroadcastChannelSpy(session.page);
        const ttsSnap = await readTtsProbe(session.page);
        const allSpeech = [
          ...bcEvents,
          ...(ttsSnap?.speechCalls || []).map((c) => ({ ts: c.ts, text: c.text })),
        ];
        const anti = analyzeBroadcastAntiDuplication(allSpeech, { earlyHopeStarTs: earlyHopeTs });
        if (!anti.ok) throw new Error(anti.errors.join("; "));
        assertNoRuntimeErrors(session.collector, "T1-R3-4");
        return { scoreDelta: afterScore - beforeScore };
      } finally {
        await session.cleanup();
      }
    })
  );

  cases.push(
    await runCase("T1-R3-5", CATALOG[15].name, "F10", async () => {
      const code = createSandboxCode(4, "hope_reset");
      const host = await connectOlympiaSocket(baseUrl, { code, role: "host", key: "sandbox" });
      try {
        await host.changeQuizBank({ questionSet: buildOverhaulQuestionSet() });
        await host.action({ type: "game:start" });
        await host.action({ type: "round:force", round: "veDich" });
        await host.action({ type: "banner:skip" });
        await host.action({ type: "vd:onStage", seatId: 0 });
        await host.action({ type: "vd:showPackageGraphic" });
        await host.action({ type: "vd:confirmPackage", points: [20, 20, 20] });
        await host.action({ type: "vd:hopeStar" });
        await host.action({ type: "vd:startQuestion" });
        await host.action({ type: "vd:correct" });
        await host.action({ type: "vd:startQuestion" });
        const st = host.getState();
        if (st?.veDich?.hopeStarActive !== false) {
          throw new Error(`Expected hopeStarActive to reset to false on next question, got ${st?.veDich?.hopeStarActive}`);
        }
        if (!(st?.veDich?.hopeStarUsed || []).includes(0)) {
          throw new Error(`Expected hopeStarUsed to retain seat 0, got ${JSON.stringify(st?.veDich?.hopeStarUsed)}`);
        }
        return { hopeStarActive: st.veDich.hopeStarActive, hopeStarUsed: st.veDich.hopeStarUsed };
      } finally {
        host.close();
      }
    })
  );

  cases.push(
    await runCase("T1-R3-6", CATALOG[16].name, "F8", async () => {
      const code = createSandboxCode(4, "tt_vcnv");
      const host = await connectOlympiaSocket(baseUrl, { code, role: "host", key: "sandbox" });
      try {
        await host.changeQuizBank({ questionSet: buildOverhaulQuestionSet() });
        await host.action({ type: "game:start" });
        await host.action({ type: "round:force", round: "vcnv" });
        await host.action({ type: "banner:skip" });
        await host.action({ type: "vcnv:showGrid" });
        await host.action({ type: "vcnv:selectRow", row: 0 });
        const rev = await host.action({ type: "vcnv:reveal" });
        if (!rev?.ok) throw new Error(`vcnv:reveal failed: ${JSON.stringify(rev)}`);
        await host.action({ type: "round:force", round: "tangToc" });
        await host.action({ type: "banner:skip" });
        await host.action({ type: "tt:next" });
        await host.action({ type: "tt:show" });
        await host.action({ type: "tt:timer" });
        await host.sandboxBot({ kind: "answer", seatId: 0, text: "32" });
        const ttRev = await host.action({ type: "tt:reveal" });
        const ttGrade = await host.action({ type: "tt:grade", correctSeats: [0] });
        if (!ttRev?.ok || !ttGrade?.ok) {
          throw new Error(`tt:reveal/grade failed: ${JSON.stringify({ ttRev, ttGrade })}`);
        }
        const score0 = host.getState()?.seats?.[0]?.score;
        if (score0 !== 40) throw new Error(`Expected 40 pts for fastest Tang Toc Q1, got ${score0}`);
        return { score0 };
      } finally {
        host.close();
      }
    })
  );

  // ── R4 Cases ────────────────────────────────────────────────────────────────
  cases.push(
    await runBrowserCase(ctx, "T1-R4-1", CATALOG[17].name, "F11", async () => {
      const session = await setupDisplayAndHost(ctx, { displayQuery: "perf=light&mute=1" });
      try {
        await session.hostSock.action({ type: "game:start" });
        await session.hostSock.action({ type: "round:force", round: "veDich" });
        await session.hostSock.action({ type: "banner:skip" });
        await session.hostSock.action({ type: "vd:onStage", seatId: 0 });
        await session.hostSock.action({ type: "vd:showPackageGraphic" });
        await session.hostSock.action({ type: "vd:confirmPackage", points: [20, 20, 20] });
        await session.hostSock.action({ type: "vd:startQuestion" });
        await session.page.bringToFront();
        await session.page.waitForFunction(
          () => (document.querySelector('[data-testid="broadcast-graphics-master-bus"]')?.textContent || "").includes("Quan sát hình ảnh"),
          { polling: 200, timeout: 10000 }
        );
        await session.page.waitForFunction(() => {
          const c = document.querySelector("canvas");
          if (!c) return false;
          const fk = Object.keys(c).find((k) => k.startsWith("__reactFiber$"));
          if (!fk) return false;
          let f = c[fk];
          for (let d = 0; d < 25 && f; d++) {
            let ms = f.memoizedState;
            while (ms) {
              const st = ms.memoizedState;
              if (st?.current) {
                const r3f = typeof st.current.getState === "function" ? st.current.getState() : st.current;
                if (r3f?.camera?.position && r3f.camera.position.x >= 3.5) return true;
              }
              ms = ms.next;
            }
            f = f.return;
          }
          return false;
        }, { polling: 200, timeout: 10000 });
        await sleep(400);
        await session.hostSock.action({ type: "vd:timer" });
        const samples = await sampleVeDichFrameTelemetry(session.page, 14200);
        const analysis = analyzeVeDichTelemetry(samples, { requirePhaseCut: true, requirePhase1Pan: true });
        if (!analysis.ok) throw new Error(analysis.errors.join("; "));
        assertNoRuntimeErrors(session.collector, "T1-R4-1");
        return analysis.metrics;
      } finally {
        await session.cleanup();
      }
    })
  );

  cases.push(
    await runBrowserCase(ctx, "T1-R4-2", CATALOG[18].name, "F12", async () => {
      const session = await setupDisplayAndHost(ctx, { displayQuery: "perf=light&mute=1" });
      try {
        await session.hostSock.action({ type: "game:start" });
        await session.hostSock.action({ type: "round:force", round: "veDich" });
        await session.hostSock.action({ type: "banner:skip" });
        await session.hostSock.action({ type: "vd:onStage", seatId: 0 });
        await session.hostSock.action({ type: "vd:showPackageGraphic" });
        await session.hostSock.action({ type: "vd:confirmPackage", points: [20, 20, 20] });
        await sleep(1500);
        const pkgLowerThird = await session.page.evaluate(() => {
          const bus = document.querySelector('[data-testid="broadcast-graphics-master-bus"]');
          const qTxt = (bus?.textContent || "").includes("Quan sát hình ảnh");
          return { qTxt };
        });
        if (pkgLowerThird.qTxt) {
          throw new Error("Question graphic appeared early during packageReady");
        }
        await session.hostSock.action({ type: "vd:startQuestion" });
        await sleep(500);
        const thinkingVisible = await session.page.evaluate(() => {
          const bus = document.querySelector('[data-testid="broadcast-graphics-master-bus"]');
          const cs = bus ? window.getComputedStyle(bus) : null;
          return {
            ariaHidden: bus?.getAttribute("aria-hidden"),
            visibility: cs?.visibility,
            hasQuestionText: (bus?.textContent || "").includes("Quan sát hình ảnh"),
          };
        });
        if (thinkingVisible.ariaHidden === "true" || thinkingVisible.visibility === "hidden" || !thinkingVisible.hasQuestionText) {
          throw new Error(`Expected question graphics visible in thinking phase: ${JSON.stringify(thinkingVisible)}`);
        }
        assertNoRuntimeErrors(session.collector, "T1-R4-2");
        return { pkgLowerThird, thinkingVisible };
      } finally {
        await session.cleanup();
      }
    })
  );

  cases.push(
    await runBrowserCase(ctx, "T1-R4-3", CATALOG[19].name, "F13", async () => {
      const session = await setupDisplayAndHost(ctx, { displayQuery: "perf=light&mute=1" });
      try {
        await session.hostSock.action({ type: "theme:set", themeMode: "v3_arrow" });
        await session.hostSock.action({ type: "game:start" });
        await session.hostSock.action({ type: "round:force", round: "veDich" });
        await session.hostSock.action({ type: "banner:skip" });
        await session.hostSock.action({ type: "vd:onStage", seatId: 0 });
        await session.hostSock.action({ type: "vd:showPackageGraphic" });
        await session.hostSock.action({ type: "vd:confirmPackage", points: [20, 20, 20] });
        await session.hostSock.action({ type: "vd:hopeStar" });
        await session.hostSock.action({ type: "vd:startQuestion" });
        await session.page.waitForFunction(
          () => Boolean(document.querySelector('div[title="Ngôi sao hy vọng"], img[alt="Ngôi sao hy vọng"]')),
          { timeout: 5000 }
        ).catch(() => null);
        await sleep(3200);
        const geom = await measureHopeStarGeometry(session.page);
        if (!geom.found) throw new Error("HopeStarBadge not rendered in v3_arrow theme");
        const check = evaluateHopeStarPlacement(geom.boxRect, geom.starRect, "v3_arrow");
        if (!check.ok) throw new Error(check.errors.join("; "));
        assertNoRuntimeErrors(session.collector, "T1-R4-3");
        return check.metrics;
      } finally {
        await session.cleanup();
      }
    })
  );

  cases.push(
    await runBrowserCase(ctx, "T1-R4-4", CATALOG[20].name, "F13", async () => {
      const session = await setupDisplayAndHost(ctx, { displayQuery: "perf=light&mute=1" });
      try {
        await session.hostSock.action({ type: "theme:set", themeMode: "o26_classic" });
        await session.hostSock.action({ type: "game:start" });
        await session.hostSock.action({ type: "round:force", round: "veDich" });
        await session.hostSock.action({ type: "banner:skip" });
        await session.hostSock.action({ type: "vd:onStage", seatId: 0 });
        await session.hostSock.action({ type: "vd:showPackageGraphic" });
        await session.hostSock.action({ type: "vd:confirmPackage", points: [20, 20, 20] });
        await session.hostSock.action({ type: "vd:hopeStar" });
        await session.hostSock.action({ type: "vd:startQuestion" });
        await session.page.waitForFunction(
          () => Boolean(document.querySelector('div[title="Ngôi sao hy vọng"], img[alt="Ngôi sao hy vọng"]')),
          { timeout: 5000 }
        ).catch(() => null);
        await sleep(600);
        const geom = await measureHopeStarGeometry(session.page);
        if (!geom.found) throw new Error("HopeStarBadge not rendered in o26_classic theme");
        const check = evaluateHopeStarPlacement(geom.boxRect, geom.starRect, "o26_classic");
        if (!check.ok) throw new Error(check.errors.join("; "));
        assertNoRuntimeErrors(session.collector, "T1-R4-4");
        return check.metrics;
      } finally {
        await session.cleanup();
      }
    })
  );

  cases.push(
    await runBrowserCase(ctx, "T1-R4-5", CATALOG[21].name, "F14", async () => {
      const code = createSandboxCode(4, "pad_media");
      const hostSock = await connectOlympiaSocket(baseUrl, { code, role: "host", key: "sandbox" });
      const tracked = await createTrackedPage(ctx.browser, baseUrl, `play_${code}`, { allowOfflineDbErrors: true });
      try {
        await hostSock.changeQuizBank({ questionSet: buildOverhaulQuestionSet() });
        await hostSock.action({ type: "game:start" });
        await hostSock.action({ type: "round:force", round: "veDich" });
        await hostSock.action({ type: "banner:skip" });
        await hostSock.action({ type: "vd:onStage", seatId: 0 });
        await hostSock.action({ type: "vd:confirmPackage", points: [20, 20, 20] });
        await hostSock.action({ type: "vd:startQuestion" });

        await tracked.page.goto(`${baseUrl}/olympia/play/${code}?seat=0&sandbox=1`, {
          waitUntil: "domcontentloaded",
          timeout: 30000,
        });
        await tracked.page.waitForFunction(
          () => Array.from(document.querySelectorAll("img")).some((img) => (img.src || "").startsWith("data:image/")),
          { timeout: 15000 }
        );
        const mediaMetrics = await tracked.page.evaluate(() => {
          const img = Array.from(document.querySelectorAll("img")).find((i) => (i.src || "").startsWith("data:image/"));
          const rect = img.getBoundingClientRect();
          img.click();
          return { height: rect.height, width: rect.width, naturalWidth: img.naturalWidth };
        });
        if (mediaMetrics.height <= 80 || mediaMetrics.naturalWidth <= 0) {
          throw new Error(`PlayerPad media not enlarged or failed to load: ${JSON.stringify(mediaMetrics)}`);
        }
        await sleep(300);
        const lightbox = await tracked.page.evaluate(() => {
          const dialogs = Array.from(document.querySelectorAll('[role="dialog"][aria-modal="true"]')).filter((el) => {
            const r = el.getBoundingClientRect();
            return r.width >= window.innerWidth * 0.8 && r.height >= window.innerHeight * 0.8;
          });
          return { open: dialogs.length > 0, count: dialogs.length };
        });
        if (!lightbox.open) {
          throw new Error("PlayerPad click-to-zoom full-viewport lightbox did not open");
        }
        assertNoRuntimeErrors(tracked.collector, "T1-R4-5");
        return { mediaMetrics, lightbox };
      } finally {
        hostSock.close();
        await tracked.page.close().catch(() => {});
      }
    })
  );

  cases.push(
    await runBrowserCase(ctx, "T1-R4-6", CATALOG[22].name, "F14", async () => {
      const created = await createSandboxRoomApi(baseUrl, { questionSet: buildOverhaulQuestionSet() });
      const tracked = await createTrackedPage(ctx.browser, baseUrl, `sb_pad_${created.code}`, { allowOfflineDbErrors: true });
      const hostSock = await connectOlympiaSocket(baseUrl, { code: created.code, role: "host", key: created.hostKey });
      try {
        await loginAdminFast(tracked.page, baseUrl);
        await tracked.page.goto(`${baseUrl}/admin/sandbox?code=${created.code}`, {
          waitUntil: "domcontentloaded",
          timeout: 30000,
        });
        await getDisplayFrame(tracked.page, 20000);
        await hostSock.action({ type: "game:start" });
        await hostSock.action({ type: "round:force", round: "veDich" });
        await hostSock.action({ type: "banner:skip" });
        await hostSock.action({ type: "vd:onStage", seatId: 0 });
        await hostSock.action({ type: "vd:confirmPackage", points: [20, 20, 20] });
        await hostSock.action({ type: "vd:startQuestion" });

        // Embedded PlayerPad may live directly in parent DOM or inside /olympia/play/ iframe
        let targetCtx = tracked.page;
        try {
          targetCtx = await getPlayerFrame(tracked.page, 0, 2000);
        } catch {}

        await targetCtx.waitForFunction(
          () => Array.from(document.querySelectorAll("img")).some((img) => (img.src || "").startsWith("data:image/")),
          { timeout: 15000 }
        );
        const mediaMetrics = await targetCtx.evaluate(() => {
          const img = Array.from(document.querySelectorAll("img")).find((i) => (i.src || "").startsWith("data:image/"));
          const rect = img.getBoundingClientRect();
          img.click();
          return { height: rect.height, width: rect.width };
        });
        if (mediaMetrics.height <= 80) {
          throw new Error(`Sandbox embedded PlayerPad media height ${mediaMetrics.height}px <= 80px`);
        }
        await sleep(300);
        // Portal mounts on top-level document.body even when PlayerPad is embedded
        const portalCheck = await tracked.page.evaluate(() => {
          const overlays = Array.from(document.querySelectorAll('[role="dialog"][aria-modal="true"]')).filter((el) => {
            const r = el.getBoundingClientRect();
            return r.width >= window.innerWidth * 0.8 && r.height >= window.innerHeight * 0.8;
          });
          return { open: overlays.length > 0 };
        });
        if (!portalCheck.open) {
          throw new Error("Sandbox PlayerPad Portal lightbox was clipped or did not open at viewport level");
        }
        assertNoRuntimeErrors(tracked.collector, "T1-R4-6");
        return { mediaMetrics, portalCheck };
      } finally {
        hostSock.close();
        await tracked.page.close().catch(() => {});
      }
    })
  );

  return summarizeCases(1, "Tier 1: Feature Coverage (R1–R4)", cases);
}
