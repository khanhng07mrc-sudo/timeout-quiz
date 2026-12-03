import fs from "node:fs";
import path from "node:path";
import {
  WORKSPACE_DIR,
  adminLogin,
  connectOlympiaSocket,
  createRoom,
  createSandboxCode,
  deleteRoom,
  deleteVoiceProfile,
  postTtsApi,
  runCase,
  uploadVoiceSample,
} from "./lib/harness.mjs";
import {
  analyzeAudioBuffer,
  assertGenderSeparation,
  buildSyntheticWavBuffer,
  loadBaselineC983038,
} from "./lib/audio-probe.mjs";

export const TIER4_UPGRADE_CATALOG = [
  {
    id: "T4-U-S1",
    name: "Upgrade Scenario 1: Full Olympia match audio sequence (Intro -> KD -> VCNV -> TT -> VD -> Summary) with faster defaults & F0 separation",
    featureArea: "F20,F21,F22",
    requirements: ["R1", "R2"],
  },
  {
    id: "T4-U-S2",
    name: "Upgrade Scenario 2: Rapid dual-MC VI/EN workload with rate enforcement, F0 separation, and zero disk writes",
    featureArea: "F20,F22,F26",
    requirements: ["R1", "R2", "R4"],
  },
  {
    id: "T4-U-S3",
    name: "Upgrade Scenario 3: Mid-session voice clone lifecycle (upload -> Socket enable -> synthesize -> clear/delete -> auto fallback)",
    featureArea: "F22,F23,F24,F25",
    requirements: ["R2", "R3"],
  },
  {
    id: "T4-U-S4",
    name: "Upgrade Scenario 4: Multi-room persistence (POST /api/rooms -> tts:updateScripts & tts:setRate -> reconnect verify -> DELETE cleanup)",
    featureArea: "F21,F24,F25,F26",
    requirements: ["R1", "R3", "R4"],
  },
  {
    id: "T4-U-S5",
    name: "Upgrade Scenario 5: Bilingual VI/EN + long-question non-truncation stress test",
    featureArea: "F20,F22,F23,F26",
    requirements: ["R1", "R2", "R3", "R4"],
  },
  {
    id: "T4-U-S6",
    name: "Upgrade Scenario 6: Live Target / VPS Smoke Acceptance (/api/health, /api/olympia/tts, R1 vs c983038, R2 F0, R3 auth & fallback)",
    featureArea: "F20,F22,F23,F24,F26",
    requirements: ["R1", "R2", "R3", "R4", "AC"],
  },
];

export async function runTier4UpgradeCases(ctx) {
  const { baseUrl } = ctx;
  const requireAudioTools = Boolean(ctx.baselineCompare && !ctx.allowNoAudioTools);
  const baseline = loadBaselineC983038();
  const cases = [];

  // ── Scenario 1: Full Olympia Match Audio Sequence ──
  cases.push(
    await runCase("T4-U-S1", TIER4_UPGRADE_CATALOG[0].name, "F20,F21,F22", async () => {
      const sequence = [
        { stage: "intro_kv", role: "khanh_vy", lang: "vi", text: baseline.sentences["VI-DEF"].text, baselineKey: "VI-DEF" },
        { stage: "intro_nh", role: "ngoc_huy", lang: "vi", text: "Chúc bốn nhà leo núi hôm nay thi đấu thật bình tĩnh và tự tin!" },
        { stage: "kd_q", role: "khanh_vy", lang: "vi", text: baseline.sentences["VI-Q"].text, baselineKey: "VI-Q" },
        { stage: "vcnv_res", role: "ngoc_huy", lang: "vi", text: baseline.sentences["VI-N"].text, baselineKey: "VI-N" },
        { stage: "tt_q", role: "khanh_vy", lang: "en", text: baseline.sentences["EN-Q"].text, baselineKey: "EN-Q" },
        { stage: "vd_res", role: "ngoc_huy", lang: "en", text: baseline.sentences["EN-N"].text, baselineKey: "EN-N" },
        { stage: "summary", role: "khanh_vy", lang: "vi", text: "Tổng kết điểm số sau bốn vòng thi: Thí sinh dẫn đầu đạt hai trăm tám mươi điểm." },
      ];

      const analyzed = [];
      for (const seg of sequence) {
        const res = await postTtsApi(baseUrl, { text: seg.text, role: seg.role, lang: seg.lang });
        if (res.status !== 200) throw new Error(`Stage ${seg.stage} returned HTTP ${res.status}`);
        const a = analyzeAudioBuffer(res.buffer, `T4-U-S1:${seg.stage}`, {
          minDurationSec: 0.5,
          requireDuration: Boolean(seg.baselineKey && requireAudioTools),
        });
        if (seg.baselineKey && a.durationSec != null) {
          const bDur = baseline.sentences[seg.baselineKey].durationSec;
          if (!(a.durationSec < bDur)) {
            throw new Error(`Stage ${seg.stage} (${a.durationSec}s) not faster than c983038 (${bDur}s)`);
          }
        }
        analyzed.push({
          stage: seg.stage,
          role: seg.role,
          durationSec: a.durationSec,
          durationVerified: a.durationVerified,
          f0: a.medianF0Hz,
          voice: res.voice,
        });
      }

      // Check paired F0 separation on same sentence for summary
      const kvPair = await postTtsApi(baseUrl, { text: baseline.sentences["VI-Q"].text, role: "khanh_vy", lang: "vi" });
      const nhPair = await postTtsApi(baseUrl, { text: baseline.sentences["VI-Q"].text, role: "ngoc_huy", lang: "vi" });
      const sep = assertGenderSeparation(kvPair, nhPair, { label: "T4-U-S1:pair", requireAudioTools });

      return {
        segments: analyzed.length,
        pairSeparationHz: sep.f0SeparationHz,
        durationVerified: sep.durationVerified,
        f0Verified: sep.f0Verified,
      };
    })
  );

  // ── Scenario 2: Rapid Dual-MC VI/EN Workload & Zero Disk Writes ──
  cases.push(
    await runCase("T4-U-S2", TIER4_UPGRADE_CATALOG[1].name, "F20,F22,F26", async () => {
      const voicesDir = path.join(WORKSPACE_DIR, "public", "uploads", "olympia-voices");
      const beforeDisk = fs.existsSync(voicesDir) ? fs.readdirSync(voicesDir).sort() : [];

      const viText = "Câu hỏi tăng tốc số ba: Việt Nam gia nhập Liên Hợp Quốc vào năm nào?";
      const enText = "Which element has the atomic number six on the periodic table?";
      const [kvVi, nhVi, kvEn, nhEn, kvSlow, kvFast] = await Promise.all([
        postTtsApi(baseUrl, { text: viText, role: "khanh_vy", lang: "vi" }),
        postTtsApi(baseUrl, { text: viText, role: "ngoc_huy", lang: "vi" }),
        postTtsApi(baseUrl, { text: enText, role: "khanh_vy", lang: "en" }),
        postTtsApi(baseUrl, { text: enText, role: "ngoc_huy", lang: "en" }),
        postTtsApi(baseUrl, { text: viText, role: "khanh_vy", lang: "vi", rate: 0.95 }),
        postTtsApi(baseUrl, { text: viText, role: "khanh_vy", lang: "vi", rate: 1.3 }),
      ]);

      for (const r of [kvVi, nhVi, kvEn, nhEn, kvSlow, kvFast]) {
        if (r.status !== 200) throw new Error(`Dual-MC request failed with HTTP ${r.status}`);
      }

      const sepVi = assertGenderSeparation(kvVi, nhVi, { label: "T4-U-S2:VI", requireAudioTools });
      const sepEn = assertGenderSeparation(kvEn, nhEn, { label: "T4-U-S2:EN", requireAudioTools });
      const aSlow = analyzeAudioBuffer(kvSlow.buffer, "T4-U-S2:slow", { requireDuration: requireAudioTools });
      const aFast = analyzeAudioBuffer(kvFast.buffer, "T4-U-S2:fast", { requireDuration: requireAudioTools });
      if (aSlow.durationSec != null && aFast.durationSec != null && !(aFast.durationSec < aSlow.durationSec)) {
        throw new Error(`Expected fast rate 1.30 (${aFast.durationSec}s) < slow 0.95 (${aSlow.durationSec}s)`);
      }

      const afterDisk = fs.existsSync(voicesDir) ? fs.readdirSync(voicesDir).sort() : [];
      if (JSON.stringify(beforeDisk) !== JSON.stringify(afterDisk)) {
        throw new Error("Zero-disk-write invariant violated during dual-MC synthesis");
      }

      return {
        viSeparationHz: sepVi.f0SeparationHz,
        enSeparationHz: sepEn.f0SeparationHz,
        durationVerified: aSlow.durationVerified && aFast.durationVerified,
        f0Verified: sepVi.f0Verified && sepEn.f0Verified,
        zeroDiskWrites: true,
      };
    })
  );

  // ── Scenario 3: Mid-Session Voice Clone Lifecycle ──
  cases.push(
    await runCase("T4-U-S3", TIER4_UPGRADE_CATALOG[2].name, "F22,F23,F24,F25", async () => {
      const auth = await adminLogin(baseUrl);
      const wav = buildSyntheticWavBuffer({ f0Hz: 145, durationSec: 1.2 });
      const up = await uploadVoiceSample(baseUrl, {
        buffer: wav,
        name: "T4U3 MidSession Clone",
        roleHint: "khanh_vy",
        provider: "local_profile",
        auth,
      });
      if (!up.ok || !up.profile?.id) throw new Error(`Upload failed (${up.status})`);

      const code = createSandboxCode(4, "t4us3");
      const host = await connectOlympiaSocket(baseUrl, { code, role: "host", key: "sandbox" });
      const disp = await connectOlympiaSocket(baseUrl, { code, role: "display" });
      let profileDeleted = false;
      try {
        // 1. Enable clone for khanh_vy via Socket.IO
        const cloneCfg = { enabled: true, provider: "local_profile", profileId: up.profile.id };
        await host.action({
          type: "tts:updateScripts",
          scripts: { mcVoiceConfig: { khanhVy: { rate: 1.25, clone: cloneCfg } } },
        });
        const stActive = await disp.waitForState(
          (s) => s?.customTtsScripts?.mcVoiceConfig?.khanhVy?.clone?.profileId === up.profile.id,
          5000
        );

        // 2. Synthesize with active clone on khanh_vy while ngoc_huy stays default male
        const text = "Thí sinh bước vào gói câu hỏi Về Đích.";
        const kvActive = await postTtsApi(baseUrl, {
          text,
          role: "khanh_vy",
          lang: "vi",
          clone: stActive.customTtsScripts.mcVoiceConfig.khanhVy.clone,
        });
        const nhDefault = await postTtsApi(baseUrl, { text, role: "ngoc_huy", lang: "vi" });
        if (kvActive.cloneUsed !== "true" || nhDefault.cloneUsed !== "false") {
          throw new Error(`Expected active cloneUsed true/false, got ${kvActive.cloneUsed}/${nhDefault.cloneUsed}`);
        }
        analyzeAudioBuffer(kvActive.buffer, "T4-U-S3:kv-active");
        const nhAnalysis = analyzeAudioBuffer(nhDefault.buffer, "T4-U-S3:nh-default");
        if (nhAnalysis.voicedFrames >= 3 && (nhAnalysis.medianF0Hz < 75 || nhAnalysis.medianF0Hz > 165)) {
          throw new Error(`Expected ngoc_huy default male F0 in [75, 165], got ${nhAnalysis.medianF0Hz}`);
        }

        // 3. Clear scripts & delete uploaded sample -> verify automatic fallback
        await host.action({ type: "tts:resetScripts" });
        await disp.waitForState((s) => s?.customTtsScripts == null, 5000);
        const del = await deleteVoiceProfile(baseUrl, up.profile.id, { auth });
        if (!del.ok) throw new Error(`Delete failed (${del.status})`);
        profileDeleted = true;

        const kvAfter = await postTtsApi(baseUrl, { text, role: "khanh_vy", lang: "vi", clone: cloneCfg });
        const nhAfter = await postTtsApi(baseUrl, { text, role: "ngoc_huy", lang: "vi" });
        if (kvAfter.status !== 200 || kvAfter.cloneUsed !== "false") {
          throw new Error(`Expected automatic fallback after delete, got ${kvAfter.status}/${kvAfter.cloneUsed}`);
        }
        const sepAfter = assertGenderSeparation(kvAfter, nhAfter, { label: "T4-U-S3:after-reset" });

        return {
          activeCloneUsed: kvActive.cloneUsed,
          fallbackCloneUsed: kvAfter.cloneUsed,
          fallbackReason: kvAfter.fallbackReason,
          restoredSeparationHz: sepAfter.f0SeparationHz,
        };
      } finally {
        host.close();
        disp.close();
        if (!profileDeleted) await deleteVoiceProfile(baseUrl, up.profile.id, { auth }).catch(() => null);
      }
    })
  );

  // ── Scenario 4: Multi-Room Auth & Persistence ──
  cases.push(
    await runCase("T4-U-S4", TIER4_UPGRADE_CATALOG[3].name, "F21,F24,F25,F26", async () => {
      const room = await createRoom(baseUrl, { name: "T4U4 Persistence Room", seatCount: 4 });
      let profileId = null;
      try {
        const wav = buildSyntheticWavBuffer({ f0Hz: 185, durationSec: 1.0 });
        const up = await uploadVoiceSample(baseUrl, {
          buffer: wav,
          name: "T4U4 Room Voice",
          roleHint: "khanh_vy",
          provider: "local_profile",
          roomCode: room.code,
          hostKey: room.hostKey,
        });
        if (!up.ok || !up.profile?.id) throw new Error(`Room hostKey upload failed (${up.status})`);
        profileId = up.profile.id;

        const h1 = await connectOlympiaSocket(baseUrl, { code: room.code, role: "host", key: room.hostKey });
        await h1.action({ type: "tts:setRate", baseRate: 1.25 });
        await h1.action({
          type: "tts:updateScripts",
          scripts: {
            mcVoiceConfig: {
              khanhVy: { rate: 1.25, clone: { enabled: true, provider: "local_profile", profileId } },
            },
          },
        });
        await h1.waitForState((s) => s?.customTtsScripts?.mcVoiceConfig?.khanhVy?.clone?.profileId === profileId, 5000);
        // Wait briefly for debounced room snapshot persistence (1500ms in socket-olympia.ts)
        await new Promise((r) => setTimeout(r, 1800));
        h1.close();

        const h2 = await connectOlympiaSocket(baseUrl, { code: room.code, role: "host", key: room.hostKey });
        const reconnected = h2.getState();
        h2.close();

        if (reconnected?.ttsSettings?.baseRate !== 1.25) {
          throw new Error(`Expected baseRate 1.25 persisted on reconnect, got ${reconnected?.ttsSettings?.baseRate}`);
        }
        if (reconnected?.customTtsScripts?.mcVoiceConfig?.khanhVy?.clone?.profileId !== profileId) {
          throw new Error(`Expected clone profileId persisted on reconnect, got ${JSON.stringify(reconnected?.customTtsScripts)}`);
        }

        const delVoice = await deleteVoiceProfile(baseUrl, profileId, { roomCode: room.code, hostKey: room.hostKey });
        if (!delVoice.ok) throw new Error(`Room hostKey voice delete failed (${delVoice.status})`);
        profileId = null;

        return { roomCode: room.code, persistedBaseRate: reconnected.ttsSettings.baseRate, persistedProfileId: up.profile.id };
      } finally {
        if (profileId) await deleteVoiceProfile(baseUrl, profileId, { auth: room.auth }).catch(() => null);
        await deleteRoom(baseUrl, room.code, room.auth);
      }
    })
  );

  // ── Scenario 5: Bilingual VI/EN + Long-Question Non-Truncation Stress ──
  cases.push(
    await runCase("T4-U-S5", TIER4_UPGRADE_CATALOG[4].name, "F20,F22,F23,F26", async () => {
      const shortText = "Đây là câu hỏi ngắn.";
      const longVi =
        "Trong lịch sử phát triển của khoa học tự nhiên hiện đại, nhà vật lý nào đã đề xuất thuyết tương đối hẹp vào năm một nghìn chín trăm linh năm, mở ra một chương mới cho việc lý giải mối quan hệ giữa không gian, thời gian, khối lượng và năng lượng trong vũ trụ bao la mà chúng ta đang quan sát và nghiên cứu ngày nay? ";
      const longEn =
        "In the history of modern science, which pioneering physicist formulated the theory of special relativity in nineteen hundred five and fundamentally reshaped our understanding of space, time, mass, and energy?";
      const combinedLong = `${longVi}${longEn}`.slice(0, 620);

      const [rShort, rLongKv, rLongNh] = await Promise.all([
        postTtsApi(baseUrl, { text: shortText, role: "khanh_vy", lang: "vi" }),
        postTtsApi(baseUrl, { text: combinedLong, role: "khanh_vy", lang: "auto" }),
        postTtsApi(baseUrl, { text: combinedLong, role: "ngoc_huy", lang: "auto" }),
      ]);

      for (const [lbl, r] of [["short", rShort], ["longKv", rLongKv], ["longNh", rLongNh]]) {
        if (r.status !== 200) throw new Error(`${lbl} returned HTTP ${r.status}`);
      }

      const aShort = analyzeAudioBuffer(rShort.buffer, "T4-U-S5:short", { requireDuration: requireAudioTools });
      const aLongKv = analyzeAudioBuffer(rLongKv.buffer, "T4-U-S5:longKv", { minDurationSec: 3.0, requireDuration: requireAudioTools });
      const aLongNh = analyzeAudioBuffer(rLongNh.buffer, "T4-U-S5:longNh", { minDurationSec: 3.0, requireDuration: requireAudioTools });

      if (aShort.durationSec != null && aLongKv.durationSec != null && !(aLongKv.durationSec > aShort.durationSec * 3)) {
        throw new Error(
          `Long question appears truncated: short=${aShort.durationSec}s vs long=${aLongKv.durationSec}s`
        );
      }
      const sep = assertGenderSeparation(rLongKv, rLongNh, { label: "T4-U-S5:long-gender", requireAudioTools });
      return {
        shortSec: aShort.durationSec,
        longKvSec: aLongKv.durationSec,
        longNhSec: aLongNh.durationSec,
        durationVerified: aShort.durationVerified && aLongKv.durationVerified && aLongNh.durationVerified,
        f0Verified: sep.f0Verified,
        f0SeparationHz: sep.f0SeparationHz,
      };
    })
  );

  // ── Scenario 6: Live Target / VPS Smoke Acceptance ──
  cases.push(
    await runCase("T4-U-S6", TIER4_UPGRADE_CATALOG[5].name, "F20,F22,F23,F24,F26", async () => {
      const healthRes = await fetch(`${baseUrl}/api/health`);
      if (healthRes.status !== 200) throw new Error(`/api/health returned ${healthRes.status}`);
      const health = await healthRes.json();

      const capRes = await fetch(`${baseUrl}/api/olympia/tts`);
      if (capRes.status !== 200) throw new Error(`GET /api/olympia/tts returned ${capRes.status}`);
      const cap = await capRes.json();
      if (typeof cap.defaultRate !== "number" || cap.defaultRate <= 1.1) {
        throw new Error(`Expected live defaultRate > 1.10, got ${cap.defaultRate}`);
      }

      // R1: All 5 baseline sentences strictly faster than c983038
      const r1Report = [];
      for (const [key, b] of Object.entries(baseline.sentences)) {
        const res = await postTtsApi(baseUrl, { text: b.text, role: "khanh_vy", lang: b.lang });
        if (res.status !== 200) throw new Error(`R1 ${key} returned ${res.status}`);
        const a = analyzeAudioBuffer(res.buffer, `T4-U-S6:R1:${key}`, {
          minDurationSec: 0.6,
          requireDuration: requireAudioTools,
        });
        if (a.durationSec != null && !(a.durationSec < b.durationSec)) {
          throw new Error(`R1 ${key} live ${a.durationSec}s not faster than c983038 ${b.durationSec}s`);
        }
        r1Report.push({
          key,
          baselineSec: b.durationSec,
          liveSec: a.durationSec,
          durationVerified: a.durationVerified,
          speedup: a.durationSec ? Number((b.durationSec / a.durationSec).toFixed(2)) : null,
        });
      }

      // R2: Male/Female F0 separation on VI-Q
      const bViQ = baseline.sentences["VI-Q"];
      const kv = await postTtsApi(baseUrl, { text: bViQ.text, role: "khanh_vy", lang: "vi" });
      const nh = await postTtsApi(baseUrl, { text: bViQ.text, role: "ngoc_huy", lang: "vi" });
      const r2Sep = assertGenderSeparation(kv, nh, { label: "T4-U-S6:R2", requireAudioTools });

      // R3: Auth guard on /api/olympia/tts/voices + automatic clone fallback
      const unauthDel = await deleteVoiceProfile(baseUrl, "smoke_nonexistent");
      if (unauthDel.status !== 401 && unauthDel.status !== 403) {
        throw new Error(`Expected 401/403 on unauthenticated DELETE /api/olympia/tts/voices, got ${unauthDel.status}`);
      }
      const fallback = await postTtsApi(baseUrl, {
        text: "Kiểm tra fallback trên target.",
        role: "ngoc_huy",
        lang: "vi",
        clone: { enabled: true, provider: "custom_http", endpointUrl: "http://127.0.0.1:1/fail" },
      });
      if (fallback.status !== 200 || fallback.cloneUsed !== "false") {
        throw new Error(`Expected 200 clone fallback, got ${fallback.status}/${fallback.cloneUsed}`);
      }

      if (ctx.baselineCompare) {
        console.log("\n  [Baseline Compare vs c983038]");
        for (const row of r1Report) {
          console.log(
            `    ${row.key.padEnd(6)} | c983038=${row.baselineSec.toFixed(3)}s | live=${row.liveSec != null ? row.liveSec.toFixed(3) + "s" : "n/a"} | speedup=${row.speedup ?? "n/a"}x`
          );
        }
      }

      return { commit: health.commit ?? null, defaultRate: cap.defaultRate, r1Report, r2Sep };
    })
  );

  return cases;
}
