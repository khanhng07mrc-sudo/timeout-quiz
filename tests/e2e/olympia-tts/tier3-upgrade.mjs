import {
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
import { assertHostPageSilent, clearTtsProbe, waitForTtsCall } from "./lib/tts-probes.mjs";

export const TIER3_UPGRADE_CATALOG = [
  {
    id: "T3-U-1",
    name: "Clone enabled for khanh_vy + default male for ngoc_huy simultaneously",
    featureArea: "F22,F23,F24",
    requirements: ["R2", "R3"],
  },
  {
    id: "T3-U-2",
    name: "Clone unreachable fallback while rate=1.35 preserves BOTH default gender F0 and fast rate",
    featureArea: "F20,F22,F23",
    requirements: ["R1", "R2", "R3"],
  },
  {
    id: "T3-U-3",
    name: "Alternating khanh_vy / ngoc_huy dialogue at fast rate (1.25) decodes cleanly with F0 separation",
    featureArea: "F20,F22",
    requirements: ["R1", "R2"],
  },
  {
    id: "T3-U-4",
    name: "Socket.IO tts:updateScripts + tts:setRate -> DisplayScreen /api/olympia/tts clone & rate -> tts:resetScripts",
    featureArea: "F21,F24,F25",
    requirements: ["R1", "R3"],
  },
  {
    id: "T3-U-5",
    name: "Puppeteer HostConsole -> TTS MANAGER Tab mc -> select/apply clone -> Display verifies -> reset default",
    featureArea: "F24,F25,F26",
    requirements: ["R3", "R4"],
  },
  {
    id: "T3-U-6",
    name: "Bilingual VI -> EN -> VI sequence with khanh_vy cloned and ngoc_huy default preserves lang & clone isolation",
    featureArea: "F22,F23",
    requirements: ["R2", "R3"],
  },
  {
    id: "T3-U-7",
    name: "Official Room hostKey upload -> profile clone synthesis -> hostKey delete -> automatic fallback",
    featureArea: "F23,F24,F26",
    requirements: ["R3", "R4"],
  },
  {
    id: "T3-U-8",
    name: "Concurrent mixed TTS capabilities, voices list, clone, default, and multi-rate workload without cross-talk",
    featureArea: "F20,F22,F23,F24",
    requirements: ["R1", "R2", "R3"],
  },
];

export async function runTier3UpgradeCases(ctx) {
  const { baseUrl } = ctx;
  const requireAudioTools = Boolean(ctx.baselineCompare && !ctx.allowNoAudioTools);
  const baseline = loadBaselineC983038();
  const cases = [];

  // ── T3-U-1: Clone khanh_vy + default ngoc_huy simultaneously ──
  cases.push(
    await runCase("T3-U-1", TIER3_UPGRADE_CATALOG[0].name, "F22,F23,F24", async () => {
      const auth = await adminLogin(baseUrl);
      const wav = buildSyntheticWavBuffer({ f0Hz: 145, durationSec: 1.1 });
      const up = await uploadVoiceSample(baseUrl, {
        buffer: wav,
        name: "T3U1 KV Clone",
        roleHint: "khanh_vy",
        provider: "local_profile",
        auth,
      });
      if (!up.ok || !up.profile?.id) throw new Error(`Upload failed (${up.status})`);
      try {
        const text = "Chào mừng quý vị khán giả đến với vòng thi Tăng Tốc.";
        const [kv, nh] = await Promise.all([
          postTtsApi(baseUrl, {
            text,
            role: "khanh_vy",
            lang: "vi",
            clone: { enabled: true, provider: "local_profile", profileId: up.profile.id },
          }),
          postTtsApi(baseUrl, { text, role: "ngoc_huy", lang: "vi" }),
        ]);
        if (kv.status !== 200 || nh.status !== 200) throw new Error(`HTTP ${kv.status}/${nh.status}`);
        if (kv.cloneUsed !== "true" || nh.cloneUsed !== "false") {
          throw new Error(`Expected kv cloneUsed=true & nh cloneUsed=false, got ${kv.cloneUsed}/${nh.cloneUsed}`);
        }
        if (Buffer.compare(kv.buffer, nh.buffer) === 0) {
          throw new Error("Cloned khanh_vy and default ngoc_huy returned identical audio bytes");
        }
        const aKv = analyzeAudioBuffer(kv.buffer, "T3-U-1:kv");
        const aNh = analyzeAudioBuffer(nh.buffer, "T3-U-1:nh");
        if (aNh.voicedFrames >= 3 && (aNh.medianF0Hz < 75 || aNh.medianF0Hz > 165)) {
          throw new Error(`Expected ngoc_huy default male F0 in [75, 165], got ${aNh.medianF0Hz} Hz`);
        }
        return { kvCloneUsed: kv.cloneUsed, nhCloneUsed: nh.cloneUsed, kvF0: aKv.medianF0Hz, nhF0: aNh.medianF0Hz };
      } finally {
        await deleteVoiceProfile(baseUrl, up.profile.id, { auth }).catch(() => null);
      }
    })
  );

  // ── T3-U-2: Clone error fallback while rate > 1.25 preserves BOTH gender AND fast rate ──
  cases.push(
    await runCase("T3-U-2", TIER3_UPGRADE_CATALOG[1].name, "F20,F22,F23", async () => {
      const text = "Câu hỏi Về Đích hai mươi điểm dành cho thí sinh đầu tiên.";
      const brokenClone = { enabled: true, provider: "custom_http", endpointUrl: "http://127.0.0.1:1/fail" };
      const [kvFast, nhFast, kvSlow] = await Promise.all([
        postTtsApi(baseUrl, { text, role: "khanh_vy", lang: "vi", rate: 1.35, clone: brokenClone }),
        postTtsApi(baseUrl, { text, role: "ngoc_huy", lang: "vi", rate: 1.35, clone: brokenClone }),
        postTtsApi(baseUrl, { text, role: "khanh_vy", lang: "vi", rate: 0.9, clone: brokenClone }),
      ]);
      for (const r of [kvFast, nhFast, kvSlow]) {
        if (r.status !== 200 || r.cloneUsed !== "false") {
          throw new Error(`Expected HTTP 200 fallback (cloneUsed=false), got ${r.status}/${r.cloneUsed}`);
        }
      }
      const sep = assertGenderSeparation(kvFast, nhFast, { label: "T3-U-2:gender", requireAudioTools });
      const aSlow = analyzeAudioBuffer(kvSlow.buffer, "T3-U-2:slow", { requireDuration: requireAudioTools });
      if (sep.kvDurationSec != null && aSlow.durationSec != null && !(sep.kvDurationSec < aSlow.durationSec)) {
        throw new Error(`Fallback ignored rate: rate=1.35 (${sep.kvDurationSec}s) >= rate=0.90 (${aSlow.durationSec}s)`);
      }
      return { ...sep, slowDurationSec: aSlow.durationSec, slowDurationVerified: aSlow.durationVerified };
    })
  );

  // ── T3-U-3: Alternating khanh_vy / ngoc_huy dialogue at fast rate ──
  cases.push(
    await runCase("T3-U-3", TIER3_UPGRADE_CATALOG[2].name, "F20,F22", async () => {
      const b = baseline.sentences["VI-Q"];
      const kv = await postTtsApi(baseUrl, { text: b.text, role: "khanh_vy", lang: "vi", rate: 1.25 });
      const nh = await postTtsApi(baseUrl, { text: b.text, role: "ngoc_huy", lang: "vi", rate: 1.25 });
      if (kv.status !== 200 || nh.status !== 200) throw new Error(`HTTP ${kv.status}/${nh.status}`);
      const sep = assertGenderSeparation(kv, nh, { label: "T3-U-3", requireAudioTools });
      if (sep.kvDurationSec != null && !(sep.kvDurationSec < b.durationSec)) {
        throw new Error(`Expected fast khanh_vy (${sep.kvDurationSec}s) < c983038 (${b.durationSec}s)`);
      }
      if (sep.nhDurationSec != null && !(sep.nhDurationSec < b.durationSec)) {
        throw new Error(`Expected fast ngoc_huy (${sep.nhDurationSec}s) < c983038 (${b.durationSec}s)`);
      }
      return sep;
    })
  );

  // ── T3-U-4: Socket.IO tts:updateScripts + tts:setRate -> DisplayScreen -> tts:resetScripts ──
  cases.push(
    await runCase("T3-U-4", TIER3_UPGRADE_CATALOG[3].name, "F21,F24,F25", async () => {
      const auth = await adminLogin(baseUrl);
      const wav = buildSyntheticWavBuffer({ f0Hz: 140, durationSec: 1.0 });
      const up = await uploadVoiceSample(baseUrl, {
        buffer: wav,
        name: "T3U4 Socket Clone",
        roleHint: "khanh_vy",
        provider: "local_profile",
        auth,
      });
      if (!up.ok || !up.profile?.id) throw new Error(`Upload failed (${up.status})`);

      const session = await setupOlympiaMatchSession(ctx, {
        openDisplay: !shouldSkipBrowser(ctx),
        allowTts503: true,
        tag: "t3u4",
      });
      try {
        await session.hostSock.action({ type: "tts:setRate", baseRate: 1.3 });
        await session.hostSock.action({
          type: "tts:updateScripts",
          scripts: {
            mcVoiceConfig: {
              khanhVy: {
                pitch: 1.05,
                rate: 1.28,
                clone: { enabled: true, provider: "local_profile", profileId: up.profile.id },
              },
            },
          },
        });
        const st = await session.hostSock.waitForState(
          (s) =>
            Math.abs((s?.ttsSettings?.baseRate ?? 0) - 1.3) < 0.01 &&
            s?.customTtsScripts?.mcVoiceConfig?.khanhVy?.clone?.profileId === up.profile.id,
          5000
        );

        let browserVerified = false;
        if (session.displayPage) {
          await sleep(150);
          await clearTtsProbe(session.displayPage);
          await session.hostSock.action({ type: "game:start" });
          const snap = await waitForTtsCall(session.displayPage, (s) => s.fetchCalls.length > 0, 8000);
          const first = snap.fetchCalls[0];
          if (!first?.clone?.enabled || first.clone.profileId !== up.profile.id) {
            throw new Error(`DisplayScreen did not forward updated clone config: ${JSON.stringify(first)}`);
          }
          if (!(Number(first.rate || 0) >= 1.2)) {
            throw new Error(`DisplayScreen did not forward updated rate: ${JSON.stringify(first)}`);
          }
          browserVerified = true;
        }

        await session.hostSock.action({ type: "tts:resetScripts" });
        await session.hostSock.waitForState((s) => s?.customTtsScripts == null, 5000);

        if (session.displayPage) {
          await sleep(150);
          await session.hostSock.action({ type: "entrance:skip" }).catch(() => null);
          await session.hostSock.action({ type: "intro:skip" });
          await session.hostSock.action({ type: "banner:skip" });
          await sleep(250);
          await session.hostSock.action({ type: "tts:command", action: "stop", meta: { immediate: true } });
          await sleep(100);
          await clearTtsProbe(session.displayPage);
          await session.hostSock.action({ type: "kd:next" });
          const resetSnap = await waitForTtsCall(
            session.displayPage,
            (s) => s.fetchCalls.some((f) => f.text.includes("Số nguyên tố")) || s.fetchCalls.length > 0,
            8000
          );
          const afterReset = resetSnap.fetchCalls.find((f) => f.text.includes("Số nguyên tố")) || resetSnap.fetchCalls[0];
          if (afterReset?.clone?.enabled) {
            throw new Error(`Expected clone disabled after tts:resetScripts, got ${JSON.stringify(afterReset.clone)}`);
          }
          await clearTtsProbe(session.displayPage);
          await session.hostSock.action({ type: "tts:command", action: "reread_question" });
          await sleep(200);
        }

        return { baseRate: st.ttsSettings.baseRate, profileId: up.profile.id, browserVerified };
      } finally {
        await session.cleanup();
        await deleteVoiceProfile(baseUrl, up.profile.id, { auth }).catch(() => null);
      }
    })
  );

  // ── T3-U-5: Puppeteer UI Flow on /olympia/host/[code]?key=... ──
  if (shouldSkipBrowser(ctx)) {
    cases.push(skipCase("T3-U-5", TIER3_UPGRADE_CATALOG[4].name, "F24,F25,F26"));
  } else {
    cases.push(
      await runCase("T3-U-5", TIER3_UPGRADE_CATALOG[4].name, "F24,F25,F26", async () => {
        const auth = await adminLogin(baseUrl);
        const wav = buildSyntheticWavBuffer({ f0Hz: 150, durationSec: 1.0 });
        const up = await uploadVoiceSample(baseUrl, {
          buffer: wav,
          name: "T3U5 HostUI Clone",
          roleHint: "khanh_vy",
          provider: "local_profile",
          auth,
        });
        if (!up.ok || !up.profile?.id) throw new Error(`Upload failed (${up.status})`);

        const code = createSandboxCode(4, "t3u5");
        const { page: hostPage, collector: hostCol } = await createTrackedPage(ctx.browser, baseUrl, "host_t3u5", {
          allowOfflineDbErrors: true,
        });
        const { page: dispPage, collector: dispCol } = await createTrackedPage(ctx.browser, baseUrl, "disp_t3u5", {
          allowOfflineDbErrors: true,
          allowTts503: true,
        });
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

          const configured = await hostPage.evaluate((profileId) => {
            const h2 = Array.from(document.querySelectorAll("h2")).find((el) =>
              /TTS MANAGER|QUẢN LÝ KỊCH BẢN/i.test(el.textContent || "")
            );
            const modal =
              document.querySelector('[data-testid="tts-manager-modal"]') ||
              h2?.closest("div.fixed") ||
              document.querySelector(".fixed.z-\\[9999\\]");
            if (!modal) return { modalFound: false, kvCardFound: false, checkboxToggled: false, matchedSelect: false };

            const cards = Array.from(modal.querySelectorAll("div.rounded-xl"));
            const kvCard = cards.find(
              (el) => /MC KHÁNH VY/i.test(el.textContent || "") && !/MC NGỌC HUY/i.test(el.textContent || "")
            );
            if (!kvCard) return { modalFound: true, kvCardFound: false, checkboxToggled: false, matchedSelect: false };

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
            return { modalFound: true, kvCardFound: true, checkboxToggled, matchedSelect };
          }, up.profile.id);
          if (!configured.modalFound || !configured.kvCardFound || !configured.checkboxToggled || !configured.matchedSelect) {
            throw new Error(`Failed to configure Khánh Vy clone in TtsManagerModal: ${JSON.stringify(configured)}`);
          }
          await sleep(250);
          await clickButtonByText(hostPage, /ÁP DỤNG KỊCH BẢN/i, { timeoutMs: 6000, waitAfterMs: 250 });
          await hostPage.waitForFunction(
            () => !Array.from(document.querySelectorAll("h2")).some((el) => /TTS MANAGER|QUẢN LÝ KỊCH BẢN/i.test(el.textContent || "")),
            { timeout: 3000 }
          );

          await hostSock.waitForState((s) => Boolean(s?.customTtsScripts?.mcVoiceConfig?.khanhVy?.clone?.enabled), 5000);
          await sleep(150);
          await clearTtsProbe(dispPage);
          await hostSock.action({ type: "game:start" });
          const snap = await waitForTtsCall(dispPage, (s) => s.fetchCalls.length > 0, 8000);
          if (!snap.fetchCalls[0]?.clone?.enabled) {
            throw new Error(`DisplayScreen did not receive UI-applied clone config: ${JSON.stringify(snap.fetchCalls[0])}`);
          }

          // Reopen modal and reset to default
          await clickButtonByText(hostPage, /TTS MANAGER/i, { timeoutMs: 8000, waitAfterMs: 300 });
          await clickButtonByText(hostPage, /Khôi phục về mặc định/i, { timeoutMs: 5000, waitAfterMs: 400 });
          await hostSock.waitForState((s) => s?.customTtsScripts == null, 5000);

          await assertHostPageSilent(hostPage, "T3-U-5");
          if (hostCol.pageErrors.length > 0 || dispCol.pageErrors.length > 0) {
            throw new Error(`Unexpected pageerror: host=${hostCol.pageErrors.length}, disp=${dispCol.pageErrors.length}`);
          }
          return { appliedAndResetViaUi: true, configured };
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
  }

  // ── T3-U-6: Bilingual VI -> EN -> VI with clone isolation ──
  cases.push(
    await runCase("T3-U-6", TIER3_UPGRADE_CATALOG[5].name, "F22,F23", async () => {
      const auth = await adminLogin(baseUrl);
      const wav = buildSyntheticWavBuffer({ f0Hz: 155, durationSec: 1.0 });
      const up = await uploadVoiceSample(baseUrl, {
        buffer: wav,
        name: "T3U6 Bilingual Clone",
        roleHint: "khanh_vy",
        provider: "local_profile",
        auth,
      });
      if (!up.ok || !up.profile?.id) throw new Error(`Upload failed (${up.status})`);
      try {
        const kvClone = { enabled: true, provider: "local_profile", profileId: up.profile.id };
        const s1 = await postTtsApi(baseUrl, { text: "Câu hỏi tiếng Việt.", role: "khanh_vy", lang: "auto", clone: kvClone });
        const s2 = await postTtsApi(baseUrl, {
          text: "What is the chemical formula of water?",
          role: "ngoc_huy",
          lang: "auto",
        });
        const s3 = await postTtsApi(baseUrl, { text: "Đáp án hoàn toàn chính xác!", role: "khanh_vy", lang: "auto", clone: kvClone });
        for (const r of [s1, s2, s3]) {
          if (r.status !== 200) throw new Error(`HTTP ${r.status}`);
          analyzeAudioBuffer(r.buffer, "T3-U-6");
        }
        if (s1.lang !== "vi" || s2.lang !== "en" || s3.lang !== "vi") {
          throw new Error(`Expected lang sequence vi->en->vi, got ${s1.lang}->${s2.lang}->${s3.lang}`);
        }
        if (s1.cloneUsed !== "true" || s2.cloneUsed !== "false" || s3.cloneUsed !== "true") {
          throw new Error(`Expected cloneUsed true/false/true, got ${s1.cloneUsed}/${s2.cloneUsed}/${s3.cloneUsed}`);
        }
        return { langs: [s1.lang, s2.lang, s3.lang], clones: [s1.cloneUsed, s2.cloneUsed, s3.cloneUsed] };
      } finally {
        await deleteVoiceProfile(baseUrl, up.profile.id, { auth }).catch(() => null);
      }
    })
  );

  // ── T3-U-7: Official Room hostKey upload -> synthesize -> delete -> fallback ──
  cases.push(
    await runCase("T3-U-7", TIER3_UPGRADE_CATALOG[6].name, "F23,F24,F26", async () => {
      const room = await createRoom(baseUrl, { name: "T3U7 HostKey Flow", seatCount: 4 });
      let profileId = null;
      try {
        const wav = buildSyntheticWavBuffer({ f0Hz: 138, durationSec: 1.0 });
        const up = await uploadVoiceSample(baseUrl, {
          buffer: wav,
          name: "T3U7 HostKey Voice",
          roleHint: "ngoc_huy",
          provider: "local_profile",
          roomCode: room.code,
          hostKey: room.hostKey,
        });
        if (!up.ok || !up.profile?.id) throw new Error(`HostKey upload failed (${up.status})`);
        profileId = up.profile.id;

        const r1 = await postTtsApi(baseUrl, {
          text: "Kiểm tra giọng clone qua host key.",
          role: "ngoc_huy",
          lang: "vi",
          clone: { enabled: true, provider: "local_profile", profileId },
        });
        if (r1.status !== 200 || r1.cloneUsed !== "true") {
          throw new Error(`Expected cloneUsed=true before delete, got ${r1.status}/${r1.cloneUsed}`);
        }

        const del = await deleteVoiceProfile(baseUrl, profileId, { roomCode: room.code, hostKey: room.hostKey });
        if (!del.ok) throw new Error(`HostKey delete failed (${del.status})`);
        profileId = null;

        const r2 = await postTtsApi(baseUrl, {
          text: "Kiểm tra tự động fallback sau khi xóa.",
          role: "ngoc_huy",
          lang: "vi",
          clone: { enabled: true, provider: "local_profile", profileId: up.profile.id },
        });
        if (r2.status !== 200 || r2.cloneUsed !== "false") {
          throw new Error(`Expected fallback cloneUsed=false after delete, got ${r2.status}/${r2.cloneUsed}`);
        }
        return { roomCode: room.code, beforeClone: r1.cloneUsed, afterClone: r2.cloneUsed };
      } finally {
        if (profileId) await deleteVoiceProfile(baseUrl, profileId, { auth: room.auth }).catch(() => null);
        await deleteRoom(baseUrl, room.code, room.auth);
      }
    })
  );

  // ── T3-U-8: Concurrent mixed workload ──
  cases.push(
    await runCase("T3-U-8", TIER3_UPGRADE_CATALOG[7].name, "F20,F22,F23,F24", async () => {
      const text = `Tải hỗn hợp đồng thời ${Date.now()}`;
      const [capRes, listRes, kvClone, nhDefault, kvSlow, nhFast] = await Promise.all([
        fetch(`${baseUrl}/api/olympia/tts`).then((r) => r.json().then((j) => ({ status: r.status, j }))),
        listVoiceProfiles(baseUrl),
        postTtsApi(baseUrl, {
          text,
          role: "khanh_vy",
          lang: "vi",
          clone: { enabled: true, provider: "local_profile", targetPitchHz: 140 },
        }),
        postTtsApi(baseUrl, { text, role: "ngoc_huy", lang: "vi" }),
        postTtsApi(baseUrl, { text, role: "khanh_vy", lang: "vi", rate: 0.9 }),
        postTtsApi(baseUrl, { text, role: "ngoc_huy", lang: "vi", rate: 1.35 }),
      ]);
      if (capRes.status !== 200 || !listRes.ok) throw new Error(`GET failed: ${capRes.status}/${listRes.status}`);
      for (const r of [kvClone, nhDefault, kvSlow, nhFast]) {
        if (r.status !== 200) throw new Error(`Concurrent POST failed with ${r.status}`);
        analyzeAudioBuffer(r.buffer, "T3-U-8");
      }
      if (kvClone.cloneUsed !== "true" || nhDefault.cloneUsed !== "false") {
        throw new Error(`Clone cross-talk in concurrent batch: ${kvClone.cloneUsed}/${nhDefault.cloneUsed}`);
      }
      return { concurrentOk: 6, kvCloneUsed: kvClone.cloneUsed, nhCloneUsed: nhDefault.cloneUsed };
    })
  );

  return cases;
}
