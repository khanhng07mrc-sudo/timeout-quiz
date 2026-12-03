import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  WORKSPACE_DIR,
  adminLogin,
  clickButtonByText,
  connectOlympiaSocket,
  createSandboxCode,
  createTrackedPage,
  deleteVoiceProfile,
  postTtsApi,
  runCase,
  setupOlympiaMatchSession,
  shouldSkipBrowser,
  skipCase,
  sleep,
  uploadVoiceSample,
} from "./lib/harness.mjs";
import {
  analyzeAudioBuffer,
  assertGenderSeparation,
  buildSyntheticWavBuffer,
} from "./lib/audio-probe.mjs";
import { assertHostPageSilent, clearTtsProbe, waitForTtsCall } from "./lib/tts-probes.mjs";

export const TIER2_UPGRADE_CATALOG = [
  // F20 Boundaries
  { id: "T2-U-F20-1", name: "POST /api/olympia/tts rejects empty, whitespace, missing, and 2001-char text with 400", featureArea: "F20", requirements: ["R1"] },
  { id: "T2-U-F20-2", name: "POST /api/olympia/tts rejects invalid role, invalid lang, and malformed JSON with 400", featureArea: "F20", requirements: ["R1"] },
  { id: "T2-U-F20-3", name: "POST /api/olympia/tts handles boundary rates 0.5 and 2.0 with valid audio and faster 2.0 duration", featureArea: "F20", requirements: ["R1"] },
  { id: "T2-U-F20-4", name: "POST /api/olympia/tts clamps out-of-range rates (0.1 and 5.0) to [0.5, 2.0] without 500", featureArea: "F20", requirements: ["R1"] },
  { id: "T2-U-F20-5", name: "POST /api/olympia/tts accepts exact 2000-char text boundary with HTTP 200", featureArea: "F20", requirements: ["R1"] },
  // F21 Boundaries
  { id: "T2-U-F21-1", name: "Socket.IO tts:setRate clamps low extreme (0.2) to lower bound 0.75", featureArea: "F21", requirements: ["R1"] },
  { id: "T2-U-F21-2", name: "Socket.IO tts:setRate clamps high extreme (3.0) to upper bound 1.5", featureArea: "F21", requirements: ["R1"] },
  { id: "T2-U-F21-3", name: "Socket.IO tts:setRate rejects non-numeric baseRate without corrupting state", featureArea: "F21", requirements: ["R1"] },
  { id: "T2-U-F21-4", name: "Socket.IO tts:updateScripts rejects non-object scripts without overwriting valid scripts", featureArea: "F21", requirements: ["R1", "R3"] },
  { id: "T2-U-F21-5", name: "Socket.IO rejects tts:updateScripts and tts:setRate from non-host player/display sockets", featureArea: "F21", requirements: ["R1", "R3"] },
  // F22 Boundaries
  { id: "T2-U-F22-1", name: "Concurrent khanh_vy and ngoc_huy requests with identical text show zero cache cross-talk", featureArea: "F22", requirements: ["R2"] },
  { id: "T2-U-F22-2", name: "Concurrent requests with identical text+role and different rates (0.85 vs 1.35) do not collide", featureArea: "F22", requirements: ["R1", "R2"] },
  { id: "T2-U-F22-3", name: "Vietnamese text with dense diacritics and numbers preserves F0 gender separation >= 45Hz", featureArea: "F22", requirements: ["R2"] },
  { id: "T2-U-F22-4", name: "Short single-phrase utterance ('Bắt đầu!') synthesizes valid non-truncated audio for both roles", featureArea: "F22", requirements: ["R2"] },
  { id: "T2-U-F22-5", name: "GET /api/olympia/tts cache stats remain bounded and synthesis writes zero repo files", featureArea: "F22", requirements: ["R2"] },
  // F23 Boundaries
  { id: "T2-U-F23-1", name: "Malformed clone provider falls back cleanly to HTTP 200 default voice (X-TTS-Clone-Used=false)", featureArea: "F23", requirements: ["R3"] },
  { id: "T2-U-F23-2", name: "Cloud clone providers missing voiceId/apiKey fall back cleanly with X-TTS-Fallback-Reason", featureArea: "F23", requirements: ["R3"] },
  { id: "T2-U-F23-3", name: "Unreachable custom_http endpointUrl falls back within bounded timeout (HTTP 200, X-TTS-Clone-Used=false)", featureArea: "F23", requirements: ["R3"] },
  { id: "T2-U-F23-4", name: "Clone error fallback preserves distinct male vs female default F0 separation >= 45Hz", featureArea: "F23", requirements: ["R2", "R3"] },
  { id: "T2-U-F23-5", name: "Active clone on khanh_vy does not bleed into ngoc_huy cache for identical text", featureArea: "F23", requirements: ["R2", "R3"] },
  // F24 Boundaries
  { id: "T2-U-F24-1", name: "Unauthenticated POST /api/olympia/tts/voices is rejected with HTTP 401/403", featureArea: "F24", requirements: ["R3"] },
  { id: "T2-U-F24-2", name: "Unauthenticated DELETE /api/olympia/tts/voices is rejected with HTTP 401/403", featureArea: "F24", requirements: ["R3"] },
  { id: "T2-U-F24-3", name: "POST /api/olympia/tts/voices rejects invalid MIME text/plain upload with 400/415", featureArea: "F24", requirements: ["R3"] },
  { id: "T2-U-F24-4", name: "POST /api/olympia/tts/voices rejects empty 0-byte file upload with 400", featureArea: "F24", requirements: ["R3"] },
  { id: "T2-U-F24-5", name: "GET/DELETE /api/olympia/tts/voices rejects path traversal payloads safely", featureArea: "F24", requirements: ["R3"] },
  // F25 Boundaries
  { id: "T2-U-F25-1", name: "Partial mcVoiceConfig (khanhVy only) does not break ngoc_huy synthesis", featureArea: "F25", requirements: ["R3"] },
  { id: "T2-U-F25-2", name: "DisplayScreen with deleted profileId clone falls back cleanly without 503 or pageerror", featureArea: "F25", requirements: ["R3"] },
  { id: "T2-U-F25-3", name: "TtsManagerModal Tab mc handles invalid/empty voice upload without crashing UI", featureArea: "F25", requirements: ["R3"] },
  { id: "T2-U-F25-4", name: "HostConsole remains 100% silent while configuring and applying clone in TtsManagerModal", featureArea: "F25", requirements: ["R3"] },
  { id: "T2-U-F25-5", name: "Socket.IO tts:setEnabled toggles preserve ttsSettings.baseRate and customTtsScripts", featureArea: "F25", requirements: ["R1", "R3"] },
  // F26 Boundaries
  { id: "T2-U-F26-1", name: "POST /api/admin/auth rejects invalid password with HTTP 401", featureArea: "F26", requirements: ["R4"] },
  { id: "T2-U-F26-2", name: "POST /api/rooms rejects unauthenticated request with HTTP 401", featureArea: "F26", requirements: ["R4"] },
  { id: "T2-U-F26-3", name: "DELETE /api/olympia/tts/voices with nonexistent id returns 404/400 (never 500)", featureArea: "F26", requirements: ["R3", "R4"] },
  { id: "T2-U-F26-4", name: "Special XML/SSML meta-characters & quotes synthesize cleanly without injection or 500", featureArea: "F26", requirements: ["R1", "R4"] },
  { id: "T2-U-F26-5", name: "Malformed multipart/form-data on POST /api/olympia/tts/voices returns 400 without 500", featureArea: "F26", requirements: ["R3", "R4"] },
];

export async function runTier2UpgradeCases(ctx) {
  const { baseUrl } = ctx;
  const requireAudioTools = Boolean(ctx.baselineCompare && !ctx.allowNoAudioTools);
  const cases = [];

  // ── F20 Boundaries ──
  cases.push(
    await runCase("T2-U-F20-1", TIER2_UPGRADE_CATALOG[0].name, "F20", async () => {
      const payloads = [{ text: "" }, { text: "   \n\t " }, { role: "khanh_vy" }, { text: "a".repeat(2001), role: "khanh_vy" }];
      const statuses = [];
      for (const p of payloads) {
        const res = await postTtsApi(baseUrl, p);
        if (res.status !== 400) {
          throw new Error(`Expected 400 for textLen=${p.text?.length ?? "missing"}, got ${res.status}`);
        }
        statuses.push(res.status);
      }
      return { statuses };
    })
  );

  cases.push(
    await runCase("T2-U-F20-2", TIER2_UPGRADE_CATALOG[1].name, "F20", async () => {
      const r1 = await postTtsApi(baseUrl, { text: "Xin chào", role: "invalid_mc" });
      const r2 = await postTtsApi(baseUrl, { text: "Xin chào", role: "khanh_vy", lang: "fr" });
      const r3 = await postTtsApi(baseUrl, "{broken-json");
      if (r1.status !== 400 || r2.status !== 400 || r3.status !== 400) {
        throw new Error(`Expected 400 for invalid role/lang/JSON, got ${r1.status}/${r2.status}/${r3.status}`);
      }
      return { statuses: [r1.status, r2.status, r3.status] };
    })
  );

  cases.push(
    await runCase("T2-U-F20-3", TIER2_UPGRADE_CATALOG[2].name, "F20", async () => {
      const text = "Thí sinh đang chuẩn bị trả lời câu hỏi tốc độ biên.";
      const rSlow = await postTtsApi(baseUrl, { text, role: "khanh_vy", lang: "vi", rate: 0.5 });
      const rFast = await postTtsApi(baseUrl, { text, role: "khanh_vy", lang: "vi", rate: 2.0 });
      if (rSlow.status !== 200 || rFast.status !== 200) throw new Error(`HTTP ${rSlow.status}/${rFast.status}`);
      const aSlow = analyzeAudioBuffer(rSlow.buffer, "T2-U-F20-3:0.5", { requireDuration: requireAudioTools });
      const aFast = analyzeAudioBuffer(rFast.buffer, "T2-U-F20-3:2.0", { requireDuration: requireAudioTools });
      if (aSlow.durationSec != null && aFast.durationSec != null && !(aFast.durationSec < aSlow.durationSec)) {
        throw new Error(`Expected rate=2.0 (${aFast.durationSec}s) < rate=0.5 (${aSlow.durationSec}s)`);
      }
      return {
        dur05: aSlow.durationSec,
        dur20: aFast.durationSec,
        durationVerified: aSlow.durationVerified && aFast.durationVerified,
      };
    })
  );

  cases.push(
    await runCase("T2-U-F20-4", TIER2_UPGRADE_CATALOG[3].name, "F20", async () => {
      const text = "Kiểm tra giới hạn tốc độ cực thấp và cực cao.";
      const rLow = await postTtsApi(baseUrl, { text, role: "ngoc_huy", lang: "vi", rate: 0.1 });
      const rHigh = await postTtsApi(baseUrl, { text, role: "ngoc_huy", lang: "vi", rate: 5.0 });
      if (rLow.status !== 200 || rHigh.status !== 200) throw new Error(`Expected 200 clamped responses, got ${rLow.status}/${rHigh.status}`);
      const aLow = analyzeAudioBuffer(rLow.buffer, "T2-U-F20-4:0.1", { requireDuration: requireAudioTools });
      const aHigh = analyzeAudioBuffer(rHigh.buffer, "T2-U-F20-4:5.0", { requireDuration: requireAudioTools });
      if (aLow.durationSec != null && aHigh.durationSec != null && !(aHigh.durationSec < aLow.durationSec)) {
        throw new Error(`Expected clamped rate=5.0 (${aHigh.durationSec}s) < rate=0.1 (${aLow.durationSec}s)`);
      }
      return {
        durLow: aLow.durationSec,
        durHigh: aHigh.durationSec,
        durationVerified: aLow.durationVerified && aHigh.durationVerified,
      };
    })
  );

  cases.push(
    await runCase("T2-U-F20-5", TIER2_UPGRADE_CATALOG[4].name, "F20", async () => {
      const chunk = "Câu hỏi Olympia chuẩn bị bắt đầu. ";
      const text2000 = chunk.repeat(60).slice(0, 2000);
      const res = await postTtsApi(baseUrl, { text: text2000, role: "khanh_vy", lang: "vi", rate: 1.4 });
      if (res.status !== 200) throw new Error(`Expected HTTP 200 for exact 2000-char text, got ${res.status}`);
      const analysis = analyzeAudioBuffer(res.buffer, "T2-U-F20-5");
      return { length: text2000.length, bytes: res.bytes, durationSec: analysis.durationSec };
    })
  );

  // ── F21 Boundaries ──
  cases.push(
    await runCase("T2-U-F21-1", TIER2_UPGRADE_CATALOG[5].name, "F21", async () => {
      const code = createSandboxCode(4, "t2uf21_1");
      const host = await connectOlympiaSocket(baseUrl, { code, role: "host", key: "sandbox" });
      try {
        await host.action({ type: "tts:setRate", baseRate: 0.2 });
        const rate = host.getState()?.ttsSettings?.baseRate;
        if (rate !== 0.75) throw new Error(`Expected tts:setRate(0.2) clamped to 0.75, got ${rate}`);
        return { baseRate: rate };
      } finally {
        host.close();
      }
    })
  );

  cases.push(
    await runCase("T2-U-F21-2", TIER2_UPGRADE_CATALOG[6].name, "F21", async () => {
      const code = createSandboxCode(4, "t2uf21_2");
      const host = await connectOlympiaSocket(baseUrl, { code, role: "host", key: "sandbox" });
      try {
        await host.action({ type: "tts:setRate", baseRate: 3.0 });
        const rate = host.getState()?.ttsSettings?.baseRate;
        if (rate !== 1.5) throw new Error(`Expected tts:setRate(3.0) clamped to 1.5, got ${rate}`);
        return { baseRate: rate };
      } finally {
        host.close();
      }
    })
  );

  cases.push(
    await runCase("T2-U-F21-3", TIER2_UPGRADE_CATALOG[7].name, "F21", async () => {
      const code = createSandboxCode(4, "t2uf21_3");
      const host = await connectOlympiaSocket(baseUrl, { code, role: "host", key: "sandbox" });
      try {
        await host.action({ type: "tts:setRate", baseRate: 1.2 });
        const ack = await host.action({ type: "tts:setRate", baseRate: "not-a-number" });
        const afterRate = host.getState()?.ttsSettings?.baseRate;
        if (ack?.ok || afterRate !== 1.2) {
          throw new Error(`Expected invalid baseRate rejected while keeping 1.2, got ack=${JSON.stringify(ack)}, rate=${afterRate}`);
        }
        return { rejected: true, preservedRate: afterRate };
      } finally {
        host.close();
      }
    })
  );

  cases.push(
    await runCase("T2-U-F21-4", TIER2_UPGRADE_CATALOG[8].name, "F21", async () => {
      const code = createSandboxCode(4, "t2uf21_4");
      const host = await connectOlympiaSocket(baseUrl, { code, role: "host", key: "sandbox" });
      try {
        await host.action({ type: "tts:updateScripts", scripts: { mcVoiceConfig: { khanhVy: { rate: 1.3 } } } });
        const ack = await host.action({ type: "tts:updateScripts", scripts: "invalid-string" });
        const preserved = host.getState()?.customTtsScripts?.mcVoiceConfig?.khanhVy?.rate;
        if (ack?.ok || preserved !== 1.3) {
          throw new Error(`Expected non-object scripts rejected while keeping 1.3, got ack=${JSON.stringify(ack)}, preserved=${preserved}`);
        }
        return { rejected: true, preserved };
      } finally {
        host.close();
      }
    })
  );

  cases.push(
    await runCase("T2-U-F21-5", TIER2_UPGRADE_CATALOG[9].name, "F21", async () => {
      const code = createSandboxCode(4, "t2uf21_5");
      const host = await connectOlympiaSocket(baseUrl, { code, role: "host", key: "sandbox" });
      const player = await connectOlympiaSocket(baseUrl, { code, role: "player", seatId: 0, name: "TS1", token: "t2uf21_5" });
      try {
        const ack1 = await player.action({ type: "tts:setRate", baseRate: 1.45 });
        const ack2 = await player.action({ type: "tts:updateScripts", scripts: { mcVoiceConfig: { khanhVy: { rate: 1.5 } } } });
        if (ack1?.ok || ack2?.ok) {
          throw new Error(`Expected non-host player socket blocked from TTS mutations: ${JSON.stringify([ack1, ack2])}`);
        }
        return { blockedPlayerRate: !ack1?.ok, blockedPlayerScripts: !ack2?.ok };
      } finally {
        player.close();
        host.close();
      }
    })
  );

  // ── F22 Boundaries ──
  cases.push(
    await runCase("T2-U-F22-1", TIER2_UPGRADE_CATALOG[10].name, "F22", async () => {
      const text = `Đọc song song cùng lúc ${Date.now()}`;
      const [kv, nh] = await Promise.all([
        postTtsApi(baseUrl, { text, role: "khanh_vy", lang: "vi" }),
        postTtsApi(baseUrl, { text, role: "ngoc_huy", lang: "vi" }),
      ]);
      if (kv.status !== 200 || nh.status !== 200) throw new Error(`HTTP ${kv.status}/${nh.status}`);
      return assertGenderSeparation(kv, nh, { label: "T2-U-F22-1", requireAudioTools });
    })
  );

  cases.push(
    await runCase("T2-U-F22-2", TIER2_UPGRADE_CATALOG[11].name, "F22", async () => {
      const text = `Tốc độ song song khác nhau ${Date.now()}`;
      const [slow, fast] = await Promise.all([
        postTtsApi(baseUrl, { text, role: "ngoc_huy", lang: "vi", rate: 0.85 }),
        postTtsApi(baseUrl, { text, role: "ngoc_huy", lang: "vi", rate: 1.35 }),
      ]);
      if (slow.status !== 200 || fast.status !== 200) throw new Error(`HTTP ${slow.status}/${fast.status}`);
      const aSlow = analyzeAudioBuffer(slow.buffer, "T2-U-F22-2:slow", { requireDuration: requireAudioTools });
      const aFast = analyzeAudioBuffer(fast.buffer, "T2-U-F22-2:fast", { requireDuration: requireAudioTools });
      if (aSlow.durationSec != null && aFast.durationSec != null && !(aFast.durationSec < aSlow.durationSec)) {
        throw new Error(`Rate cache collision: fast=${aFast.durationSec}s >= slow=${aSlow.durationSec}s`);
      }
      return {
        slowSec: aSlow.durationSec,
        fastSec: aFast.durationSec,
        durationVerified: aSlow.durationVerified && aFast.durationVerified,
      };
    })
  );

  cases.push(
    await runCase("T2-U-F22-3", TIER2_UPGRADE_CATALOG[12].name, "F22", async () => {
      const text = "Năm 1954, điểm số 260, đường lên đỉnh Olympia rực rỡ sắc màu!";
      const kv = await postTtsApi(baseUrl, { text, role: "khanh_vy", lang: "vi" });
      const nh = await postTtsApi(baseUrl, { text, role: "ngoc_huy", lang: "vi" });
      if (kv.status !== 200 || nh.status !== 200) throw new Error(`HTTP ${kv.status}/${nh.status}`);
      return assertGenderSeparation(kv, nh, { label: "T2-U-F22-3", requireAudioTools });
    })
  );

  cases.push(
    await runCase("T2-U-F22-4", TIER2_UPGRADE_CATALOG[13].name, "F22", async () => {
      const text = "Bắt đầu!";
      const kv = await postTtsApi(baseUrl, { text, role: "khanh_vy", lang: "vi" });
      const nh = await postTtsApi(baseUrl, { text, role: "ngoc_huy", lang: "vi" });
      if (kv.status !== 200 || nh.status !== 200) throw new Error(`HTTP ${kv.status}/${nh.status}`);
      const akv = analyzeAudioBuffer(kv.buffer, "T2-U-F22-4:kv", { minDurationSec: 0.25 });
      const anh = analyzeAudioBuffer(nh.buffer, "T2-U-F22-4:nh", { minDurationSec: 0.25 });
      if (Buffer.compare(kv.buffer, nh.buffer) === 0) {
        throw new Error("Short phrase returned identical bytes for khanh_vy and ngoc_huy");
      }
      return { kvDuration: akv.durationSec, nhDuration: anh.durationSec };
    })
  );

  cases.push(
    await runCase("T2-U-F22-5", TIER2_UPGRADE_CATALOG[14].name, "F22", async () => {
      const voicesDir = path.join(WORKSPACE_DIR, "public", "uploads", "olympia-voices");
      const beforeFiles = fs.existsSync(voicesDir) ? fs.readdirSync(voicesDir).sort() : [];
      await postTtsApi(baseUrl, { text: `Kiểm tra bộ nhớ đệm ${Date.now()}`, role: "khanh_vy" });
      const statsRes = await fetch(`${baseUrl}/api/olympia/tts`);
      const stats = await statsRes.json();
      const afterFiles = fs.existsSync(voicesDir) ? fs.readdirSync(voicesDir).sort() : [];
      if (JSON.stringify(beforeFiles) !== JSON.stringify(afterFiles)) {
        throw new Error("Synthesis wrote unexpected files to disk");
      }
      if (stats.cache?.maxEntries && stats.cache.entries > stats.cache.maxEntries) {
        throw new Error(`Cache exceeded maxEntries: ${stats.cache.entries} > ${stats.cache.maxEntries}`);
      }
      return { cache: stats.cache, zeroDiskWrites: true };
    })
  );

  // ── F23 Boundaries ──
  cases.push(
    await runCase("T2-U-F23-1", TIER2_UPGRADE_CATALOG[15].name, "F23", async () => {
      const res = await postTtsApi(baseUrl, {
        text: "Kiểm tra cấu hình provider không hợp lệ.",
        role: "khanh_vy",
        lang: "vi",
        clone: { enabled: true, provider: "unknown_provider_xyz" },
      });
      if (res.status !== 200 || res.cloneUsed !== "false") {
        throw new Error(`Expected HTTP 200 fallback (cloneUsed=false), got status=${res.status}, cloneUsed=${res.cloneUsed}`);
      }
      analyzeAudioBuffer(res.buffer, "T2-U-F23-1");
      return { cloneUsed: res.cloneUsed, fallbackReason: res.fallbackReason };
    })
  );

  cases.push(
    await runCase("T2-U-F23-2", TIER2_UPGRADE_CATALOG[16].name, "F23", async () => {
      const results = {};
      for (const provider of ["elevenlabs", "fish_audio"]) {
        const res = await postTtsApi(baseUrl, {
          text: `Thiếu voiceId và apiKey cho ${provider}.`,
          role: "ngoc_huy",
          lang: "vi",
          clone: { enabled: true, provider, voiceId: "", apiKey: "" },
        });
        if (res.status !== 200 || res.cloneUsed !== "false" || !res.fallbackReason) {
          throw new Error(
            `${provider} expected 200 fallback with reason, got status=${res.status}, cloneUsed=${res.cloneUsed}, reason=${res.fallbackReason}`
          );
        }
        analyzeAudioBuffer(res.buffer, `T2-U-F23-2:${provider}`);
        results[provider] = { cloneUsed: res.cloneUsed, reason: res.fallbackReason };
      }
      return results;
    })
  );

  cases.push(
    await runCase("T2-U-F23-3", TIER2_UPGRADE_CATALOG[17].name, "F23", async () => {
      const t0 = Date.now();
      const res = await postTtsApi(baseUrl, {
        text: "Kiểm tra endpoint clone không thể kết nối.",
        role: "khanh_vy",
        lang: "vi",
        clone: { enabled: true, provider: "custom_http", endpointUrl: "http://127.0.0.1:1/fail", voiceId: "v1" },
      });
      const elapsedMs = Date.now() - t0;
      if (elapsedMs > 8000) {
        throw new Error(`Unreachable custom_http fallback exceeded bounded timeout: ${elapsedMs}ms > 8000ms`);
      }
      if (res.status !== 200 || res.cloneUsed !== "false" || !res.fallbackReason) {
        throw new Error(`Expected 200 fallback on unreachable custom_http, got status=${res.status}, cloneUsed=${res.cloneUsed}`);
      }
      analyzeAudioBuffer(res.buffer, "T2-U-F23-3");
      return { elapsedMs, cloneUsed: res.cloneUsed, fallbackReason: res.fallbackReason };
    })
  );

  cases.push(
    await runCase("T2-U-F23-4", TIER2_UPGRADE_CATALOG[18].name, "F23", async () => {
      const text = "Fallback sau lỗi clone vẫn giữ phân tách nam nữ rõ ràng.";
      const cloneErr = { enabled: true, provider: "custom_http", endpointUrl: "http://127.0.0.1:1/fail" };
      const kv = await postTtsApi(baseUrl, { text, role: "khanh_vy", lang: "vi", clone: cloneErr });
      const nh = await postTtsApi(baseUrl, { text, role: "ngoc_huy", lang: "vi", clone: cloneErr });
      if (kv.status !== 200 || nh.status !== 200) throw new Error(`HTTP ${kv.status}/${nh.status}`);
      if (kv.cloneUsed !== "false" || nh.cloneUsed !== "false") {
        throw new Error(`Expected cloneUsed=false for both, got ${kv.cloneUsed}/${nh.cloneUsed}`);
      }
      return assertGenderSeparation(kv, nh, { label: "T2-U-F23-4", requireAudioTools });
    })
  );

  cases.push(
    await runCase("T2-U-F23-5", TIER2_UPGRADE_CATALOG[19].name, "F23", async () => {
      const text = `Kiểm tra không rò rỉ cache clone ${Date.now()}`;
      const kv = await postTtsApi(baseUrl, {
        text,
        role: "khanh_vy",
        lang: "vi",
        clone: { enabled: true, provider: "local_profile", targetPitchHz: 140 },
      });
      const nh = await postTtsApi(baseUrl, { text, role: "ngoc_huy", lang: "vi" });
      if (kv.status !== 200 || nh.status !== 200) throw new Error(`HTTP ${kv.status}/${nh.status}`);
      if (kv.cloneUsed !== "true" || nh.cloneUsed !== "false") {
        throw new Error(`Expected kv cloneUsed=true and nh cloneUsed=false, got ${kv.cloneUsed}/${nh.cloneUsed}`);
      }
      if (Buffer.compare(kv.buffer, nh.buffer) === 0) {
        throw new Error("Cloned khanh_vy and uncloned ngoc_huy collided in cache");
      }
      return { kvCloneUsed: kv.cloneUsed, nhCloneUsed: nh.cloneUsed };
    })
  );

  // ── F24 Boundaries ──
  cases.push(
    await runCase("T2-U-F24-1", TIER2_UPGRADE_CATALOG[20].name, "F24", async () => {
      const wav = buildSyntheticWavBuffer({ f0Hz: 200, durationSec: 0.8 });
      const up = await uploadVoiceSample(baseUrl, {
        buffer: wav,
        name: "Unauthorized Upload",
        roleHint: "khanh_vy",
        provider: "local_profile",
      });
      if (up.status !== 401 && up.status !== 403) {
        if (up.profile?.id) {
          const auth = await adminLogin(baseUrl).catch(() => null);
          if (auth) await deleteVoiceProfile(baseUrl, up.profile.id, { auth }).catch(() => null);
        }
        throw new Error(`Expected 401/403 for unauthenticated POST /api/olympia/tts/voices, got ${up.status}`);
      }
      return { status: up.status };
    })
  );

  cases.push(
    await runCase("T2-U-F24-2", TIER2_UPGRADE_CATALOG[21].name, "F24", async () => {
      const del = await deleteVoiceProfile(baseUrl, "some-profile-id");
      if (del.status !== 401 && del.status !== 403) {
        throw new Error(`Expected 401/403 for unauthenticated DELETE /api/olympia/tts/voices, got ${del.status}`);
      }
      return { status: del.status };
    })
  );

  cases.push(
    await runCase("T2-U-F24-3", TIER2_UPGRADE_CATALOG[22].name, "F24", async () => {
      const auth = await adminLogin(baseUrl);
      const badBuf = Buffer.from("This is plain text, not an audio recording", "utf8");
      const up = await uploadVoiceSample(baseUrl, {
        buffer: badBuf,
        filename: "notes.txt",
        mimeType: "text/plain",
        name: "Invalid MIME",
        roleHint: "khanh_vy",
        auth,
      });
      if (up.status !== 400 && up.status !== 415) {
        if (up.profile?.id) await deleteVoiceProfile(baseUrl, up.profile.id, { auth }).catch(() => null);
        throw new Error(`Expected 400/415 for text/plain upload, got ${up.status}`);
      }
      return { status: up.status };
    })
  );

  cases.push(
    await runCase("T2-U-F24-4", TIER2_UPGRADE_CATALOG[23].name, "F24", async () => {
      const auth = await adminLogin(baseUrl);
      const up = await uploadVoiceSample(baseUrl, {
        buffer: Buffer.alloc(0),
        filename: "empty.wav",
        mimeType: "audio/wav",
        name: "Empty Upload",
        roleHint: "khanh_vy",
        auth,
      });
      if (up.status !== 400) {
        if (up.profile?.id) await deleteVoiceProfile(baseUrl, up.profile.id, { auth }).catch(() => null);
        throw new Error(`Expected 400 for 0-byte upload, got ${up.status}`);
      }
      return { status: up.status };
    })
  );

  cases.push(
    await runCase("T2-U-F24-5", TIER2_UPGRADE_CATALOG[24].name, "F24", async () => {
      const auth = await adminLogin(baseUrl);
      const getTrav = await fetch(`${baseUrl}/api/olympia/tts/voices?file=${encodeURIComponent("../../package.json")}`);
      const delTrav = await deleteVoiceProfile(baseUrl, "../../package.json", { auth });
      if ((getTrav.status !== 400 && getTrav.status !== 404) || (delTrav.status !== 400 && delTrav.status !== 404)) {
        throw new Error(`Expected 400/404 for path traversal, got GET=${getTrav.status}, DELETE=${delTrav.status}`);
      }
      return { getStatus: getTrav.status, delStatus: delTrav.status };
    })
  );

  // ── F25 Boundaries ──
  cases.push(
    await runCase("T2-U-F25-1", TIER2_UPGRADE_CATALOG[25].name, "F25", async () => {
      const session = await setupOlympiaMatchSession(ctx, { openDisplay: false, tag: "t2uf25_1" });
      try {
        await session.hostSock.action({
          type: "tts:updateScripts",
          scripts: { mcVoiceConfig: { khanhVy: { rate: 1.3, clone: { enabled: true, provider: "local_profile", targetPitchHz: 140 } } } },
        });
        const st = session.hostSock.getState();
        if (!st?.customTtsScripts?.mcVoiceConfig?.khanhVy) {
          throw new Error("Partial mcVoiceConfig update failed");
        }
        const nhRes = await postTtsApi(baseUrl, { text: "Ngọc Huy vẫn hoạt động bình thường.", role: "ngoc_huy", lang: "vi" });
        if (nhRes.status !== 200) throw new Error(`ngoc_huy synthesis failed (${nhRes.status})`);
        return { partialSaved: true, nhStatus: nhRes.status };
      } finally {
        await session.cleanup();
      }
    })
  );

  if (shouldSkipBrowser(ctx)) {
    cases.push(skipCase("T2-U-F25-2", TIER2_UPGRADE_CATALOG[26].name, "F25"));
    cases.push(skipCase("T2-U-F25-3", TIER2_UPGRADE_CATALOG[27].name, "F25"));
    cases.push(skipCase("T2-U-F25-4", TIER2_UPGRADE_CATALOG[28].name, "F25"));
  } else {
    cases.push(
      await runCase("T2-U-F25-2", TIER2_UPGRADE_CATALOG[26].name, "F25", async () => {
        const session = await setupOlympiaMatchSession(ctx, { allowTts503: false, tag: "t2uf25_2" });
        try {
          await session.hostSock.action({
            type: "tts:updateScripts",
            scripts: {
              mcVoiceConfig: {
                khanhVy: { clone: { enabled: true, provider: "local_profile", profileId: "deleted_or_missing_id" } },
              },
            },
          });
          await session.hostSock.waitForState(
            (s) => s?.customTtsScripts?.mcVoiceConfig?.khanhVy?.clone?.profileId === "deleted_or_missing_id",
            5000
          );
          await sleep(150);
          await clearTtsProbe(session.displayPage);
          await session.hostSock.action({ type: "game:start" });
          const snap = await waitForTtsCall(session.displayPage, (s) => s.fetchCalls.some((f) => f.status === 200), 8000);
          const first = snap.fetchCalls.find((f) => f.status === 200);
          if (!first || first.cloneUsed !== "false") {
            throw new Error(`Expected DisplayScreen HTTP 200 fallback (cloneUsed=false), got ${JSON.stringify(first)}`);
          }
          return { status: first.status, cloneUsed: first.cloneUsed };
        } finally {
          await session.cleanup();
        }
      })
    );

    cases.push(
      await runCase("T2-U-F25-3", TIER2_UPGRADE_CATALOG[27].name, "F25", async () => {
        const code = createSandboxCode(4, "t2uf25_3");
        const { page: hostPage, collector } = await createTrackedPage(ctx.browser, baseUrl, "host_t2uf25_3", {
          allowOfflineDbErrors: true,
        });
        const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "olympia-tts-invalid-"));
        const invalidTxtPath = path.join(tempDir, "invalid-voice.txt");
        const emptyWavPath = path.join(tempDir, "empty-voice.wav");
        fs.writeFileSync(invalidTxtPath, "not an audio sample file", "utf8");
        fs.writeFileSync(emptyWavPath, Buffer.alloc(0));
        try {
          await hostPage.goto(`${baseUrl}/olympia/host/${code}?key=sandbox`, { waitUntil: "domcontentloaded", timeout: 30000 });
          await sleep(600);
          await clickButtonByText(hostPage, /TTS MANAGER/i, { timeoutMs: 8000, waitAfterMs: 300 });
          await clickButtonByText(hostPage, /Cấu hình MC/i, { timeoutMs: 5000, waitAfterMs: 250 });

          const fileInputHandle = await hostPage.evaluateHandle(() => {
            const h2 = Array.from(document.querySelectorAll("h2")).find((el) =>
              /TTS MANAGER|QUẢN LÝ KỊCH BẢN/i.test(el.textContent || "")
            );
            const modal =
              document.querySelector('[data-testid="tts-manager-modal"]') ||
              h2?.closest("div.fixed") ||
              document.querySelector(".fixed.z-\\[9999\\]");
            if (!modal) return null;
            const inputs = Array.from(modal.querySelectorAll('input[type="file"]'));
            return inputs.find((inp) => !/\.json/i.test(inp.getAttribute("accept") || "")) || null;
          });
          const fileInput = fileInputHandle.asElement();
          if (!fileInput) {
            throw new Error("Expected voice sample <input type='file'> inside TtsManagerModal Tab mc (not JSON import input)");
          }

          await fileInput.uploadFile(invalidTxtPath);
          await sleep(500);
          await fileInput.uploadFile(emptyWavPath);
          await sleep(500);

          const uiStatus = await hostPage.evaluate(() => {
            const h2 = Array.from(document.querySelectorAll("h2")).find((el) =>
              /TTS MANAGER|QUẢN LÝ KỊCH BẢN/i.test(el.textContent || "")
            );
            const modal =
              document.querySelector('[data-testid="tts-manager-modal"]') ||
              h2?.closest("div.fixed") ||
              document.querySelector(".fixed.z-\\[9999\\]");
            const modalText = modal?.textContent || "";
            const probeSnap = window.__TTS_PROBE__?.getSnapshot?.() || null;
            return {
              modalStillOpen: Boolean(modal),
              hasFeedbackOrStatus: /lỗi|error|không hợp lệ|invalid|chọn|wav|mp3|tải lên/i.test(modalText),
              voiceApiCalls: probeSnap?.voiceApiCalls || [],
            };
          });
          if (!uiStatus.modalStillOpen) {
            throw new Error("TtsManagerModal unexpectedly closed or crashed after invalid/empty file upload");
          }
          const badApiAccepted = uiStatus.voiceApiCalls.some((c) => c.method === "POST" && c.status >= 200 && c.status < 300);
          if (badApiAccepted) {
            throw new Error(`Invalid/empty file upload unexpectedly succeeded: ${JSON.stringify(uiStatus.voiceApiCalls)}`);
          }
          if (collector.pageErrors.length > 0) {
            throw new Error(`Unexpected pageerror in TtsManagerModal: ${JSON.stringify(collector.pageErrors)}`);
          }
          await clickButtonByText(hostPage, /ÁP DỤNG KỊCH BẢN/i, { timeoutMs: 5000, waitAfterMs: 300 });
          if (collector.pageErrors.length > 0) {
            throw new Error(`Unexpected pageerror after Apply in TtsManagerModal: ${JSON.stringify(collector.pageErrors)}`);
          }
          return { modalClean: true, ...uiStatus };
        } finally {
          await hostPage.close().catch(() => {});
          fs.rmSync(tempDir, { recursive: true, force: true });
        }
      })
    );

    cases.push(
      await runCase("T2-U-F25-4", TIER2_UPGRADE_CATALOG[28].name, "F25", async () => {
        const code = createSandboxCode(4, "t2uf25_4");
        const { page: hostPage } = await createTrackedPage(ctx.browser, baseUrl, "host_t2uf25_4", {
          allowOfflineDbErrors: true,
        });
        try {
          await hostPage.goto(`${baseUrl}/olympia/host/${code}?key=sandbox`, { waitUntil: "domcontentloaded", timeout: 30000 });
          await sleep(600);
          await clickButtonByText(hostPage, /TTS MANAGER/i, { timeoutMs: 8000, waitAfterMs: 250 });
          await clickButtonByText(hostPage, /Cấu hình MC/i, { timeoutMs: 5000, waitAfterMs: 250 });
          await clickButtonByText(hostPage, /ÁP DỤNG KỊCH BẢN/i, { timeoutMs: 5000, waitAfterMs: 350 });
          await assertHostPageSilent(hostPage, "T2-U-F25-4");
          return { hostSilent: true };
        } finally {
          await hostPage.close().catch(() => {});
        }
      })
    );
  }

  cases.push(
    await runCase("T2-U-F25-5", TIER2_UPGRADE_CATALOG[29].name, "F25", async () => {
      const session = await setupOlympiaMatchSession(ctx, { openDisplay: false, tag: "t2uf25_5" });
      try {
        await session.hostSock.action({ type: "tts:setRate", baseRate: 1.35 });
        await session.hostSock.action({
          type: "tts:updateScripts",
          scripts: { mcVoiceConfig: { khanhVy: { clone: { enabled: true, provider: "local_profile", targetPitchHz: 150 } } } },
        });
        await session.hostSock.action({ type: "tts:setEnabled", enabled: false });
        await session.hostSock.action({ type: "tts:setEnabled", enabled: true });
        const st = session.hostSock.getState();
        if (st?.ttsSettings?.baseRate !== 1.35 || !st?.customTtsScripts?.mcVoiceConfig?.khanhVy?.clone?.enabled) {
          throw new Error(`State lost across tts:setEnabled toggles: ${JSON.stringify(st?.ttsSettings)}`);
        }
        return { baseRate: st.ttsSettings.baseRate, clonePreserved: true };
      } finally {
        await session.cleanup();
      }
    })
  );

  // ── F26 Boundaries ──
  cases.push(
    await runCase("T2-U-F26-1", TIER2_UPGRADE_CATALOG[30].name, "F26", async () => {
      const res = await fetch(`${baseUrl}/api/admin/auth`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password: "WrongPassword!999" }),
      });
      if (res.status !== 401) throw new Error(`Expected 401 for invalid admin password, got ${res.status}`);
      return { status: res.status };
    })
  );

  cases.push(
    await runCase("T2-U-F26-2", TIER2_UPGRADE_CATALOG[31].name, "F26", async () => {
      const res = await fetch(`${baseUrl}/api/rooms`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "Unauthorized Room", mode: "OLYMPIA" }),
      });
      if (res.status !== 401) throw new Error(`Expected 401 for unauthenticated POST /api/rooms, got ${res.status}`);
      return { status: res.status };
    })
  );

  cases.push(
    await runCase("T2-U-F26-3", TIER2_UPGRADE_CATALOG[32].name, "F26", async () => {
      const auth = await adminLogin(baseUrl);
      const del = await deleteVoiceProfile(baseUrl, "nonexistent_profile_id_999", { auth });
      if (del.status !== 404 && del.status !== 400) {
        throw new Error(`Expected 404/400 for nonexistent voice delete, got ${del.status}`);
      }
      return { status: del.status };
    })
  );

  cases.push(
    await runCase("T2-U-F26-4", TIER2_UPGRADE_CATALOG[33].name, "F26", async () => {
      const trickyText = `<speak>Câu hỏi & "đáp án" '100%' — kiểm tra ký tự đặc biệt!</speak>`;
      const res = await postTtsApi(baseUrl, { text: trickyText, role: "khanh_vy", lang: "vi" });
      if (res.status !== 200) throw new Error(`Special-char synthesis failed (${res.status}): ${JSON.stringify(res.json)}`);
      analyzeAudioBuffer(res.buffer, "T2-U-F26-4");
      return { status: res.status, bytes: res.bytes };
    })
  );

  cases.push(
    await runCase("T2-U-F26-5", TIER2_UPGRADE_CATALOG[34].name, "F26", async () => {
      const auth = await adminLogin(baseUrl);
      const res = await fetch(`${baseUrl}/api/olympia/tts/voices`, {
        method: "POST",
        headers: {
          ...auth.headers,
          "Content-Type": "multipart/form-data; boundary=invalid-empty",
        },
        body: "not-valid-multipart-body",
      });
      if (res.status < 400 || res.status >= 500) {
        throw new Error(`Expected 4xx for malformed multipart upload, got ${res.status}`);
      }
      return { status: res.status };
    })
  );

  return cases;
}
