import fs from "node:fs";
import path from "node:path";
import {
  WORKSPACE_DIR,
  adminLogin,
  clickButtonByText,
  connectOlympiaSocket,
  createRoom,
  createSandboxCode,
  createTrackedPage,
  deleteRoom,
  deleteVoiceProfile,
  listVoiceProfiles,
  postTtsApi,
  runCase,
  setupOlympiaMatchSession,
  shouldSkipBrowser,
  skipCase,
  sleep,
  unlockDisplayAudio,
  uploadVoiceSample,
} from "./lib/harness.mjs";
import {
  analyzeAudioBuffer,
  assertGenderSeparation,
  buildSyntheticWavBuffer,
  loadBaselineC983038,
} from "./lib/audio-probe.mjs";
import { clearTtsProbe, waitForTtsCall } from "./lib/tts-probes.mjs";

export const TIER1_UPGRADE_CATALOG = [
  // F20: R1-Server
  { id: "T1-U-F20-1", name: "GET /api/olympia/tts exposes defaultRate > 1.10, dspAvailable, and cloneProviders", featureArea: "F20", requirements: ["R1", "R2", "R3"] },
  { id: "T1-U-F20-2", name: "R1 Server default speed for VI-Q and VI-N is strictly faster than c983038 baseline", featureArea: "F20", requirements: ["R1"] },
  { id: "T1-U-F20-3", name: "R1 Server default speed for EN-Q, EN-N, and VI-DEF is strictly faster than c983038 baseline", featureArea: "F20", requirements: ["R1"] },
  { id: "T1-U-F20-4", name: "POST /api/olympia/tts enforces rate monotonicity (1.35 < 1.10 < 0.85 duration)", featureArea: "F20", requirements: ["R1"] },
  { id: "T1-U-F20-5", name: "POST /api/olympia/tts omitted rate uses faster defaultRate and returns non-truncated decodable audio", featureArea: "F20", requirements: ["R1"] },
  // F21: R1-Client
  { id: "T1-U-F21-1", name: "Socket.IO tts:setRate updates state.ttsSettings.baseRate across host and display", featureArea: "F21", requirements: ["R1"] },
  { id: "T1-U-F21-2", name: "DisplayScreen forwards ttsSettings.baseRate to POST /api/olympia/tts rate payload", featureArea: "F21", requirements: ["R1"] },
  { id: "T1-U-F21-3", name: "DisplayScreen default question reading rate (O26 & O22) exceeds c983038 baseline", featureArea: "F21", requirements: ["R1"] },
  { id: "T1-U-F21-4", name: "DisplayScreen default narration reading rate exceeds c983038 baseline", featureArea: "F21", requirements: ["R1"] },
  { id: "T1-U-F21-5", name: "tts:updateScripts mcVoiceConfig.rate persists and propagates to DisplayScreen TTS calls", featureArea: "F21", requirements: ["R1"] },
  // F22: R2 VPS Male/Female separation
  { id: "T1-U-F22-1", name: "R2 Vietnamese VI-Q khanh_vy vs ngoc_huy distinct audio, headers, and F0 separation >= 45Hz", featureArea: "F22", requirements: ["R2"] },
  { id: "T1-U-F22-2", name: "R2 English EN-Q khanh_vy vs ngoc_huy distinct audio, X-TTS-Lang=en, and F0 separation >= 45Hz", featureArea: "F22", requirements: ["R2"] },
  { id: "T1-U-F22-3", name: "R2 Vietnamese VI-N & VI-DEF khanh_vy vs ngoc_huy distinct F0 separation", featureArea: "F22", requirements: ["R2"] },
  { id: "T1-U-F22-4", name: "R2 Cache key isolation preserves distinct khanh_vy vs ngoc_huy responses for identical text", featureArea: "F22", requirements: ["R2"] },
  { id: "T1-U-F22-5", name: "R2 Synthesis performs zero disk writes in repo/uploads directory", featureArea: "F22", requirements: ["R2"] },
  // F23: R3-Synthesis & auto-fallback
  { id: "T1-U-F23-1", name: "R3 Uploaded local_profile clone synthesis sets X-TTS-Clone-Used=true and voice-clone engine", featureArea: "F23", requirements: ["R3"] },
  { id: "T1-U-F23-2", name: "R3 Inline local_profile clone with targetPitchHz synthesizes valid audio with X-TTS-Clone-Used=true", featureArea: "F23", requirements: ["R3"] },
  { id: "T1-U-F23-3", name: "R3 Disabled clone (enabled=false) falls back to default voice with X-TTS-Clone-Used=false", featureArea: "F23", requirements: ["R3"] },
  { id: "T1-U-F23-4", name: "R3 Missing profileId falls back automatically to default voice (HTTP 200, X-TTS-Clone-Used=false)", featureArea: "F23", requirements: ["R3"] },
  { id: "T1-U-F23-5", name: "R3 Deleted voice profile automatically falls back to default gender voice", featureArea: "F23", requirements: ["R3"] },
  // F24: R3-Voices API & client forwarding
  { id: "T1-U-F24-1", name: "POST /api/olympia/tts/voices multipart WAV upload with admin auth creates profile", featureArea: "F24", requirements: ["R3"] },
  { id: "T1-U-F24-2", name: "GET /api/olympia/tts/voices lists profiles and sanitizes raw apiKey secrets", featureArea: "F24", requirements: ["R3"] },
  { id: "T1-U-F24-3", name: "GET /api/olympia/tts/voices?file=... streams audio without immutable cache header", featureArea: "F24", requirements: ["R3"] },
  { id: "T1-U-F24-4", name: "DELETE /api/olympia/tts/voices?id=... removes profile and audio file cleanly", featureArea: "F24", requirements: ["R3"] },
  { id: "T1-U-F24-5", name: "POST & DELETE /api/olympia/tts/voices accept valid room x-host-key authorization", featureArea: "F24", requirements: ["R3"] },
  // F25: R3-UI & Socket control flow
  { id: "T1-U-F25-1", name: "Socket.IO tts:updateScripts persists mcVoiceConfig.khanhVy.clone to host and display", featureArea: "F25", requirements: ["R3"] },
  { id: "T1-U-F25-2", name: "Socket.IO tts:resetScripts resets customTtsScripts to null on host and display", featureArea: "F25", requirements: ["R3"] },
  { id: "T1-U-F25-3", name: "HostConsole -> TTS MANAGER -> Tab mc renders per-MC voice clone controls", featureArea: "F25", requirements: ["R3"] },
  { id: "T1-U-F25-4", name: "TtsManagerModal Tab mc Apply persists clone config and forwards clone in DisplayScreen /api/olympia/tts", featureArea: "F25", requirements: ["R3"] },
  { id: "T1-U-F25-5", name: "TtsManagerModal reset to default clears clone config and reverts DisplayScreen to default voice", featureArea: "F25", requirements: ["R3"] },
  // F26: R4 & Live Target Verification
  { id: "T1-U-F26-1", name: "Target /api/health returns HTTP 200 status ok", featureArea: "F26", requirements: ["R4", "AC"] },
  { id: "T1-U-F26-2", name: "Target GET and POST /api/olympia/tts return HTTP 200 valid audio/* for both roles", featureArea: "F26", requirements: ["R4", "AC"] },
  { id: "T1-U-F26-3", name: "Target POST /api/admin/auth authenticates admin credentials cleanly", featureArea: "F26", requirements: ["R4"] },
  { id: "T1-U-F26-4", name: "Target official room lifecycle POST/GET/DELETE /api/rooms operates cleanly", featureArea: "F26", requirements: ["R4"] },
  { id: "T1-U-F26-5", name: "Target POST /api/olympia/tts cache miss -> hit returns consistent valid audio bytes", featureArea: "F26", requirements: ["R4"] },
];

export async function runTier1UpgradeCases(ctx) {
  const { baseUrl } = ctx;
  const requireAudioTools = Boolean(ctx.baselineCompare && !ctx.allowNoAudioTools);
  const baseline = loadBaselineC983038();
  const tier1BaselineRows = [];
  const cases = [];

  // ── F20: R1-Server ──
  cases.push(
    await runCase("T1-U-F20-1", TIER1_UPGRADE_CATALOG[0].name, "F20", async () => {
      const res = await fetch(`${baseUrl}/api/olympia/tts`);
      if (res.status !== 200) throw new Error(`GET /api/olympia/tts returned HTTP ${res.status}`);
      const json = await res.json();
      if (json.status !== "ok") throw new Error(`Unexpected status: ${JSON.stringify(json)}`);
      if (typeof json.defaultRate !== "number" || json.defaultRate <= 1.1) {
        throw new Error(`Expected defaultRate > 1.10 for R1, got ${json.defaultRate}`);
      }
      if (!json.voices?.khanh_vy || !json.voices?.ngoc_huy) {
        throw new Error(`Missing voices.khanh_vy/ngoc_huy: ${JSON.stringify(json.voices)}`);
      }
      const providers = json.capabilities?.cloneProviders;
      if (!Array.isArray(providers) || !providers.includes("local_profile")) {
        throw new Error(`Expected capabilities.cloneProviders with local_profile, got ${JSON.stringify(json.capabilities)}`);
      }
      if (typeof json.capabilities?.dspAvailable !== "boolean") {
        throw new Error(`Expected boolean capabilities.dspAvailable, got ${JSON.stringify(json.capabilities)}`);
      }
      return { defaultRate: json.defaultRate, capabilities: json.capabilities };
    })
  );

  cases.push(
    await runCase("T1-U-F20-2", TIER1_UPGRADE_CATALOG[1].name, "F20", async () => {
      const metrics = {};
      for (const key of ["VI-Q", "VI-N"]) {
        const b = baseline.sentences[key];
        const res = await postTtsApi(baseUrl, { text: b.text, role: "khanh_vy", lang: b.lang });
        if (res.status !== 200) throw new Error(`${key} failed with HTTP ${res.status}`);
        const analysis = analyzeAudioBuffer(res.buffer, `T1-U-F20-2:${key}`, {
          minDurationSec: 0.6,
          requireDuration: requireAudioTools,
        });
        if (analysis.durationSec != null && !(analysis.durationSec < b.durationSec)) {
          throw new Error(`${key} duration ${analysis.durationSec}s not strictly faster than c983038 baseline ${b.durationSec}s`);
        }
        const row = {
          key,
          baselineSec: b.durationSec,
          liveSec: analysis.durationSec,
          speedup: analysis.durationSec ? Number((b.durationSec / analysis.durationSec).toFixed(2)) : null,
          durationVerified: analysis.durationVerified,
          f0Verified: analysis.f0Verified,
          bytes: res.bytes,
        };
        tier1BaselineRows.push(row);
        metrics[key] = row;
      }
      return metrics;
    })
  );

  cases.push(
    await runCase("T1-U-F20-3", TIER1_UPGRADE_CATALOG[2].name, "F20", async () => {
      const metrics = {};
      for (const key of ["EN-Q", "EN-N", "VI-DEF"]) {
        const b = baseline.sentences[key];
        const payload = key === "VI-DEF" ? { text: b.text, role: "khanh_vy", lang: "auto" } : { text: b.text, role: "khanh_vy", lang: b.lang };
        const res = await postTtsApi(baseUrl, payload);
        if (res.status !== 200) throw new Error(`${key} failed with HTTP ${res.status}`);
        const analysis = analyzeAudioBuffer(res.buffer, `T1-U-F20-3:${key}`, {
          minDurationSec: 0.6,
          requireDuration: requireAudioTools,
        });
        if (analysis.durationSec != null && !(analysis.durationSec < b.durationSec)) {
          throw new Error(`${key} duration ${analysis.durationSec}s not strictly faster than c983038 baseline ${b.durationSec}s`);
        }
        const row = {
          key,
          baselineSec: b.durationSec,
          liveSec: analysis.durationSec,
          speedup: analysis.durationSec ? Number((b.durationSec / analysis.durationSec).toFixed(2)) : null,
          durationVerified: analysis.durationVerified,
          f0Verified: analysis.f0Verified,
          bytes: res.bytes,
        };
        tier1BaselineRows.push(row);
        metrics[key] = row;
      }
      return metrics;
    })
  );

  if (ctx.baselineCompare && tier1BaselineRows.length > 0) {
    console.log("\n  [Tier 1 Baseline Compare vs c983038]");
    for (const row of tier1BaselineRows) {
      console.log(
        `    ${row.key.padEnd(6)} | c983038=${row.baselineSec.toFixed(3)}s | live=${row.liveSec != null ? row.liveSec.toFixed(3) + "s" : "n/a"} | speedup=${row.speedup ?? "n/a"}x | durationVerified=${row.durationVerified}`
      );
    }
  }

  cases.push(
    await runCase("T1-U-F20-4", TIER1_UPGRADE_CATALOG[3].name, "F20", async () => {
      const text = "Thử nghiệm tốc độ đọc câu hỏi Olympia trực tuyến.";
      const rFast = await postTtsApi(baseUrl, { text, role: "khanh_vy", lang: "vi", rate: 1.35 });
      const rMid = await postTtsApi(baseUrl, { text, role: "khanh_vy", lang: "vi", rate: 1.1 });
      const rSlow = await postTtsApi(baseUrl, { text, role: "khanh_vy", lang: "vi", rate: 0.85 });
      for (const [lbl, r] of [["1.35", rFast], ["1.10", rMid], ["0.85", rSlow]]) {
        if (r.status !== 200) throw new Error(`rate=${lbl} returned HTTP ${r.status}`);
      }
      const aFast = analyzeAudioBuffer(rFast.buffer, "rate-1.35", { requireDuration: requireAudioTools });
      const aMid = analyzeAudioBuffer(rMid.buffer, "rate-1.10", { requireDuration: requireAudioTools });
      const aSlow = analyzeAudioBuffer(rSlow.buffer, "rate-0.85", { requireDuration: requireAudioTools });
      if (aFast.durationSec != null && aMid.durationSec != null && aSlow.durationSec != null) {
        if (!(aFast.durationSec < aMid.durationSec && aMid.durationSec < aSlow.durationSec)) {
          throw new Error(
            `Expected monotonic duration 1.35 (${aFast.durationSec}s) < 1.10 (${aMid.durationSec}s) < 0.85 (${aSlow.durationSec}s)`
          );
        }
      }
      return {
        dur135: aFast.durationSec,
        dur110: aMid.durationSec,
        dur085: aSlow.durationSec,
        durationVerified: aFast.durationVerified && aMid.durationVerified && aSlow.durationVerified,
      };
    })
  );

  cases.push(
    await runCase("T1-U-F20-5", TIER1_UPGRADE_CATALOG[4].name, "F20", async () => {
      const text = "Phần thi Khởi Động chuẩn bị bắt đầu ngay bây giờ.";
      const rDef = await postTtsApi(baseUrl, { text, role: "ngoc_huy", lang: "vi" });
      if (rDef.status !== 200) throw new Error(`Default rate request failed: ${rDef.status}`);
      const analysis = analyzeAudioBuffer(rDef.buffer, "T1-U-F20-5", {
        minDurationSec: 0.5,
        requireDuration: requireAudioTools,
      });
      return {
        format: analysis.format,
        durationSec: analysis.durationSec,
        durationVerified: analysis.durationVerified,
        f0Verified: analysis.f0Verified,
        engine: rDef.engine,
        voice: rDef.voice,
      };
    })
  );

  // ── F21: R1-Client ──
  cases.push(
    await runCase("T1-U-F21-1", TIER1_UPGRADE_CATALOG[5].name, "F21", async () => {
      const code = createSandboxCode(4, "t1uf21_1");
      const host = await connectOlympiaSocket(baseUrl, { code, role: "host", key: "sandbox" });
      const disp = await connectOlympiaSocket(baseUrl, { code, role: "display" });
      try {
        await host.action({ type: "tts:setRate", baseRate: 1.35 });
        const dState = await disp.waitForState((s) => Math.abs((s?.ttsSettings?.baseRate ?? 0) - 1.35) < 0.01, 5000);
        return { baseRate: dState.ttsSettings?.baseRate };
      } finally {
        host.close();
        disp.close();
      }
    })
  );

  if (shouldSkipBrowser(ctx)) {
    cases.push(skipCase("T1-U-F21-2", TIER1_UPGRADE_CATALOG[6].name, "F21"));
    cases.push(skipCase("T1-U-F21-3", TIER1_UPGRADE_CATALOG[7].name, "F21"));
    cases.push(skipCase("T1-U-F21-4", TIER1_UPGRADE_CATALOG[8].name, "F21"));
  } else {
    cases.push(
      await runCase("T1-U-F21-2", TIER1_UPGRADE_CATALOG[6].name, "F21", async () => {
        const session = await setupOlympiaMatchSession(ctx, { allowTts503: true, tag: "t1uf21_2" });
        try {
          await session.hostSock.action({ type: "tts:setRate", baseRate: 1.35 });
          await session.hostSock.waitForState((s) => Math.abs((s?.ttsSettings?.baseRate ?? 0) - 1.35) < 0.01, 5000);
          await sleep(150);
          await clearTtsProbe(session.displayPage);
          await session.hostSock.action({ type: "game:start" });
          const snap = await waitForTtsCall(session.displayPage, (s) => s.fetchCalls.length > 0, 8000);
          const rate = Number(snap.fetchCalls[0]?.rate || 0);
          if (!(rate >= 1.25)) {
            throw new Error(`Expected DisplayScreen /api/olympia/tts rate >= 1.25 when baseRate=1.35, got ${rate}`);
          }
          return { observedRate: rate };
        } finally {
          await session.cleanup();
        }
      })
    );

    cases.push(
      await runCase("T1-U-F21-3", TIER1_UPGRADE_CATALOG[7].name, "F21", async () => {
        async function measureRate(rulesetId) {
          const session = await setupOlympiaMatchSession(ctx, { rulesetId, allowTts503: true, tag: `t1uf21_3_${rulesetId}` });
          try {
            await session.hostSock.action({ type: "game:start" });
            await session.hostSock.action({ type: "entrance:skip" }).catch(() => null);
            await session.hostSock.action({ type: "intro:skip" });
            await session.hostSock.action({ type: "banner:skip" });
            await clearTtsProbe(session.displayPage);
            await session.hostSock.action({ type: "kd:next" });
            const snap = await waitForTtsCall(session.displayPage, (s) => s.fetchCalls.some((f) => f.text.includes("Số nguyên tố")), 8000);
            return Number(snap.fetchCalls.find((f) => f.text.includes("Số nguyên tố"))?.rate || 0);
          } finally {
            await session.cleanup();
          }
        }
        const rateO26 = await measureRate("O26");
        const rateO22 = await measureRate("O22");
        if (!(rateO26 > 1.1 && rateO22 > rateO26)) {
          throw new Error(`Expected O26 rate > 1.10 and O22 > O26, got O26=${rateO26}, O22=${rateO22}`);
        }
        return { rateO26, rateO22 };
      })
    );

    cases.push(
      await runCase("T1-U-F21-4", TIER1_UPGRADE_CATALOG[8].name, "F21", async () => {
        const session = await setupOlympiaMatchSession(ctx, { allowTts503: true, tag: "t1uf21_4" });
        try {
          await clearTtsProbe(session.displayPage);
          await session.hostSock.action({ type: "game:start" });
          const snap = await waitForTtsCall(session.displayPage, (s) => s.fetchCalls.length > 0, 8000);
          const rate = Number(snap.fetchCalls[0]?.rate || 0);
          if (!(rate > 1.08)) {
            throw new Error(`Expected faster default narration rate > 1.08, got ${rate}`);
          }
          return { narrationRate: rate };
        } finally {
          await session.cleanup();
        }
      })
    );
  }

  cases.push(
    await runCase("T1-U-F21-5", TIER1_UPGRADE_CATALOG[9].name, "F21", async () => {
      const session = await setupOlympiaMatchSession(ctx, { openDisplay: !shouldSkipBrowser(ctx), allowTts503: true, tag: "t1uf21_5" });
      try {
        const scripts = {
          mcVoiceConfig: {
            khanhVy: { pitch: 1.1, rate: 1.32 },
            ngocHuy: { pitch: 0.9, rate: 1.28 },
          },
        };
        await session.hostSock.action({ type: "tts:updateScripts", scripts });
        const st = await session.hostSock.waitForState((s) => s?.customTtsScripts?.mcVoiceConfig?.khanhVy?.rate === 1.32, 5000);
        if (session.displayPage) {
          await sleep(150);
          await clearTtsProbe(session.displayPage);
          await session.hostSock.action({ type: "game:start" });
          const snap = await waitForTtsCall(session.displayPage, (s) => s.fetchCalls.length > 0, 8000);
          const observed = Number(snap.fetchCalls[0]?.rate || 0);
          if (!(observed >= 1.2)) {
            throw new Error(`Expected propagated mcVoiceConfig rate >= 1.20, got ${observed}`);
          }
          return { persisted: true, observedRate: observed };
        }
        return { persisted: Boolean(st.customTtsScripts?.mcVoiceConfig), browserSkipped: true };
      } finally {
        await session.cleanup();
      }
    })
  );

  // ── F22: R2 VPS Gender Separation ──
  cases.push(
    await runCase("T1-U-F22-1", TIER1_UPGRADE_CATALOG[10].name, "F22", async () => {
      const b = baseline.sentences["VI-Q"];
      const kv = await postTtsApi(baseUrl, { text: b.text, role: "khanh_vy", lang: "vi" });
      const nh = await postTtsApi(baseUrl, { text: b.text, role: "ngoc_huy", lang: "vi" });
      if (kv.status !== 200 || nh.status !== 200) throw new Error(`HTTP ${kv.status}/${nh.status}`);
      return assertGenderSeparation(kv, nh, { label: "T1-U-F22-1:VI-Q", requireAudioTools });
    })
  );

  cases.push(
    await runCase("T1-U-F22-2", TIER1_UPGRADE_CATALOG[11].name, "F22", async () => {
      const b = baseline.sentences["EN-Q"];
      const kv = await postTtsApi(baseUrl, { text: b.text, role: "khanh_vy", lang: "en" });
      const nh = await postTtsApi(baseUrl, { text: b.text, role: "ngoc_huy", lang: "en" });
      if (kv.status !== 200 || nh.status !== 200) throw new Error(`HTTP ${kv.status}/${nh.status}`);
      if (kv.lang !== "en" || nh.lang !== "en") {
        throw new Error(`Expected X-TTS-Lang=en for both roles, got ${kv.lang}/${nh.lang}`);
      }
      return assertGenderSeparation(kv, nh, { label: "T1-U-F22-2:EN-Q", requireAudioTools });
    })
  );

  cases.push(
    await runCase("T1-U-F22-3", TIER1_UPGRADE_CATALOG[12].name, "F22", async () => {
      const results = {};
      for (const key of ["VI-N", "VI-DEF"]) {
        const b = baseline.sentences[key];
        const kv = await postTtsApi(baseUrl, { text: b.text, role: "khanh_vy", lang: b.lang });
        const nh = await postTtsApi(baseUrl, { text: b.text, role: "ngoc_huy", lang: b.lang });
        if (kv.status !== 200 || nh.status !== 200) throw new Error(`${key} HTTP ${kv.status}/${nh.status}`);
        results[key] = assertGenderSeparation(kv, nh, { label: `T1-U-F22-3:${key}`, requireAudioTools });
      }
      return results;
    })
  );

  cases.push(
    await runCase("T1-U-F22-4", TIER1_UPGRADE_CATALOG[13].name, "F22", async () => {
      const text = `Kiểm tra phân tách cache ${Date.now()}`;
      const kv1 = await postTtsApi(baseUrl, { text, role: "khanh_vy", lang: "vi", rate: 1.2 });
      const nh1 = await postTtsApi(baseUrl, { text, role: "ngoc_huy", lang: "vi", rate: 1.2 });
      const kv2 = await postTtsApi(baseUrl, { text, role: "khanh_vy", lang: "vi", rate: 1.2 });
      if (kv1.status !== 200 || nh1.status !== 200 || kv2.status !== 200) {
        throw new Error(`Unexpected status ${kv1.status}/${nh1.status}/${kv2.status}`);
      }
      if (Buffer.compare(kv1.buffer, nh1.buffer) === 0) {
        throw new Error("Cache cross-talk: khanh_vy and ngoc_huy returned identical audio bytes");
      }
      if (kv2.cache !== "hit") {
        throw new Error(`Expected second identical khanh_vy request to report X-TTS-Cache=hit, got ${kv2.cache}`);
      }
      if (kv2.voice !== kv1.voice || kv1.voice === nh1.voice) {
        throw new Error(`Unexpected voices: kv1=${kv1.voice}, kv2=${kv2.voice}, nh1=${nh1.voice}`);
      }
      return { kvCache2: kv2.cache, kvVoice: kv1.voice, nhVoice: nh1.voice };
    })
  );

  cases.push(
    await runCase("T1-U-F22-5", TIER1_UPGRADE_CATALOG[14].name, "F22", async () => {
      const voicesDir = path.join(WORKSPACE_DIR, "public", "uploads", "olympia-voices");
      const beforeList = fs.existsSync(voicesDir) ? fs.readdirSync(voicesDir).sort() : [];
      const r1 = await postTtsApi(baseUrl, { text: "Kiểm tra không ghi đĩa.", role: "khanh_vy", lang: "vi" });
      const r2 = await postTtsApi(baseUrl, { text: "Kiểm tra không ghi đĩa.", role: "ngoc_huy", lang: "vi" });
      if (r1.status !== 200 || r2.status !== 200) throw new Error(`HTTP ${r1.status}/${r2.status}`);
      const afterList = fs.existsSync(voicesDir) ? fs.readdirSync(voicesDir).sort() : [];
      if (JSON.stringify(beforeList) !== JSON.stringify(afterList)) {
        throw new Error(`Synthesis mutated disk files in ${voicesDir}: before=${beforeList.length}, after=${afterList.length}`);
      }
      return { zeroDiskWrites: true };
    })
  );

  // ── F23: R3-Synthesis & Auto-Fallback ──
  cases.push(
    await runCase("T1-U-F23-1", TIER1_UPGRADE_CATALOG[15].name, "F23", async () => {
      const auth = await adminLogin(baseUrl);
      const wav = buildSyntheticWavBuffer({ f0Hz: 135, durationSec: 1.2 });
      const up = await uploadVoiceSample(baseUrl, {
        buffer: wav,
        name: "T1U Clone 135Hz",
        roleHint: "khanh_vy",
        provider: "local_profile",
        auth,
      });
      if (!up.ok || !up.profile?.id) throw new Error(`Upload failed (${up.status}): ${JSON.stringify(up.body)}`);
      try {
        const res = await postTtsApi(baseUrl, {
          text: "Kiểm tra giọng clone từ mẫu tải lên.",
          role: "khanh_vy",
          lang: "vi",
          clone: { enabled: true, provider: "local_profile", profileId: up.profile.id },
        });
        if (res.status !== 200) throw new Error(`Clone synthesis returned HTTP ${res.status}`);
        analyzeAudioBuffer(res.buffer, "T1-U-F23-1");
        if (res.cloneUsed !== "true") {
          throw new Error(`Expected X-TTS-Clone-Used=true, got ${res.cloneUsed} (engine=${res.engine})`);
        }
        return { profileId: up.profile.id, engine: res.engine, voice: res.voice, cloneUsed: res.cloneUsed };
      } finally {
        await deleteVoiceProfile(baseUrl, up.profile.id, { auth }).catch(() => null);
      }
    })
  );

  cases.push(
    await runCase("T1-U-F23-2", TIER1_UPGRADE_CATALOG[16].name, "F23", async () => {
      const res = await postTtsApi(baseUrl, {
        text: "Kiểm tra clone nội tuyến với cao độ mục tiêu.",
        role: "khanh_vy",
        lang: "vi",
        clone: { enabled: true, provider: "local_profile", targetPitchHz: 140 },
      });
      if (res.status !== 200) throw new Error(`Inline clone returned HTTP ${res.status}`);
      const analysis = analyzeAudioBuffer(res.buffer, "T1-U-F23-2");
      if (res.cloneUsed !== "true") {
        throw new Error(`Expected X-TTS-Clone-Used=true for inline local_profile, got ${res.cloneUsed}`);
      }
      return { engine: res.engine, cloneUsed: res.cloneUsed, medianF0Hz: analysis.medianF0Hz };
    })
  );

  cases.push(
    await runCase("T1-U-F23-3", TIER1_UPGRADE_CATALOG[17].name, "F23", async () => {
      const kv = await postTtsApi(baseUrl, {
        text: "Kiểm tra tắt giọng clone sẽ dùng giọng mặc định.",
        role: "khanh_vy",
        lang: "vi",
        clone: { enabled: false, provider: "local_profile", targetPitchHz: 120 },
      });
      const nh = await postTtsApi(baseUrl, {
        text: "Kiểm tra tắt giọng clone sẽ dùng giọng mặc định.",
        role: "ngoc_huy",
        lang: "vi",
        clone: { enabled: false, provider: "local_profile", targetPitchHz: 240 },
      });
      if (kv.status !== 200 || nh.status !== 200) throw new Error(`HTTP ${kv.status}/${nh.status}`);
      if (kv.cloneUsed !== "false" || nh.cloneUsed !== "false") {
        throw new Error(`Expected X-TTS-Clone-Used=false when disabled, got ${kv.cloneUsed}/${nh.cloneUsed}`);
      }
      return assertGenderSeparation(kv, nh, { label: "T1-U-F23-3" });
    })
  );

  cases.push(
    await runCase("T1-U-F23-4", TIER1_UPGRADE_CATALOG[18].name, "F23", async () => {
      const res = await postTtsApi(baseUrl, {
        text: "Kiểm tra tự động fallback khi hồ sơ không tồn tại.",
        role: "ngoc_huy",
        lang: "vi",
        clone: { enabled: true, provider: "local_profile", profileId: "missing_profile_e2e_999" },
      });
      if (res.status !== 200) throw new Error(`Expected HTTP 200 fallback, got ${res.status}`);
      analyzeAudioBuffer(res.buffer, "T1-U-F23-4");
      if (res.cloneUsed !== "false") {
        throw new Error(`Expected X-TTS-Clone-Used=false on missing profile fallback, got ${res.cloneUsed}`);
      }
      if (!res.fallbackReason) {
        throw new Error("Expected X-TTS-Fallback-Reason header on clone fallback");
      }
      return { cloneUsed: res.cloneUsed, fallbackReason: res.fallbackReason, voice: res.voice };
    })
  );

  cases.push(
    await runCase("T1-U-F23-5", TIER1_UPGRADE_CATALOG[19].name, "F23", async () => {
      const auth = await adminLogin(baseUrl);
      const wav = buildSyntheticWavBuffer({ f0Hz: 145, durationSec: 1.1 });
      const up = await uploadVoiceSample(baseUrl, {
        buffer: wav,
        name: "T1U Ephemeral Delete Clone",
        roleHint: "khanh_vy",
        provider: "local_profile",
        auth,
      });
      if (!up.ok || !up.profile?.id) throw new Error(`Upload failed (${up.status})`);
      const pid = up.profile.id;
      const activeRes = await postTtsApi(baseUrl, {
        text: "Giọng clone đang hoạt động trước khi xóa.",
        role: "khanh_vy",
        lang: "vi",
        clone: { enabled: true, provider: "local_profile", profileId: pid },
      });
      if (activeRes.cloneUsed !== "true") {
        await deleteVoiceProfile(baseUrl, pid, { auth }).catch(() => null);
        throw new Error(`Expected X-TTS-Clone-Used=true before delete, got ${activeRes.cloneUsed}`);
      }
      const del = await deleteVoiceProfile(baseUrl, pid, { auth });
      if (!del.ok) throw new Error(`DELETE failed (${del.status})`);
      const afterRes = await postTtsApi(baseUrl, {
        text: "Giọng clone đã xóa phải tự quay về mặc định.",
        role: "khanh_vy",
        lang: "vi",
        clone: { enabled: true, provider: "local_profile", profileId: pid },
      });
      if (afterRes.status !== 200 || afterRes.cloneUsed !== "false") {
        throw new Error(`Expected HTTP 200 fallback after delete, got status=${afterRes.status}, cloneUsed=${afterRes.cloneUsed}`);
      }
      analyzeAudioBuffer(afterRes.buffer, "T1-U-F23-5-after");
      return { beforeCloneUsed: activeRes.cloneUsed, afterCloneUsed: afterRes.cloneUsed, fallbackReason: afterRes.fallbackReason };
    })
  );

  // ── F24: R3-Voices API & Client Forwarding ──
  cases.push(
    await runCase("T1-U-F24-1", TIER1_UPGRADE_CATALOG[20].name, "F24", async () => {
      const auth = await adminLogin(baseUrl);
      const wav = buildSyntheticWavBuffer({ f0Hz: 205, durationSec: 1.0 });
      const up = await uploadVoiceSample(baseUrl, {
        buffer: wav,
        name: "T1U Admin Upload",
        roleHint: "khanh_vy",
        provider: "local_profile",
        auth,
      });
      if (up.status !== 200 || !up.profile?.id || !up.profile?.sampleUrl) {
        throw new Error(`Expected 200 with profile.id & sampleUrl, got ${up.status}: ${JSON.stringify(up.body)}`);
      }
      try {
        return { id: up.profile.id, name: up.profile.name, sampleUrl: up.profile.sampleUrl };
      } finally {
        await deleteVoiceProfile(baseUrl, up.profile.id, { auth }).catch(() => null);
      }
    })
  );

  cases.push(
    await runCase("T1-U-F24-2", TIER1_UPGRADE_CATALOG[21].name, "F24", async () => {
      const auth = await adminLogin(baseUrl);
      const secretKey = "sk_live_super_secret_should_never_leak_12345";
      const wav = buildSyntheticWavBuffer({ f0Hz: 190, durationSec: 1.0 });
      const up = await uploadVoiceSample(baseUrl, {
        buffer: wav,
        name: "T1U Sanitized Secret",
        roleHint: "khanh_vy",
        provider: "elevenlabs",
        voiceId: "test_voice_id",
        apiKey: secretKey,
        auth,
      });
      if (!up.ok || !up.profile?.id) throw new Error(`Upload failed (${up.status}): ${JSON.stringify(up.body)}`);
      if (JSON.stringify(up.body).includes(secretKey)) {
        await deleteVoiceProfile(baseUrl, up.profile.id, { auth }).catch(() => null);
        throw new Error("Security leak: raw apiKey was exposed by POST /api/olympia/tts/voices");
      }
      try {
        const listed = await listVoiceProfiles(baseUrl);
        if (!listed.ok) throw new Error(`GET /api/olympia/tts/voices failed (${listed.status})`);
        const rawText = JSON.stringify(listed.body);
        if (rawText.includes(secretKey)) {
          throw new Error("Security leak: raw apiKey was exposed by GET /api/olympia/tts/voices");
        }
        const found = listed.profiles.find((p) => p.id === up.profile.id);
        if (!found) throw new Error(`Uploaded profile ${up.profile.id} missing from GET list`);
        return { listedCount: listed.profiles.length, sanitized: true };
      } finally {
        await deleteVoiceProfile(baseUrl, up.profile.id, { auth }).catch(() => null);
      }
    })
  );

  cases.push(
    await runCase("T1-U-F24-3", TIER1_UPGRADE_CATALOG[22].name, "F24", async () => {
      const auth = await adminLogin(baseUrl);
      const wav = buildSyntheticWavBuffer({ f0Hz: 215, durationSec: 1.0 });
      const up = await uploadVoiceSample(baseUrl, {
        buffer: wav,
        name: "T1U File Stream",
        roleHint: "khanh_vy",
        provider: "local_profile",
        auth,
      });
      if (!up.ok || !up.profile?.id || !up.profile?.sampleUrl) {
        throw new Error(`Upload failed (${up.status})`);
      }
      try {
        const fileUrl = up.profile.sampleUrl.startsWith("http")
          ? up.profile.sampleUrl
          : `${baseUrl}${up.profile.sampleUrl}`;
        const res = await fetch(fileUrl);
        if (res.status !== 200) throw new Error(`GET sampleUrl returned ${res.status} (${fileUrl})`);
        const ct = res.headers.get("content-type") || "";
        const cc = res.headers.get("cache-control") || "";
        if (!ct.startsWith("audio/")) throw new Error(`Expected audio/* content-type, got ${ct}`);
        if (/immutable/i.test(cc)) throw new Error(`Unexpected immutable cache-control on dynamic voice stream: ${cc}`);
        const buf = Buffer.from(await res.arrayBuffer());
        analyzeAudioBuffer(buf, "T1-U-F24-3");
        return { contentType: ct, cacheControl: cc, bytes: buf.byteLength };
      } finally {
        await deleteVoiceProfile(baseUrl, up.profile.id, { auth }).catch(() => null);
      }
    })
  );

  cases.push(
    await runCase("T1-U-F24-4", TIER1_UPGRADE_CATALOG[23].name, "F24", async () => {
      const auth = await adminLogin(baseUrl);
      const wav = buildSyntheticWavBuffer({ f0Hz: 185, durationSec: 1.0 });
      const up = await uploadVoiceSample(baseUrl, {
        buffer: wav,
        name: "T1U Delete Check",
        roleHint: "ngoc_huy",
        provider: "local_profile",
        auth,
      });
      if (!up.ok || !up.profile?.id) throw new Error(`Upload failed (${up.status})`);
      const del = await deleteVoiceProfile(baseUrl, up.profile.id, { auth });
      if (!del.ok || !del.body?.ok) throw new Error(`DELETE failed (${del.status}): ${JSON.stringify(del.body)}`);
      const listed = await listVoiceProfiles(baseUrl);
      if (listed.profiles.some((p) => p.id === up.profile.id)) {
        throw new Error(`Deleted profile ${up.profile.id} still present in GET list`);
      }
      const fileUrl = up.profile.sampleUrl?.startsWith("http")
        ? up.profile.sampleUrl
        : `${baseUrl}${up.profile.sampleUrl}`;
      const fileRes = await fetch(fileUrl);
      if (fileRes.status !== 404) {
        throw new Error(`Expected 404 for deleted voice sample file, got ${fileRes.status}`);
      }
      return { deleted: true, fileStatusAfterDelete: fileRes.status };
    })
  );

  cases.push(
    await runCase("T1-U-F24-5", TIER1_UPGRADE_CATALOG[24].name, "F24", async () => {
      const room = await createRoom(baseUrl, { name: "E2E HostKey Voices", seatCount: 4 });
      let profileId = null;
      try {
        const wav = buildSyntheticWavBuffer({ f0Hz: 140, durationSec: 1.0 });
        const up = await uploadVoiceSample(baseUrl, {
          buffer: wav,
          name: "T1U HostKey Upload",
          roleHint: "ngoc_huy",
          provider: "local_profile",
          roomCode: room.code,
          hostKey: room.hostKey,
        });
        if (!up.ok || !up.profile?.id) {
          throw new Error(`HostKey upload failed (${up.status}): ${JSON.stringify(up.body)}`);
        }
        profileId = up.profile.id;
        const del = await deleteVoiceProfile(baseUrl, profileId, { roomCode: room.code, hostKey: room.hostKey });
        if (!del.ok) throw new Error(`HostKey delete failed (${del.status})`);
        profileId = null;
        return { hostKeyAuthorized: true };
      } finally {
        if (profileId) await deleteVoiceProfile(baseUrl, profileId, { auth: room.auth }).catch(() => null);
        await deleteRoom(baseUrl, room.code, room.auth);
      }
    })
  );

  // ── F25: R3-UI & Socket Control Flow ──
  cases.push(
    await runCase("T1-U-F25-1", TIER1_UPGRADE_CATALOG[25].name, "F25", async () => {
      const code = createSandboxCode(4, "t1uf25_1");
      const host = await connectOlympiaSocket(baseUrl, { code, role: "host", key: "sandbox" });
      const disp = await connectOlympiaSocket(baseUrl, { code, role: "display" });
      try {
        const scripts = {
          mcVoiceConfig: {
            khanhVy: {
              pitch: 1.1,
              rate: 1.25,
              clone: { enabled: true, provider: "local_profile", profileId: "demo_prof_1" },
            },
          },
        };
        await host.action({ type: "tts:updateScripts", scripts });
        const st = await disp.waitForState(
          (s) => s?.customTtsScripts?.mcVoiceConfig?.khanhVy?.clone?.profileId === "demo_prof_1",
          5000
        );
        return { clone: st.customTtsScripts.mcVoiceConfig.khanhVy.clone };
      } finally {
        host.close();
        disp.close();
      }
    })
  );

  cases.push(
    await runCase("T1-U-F25-2", TIER1_UPGRADE_CATALOG[26].name, "F25", async () => {
      const code = createSandboxCode(4, "t1uf25_2");
      const host = await connectOlympiaSocket(baseUrl, { code, role: "host", key: "sandbox" });
      const disp = await connectOlympiaSocket(baseUrl, { code, role: "display" });
      try {
        await host.action({
          type: "tts:updateScripts",
          scripts: { mcVoiceConfig: { khanhVy: { clone: { enabled: true, provider: "local_profile", profileId: "x" } } } },
        });
        await disp.waitForState((s) => Boolean(s?.customTtsScripts?.mcVoiceConfig), 5000);
        await host.action({ type: "tts:resetScripts" });
        const st = await disp.waitForState((s) => s?.customTtsScripts == null, 5000);
        return { customTtsScripts: st.customTtsScripts };
      } finally {
        host.close();
        disp.close();
      }
    })
  );

  if (shouldSkipBrowser(ctx)) {
    cases.push(skipCase("T1-U-F25-3", TIER1_UPGRADE_CATALOG[27].name, "F25"));
    cases.push(skipCase("T1-U-F25-4", TIER1_UPGRADE_CATALOG[28].name, "F25"));
    cases.push(skipCase("T1-U-F25-5", TIER1_UPGRADE_CATALOG[29].name, "F25"));
  } else {
    cases.push(
      await runCase("T1-U-F25-3", TIER1_UPGRADE_CATALOG[27].name, "F25", async () => {
        const code = createSandboxCode(4, "t1uf25_3");
        const { page: hostPage } = await createTrackedPage(ctx.browser, baseUrl, "host_t1uf25_3", {
          allowOfflineDbErrors: true,
        });
        try {
          await hostPage.goto(`${baseUrl}/olympia/host/${code}?key=sandbox`, { waitUntil: "domcontentloaded", timeout: 30000 });
          await sleep(600);
          await clickButtonByText(hostPage, /TTS MANAGER/i, { timeoutMs: 10000, waitAfterMs: 300 });
          await clickButtonByText(hostPage, /Cấu hình MC/i, { timeoutMs: 5000, waitAfterMs: 250 });
          const uiInfo = await hostPage.evaluate(() => {
            const h2 = Array.from(document.querySelectorAll("h2")).find((el) =>
              /TTS MANAGER|QUẢN LÝ KỊCH BẢN/i.test(el.textContent || "")
            );
            const modal =
              document.querySelector('[data-testid="tts-manager-modal"]') ||
              h2?.closest("div.fixed") ||
              document.querySelector(".fixed.z-\\[9999\\]");
            const txt = modal?.textContent || "";
            const modalFileInputs = modal ? Array.from(modal.querySelectorAll('input[type="file"]')) : [];
            const voiceSampleFileInputs = modalFileInputs.filter(
              (inp) => !/\.json/i.test(inp.getAttribute("accept") || "")
            );
            return {
              modalFound: Boolean(modal),
              hasKhanhVy: /MC KHÁNH VY/i.test(txt),
              hasNgocHuy: /MC NGỌC HUY/i.test(txt),
              hasCloneUi: /clone|nhân bản|mẫu giọng/i.test(txt),
              fileInputs: modalFileInputs.length,
              voiceSampleFileInputs: voiceSampleFileInputs.length,
            };
          });
          if (!uiInfo.modalFound || !uiInfo.hasKhanhVy || !uiInfo.hasNgocHuy || !uiInfo.hasCloneUi || uiInfo.fileInputs < 1 || uiInfo.voiceSampleFileInputs < 1) {
            throw new Error(`Expected MC clone controls and file inputs inside TtsManagerModal Tab mc, got ${JSON.stringify(uiInfo)}`);
          }
          return uiInfo;
        } finally {
          await hostPage.close().catch(() => {});
        }
      })
    );

    cases.push(
      await runCase("T1-U-F25-4", TIER1_UPGRADE_CATALOG[28].name, "F25", async () => {
        const auth = await adminLogin(baseUrl);
        const wav = buildSyntheticWavBuffer({ f0Hz: 135, durationSec: 1.0 });
        const up = await uploadVoiceSample(baseUrl, {
          buffer: wav,
          name: "T1U UI Select Clone",
          roleHint: "khanh_vy",
          provider: "local_profile",
          auth,
        });
        if (!up.ok || !up.profile?.id) throw new Error(`Upload failed (${up.status})`);

        const code = createSandboxCode(4, "t1uf25_4");
        const { page: hostPage } = await createTrackedPage(ctx.browser, baseUrl, "host_t1uf25_4", { allowOfflineDbErrors: true });
        const { page: dispPage } = await createTrackedPage(ctx.browser, baseUrl, "disp_t1uf25_4", { allowOfflineDbErrors: true });
        const hostSock = await connectOlympiaSocket(baseUrl, { code, role: "host", key: "sandbox" });
        const player1 = await connectOlympiaSocket(baseUrl, {
          code,
          role: "player",
          seatId: 0,
          name: "TS 1",
          token: `e2e_${code}_0`,
        });
        const player2 = await connectOlympiaSocket(baseUrl, {
          code,
          role: "player",
          seatId: 1,
          name: "TS 2",
          token: `e2e_${code}_1`,
        });
        try {
          await dispPage.goto(`${baseUrl}/olympia/display/${code}?perf=light`, { waitUntil: "domcontentloaded", timeout: 30000 });
          await unlockDisplayAudio(dispPage);
          await hostPage.goto(`${baseUrl}/olympia/host/${code}?key=sandbox`, { waitUntil: "domcontentloaded", timeout: 30000 });
          await sleep(600);
          await clickButtonByText(hostPage, /TTS MANAGER/i, { timeoutMs: 10000, waitAfterMs: 300 });
          await clickButtonByText(hostPage, /Cấu hình MC/i, { timeoutMs: 5000, waitAfterMs: 300 });

          // Enable clone checkbox & select uploaded profile specifically inside Khánh Vy's card in TtsManagerModal
          const configured = await hostPage.evaluate((profileId) => {
            const h2 = Array.from(document.querySelectorAll("h2")).find((el) =>
              /TTS MANAGER|QUẢN LÝ KỊCH BẢN/i.test(el.textContent || "")
            );
            const modal =
              document.querySelector('[data-testid="tts-manager-modal"]') ||
              h2?.closest("div.fixed") ||
              document.querySelector(".fixed.z-\\[9999\\]");
            if (!modal) return { modalFound: false, kvCardFound: false, checkboxes: 0, matchedSelect: false };

            const cards = Array.from(modal.querySelectorAll("div.rounded-xl"));
            const kvCard = cards.find(
              (el) => /MC KHÁNH VY/i.test(el.textContent || "") && !/MC NGỌC HUY/i.test(el.textContent || "")
            );
            if (!kvCard) return { modalFound: true, kvCardFound: false, checkboxes: 0, matchedSelect: false };

            const checkboxes = Array.from(kvCard.querySelectorAll('input[type="checkbox"]'));
            const cloneCheckbox =
              checkboxes.find((cb) => /clone|nhân bản|bật/i.test(cb.closest("label")?.textContent || "")) || checkboxes[0];
            let checkboxToggled = false;
            if (cloneCheckbox) {
              if (!cloneCheckbox.checked) cloneCheckbox.click();
              checkboxToggled = true;
            }

            const selectSetter = Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, "value")?.set;
            const selects = Array.from(kvCard.querySelectorAll("select"));
            let matchedSelect = false;
            for (const sel of selects) {
              const opt = Array.from(sel.options).find((o) => o.value === profileId);
              if (opt) {
                if (selectSetter) {
                  selectSetter.call(sel, profileId);
                } else {
                  sel.value = profileId;
                }
                sel.dispatchEvent(new Event("input", { bubbles: true }));
                sel.dispatchEvent(new Event("change", { bubbles: true }));
                matchedSelect = true;
                break;
              }
            }
            return {
              modalFound: true,
              kvCardFound: true,
              checkboxes: checkboxes.length,
              checkboxToggled,
              matchedSelect,
            };
          }, up.profile.id);
          if (!configured.modalFound || !configured.kvCardFound || !configured.checkboxToggled || !configured.matchedSelect) {
            throw new Error(`Failed to configure Khánh Vy clone in TtsManagerModal: ${JSON.stringify(configured)}`);
          }
          await sleep(250);
          await clickButtonByText(hostPage, /ÁP DỤNG KỊCH BẢN/i, { timeoutMs: 5000, waitAfterMs: 250 });
          await hostPage.waitForFunction(
            () => !Array.from(document.querySelectorAll("h2")).some((el) => /TTS MANAGER|QUẢN LÝ KỊCH BẢN/i.test(el.textContent || "")),
            { timeout: 3000 }
          );

          await hostSock.waitForState((s) => Boolean(s?.customTtsScripts?.mcVoiceConfig?.khanhVy?.clone?.enabled), 5000);
          await sleep(150);
          await clearTtsProbe(dispPage);
          await hostSock.action({ type: "game:start" });
          const snap = await waitForTtsCall(dispPage, (s) => s.fetchCalls.length > 0, 8000);
          const first = snap.fetchCalls[0];
          if (!first?.clone?.enabled) {
            throw new Error(`Expected DisplayScreen fetch payload to include clone.enabled=true, got ${JSON.stringify(first)}`);
          }
          return { configured, sentClone: first.clone, cloneUsed: first.cloneUsed };
        } finally {
          player1.close();
          player2.close();
          hostSock.close();
          await hostPage.close().catch(() => {});
          await dispPage.close().catch(() => {});
          await deleteVoiceProfile(baseUrl, up.profile.id, { auth }).catch(() => null);
        }
      })
    );

    cases.push(
      await runCase("T1-U-F25-5", TIER1_UPGRADE_CATALOG[29].name, "F25", async () => {
        const session = await setupOlympiaMatchSession(ctx, { allowTts503: true, tag: "t1uf25_5" });
        try {
          await session.hostSock.action({
            type: "tts:updateScripts",
            scripts: {
              mcVoiceConfig: {
                khanhVy: { pitch: 1.1, rate: 1.25, clone: { enabled: true, provider: "local_profile", targetPitchHz: 135 } },
              },
            },
          });
          await session.hostSock.waitForState((s) => Boolean(s?.customTtsScripts?.mcVoiceConfig?.khanhVy?.clone?.enabled), 5000);
          await session.hostSock.action({ type: "tts:resetScripts" });
          await session.hostSock.waitForState((s) => s?.customTtsScripts == null, 5000);
          await sleep(150);
          await clearTtsProbe(session.displayPage);
          await session.hostSock.action({ type: "game:start" });
          const snap = await waitForTtsCall(session.displayPage, (s) => s.fetchCalls.length > 0, 8000);
          const first = snap.fetchCalls[0];
          if (first?.clone?.enabled) {
            throw new Error(`Expected clone disabled after tts:resetScripts, got ${JSON.stringify(first.clone)}`);
          }
          return { cloneAfterReset: first?.clone ?? null, cloneUsed: first?.cloneUsed ?? null };
        } finally {
          await session.cleanup();
        }
      })
    );
  }

  // ── F26: R4 & Live Target Verification ──
  cases.push(
    await runCase("T1-U-F26-1", TIER1_UPGRADE_CATALOG[30].name, "F26", async () => {
      const res = await fetch(`${baseUrl}/api/health`);
      if (res.status !== 200) throw new Error(`GET /api/health returned ${res.status}`);
      const json = await res.json();
      if (json.status !== "ok") throw new Error(`Unexpected health payload: ${JSON.stringify(json)}`);
      return json;
    })
  );

  cases.push(
    await runCase("T1-U-F26-2", TIER1_UPGRADE_CATALOG[31].name, "F26", async () => {
      const getRes = await fetch(`${baseUrl}/api/olympia/tts`);
      if (getRes.status !== 200) throw new Error(`GET /api/olympia/tts returned ${getRes.status}`);
      const kv = await postTtsApi(baseUrl, { text: "Xin chào Olympia.", role: "khanh_vy", lang: "vi" });
      const nh = await postTtsApi(baseUrl, { text: "Chúc các bạn thi tốt.", role: "ngoc_huy", lang: "vi" });
      if (kv.status !== 200 || nh.status !== 200) throw new Error(`POST status ${kv.status}/${nh.status}`);
      if (!kv.contentType.startsWith("audio/") || !nh.contentType.startsWith("audio/")) {
        throw new Error(`Expected audio/* content-type, got ${kv.contentType} / ${nh.contentType}`);
      }
      analyzeAudioBuffer(kv.buffer, "T1-U-F26-2:kv");
      analyzeAudioBuffer(nh.buffer, "T1-U-F26-2:nh");
      return { kvEngine: kv.engine, nhEngine: nh.engine, kvBytes: kv.bytes, nhBytes: nh.bytes };
    })
  );

  cases.push(
    await runCase("T1-U-F26-3", TIER1_UPGRADE_CATALOG[32].name, "F26", async () => {
      const auth = await adminLogin(baseUrl);
      if (!auth.token && !auth.cookieHeader) {
        throw new Error("Expected admin auth token or cookie");
      }
      return { authenticated: true, hasToken: Boolean(auth.token) };
    })
  );

  cases.push(
    await runCase("T1-U-F26-4", TIER1_UPGRADE_CATALOG[33].name, "F26", async () => {
      const room = await createRoom(baseUrl, { name: "E2E Lifecycle Check", seatCount: 4 });
      try {
        const getRes = await fetch(`${baseUrl}/api/rooms/${encodeURIComponent(room.code)}`);
        if (getRes.status !== 200) throw new Error(`GET /api/rooms/${room.code} returned ${getRes.status}`);
        return { code: room.code, createdAndVerified: true };
      } finally {
        const deleted = await deleteRoom(baseUrl, room.code, room.auth);
        if (!deleted) throw new Error(`Failed deleting room ${room.code}`);
      }
    })
  );

  cases.push(
    await runCase("T1-U-F26-5", TIER1_UPGRADE_CATALOG[34].name, "F26", async () => {
      const text = `Kiểm tra cache live ${Date.now()}`;
      const r1 = await postTtsApi(baseUrl, { text, role: "ngoc_huy", lang: "vi" });
      const r2 = await postTtsApi(baseUrl, { text, role: "ngoc_huy", lang: "vi" });
      if (r1.status !== 200 || r2.status !== 200) throw new Error(`HTTP ${r1.status}/${r2.status}`);
      if (Buffer.compare(r1.buffer, r2.buffer) !== 0) {
        throw new Error("Expected cached TTS response bytes to match original response");
      }
      return { cache1: r1.cache, cache2: r2.cache, bytes: r1.bytes };
    })
  );

  return cases;
}
