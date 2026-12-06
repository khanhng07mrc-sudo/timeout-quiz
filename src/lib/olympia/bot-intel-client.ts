import type { QuestionDifficultyTier } from "./bot-engine";

export interface CachedBotIntel {
  tier: QuestionDifficultyTier;
  wrongGuesses: string[];
  banterHook?: { ask: string; topicNoun: string } | null;
}

const VALID_TIERS = new Set<QuestionDifficultyTier>([
  "trivial",
  "easy",
  "medium",
  "hard",
  "extreme",
]);

const clientIntelCache = new Map<string, CachedBotIntel>();
const inflightRequests = new Map<string, Promise<void>>();
let geminiUnavailableOnServer = false;

function buildIntelKey(questionText: string, round?: string, points?: number): string {
  const q = questionText.trim().toLowerCase().replace(/\s+/g, " ");
  return `${round ?? ""}:${points ?? ""}:${q}`;
}

/**
 * Synchronously reads cached Gemini difficulty + distractor intel (0ms).
 * Returns null if not yet cached or if the server fell back to local heuristics.
 */
export function getCachedBotIntel(
  questionText?: string | null,
  round?: string,
  points?: number
): CachedBotIntel | null {
  const q = String(questionText ?? "").trim();
  if (!q) return null;
  return clientIntelCache.get(buildIntelKey(q, round, points)) ?? null;
}

/**
 * Fires a non-blocking background prefetch to `/api/olympia/bot-intel` (1.5s server timeout).
 * Never throws and never delays any countdown timer.
 */
export function prefetchBotIntel(opts: {
  questionText?: string | null;
  subject?: string | null;
  round?: string;
  points?: number;
}): void {
  if (typeof window === "undefined" || geminiUnavailableOnServer) return;
  const q = String(opts.questionText ?? "").trim();
  if (!q || q.length < 8) return;
  const key = buildIntelKey(q, opts.round, opts.points);
  if (clientIntelCache.has(key) || inflightRequests.has(key)) return;

  const task = fetch("/api/olympia/bot-intel", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      questionText: q,
      subject: opts.subject ?? undefined,
      round: opts.round,
      points: opts.points,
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
      if (clientIntelCache.size >= 300) {
        const oldest = clientIntelCache.keys().next().value;
        if (oldest !== undefined) clientIntelCache.delete(oldest);
      }
      clientIntelCache.set(key, {
        tier: data.tier as QuestionDifficultyTier,
        wrongGuesses,
      });
    })
    .catch(() => {
      // Silent fallback to local 0ms Bot Engine
    })
    .finally(() => {
      inflightRequests.delete(key);
    });

  inflightRequests.set(key, task);
}

const batchInflight = new Set<string>();

/**
 * Batch-prefetches up to 24 upcoming questions in a single `/api/olympia/bot-intel/batch` request
 * at round/segment start so Gemini difficulty + domain-accurate wrongGuesses are cached before Bots answer.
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
    if (seenKeys.has(key) || clientIntelCache.has(key) || inflightRequests.has(key) || batchInflight.has(key)) {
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
            wrongGuesses?: unknown;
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
        const wrongGuesses = Array.isArray(entry.wrongGuesses)
          ? entry.wrongGuesses.map((x) => String(x ?? "").trim()).filter(Boolean)
          : [];
        if (clientIntelCache.size >= 300) {
          const oldest = clientIntelCache.keys().next().value;
          if (oldest !== undefined) clientIntelCache.delete(oldest);
        }
        const banterHook =
          entry.banterHook &&
          typeof entry.banterHook.ask === "string" &&
          typeof entry.banterHook.topicNoun === "string"
            ? { ask: entry.banterHook.ask.trim(), topicNoun: entry.banterHook.topicNoun.trim() }
            : null;
        clientIntelCache.set(p.key, {
          tier: entry.tier as QuestionDifficultyTier,
          wrongGuesses,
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
