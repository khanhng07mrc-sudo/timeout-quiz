import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

import {
  MASTER_KEY,
  sleep,
  findBrowserExecutable,
  launchBrowser,
  loginAdminFast,
  loginAdminViaUi,
  launchOlympiaSandbox,
  getDisplayFrame,
  getPlayerFrame,
  selectSandboxSeatTab,
  clickButtonByText,
  tryClickButtonByText,
  findButtonByText,
  triggerPointerDownBuzzer,
} from "../../perf-remediation/lib/browser.mjs";
import { getInstrumentationScript } from "../../perf-remediation/lib/cdp-profiler.mjs";
import { decodePng, analyzeRegions, compareImages } from "../../perf-remediation/lib/visual-parity.mjs";
import {
  getTtsProbeScript,
  installTtsProbes,
  readTtsProbe,
  clearTtsProbe,
} from "../../olympia-tts/lib/tts-probes.mjs";

const require = createRequire(import.meta.url);
const { io } = require("socket.io-client");

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const SUITE_DIR = path.resolve(__dirname, "..");
export const WORKSPACE_DIR = path.resolve(__dirname, "../../../..");

export {
  MASTER_KEY,
  sleep,
  findBrowserExecutable,
  launchBrowser,
  loginAdminFast,
  loginAdminViaUi,
  launchOlympiaSandbox,
  getDisplayFrame,
  getPlayerFrame,
  selectSandboxSeatTab,
  clickButtonByText,
  tryClickButtonByText,
  findButtonByText,
  triggerPointerDownBuzzer,
  getInstrumentationScript,
  decodePng,
  analyzeRegions,
  compareImages,
  getTtsProbeScript,
  installTtsProbes,
  readTtsProbe,
  clearTtsProbe,
};

export const FORBIDDEN_SECRET_KEYS = [
  "correctAnswer",
  "answer",
  "a",
  "acceptedAnswers",
  "solution",
  "keyword",
  "explanation",
];

export const VALID_ENTITY_TYPES = [
  "person",
  "place",
  "work",
  "chemical",
  "number",
  "ratio",
  "percent",
  "year",
  "century",
  "general",
];

export const PRESET_BANKS = {
  olympia_preset_mrc_ftu: {
    id: "olympia_preset_mrc_ftu",
    expectedVcnvAnswer: "THỊ TRƯỜNG",
    expectedKdSubstring: "MRC FTU",
  },
  olympia_preset_quan_ly_hoc: {
    id: "olympia_preset_quan_ly_hoc",
    expectedVcnvAnswer: "QUẢN TRỊ",
    expectedKdSubstring: "Quản lý học",
  },
  olympia_preset_dauthau_bacai: {
    id: "olympia_preset_dauthau_bacai",
    expectedVcnvAnswer: "ẮC QUY NƯỚC",
    expectedKdSubstring: null,
  },
  olympia_preset_o25_o26_full: {
    id: "olympia_preset_o25_o26_full",
    expectedVcnvAnswer: "TIÊU LỆNH CHỮA CHÁY",
    expectedKdSubstring: "Số nguyên tố chẵn duy nhất",
  },
};

export const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc ^= buf[i];
    for (let j = 0; j < 8; j++) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, "ascii");
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

/**
 * Generates a deterministic high-contrast 320x180 RGBA PNG data URI offline
 * so PlayerPad media & lightbox tests never depend on external CDNs.
 */
export function buildInlineTestPngDataUri(width = 320, height = 180) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4 + 1;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const rowOff = y * stride;
    raw[rowOff] = 0; // filter none
    for (let x = 0; x < width; x++) {
      const px = rowOff + 1 + x * 4;
      const inBorder = x < 8 || x >= width - 8 || y < 8 || y >= height - 8;
      const inCross = Math.abs(x - width / 2) < 12 || Math.abs(y - height / 2) < 12;
      if (inBorder) {
        raw[px] = 245;
        raw[px + 1] = 158;
        raw[px + 2] = 11;
        raw[px + 3] = 255;
      } else if (inCross) {
        raw[px] = 255;
        raw[px + 1] = 255;
        raw[px + 2] = 255;
        raw[px + 3] = 255;
      } else {
        raw[px] = Math.round((x / width) * 60) + 15;
        raw[px + 1] = Math.round((y / height) * 110) + 55;
        raw[px + 2] = 195;
        raw[px + 3] = 255;
      }
    }
  }
  const idat = zlib.deflateSync(raw);
  const pngBuf = Buffer.concat([
    PNG_MAGIC,
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", idat),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
  return `data:image/png;base64,${pngBuf.toString("base64")}`;
}

export const DEFAULT_INLINE_TEST_PNG_DATA_URI = buildInlineTestPngDataUri(320, 180);

export const DEFAULT_INLINE_TEST_SVG_DATA_URI =
  "data:image/svg+xml;charset=utf-8," +
  encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="240" viewBox="0 0 400 240">
      <rect width="400" height="240" fill="#0f172a"/>
      <rect x="16" y="16" width="368" height="208" rx="16" fill="#1d4ed8" stroke="#f59e0b" stroke-width="6"/>
      <circle cx="200" cy="120" r="56" fill="#fde047"/>
      <text x="200" y="128" font-family="Arial" font-size="24" font-weight="bold" fill="#0f172a" text-anchor="middle">OLYMPIA</text>
    </svg>`
  );

export function hasBrowserExecutable() {
  try {
    return Boolean(findBrowserExecutable());
  } catch {
    return null;
  }
}

export function shouldSkipBrowser(ctx) {
  return Boolean(ctx?.apiOnly || ctx?.skipBrowser || !ctx?.browser);
}

export function skipCase(id, name, area, reason = "Browser skipped (--api-only / no Edge/Chrome)") {
  return {
    id,
    name,
    area,
    status: "skipped",
    durationMs: 0,
    metrics: { skippedReason: reason },
  };
}

export async function runBrowserCase(ctx, id, name, area, fn) {
  if (shouldSkipBrowser(ctx)) {
    return skipCase(id, name, area);
  }
  return runCase(id, name, area, fn);
}

export async function runCase(id, name, area, fn) {
  const t0 = Date.now();
  try {
    const detail = await fn();
    return {
      id,
      name,
      area,
      status: "passed",
      durationMs: Date.now() - t0,
      metrics: detail && typeof detail === "object" ? detail : undefined,
    };
  } catch (err) {
    return {
      id,
      name,
      area,
      status: "failed",
      durationMs: Date.now() - t0,
      error: err?.message || String(err),
    };
  }
}

export function summarizeCases(tier, name, cases) {
  const passed = cases.filter((c) => c.status === "passed").length;
  const failed = cases.filter((c) => c.status === "failed").length;
  const skipped = cases.filter((c) => c.status === "skipped").length;
  return {
    tier,
    name,
    passed,
    failed,
    skipped,
    total: cases.length,
    cases,
  };
}

/**
 * Self-contained browser script wrapping window.BroadcastChannel for
 * `quizorra_olympia_tts_speaker` and `quizorra_olympia_bot_speech`.
 */
export function getBroadcastChannelSpyScript() {
  return `(() => {
    if (window.__BC_SPY_INSTALLED__) return;
    window.__BC_SPY_INSTALLED__ = true;

    const WATCHED = new Set([
      "quizorra_olympia_tts_speaker",
      "quizorra_olympia_bot_speech"
    ]);
    const events = [];
    const MAX_EVENTS = 1000;

    function pushEvent(channel, direction, data) {
      const payload = data && typeof data === "object" ? data : { raw: data };
      events.push({
        ts: Date.now(),
        perfNow: Math.round(performance.now() * 100) / 100,
        channel,
        direction,
        speechId: typeof payload.speechId === "string" ? payload.speechId : null,
        kind: typeof payload.kind === "string" ? payload.kind : (typeof payload.type === "string" ? payload.type : null),
        speaker: payload.speaker ?? null,
        ttsState: payload.ttsState ?? null,
        text: typeof payload.text === "string" ? payload.text : (typeof payload.spokenText === "string" ? payload.spokenText : null),
        round: payload.round ?? null,
        turnIdx: payload.turnIdx ?? null,
        qIdx: payload.qIdx ?? null,
        seatId: payload.seatId ?? null,
        data: payload,
      });
      if (events.length > MAX_EVENTS) events.shift();
    }

    const OrigBC = window.BroadcastChannel;
    if (typeof OrigBC === "function") {
      const WrappedBC = function BroadcastChannelSpy(name) {
        const bc = new OrigBC(name);
        if (WATCHED.has(String(name))) {
          const origPost = bc.postMessage.bind(bc);
          bc.postMessage = function wrappedPostMessage(msg) {
            try {
              pushEvent(String(name), "out", msg);
            } catch {}
            return origPost(msg);
          };
          try {
            bc.addEventListener("message", (ev) => {
              pushEvent(String(name), "in", ev?.data);
            });
          } catch {}
        }
        return bc;
      };
      WrappedBC.prototype = OrigBC.prototype;
      Object.setPrototypeOf(WrappedBC, OrigBC);
      window.BroadcastChannel = WrappedBC;
    }

    window.__BC_SPY__ = {
      getEvents(channelName = null) {
        if (!channelName) return events.slice();
        return events.filter((e) => e.channel === channelName);
      },
      clear() {
        events.length = 0;
      },
    };
  })();`;
}

export async function installBroadcastChannelSpy(page) {
  const script = getBroadcastChannelSpyScript();
  await page.evaluateOnNewDocument(script);
  try {
    await page.evaluate(script);
  } catch {
    // Page may still be on about:blank
  }
}

export async function readBroadcastChannelSpy(pageOrFrame, channelName = null) {
  return pageOrFrame.evaluate((ch) => {
    if (!window.__BC_SPY__) return [];
    return window.__BC_SPY__.getEvents(ch);
  }, channelName);
}

export async function clearBroadcastChannelSpy(pageOrFrame) {
  return pageOrFrame.evaluate(() => {
    if (window.__BC_SPY__) window.__BC_SPY__.clear();
  });
}

export function createErrorCollector(opts = {}) {
  return {
    pageErrors: [],
    consoleErrors: [],
    http5xxErrors: [],
    unexpectedHttpErrors: [],
    expectedOfflineDbErrors: [],
    missingAudio404s: [],
    allowOfflineDbErrors: Boolean(opts.allowOfflineDbErrors),
    allowTts503: Boolean(opts.allowTts503),
    lastDb500At: 0,
  };
}

export async function createTrackedPage(browserOrContext, baseUrl, label, opts = {}) {
  const page = await browserOrContext.newPage();
  const collector = opts.collector || createErrorCollector(opts);
  const viewport = opts.viewport || { width: 1920, height: 1080 };

  await page.setBypassServiceWorker(true);
  await page.setViewport({ ...viewport, deviceScaleFactor: 1 });
  await page.evaluateOnNewDocument(getInstrumentationScript());
  if (opts.installTtsProbe !== false) {
    await page.evaluateOnNewDocument(getTtsProbeScript());
  }
  if (opts.installBcSpy !== false) {
    await page.evaluateOnNewDocument(getBroadcastChannelSpyScript());
  }

  const cdp = await page.createCDPSession();
  await cdp.send("Network.enable");

  cdp.on("Network.responseReceived", (ev) => {
    const urlStr = ev.response.url || "";
    const shortUrl = urlStr.replace(baseUrl, "");
    const status = ev.response.status;
    if (status >= 500) {
      if (
        collector.allowOfflineDbErrors &&
        (shortUrl.startsWith("/api/quiz-bank") || shortUrl.startsWith("/api/rooms")) &&
        status === 500
      ) {
        collector.lastDb500At = Date.now();
        collector.expectedOfflineDbErrors.push({ page: label, url: shortUrl, status });
      } else if (collector.allowTts503 && shortUrl.startsWith("/api/olympia/tts") && status === 503) {
        // allowed
      } else {
        collector.http5xxErrors.push({ page: label, url: shortUrl, status });
      }
    } else if (status >= 400) {
      if (shortUrl.startsWith("/olympia-audio/") && status === 404) {
        collector.missingAudio404s.push({ page: label, url: shortUrl, status });
      } else if (
        !(opts.allow4xxUrls || []).some((prefix) => shortUrl.startsWith(prefix))
      ) {
        collector.unexpectedHttpErrors.push({ page: label, url: shortUrl, status });
      }
    }
  });

  page.on("pageerror", (err) => {
    collector.pageErrors.push({ page: label, message: err?.message || String(err) });
  });

  page.on("console", (msg) => {
    if (msg.type() === "error") {
      const text = msg.text() || "";
      const locUrl = msg.location()?.url || "";
      const isExpectedDb500 =
        collector.allowOfflineDbErrors &&
        text.includes("500") &&
        (locUrl.includes("/api/quiz-bank") || locUrl.includes("/api/rooms") || Date.now() - collector.lastDb500At < 1500);
      const isExpectedAudio404 =
        text.includes("404") && locUrl.includes("/olympia-audio/");
      if (!isExpectedDb500 && !isExpectedAudio404) {
        collector.consoleErrors.push({ page: label, message: text.slice(0, 400), url: locUrl });
      }
    }
  });

  if (opts.autoAcceptDialogs !== false) {
    page.on("dialog", async (dialog) => {
      try {
        await dialog.accept();
      } catch {}
    });
  }

  return { page, cdp, collector };
}

export function assertNoRuntimeErrors(collector, contextLabel = "test", opts = {}) {
  if (collector.pageErrors.length > 0) {
    throw new Error(
      `[${contextLabel}] Uncaught pageerror(s): ${collector.pageErrors.map((e) => `${e.page}: ${e.message}`).join(" | ")}`
    );
  }
  if (collector.http5xxErrors.length > 0) {
    throw new Error(
      `[${contextLabel}] HTTP >= 500 error(s): ${collector.http5xxErrors.map((e) => `${e.page}: ${e.status} ${e.url}`).join(" | ")}`
    );
  }
  if (opts.failOnConsoleErrors) {
    const critical = collector.consoleErrors.filter(
      (e) =>
        e.message.includes("RangeError") ||
        e.message.includes("TypeError") ||
        e.message.includes("ReferenceError") ||
        e.message.includes("Unhandled") ||
        e.message.includes("Maximum call stack")
    );
    if (critical.length > 0) {
      throw new Error(
        `[${contextLabel}] Critical console.error(s): ${critical.map((e) => `${e.page}: ${e.message}`).join(" | ")}`
      );
    }
  }
}

/**
 * Connects to Socket.IO `/olympia` and explicitly emits `"join"`.
 */
export function connectOlympiaSocket(baseUrl, joinPayload, opts = {}) {
  const { timeoutMs = 10000, allowJoinError = false } = opts;
  return new Promise((resolve, reject) => {
    const socket = io(`${baseUrl}/olympia`, {
      transports: ["websocket", "polling"],
      forceNew: true,
      reconnection: false,
      timeout: timeoutMs,
    });

    let latestState = null;
    const stateListeners = new Set();
    const ttsCommands = [];

    socket.on("state", (s) => {
      latestState = s;
      if (s?.ttsCommand) {
        ttsCommands.push({ ts: Date.now(), ...s.ttsCommand });
      }
      for (const cb of stateListeners) {
        try {
          cb(s);
        } catch {}
      }
    });

    const timer = setTimeout(() => {
      try {
        socket.disconnect();
      } catch {}
      reject(new Error(`Olympia socket connect/join timeout (${JSON.stringify(joinPayload)})`));
    }, timeoutMs);

    socket.on("connect", () => {
      socket.emit("join", joinPayload, (ack) => {
        clearTimeout(timer);
        if (ack?.state) latestState = ack.state;
        if (!allowJoinError && !ack?.ok) {
          try {
            socket.disconnect();
          } catch {}
          reject(new Error(`Olympia socket join failed: ${JSON.stringify(ack)}`));
          return;
        }

        const emitAck = (ev, payload, ackTimeoutMs = 8000) =>
          new Promise((res, rej) => {
            const t = setTimeout(() => {
              rej(new Error(`Socket emitAck('${ev}') timed out after ${ackTimeoutMs}ms`));
            }, ackTimeoutMs);
            socket.emit(ev, payload, (ackRes) => {
              clearTimeout(t);
              if (ackRes?.state) latestState = ackRes.state;
              res(ackRes);
            });
          });

        const waitForState = (predicate, waitMs = 10000) =>
          new Promise((res, rej) => {
            if (latestState && predicate(latestState)) {
              res(latestState);
              return;
            }
            let done = false;
            const wt = setTimeout(() => {
              if (done) return;
              done = true;
              stateListeners.delete(onState);
              rej(
                new Error(
                  `waitForState timed out after ${waitMs}ms (stage=${latestState?.stage}, round=${latestState?.currentRound}, version=${latestState?.version})`
                )
              );
            }, waitMs);
            function onState(s) {
              if (done) return;
              if (predicate(s)) {
                done = true;
                clearTimeout(wt);
                stateListeners.delete(onState);
                res(s);
              }
            }
            stateListeners.add(onState);
          });

        const syncAction = async (ev, payload) => {
          const prevVer = latestState?.version ?? -1;
          const res = await emitAck(ev, payload);
          if ((res?.ok ?? true) && (latestState?.version ?? -1) <= prevVer) {
            await waitForState((s) => (s?.version ?? -1) > prevVer, 350).catch(() => null);
          }
          return res;
        };

        resolve({
          socket,
          joinAck: ack,
          getState: () => latestState,
          getTtsCommands: () => ttsCommands.slice(),
          emitAck,
          action: (payload) => syncAction("action", payload),
          changeQuizBank: (payload) => syncAction("olympia:change_quiz_bank", payload),
          buzz: (payload = {}) => syncAction("buzz", payload),
          answer: (text) => syncAction("answer", { text }),
          pick: (points) => syncAction("pick", { points }),
          sandboxBot: (payload) => syncAction("sandbox:bot", payload),
          waitForState,
          close: () => {
            stateListeners.clear();
            try {
              socket.disconnect();
            } catch {}
          },
        });
      });
    });

    socket.on("connect_error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
}

// ── HTTP Helpers ─────────────────────────────────────────────────────────────

export async function apiHealth(baseUrl) {
  const res = await fetch(`${baseUrl}/api/health`, { signal: AbortSignal.timeout(5000) });
  const body = await res.json().catch(() => ({}));
  return { status: res.status, ok: res.ok, body };
}

export async function adminAuth(baseUrl, password = process.env.E2E_ADMIN_PASSWORD || MASTER_KEY) {
  const res = await fetch(`${baseUrl}/api/admin/auth`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ password }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || !body?.success) {
    throw new Error(`POST /api/admin/auth failed (${res.status}): ${JSON.stringify(body)}`);
  }
  const setCookie = typeof res.headers.getSetCookie === "function" ? res.headers.getSetCookie() : [];
  const cookieHeader = setCookie.map((c) => c.split(";")[0]).join("; ");
  const headers = {};
  if (body.token) headers["Authorization"] = `Bearer ${body.token}`;
  if (cookieHeader) headers["Cookie"] = cookieHeader;
  return { token: body.token || null, cookieHeader, user: body.user || null, headers };
}

export async function createOfficialRoom(baseUrl, opts = {}) {
  const {
    name = `Olympia Overhaul ${Date.now()}`,
    rulesetId = "O26",
    o22Quarter,
    chpQuestionLimit = 3,
    seatCount = 4,
    rounds = ["khoiDong", "vcnv", "tangToc", "veDich"],
    questionSet,
    playIntroOnCreate = false,
    password = MASTER_KEY,
    teams = [],
  } = opts;

  const auth = await adminAuth(baseUrl, password);
  const headers = { "Content-Type": "application/json", ...auth.headers };
  const res = await fetch(`${baseUrl}/api/rooms`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      name,
      mode: "OLYMPIA",
      teamMode: "INDIVIDUAL",
      hostId: auth.user?.id || "demo-host-id",
      teams,
      config: {
        powerupEnabled: false,
        allowedPowerups: [],
        olympia: {
          rulesetId,
          ...(o22Quarter ? { o22Quarter } : {}),
          chpQuestionLimit,
          rounds,
          ...(questionSet ? { questionSet } : {}),
          seatCount,
          playIntroOnCreate,
        },
      },
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (res.status !== 201 || !data?.room?.code) {
    throw new Error(`POST /api/rooms failed (${res.status}): ${JSON.stringify(data)}`);
  }
  return { code: data.room.code, hostKey: data.hostKey, room: data.room, auth };
}

export function createSandboxCode(seats = 4, tag = "") {
  const clamped = Math.max(2, Math.min(8, Number(seats) || 4));
  const suffix = tag || `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  return `sandbox${clamped}_${suffix}`;
}

export async function createSandboxRoomApi(baseUrl, opts = {}) {
  const {
    teams,
    quizBankId,
    quizBankTitle,
    rulesetId = "O26",
    o22Quarter,
    chpQuestionLimit = 3,
    rounds,
    playIntroOnCreate = false,
    questionSet,
    rawBody = null,
    allowError = false,
  } = opts;

  const bodyPayload = rawBody ?? {
    mode: "OLYMPIA",
    ...(quizBankId !== undefined ? { quizBankId } : {}),
    ...(quizBankTitle !== undefined ? { quizBankTitle } : {}),
    ...(teams ? { teams } : {}),
    config: {
      olympia: {
        rulesetId,
        ...(o22Quarter ? { o22Quarter } : {}),
        chpQuestionLimit,
        ...(rounds ? { rounds } : {}),
        playIntroOnCreate,
        ...(questionSet ? { questionSet } : {}),
      },
    },
  };

  const res = await fetch(`${baseUrl}/api/sandbox/create`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(bodyPayload),
  });
  const body = await res.json().catch(() => ({}));
  if (!allowError && (!res.ok || !body?.success || !body?.code)) {
    throw new Error(`POST /api/sandbox/create failed (${res.status}): ${JSON.stringify(body)}`);
  }
  return { status: res.status, ok: res.ok, body, code: body?.code ?? null, hostKey: body?.hostKey ?? null };
}

export async function getRoomApi(baseUrl, code, opts = {}) {
  const headers = {};
  if (opts.hostKey) headers["x-host-key"] = opts.hostKey;
  if (opts.auth?.headers) Object.assign(headers, opts.auth.headers);
  const res = await fetch(`${baseUrl}/api/rooms/${encodeURIComponent(code)}`, {
    method: "GET",
    headers,
  });
  const body = await res.json().catch(() => ({}));
  return { status: res.status, ok: res.ok, body, room: body?.room ?? null };
}

export async function patchRoomApi(baseUrl, code, payload, opts = {}) {
  const headers = { "Content-Type": "application/json" };
  if (opts.hostKey) headers["x-host-key"] = opts.hostKey;
  if (opts.sandboxHeader) headers["x-sandbox"] = "1";
  if (opts.auth?.headers) Object.assign(headers, opts.auth.headers);
  const qs = opts.sandboxQuery ? "?sandbox=1" : "";
  const res = await fetch(`${baseUrl}/api/rooms/${encodeURIComponent(code)}${qs}`, {
    method: "PATCH",
    headers,
    body: JSON.stringify(payload),
  });
  const body = await res.json().catch(() => ({}));
  return { status: res.status, ok: res.ok, body, room: body?.room ?? null };
}

export async function deleteRoom(baseUrl, code, auth = null) {
  if (!code) return false;
  const headers = { ...(auth?.headers || {}) };
  const res = await fetch(`${baseUrl}/api/rooms/${encodeURIComponent(code)}`, {
    method: "DELETE",
    headers,
  }).catch(() => null);
  return Boolean(res && res.ok);
}

export async function postBotIntel(baseUrl, payload, opts = {}) {
  const res = await fetch(`${baseUrl}/api/olympia/bot-intel`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(opts.headers || {}) },
    body: typeof payload === "string" ? payload : JSON.stringify(payload),
    signal: AbortSignal.timeout(opts.timeoutMs || 15000),
  });
  const body = await res.json().catch(() => ({}));
  return { status: res.status, ok: res.ok, body };
}

export async function postBotIntelBatch(baseUrl, payload, opts = {}) {
  const res = await fetch(`${baseUrl}/api/olympia/bot-intel/batch`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(opts.headers || {}) },
    body: typeof payload === "string" ? payload : JSON.stringify(payload),
    signal: AbortSignal.timeout(opts.timeoutMs || 15000),
  });
  const body = await res.json().catch(() => ({}));
  return { status: res.status, ok: res.ok, body };
}

// ── Deterministic Overhaul Question Set ──────────────────────────────────────

export function buildOverhaulQuestionSet(overrides = {}) {
  const solo = {};
  for (let s = 1; s <= 8; s++) {
    solo[String(s)] = [
      {
        subject: "Văn học",
        kdZone: "SOCIAL_SCI",
        q: `Thể thơ nào của dân tộc có cấu trúc hai câu 7 tiếng xen cặp 6-8 tiếng? (TS ${s})`,
        a: "song thất lục bát",
        explanation: "Song thất lục bát là thể thơ cổ truyền của Việt Nam.",
      },
      {
        subject: "Thể thao",
        kdZone: "GENERAL",
        q: "Vận động viên bắn súng nào đã mang về tấm Huy chương Vàng Olympic đầu tiên trong lịch sử thể thao Việt Nam tại Rio 2016?",
        a: "Hoàng Xuân Vinh",
        explanation: "Hoàng Xuân Vinh giành HCV 10m súng ngắn hơi nam tại Olympic Rio 2016.",
      },
      {
        subject: "Địa lý",
        kdZone: "SOCIAL_SCI",
        q: "Đỉnh núi nào cao nhất Việt Nam nằm trên dãy Hoàng Liên Sơn?",
        a: "Fansipan",
      },
      {
        subject: "Hóa học",
        kdZone: "NATURAL_SCI",
        q: "Khí nào chiếm khoảng 78% thể tích không khí khô?",
        a: "Nitơ (N2)",
      },
      {
        subject: "Lịch sử",
        kdZone: "SOCIAL_SCI",
        q: "Chiến thắng Điện Biên Phủ diễn ra vào năm nào?",
        a: "1954",
      },
      {
        subject: "Toán học",
        kdZone: "MATH_IT",
        q: "Số nguyên tố chẵn duy nhất là số nào?",
        a: "2",
      },
    ];
  }

  const shared = [
    {
      subject: "Văn học",
      kdZone: "SOCIAL_SCI",
      q: "Tác phẩm Truyện Kiều là sáng tác của đại thi hào nào?",
      a: "Nguyễn Du",
    },
    {
      subject: "Thể thao",
      kdZone: "GENERAL",
      q: "Vận động viên bắn súng nào đã mang về tấm Huy chương Vàng Olympic đầu tiên trong lịch sử thể thao Việt Nam tại Rio 2016?",
      a: "Hoàng Xuân Vinh",
    },
    {
      subject: "Lịch sử",
      kdZone: "SOCIAL_SCI",
      q: "Việt Nam bước vào thế kỷ nào trong giai đoạn 2001–2100?",
      a: "Thế kỷ 21",
    },
    {
      subject: "Toán học",
      kdZone: "MATH_IT",
      q: "Nước tinh khiết sôi ở bao nhiêu độ C tại áp suất 1 atm?",
      a: "100",
    },
  ];

  const base = {
    id: `e2e_olympia_overhaul_${Date.now()}`,
    name: "Bộ đề E2E Olympia Overhaul",
    balancedRandom: false,
    khoiDong: { solo, shared },
    vcnv: {
      answer: "VƯỢT THỬ THÁCH",
      rows: [
        { hint: "Thủ đô của nước Việt Nam", answer: "HÀ NỘI" },
        { hint: "Đại dương lớn nhất hành tinh", answer: "THÁI BÌNH DƯƠNG" },
        { hint: "Kim loại lỏng ở nhiệt độ phòng", answer: "THỦY NGÂN" },
        { hint: "Hành tinh thứ 4 tính từ Mặt Trời", answer: "SAO HỎA" },
      ],
      centerQuestion: {
        q: "Đỉnh núi nào cao nhất dãy Hoàng Liên Sơn?",
        a: "Fansipan",
      },
    },
    tangToc: [
      { q: "Số tiếp theo của dãy 2, 4, 8, 16 là số nào?", answer: "32", category: "iq", duration: 20 },
      { q: "Ký hiệu hóa học của nguyên tố Sắt là gì?", answer: "Fe", category: "data", duration: 20 },
      { q: "Thủ đô của Nhật Bản là thành phố nào?", answer: "Tokyo", category: "arrange", duration: 30 },
      {
        q: "Nguyên tố hóa học nào có số hiệu nguyên tử là 92 và được dùng làm nhiên liệu hạt nhân phổ biến?",
        answer: "Urani",
        category: "data",
        duration: 30,
      },
    ],
    veDich: {
      "10": Array.from({ length: 12 }, (_, i) => ({
        q: `Câu 10 điểm số ${i + 1}: 15 cộng 25 bằng bao nhiêu?`,
        a: "40",
        explanation: "15 + 25 = 40.",
      })),
      "20": Array.from({ length: 16 }, (_, i) => ({
        q:
          i === 0
            ? "Quan sát hình ảnh minh họa: Vận động viên bắn súng nào mang về tấm HCV Olympic đầu tiên cho Việt Nam tại Rio 2016?"
            : `Câu 20 điểm số ${i + 1}: Quan sát hình ảnh và cho biết biểu tượng màu vàng trên nền xanh đại diện cho đại hội thể thao nào?`,
        a: i === 0 ? "Hoàng Xuân Vinh" : "Olympic",
        media: i % 2 === 0 ? DEFAULT_INLINE_TEST_PNG_DATA_URI : DEFAULT_INLINE_TEST_SVG_DATA_URI,
        mediaType: "image",
        explanation: i === 0 ? "Hoàng Xuân Vinh tại Olympic Rio 2016." : "Hình ảnh minh họa nội bộ.",
      })),
      "30": Array.from({ length: 12 }, (_, i) => ({
        q: `Câu 30 điểm số ${i + 1}: Tác giả bài thơ Bình Ngô đại cáo là danh nhân nào?`,
        a: "Nguyễn Trãi",
      })),
      "40": Array.from({ length: 8 }, (_, i) => ({
        q: `Câu 40 điểm số ${i + 1}: Nguyên tố nào đứng đầu bảng tuần hoàn hóa học?`,
        a: "Hydro",
      })),
    },
    cauHoiPhu: [
      { q: "Câu hỏi phụ 1: Tác giả Tiến quân ca là nhạc sĩ nào?", a: "Văn Cao" },
      { q: "Câu hỏi phụ 2: Hành tinh nào gần Mặt Trời nhất?", a: "Sao Thủy" },
      { q: "Câu hỏi phụ 3: Chiến dịch Hồ Chí Minh toàn thắng năm nào?", a: "1975" },
    ],
  };

  return { ...base, ...overrides };
}

// ── Browser Telemetry & Screenshot Helpers ───────────────────────────────────

/**
 * Samples per-rAF frame telemetry on DisplayScreen during Về Đích:
 * `{ ts, elapsedMs, scaleX, translatePct, camPos, camFov, dskHidden, dotVisible }`.
 */
export async function sampleVeDichFrameTelemetry(pageOrFrame, durationMs = 15200) {
  return pageOrFrame.evaluate(async (durMs) => {
    function parseScaleX(transformStr) {
      if (!transformStr) return null;
      const m = /scaleX\(([\d.eE+-]+)\)/.exec(transformStr);
      if (m) return Number(m[1]);
      const mat = /matrix\(([\d.eE+-]+),/.exec(transformStr);
      return mat ? Number(mat[1]) : null;
    }

    function parseTranslatePct(transformStr) {
      if (!transformStr) return null;
      const m = /translate3d\(([\d.eE+-]+)%/.exec(transformStr);
      if (m) return Number(m[1]);
      return null;
    }

    function readTimerBar() {
      const fills = Array.from(
        document.querySelectorAll(
          ".font-v3-avo .will-change-transform, .font-classic-arial .rounded-full.origin-left.will-change-transform"
        )
      );
      let scaleX = null;
      let translatePct = null;
      let dotVisible = null;
      for (const el of fills) {
        const tf = el.style?.transform || "";
        if (tf.includes("scaleX(")) {
          scaleX = parseScaleX(tf);
          const parent = el.parentElement;
          if (parent) {
            const dot = Array.from(parent.querySelectorAll(".will-change-transform")).find((d) =>
              (d.style?.transform || "").includes("translate3d(")
            );
            if (dot) {
              translatePct = parseTranslatePct(dot.style.transform);
              dotVisible = dot.style.display !== "none";
            }
          }
          break;
        }
      }
      return { scaleX, translatePct, dotVisible };
    }

    function readCamera() {
      const canvas = document.querySelector("canvas");
      if (!canvas) return { camPos: null, camFov: null };
      try {
        const fiberKey = Object.keys(canvas).find((k) => k.startsWith("__reactFiber$"));
        if (!fiberKey) return { camPos: null, camFov: null };
        let fiber = canvas[fiberKey];
        for (let depth = 0; depth < 25 && fiber; depth++) {
          let ms = fiber.memoizedState;
          while (ms) {
            const st = ms.memoizedState;
            if (st && typeof st === "object" && st.current) {
              const r3f = typeof st.current.getState === "function" ? st.current.getState() : st.current;
              if (r3f?.camera?.position) {
                return {
                  camPos: {
                    x: Math.round(r3f.camera.position.x * 1000) / 1000,
                    y: Math.round(r3f.camera.position.y * 1000) / 1000,
                    z: Math.round(r3f.camera.position.z * 1000) / 1000,
                  },
                  camFov: typeof r3f.camera.fov === "number" ? Math.round(r3f.camera.fov * 100) / 100 : null,
                };
              }
            }
            ms = ms.next;
          }
          fiber = fiber.return;
        }
      } catch {}
      return { camPos: null, camFov: null };
    }

    function readDskHidden() {
      const bus = document.querySelector('[data-testid="broadcast-graphics-master-bus"]');
      if (!bus) return null;
      const ariaHidden = bus.getAttribute("aria-hidden") === "true";
      const cs = window.getComputedStyle(bus);
      return ariaHidden || cs.visibility === "hidden" || cs.opacity === "0";
    }

    const samples = [];
    const startPerf = performance.now();
    await new Promise((resolve) => {
      function tick() {
        const now = performance.now();
        const elapsedMs = Math.round((now - startPerf) * 100) / 100;
        const { scaleX, translatePct, dotVisible } = readTimerBar();
        const { camPos, camFov } = readCamera();
        const dskHidden = readDskHidden();
        samples.push({
          ts: Date.now(),
          elapsedMs,
          scaleX,
          translatePct,
          camPos,
          camFov,
          dskHidden,
          dotVisible,
        });
        if (now - startPerf >= durMs) {
          resolve();
          return;
        }
        window.requestAnimationFrame(tick);
      }
      window.requestAnimationFrame(tick);
    });
    return samples;
  }, durationMs);
}

export async function capturePngScreenshot(page, filePath, opts = {}) {
  const { minBytes = 15 * 1024, minNonBlackRatio = 0.05 } = opts;
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const cdp = await page.createCDPSession();
  try {
    const { data } = await cdp.send("Page.captureScreenshot", {
      format: "png",
      fromSurface: true,
    });
    const buf = Buffer.from(data, "base64");
    if (buf.length < 8 || !buf.subarray(0, 8).equals(PNG_MAGIC)) {
      throw new Error(`Invalid PNG magic bytes in screenshot ${filePath}`);
    }
    if (buf.length < minBytes) {
      throw new Error(`Screenshot ${filePath} too small: ${buf.length} bytes < ${minBytes}`);
    }
    fs.writeFileSync(filePath, buf);
    const png = decodePng(buf);
    const regions = analyzeRegions(png, { full: [0, 0, 1, 1] });
    if (regions.full.nonBlackRatio < minNonBlackRatio) {
      throw new Error(
        `Screenshot ${filePath} appears blank/black: nonBlackRatio=${regions.full.nonBlackRatio} < ${minNonBlackRatio}`
      );
    }
    return {
      filePath,
      bytes: buf.length,
      width: png.width,
      height: png.height,
      nonBlackRatio: regions.full.nonBlackRatio,
      meanLuma: regions.full.meanLuma,
    };
  } finally {
    await cdp.detach().catch(() => {});
  }
}

// ── Pure Exported Validators / Analyzers (Tested by helpers.test.mjs) ────────

export function validateBotIntelBlindResponse(body, expectedEntityTypes = [], opts = {}) {
  const {
    strictGemini = false,
    allowLegacyTier = false,
    forbiddenAnswerSubstrings = [],
    bannedCrossEntityAnswers = [],
  } = opts;

  const errors = [];
  if (!body || typeof body !== "object") {
    return { ok: false, errors: ["Response body is not an object"], mode: "invalid" };
  }

  for (const k of FORBIDDEN_SECRET_KEYS) {
    if (body[k] !== undefined) {
      errors.push(`Response leaked forbidden secret field "${k}"`);
    }
  }

  if (body.fallback === true && body.reason === "no_api_key") {
    if (strictGemini) {
      return {
        ok: false,
        errors: ["GEMINI_API_KEY missing (--strict-gemini enabled)"],
        mode: "no_api_key_fallback",
      };
    }
    return { ok: errors.length === 0, errors, mode: "no_api_key_fallback" };
  }

  if (body.fallback === true) {
    return {
      ok: false,
      errors: [`Bot-intel returned fallback error: ${body.reason || body.error || "unknown"}`],
      mode: "error_fallback",
    };
  }

  const hasM1Fields =
    typeof body.entityType === "string" ||
    body.candidateAnswer !== undefined ||
    body.confidence !== undefined ||
    body.shouldPass !== undefined;

  if (!hasM1Fields && allowLegacyTier && typeof body.tier === "string" && Array.isArray(body.wrongGuesses)) {
    return { ok: errors.length === 0, errors, mode: "legacy_tier" };
  }

  if (!VALID_ENTITY_TYPES.includes(body.entityType)) {
    errors.push(`Invalid or missing entityType: ${String(body.entityType)}`);
  } else if (Array.isArray(expectedEntityTypes) && expectedEntityTypes.length > 0) {
    if (!expectedEntityTypes.includes(body.entityType)) {
      errors.push(`Expected entityType in [${expectedEntityTypes.join(",")}], got "${body.entityType}"`);
    }
  }

  if (body.candidateAnswer !== null && typeof body.candidateAnswer !== "string") {
    errors.push(`candidateAnswer must be string | null, got ${typeof body.candidateAnswer}`);
  }
  if (!Array.isArray(body.wrongGuesses) || body.wrongGuesses.some((g) => typeof g !== "string")) {
    errors.push("wrongGuesses must be string[]");
  }
  if (typeof body.confidence !== "number" || !Number.isFinite(body.confidence) || body.confidence < 0 || body.confidence > 1) {
    errors.push(`confidence must be finite number in [0, 1], got ${String(body.confidence)}`);
  }
  if (typeof body.shouldPass !== "boolean") {
    errors.push(`shouldPass must be boolean, got ${typeof body.shouldPass}`);
  }

  const candidateTexts = [
    ...(typeof body.candidateAnswer === "string" ? [body.candidateAnswer] : []),
    ...(Array.isArray(body.wrongGuesses) ? body.wrongGuesses.filter((g) => typeof g === "string") : []),
  ].map((s) => s.toLowerCase());

  for (const banned of bannedCrossEntityAnswers) {
    const norm = String(banned).toLowerCase().trim();
    if (norm && candidateTexts.some((t) => t.includes(norm))) {
      errors.push(`Cross-entity banned answer "${banned}" appeared in bot output`);
    }
  }
  for (const secret of forbiddenAnswerSubstrings) {
    const norm = String(secret).toLowerCase().trim();
    if (norm && candidateTexts.some((t) => t.includes(norm))) {
      errors.push(`Secret answer "${secret}" leaked in blind bot output`);
    }
  }

  return { ok: errors.length === 0, errors, mode: "m1_blind" };
}

export function analyzeVeDichTelemetry(samples, opts = {}) {
  const {
    minFrames = 10,
    cutWindowMinMs = 5500,
    cutWindowMaxMs = 8200,
    cutDistanceThreshold = 0.5,
    minPhase1DeltaX = 0.05,
    requireTimerProgress = true,
    requirePhase1Pan = true,
    requirePhaseCut = true,
  } = opts;

  const errors = [];
  if (!Array.isArray(samples) || samples.length < minFrames) {
    return {
      ok: false,
      errors: [`Insufficient rAF telemetry frames: ${samples?.length || 0} < ${minFrames}`],
      metrics: { frameCount: samples?.length || 0 },
    };
  }

  let scaleXRegressions = 0;
  let translateRegressions = 0;
  let minScaleX = Infinity;
  let maxScaleX = -Infinity;
  let prevScale = null;
  let prevTranslate = null;

  const frameDeltas = [];
  let prevElapsed = null;

  const cutsInPhase1 = [];
  const cutsInWindow = [];
  const cutsAfterWindow = [];
  let prematureDskHides = 0;
  let prevCamSample = null;
  let firstPhase1Cam = null;
  let lastPhase1Cam = null;

  for (const s of samples) {
    if (typeof s.elapsedMs === "number") {
      if (prevElapsed !== null) frameDeltas.push(s.elapsedMs - prevElapsed);
      prevElapsed = s.elapsedMs;
    }

    if (typeof s.scaleX === "number" && Number.isFinite(s.scaleX)) {
      if (s.scaleX < minScaleX) minScaleX = s.scaleX;
      if (s.scaleX > maxScaleX) maxScaleX = s.scaleX;
      if (prevScale !== null && s.scaleX < prevScale - 1e-4) {
        scaleXRegressions += 1;
      }
      prevScale = s.scaleX;

      if (s.dskHidden === true && s.scaleX > 0.01 && s.scaleX < 0.99) {
        prematureDskHides += 1;
      }
    }

    if (typeof s.translatePct === "number" && Number.isFinite(s.translatePct)) {
      if (prevTranslate !== null && s.translatePct < prevTranslate - 0.05) {
        translateRegressions += 1;
      }
      prevTranslate = s.translatePct;
    }

    if (s.camPos && typeof s.camPos.x === "number") {
      if ((s.elapsedMs ?? 0) < cutWindowMinMs) {
        if (!firstPhase1Cam) firstPhase1Cam = s.camPos;
        lastPhase1Cam = s.camPos;
      }
      if (prevCamSample) {
        const dist = Math.hypot(
          s.camPos.x - prevCamSample.camPos.x,
          s.camPos.y - prevCamSample.camPos.y,
          s.camPos.z - prevCamSample.camPos.z
        );
        if (dist > cutDistanceThreshold) {
          const cutInfo = { elapsedMs: s.elapsedMs, dist: Math.round(dist * 1000) / 1000 };
          if ((s.elapsedMs ?? 0) < cutWindowMinMs) {
            cutsInPhase1.push(cutInfo);
          } else if ((s.elapsedMs ?? 0) <= cutWindowMaxMs) {
            cutsInWindow.push(cutInfo);
          } else {
            cutsAfterWindow.push(cutInfo);
          }
        }
      }
      prevCamSample = s;
    }
  }

  if (scaleXRegressions > 0) {
    errors.push(`Detected ${scaleXRegressions} non-monotonic scaleX regression(s)`);
  }
  if (translateRegressions > 0) {
    errors.push(`Detected ${translateRegressions} non-monotonic translate3d regression(s)`);
  }
  if (requireTimerProgress) {
    if (!Number.isFinite(maxScaleX) || maxScaleX <= 0.1 || maxScaleX <= minScaleX) {
      errors.push(`Timer bar did not progress cleanly (minScaleX=${minScaleX}, maxScaleX=${maxScaleX})`);
    }
  }
  if (prematureDskHides > 0) {
    errors.push(`Detected ${prematureDskHides} premature DSK hide(s) while thinking timer was active`);
  }
  if (cutsInPhase1.length > 0) {
    errors.push(`Detected ${cutsInPhase1.length} unexpected camera cut(s) during Phase 1 (<${cutWindowMinMs}ms)`);
  }
  if (requirePhaseCut && cutsInWindow.length !== 1) {
    errors.push(
      `Expected exactly 1 clean cut in [${cutWindowMinMs}ms, ${cutWindowMaxMs}ms], observed ${cutsInWindow.length}`
    );
  }
  if (cutsAfterWindow.length > 0) {
    errors.push(`Detected ${cutsAfterWindow.length} mid-countdown camera cut(s) after ${cutWindowMaxMs}ms`);
  }

  const phase1DeltaX =
    firstPhase1Cam && lastPhase1Cam ? Math.round((lastPhase1Cam.x - firstPhase1Cam.x) * 1000) / 1000 : null;
  if (requirePhase1Pan && (phase1DeltaX === null || phase1DeltaX < minPhase1DeltaX)) {
    errors.push(`Phase 1 front-right pan +X insufficient: phase1DeltaX=${phase1DeltaX} < ${minPhase1DeltaX}`);
  }

  const sortedDeltas = [...frameDeltas].sort((a, b) => a - b);
  const p95FrameMs =
    sortedDeltas.length > 0
      ? Math.round(sortedDeltas[Math.min(sortedDeltas.length - 1, Math.floor(sortedDeltas.length * 0.95))] * 100) / 100
      : 0;
  const maxFrameDeltaMs = sortedDeltas.length > 0 ? Math.round(sortedDeltas[sortedDeltas.length - 1] * 100) / 100 : 0;

  return {
    ok: errors.length === 0,
    errors,
    metrics: {
      frameCount: samples.length,
      scaleXRegressions,
      translateRegressions,
      minScaleX: Number.isFinite(minScaleX) ? minScaleX : null,
      maxScaleX: Number.isFinite(maxScaleX) ? maxScaleX : null,
      phase1DeltaX,
      cutsInPhase1: cutsInPhase1.length,
      cutsInWindow: cutsInWindow.length,
      cutsAfterWindow: cutsAfterWindow.length,
      prematureDskHides,
      p95FrameMs,
      maxFrameDeltaMs,
    },
  };
}

export function evaluateHopeStarPlacement(boxRect, starRect, themeMode = "v3_arrow", opts = {}) {
  const { maxRightEdgeInsetPx = 56, minRightEdgeInsetPx = -72 } = opts;
  const errors = [];

  if (!boxRect || boxRect.width <= 0 || boxRect.height <= 0) {
    return { ok: false, errors: ["Question box bounding rect is empty"], metrics: null };
  }
  if (!starRect || starRect.width <= 0 || starRect.height <= 0) {
    return { ok: false, errors: ["Star of Hope bounding rect is empty"], metrics: null };
  }

  const starCenterX = starRect.left + starRect.width / 2;
  const starCenterY = starRect.top + starRect.height / 2;
  const boxCenterY = boxRect.top + boxRect.height / 2;
  const rightEdgeOffset = Math.round((boxRect.right - starCenterX) * 100) / 100;
  const verticalDelta = Math.round(Math.abs(starCenterY - boxCenterY) * 100) / 100;

  if (rightEdgeOffset > maxRightEdgeInsetPx) {
    errors.push(
      `[${themeMode}] Star of Hope too far inset from box right edge: boxRect.right - starCenterX = ${rightEdgeOffset}px > ${maxRightEdgeInsetPx}px`
    );
  }
  if (rightEdgeOffset < minRightEdgeInsetPx) {
    errors.push(
      `[${themeMode}] Star of Hope drifted too far outside box right edge: ${rightEdgeOffset}px < ${minRightEdgeInsetPx}px`
    );
  }
  if (verticalDelta > Math.max(boxRect.height * 1.5, 160)) {
    errors.push(`[${themeMode}] Star of Hope vertically detached from question box (${verticalDelta}px)`);
  }

  return {
    ok: errors.length === 0,
    errors,
    metrics: {
      themeMode,
      starCenterX: Math.round(starCenterX * 100) / 100,
      boxRight: Math.round(boxRect.right * 100) / 100,
      rightEdgeOffset,
      verticalDelta,
    },
  };
}

export function analyzeBroadcastAntiDuplication(events, opts = {}) {
  const { q4ZeroCorrectAnswer = null, ttRevealTs = null, earlyHopeStarTs = null } = opts;
  const errors = [];
  const seenSpeechIds = new Map();
  const duplicateSpeechIds = [];
  const seenTupleKeys = new Map();
  const duplicateTuples = [];

  for (const ev of events || []) {
    if (!ev || typeof ev !== "object") continue;
    const sid = ev.speechId;
    if (sid) {
      const prevDir = seenSpeechIds.get(sid);
      if (prevDir && prevDir === ev.direction) {
        duplicateSpeechIds.push(sid);
      } else if (!prevDir) {
        seenSpeechIds.set(sid, ev.direction || "out");
      }
    }

    const kind = ev.kind || "";
    const isDoneAck = kind.endsWith("_done");
    if (!isDoneAck && ev.channel === "quizorra_olympia_bot_speech" && (kind === "answer" || kind === "contestant" || kind === "mc_pre_verdict")) {
      const tupleKey = `${ev.round ?? ""}:${ev.turnIdx ?? ""}:${ev.qIdx ?? ""}:${ev.seatId ?? ""}:${kind}:${ev.direction || "out"}`;
      if (seenTupleKeys.has(tupleKey)) {
        duplicateTuples.push(tupleKey);
      } else {
        seenTupleKeys.set(tupleKey, true);
      }
    }

    const txt = String(ev.text || "").toLowerCase();
    if (q4ZeroCorrectAnswer && ttRevealTs != null && typeof ev.ts === "number" && ev.ts < ttRevealTs) {
      if (txt.includes(String(q4ZeroCorrectAnswer).toLowerCase())) {
        errors.push(`Tăng Tốc Q4 zero-correct leaked answer "${q4ZeroCorrectAnswer}" before tt:reveal`);
      }
      if (/\b(chính xác|đáp án đúng|sai rồi|chưa chính xác)\b/i.test(txt)) {
        errors.push(`Tăng Tốc Q4 zero-correct leaked right/wrong verdict before tt:reveal: "${ev.text}"`);
      }
    }

    if (earlyHopeStarTs != null && typeof ev.ts === "number" && ev.ts > earlyHopeStarTs) {
      if (/có chọn ngôi sao hy vọng không/i.test(txt)) {
        errors.push(`buildVeDichHopeStarPrompt fired after early hope_star_declared: "${ev.text}"`);
      }
    }
  }

  if (duplicateSpeechIds.length > 0) {
    errors.push(`Duplicate speechId(s) observed: ${[...new Set(duplicateSpeechIds)].join(", ")}`);
  }
  if (duplicateTuples.length > 0) {
    errors.push(`Duplicate bot speech tuple(s) observed: ${duplicateTuples.join(", ")}`);
  }

  return {
    ok: errors.length === 0,
    errors,
    metrics: {
      totalEvents: (events || []).length,
      uniqueSpeechIds: seenSpeechIds.size,
      duplicateSpeechIds: duplicateSpeechIds.length,
      duplicateTuples: duplicateTuples.length,
    },
  };
}

/**
 * Validates Tier 1-4 catalog exports, F1-F15 + R1-R4 coverage, and TEST_INFRA.md thresholds.
 */
export function validateTierCatalogCoverage(tierEntries) {
  const errors = [];
  const coveredFeatures = new Set();
  const coveredReqs = new Set();
  const tierCounts = {};

  for (const entry of tierEntries) {
    const { tier, mod } = entry;
    if (typeof mod?.runTier !== "function") {
      errors.push(`Tier ${tier} missing export function runTier(ctx)`);
    }
    if (typeof mod?.getCatalog !== "function") {
      errors.push(`Tier ${tier} missing export function getCatalog()`);
      continue;
    }
    const catalog = mod.getCatalog();
    if (!Array.isArray(catalog) || catalog.length === 0) {
      errors.push(`Tier ${tier} getCatalog() returned empty/non-array`);
      continue;
    }
    tierCounts[tier] = catalog.length;

    const areaCounts = { R1: 0, R2: 0, R3: 0, R4: 0 };
    for (const item of catalog) {
      if (!item.id || !item.name || !item.featureArea) {
        errors.push(`Tier ${tier} malformed catalog entry: ${JSON.stringify(item)}`);
        continue;
      }
      for (const f of String(item.featureArea).split(",")) {
        const trimmed = f.trim();
        if (trimmed) coveredFeatures.add(trimmed);
      }
      for (const r of item.requirements || []) {
        coveredReqs.add(r);
        if (areaCounts[r] !== undefined) areaCounts[r] += 1;
      }
    }

    if (tier === 1 || tier === 2) {
      for (const req of ["R1", "R2", "R3", "R4"]) {
        if (areaCounts[req] < 5) {
          errors.push(`Tier ${tier} area ${req} has ${areaCounts[req]} cases < required minimum 5`);
        }
      }
    }
    if (tier === 3 && catalog.length < 15) {
      errors.push(`Tier 3 has ${catalog.length} pairwise checks < required minimum 15`);
    }
    if (tier === 4 && catalog.length < 7) {
      errors.push(`Tier 4 has ${catalog.length} scenarios < required minimum 7`);
    }
  }

  for (let n = 1; n <= 15; n++) {
    if (!coveredFeatures.has(`F${n}`)) {
      errors.push(`Missing feature coverage for F${n}`);
    }
  }
  for (let r = 1; r <= 4; r++) {
    if (!coveredReqs.has(`R${r}`)) {
      errors.push(`Missing requirement coverage for R${r}`);
    }
  }

  return {
    ok: errors.length === 0,
    errors,
    coveredFeatures: [...coveredFeatures].sort(),
    coveredReqs: [...coveredReqs].sort(),
    tierCounts,
  };
}
