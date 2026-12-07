import type { BotSubjectDomain, QuestionDifficultyTier } from "./bot-engine";

/**
 * Real Bounded-Brain & Emotion Architecture for Blind Olympia AI Contestants:
 * 1. Per-Seat Academic Brain Profile (strong & weak subject domains)
 * 2. Full-Screen Reading Speed & O22 Skimming Rush (wordCount / readingWps — NO question truncation)
 * 3. Selective Memory Perception Fuzziness (by tier, weak domain & live stress/emotion)
 * 4. Model, Temperature & JSON-Safe Reasoning Budget Tiering (reactive to real mood: hyped / nervous / shaken / clutch)
 * 5. Surrender & Hallucination Filtering
 *
 * Strictly blind: NEVER accepts or references any secret answer key.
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

export type AcademicMacroDomain =
  | "khoa_hoc"
  | "toan_logic"
  | "su_dia"
  | "van_nghe"
  | "xa_hoi_the_thao";

export interface SeatAcademicProfile {
  seatId: number;
  strongDomains: AcademicMacroDomain[];
  weakDomains: AcademicMacroDomain[];
  majorLabel: string;
  personaSummary: string;
}

export interface BotReadingTimingResult {
  wordCount: number;
  readingWps: number;
  readingMs: number;
  isSkimmingRush: boolean;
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

export function mapDomainToMacro(domain?: BotSubjectDomain | string | null): AcademicMacroDomain {
  const d = String(domain ?? "").toLowerCase();
  if (d === "toan" || d === "math" || d === "logic" || d === "tin") return "toan_logic";
  if (d === "ly" || d === "hoa" || d === "sinh" || d === "khtn" || d === "science") return "khoa_hoc";
  if (d === "su" || d === "dia" || d === "history" || d === "geography") return "su_dia";
  if (d === "van" || d === "nghe_thuat" || d === "anh" || d === "english" || d === "literature") return "van_nghe";
  return "xa_hoi_the_thao";
}

const ACADEMIC_PROFILES_BY_SLOT: Array<{
  strong: AcademicMacroDomain[];
  weak: AcademicMacroDomain[];
  majorLabel: string;
  summary: string;
}> = [
  {
    strong: ["toan_logic", "khoa_hoc"],
    weak: ["su_dia", "van_nghe"],
    majorLabel: "Ban Tự nhiên (Toán – Lý – Hóa)",
    summary:
      "Học sinh chuyên Tự nhiên, nắm chắc Toán – Lý – Hóa – Sinh nhưng kiến thức Lịch sử, Văn học và Nghệ thuật hạn chế, hay lẫn mốc năm hoặc tên tác phẩm/nhân vật.",
  },
  {
    strong: ["su_dia", "van_nghe"],
    weak: ["khoa_hoc", "toan_logic"],
    majorLabel: "Ban Xã hội (Sử – Địa – Văn)",
    summary:
      "Học sinh chuyên Xã hội, mạnh Lịch sử – Địa lý – Văn học – Nghệ thuật nhưng yếu Hóa – Lý – Toán tính nhẩm nhanh, dễ khựng trước công thức hoặc hằng số chuyên sâu.",
  },
  {
    strong: ["khoa_hoc", "xa_hoi_the_thao"],
    weak: ["van_nghe", "toan_logic"],
    majorLabel: "Ban Sinh – Đời sống – Thể thao",
    summary:
      "Học sinh mạnh Sinh học, Khoa học thường thức, Thể thao và Hiểu biết chung nhưng mảng Văn học cổ điển và Toán tính nhẩm nhanh là sở đoản.",
  },
  {
    strong: ["toan_logic", "xa_hoi_the_thao"],
    weak: ["khoa_hoc", "su_dia"],
    majorLabel: "Ban Toán – Tin – Hiểu biết chung",
    summary:
      "Học sinh tư duy logic nhanh, mạnh Toán – Tin – Thời sự – Thể thao nhưng kiến thức Hóa – Sinh chuyên sâu và Lịch sử cổ đại chỉ ở mức đại cương.",
  },
];

export function getSeatAcademicProfile(
  seatId: number,
  playstyle?: string
): SeatAcademicProfile {
  const safeSeat = Math.max(0, Math.floor(Number.isFinite(seatId) ? seatId : 0));
  const styleOffset =
    playstyle === "cau_kho"
      ? 0
      : playstyle === "truc_quan"
      ? 1
      : playstyle === "toc_do"
      ? 2
      : playstyle === "but_pha"
      ? 3
      : 0;
  const slot = ACADEMIC_PROFILES_BY_SLOT[(safeSeat + styleOffset) % ACADEMIC_PROFILES_BY_SLOT.length];
  return {
    seatId: safeSeat,
    strongDomains: slot.strong,
    weakDomains: slot.weak,
    majorLabel: slot.majorLabel,
    personaSummary: slot.summary,
  };
}

/**
 * Computes authentic on-screen reading time for a contestant looking at the FULL question
 * on their podium computer monitor (`wordCount / readingWps`), plus whether a fast/hyped/bold
 * contestant under rapid-fire O22 clock pressure is skimming too fast (`isSkimmingRush`).
 */
export function computeBotReadingDelayMs(opts: {
  questionText: string;
  speed: number;
  boldness: number;
  composure: number;
  playstyle?: string;
  mood?: string;
  isRapidTimed?: boolean;
  isO22?: boolean;
  maxWindowMs?: number;
  rng?: () => number;
}): BotReadingTimingResult {
  const rng = opts.rng ?? Math.random;
  const clean = String(opts.questionText ?? "").trim();
  const words = clean ? clean.split(/\s+/).filter(Boolean) : [];
  const wordCount = Math.max(4, words.length);
  const hasCalcOrNumbers = /\d{2,}|[=+\-*/÷×%]|\bsố\b|\btính\b|\btổng\b|\btích\b/i.test(clean);

  const speedNorm = Math.max(0.1, Math.min(1.0, (opts.speed ?? 55) / 100));
  const boldnessNorm = Math.max(0.1, Math.min(1.0, (opts.boldness ?? 50) / 100));
  const composureNorm = Math.max(0.1, Math.min(1.0, (opts.composure ?? 55) / 100));

  // Vietnamese silent reading speed on podium monitor: ~6.5 to 15.5 words/sec
  let readingWps = 6.5 + speedNorm * 7.0;
  if (opts.playstyle === "toc_do") readingWps *= 1.18;
  else if (opts.playstyle === "cau_kho") readingWps *= 0.9;
  if (opts.isRapidTimed || opts.isO22) readingWps *= 1.15;

  if (opts.mood === "hyped") readingWps *= 1.15;
  else if (opts.mood === "nervous") readingWps *= 0.8;
  else if (opts.mood === "shaken") readingWps *= 0.72;
  else if (opts.mood === "clutch") readingWps *= 1.05;

  // Base comprehension + finger reflex latency (ms)
  const calcPenaltyMs = hasCalcOrNumbers ? 360 + (1 - speedNorm) * 400 : 0;
  const moodReflexMs =
    opts.mood === "nervous"
      ? 420
      : opts.mood === "shaken"
      ? 880
      : opts.mood === "hyped"
      ? -120
      : 0;
  const rawReadMs = (wordCount / Math.max(4.5, readingWps)) * 1000;
  const jitterMs = (rng() - 0.5) * 260;
  const minFloor = opts.isO22 ? 420 : opts.isRapidTimed ? 520 : 650;
  const cap = opts.maxWindowMs ?? (opts.isO22 ? 3200 : 4200);
  const readingMs = Math.round(
    Math.max(minFloor, Math.min(cap, rawReadMs + 220 + calcPenaltyMs + moodReflexMs + jitterMs))
  );

  // Skimming rush happens naturally when a fast/hyped/bold contestant scans rapidly under 60s pressure with lower composure
  const skimmingScore =
    (opts.isO22 ? 0.32 : opts.isRapidTimed ? 0.16 : 0) +
    (opts.mood === "hyped" ? 0.24 : 0) +
    (opts.playstyle === "toc_do" || opts.playstyle === "but_pha" ? 0.14 : 0) +
    boldnessNorm * 0.22 -
    composureNorm * 0.34;
  const isSkimmingRush = Boolean(
    (opts.isO22 || opts.isRapidTimed) && skimmingScore >= 0.26 && readingWps >= 10.5
  );

  return {
    wordCount,
    readingWps: Number(readingWps.toFixed(2)),
    readingMs,
    isSkimmingRush,
  };
}

/**
 * Algorithm 1a: Selective Memory Fuzziness (`buildBotMemoryPerception`).
 * ALWAYS keeps the full 100% question structure on screen (never truncates the end of the question),
 * and only masks niche proper nouns / years / specialized terms with `[...]` when the bot's
 * bounded memory is weak (low tier, weak subject domain, or nervous/shaken stress).
 */
export function buildBotMemoryPerception(opts: {
  questionText: string;
  botLevel: number;
  tier?: string;
  seatId?: number;
  domain?: BotSubjectDomain | string | null;
  playstyle?: string;
  mood?: string;
  seedKey?: string;
}): {
  perceivedText: string;
  maskedCount: number;
  isWeakDomain: boolean;
  isStrongDomain: boolean;
} {
  const clean = String(opts.questionText ?? "").trim();
  const academic = getSeatAcademicProfile(opts.seatId ?? 0, opts.playstyle);
  const macro = mapDomainToMacro(opts.domain);
  const isWeakDomain = academic.weakDomains.includes(macro);
  const isStrongDomain = academic.strongDomains.includes(macro);

  if (!clean) {
    return { perceivedText: clean, maskedCount: 0, isWeakDomain, isStrongDomain };
  }

  const L = Math.max(0.1, Math.min(1.0, Number.isFinite(opts.botLevel) ? opts.botLevel : 0.55));
  const tier = opts.tier ?? (L < 0.45 ? "tap_su" : L < 0.68 ? "tuan" : L < 0.85 ? "thang" : "chung_ket_nam");
  const isStressed = opts.mood === "nervous" || opts.mood === "shaken";
  const isClutch = opts.mood === "clutch";

  // Determine how much niche detail blurs in the contestant's working memory
  let maskRatio = 0;
  let pForget = 0;
  if (tier === "tap_su" || L < 0.45) {
    maskRatio = isWeakDomain ? 0.45 : 0.35;
    pForget = Math.max(0.55, Math.min(0.92, 1 - L + (isWeakDomain ? 0.15 : 0) + (isStressed ? 0.12 : 0)));
  } else if (tier === "tuan" || L < 0.68) {
    if (isClutch && isStrongDomain) {
      maskRatio = 0;
      pForget = 0;
    } else {
      maskRatio = isWeakDomain || isStressed ? 0.3 : 0.18;
      pForget = isWeakDomain ? 0.62 : isStressed ? 0.52 : 0.34;
    }
  } else if (tier === "thang" || tier === "quy" || L < 0.85) {
    if (isWeakDomain || isStressed) {
      maskRatio = 0.2;
      pForget = isWeakDomain && isStressed ? 0.55 : 0.35;
    }
  } else {
    // Chung kết Năm: 100% crisp when calm/clutch; at most 1 niche blur when BOTH weak domain AND shaken
    if (isWeakDomain && opts.mood === "shaken") {
      maskRatio = 0.15;
      pForget = 0.35;
    }
  }

  if (maskRatio <= 0 || pForget <= 0) {
    return { perceivedText: clean, maskedCount: 0, isWeakDomain, isStrongDomain };
  }

  const rng = makeSeededRng(`${opts.seedKey ?? `s${opts.seatId ?? 0}`}|${clean}`);
  const candidateRe =
    /(?<!^)(?<=\s)(?:\b(?:1\d{3}|20\d{2})\b|\p{Lu}\p{Ll}+(?:\s+\p{Lu}\p{Ll}+)+|\b[A-Z]{2,5}\b|\b[a-zA-Z]{2,}-[a-zA-Z0-9]{2,}\b)/gu;

  const matches: Array<{ start: number; end: number }> = [];
  let m: RegExpExecArray | null;
  while ((m = candidateRe.exec(clean)) !== null) {
    matches.push({ start: m.index, end: m.index + m[0].length });
  }

  if (matches.length === 0) {
    return { perceivedText: clean, maskedCount: 0, isWeakDomain, isStrongDomain };
  }

  const maxMaskCount = Math.max(1, Math.min(3, Math.ceil(matches.length * maskRatio)));
  const chosen: Array<{ start: number; end: number }> = [];
  for (const span of matches) {
    if (chosen.length >= maxMaskCount) break;
    if (rng() < pForget) {
      chosen.push(span);
    }
  }

  if (chosen.length === 0) {
    return { perceivedText: clean, maskedCount: 0, isWeakDomain, isStrongDomain };
  }

  let out = "";
  let cursor = 0;
  for (const span of chosen) {
    out += clean.slice(cursor, span.start) + "[...]";
    cursor = span.end;
  }
  out += clean.slice(cursor);

  return {
    perceivedText: out.replace(/\s+/g, " ").trim(),
    maskedCount: chosen.length,
    isWeakDomain,
    isStrongDomain,
  };
}

/**
 * Legacy wrapper preserved for backward compatibility with existing callers/tests.
 */
export function degradeQuestionForBot(
  questionText: string,
  botLevel: number,
  seedKey: string = "bot"
): { degradedText: string; maskedCount: number } {
  const res = buildBotMemoryPerception({
    questionText,
    botLevel,
    tier: botLevel < 0.45 ? "tap_su" : botLevel < 0.68 ? "tuan" : "thang",
    seedKey,
  });
  return { degradedText: res.perceivedText, maskedCount: res.maskedCount };
}

/**
 * Algorithm 1b: VCNV Historical Memory Window.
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
 * Algorithms 2 & 3: Model Routing, Emotion-Reactive Temperature & JSON-Safe Reasoning Budget.
 * - `nervous` / `shaken`: +0.30 temperature, reduced thinkingBudget
 * - `clutch`: -0.10 temperature (min 0.20), full thinkingBudget & selfVerify for strong tiers
 * - `isSkimmingRush`: +0.15 temperature, thinkingBudget = 0 (fast intuitive scan)
 */
export function resolveBotLlmTiering(
  botLevel: number,
  complexity: QuestionDifficultyTier = "medium",
  extra?: { tier?: string; mood?: string; isSkimmingRush?: boolean; round?: string }
): BotLlmTieringConfig {
  const L = Math.max(0.1, Math.min(1.0, Number.isFinite(botLevel) ? botLevel : 0.55));
  const isTilted = extra?.mood === "nervous" || extra?.mood === "shaken";
  const isClutch = extra?.mood === "clutch";
  const moodTempDelta = isTilted ? 0.3 : isClutch ? -0.1 : 0;
  const skimTempDelta = extra?.isSkimmingRush ? 0.15 : 0;
  const temperature = Number(
    Math.max(0.2, Math.min(1.45, 0.2 + (1 - L) * 1.1 + moodTempDelta + skimTempDelta)).toFixed(2)
  );
  const topP = Number(Math.max(0.8, Math.min(0.98, 0.82 + (1 - L) * 0.16)).toFixed(2));

  const isWeak = L < 0.45 || extra?.tier === "tap_su";
  const isStrong = L >= 0.8 || extra?.tier === "chung_ket_nam";
  const isComplex = complexity === "hard" || complexity === "extreme";
  const isKhoiDongFast = extra?.round === "khoiDong";
  const selfVerify =
    (extra?.tier === "chung_ket_nam" || L >= 0.9) && !extra?.isSkimmingRush && !isKhoiDongFast;

  const model =
    isWeak || (isKhoiDongFast && !isComplex && !isStrong)
      ? "gemini-2.5-flash-lite"
      : "gemini-2.5-flash";
  const fallbackModel = "gemini-2.5-flash";
  const allowThoughtScratchpad =
    (isStrong || (!isWeak && isComplex)) && !extra?.isSkimmingRush && !isKhoiDongFast;
  const baseThinkingBudget = isKhoiDongFast ? 0 : isWeak ? 0 : isStrong ? 128 : 48;
  const thinkingBudget =
    extra?.isSkimmingRush || isKhoiDongFast
      ? 0
      : isTilted
      ? Math.floor(baseThinkingBudget * 0.5)
      : baseThinkingBudget;
  const maxOutputTokens =
    isKhoiDongFast ? 130 : isWeak || extra?.isSkimmingRush ? 120 : isStrong ? 280 : 195;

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
 * Builds the authentic Vietnamese high-school Olympia contestant persona instruction
 * injected into the blind LLM prompt (never leaks any answer key).
 */
export function buildSeatSystemInstruction(opts: {
  seatId: number;
  tier: string;
  playstyle: string;
  knowledge: number;
  mood: string;
  isWeakDomain: boolean;
  isStrongDomain: boolean;
  isSkimmingRush?: boolean;
}): string {
  const academic = getSeatAcademicProfile(opts.seatId, opts.playstyle);
  const moodLine =
    opts.mood === "shaken" || opts.mood === "nervous"
      ? "Tâm lý hiện tại đang CĂNG THẲNG/CÓNG sau khi vừa mất điểm — trí nhớ ngắn hạn dễ hụt, nếu không chắc chắn hãy thẳng thắn đặt candidateAnswer: null và shouldPass: true."
      : opts.mood === "hyped"
      ? "Tâm lý hiện tại đang HƯNG PHẤN — phản xạ nhanh, tự tin chốt phương án đầu tiên nảy ra trong đầu."
      : opts.mood === "clutch"
      ? "Tâm lý đang BẢN LĨNH (CLUTCH) — tập trung tối đa, suy luận kỹ và chắc chắn."
      : "Tâm lý đang BÌNH TĨNH, cân nhắc vừa phải.";
  const domainLine = opts.isWeakDomain
    ? "LƯU Ý: Câu hỏi này thuộc MẢNG SỞ ĐOẢN của bạn — bạn không học sâu mảng này; nếu dữ kiện bị mờ `[...]` hoặc kiến thức quá ngách, ĐỪNG cố đoán trúng như bách khoa toàn thư, hãy trả candidateAnswer: null (shouldPass: true) hoặc nêu nhầm lẫn hợp lý của học sinh THPT."
    : opts.isStrongDomain
    ? "Câu hỏi này thuộc MẢNG SỞ TRƯỜNG của bạn — bạn có nền tảng tốt ở mảng này."
    : "Câu hỏi thuộc mảng kiến thức phổ thông trung bình của bạn.";
  const skimLine = opts.isSkimmingRush
    ? "Bạn đang ĐỌC LƯỚT RẤT NHANH dưới áp lực đồng hồ 60 giây — dễ bỏ sót từ phủ định/điều kiện phụ (như 'không phải', 'ngoại trừ', đơn vị) và chốt theo liên tưởng đầu tiên."
    : "";

  return [
    `Bạn đóng vai thí sinh THPT số ${opts.seatId + 1} (hạng ${opts.tier}, kiến thức ${opts.knowledge}/100, ${academic.majorLabel}).`,
    academic.personaSummary,
    "Hãy tư duy logic đa tầng (phân tích từ khóa, liên hệ kiến thức nền, loại trừ phương án vô lý) để tự đi tới phương án bạn CHO LÀ ĐÚNG thay vì chỉ trả lời thuộc lòng.",
    moodLine,
    domainLine,
    skimLine,
  ]
    .filter(Boolean)
    .join(" ");
}

/**
 * Detects open-ended / explanation questions (especially in Về Đích) where a real contestant
 * naturally answers in 1–2 concise Vietnamese sentences rather than a rigid 1–6 word phrase.
 */
const OPEN_ENDED_EXPLANATION_RE =
  /(?:tại\s+sao|vì\s+sao|giải\s+thích|hãy\s+nêu|cơ\s+chế\s+nào|nguyên\s+nhân|mục\s+đích\s+là\s+gì|ý\s+nghĩa\s+của|vai\s+trò\s+của|bằng\s+cách\s+nào|làm\s+thế\s+nào|hiện\s+tượng\s+gì\s+xảy\s+ra)/iu;

export function isOpenEndedExplanationQuestion(
  questionText: string,
  round?: string | null
): boolean {
  const clean = String(questionText ?? "").trim();
  if (!clean) return false;
  if (round === "vcnv") return false;
  return OPEN_ENDED_EXPLANATION_RE.test(clean);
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
