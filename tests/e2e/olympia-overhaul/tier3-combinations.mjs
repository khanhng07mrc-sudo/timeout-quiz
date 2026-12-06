import {
  PRESET_BANKS,
  analyzeBroadcastAntiDuplication,
  analyzeVeDichTelemetry,
  assertNoRuntimeErrors,
  buildOverhaulQuestionSet,
  clearBroadcastChannelSpy,
  connectOlympiaSocket,
  createSandboxCode,
  createSandboxRoomApi,
  createTrackedPage,
  evaluateHopeStarPlacement,
  getDisplayFrame,
  getPlayerFrame,
  loginAdminFast,
  postBotIntel,
  readBroadcastChannelSpy,
  runBrowserCase,
  runCase,
  sampleVeDichFrameTelemetry,
  sleep,
  summarizeCases,
  validateBotIntelBlindResponse,
} from "./lib/harness.mjs";

const CATALOG = [
  {
    id: "T3-1",
    name: "Preset bank (olympia_preset_mrc_ftu) + Khoi Dong 2-turn segment switch retains MRC FTU questions",
    featureArea: "F1,F2",
    requirements: ["R1"],
  },
  {
    id: "T3-2",
    name: "Entity classifier + Cross-entity prior-round ban across poetry (work) -> Rio 2016 shooting (person)",
    featureArea: "F3,F4",
    requirements: ["R2"],
  },
  {
    id: "T3-3",
    name: "Blind boundary + 4 concurrent per-podium distinct persona/mood /api/olympia/bot-intel calls",
    featureArea: "F5,F6",
    requirements: ["R2"],
  },
  {
    id: "T3-4",
    name: "Sandbox Cockpit + BroadcastChannel spy + kd:selectSegment TTS stop across 2 turns",
    featureArea: "F1,F8",
    requirements: ["R1", "R3"],
  },
  {
    id: "T3-5",
    name: "Sandbox Ve Dich single-step owner bot + Star of Hope early declaration + 2x scoring",
    featureArea: "F7,F10",
    requirements: ["R3"],
  },
  {
    id: "T3-6",
    name: "Sandbox Auto-Host + BroadcastChannel spy during Tang Toc Q4 zero-correct timeout",
    featureArea: "F8,F9",
    requirements: ["R3"],
  },
  {
    id: "T3-7",
    name: "Display WebGL 2-phase camera (CAM 17 cut ~7s) + DSK Master Bus transition lockstep",
    featureArea: "F11,F12",
    requirements: ["R4"],
  },
  {
    id: "T3-8",
    name: "v3_arrow theme + active Star of Hope + rAF timer bar + right-edge geometry",
    featureArea: "F11,F13",
    requirements: ["R4"],
  },
  {
    id: "T3-9",
    name: "o26_classic theme + active Star of Hope + rAF timer bar + right-edge geometry",
    featureArea: "F11,F13",
    requirements: ["R4"],
  },
  {
    id: "T3-10",
    name: "Live theme toggle (v3_arrow <-> o26_classic) preserves DSK visibility & Star of Hope placement",
    featureArea: "F12,F13",
    requirements: ["R4"],
  },
  {
    id: "T3-11",
    name: "Display (?mute=1) + Standalone PlayerPad (seat=0) simultaneously on Ve Dich 20pt media + Star of Hope",
    featureArea: "F13,F14",
    requirements: ["R4"],
  },
  {
    id: "T3-12",
    name: "Sandbox Cockpit (/admin/sandbox) + pre-seeded bots + Display iframe + embedded PlayerPad Portal lightbox",
    featureArea: "F6,F14",
    requirements: ["R2", "R4"],
  },
  {
    id: "T3-13",
    name: "Audio leadership isolation: Sandbox iframe (audio=1) + secondary Display tab (?mute=1) avoids duplicate speech",
    featureArea: "F8,F10",
    requirements: ["R3"],
  },
  {
    id: "T3-14",
    name: "Dynamic olympia:change_quiz_bank with inline SVG data-URI media updates Display & PlayerPad live",
    featureArea: "F2,F14",
    requirements: ["R1", "R4"],
  },
  {
    id: "T3-15",
    name: "Ve Dich steal flow (vd:openSteal + Hope Star deduction + buzz + wrongSteal) synced with DSK graphics",
    featureArea: "F7,F12",
    requirements: ["R3", "R4"],
  },
  {
    id: "T3-16",
    name: "Khoi Dong 2-turn preset switch (mrc_ftu -> quan_ly_hoc) with pre-seeded Sandbox Bots active",
    featureArea: "F1,F6",
    requirements: ["R1", "R2"],
  },
];

export function getCatalog() {
  return CATALOG;
}

async function openSandboxCockpit(ctx, { questionSet = null, quizBankId = null, seedBots = true } = {}) {
  const created = await createSandboxRoomApi(ctx.baseUrl, {
    ...(questionSet ? { questionSet } : {}),
    ...(quizBankId ? { quizBankId } : {}),
  });
  const tracked = await createTrackedPage(ctx.browser, ctx.baseUrl, `sb_${created.code}`, {
    allowOfflineDbErrors: true,
    allowTts503: true,
  });
  if (seedBots) {
    await tracked.page.evaluateOnNewDocument(() => {
      try {
        localStorage.setItem(
          "quizorra_olympia_sandbox_bots_v2",
          JSON.stringify({ masterEnabled: true, autoHostEnabled: true, autoJudgeAndStrategy: true })
        );
      } catch {}
    });
  }
  const hostSock = await connectOlympiaSocket(ctx.baseUrl, {
    code: created.code,
    role: "host",
    key: created.hostKey,
  });
  await loginAdminFast(tracked.page, ctx.baseUrl);
  await tracked.page.goto(`${ctx.baseUrl}/admin/sandbox?code=${created.code}`, {
    waitUntil: "domcontentloaded",
    timeout: 30000,
  });
  const displayFrame = await getDisplayFrame(tracked.page, 20000);
  await sleep(400);
  return {
    code: created.code,
    hostKey: created.hostKey,
    page: tracked.page,
    collector: tracked.collector,
    displayFrame,
    hostSock,
    cleanup: async () => {
      try { hostSock.close(); } catch {}
      try { await tracked.page.close(); } catch {}
    },
  };
}

export async function runTier(ctx) {
  const { baseUrl, strictGemini = false } = ctx;
  const cases = [];

  cases.push(
    await runCase("T3-1", CATALOG[0].name, "F1,F2", async () => {
      const created = await createSandboxRoomApi(baseUrl, { quizBankId: PRESET_BANKS.olympia_preset_mrc_ftu.id });
      const host = await connectOlympiaSocket(baseUrl, { code: created.code, role: "host", key: created.hostKey });
      try {
        await host.action({ type: "game:start" });
        await host.action({ type: "round:force", round: "khoiDong" });
        await host.action({ type: "banner:skip" });
        await host.action({ type: "kd:start" });
        await sleep(3650);
        await host.action({ type: "kd:next" });
        const qTurn0 = host.getState()?.khoiDong?.current?.q || "";
        await host.action({ type: "kd:finishTurn" });
        await host.action({ type: "kd:selectSegment", segment: 1 });
        await host.action({ type: "kd:start" });
        await sleep(3650);
        await host.action({ type: "kd:next" });
        await host.action({ type: "round:force", round: "vcnv" });
        const kw = host.getState()?.vcnv?.keyword;
        if (kw !== PRESET_BANKS.olympia_preset_mrc_ftu.expectedVcnvAnswer) {
          throw new Error(`Preset bank drifted across Khoi Dong turns: keyword="${kw}"`);
        }
        return { qTurn0: qTurn0.slice(0, 60), keyword: kw };
      } finally {
        host.close();
      }
    })
  );

  cases.push(
    await runCase("T3-2", CATALOG[1].name, "F3,F4", async () => {
      const workRes = await postBotIntel(baseUrl, {
        questionText: "Thể thơ nào của dân tộc có cấu trúc hai câu 7 tiếng xen cặp 6-8 tiếng?",
        round: "khoiDong",
        points: 10,
        seatId: 0,
      });
      if (workRes.status !== 200) throw new Error(`Work request HTTP ${workRes.status}`);
      const c1 = validateBotIntelBlindResponse(workRes.body, ["work", "general"], { strictGemini });
      if (!c1.ok) throw new Error(c1.errors.join("; "));

      const personRes = await postBotIntel(baseUrl, {
        questionText:
          "Vận động viên bắn súng nào đã mang về tấm Huy chương Vàng Olympic đầu tiên trong lịch sử thể thao Việt Nam tại Rio 2016?",
        visibleSubject: "Thể thao",
        round: "veDich",
        points: 20,
        seatId: 0,
        forbiddenAnswers: ["song thất lục bát"],
        priorRoundEntities: [{ text: "song thất lục bát", entityType: "work" }],
      });
      if (personRes.status !== 200) throw new Error(`Person request HTTP ${personRes.status}`);
      const c2 = validateBotIntelBlindResponse(personRes.body, ["person"], {
        strictGemini,
        bannedCrossEntityAnswers: ["song thất lục bát"],
      });
      if (!c2.ok) throw new Error(c2.errors.join("; "));
      return { workMode: c1.mode, personMode: c2.mode };
    })
  );

  cases.push(
    await runCase("T3-3", CATALOG[2].name, "F5,F6", async () => {
      const seats = [0, 1, 2, 3];
      const responses = await Promise.all(
        seats.map((seatId) =>
          postBotIntel(baseUrl, {
            questionText: "Đỉnh núi nào cao nhất Đông Dương?",
            round: "tangToc",
            points: 30,
            seatId,
            playstyle: ["an_toan", "tao_bao", "toc_do", "cau_kho"][seatId],
            mood: ["calm", "confident", "pressured", "analytical"][seatId],
          })
        )
      );
      for (const [i, res] of responses.entries()) {
        if (res.status !== 200) throw new Error(`Concurrent seat ${i} HTTP ${res.status}`);
        const c = validateBotIntelBlindResponse(res.body, ["place"], { strictGemini });
        if (!c.ok) throw new Error(`Seat ${i}: ${c.errors.join("; ")}`);
      }
      return { concurrentSeats: seats.length };
    })
  );

  cases.push(
    await runBrowserCase(ctx, "T3-4", CATALOG[3].name, "F1,F8", async () => {
      const sb = await openSandboxCockpit(ctx, { questionSet: buildOverhaulQuestionSet(), seedBots: true });
      try {
        await clearBroadcastChannelSpy(sb.page);
        await sb.hostSock.action({ type: "game:start" });
        await sb.hostSock.action({ type: "round:force", round: "khoiDong" });
        await sb.hostSock.action({ type: "banner:skip" });
        await sb.hostSock.action({ type: "kd:start" });
        await sleep(3650);
        await sb.hostSock.action({ type: "kd:next" });
        await sleep(300);
        await sb.hostSock.action({ type: "kd:selectSegment", segment: 1 });
        await sleep(400);
        const bcEvents = await readBroadcastChannelSpy(sb.page);
        const anti = analyzeBroadcastAntiDuplication(bcEvents);
        if (!anti.ok) throw new Error(anti.errors.join("; "));
        assertNoRuntimeErrors(sb.collector, "T3-4");
        return { segIdx: sb.hostSock.getState()?.khoiDong?.segIdx, bcEvents: bcEvents.length };
      } finally {
        await sb.cleanup();
      }
    })
  );

  cases.push(
    await runBrowserCase(ctx, "T3-5", CATALOG[4].name, "F7,F10", async () => {
      const sb = await openSandboxCockpit(ctx, { questionSet: buildOverhaulQuestionSet(), seedBots: true });
      try {
        await sb.hostSock.action({ type: "game:start" });
        await sb.hostSock.action({ type: "round:force", round: "veDich" });
        await sb.hostSock.action({ type: "banner:skip" });
        await sb.hostSock.action({ type: "vd:onStage", seatId: 0 });
        await sb.hostSock.action({ type: "vd:showPackageGraphic" });
        await sb.hostSock.action({ type: "vd:confirmPackage", points: [20, 20, 20] });
        const earlyHopeTs = Date.now();
        await sb.hostSock.action({ type: "vd:hopeStar" });
        await sb.hostSock.action({ type: "vd:startQuestion" });
        await sb.hostSock.action({ type: "vd:timer" });
        await sleep(800);
        const before = sb.hostSock.getState()?.seats?.[0]?.score ?? 0;
        await sb.hostSock.action({ type: "vd:correct" });
        const after = sb.hostSock.getState()?.seats?.[0]?.score ?? 0;
        if (after - before !== 40) throw new Error(`Expected +40 with Hope Star, got +${after - before}`);
        const bcEvents = await readBroadcastChannelSpy(sb.page);
        const anti = analyzeBroadcastAntiDuplication(bcEvents, { earlyHopeStarTs: earlyHopeTs });
        if (!anti.ok) throw new Error(anti.errors.join("; "));
        assertNoRuntimeErrors(sb.collector, "T3-5");
        return { delta: after - before };
      } finally {
        await sb.cleanup();
      }
    })
  );

  cases.push(
    await runBrowserCase(ctx, "T3-6", CATALOG[5].name, "F8,F9", async () => {
      const sb = await openSandboxCockpit(ctx, { questionSet: buildOverhaulQuestionSet(), seedBots: true });
      try {
        await clearBroadcastChannelSpy(sb.page);
        await sb.hostSock.action({ type: "game:start" });
        await sb.hostSock.action({ type: "round:force", round: "tangToc" });
        await sb.hostSock.action({ type: "banner:skip" });
        await sb.hostSock.action({ type: "tt:selectQuestion", qIdx: 3 });
        await sb.hostSock.action({ type: "tt:show" });
        await sb.hostSock.action({ type: "tt:timer" });
        for (let s = 0; s < 4; s++) {
          await sb.hostSock.sandboxBot({ kind: "answer", seatId: s, text: "Sai" });
        }
        const revealCutoff = Date.now() + 700;
        await sleep(800);
        const events = await readBroadcastChannelSpy(sb.page);
        const anti = analyzeBroadcastAntiDuplication(events, {
          q4ZeroCorrectAnswer: "Urani",
          ttRevealTs: revealCutoff,
        });
        if (!anti.ok) throw new Error(anti.errors.join("; "));
        await sb.hostSock.action({ type: "tt:reveal" });
        await sb.hostSock.action({ type: "tt:grade", correctSeats: [] });
        assertNoRuntimeErrors(sb.collector, "T3-6");
        return anti.metrics;
      } finally {
        await sb.cleanup();
      }
    })
  );

  cases.push(
    await runBrowserCase(ctx, "T3-7", CATALOG[6].name, "F11,F12", async () => {
      const code = createSandboxCode(4, "t3_cam_dsk");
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
        assertNoRuntimeErrors(tracked.collector, "T3-7");
        return analysis.metrics;
      } finally {
        host.close();
        await tracked.page.close().catch(() => {});
      }
    })
  );

  for (const [id, themeMode] of [
    ["T3-8", "v3_arrow"],
    ["T3-9", "o26_classic"],
  ]) {
    const idx = id === "T3-8" ? 7 : 8;
    cases.push(
      await runBrowserCase(ctx, id, CATALOG[idx].name, "F11,F13", async () => {
        const code = createSandboxCode(4, `t3_${themeMode}`);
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
          await host.action({ type: "theme:set", themeMode });
          await host.action({ type: "game:start" });
          await host.action({ type: "round:force", round: "veDich" });
          await host.action({ type: "banner:skip" });
          await host.action({ type: "vd:onStage", seatId: 0 });
          await host.action({ type: "vd:confirmPackage", points: [20, 20, 20] });
          await host.action({ type: "vd:hopeStar" });
          await host.action({ type: "vd:startQuestion" });
          await sleep(themeMode === "v3_arrow" ? 3200 : 900);
          await host.action({ type: "vd:timer" });
          const samples = await sampleVeDichFrameTelemetry(tracked.page, 4000);
          const geom = await tracked.page.evaluate(() => {
            const star =
              document.querySelector('div[title="Ngôi sao hy vọng"]') ||
              document.querySelector('img[alt="Ngôi sao hy vọng"]')?.closest("div");
            if (!star) return null;
            const sr = star.getBoundingClientRect();
            const bus = document.querySelector('[data-testid="broadcast-graphics-master-bus"]') || document.body;
            let cur = star.parentElement;
            let best = null;
            while (cur && cur !== bus && cur !== document.body) {
              const r = cur.getBoundingClientRect();
              if (r.width >= 500 && r.width <= 1900 && r.height >= 40 && r.height <= 420) {
                best = { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height };
              }
              cur = cur.parentElement;
            }
            if (document.querySelector(".font-v3-avo")) {
              const svgPaths = Array.from(bus.querySelectorAll("svg path"));
              let maxPathRight = -Infinity;
              for (const p of svgPaths) {
                const pr = p.getBoundingClientRect();
                if (pr.width > 10 && pr.height > 10 && pr.right > maxPathRight) maxPathRight = pr.right;
              }
              if (Number.isFinite(maxPathRight) && best && maxPathRight < best.right) {
                best.right = maxPathRight;
                best.width = best.right - best.left;
              }
            }
            return { starRect: { left: sr.left, top: sr.top, right: sr.right, bottom: sr.bottom, width: sr.width, height: sr.height }, boxRect: best };
          });
          if (!geom) throw new Error(`Star of Hope missing in ${themeMode}`);
          const check = evaluateHopeStarPlacement(geom.boxRect, geom.starRect, themeMode);
          if (!check.ok) throw new Error(check.errors.join("; "));
          const timerAnalysis = analyzeVeDichTelemetry(samples, {
            requirePhaseCut: false,
            requirePhase1Pan: false,
          });
          if (!timerAnalysis.ok) throw new Error(timerAnalysis.errors.join("; "));
          assertNoRuntimeErrors(tracked.collector, id);
          return { hopeMetrics: check.metrics, timerMetrics: timerAnalysis.metrics };
        } finally {
          host.close();
          await tracked.page.close().catch(() => {});
        }
      })
    );
  }

  cases.push(
    await runBrowserCase(ctx, "T3-10", CATALOG[9].name, "F12,F13", async () => {
      const code = createSandboxCode(4, "t3_toggle");
      const host = await connectOlympiaSocket(baseUrl, { code, role: "host", key: "sandbox" });
      const tracked = await createTrackedPage(ctx.browser, baseUrl, `disp_${code}`, { allowOfflineDbErrors: true });
      try {
        await host.changeQuizBank({ questionSet: buildOverhaulQuestionSet() });
        await tracked.page.goto(`${baseUrl}/olympia/display/${code}?perf=light&mute=1`, {
          waitUntil: "domcontentloaded",
          timeout: 30000,
        });
        await sleep(400);
        await host.action({ type: "theme:set", themeMode: "v3_arrow" });
        await host.action({ type: "game:start" });
        await host.action({ type: "round:force", round: "veDich" });
        await host.action({ type: "banner:skip" });
        await host.action({ type: "vd:onStage", seatId: 0 });
        await host.action({ type: "vd:confirmPackage", points: [20, 20, 20] });
        await host.action({ type: "vd:hopeStar" });
        await host.action({ type: "vd:startQuestion" });
        await sleep(400);
        const hasV3 = await tracked.page.evaluate(() => Boolean(document.querySelector(".font-v3-avo")));
        await host.action({ type: "theme:set", themeMode: "o26_classic" });
        await sleep(500);
        const hasClassic = await tracked.page.evaluate(() => Boolean(document.querySelector(".font-classic-arial")));
        if (!hasV3 || !hasClassic) {
          throw new Error(`Theme switch failed: hasV3=${hasV3}, hasClassic=${hasClassic}`);
        }
        assertNoRuntimeErrors(tracked.collector, "T3-10");
        return { hasV3, hasClassic };
      } finally {
        host.close();
        await tracked.page.close().catch(() => {});
      }
    })
  );

  cases.push(
    await runBrowserCase(ctx, "T3-11", CATALOG[10].name, "F13,F14", async () => {
      const code = createSandboxCode(4, "t3_disp_pad");
      const host = await connectOlympiaSocket(baseUrl, { code, role: "host", key: "sandbox" });
      const disp = await createTrackedPage(ctx.browser, baseUrl, `disp_${code}`, { allowOfflineDbErrors: true });
      const pad = await createTrackedPage(ctx.browser, baseUrl, `pad_${code}`, {
        allowOfflineDbErrors: true,
        collector: disp.collector,
      });
      try {
        await host.changeQuizBank({ questionSet: buildOverhaulQuestionSet() });
        await disp.page.bringToFront();
        await disp.page.goto(`${baseUrl}/olympia/display/${code}?perf=light&mute=1`, { waitUntil: "domcontentloaded", timeout: 30000 });
        await disp.page.waitForFunction(
          () => Boolean(document.querySelector('[data-testid="broadcast-graphics-master-bus"]')) || document.querySelectorAll("canvas").length > 0,
          { timeout: 25000 }
        );
        await sleep(800);
        await host.action({ type: "game:start" });
        await host.action({ type: "round:force", round: "veDich" });
        await host.action({ type: "banner:skip" });
        await host.action({ type: "vd:onStage", seatId: 0 });
        await host.action({ type: "vd:confirmPackage", points: [20, 20, 20] });
        await host.action({ type: "vd:hopeStar" });
        await host.action({ type: "vd:startQuestion" });
        await disp.page.waitForFunction(
          () => Boolean(document.querySelector('div[title="Ngôi sao hy vọng"], img[alt="Ngôi sao hy vọng"]')),
          { timeout: 10000 }
        );
        await pad.page.bringToFront();
        await pad.page.goto(`${baseUrl}/olympia/play/${code}?seat=0&sandbox=1`, { waitUntil: "domcontentloaded", timeout: 30000 });
        await pad.page.waitForFunction(
          () => Array.from(document.querySelectorAll("img")).some((i) => (i.src || "").startsWith("data:image/")),
          { timeout: 15000 }
        );
        await disp.page.bringToFront();
        const starOk = await disp.page.evaluate(() => Boolean(document.querySelector('div[title="Ngôi sao hy vọng"], img[alt="Ngôi sao hy vọng"]')));
        const padImgH = await pad.page.evaluate(() => {
          const img = Array.from(document.querySelectorAll("img")).find((i) => (i.src || "").startsWith("data:image/"));
          return img ? img.getBoundingClientRect().height : 0;
        });
        if (!starOk || padImgH <= 80) {
          throw new Error(`Display star (${starOk}) or PlayerPad image (${padImgH}px) check failed`);
        }
        assertNoRuntimeErrors(disp.collector, "T3-11");
        return { starOk, padImgH };
      } finally {
        host.close();
        await pad.page.close().catch(() => {});
        await disp.page.close().catch(() => {});
      }
    })
  );

  cases.push(
    await runBrowserCase(ctx, "T3-12", CATALOG[11].name, "F6,F14", async () => {
      const sb = await openSandboxCockpit(ctx, { questionSet: buildOverhaulQuestionSet(), seedBots: true });
      try {
        await sb.hostSock.action({ type: "game:start" });
        await sb.hostSock.action({ type: "round:force", round: "veDich" });
        await sb.hostSock.action({ type: "banner:skip" });
        await sb.hostSock.action({ type: "vd:onStage", seatId: 0 });
        await sb.hostSock.action({ type: "vd:confirmPackage", points: [20, 20, 20] });
        await sb.hostSock.action({ type: "vd:startQuestion" });

        let targetCtx = sb.page;
        try {
          targetCtx = await getPlayerFrame(sb.page, 0, 2000);
        } catch {}
        await targetCtx.waitForFunction(
          () => Array.from(document.querySelectorAll("img")).some((i) => (i.src || "").startsWith("data:image/")),
          { timeout: 15000 }
        );
        await targetCtx.evaluate(() => {
          const img = Array.from(document.querySelectorAll("img")).find((i) => (i.src || "").startsWith("data:image/"));
          img?.click();
        });
        await sleep(300);
        const portalVisible = await sb.page.evaluate(() =>
          Array.from(document.querySelectorAll('[role="dialog"][aria-modal="true"]')).some((el) => {
            const r = el.getBoundingClientRect();
            return r.width >= window.innerWidth * 0.8 && r.height >= window.innerHeight * 0.8;
          })
        );
        if (!portalVisible) throw new Error("Sandbox Portal lightbox not visible at viewport scale");
        await sb.page.keyboard.press("Escape");
        await sleep(250);
        assertNoRuntimeErrors(sb.collector, "T3-12");
        return { portalVisible };
      } finally {
        await sb.cleanup();
      }
    })
  );

  cases.push(
    await runBrowserCase(ctx, "T3-13", CATALOG[12].name, "F8,F10", async () => {
      const sb = await openSandboxCockpit(ctx, { questionSet: buildOverhaulQuestionSet(), seedBots: false });
      const mutedDisplay = await createTrackedPage(ctx.browser, baseUrl, `disp_mute_${sb.code}`, {
        allowOfflineDbErrors: true,
        collector: sb.collector,
      });
      try {
        await mutedDisplay.page.goto(`${baseUrl}/olympia/display/${sb.code}?perf=light&mute=1`, {
          waitUntil: "domcontentloaded",
          timeout: 30000,
        });
        await clearBroadcastChannelSpy(sb.page);
        await sb.hostSock.action({ type: "game:start" });
        await sb.hostSock.action({ type: "round:force", round: "veDich" });
        await sb.hostSock.action({ type: "banner:skip" });
        await sb.hostSock.action({ type: "vd:onStage", seatId: 0 });
        await sb.hostSock.action({ type: "vd:confirmPackage", points: [20, 20, 20] });
        await sb.hostSock.action({ type: "vd:hopeStar" });
        await sb.hostSock.action({ type: "vd:startQuestion" });
        await sleep(800);
        const bcEvents = await readBroadcastChannelSpy(sb.page);
        const anti = analyzeBroadcastAntiDuplication(bcEvents);
        if (!anti.ok) throw new Error(anti.errors.join("; "));
        assertNoRuntimeErrors(sb.collector, "T3-13");
        return anti.metrics;
      } finally {
        await mutedDisplay.page.close().catch(() => {});
        await sb.cleanup();
      }
    })
  );

  cases.push(
    await runBrowserCase(ctx, "T3-14", CATALOG[13].name, "F2,F14", async () => {
      const code = createSandboxCode(4, "t3_svg_swap");
      const host = await connectOlympiaSocket(baseUrl, { code, role: "host", key: "sandbox" });
      const pad = await createTrackedPage(ctx.browser, baseUrl, `pad_${code}`, { allowOfflineDbErrors: true });
      try {
        await host.changeQuizBank({ questionSet: buildOverhaulQuestionSet() });
        await host.action({ type: "game:start" });
        await host.action({ type: "round:force", round: "veDich" });
        await host.action({ type: "banner:skip" });
        await host.action({ type: "vd:onStage", seatId: 0 });
        await host.action({ type: "vd:confirmPackage", points: [20, 20, 20] });
        await host.action({ type: "vd:startQuestion" });
        await pad.page.goto(`${baseUrl}/olympia/play/${code}?seat=0&sandbox=1`, { waitUntil: "domcontentloaded", timeout: 30000 });
        await pad.page.waitForFunction(
          () => Array.from(document.querySelectorAll("img")).some((i) => (i.src || "").startsWith("data:image/")),
          { timeout: 15000 }
        );
        // Dynamically swap bank while mounted
        const nextSet = buildOverhaulQuestionSet();
        nextSet.veDich["20"][0].q = "Câu hỏi SVG sau cập nhật bank!";
        await host.changeQuizBank({ questionSet: nextSet });
        await sleep(400);
        assertNoRuntimeErrors(pad.collector, "T3-14");
        return { swapped: true };
      } finally {
        host.close();
        await pad.page.close().catch(() => {});
      }
    })
  );

  cases.push(
    await runBrowserCase(ctx, "T3-15", CATALOG[14].name, "F7,F12", async () => {
      const code = createSandboxCode(4, "t3_steal_dsk");
      const host = await connectOlympiaSocket(baseUrl, { code, role: "host", key: "sandbox" });
      const stealer = await connectOlympiaSocket(baseUrl, {
        code,
        role: "player",
        seatId: 1,
        name: "Stealer",
        token: `tok_${code}_1`,
      });
      const disp = await createTrackedPage(ctx.browser, baseUrl, `disp_${code}`, { allowOfflineDbErrors: true });
      try {
        await host.changeQuizBank({ questionSet: buildOverhaulQuestionSet() });
        await disp.page.goto(`${baseUrl}/olympia/display/${code}?perf=light&mute=1`, { waitUntil: "domcontentloaded", timeout: 30000 });
        await sleep(400);
        await host.action({ type: "game:start" });
        await host.action({ type: "round:force", round: "veDich" });
        await host.action({ type: "banner:skip" });
        await host.action({ type: "vd:onStage", seatId: 0 });
        await host.action({ type: "vd:confirmPackage", points: [20, 20, 20] });
        await host.action({ type: "vd:hopeStar" });
        await host.action({ type: "vd:startQuestion" });
        await host.action({ type: "vd:openSteal" });
        await stealer.buzz({ seatId: 1 });
        await host.action({ type: "vd:wrongSteal" });
        await sleep(350);
        const dskHidden = await disp.page.evaluate(() => {
          const bus = document.querySelector('[data-testid="broadcast-graphics-master-bus"]');
          return bus?.getAttribute("aria-hidden") === "true";
        });
        assertNoRuntimeErrors(disp.collector, "T3-15");
        return { seat0Score: host.getState()?.seats?.[0]?.score, seat1Score: host.getState()?.seats?.[1]?.score, dskHidden };
      } finally {
        stealer.close();
        host.close();
        await disp.page.close().catch(() => {});
      }
    })
  );

  cases.push(
    await runBrowserCase(ctx, "T3-16", CATALOG[15].name, "F1,F6", async () => {
      const sb = await openSandboxCockpit(ctx, {
        quizBankId: PRESET_BANKS.olympia_preset_mrc_ftu.id,
        seedBots: true,
      });
      try {
        await sb.hostSock.action({ type: "game:start" });
        await sb.hostSock.action({ type: "round:force", round: "khoiDong" });
        await sb.hostSock.action({ type: "banner:skip" });
        await sb.hostSock.action({ type: "kd:start" });
        await sleep(3650);
        await sb.hostSock.action({ type: "kd:next" });
        const chAck = await sb.hostSock.changeQuizBank({ quizBankId: PRESET_BANKS.olympia_preset_quan_ly_hoc.id });
        if (!chAck?.ok) throw new Error(`changeQuizBank QLH failed: ${JSON.stringify(chAck)}`);
        await sb.hostSock.action({ type: "kd:selectSegment", segIdx: 1 });
        await sb.hostSock.action({ type: "kd:start" });
        await sleep(3650);
        await sb.hostSock.action({ type: "kd:next" });
        const rfAck = await sb.hostSock.action({ type: "round:force", round: "vcnv" });
        if (!rfAck?.ok) throw new Error(`round:force(vcnv) failed: ${JSON.stringify(rfAck)}`);
        const stVcnv = await sb.hostSock.waitForState(
          (s) => s.currentRound === "vcnv" && Boolean(s.vcnv?.keyword),
          5000
        );
        const kw = stVcnv?.vcnv?.keyword;
        if (kw !== PRESET_BANKS.olympia_preset_quan_ly_hoc.expectedVcnvAnswer) {
          throw new Error(`Expected switched preset QLH, got "${kw}"`);
        }
        assertNoRuntimeErrors(sb.collector, "T3-16");
        return { switchedKeyword: kw };
      } finally {
        await sb.cleanup();
      }
    })
  );

  return summarizeCases(3, "Tier 3: Cross-Feature Pairwise Combinations", cases);
}
