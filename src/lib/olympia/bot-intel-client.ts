import {
  classifyQuestionDomain,
  classifyQuestionEntityType,
  estimateQuestionDifficulty,
  generateBlindContestantGuess,
  isCandidateCompatibleWithEntity,
  type BotMood,
  type BotPersonaProfile,
  type BotPlaystyleId,
  type BotTierId,
  type OlympiaRoundKey,
  type QuestionDifficultyTier,
  type QuestionEntityType,
} from "./bot-engine";
import { cleanVcnvWord, normalizeAnswer } from "./engine";

export const FORBIDDEN_SECRET_KEYS = [
  "correctAnswer",
  "correct_answer",
  "answer",
  "a",
  "acceptedAnswers",
  "accepted_answers",
  "answerKey",
  "answer_key",
  "expectedAnswer",
  "expected_answer",
  "officialAnswer",
  "official_answer",
  "rowAnswer",
  "row_answer",
  "centerAnswer",
  "center_answer",
  "dapAn",
  "dap_an",
  "solution",
  "keyword",
  "explanation",
] as const;

const FORBIDDEN_SECRET_SET = new Set<string>(FORBIDDEN_SECRET_KEYS);
const FORBIDDEN_SECRET_CANONICAL = new Set<string>([
  "correctanswer",
  "acceptedanswers",
  "answerkey",
  "expectedanswer",
  "officialanswer",
  "rowanswer",
  "centeranswer",
  "dapan",
  "answer",
  "solution",
  "keyword",
  "explanation",
]);

export function hasForbiddenSecretKeys(value: unknown, maxDepth = 6): boolean {
  const visited = new WeakSet<object>();
  const walk = (cur: unknown, depth: number): boolean => {
    if (depth > maxDepth || cur === null || typeof cur !== "object") return false;
    if (visited.has(cur)) return false;
    visited.add(cur);

    if (Array.isArray(cur)) {
      for (const item of cur) {
        if (walk(item, depth + 1)) return true;
      }
      return false;
    }

    const obj = cur as Record<string, unknown>;
    for (const key of Object.keys(obj)) {
      if (obj[key] === undefined) continue;
      if (FORBIDDEN_SECRET_SET.has(key)) return true;
      const canonical = key.toLowerCase().replace(/_/g, "");
      if (FORBIDDEN_SECRET_CANONICAL.has(canonical)) return true;
      if (walk(obj[key], depth + 1)) return true;
    }
    return false;
  };
  return walk(value, 0);
}

export interface CachedBotIntel {
  tier: QuestionDifficultyTier;
  wrongGuesses: string[];
  banterHook?: { ask: string; topicNoun: string } | null;
  entityType?: QuestionEntityType;
  candidateAnswer?: string | null;
  confidence?: number;
  shouldPass?: boolean;
}

export interface BlindBotIntelRequest {
  questionText: string;
  visibleSubject?: string | null;
  subject?: string | null;
  round?: OlympiaRoundKey | string;
  points?: number;
  vcnvTargetLength?: number | null;
  entityType?: QuestionEntityType;
  seatId?: number;
  persona?: Partial<BotPersonaProfile>;
  tier?: BotTierId;
  playstyle?: BotPlaystyleId | string;
  knowledge?: number;
  boldness?: number;
  composure?: number;
  mood?: BotMood;
  domain?: string;
  isSkimmingRush?: boolean;
  forbiddenAnswers?: string[];
  forbiddenGuesses?: string[];
  priorRoundEntities?: Array<{ text: string; entityType: QuestionEntityType }>;
  /** Strictly blind media & progressive visual clue fields (zero secret answers) */
  mediaUrl?: string | null;
  mediaKind?: "image" | "audio" | "video" | null;
  inlineMediaDataUrl?: string | null;
  visualClueTexts?: string[];
  clueCheckpoint?: "mid" | "late" | "full";
}

export interface BlindBotIntelResult {
  entityType: QuestionEntityType;
  candidateAnswer: string | null;
  wrongGuesses: string[];
  confidence: number;
  shouldPass: boolean;
  tier: QuestionDifficultyTier;
  banterHook?: { ask: string; topicNoun: string } | null;
  source: "gemini" | "cache" | "local_fallback";
  fallback?: boolean;
  reason?: string;
}

export interface ClientRuntimeOptions {
  fetchImpl?: typeof fetch;
  apiBaseUrl?: string;
  bypassWindowCheck?: boolean;
  useBatchEndpoint?: boolean;
}

interface AnalystCacheEntry {
  tier: QuestionDifficultyTier;
  entityType?: QuestionEntityType;
  banterHook?: { ask: string; topicNoun: string } | null;
}

const VALID_TIERS = new Set<QuestionDifficultyTier>([
  "trivial",
  "easy",
  "medium",
  "hard",
  "extreme",
]);

const VALID_ENTITY_TYPES = new Set<QuestionEntityType>([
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
]);

const VALID_TIERS_BOT = new Set<BotTierId>([
  "tap_su",
  "tuan",
  "thang",
  "quy",
  "chung_ket_nam",
]);

const VALID_PLAYSTYLES = new Set<BotPlaystyleId>([
  "toc_do",
  "cau_kho",
  "truc_quan",
  "but_pha",
  "toan_dien",
]);

const VALID_MOODS = new Set<BotMood>(["calm", "hyped", "nervous", "clutch"]);

const EXCUSE_PHRASE_RE =
  /^(?:(?:em|tôi|mình)\s+)?(?:không biết|chưa rõ|chưa biết|bỏ qua|câu này.*bỏ qua|xin bỏ qua|chịu|quên|không nhớ|không chắc|chưa nhớ|nhường)/i;

// Stream 1: Host / Question Analyst cache (difficulty tier & banterHook only — never contestant guesses)
const analystCache = new Map<string, AnalystCacheEntry>();
// Stream 2: Independent per-seat + playstyle contestant distractor cache (legacy view)
const seatDistractorCache = new Map<string, string[]>();
// Stream 3: Full per-podium blind reasoning cache keyed by full persona/mood/entity/forbidden digest
const seatBlindIntelCache = new Map<string, BlindBotIntelResult>();
const seatLatestCacheRef = new Map<string, BlindBotIntelResult>();
const inflightRequests = new Map<string, Promise<void>>();
const inflightSeatRequests = new Map<string, Promise<BlindBotIntelResult>>();
const batchInflight = new Set<string>();
let geminiUnavailableOnServer = false;

export function isBotLlmUnavailable(): boolean {
  return geminiUnavailableOnServer;
}

export function resetBotIntelClientForTest(): void {
  analystCache.clear();
  seatDistractorCache.clear();
  seatBlindIntelCache.clear();
  seatLatestCacheRef.clear();
  inflightRequests.clear();
  inflightSeatRequests.clear();
  batchInflight.clear();
  geminiUnavailableOnServer = false;
}

function clampNum(v: unknown, fallback: number, min = 0, max = 100): number {
  const n = typeof v === "number" && Number.isFinite(v) ? v : fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

/**
 * Strictly strips any unknown/secret fields and returns a pure Answer-Blind request object.
 */
export function sanitizeBlindBotIntelPayload(raw: unknown): BlindBotIntelRequest {
  const src =
    raw && typeof raw === "object" && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : {};

  const questionText = String(src.questionText ?? "").trim();
  const visibleSubject =
    typeof src.visibleSubject === "string" && src.visibleSubject.trim()
      ? src.visibleSubject.trim()
      : typeof src.subject === "string" && src.subject.trim()
      ? src.subject.trim()
      : undefined;
  const round = typeof src.round === "string" && src.round.trim() ? src.round.trim() : undefined;
  const points =
    typeof src.points === "number" && Number.isFinite(src.points) ? src.points : undefined;
  const vcnvTargetLength =
    typeof src.vcnvTargetLength === "number" && Number.isFinite(src.vcnvTargetLength)
      ? src.vcnvTargetLength
      : undefined;
  const entityType = VALID_ENTITY_TYPES.has(src.entityType as QuestionEntityType)
    ? (src.entityType as QuestionEntityType)
    : undefined;
  const seatId =
    typeof src.seatId === "number" && Number.isFinite(src.seatId)
      ? Math.max(0, Math.floor(src.seatId))
      : undefined;

  const rawPersona =
    src.persona && typeof src.persona === "object" && !Array.isArray(src.persona)
      ? (src.persona as Record<string, unknown>)
      : undefined;

  const tierRaw = rawPersona?.tier ?? src.tier;
  const tier: BotTierId | undefined = VALID_TIERS_BOT.has(tierRaw as BotTierId)
    ? (tierRaw as BotTierId)
    : undefined;
  const styleRaw = rawPersona?.playstyle ?? src.playstyle;
  const playstyle: BotPlaystyleId | string | undefined =
    typeof styleRaw === "string" && styleRaw.trim() ? styleRaw.trim() : undefined;
  const secStyleRaw = rawPersona?.secondaryPlaystyle;
  const secondaryPlaystyle: BotPlaystyleId | undefined = VALID_PLAYSTYLES.has(
    secStyleRaw as BotPlaystyleId
  )
    ? (secStyleRaw as BotPlaystyleId)
    : undefined;

  const knowledge =
    typeof rawPersona?.knowledge === "number" || typeof src.knowledge === "number"
      ? clampNum(rawPersona?.knowledge ?? src.knowledge, 55)
      : undefined;
  const boldness =
    typeof rawPersona?.boldness === "number" || typeof src.boldness === "number"
      ? clampNum(rawPersona?.boldness ?? src.boldness, 45)
      : undefined;
  const composure =
    typeof rawPersona?.composure === "number" || typeof src.composure === "number"
      ? clampNum(rawPersona?.composure ?? src.composure, 52)
      : undefined;

  const persona: Partial<BotPersonaProfile> | undefined =
    rawPersona || tier || playstyle || knowledge !== undefined || boldness !== undefined || composure !== undefined
      ? {
          ...(tier ? { tier } : {}),
          ...(VALID_PLAYSTYLES.has(playstyle as BotPlaystyleId)
            ? { playstyle: playstyle as BotPlaystyleId }
            : {}),
          ...(secondaryPlaystyle ? { secondaryPlaystyle } : {}),
          ...(knowledge !== undefined ? { knowledge } : {}),
          ...(boldness !== undefined ? { boldness } : {}),
          ...(composure !== undefined ? { composure } : {}),
        }
      : undefined;

  const mood: BotMood | undefined = VALID_MOODS.has(src.mood as BotMood)
    ? (src.mood as BotMood)
    : undefined;
  const domain =
    typeof src.domain === "string" && src.domain.trim() ? src.domain.trim().slice(0, 32) : undefined;
  const isSkimmingRush = typeof src.isSkimmingRush === "boolean" ? src.isSkimmingRush : undefined;

  const cleanStrList = (arr: unknown, maxLen = 120, maxItems = 16): string[] | undefined => {
    if (!Array.isArray(arr)) return undefined;
    const cleaned = arr
      .map((x) => String(x ?? "").trim())
      .filter((s) => s.length > 0 && s.length <= maxLen)
      .slice(0, maxItems);
    return cleaned.length > 0 ? cleaned : undefined;
  };

  const forbiddenAnswers = cleanStrList(src.forbiddenAnswers);
  const forbiddenGuesses = cleanStrList(src.forbiddenGuesses);
  const visualClueTexts = cleanStrList(src.visualClueTexts, 260, 18);
  const mediaUrl =
    typeof src.mediaUrl === "string" && src.mediaUrl.trim() && src.mediaUrl.trim().length <= 512
      ? src.mediaUrl.trim()
      : undefined;
  const mediaKind =
    src.mediaKind === "image" || src.mediaKind === "audio" || src.mediaKind === "video"
      ? src.mediaKind
      : undefined;
  const inlineMediaDataUrl =
    typeof src.inlineMediaDataUrl === "string" &&
    src.inlineMediaDataUrl.startsWith("data:") &&
    src.inlineMediaDataUrl.length <= 2_000_000
      ? src.inlineMediaDataUrl
      : undefined;
  const clueCheckpoint =
    src.clueCheckpoint === "mid" || src.clueCheckpoint === "late" || src.clueCheckpoint === "full"
      ? src.clueCheckpoint
      : undefined;

  const priorRoundEntities = Array.isArray(src.priorRoundEntities)
    ? src.priorRoundEntities
        .map((e) => {
          if (!e || typeof e !== "object") return null;
          const rec = e as Record<string, unknown>;
          const text = String(rec.text ?? "").trim();
          const et = VALID_ENTITY_TYPES.has(rec.entityType as QuestionEntityType)
            ? (rec.entityType as QuestionEntityType)
            : null;
          if (!text || !et) return null;
          return { text: text.slice(0, 120), entityType: et };
        })
        .filter((e): e is { text: string; entityType: QuestionEntityType } => Boolean(e))
        .slice(0, 24)
    : undefined;

  const out: BlindBotIntelRequest = {
    questionText,
    ...(visibleSubject ? { visibleSubject, subject: visibleSubject } : {}),
    ...(round ? { round } : {}),
    ...(points !== undefined ? { points } : {}),
    ...(vcnvTargetLength !== undefined ? { vcnvTargetLength } : {}),
    ...(entityType ? { entityType } : {}),
    ...(seatId !== undefined ? { seatId } : {}),
    ...(persona ? { persona } : {}),
    ...(tier ? { tier } : {}),
    ...(playstyle ? { playstyle } : {}),
    ...(knowledge !== undefined ? { knowledge } : {}),
    ...(boldness !== undefined ? { boldness } : {}),
    ...(composure !== undefined ? { composure } : {}),
    ...(mood ? { mood } : {}),
    ...(domain ? { domain } : {}),
    ...(isSkimmingRush !== undefined ? { isSkimmingRush } : {}),
    ...(forbiddenAnswers ? { forbiddenAnswers } : {}),
    ...(forbiddenGuesses ? { forbiddenGuesses } : {}),
    ...(priorRoundEntities && priorRoundEntities.length > 0 ? { priorRoundEntities } : {}),
    ...(mediaUrl ? { mediaUrl } : {}),
    ...(mediaKind ? { mediaKind } : {}),
    ...(inlineMediaDataUrl ? { inlineMediaDataUrl } : {}),
    ...(visualClueTexts ? { visualClueTexts } : {}),
    ...(clueCheckpoint ? { clueCheckpoint } : {}),
  };
  return out;
}

function buildIntelKey(questionText: string, round?: string, points?: number): string {
  const q = questionText.trim().toLowerCase().replace(/\s+/g, " ");
  return `${round ?? ""}:${points ?? ""}:${q}`;
}

function buildLegacySeatKey(
  questionText: string,
  round?: string,
  points?: number,
  seatId?: number,
  playstyle?: string,
  tier?: BotTierId
): string {
  const seatTag = typeof seatId === "number" ? `s${seatId}` : "anon";
  const tierTag = tier ?? "any";
  const styleTag = playstyle || "toan_dien";
  return `${seatTag}:${tierTag}:${styleTag}:${buildIntelKey(questionText, round, points)}`;
}

function fnv1aDigest(input: string): string {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

export function buildSeatIntelCacheKey(req: BlindBotIntelRequest): string {
  const seatTag = typeof req.seatId === "number" ? `s${req.seatId}` : "anon";
  const tierTag = req.persona?.tier ?? req.tier ?? "tuan";
  const styleTag = req.persona?.playstyle ?? req.playstyle ?? "toan_dien";
  const kTag = req.persona?.knowledge ?? req.knowledge ?? 55;
  const bTag = req.persona?.boldness ?? req.boldness ?? 45;
  const cTag = req.persona?.composure ?? req.composure ?? 52;
  const moodTag = req.mood ?? "calm";
  const subj = req.visibleSubject ?? req.subject ?? undefined;
  const entityTag =
    req.entityType ?? classifyQuestionEntityType(req.questionText, subj);
  const lenTag =
    typeof req.vcnvTargetLength === "number" && req.vcnvTargetLength > 0
      ? String(req.vcnvTargetLength)
      : "";
  const forbiddenCombined = Array.from(
    new Set(
      [...(req.forbiddenAnswers ?? []), ...(req.forbiddenGuesses ?? [])]
        .map((x) => normalizeAnswer(x))
        .filter(Boolean)
    )
  ).sort();
  const forbiddenDigest =
    forbiddenCombined.length > 0 ? fnv1aDigest(forbiddenCombined.join("|")) : "0";
  const mediaSigParts = [
    req.clueCheckpoint ?? "full",
    req.mediaUrl ?? "",
    req.inlineMediaDataUrl ? `in${req.inlineMediaDataUrl.length}:${req.inlineMediaDataUrl.slice(-24)}` : "",
    ...(req.visualClueTexts ?? []),
  ].filter(Boolean);
  const mediaDigest = mediaSigParts.length > 0 ? fnv1aDigest(mediaSigParts.join("|")) : "0";
  return `${seatTag}:${tierTag}:${styleTag}:k${kTag}:b${bTag}:c${cTag}:${moodTag}:${entityTag}:L${lenTag}:F${forbiddenDigest}:M${mediaDigest}:${buildIntelKey(
    req.questionText,
    req.round,
    req.points
  )}`;
}

function buildLocalBlindFallback(
  req: BlindBotIntelRequest,
  resolvedEntityType: QuestionEntityType,
  reason: string
): BlindBotIntelResult {
  const q = req.questionText.trim();
  const subj = req.visibleSubject ?? req.subject ?? undefined;
  const round = (req.round as OlympiaRoundKey | undefined) ?? "khoiDong";
  const diff = estimateQuestionDifficulty({
    questionText: q,
    round,
    points: req.points,
  });
  const knowledge = req.persona?.knowledge ?? req.knowledge ?? 55;
  const forbidden = [...(req.forbiddenAnswers ?? []), ...(req.forbiddenGuesses ?? [])];

  if (!q) {
    return {
      entityType: resolvedEntityType,
      candidateAnswer: null,
      wrongGuesses: [],
      confidence: 0,
      shouldPass: true,
      tier: diff.tier,
      source: "local_fallback",
      fallback: true,
      reason,
    };
  }

  const domain = classifyQuestionDomain(subj, q);
  const mode: "vcnv" | "tangToc" | "oral" =
    round === "vcnv" ? "vcnv" : round === "tangToc" ? "tangToc" : "oral";
  const guess = generateBlindContestantGuess({
    domain,
    mode,
    questionText: q,
    visibleSubject: subj,
    entityType: resolvedEntityType,
    vcnvTargetLength: req.vcnvTargetLength ?? undefined,
    priorRoundEntities: req.priorRoundEntities,
    difficultyTier: diff.tier,
    forbiddenAnswers: forbidden,
    allowSkip: true,
    forceConcreteGuess: false,
  });

  const cleanGuess = guess.trim();
  const isExcuse = !cleanGuess || EXCUSE_PHRASE_RE.test(cleanGuess);
  const compatible =
    !isExcuse && isCandidateCompatibleWithEntity(resolvedEntityType, cleanGuess);
  const isUncertainHard =
    (diff.tier === "hard" || diff.tier === "extreme") && knowledge < 78;

  if (!compatible || isUncertainHard) {
    return {
      entityType: resolvedEntityType,
      candidateAnswer: null,
      wrongGuesses: [],
      confidence: 0.2,
      shouldPass: true,
      tier: diff.tier,
      source: "local_fallback",
      fallback: true,
      reason,
    };
  }

  const confidence =
    diff.tier === "trivial"
      ? 0.78
      : diff.tier === "easy"
      ? 0.65
      : 0.48;
  return {
    entityType: resolvedEntityType,
    candidateAnswer: cleanGuess,
    wrongGuesses: [cleanGuess],
    confidence,
    shouldPass: false,
    tier: diff.tier,
    source: "local_fallback",
    fallback: true,
    reason,
  };
}

function storeSeatIntelInCaches(req: BlindBotIntelRequest, result: BlindBotIntelResult): void {
  const q = req.questionText.trim();
  if (!q) return;
  const aKey = buildIntelKey(q, req.round, req.points);
  if (!analystCache.has(aKey)) {
    if (analystCache.size >= 300) {
      const oldest = analystCache.keys().next().value;
      if (oldest !== undefined) analystCache.delete(oldest);
    }
    analystCache.set(aKey, {
      tier: result.tier,
      entityType: result.entityType,
      banterHook: result.banterHook ?? null,
    });
  }

  const fullKey = buildSeatIntelCacheKey({ ...req, entityType: result.entityType });
  if (seatBlindIntelCache.size >= 500) {
    const oldest = seatBlindIntelCache.keys().next().value;
    if (oldest !== undefined) seatBlindIntelCache.delete(oldest);
  }
  seatBlindIntelCache.set(fullKey, result);

  if (typeof req.seatId === "number") {
    const tierTag = req.persona?.tier ?? req.tier;
    const styleTag = (req.persona?.playstyle ?? req.playstyle) || "toan_dien";
    const legacyTierKey = buildLegacySeatKey(q, req.round, req.points, req.seatId, styleTag, tierTag);
    const legacyAnyKey = buildLegacySeatKey(q, req.round, req.points, req.seatId, styleTag, undefined);
    for (const lk of [legacyTierKey, legacyAnyKey]) {
      if (seatDistractorCache.size >= 400) {
        const oldest = seatDistractorCache.keys().next().value;
        if (oldest !== undefined) seatDistractorCache.delete(oldest);
      }
      seatDistractorCache.set(lk, result.wrongGuesses);
      if (seatLatestCacheRef.size >= 400) {
        const oldest = seatLatestCacheRef.keys().next().value;
        if (oldest !== undefined) seatLatestCacheRef.delete(oldest);
      }
      seatLatestCacheRef.set(lk, result);
    }
  }
}

function validateRemoteBlindPayload(
  raw: Record<string, unknown>,
  req: BlindBotIntelRequest,
  fallbackEntityType: QuestionEntityType
): BlindBotIntelResult | null {
  const tier: QuestionDifficultyTier = VALID_TIERS.has(raw.tier as QuestionDifficultyTier)
    ? (raw.tier as QuestionDifficultyTier)
    : "medium";
  const entityType: QuestionEntityType = VALID_ENTITY_TYPES.has(raw.entityType as QuestionEntityType)
    ? (raw.entityType as QuestionEntityType)
    : fallbackEntityType;

  const forbiddenNorm = new Set(
    [...(req.forbiddenAnswers ?? []), ...(req.forbiddenGuesses ?? [])]
      .map((x) => normalizeAnswer(x))
      .filter(Boolean)
  );
  const mismatchedPriorNorm = new Set(
    (req.priorRoundEntities ?? [])
      .filter((e) => e && e.entityType !== entityType)
      .map((e) => normalizeAnswer(e.text))
      .filter(Boolean)
  );

  const isCleanCandidate = (cand: string): boolean => {
    if (!cand || cand.length > 60) return false;
    if (EXCUSE_PHRASE_RE.test(cand)) return false;
    const norm = normalizeAnswer(cand);
    if (!norm || forbiddenNorm.has(norm) || mismatchedPriorNorm.has(norm)) return false;
    if (
      req.round === "vcnv" &&
      typeof req.vcnvTargetLength === "number" &&
      req.vcnvTargetLength > 0
    ) {
      const diffLen = Math.abs(cleanVcnvWord(cand).length - req.vcnvTargetLength);
      if (diffLen > 2) return false;
    }
    return isCandidateCompatibleWithEntity(entityType, cand);
  };

  let candidateAnswer: string | null =
    typeof raw.candidateAnswer === "string" && raw.candidateAnswer.trim()
      ? raw.candidateAnswer.trim()
      : null;

  let shouldPass = Boolean(raw.shouldPass);
  if (candidateAnswer && !isCleanCandidate(candidateAnswer)) {
    candidateAnswer = null;
    shouldPass = true;
  }
  if (!candidateAnswer && raw.shouldPass === undefined) {
    shouldPass = true;
  }

  const wrongGuesses = Array.isArray(raw.wrongGuesses)
    ? raw.wrongGuesses
        .map((x) => String(x ?? "").trim())
        .filter((x) => isCleanCandidate(x))
        .slice(0, 4)
    : [];

  let confidence =
    typeof raw.confidence === "number" && Number.isFinite(raw.confidence)
      ? Math.max(0, Math.min(1, raw.confidence))
      : candidateAnswer
      ? 0.65
      : 0.2;
  if (shouldPass && !candidateAnswer) {
    confidence = Math.min(confidence, 0.35);
  }

  return {
    entityType,
    candidateAnswer,
    wrongGuesses,
    confidence,
    shouldPass,
    tier,
    source: raw.source === "cache" ? "cache" : "gemini",
  };
}

/**
 * Synchronously reads cached Host Analyst intel (`tier`, `banterHook`) plus ONLY
 * this contestant seat's independent `wrongGuesses` / blind candidate if prefetched (0ms).
 * Never shares one AI wrong-guess list across multiple contestants.
 */
export function getCachedBotIntel(
  questionText?: string | null,
  round?: string,
  points?: number,
  seatId?: number,
  playstyle?: string,
  tier?: BotTierId
): CachedBotIntel | null {
  const q = String(questionText ?? "").trim();
  if (!q) return null;
  const analyst = analystCache.get(buildIntelKey(q, round, points));
  const seatRef =
    typeof seatId === "number"
      ? seatLatestCacheRef.get(buildLegacySeatKey(q, round, points, seatId, playstyle, tier)) ??
        (tier
          ? undefined
          : seatLatestCacheRef.get(buildLegacySeatKey(q, round, points, seatId, playstyle, undefined)))
      : undefined;
  const seatGuesses =
    seatRef?.wrongGuesses ??
    (typeof seatId === "number"
      ? seatDistractorCache.get(buildLegacySeatKey(q, round, points, seatId, playstyle, tier)) ??
        (tier
          ? undefined
          : seatDistractorCache.get(buildLegacySeatKey(q, round, points, seatId, playstyle, undefined))) ??
        []
      : []);
  if (!analyst && !seatRef && seatGuesses.length === 0) return null;
  return {
    tier: seatRef?.tier ?? analyst?.tier ?? "medium",
    wrongGuesses: seatGuesses,
    banterHook: analyst?.banterHook ?? null,
    entityType: seatRef?.entityType ?? analyst?.entityType,
    candidateAnswer: seatRef?.candidateAnswer,
    confidence: seatRef?.confidence,
    shouldPass: seatRef?.shouldPass,
  };
}

/**
 * Awaitable per-podium blind contestant AI request with strict answer-blind sanitization,
 * per-seat persona cache differentiation, inflight deduplication, and deterministic offline fallback.
 */
export async function fetchBotIntelForSeat(
  req: BlindBotIntelRequest,
  runtimeOpts?: ClientRuntimeOptions
): Promise<BlindBotIntelResult> {
  const sanitized = sanitizeBlindBotIntelPayload(req);
  const subj = sanitized.visibleSubject ?? sanitized.subject ?? undefined;
  const resolvedEntityType =
    sanitized.entityType ?? classifyQuestionEntityType(sanitized.questionText, subj);
  const normalizedReq: BlindBotIntelRequest = {
    ...sanitized,
    entityType: resolvedEntityType,
  };

  if (!normalizedReq.questionText) {
    return buildLocalBlindFallback(normalizedReq, resolvedEntityType, "empty_question");
  }

  const sKey = buildSeatIntelCacheKey(normalizedReq);
  const cached = seatBlindIntelCache.get(sKey);
  if (cached) {
    return { ...cached, source: "cache" };
  }

  const existingInflight = inflightSeatRequests.get(sKey);
  if (existingInflight) {
    return existingInflight;
  }

  const canFetch =
    (typeof window !== "undefined" ||
      Boolean(runtimeOpts?.bypassWindowCheck) ||
      Boolean(runtimeOpts?.fetchImpl)) &&
    !geminiUnavailableOnServer;

  if (!canFetch) {
    return buildLocalBlindFallback(
      normalizedReq,
      resolvedEntityType,
      geminiUnavailableOnServer ? "no_api_key" : "offline"
    );
  }

  const fetchFn = runtimeOpts?.fetchImpl ?? fetch;
  const baseUrl = (runtimeOpts?.apiBaseUrl ?? "").replace(/\/$/, "");
  const endpoint = `${baseUrl}/api/olympia/bot-intel`;

  const task = fetchFn(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(normalizedReq),
  })
    .then(async (res): Promise<BlindBotIntelResult> => {
      if (!res.ok) {
        return buildLocalBlindFallback(normalizedReq, resolvedEntityType, `http_${res.status}`);
      }
      const data = (await res.json()) as Record<string, unknown>;
      if (data?.fallback) {
        if (data.reason === "no_api_key") {
          geminiUnavailableOnServer = true;
        }
        return buildLocalBlindFallback(
          normalizedReq,
          resolvedEntityType,
          String(data.reason ?? "server_fallback")
        );
      }
      const validated = validateRemoteBlindPayload(data, normalizedReq, resolvedEntityType);
      if (!validated) {
        return buildLocalBlindFallback(normalizedReq, resolvedEntityType, "invalid_payload");
      }
      storeSeatIntelInCaches(normalizedReq, validated);
      return validated;
    })
    .catch((): BlindBotIntelResult => {
      return buildLocalBlindFallback(normalizedReq, resolvedEntityType, "network_error");
    })
    .finally(() => {
      inflightSeatRequests.delete(sKey);
    });

  inflightSeatRequests.set(sKey, task);
  return task;
}

/**
 * Runs independent per-podium blind AI fetches in parallel (or via `/api/olympia/bot-intel/batch` when requested).
 */
export async function fetchBotIntelBatchForSeats(
  requests: BlindBotIntelRequest[],
  runtimeOpts?: ClientRuntimeOptions
): Promise<Record<string, BlindBotIntelResult>> {
  const out: Record<string, BlindBotIntelResult> = {};
  if (!Array.isArray(requests) || requests.length === 0) return out;

  const sanitizedList = requests
    .map((r) => {
      const s = sanitizeBlindBotIntelPayload(r);
      const subj = s.visibleSubject ?? s.subject ?? undefined;
      const entityType = s.entityType ?? classifyQuestionEntityType(s.questionText, subj);
      return { ...s, entityType };
    })
    .filter((r) => r.questionText.length > 0);

  if (runtimeOpts?.useBatchEndpoint) {
    const canFetch =
      (typeof window !== "undefined" ||
        Boolean(runtimeOpts?.bypassWindowCheck) ||
        Boolean(runtimeOpts?.fetchImpl)) &&
      !geminiUnavailableOnServer;
    if (!canFetch) {
      for (const req of sanitizedList) {
        out[buildSeatIntelCacheKey(req)] = buildLocalBlindFallback(
          req,
          req.entityType ?? "general",
          geminiUnavailableOnServer ? "no_api_key" : "offline"
        );
      }
      return out;
    }

    const fetchFn = runtimeOpts?.fetchImpl ?? fetch;
    const baseUrl = (runtimeOpts?.apiBaseUrl ?? "").replace(/\/$/, "");
    try {
      const res = await fetchFn(`${baseUrl}/api/olympia/bot-intel/batch`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ requests: sanitizedList }),
      });
      if (res.ok) {
        const data = (await res.json()) as {
          fallback?: boolean;
          reason?: string;
          results?: Record<string, Record<string, unknown>>;
        };
        if (data?.fallback && data.reason === "no_api_key") {
          geminiUnavailableOnServer = true;
        }
        const results = data?.results ?? {};
        for (const req of sanitizedList) {
          const k = buildSeatIntelCacheKey(req);
          const rawEntry = results[k];
          const validated =
            rawEntry && !data?.fallback
              ? validateRemoteBlindPayload(rawEntry, req, req.entityType ?? "general")
              : null;
          if (validated) {
            storeSeatIntelInCaches(req, validated);
            out[k] = validated;
          } else {
            out[k] = buildLocalBlindFallback(
              req,
              req.entityType ?? "general",
              String(data?.reason ?? "batch_fallback")
            );
          }
        }
        return out;
      }
    } catch {
      // Fall through to deterministic blind fallback per seat
    }
    for (const req of sanitizedList) {
      out[buildSeatIntelCacheKey(req)] = buildLocalBlindFallback(
        req,
        req.entityType ?? "general",
        "network_error"
      );
    }
    return out;
  }

  await Promise.all(
    sanitizedList.map(async (req) => {
      const k = buildSeatIntelCacheKey(req);
      out[k] = await fetchBotIntelForSeat(req, runtimeOpts);
    })
  );
  return out;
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
  tier?: BotTierId;
  mood?: BotMood;
  entityType?: QuestionEntityType;
  vcnvTargetLength?: number | null;
  forbiddenGuesses?: string[];
  forbiddenAnswers?: string[];
}): void {
  if (typeof window === "undefined" || geminiUnavailableOnServer) return;
  const q = String(opts.questionText ?? "").trim();
  if (!q || q.length < 8) return;
  const req = sanitizeBlindBotIntelPayload({
    questionText: q,
    subject: opts.subject ?? undefined,
    round: opts.round,
    points: opts.points,
    seatId: opts.seatId,
    playstyle: opts.playstyle,
    tier: opts.tier,
    mood: opts.mood,
    entityType: opts.entityType,
    vcnvTargetLength: opts.vcnvTargetLength ?? undefined,
    forbiddenGuesses: opts.forbiddenGuesses,
    forbiddenAnswers: opts.forbiddenAnswers,
  });
  const aKey = buildIntelKey(q, req.round, req.points);
  const sKey = buildSeatIntelCacheKey(req);
  const cacheTargetKey = typeof req.seatId === "number" ? sKey : aKey;
  if (
    (typeof req.seatId === "number" ? seatBlindIntelCache.has(sKey) : analystCache.has(aKey)) ||
    inflightRequests.has(cacheTargetKey)
  ) {
    return;
  }

  const task = fetchBotIntelForSeat(req).then(() => undefined);
  inflightRequests.set(cacheTargetKey, task);
  void task.finally(() => {
    inflightRequests.delete(cacheTargetKey);
  });
}

/**
 * Batch-prefetches Host Question Analyst metadata (`tier`, `banterHook`, `entityType`) for up to 24 questions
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
            entityType?: QuestionEntityType;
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
          entityType: VALID_ENTITY_TYPES.has(entry.entityType as QuestionEntityType)
            ? entry.entityType
            : undefined,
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
