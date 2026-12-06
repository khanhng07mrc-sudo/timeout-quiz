import type { QuestionDifficultyTier } from "./bot-engine";

export interface CachedBotIntel {
  tier: QuestionDifficultyTier;
  wrongGuesses: string[];
  banterHook?: { ask: string; topicNoun: string } | null;
}

interface AnalystCacheEntry {
  tier: QuestionDifficultyTier;
  banterHook?: { ask: string; topicNoun: string } | null;
}

const VALID_TIERS = new Set<QuestionDifficultyTier>([
  "trivial",
  "easy",
  "medium",
  "hard",
  "extreme",
]);

// Stream 1: Host / Question Analyst cache (difficulty tier & banterHook only — never contestant guesses)
const analystCache = new Map<string, AnalystCacheEntry>();
// Stream 2: Independent per-seat + playstyle contestant distractor cache
const seatDistractorCache = new Map<string, string[]>();
const inflightRequests = new Map<string, Promise<void>>();
let geminiUnavailableOnServer = false;

function buildIntelKey(questionText: string, round?: string, points?: number): string {
  const q = questionText.trim().toLowerCase().replace(/\s+/g, " ");
  return `${round ?? ""}:${points ?? ""}:${q}`;
}

function buildSeatKey(
  questionText: string,
  round?: string,
  points?: number,
  seatId?: number,
  playstyle?: string
): string {
  const seatTag = typeof seatId === "number" ? `s${seatId}` : "anon";
  const styleTag = playstyle || "toan_dien";
  return `${seatTag}:${styleTag}:${buildIntelKey(questionText, round, points)}`;
}

/**
 * Synchronously reads cached Host Analyst intel (`tier`, `banterHook`) plus ONLY
 * this contestant seat's independent `wrongGuesses` if prefetched (0ms).
 * Never shares one AI wrong-guess list across multiple contestants.
 */
export function getCachedBotIntel(
  questionText?: string | null,
  round?: string,
  points?: number,
  seatId?: number,
  playstyle?: string
): CachedBotIntel | null {
  const q = String(questionText ?? "").trim();
  if (!q) return null;
  const analyst = analystCache.get(buildIntelKey(q, round, points));
  const seatGuesses =
    typeof seatId === "number"
      ? seatDistractorCache.get(buildSeatKey(q, round, points, seatId, playstyle)) ?? []
      : [];
  if (!analyst && seatGuesses.length === 0) return null;
  return {
    tier: analyst?.tier ?? "medium",
    wrongGuesses: seatGuesses,
    banterHook: analyst?.banterHook ?? null,
  };
}

/**
 * Fires a non-blocking per-seat persona prefetch to `/api/olympia/bot-intel` (1.5s server timeout).
 * Each seat+playstyle gets an independent model call & cache entry so bots never share one hallucination.
 */
export function prefetchBotIntel(opts: {
  questionText?: string | null;
  subject?: string | null;
  round?: string;
  points?: number;
  seatId?: number;
  playstyle?: string;
  forbiddenGuesses?: string[];
}): void {
  if (typeof window === "undefined" || geminiUnavailableOnServer) return;
  const q = String(opts.questionText ?? "").trim();
  if (!q || q.length < 8) return;
  const aKey = buildIntelKey(q, opts.round, opts.points);
  const sKey = buildSeatKey(q, opts.round, opts.points, opts.seatId, opts.playstyle);
  const cacheTargetKey = typeof opts.seatId === "number" ? sKey : aKey;
  if (
    (typeof opts.seatId === "number" ? seatDistractorCache.has(sKey) : analystCache.has(aKey)) ||
    inflightRequests.has(cacheTargetKey)
  ) {
    return;
  }

  const task = fetch("/api/olympia/bot-intel", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      questionText: q,
      subject: opts.subject ?? undefined,
      round: opts.round,
      points: opts.points,
      seatId: opts.seatId,
      playstyle: opts.playstyle,
      forbiddenGuesses: opts.forbiddenGuesses,
    }),
  })
    .then(async (res) => {
      if (!res.ok) return;
      const data = (await res.json()) as {
        fallback?: boolean;
        reason?: string;
        tier?: string;
        wrongGuesses?: unknown;
      };
      if (data?.fallback) {
        if (data.reason === "no_api_key") {
          geminiUnavailableOnServer = true;
        }
        return;
      }
      if (!VALID_TIERS.has(data?.tier as QuestionDifficultyTier)) return;
      const wrongGuesses = Array.isArray(data.wrongGuesses)
        ? data.wrongGuesses.map((x) => String(x ?? "").trim()).filter(Boolean)
        : [];
      if (!analystCache.has(aKey)) {
        if (analystCache.size >= 300) {
          const oldest = analystCache.keys().next().value;
          if (oldest !== undefined) analystCache.delete(oldest);
        }
        analystCache.set(aKey, { tier: data.tier as QuestionDifficultyTier });
      }
      if (typeof opts.seatId === "number") {
        if (seatDistractorCache.size >= 400) {
          const oldest = seatDistractorCache.keys().next().value;
          if (oldest !== undefined) seatDistractorCache.delete(oldest);
        }
        seatDistractorCache.set(sKey, wrongGuesses);
      }
    })
    .catch(() => {
      // Silent fallback to local 0ms Bot Engine
    })
    .finally(() => {
      inflightRequests.delete(cacheTargetKey);
    });

  inflightRequests.set(cacheTargetKey, task);
}

const batchInflight = new Set<string>();

/**
 * Batch-prefetches Host Question Analyst metadata (`tier`, `banterHook`) for up to 24 questions
 * via `/api/olympia/bot-intel/batch`. Intentionally does NOT populate contestant wrongGuesses.
 */
export function prefetchBotIntelBatch(
  items: Array<{
    questionText?: string | null;
    subject?: string | null;
    round?: string;
    points?: number;
  }>
): void {
  if (typeof window === "undefined" || geminiUnavailableOnServer) return;
  const pending: Array<{
    key: string;
    questionText: string;
    subject?: string;
    round?: string;
    points?: number;
  }> = [];
  const seenKeys = new Set<string>();

  for (const it of items) {
    const q = String(it?.questionText ?? "").trim();
    if (!q || q.length < 8) continue;
    const key = buildIntelKey(q, it.round, it.points);
    if (seenKeys.has(key) || analystCache.has(key) || batchInflight.has(key)) {
      continue;
    }
    seenKeys.add(key);
    pending.push({
      key,
      questionText: q,
      subject: it.subject ?? undefined,
      round: it.round,
      points: it.points,
    });
    if (pending.length >= 24) break;
  }

  if (pending.length === 0) return;
  for (const p of pending) batchInflight.add(p.key);

  fetch("/api/olympia/bot-intel/batch", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      items: pending.map((p) => ({
        questionText: p.questionText,
        subject: p.subject,
        round: p.round,
        points: p.points,
      })),
    }),
  })
    .then(async (res) => {
      if (!res.ok) return;
      const data = (await res.json()) as {
        fallback?: boolean;
        reason?: string;
        results?: Record<
          string,
          {
            tier?: string;
            banterHook?: { ask?: unknown; topicNoun?: unknown } | null;
          }
        >;
      };
      if (data?.fallback && data.reason === "no_api_key") {
        geminiUnavailableOnServer = true;
        return;
      }
      const results = data?.results ?? {};
      for (const p of pending) {
        const entry = results[p.key];
        if (!entry || !VALID_TIERS.has(entry.tier as QuestionDifficultyTier)) continue;
        if (analystCache.size >= 300) {
          const oldest = analystCache.keys().next().value;
          if (oldest !== undefined) analystCache.delete(oldest);
        }
        const banterHook =
          entry.banterHook &&
          typeof entry.banterHook.ask === "string" &&
          typeof entry.banterHook.topicNoun === "string"
            ? { ask: entry.banterHook.ask.trim(), topicNoun: entry.banterHook.topicNoun.trim() }
            : null;
        analystCache.set(p.key, {
          tier: entry.tier as QuestionDifficultyTier,
          banterHook,
        });
      }
    })
    .catch(() => {
      // Silent fallback to local 0ms Bot Engine
    })
    .finally(() => {
      for (const p of pending) batchInflight.delete(p.key);
    });
}
