import type { QuestionDifficultyTier } from "./bot-engine";

export interface CachedBotIntel {
  tier: QuestionDifficultyTier;
  wrongGuesses: string[];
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
