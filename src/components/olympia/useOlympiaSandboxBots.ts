"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Socket } from "socket.io-client";
import type { OlympiaState, O22Quarter } from "@/lib/olympia/types";
import {
  BOT_DOMAIN_LIST,
  BOT_MOOD_META,
  BOT_TIER_ORDER,
  BOT_TIER_PRESETS,
  applyTierToProfile,
  chooseBotVeDichPackage,
  classifyQuestionDomain,
  collectAnswerPool,
  computeCorrectProbability,
  createBotProfile,
  createInitialMentalState,
  evaluateBotMentalState,
  generatePlausibleWrongAnswer,
  planBotBuzzDecision,
  planBotCnvBell,
  planBotTypedAnswer,
  shouldBotUseHopeStar,
  updateMentalAfterResult,
  type BotMentalState,
  type BotMood,
  type BotSubjectDomain,
  type BotTierId,
  type OlympiaBotProfile,
} from "@/lib/olympia/bot-engine";

const STORAGE_KEY = "quizorra_olympia_sandbox_bots_v1";

export interface BotSpeechAnnouncement {
  id: string;
  seatId: number;
  seatName: string;
  roundLabel: string;
  spokenAnswer: string;
  correctAnswer: string;
  isCorrect: boolean;
  mood: BotMood;
  autoGraded: boolean;
  correctAction?: { type: string; payload?: Record<string, unknown> };
  wrongAction?: { type: string; payload?: Record<string, unknown> };
  timestamp: number;
}

export type BotRoomPreset = "vs_3_bots" | "4_bots_host" | "random_mix" | "all_off";

interface PersistedBotConfig {
  masterEnabled: boolean;
  autoJudgeAndStrategy: boolean;
  profiles: OlympiaBotProfile[];
}

function defaultProfiles(seatCount: number): OlympiaBotProfile[] {
  return Array.from({ length: Math.max(4, seatCount) }, (_, i) =>
    createBotProfile(i, undefined, false)
  );
}

function loadPersistedConfig(seatCount: number): PersistedBotConfig {
  if (typeof window === "undefined") {
    return {
      masterEnabled: false,
      autoJudgeAndStrategy: true,
      profiles: defaultProfiles(seatCount),
    };
  }
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      return {
        masterEnabled: false,
        autoJudgeAndStrategy: true,
        profiles: defaultProfiles(seatCount),
      };
    }
    const parsed = JSON.parse(raw) as Partial<PersistedBotConfig>;
    const base = defaultProfiles(seatCount);
    const merged = base.map((def, idx) => {
      const saved = parsed.profiles?.[idx];
      if (!saved) return def;
      return {
        ...def,
        ...saved,
        seatId: idx,
        strongDomains: Array.isArray(saved.strongDomains)
          ? saved.strongDomains.slice(0, 2)
          : def.strongDomains,
        composure:
          typeof saved.composure === "number" ? saved.composure : def.composure,
      };
    });
    return {
      masterEnabled: Boolean(parsed.masterEnabled),
      autoJudgeAndStrategy:
        parsed.autoJudgeAndStrategy !== undefined
          ? Boolean(parsed.autoJudgeAndStrategy)
          : true,
      profiles: merged,
    };
  } catch {
    return {
      masterEnabled: false,
      autoJudgeAndStrategy: true,
      profiles: defaultProfiles(seatCount),
    };
  }
}

export function useOlympiaSandboxBots(opts: {
  active: boolean;
  olympiaState: OlympiaState | null;
  olympiaSocketRef: React.MutableRefObject<Socket | null>;
  sendOlympiaAction: (type: string, payload?: Record<string, unknown>) => void;
  addLog: (msg: string) => void;
}) {
  const { active, olympiaState, olympiaSocketRef, sendOlympiaAction, addLog } = opts;
  const seatCount = olympiaState?.seats?.length ?? 4;

  const [botsMasterEnabled, setBotsMasterEnabled] = useState<boolean>(false);
  const [autoJudgeAndStrategy, setAutoJudgeAndStrategy] = useState<boolean>(true);
  const [profiles, setProfiles] = useState<OlympiaBotProfile[]>(() =>
    defaultProfiles(4)
  );
  const [hydrated, setHydrated] = useState(false);

  const [mentalStates, setMentalStates] = useState<Record<number, BotMentalState>>(() => {
    const init: Record<number, BotMentalState> = {};
    for (let i = 0; i < 8; i++) init[i] = createInitialMentalState();
    return init;
  });
  const mentalStatesRef = useRef<Record<number, BotMentalState>>(mentalStates);
  mentalStatesRef.current = mentalStates;

  const [latestBotSpeech, setLatestBotSpeech] = useState<BotSpeechAnnouncement | null>(
    null
  );

  // Hydrate persisted bot config once on client
  useEffect(() => {
    const loaded = loadPersistedConfig(seatCount);
    setBotsMasterEnabled(loaded.masterEnabled);
    setAutoJudgeAndStrategy(loaded.autoJudgeAndStrategy);
    setProfiles(loaded.profiles);
    setHydrated(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Ensure profiles array always covers active seatCount
  useEffect(() => {
    setProfiles((prev) => {
      if (prev.length >= seatCount) return prev;
      const next = [...prev];
      for (let i = prev.length; i < seatCount; i++) {
        next.push(createBotProfile(i, undefined, false));
      }
      return next;
    });
  }, [seatCount]);

  // Persist changes to localStorage
  useEffect(() => {
    if (!hydrated || typeof window === "undefined") return;
    try {
      const data: PersistedBotConfig = {
        masterEnabled: botsMasterEnabled,
        autoJudgeAndStrategy,
        profiles,
      };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
    } catch {
      // ignore storage quota errors
    }
  }, [hydrated, botsMasterEnabled, autoJudgeAndStrategy, profiles]);

  // Live psychology tracker: watch score deltas on seats to update streak & mood
  const prevSeatScoresRef = useRef<Record<number, number>>({});
  useEffect(() => {
    if (!active || !olympiaState?.seats) return;
    const prevScores = prevSeatScoresRef.current;
    const updates: Record<number, BotMentalState> = {};
    let hasUpdate = false;

    for (const s of olympiaState.seats) {
      const oldScore = prevScores[s.id];
      if (oldScore !== undefined && oldScore !== s.score) {
        const delta = s.score - oldScore;
        const curMental = mentalStatesRef.current[s.id] ?? createInitialMentalState();
        updates[s.id] = updateMentalAfterResult(curMental, delta > 0);
        hasUpdate = true;
      }
      prevScores[s.id] = s.score;
    }

    if (hasUpdate) {
      setMentalStates((prev) => ({ ...prev, ...updates }));
    }
  }, [active, olympiaState?.seats]);

  const emitBot = useCallback(
    (payload: {
      kind: "buzz" | "answer" | "pick";
      seatId: number;
      text?: string;
      points?: number[];
    }) => {
      const sock = olympiaSocketRef.current;
      if (!sock || !sock.connected) return;
      sock.emit("sandbox:bot", payload);
    },
    [olympiaSocketRef]
  );

  const updateProfile = useCallback(
    (seatId: number, patch: Partial<OlympiaBotProfile>) => {
      setProfiles((prev) =>
        prev.map((p) => (p.seatId === seatId ? { ...p, ...patch } : p))
      );
    },
    []
  );

  const setSeatTier = useCallback((seatId: number, tier: BotTierId) => {
    setProfiles((prev) =>
      prev.map((p) => (p.seatId === seatId ? applyTierToProfile(p, tier) : p))
    );
  }, []);

  const applyRoomPreset = useCallback(
    (preset: BotRoomPreset) => {
      const count = Math.max(4, seatCount);
      if (preset === "all_off") {
        setBotsMasterEnabled(false);
        setProfiles((prev) => prev.map((p) => ({ ...p, enabled: false })));
        setLatestBotSpeech(null);
        addLog("🤖 Đã tắt toàn bộ Bot AI (chuyển về điều khiển thủ công).");
        return;
      }
      if (preset === "vs_3_bots") {
        const tiers: BotTierId[] = ["tuan", "tuan", "thang", "chung_ket_nam", "quy", "thang", "tuan", "quy"];
        setBotsMasterEnabled(true);
        setAutoJudgeAndStrategy(true);
        setProfiles((prev) =>
          Array.from({ length: Math.max(prev.length, count) }, (_, i) => {
            const base = createBotProfile(i, tiers[i % tiers.length], i > 0 && i < count);
            return base;
          })
        );
        addLog("🤖 Chế độ Đấu với Bot: TS1 (Bạn) vs Bot AI (Auto-Judge BẬT để chơi mượt).");
        return;
      }
      if (preset === "4_bots_host") {
        const tiers: BotTierId[] = ["tuan", "thang", "quy", "chung_ket_nam", "tuan", "thang", "quy", "chung_ket_nam"];
        setBotsMasterEnabled(true);
        setAutoJudgeAndStrategy(false);
        setProfiles((prev) =>
          Array.from({ length: Math.max(prev.length, count) }, (_, i) =>
            createBotProfile(i, tiers[i % tiers.length], i < count)
          )
        );
        addLog("🤖 Chế độ Toàn Bot Tự Đấu: Cả 4 ghế là Bot AI (Host tự chấm như dẫn chương trình thật).");
        return;
      }
      if (preset === "random_mix") {
        setBotsMasterEnabled(true);
        setProfiles((prev) =>
          prev.map((p, idx) => {
            if (!p.enabled && idx === 0) return p;
            const randTier =
              BOT_TIER_ORDER[Math.floor(Math.random() * BOT_TIER_ORDER.length)];
            const shuffled = [...BOT_DOMAIN_LIST].sort(() => Math.random() - 0.5);
            const strong: BotSubjectDomain[] = [shuffled[0], shuffled[1]];
            const weak: BotSubjectDomain = shuffled[shuffled.length - 1];
            return {
              ...applyTierToProfile(p, randTier),
              enabled: idx < count ? (idx === 0 ? p.enabled : true) : false,
              strongDomains: strong,
              weakDomain: weak,
            };
          })
        );
        addLog("🎲 Đã xáo trộn ngẫu nhiên trình độ, bản lĩnh và lĩnh vực tủ/lệch tủ cho các Bot AI.");
      }
    },
    [seatCount, addLog]
  );

  // Active Bot Scheduler — manages all timers cleanly with zero double-fire
  const timersRef = useRef<ReturnType<typeof setTimeout>[]>([]);
  const executedKeysRef = useRef<Set<string>>(new Set());

  const clearScheduledTimers = useCallback(() => {
    for (const t of timersRef.current) clearTimeout(t);
    timersRef.current = [];
  }, []);

  const schedule = useCallback((fn: () => void, ms: number) => {
    const t = setTimeout(fn, Math.max(50, ms));
    timersRef.current.push(t);
    return t;
  }, []);

  // Reset executed keys when room code changes or master toggle turns off
  useEffect(() => {
    executedKeysRef.current.clear();
    clearScheduledTimers();
    if (!botsMasterEnabled) setLatestBotSpeech(null);
  }, [olympiaState?.code, botsMasterEnabled, clearScheduledTimers]);

  // Main state-driven scheduler
  useEffect(() => {
    if (!active || !botsMasterEnabled || !olympiaState || olympiaState.stage !== "playing") {
      clearScheduledTimers();
      return;
    }

    const activeProfiles = profiles.filter(
      (p) => p.enabled && p.seatId < olympiaState.seats.length
    );
    if (activeProfiles.length === 0) {
      clearScheduledTimers();
      return;
    }

    const bySeat = new Map<number, OlympiaBotProfile>(
      activeProfiles.map((p) => [p.seatId, p])
    );
    const leaderScore = Math.max(0, ...olympiaState.seats.map((s) => s.score));
    const pool = collectAnswerPool(olympiaState);
    const getSeatName = (seatId: number) =>
      olympiaState.seats[seatId]?.name || `TS${seatId + 1}`;
    const getSeatScore = (seatId: number) =>
      olympiaState.seats[seatId]?.score ?? 0;

    const evalMental = (
      profile: OlympiaBotProfile,
      extra?: { isHopeStar?: boolean; isCauHoiPhu?: boolean; isStealAttempt?: boolean }
    ) => {
      const prev = mentalStatesRef.current[profile.seatId] ?? createInitialMentalState();
      const evaluated = evaluateBotMentalState(profile, prev, {
        round: olympiaState.currentRound,
        seatScore: getSeatScore(profile.seatId),
        leaderScore,
        ...extra,
      });
      if (evaluated.mental.mood !== prev.mood) {
        setMentalStates((curr) => ({ ...curr, [profile.seatId]: evaluated.mental }));
      }
      return evaluated;
    };

    const round = olympiaState.currentRound;

    // ── 1. KHỞI ĐỘNG ────────────────────────────────────────────────────────
    if (round === "khoiDong" && olympiaState.khoiDong) {
      const kd = olympiaState.khoiDong;
      const seg = kd.segments[kd.segIdx];
      const cur = kd.current;

      if (kd.phase === "question" && kd.questionRevealed && cur && seg) {
        const domain = classifyQuestionDomain(cur.subject, cur.q);

        if (seg.kind === "solo" && typeof seg.seat === "number") {
          const bot = bySeat.get(seg.seat);
          const key = `kd-solo:${kd.segIdx}:${kd.qIdx}:${cur.q}`;
          if (bot && !executedKeysRef.current.has(key)) {
            executedKeysRef.current.add(key);
            const mentalEval = evalMental(bot);
            const prob = computeCorrectProbability({
              profile: bot,
              mentalEval,
              domain,
            });
            const isCorrect = Math.random() < prob;
            const spoken = isCorrect
              ? cur.a
              : generatePlausibleWrongAnswer({
                  correctAnswer: cur.a,
                  domain,
                  mode: "oral",
                  pool,
                });
            const speedNorm = bot.speed / 100;
            const delayMs = Math.round(
              (2800 - speedNorm * 1600 + Math.random() * 600) * mentalEval.delayMultiplier
            );

            schedule(() => {
              const moodMeta = BOT_MOOD_META[mentalEval.mental.mood];
              addLog(
                `🤖 ${getSeatName(bot.seatId)} [${moodMeta.icon} ${moodMeta.label}] trả lời KĐ: "${spoken}" ${
                  isCorrect ? "✅" : "❌"
                }`
              );
              setLatestBotSpeech({
                id: `${key}-${Date.now()}`,
                seatId: bot.seatId,
                seatName: getSeatName(bot.seatId),
                roundLabel: "Khởi Động",
                spokenAnswer: spoken,
                correctAnswer: cur.a,
                isCorrect,
                mood: mentalEval.mental.mood,
                autoGraded: autoJudgeAndStrategy,
                correctAction: { type: "kd:correct" },
                wrongAction: { type: "kd:wrong" },
                timestamp: Date.now(),
              });
              if (autoJudgeAndStrategy) {
                schedule(() => {
                  sendOlympiaAction(isCorrect ? "kd:correct" : "kd:wrong");
                }, 950);
              }
            }, delayMs);
          }
        } else {
          // Shared / Turn Khởi Động: Buzz after unlock, then speak answer
          if (kd.buzzedSeat == null) {
            const key = `kd-shared-buzz:${kd.segIdx}:${kd.qIdx}:${kd.buzzUnlockAt ?? 0}`;
            if (!executedKeysRef.current.has(key)) {
              executedKeysRef.current.add(key);
              const waitUntilUnlockMs = kd.buzzUnlockAt
                ? Math.max(0, kd.buzzUnlockAt - Date.now())
                : 0;

              for (const bot of activeProfiles) {
                if (kd.lockedSeats?.includes(bot.seatId)) continue;
                const mentalEval = evalMental(bot);
                const decision = planBotBuzzDecision({
                  profile: bot,
                  mentalEval,
                  correctAnswer: cur.a,
                  domain,
                  maxWindowMs: 3800,
                  pool,
                });
                if (!decision.shouldBuzz) continue;

                schedule(() => {
                  emitBot({ kind: "buzz", seatId: bot.seatId });
                }, waitUntilUnlockMs + decision.delayMs);
              }
            }
          } else {
            // Someone buzzed: if it's a Bot, announce spoken answer + optional Auto-Judge
            const bot = bySeat.get(kd.buzzedSeat);
            const key = `kd-shared-ans:${kd.segIdx}:${kd.qIdx}:${kd.buzzedSeat}`;
            if (bot && !executedKeysRef.current.has(key)) {
              executedKeysRef.current.add(key);
              const mentalEval = evalMental(bot);
              const prob = computeCorrectProbability({
                profile: bot,
                mentalEval,
                domain,
              });
              const isCorrect = Math.random() < prob;
              const spoken = isCorrect
                ? cur.a
                : generatePlausibleWrongAnswer({
                    correctAnswer: cur.a,
                    domain,
                    mode: "oral",
                    pool,
                  });

              schedule(() => {
                const moodMeta = BOT_MOOD_META[mentalEval.mental.mood];
                addLog(
                  `🔔🤖 ${getSeatName(bot.seatId)} [${moodMeta.icon} ${moodMeta.label}] bấm chuông & trả lời: "${spoken}" ${
                    isCorrect ? "✅" : "❌"
                  }`
                );
                setLatestBotSpeech({
                  id: `${key}-${Date.now()}`,
                  seatId: bot.seatId,
                  seatName: getSeatName(bot.seatId),
                  roundLabel: "Khởi Động Chung",
                  spokenAnswer: spoken,
                  correctAnswer: cur.a,
                  isCorrect,
                  mood: mentalEval.mental.mood,
                  autoGraded: autoJudgeAndStrategy,
                  correctAction: { type: "kd:correct" },
                  wrongAction: { type: "kd:wrong" },
                  timestamp: Date.now(),
                });
                if (autoJudgeAndStrategy) {
                  schedule(() => {
                    sendOlympiaAction(isCorrect ? "kd:correct" : "kd:wrong");
                  }, 1250);
                }
              }, 850);
            }
          }
        }
      }
    }

    // ── 2. VƯỢT CHƯỚNG NGẠI VẬT ──────────────────────────────────────────────
    if (round === "vcnv" && olympiaState.vcnv) {
      const v = olympiaState.vcnv;

      // Auto-select row if Auto-Strategy is ON & selector is a Bot
      if (
        autoJudgeAndStrategy &&
        (v.phase === "selecting" || v.phase === "grid") &&
        v.currentRow < 0
      ) {
        const chooserSeat = v.selectorSeat ?? 0;
        const bot = bySeat.get(chooserSeat);
        const unopened = v.rows
          .map((r, i) => ({ r, i }))
          .filter(({ r }) => !r.opened && !r.wrong);
        const key = `vcnv-pick:${v.selectorSeat}:${unopened.map((u) => u.i).join(",")}`;
        if (bot && unopened.length > 0 && !executedKeysRef.current.has(key)) {
          executedKeysRef.current.add(key);
          const chosen = unopened[Math.floor(Math.random() * unopened.length)].i;
          schedule(() => {
            addLog(`🤖 ${getSeatName(bot.seatId)} chọn Hàng ngang số ${chosen + 1}.`);
            sendOlympiaAction("vcnv:selectRow", { row: chosen });
          }, 1500);
        }
      }

      // Row typing answers during 15s countdown
      if (v.phase === "question" && v.currentRow >= 0 && v.timer?.startedAt) {
        const isCenter = v.currentRow === 4;
        const rowAnswer = isCenter
          ? v.centerQuestion?.a ?? v.keyword
          : v.rows[v.currentRow]?.answer ?? "";
        const rowQ = isCenter ? v.centerQuestion?.q : v.rows[v.currentRow]?.hint;
        const domain = classifyQuestionDomain(undefined, rowQ);
        const key = `vcnv-ans:${v.currentRow}:${v.timer.startedAt}`;

        if (rowAnswer && !executedKeysRef.current.has(key)) {
          executedKeysRef.current.add(key);
          const totalMs = v.timer.totalMs || 15000;

          for (const bot of activeProfiles) {
            if (v.eliminatedSeats?.includes(bot.seatId)) continue;
            if (v.answers?.[bot.seatId]?.text) continue;
            const mentalEval = evalMental(bot);
            const plan = planBotTypedAnswer({
              profile: bot,
              mentalEval,
              mode: "vcnv",
              correctAnswer: rowAnswer,
              domain,
              timerMs: totalMs,
              pool,
            });
            if (!plan.shouldSubmit) continue;

            schedule(() => {
              emitBot({ kind: "answer", seatId: bot.seatId, text: plan.initialText });
            }, plan.initialDelayMs);

            if (plan.revisedText && plan.revisedDelayMs) {
              schedule(() => {
                emitBot({ kind: "answer", seatId: bot.seatId, text: plan.revisedText });
                addLog(`✏️🤖 ${getSeatName(bot.seatId)} sửa lại đáp án hàng ngang VCNV.`);
              }, plan.revisedDelayMs);
            }
          }
        }
      }

      // Strategic CNV Bell (after >= 1 clue opened)
      const openedRowsCount = v.rows.filter((r) => r.opened).length;
      const piecesRevealedCount = v.piecesRevealed.filter(Boolean).length;
      if (
        (v.phase === "question" || v.phase === "answers" || v.phase === "grid") &&
        v.keyword &&
        openedRowsCount + piecesRevealedCount >= 1
      ) {
        const bellKey = `vcnv-bell:${openedRowsCount}:${piecesRevealedCount}:${v.currentRow}`;
        if (!executedKeysRef.current.has(bellKey)) {
          executedKeysRef.current.add(bellKey);
          for (const bot of activeProfiles) {
            if (v.eliminatedSeats?.includes(bot.seatId)) continue;
            if (v.bells?.some((b) => b.seat === bot.seatId)) continue;
            const mentalEval = evalMental(bot);
            const bellPlan = planBotCnvBell({
              profile: bot,
              mentalEval,
              keyword: v.keyword,
              openedRowsCount,
              piecesRevealedCount,
            });
            if (!bellPlan.shouldRing) continue;

            schedule(() => {
              emitBot({ kind: "buzz", seatId: bot.seatId });
              const moodMeta = BOT_MOOD_META[mentalEval.mental.mood];
              addLog(
                `🚨🤖 ${getSeatName(bot.seatId)} [${moodMeta.icon} ${moodMeta.label}] BẤM CHUÔNG CNV: "${bellPlan.spokenKeyword}" ${
                  bellPlan.willBeCorrect ? "✅" : "❌"
                }`
              );
              setLatestBotSpeech({
                id: `${bellKey}-${bot.seatId}-${Date.now()}`,
                seatId: bot.seatId,
                seatName: getSeatName(bot.seatId),
                roundLabel: "Chuông CNV",
                spokenAnswer: bellPlan.spokenKeyword,
                correctAnswer: v.keyword.toUpperCase(),
                isCorrect: bellPlan.willBeCorrect,
                mood: mentalEval.mental.mood,
                autoGraded: false,
                correctAction: { type: "vcnv:correctCNV", payload: { seat: bot.seatId } },
                wrongAction: { type: "vcnv:wrongCNV", payload: { seat: bot.seatId } },
                timestamp: Date.now(),
              });
            }, bellPlan.delayMs);
          }
        }
      }
    }

    // ── 3. TĂNG TỐC ──────────────────────────────────────────────────────────
    if (round === "tangToc" && olympiaState.tangToc) {
      const tt = olympiaState.tangToc;
      const ttCur = tt.qIdx >= 0 ? tt.questions?.[tt.qIdx] : undefined;
      if (tt.phase === "question" && ttCur && tt.timer?.startedAt) {
        const key = `tt-ans:${tt.qIdx}:${tt.timer.startedAt}`;
        if (!executedKeysRef.current.has(key)) {
          executedKeysRef.current.add(key);
          const domain = classifyQuestionDomain(undefined, ttCur.q);
          const totalMs = tt.timer.totalMs || 30000;
          const difficultyDelta = tt.qIdx === 3 ? -0.06 : tt.qIdx === 2 ? -0.03 : 0.02;

          for (const bot of activeProfiles) {
            if (tt.submissions?.[bot.seatId]?.answer) continue;
            const mentalEval = evalMental(bot);
            const plan = planBotTypedAnswer({
              profile: bot,
              mentalEval,
              mode: "tangToc",
              correctAnswer: ttCur.answer,
              domain,
              timerMs: totalMs,
              difficultyDelta,
              pool,
            });
            if (!plan.shouldSubmit) continue;

            schedule(() => {
              emitBot({ kind: "answer", seatId: bot.seatId, text: plan.initialText });
            }, plan.initialDelayMs);

            if (plan.revisedText && plan.revisedDelayMs) {
              schedule(() => {
                emitBot({ kind: "answer", seatId: bot.seatId, text: plan.revisedText });
                addLog(`✏️🤖 ${getSeatName(bot.seatId)} đổi đáp án Tăng Tốc câu ${tt.qIdx + 1}.`);
              }, plan.revisedDelayMs);
            }
          }
        }
      }
    }

    // ── 4. VỀ ĐÍCH ───────────────────────────────────────────────────────────
    if (round === "veDich" && olympiaState.veDich) {
      const vd = olympiaState.veDich;
      const ownerSeat = vd.order[vd.turnIdx];
      const ownerBot = bySeat.get(ownerSeat);

      // Auto-pick package when choosing
      if (vd.phase === "choosing" && ownerBot && autoJudgeAndStrategy) {
        const key = `vd-pkg:${vd.turnIdx}:${ownerSeat}`;
        if (!executedKeysRef.current.has(key)) {
          executedKeysRef.current.add(key);
          const mentalEval = evalMental(ownerBot);
          const pts = chooseBotVeDichPackage({
            profile: ownerBot,
            mentalEval,
            rulesetId: olympiaState.rulesetId,
            o22Quarter: (olympiaState.o22Quarter ?? 1) as O22Quarter,
            seatScore: getSeatScore(ownerSeat),
            leaderScore,
          });
          schedule(() => {
            addLog(
              `🎯🤖 ${getSeatName(ownerSeat)} chọn gói Về Đích: ${pts.reduce(
                (a, b) => a + b,
                0
              )}đ (${pts.join("-")}).`
            );
            sendOlympiaAction("vd:confirmPackage", { points: pts });
          }, 1600);
        }
      }

      // Optional Hope Star before timer starts on current question
      if (
        (vd.phase === "thinking" || vd.phase === "packageReady") &&
        ownerBot &&
        autoJudgeAndStrategy &&
        !vd.hopeStarActive &&
        !vd.hopeStarUsed?.includes(ownerSeat) &&
        vd.timer?.startedAt == null
      ) {
        const nextQ =
          vd.current ?? vd.packages?.[ownerSeat]?.[Math.max(0, vd.qIdx + 1)];
        const starKey = `vd-star:${vd.turnIdx}:${vd.qIdx}:${vd.phase}`;
        if (nextQ && !executedKeysRef.current.has(starKey)) {
          executedKeysRef.current.add(starKey);
          const mentalEval = evalMental(ownerBot, { isHopeStar: true });
          const domain = classifyQuestionDomain(nextQ.q.subject, nextQ.q.q);
          const totalQs = vd.packages?.[ownerSeat]?.length ?? 3;
          const wantStar = shouldBotUseHopeStar({
            profile: ownerBot,
            mentalEval,
            qIdx: Math.max(0, vd.qIdx),
            totalQuestions: totalQs,
            questionPoints: nextQ.points,
            domain,
            alreadyUsed: Boolean(vd.hopeStarUsed?.includes(ownerSeat)),
            seatScore: getSeatScore(ownerSeat),
            leaderScore,
          });
          if (wantStar) {
            schedule(() => {
              addLog(`⭐🤖 ${getSeatName(ownerSeat)} quyết định đặt NGÔI SAO HY VỌNG!`);
              sendOlympiaAction("vd:hopeStar");
            }, 900);
          }
        }
      }

      // Owner Bot answering during thinking timer
      if (vd.phase === "thinking" && vd.current && vd.timer?.startedAt && ownerBot) {
        const key = `vd-ans:${vd.turnIdx}:${vd.qIdx}:${vd.timer.startedAt}`;
        if (!executedKeysRef.current.has(key)) {
          executedKeysRef.current.add(key);
          const mentalEval = evalMental(ownerBot, { isHopeStar: vd.hopeStarActive });
          const domain = classifyQuestionDomain(vd.current.q.subject, vd.current.q.q);
          const pts = vd.current.points;
          const diffDelta = pts <= 10 ? 0.08 : pts === 20 ? 0 : pts === 30 ? -0.1 : -0.15;
          const prob = computeCorrectProbability({
            profile: ownerBot,
            mentalEval,
            domain,
            difficultyDelta: diffDelta,
          });
          const isCorrect = Math.random() < prob;
          const vdAnswer = vd.current.q.a;
          const spoken = isCorrect
            ? vdAnswer
            : generatePlausibleWrongAnswer({
                correctAnswer: vdAnswer,
                domain,
                mode: "oral",
                pool,
              });
          const totalMs = vd.timer.totalMs || 15000;
          const speedNorm = ownerBot.speed / 100;
          const delayMs = Math.round(
            Math.min(
              totalMs - 1800,
              (5500 - speedNorm * 2800 + Math.random() * 1400) * mentalEval.delayMultiplier
            )
          );

          schedule(() => {
            const moodMeta = BOT_MOOD_META[mentalEval.mental.mood];
            addLog(
              `🎤🤖 ${getSeatName(ownerSeat)} [${moodMeta.icon} ${moodMeta.label}] trả lời câu ${pts}đ${
                vd.hopeStarActive ? " ⭐NSHV" : ""
              }: "${spoken}" ${isCorrect ? "✅" : "❌"}`
            );
            setLatestBotSpeech({
              id: `${key}-${Date.now()}`,
              seatId: ownerSeat,
              seatName: getSeatName(ownerSeat),
              roundLabel: `Về Đích ${pts}đ${vd.hopeStarActive ? " ⭐" : ""}`,
              spokenAnswer: spoken,
              correctAnswer: vdAnswer,
              isCorrect,
              mood: mentalEval.mental.mood,
              autoGraded: autoJudgeAndStrategy,
              correctAction: { type: "vd:correct" },
              wrongAction: { type: "vd:wrong" },
              timestamp: Date.now(),
            });
            if (autoJudgeAndStrategy) {
              schedule(() => {
                sendOlympiaAction(isCorrect ? "vd:correct" : "vd:wrong");
              }, 1350);
            }
          }, Math.max(1600, delayMs));
        }
      }

      // Stealing window (5s)
      if (vd.phase === "stealing" && vd.current && vd.steal) {
        const domain = classifyQuestionDomain(vd.current.q.subject, vd.current.q.q);
        const pts = vd.current.points;
        const vdAnswer = vd.current.q.a;
        const diffDelta = pts <= 10 ? 0.08 : pts === 20 ? 0 : pts === 30 ? -0.1 : -0.15;

        if (vd.steal.buzzedSeat == null) {
          const key = `vd-steal-buzz:${vd.turnIdx}:${vd.qIdx}`;
          if (!executedKeysRef.current.has(key)) {
            executedKeysRef.current.add(key);
            for (const bot of activeProfiles) {
              if (bot.seatId === ownerSeat) continue;
              const mentalEval = evalMental(bot, { isStealAttempt: true });
              const decision = planBotBuzzDecision({
                profile: bot,
                mentalEval,
                correctAnswer: vdAnswer,
                domain,
                difficultyDelta: diffDelta,
                maxWindowMs: 4600,
                isSteal: true,
                pool,
              });
              if (!decision.shouldBuzz) continue;
              schedule(() => {
                emitBot({ kind: "buzz", seatId: bot.seatId });
              }, decision.delayMs);
            }
          }
        } else {
          const stealerBot = bySeat.get(vd.steal.buzzedSeat);
          const key = `vd-steal-ans:${vd.turnIdx}:${vd.qIdx}:${vd.steal.buzzedSeat}`;
          if (stealerBot && !executedKeysRef.current.has(key)) {
            executedKeysRef.current.add(key);
            const mentalEval = evalMental(stealerBot, { isStealAttempt: true });
            const prob = computeCorrectProbability({
              profile: stealerBot,
              mentalEval,
              domain,
              difficultyDelta: diffDelta,
            });
            const isCorrect = Math.random() < prob;
            const spoken = isCorrect
              ? vdAnswer
              : generatePlausibleWrongAnswer({
                  correctAnswer: vdAnswer,
                  domain,
                  mode: "oral",
                  pool,
                });
            schedule(() => {
              const moodMeta = BOT_MOOD_META[mentalEval.mental.mood];
              addLog(
                `⚡🤖 ${getSeatName(stealerBot.seatId)} [${moodMeta.icon} ${moodMeta.label}] CƯỚP ĐIỂM trả lời: "${spoken}" ${
                  isCorrect ? "✅" : "❌"
                }`
              );
              setLatestBotSpeech({
                id: `${key}-${Date.now()}`,
                seatId: stealerBot.seatId,
                seatName: getSeatName(stealerBot.seatId),
                roundLabel: `Cướp điểm ${pts}đ`,
                spokenAnswer: spoken,
                correctAnswer: vdAnswer,
                isCorrect,
                mood: mentalEval.mental.mood,
                autoGraded: autoJudgeAndStrategy,
                correctAction: { type: "vd:correctSteal" },
                wrongAction: { type: "vd:wrongSteal" },
                timestamp: Date.now(),
              });
              if (autoJudgeAndStrategy) {
                schedule(() => {
                  sendOlympiaAction(isCorrect ? "vd:correctSteal" : "vd:wrongSteal");
                }, 1450);
              }
            }, 950);
          }
        }
      }
    }

    // ── 5. CÂU HỎI PHỤ ───────────────────────────────────────────────────────
    if (round === "cauHoiPhu" && olympiaState.cauHoiPhu) {
      const chp = olympiaState.cauHoiPhu;
      const chpCur = chp.qIdx >= 0 ? chp.questions?.[chp.qIdx] : undefined;
      if (chp.phase === "question" && chpCur) {
        const domain = classifyQuestionDomain(chpCur.subject, chpCur.q);
        if (chp.buzzedSeat == null) {
          const key = `chp-buzz:${chp.qIdx}`;
          if (!executedKeysRef.current.has(key)) {
            executedKeysRef.current.add(key);
            for (const bot of activeProfiles) {
              if (!chp.tied?.includes(bot.seatId)) continue;
              if (chp.buzzedThisQuestion?.includes(bot.seatId)) continue;
              const mentalEval = evalMental(bot, { isCauHoiPhu: true });
              const decision = planBotBuzzDecision({
                profile: bot,
                mentalEval,
                correctAnswer: chpCur.a,
                domain,
                maxWindowMs: 5000,
                pool,
              });
              if (!decision.shouldBuzz) continue;
              schedule(() => {
                emitBot({ kind: "buzz", seatId: bot.seatId });
              }, decision.delayMs);
            }
          }
        } else {
          const chpBot = bySeat.get(chp.buzzedSeat);
          const key = `chp-ans:${chp.qIdx}:${chp.buzzedSeat}`;
          if (chpBot && !executedKeysRef.current.has(key)) {
            executedKeysRef.current.add(key);
            const mentalEval = evalMental(chpBot, { isCauHoiPhu: true });
            const prob = computeCorrectProbability({
              profile: chpBot,
              mentalEval,
              domain,
            });
            const isCorrect = Math.random() < prob;
            const spoken = isCorrect
              ? chpCur.a
              : generatePlausibleWrongAnswer({
                  correctAnswer: chpCur.a,
                  domain,
                  mode: "oral",
                  pool,
                });
            schedule(() => {
              const moodMeta = BOT_MOOD_META[mentalEval.mental.mood];
              addLog(
                `🏆🤖 ${getSeatName(chpBot.seatId)} [${moodMeta.icon} ${moodMeta.label}] CHP trả lời: "${spoken}" ${
                  isCorrect ? "✅" : "❌"
                }`
              );
              setLatestBotSpeech({
                id: `${key}-${Date.now()}`,
                seatId: chpBot.seatId,
                seatName: getSeatName(chpBot.seatId),
                roundLabel: "Câu Hỏi Phụ",
                spokenAnswer: spoken,
                correctAnswer: chpCur.a,
                isCorrect,
                mood: mentalEval.mental.mood,
                autoGraded: autoJudgeAndStrategy,
                correctAction: { type: "chp:correct" },
                wrongAction: { type: "chp:wrong" },
                timestamp: Date.now(),
              });
              if (autoJudgeAndStrategy) {
                schedule(() => {
                  sendOlympiaAction(isCorrect ? "chp:correct" : "chp:wrong");
                }, 1350);
              }
            }, 950);
          }
        }
      }
    }
  }, [
    active,
    botsMasterEnabled,
    autoJudgeAndStrategy,
    olympiaState,
    profiles,
    emitBot,
    sendOlympiaAction,
    addLog,
    schedule,
    clearScheduledTimers,
  ]);

  const enabledBotCount = useMemo(
    () =>
      botsMasterEnabled
        ? profiles.filter((p) => p.enabled && p.seatId < seatCount).length
        : 0,
    [botsMasterEnabled, profiles, seatCount]
  );

  return {
    botsMasterEnabled,
    setBotsMasterEnabled,
    autoJudgeAndStrategy,
    setAutoJudgeAndStrategy,
    profiles: profiles.slice(0, seatCount),
    enabledBotCount,
    mentalStates,
    latestBotSpeech,
    dismissBotSpeech: () => setLatestBotSpeech(null),
    updateProfile,
    setSeatTier,
    applyRoomPreset,
  };
}
