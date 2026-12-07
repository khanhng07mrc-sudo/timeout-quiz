import type { QuestionDifficultyTier } from "./bot-engine";

/**
 * 1. Knowledge Degradation & Context Masking +
 * 2. Model & Parameter Tiering +
 * 3. Reasoning Budget Throttling +
 * 4. Surrender & Hallucination Filtering
 *
 * Pure, deterministic helpers for realistic blind Olympia AI contestants.
 */

export interface BotLlmTieringConfig {
  botLevel: number;
  model: string;
  fallbackModel: string;
  temperature: number;
  topP: number;
  maxOutputTokens: number;
  thinkingBudget: number;
  allowThoughtScratchpad: boolean;
  selfVerify: boolean;
}

export function normalizeBotSkillLevel(knowledgeScore: number): number {
  const raw = Number.isFinite(knowledgeScore) ? knowledgeScore / 100 : 0.55;
  return Number(Math.max(0.1, Math.min(1.0, raw)).toFixed(3));
}

function fnv1aHash(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function makeSeededRng(seedKey: string): () => number {
  let state = fnv1aHash(seedKey) || 1;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

/**
 * Algorithm 1a: Keyword Masking for weak bots (`L_bot < 0.5`).
 * Scans proper nouns (mid-sentence capitalized phrases), 3-4 digit years, and specialized terms,
 * masking them with `[...]` at probability `P_forget = 1 - L_bot` (capped to preserve question readability).
 */
export function degradeQuestionForBot(
  questionText: string,
  botLevel: number,
  seedKey: string = "bot"
): { degradedText: string; maskedCount: number } {
  const clean = String(questionText ?? "").trim();
  if (!clean || botLevel >= 0.5) {
    return { degradedText: clean, maskedCount: 0 };
  }

  const pForget = Math.max(0, Math.min(0.9, 1 - botLevel));
  const rng = makeSeededRng(`${seedKey}|${clean}`);

  // Candidate spans: 4-digit years (1000..2099), mid-sentence Proper Noun phrases (2+ words or uppercase acronyms), or specialized hyphenated/Latin terms
  const candidateRe =
    /(?<!^)(?<=\s)(?:\b(?:1\d{3}|20\d{2})\b|\p{Lu}\p{Ll}+(?:\s+\p{Lu}\p{Ll}+)+|\b[A-Z]{2,5}\b|\b[a-zA-Z]{2,}-[a-zA-Z0-9]{2,}\b)/gu;

  const matches: Array<{ start: number; end: number }> = [];
  let m: RegExpExecArray | null;
  while ((m = candidateRe.exec(clean)) !== null) {
    matches.push({ start: m.index, end: m.index + m[0].length });
  }

  if (matches.length === 0) {
    return { degradedText: clean, maskedCount: 0 };
  }

  const maxMaskCount = Math.max(1, Math.min(2, Math.ceil(matches.length * 0.5)));
  const chosen: Array<{ start: number; end: number }> = [];
  for (const span of matches) {
    if (chosen.length >= maxMaskCount) break;
    if (rng() < pForget) {
      chosen.push(span);
    }
  }

  if (chosen.length === 0) {
    return { degradedText: clean, maskedCount: 0 };
  }

  let out = "";
  let cursor = 0;
  for (const span of chosen) {
    out += clean.slice(cursor, span.start) + "[...]";
    cursor = span.end;
  }
  out += clean.slice(cursor);

  return {
    degradedText: out.replace(/\s+/g, " ").trim(),
    maskedCount: chosen.length,
  };
}

/**
 * Algorithm 1b: VCNV Historical Memory Window.
 * - Strong bots (`L_bot >= 0.8`): retain all opened horizontal row clues.
 * - Medium bots (`0.5 <= L_bot < 0.8`): retain up to 3 opened clues.
 * - Weak bots (`L_bot < 0.5`): retain only 1–2 sampled clues (simulating incomplete recall).
 */
export function filterVcnvMemoryWindow<T>(
  openedItems: readonly T[],
  botLevel: number,
  seedKey: string = "vcnv"
): T[] {
  if (!openedItems || openedItems.length === 0) return [];
  if (botLevel >= 0.8) return [...openedItems];

  const rng = makeSeededRng(`${seedKey}|${openedItems.length}`);
  const limit =
    botLevel < 0.5
      ? Math.min(openedItems.length, rng() < 0.45 ? 1 : 2)
      : Math.min(openedItems.length, 3);

  if (openedItems.length <= limit) return [...openedItems];

  const pool = [...openedItems];
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  return pool.slice(0, limit);
}

/**
 * Algorithms 2 & 3: Model Routing, Temperature/Top-P Scaling & JSON-Safe Reasoning Budget Throttling.
 * - Temperature formula: `0.2 + (1 - L_bot) * 1.1`
 * - Weak bots (`L_bot < 0.4`): route to `gemini-2.5-flash-lite` (fallback `gemini-2.0-flash`),
 *   disable thought scratchpad (`thinkingBudget = 0`, compact JSON `maxOutputTokens = 120`) for impulsive mental math.
 * - Strong bots (`L_bot >= 0.8`): route to `gemini-2.0-flash`, low temperature, generous scratchpad budget.
 */
export function resolveBotLlmTiering(
  botLevel: number,
  complexity: QuestionDifficultyTier = "medium",
  extra?: { tier?: string; mood?: string }
): BotLlmTieringConfig {
  const L = Math.max(0.1, Math.min(1.0, Number.isFinite(botLevel) ? botLevel : 0.55));
  const isTilted = extra?.mood === "nervous" || extra?.mood === "shaken";
  const tiltTempBump = isTilted ? 0.28 : 0;
  const temperature = Number(
    Math.max(0.2, Math.min(1.4, 0.2 + (1 - L) * 1.1 + tiltTempBump)).toFixed(2)
  );
  const topP = Number(Math.max(0.8, Math.min(0.98, 0.82 + (1 - L) * 0.16)).toFixed(2));

  const isWeak = L < 0.4 || extra?.tier === "tap_su";
  const isStrong = L >= 0.8 || extra?.tier === "chung_ket_nam";
  const isComplex = complexity === "hard" || complexity === "extreme";
  const selfVerify = extra?.tier === "chung_ket_nam" || L >= 0.9;

  const model = isWeak ? "gemini-2.5-flash-lite" : "gemini-2.0-flash";
  const fallbackModel = "gemini-2.0-flash";
  const allowThoughtScratchpad = isStrong || (!isWeak && isComplex);
  const thinkingBudget = isWeak ? 0 : isStrong ? 128 : 48;
  // JSON-safe token ceilings: weak bots omit thought field (120 tokens), strong bots include brief thought steps (280 tokens)
  const maxOutputTokens = isWeak ? 120 : isStrong ? 280 : 195;

  return {
    botLevel: L,
    model,
    fallbackModel,
    temperature,
    topP,
    maxOutputTokens,
    thinkingBudget,
    allowThoughtScratchpad,
    selfVerify,
  };
}

/**
 * Algorithm 4a: Surrender & Excuse Phrase Detection (matches anywhere in candidate answer).
 */
const SURRENDER_PHRASE_RE =
  /(?:không\s+biết|chưa\s+rõ|chưa\s+biết|không\s+có\s+thông\s+tin|xin\s+bỏ\s+qua|bỏ\s+qua|em\s+chịu|tôi\s+chịu|không\s+nhớ|chưa\s+nhớ|không\s+chắc|không\s+đoán\s+được|nhường\s+câu)/iu;

export function isSurrenderOrExcuseAnswer(text: string): boolean {
  const clean = String(text ?? "").trim();
  if (!clean) return true;
  if (/^(?:chịu|quên|pass|skip|none|null|n\/a|\?+|\.+)$/i.test(clean)) return true;
  return SURRENDER_PHRASE_RE.test(clean);
}
