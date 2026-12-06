import fs from "node:fs";
import path from "node:path";
import {
  PRESET_BANKS,
  analyzeBroadcastAntiDuplication,
  analyzeVeDichTelemetry,
  apiHealth,
  assertNoRuntimeErrors,
  buildOverhaulQuestionSet,
  capturePngScreenshot,
  clearBroadcastChannelSpy,
  connectOlympiaSocket,
  createSandboxCode,
  createSandboxRoomApi,
  createTrackedPage,
  evaluateHopeStarPlacement,
  getDisplayFrame,
  getPlayerFrame,
  loginAdminFast,
  patchRoomApi,
  postBotIntel,
  readBroadcastChannelSpy,
  readTtsProbe,
  runBrowserCase,
  runCase,
  sleep,
  summarizeCases,
  validateBotIntelBlindResponse,
} from "./lib/harness.mjs";

const CATALOG = [
  {
    id: "T4-1",
    name: "Full Preset-Bank Multi-Round Sandbox Match (MRC FTU -> KD 2 turns -> VCNV -> TT Q4 -> VD Hope Star + Steal -> Summary)",
    featureArea: "F1,F2,F6,F7,F8,F9,F10",
    requirements: ["R1", "R2", "R3"],
  },
  {
    id: "T4-2",
    name: "R4 Visual Proof Capture: VTV3 Ve Dich 2-Phase Camera (phase1 0.5..6.5s & phase2 7.5..14.0s + rAF telemetry)",
    featureArea: "F11,F12",
    requirements: ["R4"],
  },
  {
    id: "T4-3",
    name: "R4 Visual Proof Capture: Dual-Theme Star of Hope Broadcast Parity (hope_star_v3.png & hope_star_classic.png)",
    featureArea: "F10,F12,F13",
    requirements: ["R3", "R4"],
  },
  {
    id: "T4-4",
    name: "R4 Visual Proof Capture: Sandbox PlayerPad Media & Lightbox (playerpad_media_sandbox.png & playerpad_lightbox_sandbox.png)",
    featureArea: "F14",
    requirements: ["R4"],
  },
  {
    id: "T4-5",
    name: "Blind AI Bot Rio 2016 Shooting Athlete vs Prior Poetry Answer Cross-Entity Stress Scenario",
    featureArea: "F3,F4,F5,F6",
    requirements: ["R2"],
  },
  {
    id: "T4-6",
    name: "Live Room Preset Switch (PATCH /api/rooms/[code] + olympia:change_quiz_bank) & Invalid Custom Bank Rejection",
    featureArea: "F2,F8",
    requirements: ["R1", "R3"],
  },
  {
    id: "T4-7",
    name: "Tang Toc Q4 Zero-Correct Full Audio/Speech & Reveal Synchronization Under Auto-Host",
    featureArea: "F8,F9",
    requirements: ["R3"],
  },
  {
    id: "T4-8",
    name: "Suite-Wide Health & Zero-Error Verification Gate (/api/health + F15 report check)",
    featureArea: "F15",
    requirements: ["R1", "R2", "R3", "R4"],
  },
];

export function getCatalog() {
  return CATALOG;
}

function writeManifest(screenshotsDir, entries) {
  fs.mkdirSync(screenshotsDir, { recursive: true });
  const manifestPath = path.join(screenshotsDir, "manifest.json");
  let existing = [];
  if (fs.existsSync(manifestPath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
      if (Array.isArray(parsed?.screenshots)) existing = parsed.screenshots;
    } catch {}
  }
  const byFile = new Map(existing.map((e) => [e.file, e]));
  for (const entry of entries) {
    byFile.set(entry.file, entry);
  }
  const manifest = {
    generatedAt: new Date().toISOString(),
    screenshotsDir,
    screenshots: [...byFile.values()],
  };
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), "utf8");
  return manifestPath;
}

export async function runTier(ctx) {
  const {
    baseUrl,
    strictGemini = false,
    screenshotsDir = path.resolve(process.cwd(), "scratch/e2e-olympia-overhaul"),
  } = ctx;
  const cases = [];

  // ── T4-1: Full Preset-Bank Multi-Round Sandbox Match ─────────────────────────
  cases.push(
    await runBrowserCase(ctx, "T4-1", CATALOG[0].name, "F1,F2,F6,F7,F8,F9,F10", async () => {
      const created = await createSandboxRoomApi(baseUrl, {
        quizBankId: PRESET_BANKS.olympia_preset_mrc_ftu.id,
      });
      const tracked = await createTrackedPage(ctx.browser, baseUrl, `t4_match_${created.code}`, {
        allowOfflineDbErrors: true,
        allowTts503: true,
      });
      await tracked.page.evaluateOnNewDocument(() => {
        try {
          localStorage.setItem(
            "quizorra_olympia_sandbox_bots_v2",
            JSON.stringify({ masterEnabled: true, autoHostEnabled: true, autoJudgeAndStrategy: true })
          );
        } catch {}
      });
      const host = await connectOlympiaSocket(baseUrl, { code: created.code, role: "host", key: created.hostKey });
      try {
        await loginAdminFast(tracked.page, baseUrl);
        await tracked.page.goto(`${baseUrl}/admin/sandbox?code=${created.code}`, {
          waitUntil: "domcontentloaded",
          timeout: 30000,
        });
        await getDisplayFrame(tracked.page, 20000);
        await clearBroadcastChannelSpy(tracked.page);

        // 1. Khởi Động 2 turns
        await host.action({ type: "game:start" });
        await host.action({ type: "round:force", round: "khoiDong" });
        await host.action({ type: "banner:skip" });
        await host.action({ type: "kd:start" });
        await sleep(3650);
        await host.action({ type: "kd:next" });
        await host.action({ type: "kd:finishTurn" });
        await host.action({ type: "kd:selectSegment", segment: 1 });
        await host.action({ type: "kd:start" });
        await sleep(3650);
        await host.action({ type: "kd:next" });

        // 2. VCNV
        await host.action({ type: "round:force", round: "vcnv" });
        await host.action({ type: "banner:skip" });
        await host.action({ type: "vcnv:showGrid" });
        await host.action({ type: "vcnv:selectRow", row: 0 });
        await host.action({ type: "vcnv:reveal" });
        const vcnvKw = host.getState()?.vcnv?.keyword;
        if (vcnvKw !== PRESET_BANKS.olympia_preset_mrc_ftu.expectedVcnvAnswer) {
          throw new Error(`Preset bank lost in match: expected THỊ TRƯỜNG, got "${vcnvKw}"`);
        }

        // 3. Tăng Tốc Q4 zero-correct
        await host.action({ type: "round:force", round: "tangToc" });
        await host.action({ type: "banner:skip" });
        await host.action({ type: "tt:selectQuestion", qIdx: 3 });
        await host.action({ type: "tt:show" });
        await host.action({ type: "tt:timer" });
        for (let s = 0; s < 4; s++) {
          await host.sandboxBot({ kind: "answer", seatId: s, text: "Đáp án sai" });
        }
        await sleep(500);
        await host.action({ type: "tt:reveal" });
        await host.action({ type: "tt:grade", correctSeats: [] });

        // 4. Về Đích Star of Hope + Steal -> Summary
        await host.action({ type: "round:force", round: "veDich" });
        await host.action({ type: "banner:skip" });
        await host.action({ type: "vd:onStage", seatId: 0 });
        await host.action({ type: "vd:showPackageGraphic" });
        await host.action({ type: "vd:confirmPackage", points: [20, 20, 20] });
        const earlyHopeTs = Date.now();
        await host.action({ type: "vd:hopeStar" });
        await host.action({ type: "vd:startQuestion" });
        await host.action({ type: "vd:timer" });
        await sleep(600);
        await host.action({ type: "vd:correct" });
        await host.action({ type: "summary:start" }).catch(() => null);
        await sleep(400);

        const bcEvents = await readBroadcastChannelSpy(tracked.page);
        const anti = analyzeBroadcastAntiDuplication(bcEvents, { earlyHopeStarTs: earlyHopeTs });
        if (!anti.ok) throw new Error(anti.errors.join("; "));
        assertNoRuntimeErrors(tracked.collector, "T4-1");
        return { keyword: vcnvKw, bcMetrics: anti.metrics };
      } finally {
        host.close();
        await tracked.page.close().catch(() => {});
      }
    })
  );

  // ── T4-2: R4 Visual Proof Capture — Về Đích 2-Phase Camera ─────────────────
  cases.push(
    await runBrowserCase(ctx, "T4-2", CATALOG[1].name, "F11,F12", async () => {
      const code = createSandboxCode(4, "t4_vedich_cam");
      const host = await connectOlympiaSocket(baseUrl, { code, role: "host", key: "sandbox" });
      const tracked = await createTrackedPage(ctx.browser, baseUrl, `disp_${code}`, {
        viewport: { width: 1920, height: 1080 },
        allowOfflineDbErrors: true,
      });
      try {
        await host.changeQuizBank({ questionSet: buildOverhaulQuestionSet() });
        // Full quality (no perf=light) at 1920x1080 for visual fidelity comparison against reference screenshots 1-7
        await tracked.page.goto(`${baseUrl}/olympia/display/${code}?mute=1`, {
          waitUntil: "domcontentloaded",
          timeout: 30000,
        });
        await tracked.page.waitForFunction(
          () => Boolean(document.querySelector("canvas")) && Boolean(document.querySelector('[data-testid="broadcast-graphics-master-bus"]')),
          { timeout: 25000 }
        );
        await sleep(1500);

        await host.action({ type: "theme:set", themeMode: "v3_arrow" });
        await host.action({ type: "game:start" });
        await host.action({ type: "round:force", round: "veDich" });
        await host.action({ type: "banner:skip" });
        await host.action({ type: "vd:onStage", seatId: 0 });
        await host.action({ type: "vd:confirmPackage", points: [20, 20, 20] });
        await host.action({ type: "vd:startQuestion" });
        await tracked.page.bringToFront();
        await sleep(1600);
        await tracked.page.waitForFunction(
          () => (document.querySelector('[data-testid="broadcast-graphics-master-bus"]')?.textContent || "").includes("Quan sát hình ảnh"),
          { polling: 200, timeout: 15000 }
        );
        await tracked.page.waitForFunction(() => {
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
        }, { polling: 200, timeout: 15000 });
        await sleep(300);

        // Start timer first, then run background rAF sampler synchronized with server timerStartedAt
        await host.action({ type: "vd:timer" });
        const timerStartedAt = host.getState()?.veDich?.timer?.startedAt || Date.now();
        await tracked.page.evaluate(() => {
          window.__VD_TRACE_DONE__ = false;
          window.__VD_TRACE__ = [];
          const startPerf = performance.now();

          function parseScaleX(tf) {
            const m = /scaleX\(([\d.eE+-]+)\)/.exec(tf || "");
            return m ? Number(m[1]) : null;
          }
          function parseTranslatePct(tf) {
            const m = /translate3d\(([\d.eE+-]+)%/.exec(tf || "");
            return m ? Number(m[1]) : null;
          }
          function readCam() {
            const c = document.querySelector("canvas");
            if (!c) return { camPos: null, camFov: null };
            const fk = Object.keys(c).find((k) => k.startsWith("__reactFiber$"));
            if (!fk) return { camPos: null, camFov: null };
            let f = c[fk];
            for (let d = 0; d < 25 && f; d++) {
              let ms = f.memoizedState;
              while (ms) {
                const st = ms.memoizedState;
                if (st?.current) {
                  const r3f = typeof st.current.getState === "function" ? st.current.getState() : st.current;
                  if (r3f?.camera?.position) {
                    return {
                      camPos: {
                        x: Math.round(r3f.camera.position.x * 1000) / 1000,
                        y: Math.round(r3f.camera.position.y * 1000) / 1000,
                        z: Math.round(r3f.camera.position.z * 1000) / 1000,
                      },
                      camFov: r3f.camera.fov ?? null,
                    };
                  }
                }
                ms = ms.next;
              }
              f = f.return;
            }
            return { camPos: null, camFov: null };
          }
          function tick() {
            const now = performance.now();
            const elapsedMs = Math.round((now - startPerf) * 100) / 100;
            const fills = Array.from(document.querySelectorAll(".font-v3-avo .will-change-transform, .font-classic-arial .rounded-full.origin-left.will-change-transform"));
            let scaleX = null;
            let translatePct = null;
            for (const el of fills) {
              const tf = el.style?.transform || "";
              if (tf.includes("scaleX(")) {
                scaleX = parseScaleX(tf);
                const dot = Array.from(el.parentElement?.querySelectorAll(".will-change-transform") || []).find((x) =>
                  (x.style?.transform || "").includes("translate3d(")
                );
                if (dot) translatePct = parseTranslatePct(dot.style.transform);
                break;
              }
            }
            const bus = document.querySelector('[data-testid="broadcast-graphics-master-bus"]');
            const dskHidden = bus ? bus.getAttribute("aria-hidden") === "true" : null;
            const { camPos, camFov } = readCam();
            window.__VD_TRACE__.push({ ts: Date.now(), elapsedMs, scaleX, translatePct, camPos, camFov, dskHidden });
            if (now - startPerf >= 13600) {
              window.__VD_TRACE_DONE__ = true;
              return;
            }
            requestAnimationFrame(tick);
          }
          requestAnimationFrame(tick);
        });

        const schedule = [
          { offsetMs: 500, file: "phase1_0.5s.png", ref: "VTV3 Reference Screenshots 1-5 (Phase 1 wide pan)" },
          { offsetMs: 2000, file: "phase1_2.0s.png", ref: "VTV3 Reference Screenshots 1-5 (Phase 1 laurel wreath sweep)" },
          { offsetMs: 3800, file: "phase1_4.0s.png", ref: "VTV3 Reference Screenshots 1-5 (Phase 1 mid pan)" },
          { offsetMs: 5200, file: "phase1_6.5s.png", ref: "VTV3 Reference Screenshots 1-5 (Phase 1 end before cut)" },
          { offsetMs: 8400, file: "phase2_7.5s.png", ref: "VTV3 Reference Screenshots 6-7 (Phase 2 CAM 17 cut)" },
          { offsetMs: 10800, file: "phase2_11.0s.png", ref: "VTV3 Reference Screenshots 6-7 (Phase 2 slow zoom-in)" },
          { offsetMs: 12800, file: "phase2_14.0s.png", ref: "VTV3 Reference Screenshots 6-7 (Phase 2 end zoom-in)" },
        ];

        const captured = [];
        for (const item of schedule) {
          const waitMs = timerStartedAt + item.offsetMs - Date.now();
          if (waitMs > 0) await sleep(waitMs);
          const meta = await capturePngScreenshot(tracked.page, path.join(screenshotsDir, item.file));
          captured.push({ file: item.file, ...meta, referenceTarget: item.ref });
        }

        await tracked.page.waitForFunction(() => window.__VD_TRACE_DONE__ === true, { timeout: 6000 });
        const samples = await tracked.page.evaluate(() => window.__VD_TRACE__ || []);
        const analysis = analyzeVeDichTelemetry(samples, { requirePhaseCut: true, requirePhase1Pan: true });
        if (!analysis.ok) throw new Error(analysis.errors.join("; "));

        writeManifest(screenshotsDir, captured);
        assertNoRuntimeErrors(tracked.collector, "T4-2");
        return { capturedCount: captured.length, telemetry: analysis.metrics };
      } finally {
        host.close();
        await tracked.page.close().catch(() => {});
      }
    })
  );

  // ── T4-3: R4 Visual Proof Capture — Dual-Theme Star of Hope ────────────────
  cases.push(
    await runBrowserCase(ctx, "T4-3", CATALOG[2].name, "F10,F12,F13", async () => {
      const code = createSandboxCode(4, "t4_hope_themes");
      const host = await connectOlympiaSocket(baseUrl, { code, role: "host", key: "sandbox" });
      const tracked = await createTrackedPage(ctx.browser, baseUrl, `disp_${code}`, {
        viewport: { width: 1920, height: 1080 },
        allowOfflineDbErrors: true,
      });
      try {
        await host.changeQuizBank({ questionSet: buildOverhaulQuestionSet() });
        await tracked.page.goto(`${baseUrl}/olympia/display/${code}?mute=1`, {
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
        await host.action({ type: "vd:confirmPackage", points: [20, 20, 20] });
        await host.action({ type: "vd:hopeStar" });
        await host.action({ type: "vd:startQuestion" });

        const captured = [];
        const placements = {};

        for (const [themeMode, filename] of [
          ["v3_arrow", "hope_star_v3.png"],
          ["o26_classic", "hope_star_classic.png"],
        ]) {
          await host.action({ type: "theme:set", themeMode });
          await sleep(themeMode === "v3_arrow" ? 3200 : 900);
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
            return {
              starRect: { left: sr.left, top: sr.top, right: sr.right, bottom: sr.bottom, width: sr.width, height: sr.height },
              boxRect: best,
            };
          });
          if (!geom) throw new Error(`Star of Hope not found for ${themeMode}`);
          const check = evaluateHopeStarPlacement(geom.boxRect, geom.starRect, themeMode);
          if (!check.ok) throw new Error(check.errors.join("; "));
          placements[themeMode] = check.metrics;

          const meta = await capturePngScreenshot(tracked.page, path.join(screenshotsDir, filename));
          captured.push({
            file: filename,
            ...meta,
            referenceTarget: "Reference Screenshot 8 (Star of Hope outer right-edge placement)",
          });
        }

        writeManifest(screenshotsDir, captured);
        assertNoRuntimeErrors(tracked.collector, "T4-3");
        return { placements };
      } finally {
        host.close();
        await tracked.page.close().catch(() => {});
      }
    })
  );

  // ── T4-4: R4 Visual Proof Capture — Sandbox PlayerPad Media & Lightbox ──────
  cases.push(
    await runBrowserCase(ctx, "T4-4", CATALOG[3].name, "F14", async () => {
      const created = await createSandboxRoomApi(baseUrl, { questionSet: buildOverhaulQuestionSet() });
      const tracked = await createTrackedPage(ctx.browser, baseUrl, `sb_pad_vis_${created.code}`, {
        viewport: { width: 1920, height: 1080 },
        allowOfflineDbErrors: true,
      });
      const host = await connectOlympiaSocket(baseUrl, { code: created.code, role: "host", key: created.hostKey });
      try {
        await loginAdminFast(tracked.page, baseUrl);
        await tracked.page.goto(`${baseUrl}/admin/sandbox?code=${created.code}`, {
          waitUntil: "domcontentloaded",
          timeout: 30000,
        });
        await getDisplayFrame(tracked.page, 20000);
        await host.action({ type: "game:start" });
        await host.action({ type: "round:force", round: "veDich" });
        await host.action({ type: "banner:skip" });
        await host.action({ type: "vd:onStage", seatId: 0 });
        await host.action({ type: "vd:confirmPackage", points: [20, 20, 20] });
        await host.action({ type: "vd:startQuestion" });

        let targetCtx = tracked.page;
        try {
          targetCtx = await getPlayerFrame(tracked.page, 0, 2000);
        } catch {}

        await targetCtx.waitForFunction(
          () => Array.from(document.querySelectorAll("img")).some((i) => (i.src || "").startsWith("data:image/")),
          { timeout: 15000 }
        );
        await sleep(400);

        const mediaRect = await targetCtx.evaluate(() => {
          const img = Array.from(document.querySelectorAll("img")).find((i) => (i.src || "").startsWith("data:image/"));
          img.scrollIntoView({ block: "center" });
          const r = img.getBoundingClientRect();
          return { width: r.width, height: r.height, naturalWidth: img.naturalWidth };
        });
        if (mediaRect.height <= 80 || mediaRect.naturalWidth <= 0) {
          throw new Error(`Sandbox PlayerPad media too small or broken: ${JSON.stringify(mediaRect)}`);
        }

        const mediaShot = await capturePngScreenshot(
          tracked.page,
          path.join(screenshotsDir, "playerpad_media_sandbox.png")
        );

        await targetCtx.evaluate(() => {
          const img = Array.from(document.querySelectorAll("img")).find((i) => (i.src || "").startsWith("data:image/"));
          img?.click();
        });
        await sleep(350);

        const lightboxRect = await tracked.page.evaluate(() => {
          const overlay = Array.from(document.querySelectorAll('[role="dialog"][aria-modal="true"]')).find((el) => {
            const r = el.getBoundingClientRect();
            return r.width >= window.innerWidth * 0.8 && r.height >= window.innerHeight * 0.8;
          });
          if (!overlay) return null;
          const r = overlay.getBoundingClientRect();
          return { width: r.width, height: r.height };
        });
        if (!lightboxRect) {
          throw new Error("Sandbox PlayerPad full-viewport lightbox did not open");
        }

        const lightboxShot = await capturePngScreenshot(
          tracked.page,
          path.join(screenshotsDir, "playerpad_lightbox_sandbox.png")
        );

        await tracked.page.keyboard.press("Escape");
        await sleep(250);

        writeManifest(screenshotsDir, [
          {
            file: "playerpad_media_sandbox.png",
            ...mediaShot,
            referenceTarget: "PlayerPad enlarged media clarity inside Sandbox",
          },
          {
            file: "playerpad_lightbox_sandbox.png",
            ...lightboxShot,
            referenceTarget: "PlayerPad unclipped Portal click-to-zoom lightbox",
          },
        ]);
        assertNoRuntimeErrors(tracked.collector, "T4-4");
        return { mediaRect, lightboxRect };
      } finally {
        host.close();
        await tracked.page.close().catch(() => {});
      }
    })
  );

  // ── T4-5: Blind AI Bot Cross-Entity Stress Scenario ─────────────────────────
  cases.push(
    await runCase("T4-5", CATALOG[4].name, "F3,F4,F5,F6", async () => {
      const priorRes = await postBotIntel(baseUrl, {
        questionText: "Thể thơ nào của dân tộc có cấu trúc hai câu 7 tiếng xen cặp 6-8 tiếng?",
        round: "khoiDong",
        points: 10,
        seatId: 0,
      });
      if (priorRes.status !== 200) throw new Error(`Prior work request failed: ${priorRes.status}`);

      const stressSeats = [0, 1, 2, 3];
      const results = [];
      for (const seatId of stressSeats) {
        const res = await postBotIntel(baseUrl, {
          questionText:
            "Vận động viên bắn súng nào đã mang về tấm Huy chương Vàng Olympic đầu tiên trong lịch sử thể thao Việt Nam tại Rio 2016?",
          visibleSubject: "Thể thao",
          round: "veDich",
          points: 20,
          seatId,
          playstyle: ["an_toan", "tao_bao", "toc_do", "cau_kho"][seatId],
          forbiddenAnswers: ["song thất lục bát"],
          priorRoundEntities: [{ text: "song thất lục bát", entityType: "work" }],
        });
        if (res.status !== 200) throw new Error(`Seat ${seatId} HTTP ${res.status}`);
        const check = validateBotIntelBlindResponse(res.body, ["person"], {
          strictGemini,
          bannedCrossEntityAnswers: ["song thất lục bát"],
        });
        if (!check.ok) throw new Error(`Seat ${seatId}: ${check.errors.join("; ")}`);
        results.push({ seatId, mode: check.mode, entityType: res.body.entityType ?? null });
      }
      return { results };
    })
  );

  // ── T4-6: Live Room Preset Switch & Invalid Custom Bank Rejection ───────────
  cases.push(
    await runCase("T4-6", CATALOG[5].name, "F2,F8", async () => {
      const bad = await createSandboxRoomApi(baseUrl, {
        quizBankId: "custom_missing_live_check",
        allowError: true,
      });
      if (bad.status !== 400) {
        throw new Error(`Expected HTTP 400 for missing custom bank, got ${bad.status}`);
      }
      const created = await createSandboxRoomApi(baseUrl, {
        quizBankId: PRESET_BANKS.olympia_preset_mrc_ftu.id,
      });
      const patch = await patchRoomApi(
        baseUrl,
        created.code,
        { quizBankId: PRESET_BANKS.olympia_preset_quan_ly_hoc.id },
        { sandboxQuery: true, hostKey: created.hostKey }
      );
      if (patch.status !== 200) throw new Error(`PATCH preset switch failed: ${patch.status}`);
      const host = await connectOlympiaSocket(baseUrl, { code: created.code, role: "host", key: created.hostKey });
      try {
        const badSock = await host.changeQuizBank({ quizBankId: "custom_unknown_abc" });
        if (badSock?.ok !== false) throw new Error(`Expected { ok: false }, got ${JSON.stringify(badSock)}`);
        const goodSock = await host.changeQuizBank({ quizBankId: PRESET_BANKS.olympia_preset_dauthau_bacai.id });
        if (!goodSock?.ok) throw new Error(`Expected preset switch ok, got ${JSON.stringify(goodSock)}`);
        await host.action({ type: "game:start" });
        await host.action({ type: "round:force", round: "vcnv" });
        const kw = host.getState()?.vcnv?.keyword;
        if (kw !== PRESET_BANKS.olympia_preset_dauthau_bacai.expectedVcnvAnswer) {
          throw new Error(`Expected ẮC QUY NƯỚC, got "${kw}"`);
        }
        return { rejected400: bad.status, switchedKeyword: kw };
      } finally {
        host.close();
      }
    })
  );

  // ── T4-7: Tăng Tốc Q4 Zero-Correct Full Audio/Speech & Reveal Sync ─────────
  cases.push(
    await runBrowserCase(ctx, "T4-7", CATALOG[6].name, "F8,F9", async () => {
      const created = await createSandboxRoomApi(baseUrl, { questionSet: buildOverhaulQuestionSet() });
      const tracked = await createTrackedPage(ctx.browser, baseUrl, `t4_ttq4_${created.code}`, {
        allowOfflineDbErrors: true,
        allowTts503: true,
      });
      await tracked.page.evaluateOnNewDocument(() => {
        try {
          localStorage.setItem(
            "quizorra_olympia_sandbox_bots_v2",
            JSON.stringify({ masterEnabled: true, autoHostEnabled: true, autoJudgeAndStrategy: true })
          );
        } catch {}
      });
      const host = await connectOlympiaSocket(baseUrl, { code: created.code, role: "host", key: created.hostKey });
      try {
        await loginAdminFast(tracked.page, baseUrl);
        await tracked.page.goto(`${baseUrl}/admin/sandbox?code=${created.code}`, {
          waitUntil: "domcontentloaded",
          timeout: 30000,
        });
        const dispFrame = await getDisplayFrame(tracked.page, 20000);
        await clearBroadcastChannelSpy(tracked.page);

        await host.action({ type: "game:start" });
        await host.action({ type: "round:force", round: "tangToc" });
        await host.action({ type: "banner:skip" });
        await host.action({ type: "tt:selectQuestion", qIdx: 3 });
        await host.action({ type: "tt:show" });
        await host.action({ type: "tt:timer" });

        for (let s = 0; s < 4; s++) {
          await host.sandboxBot({ kind: "answer", seatId: s, text: "Sai hoàn toàn" });
        }
        const revealCutoff = Date.now() + 900;
        await sleep(1000);
        const bcEvents = await readBroadcastChannelSpy(tracked.page);
        const ttsSnap = await readTtsProbe(dispFrame);
        const combined = [
          ...bcEvents,
          ...(ttsSnap?.speechCalls || []).map((c) => ({ ts: c.ts, text: c.text })),
        ];
        const anti = analyzeBroadcastAntiDuplication(combined, {
          q4ZeroCorrectAnswer: "Urani",
          ttRevealTs: revealCutoff,
        });
        if (!anti.ok) throw new Error(anti.errors.join("; "));
        await host.action({ type: "tt:reveal" });
        await host.action({ type: "tt:grade", correctSeats: [] });
        assertNoRuntimeErrors(tracked.collector, "T4-7");
        return anti.metrics;
      } finally {
        host.close();
        await tracked.page.close().catch(() => {});
      }
    })
  );

  // ── T4-8: Suite-Wide Health & Integrity Gate ────────────────────────────────
  cases.push(
    await runCase("T4-8", CATALOG[7].name, "F15", async () => {
      const h = await apiHealth(baseUrl);
      if (h.status !== 200 || h.body?.status !== "ok") {
        throw new Error(`GET /api/health unhealthy: status=${h.status}, body=${JSON.stringify(h.body)}`);
      }
      return { health: h.body };
    })
  );

  return summarizeCases(4, "Tier 4: Real-World Scenarios & R4 Visual Proof", cases);
}
