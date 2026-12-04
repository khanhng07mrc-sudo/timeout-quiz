import type { OlympiaState, RulesetId, O22Quarter } from "./types";
import { resolveEffectiveVeDichRules } from "./rulesets";
import { cleanVcnvWord, normalizeAnswer } from "./engine";

export type BotTierId = "tap_su" | "tuan" | "thang" | "quy" | "chung_ket_nam";

export type BotSubjectDomain =
  | "toan_tin"
  | "ly_hoa"
  | "sinh_dia"
  | "van_su"
  | "anh_nghe_thuat"
  | "hieu_biet_chung";

export type BotMood = "calm" | "hyped" | "nervous" | "clutch";

export interface OlympiaBotProfile {
  seatId: number;
  enabled: boolean;
  tier: BotTierId;
  /** 0..100 baseline knowledge accuracy */
  knowledge: number;
  /** 0..100 reaction & typing speed */
  speed: number;
  /** 0..100 boldness (early CNV bell, steals, 80/30 packages, Hope Star) */
  boldness: number;
  /** 0..100 stage composure (resistance to NSHV/CHP/streak pressure) */
  composure: number;
  /** 1-2 strong domains ("Tủ", +18% accuracy) */
  strongDomains: BotSubjectDomain[];
  /** 0-1 weak domain ("Lệch tủ", -22% accuracy) */
  weakDomain: BotSubjectDomain | null;
}

export interface BotMentalState {
  /** Positive = consecutive right answers, negative = consecutive misses */
  streak: number;
  recentMissCount: number;
  /** 0..1 instantaneous stage pressure */
  pressureLevel: number;
  mood: BotMood;
}

export interface BotTierPreset {
  id: BotTierId;
  label: string;
  shortLabel: string;
  badgeColor: string;
  knowledge: number;
  speed: number;
  boldness: number;
  composure: number;
  description: string;
}

export const BOT_TIER_PRESETS: Record<BotTierId, BotTierPreset> = {
  tap_su: {
    id: "tap_su",
    label: "Tập sự",
    shortLabel: "Tập sự",
    badgeColor: "text-slate-300 bg-slate-700/60 border-slate-500/40",
    knowledge: 35,
    speed: 32,
    boldness: 25,
    composure: 35,
    description: "Mới làm quen sân khấu, dễ hồi hộp và trả lời chậm.",
  },
  tuan: {
    id: "tuan",
    label: "Thí sinh Tuần",
    shortLabel: "Tuần",
    badgeColor: "text-sky-200 bg-sky-500/20 border-sky-400/40",
    knowledge: 55,
    speed: 50,
    boldness: 45,
    composure: 52,
    description: "Kiến thức nền khá, có tủ môn rõ rệt, thi đấu cân bằng.",
  },
  thang: {
    id: "thang",
    label: "Nhất Tháng",
    shortLabel: "Tháng",
    badgeColor: "text-emerald-200 bg-emerald-500/20 border-emerald-400/40",
    knowledge: 72,
    speed: 68,
    boldness: 62,
    composure: 70,
    description: "Phản xạ tốt, biết tăng tốc và chọn chiến thuật hợp lý.",
  },
  quy: {
    id: "quy",
    label: "Nhất Quý",
    shortLabel: "Quý",
    badgeColor: "text-violet-200 bg-violet-500/20 border-violet-400/40",
    knowledge: 84,
    speed: 82,
    boldness: 75,
    composure: 82,
    description: "Bản lĩnh vững, bấm chuông sắc bén, giải CNV sớm.",
  },
  chung_ket_nam: {
    id: "chung_ket_nam",
    label: "Chung kết Năm",
    shortLabel: "CKN",
    badgeColor: "text-amber-200 bg-amber-500/25 border-amber-400/50",
    knowledge: 93,
    speed: 92,
    boldness: 85,
    composure: 92,
    description: "Bản lĩnh thép, kiến thức sâu rộng, áp lực cực lớn.",
  },
};

export const BOT_TIER_ORDER: BotTierId[] = [
  "tap_su",
  "tuan",
  "thang",
  "quy",
  "chung_ket_nam",
];

export const BOT_DOMAIN_META: Record<
  BotSubjectDomain,
  { id: BotSubjectDomain; label: string; shortLabel: string; icon: string }
> = {
  toan_tin: { id: "toan_tin", label: "Toán – Tin học", shortLabel: "Toán–Tin", icon: "📐" },
  ly_hoa: { id: "ly_hoa", label: "Vật lý – Hóa học", shortLabel: "Lý–Hóa", icon: "⚗️" },
  sinh_dia: { id: "sinh_dia", label: "Sinh học – Địa lý", shortLabel: "Sinh–Địa", icon: "🌿" },
  van_su: { id: "van_su", label: "Văn học – Lịch sử", shortLabel: "Văn–Sử", icon: "📜" },
  anh_nghe_thuat: { id: "anh_nghe_thuat", label: "Tiếng Anh – Nghệ thuật", shortLabel: "Anh–NT", icon: "🎭" },
  hieu_biet_chung: { id: "hieu_biet_chung", label: "Thể thao – Hiểu biết chung", shortLabel: "HBC", icon: "🌐" },
};

export const BOT_DOMAIN_LIST: BotSubjectDomain[] = [
  "toan_tin",
  "ly_hoa",
  "sinh_dia",
  "van_su",
  "anh_nghe_thuat",
  "hieu_biet_chung",
];

export const BOT_MOOD_META: Record<
  BotMood,
  { label: string; icon: string; badgeClass: string }
> = {
  calm: {
    label: "Bình tĩnh",
    icon: "🧊",
    badgeClass: "bg-cyan-500/15 border-cyan-400/35 text-cyan-200",
  },
  hyped: {
    label: "Hưng phấn",
    icon: "🔥",
    badgeClass: "bg-amber-500/20 border-amber-400/45 text-amber-200",
  },
  nervous: {
    label: "Căng thẳng",
    icon: "😰",
    badgeClass: "bg-rose-500/20 border-rose-400/45 text-rose-200",
  },
  clutch: {
    label: "Bứt tốc",
    icon: "⚡",
    badgeClass: "bg-violet-500/25 border-violet-400/50 text-violet-200",
  },
};

const DEFAULT_SEAT_ARCHETYPES: Array<{
  tier: BotTierId;
  strong: BotSubjectDomain[];
  weak: BotSubjectDomain;
}> = [
  { tier: "tuan", strong: ["toan_tin", "ly_hoa"], weak: "van_su" },
  { tier: "thang", strong: ["van_su", "anh_nghe_thuat"], weak: "toan_tin" },
  { tier: "quy", strong: ["sinh_dia", "ly_hoa"], weak: "anh_nghe_thuat" },
  { tier: "chung_ket_nam", strong: ["toan_tin", "hieu_biet_chung"], weak: "van_su" },
  { tier: "tap_su", strong: ["hieu_biet_chung"], weak: "ly_hoa" },
  { tier: "tuan", strong: ["sinh_dia"], weak: "toan_tin" },
  { tier: "thang", strong: ["ly_hoa", "toan_tin"], weak: "sinh_dia" },
  { tier: "quy", strong: ["van_su", "hieu_biet_chung"], weak: "ly_hoa" },
];

export function createBotProfile(
  seatId: number,
  tier?: BotTierId,
  enabled = false
): OlympiaBotProfile {
  const arch = DEFAULT_SEAT_ARCHETYPES[seatId % DEFAULT_SEAT_ARCHETYPES.length];
  const resolvedTier = tier ?? arch.tier;
  const preset = BOT_TIER_PRESETS[resolvedTier];
  return {
    seatId,
    enabled,
    tier: resolvedTier,
    knowledge: preset.knowledge,
    speed: preset.speed,
    boldness: preset.boldness,
    composure: preset.composure,
    strongDomains: [...arch.strong],
    weakDomain: arch.weak,
  };
}

export function applyTierToProfile(
  profile: OlympiaBotProfile,
  tier: BotTierId
): OlympiaBotProfile {
  const preset = BOT_TIER_PRESETS[tier];
  return {
    ...profile,
    tier,
    knowledge: preset.knowledge,
    speed: preset.speed,
    boldness: preset.boldness,
    composure: preset.composure,
  };
}

export function createInitialMentalState(): BotMentalState {
  return {
    streak: 0,
    recentMissCount: 0,
    pressureLevel: 0.15,
    mood: "calm",
  };
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function stripAccentsLower(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "d")
    .toLowerCase();
}

function matchDomainFromText(raw: string): BotSubjectDomain | null {
  if (!raw.trim()) return null;
  if (
    /\b(toan|hinh hoc|dai so|giai tich|xac suat|tin hoc|lap trinh|thuat toan|nhi phan|so nguyen to|tam giac|phuong trinh|logarit|tich phan)\b/.test(
      raw
    )
  ) {
    return "toan_tin";
  }
  if (
    /\b(vat ly|vat li|hoa hoc|hoa|nguyen to|phan tu|axit|bazo|dien tro|quang hoc|nhiet dong|luc hap dan|van toc|gia toc|phan ung|kim loai|phi kim|newton|ohm|joule)\b/.test(
      raw
    )
  ) {
    return "ly_hoa";
  }
  if (
    /\b(van hoc|ngu van|lich su|tac pham|nha tho|nha van|trieu dai|vua|chien thang|khoi nghia|cach mang|the ky|tieu thuyet|truyen kieu|ho chi minh|dien bien phu)\b/.test(
      raw
    )
  ) {
    return "van_su";
  }
  if (
    /\b(sinh hoc|dia ly|dia li|te bao|gen|adn|dna|dong vat|thuc vat|he sinh thai|chau luc|song|nui|khi hau|tinh thanh|thu do|quoc gia|vinh|dao)\b/.test(
      raw
    )
  ) {
    return "sinh_dia";
  }
  if (
    /\b(tieng anh|english|nghe thuat|am nhac|hoi hoa|dien anh|nhac si|hoa si|ca khuc|dan ca|san khau|kien truc|translate|meaning|synonym)\b/.test(
      raw
    )
  ) {
    return "anh_nghe_thuat";
  }
  return null;
}

/**
 * Classifies an Olympia question's subject & text into one of 6 concrete domains.
 * Prioritizes explicit `subject` metadata before falling back to question text keywords.
 */
export function classifyQuestionDomain(
  subject?: string | null,
  questionText?: string | null
): BotSubjectDomain {
  const fromSubject = matchDomainFromText(stripAccentsLower(subject ?? ""));
  if (fromSubject) return fromSubject;
  const fromText = matchDomainFromText(stripAccentsLower(questionText ?? ""));
  return fromText ?? "hieu_biet_chung";
}

export interface StagePressureContext {
  round: OlympiaState["currentRound"];
  isHopeStar?: boolean;
  isCauHoiPhu?: boolean;
  isStealAttempt?: boolean;
  seatScore: number;
  leaderScore: number;
  remainingRatio?: number; // 0..1 remaining time ratio
}

export interface MentalEvaluation {
  mental: BotMentalState;
  /** Additive adjustment to accuracy probability (-0.18 .. +0.06) */
  accuracyDelta: number;
  /** Multiplier to reaction/typing delay (<1 = faster, >1 = slower) */
  delayMultiplier: number;
}

/**
 * Computes real-time stage psychology: momentum from streaks, nerves under NSHV/CHP,
 * trailing urgency in Về Đích, and composure damping.
 */
export function evaluateBotMentalState(
  profile: OlympiaBotProfile,
  prev: BotMentalState,
  ctx: StagePressureContext
): MentalEvaluation {
  const scoreGap = Math.max(0, ctx.leaderScore - ctx.seatScore);
  const composureNorm = clamp(profile.composure / 100, 0, 1);

  let pressure = 0.15;
  if (ctx.round === "veDich") pressure += 0.22;
  if (ctx.round === "tangToc") pressure += 0.12;
  if (ctx.isHopeStar) pressure += 0.35;
  if (ctx.isCauHoiPhu) pressure += 0.42;
  if (ctx.isStealAttempt) pressure += 0.18;
  if (scoreGap >= 30 && ctx.round === "veDich") pressure += 0.18;
  if (prev.streak <= -2) pressure += 0.22;
  if (prev.streak >= 2) pressure -= 0.12;
  pressure = clamp(pressure, 0.05, 1);

  // Composure absorbs stage pressure
  const effectiveNerves = Math.max(0, pressure - composureNorm * 0.65);

  let mood: BotMood = "calm";
  if (
    (ctx.round === "veDich" || ctx.isCauHoiPhu) &&
    scoreGap >= 30 &&
    profile.boldness >= 50 &&
    effectiveNerves < 0.38
  ) {
    mood = "clutch";
  } else if (effectiveNerves >= 0.28 || prev.streak <= -2) {
    mood = "nervous";
  } else if (prev.streak >= 2) {
    mood = "hyped";
  } else {
    mood = "calm";
  }

  let accuracyDelta = 0;
  let delayMultiplier = 1.0;

  if (mood === "hyped") {
    accuracyDelta = +0.04;
    delayMultiplier = 0.88;
  } else if (mood === "nervous") {
    // Low composure feels heavy accuracy & speed penalty; high composure barely flinches
    const penalty = (0.06 + effectiveNerves * 0.14) * (1 - composureNorm * 0.55);
    accuracyDelta = -clamp(penalty, 0.03, 0.16);
    delayMultiplier = 1.08 + effectiveNerves * 0.25;
  } else if (mood === "clutch") {
    accuracyDelta = +0.03 * composureNorm;
    delayMultiplier = 0.9;
  }

  return {
    mental: {
      ...prev,
      pressureLevel: pressure,
      mood,
    },
    accuracyDelta,
    delayMultiplier,
  };
}

export function updateMentalAfterResult(
  prev: BotMentalState,
  wasCorrect: boolean
): BotMentalState {
  if (wasCorrect) {
    const nextStreak = prev.streak > 0 ? prev.streak + 1 : 1;
    return {
      ...prev,
      streak: nextStreak,
      recentMissCount: Math.max(0, prev.recentMissCount - 1),
      mood: nextStreak >= 2 ? "hyped" : "calm",
    };
  }
  const nextStreak = prev.streak < 0 ? prev.streak - 1 : -1;
  return {
    ...prev,
    streak: nextStreak,
    recentMissCount: prev.recentMissCount + 1,
    mood: nextStreak <= -2 ? "nervous" : prev.mood,
  };
}

export interface AccuracyInput {
  profile: OlympiaBotProfile;
  mentalEval: MentalEvaluation;
  domain: BotSubjectDomain;
  /** Optional question difficulty modifier (-0.2 .. +0.15) */
  difficultyDelta?: number;
}

/**
 * Computes final probability (0.05..0.97) that the Bot knows the correct answer.
 * Applies Strong ("Tủ" +18%) and Weak ("Lệch tủ" -22%) domain modifiers + stage psychology.
 */
export function computeCorrectProbability({
  profile,
  mentalEval,
  domain,
  difficultyDelta = 0,
}: AccuracyInput): number {
  let p = clamp(profile.knowledge / 100, 0.05, 0.98);

  if (profile.strongDomains.includes(domain)) {
    p += 0.18;
  } else if (profile.weakDomain === domain) {
    p -= 0.22;
  }

  p += difficultyDelta;
  p += mentalEval.accuracyDelta;

  return clamp(p, 0.05, 0.97);
}

/**
 * Collects a pool of real answers from the current OlympiaState to serve as
 * realistic domain-appropriate distractors (0ms, zero API cost).
 */
export function collectAnswerPool(state: OlympiaState): Array<{ text: string; domain: BotSubjectDomain }> {
  const pool: Array<{ text: string; domain: BotSubjectDomain }> = [];
  const seen = new Set<string>();
  const add = (text?: string | null, subject?: string | null, qText?: string | null) => {
    const t = String(text ?? "").trim();
    if (!t) return;
    const norm = normalizeAnswer(t);
    if (!norm || seen.has(norm)) return;
    seen.add(norm);
    pool.push({ text: t, domain: classifyQuestionDomain(subject, qText) });
  };

  if (state.vcnv?.rows) {
    for (const r of state.vcnv.rows) {
      add(r.answer, undefined, r.hint);
    }
  }
  if (state.khoiDong?.current) {
    add(state.khoiDong.current.a, state.khoiDong.current.subject, state.khoiDong.current.q);
  }
  if (state.tangToc?.questions && state.tangToc.qIdx >= 0) {
    const ttCur = state.tangToc.questions[state.tangToc.qIdx];
    if (ttCur) add(ttCur.answer, undefined, ttCur.q);
  }
  if (state.veDich?.current) {
    add(state.veDich.current.q.a, state.veDich.current.q.subject, state.veDich.current.q.q);
  }
  return pool;
}

const FALLBACK_DOMAIN_DISTRACTORS: Record<BotSubjectDomain, string[]> = {
  toan_tin: ["Pythagore", "Euler", "Nhị phân", "Thuật toán", "Hình thoi", "Số nguyên tố", "Logarit", "Vectơ"],
  ly_hoa: ["Oxy", "Hydro", "Cacbon", "Newton", "Quang hợp", "Điện trở", "Áp suất", "Nhiệt năng", "Sắt", "Đồng"],
  sinh_dia: ["Hồng cầu", "Tế bào", "Đà Nẵng", "Sông Hồng", "Trường Sơn", "Châu Á", "Thái Bình Dương", "Phổi", "Gan"],
  van_su: ["Nguyễn Du", "Trần Hưng Đạo", "Lý Thái Tổ", "Truyện Kiều", "Điện Biên Phủ", "Nhà Trần", "Nhà Lý", "Nguyễn Trãi"],
  anh_nghe_thuat: ["Mozart", "Beethoven", "Picasso", "Quan họ", "Đàn bầu", "Cải lương", "Chèo", "Piano"],
  hieu_biet_chung: ["Bóng đá", "Olympic", "Hà Nội", "Việt Nam", "Mặt Trời", "Trái Đất", "Cà phê", "Lúa nước"],
};

const VCNV_FALLBACK_WORDS = [
  "SÔNG", "NÚI", "BIỂN", "TRỜI", "ĐẤT", "HOA", "CÂY", "LỬA", "GIÓ", "MƯA",
  "VÀNG", "BẠC", "ĐỒNG", "SẮT", "THAN", "NƯỚC", "ÁNH SÁNG", "MẶT TRỜI",
  "TRÁI ĐẤT", "VIỆT NAM", "HÀ NỘI", "SÀI GÒN", "HOÀ BÌNH", "ĐỘC LẬP",
  "TỰ DO", "HẠNH PHÚC", "TRI THỨC", "KHOA HỌC", "LỊCH SỬ", "VĂN HOÁ",
  "CÔNG NGHỆ", "SÁNG TẠO", "NĂNG LƯỢNG", "THIÊN NHIÊN", "ĐẠI DƯƠNG",
  "KHÍ QUYỂN", "MÔI TRƯỜNG", "DI SẢN", "TRUYỀN THỐNG", "KHÁT VỌNG",
];

/**
 * Generates a realistic wrong answer (0ms, zero gibberish) tailored to the round:
 * - VCNV: matches exact (or ±1) letter count when possible.
 * - Tăng Tốc: numeric offset, sequence swap (A-C-B-D), or domain distractor.
 * - Oral: domain distractor or realistic "Em xin bỏ qua câu này ạ!".
 */
export function generatePlausibleWrongAnswer(opts: {
  correctAnswer: string;
  domain: BotSubjectDomain;
  mode: "vcnv" | "tangToc" | "oral";
  pool?: Array<{ text: string; domain: BotSubjectDomain }>;
  rng?: () => number;
}): string {
  const rng = opts.rng ?? Math.random;
  const correct = String(opts.correctAnswer ?? "").trim();
  const correctNorm = normalizeAnswer(correct);

  // 1. Numeric / Year answers (e.g. "1975", "42", "3.14", "180 độ")
  const numMatch = /^(-?\d+(?:[.,]\d+)?)(.*)$/.exec(correct);
  if (numMatch && opts.mode !== "vcnv") {
    const rawNum = numMatch[1].replace(",", ".");
    const unit = numMatch[2] || "";
    const val = Number(rawNum);
    if (Number.isFinite(val)) {
      const isYear = Number.isInteger(val) && val >= 1000 && val <= 2100;
      const deltas = isYear ? [-1, 1, -2, 2, -5, 5, -10] : [-1, 1, -2, 2, -3, 3, 5, -5];
      const delta = deltas[Math.floor(rng() * deltas.length)];
      const wrongVal = Number.isInteger(val)
        ? String(val + delta)
        : (val + delta * 0.5).toFixed(rawNum.split(".")[1]?.length ?? 1);
      const candidate = `${wrongVal}${unit}`.trim();
      if (normalizeAnswer(candidate) !== correctNorm) {
        return candidate;
      }
    }
  }

  // 2. Sequence / Ordering answers in Tăng Tốc (e.g. "A-B-C-D", "BDAC", "1-3-2-4")
  if (opts.mode === "tangToc") {
    const cleanSeq = correct.replace(/[\s,-]+/g, "").toUpperCase();
    if (/^[A-F1-6]{3,6}$/.test(cleanSeq)) {
      const chars = cleanSeq.split("");
      const idx = Math.floor(rng() * (chars.length - 1));
      [chars[idx], chars[idx + 1]] = [chars[idx + 1], chars[idx]];
      const sep = correct.includes("-") ? "-" : correct.includes(" ") ? " " : "";
      const candidate = chars.join(sep);
      if (normalizeAnswer(candidate) !== correctNorm) {
        return candidate;
      }
    }
  }

  // 3. VCNV: prefer real Vietnamese words with exact (or ±1) clean letter count
  if (opts.mode === "vcnv") {
    const targetLen = cleanVcnvWord(correct).length;
    const allCandidates = [
      ...(opts.pool ?? []).map((p) => p.text),
      ...FALLBACK_DOMAIN_DISTRACTORS[opts.domain],
      ...VCNV_FALLBACK_WORDS,
    ].filter((w) => normalizeAnswer(w) !== correctNorm);

    const exactLen = allCandidates.filter((w) => cleanVcnvWord(w).length === targetLen);
    if (exactLen.length > 0) {
      return exactLen[Math.floor(rng() * exactLen.length)].toUpperCase();
    }
    const nearLen = allCandidates.filter(
      (w) => Math.abs(cleanVcnvWord(w).length - targetLen) <= 1
    );
    if (nearLen.length > 0) {
      return nearLen[Math.floor(rng() * nearLen.length)].toUpperCase();
    }
  }

  // 4. Same-domain distractor from pool or curated domain list
  const domainPool = [
    ...(opts.pool ?? []).filter((p) => p.domain === opts.domain).map((p) => p.text),
    ...FALLBACK_DOMAIN_DISTRACTORS[opts.domain],
  ].filter((w) => normalizeAnswer(w) !== correctNorm);

  if (domainPool.length > 0) {
    if (opts.mode === "oral" && rng() < 0.35) {
      return "Em xin bỏ qua câu này ạ!";
    }
    const picked = domainPool[Math.floor(rng() * domainPool.length)];
    return opts.mode === "vcnv" ? picked.toUpperCase() : picked;
  }

  return opts.mode === "oral" ? "Em xin bỏ qua câu này ạ!" : "Không rõ";
}

export interface TypedAnswerPlan {
  shouldSubmit: boolean;
  initialText: string;
  initialDelayMs: number;
  revisedText?: string;
  revisedDelayMs?: number;
  willBeCorrect: boolean;
}

/**
 * Plans a Bot's typed submission for VCNV (15s) or Tăng Tốc (20s/30s),
 * including realistic blanks (0.00s) and live answer revisions (previousAnswer).
 */
export function planBotTypedAnswer(opts: {
  profile: OlympiaBotProfile;
  mentalEval: MentalEvaluation;
  mode: "vcnv" | "tangToc";
  correctAnswer: string;
  domain: BotSubjectDomain;
  timerMs: number;
  difficultyDelta?: number;
  pool?: Array<{ text: string; domain: BotSubjectDomain }>;
  rng?: () => number;
}): TypedAnswerPlan {
  const rng = opts.rng ?? Math.random;
  const prob = computeCorrectProbability({
    profile: opts.profile,
    mentalEval: opts.mentalEval,
    domain: opts.domain,
    difficultyDelta: opts.difficultyDelta,
  });

  const knowsAnswer = rng() < prob;
  const speedNorm = clamp(opts.profile.speed / 100, 0, 1);
  const maxUsableMs = Math.max(2500, opts.timerMs - 1100);

  // Base delay: fast bots submit early (2.2s..6.5s), slower bots take 5.5s..13s+
  const minRatio = opts.mode === "vcnv" ? 0.18 : 0.14;
  const maxRatio = opts.mode === "vcnv" ? 0.78 : 0.82;
  const speedRatio = maxRatio - speedNorm * (maxRatio - minRatio);
  const jitter = (rng() - 0.5) * 0.24;
  const rawDelay =
    opts.timerMs * clamp(speedRatio + jitter, 0.12, 0.9) * opts.mentalEval.delayMultiplier;
  const initialDelayMs = Math.round(clamp(rawDelay, 1400, maxUsableMs));

  if (!knowsAnswer) {
    // Realistic human blank probability (higher on weak domain or low boldness/knowledge)
    const blankChance =
      opts.profile.weakDomain === opts.domain
        ? 0.42
        : 0.22 + (1 - opts.profile.boldness / 100) * 0.18;
    if (rng() < blankChance) {
      return {
        shouldSubmit: false,
        initialText: "",
        initialDelayMs,
        willBeCorrect: false,
      };
    }

    const wrongText = generatePlausibleWrongAnswer({
      correctAnswer: opts.correctAnswer,
      domain: opts.domain,
      mode: opts.mode,
      pool: opts.pool,
      rng,
    });

    // Under high nerves, small chance Bot submits correct first then second-guesses into wrong!
    if (
      opts.mentalEval.mental.mood === "nervous" &&
      opts.profile.knowledge >= 60 &&
      initialDelayMs + 2800 < maxUsableMs &&
      rng() < 0.14
    ) {
      return {
        shouldSubmit: true,
        initialText: opts.mode === "vcnv" ? opts.correctAnswer.toUpperCase() : opts.correctAnswer,
        initialDelayMs,
        revisedText: wrongText,
        revisedDelayMs: Math.min(maxUsableMs, initialDelayMs + Math.round(1800 + rng() * 2000)),
        willBeCorrect: false,
      };
    }

    return {
      shouldSubmit: true,
      initialText: wrongText,
      initialDelayMs,
      willBeCorrect: false,
    };
  }

  const finalCorrect =
    opts.mode === "vcnv" ? opts.correctAnswer.toUpperCase() : opts.correctAnswer;

  // Realistic live revision: submit a quick guess early, then refine to the right answer
  const canRevise =
    opts.profile.speed >= 50 &&
    opts.profile.knowledge >= 55 &&
    initialDelayMs + 2600 < maxUsableMs &&
    rng() < 0.18;

  if (canRevise) {
    const draftWrong = generatePlausibleWrongAnswer({
      correctAnswer: opts.correctAnswer,
      domain: opts.domain,
      mode: opts.mode,
      pool: opts.pool,
      rng,
    });
    return {
      shouldSubmit: true,
      initialText: draftWrong,
      initialDelayMs,
      revisedText: finalCorrect,
      revisedDelayMs: Math.min(maxUsableMs, initialDelayMs + Math.round(1600 + rng() * 2200)),
      willBeCorrect: true,
    };
  }

  return {
    shouldSubmit: true,
    initialText: finalCorrect,
    initialDelayMs,
    willBeCorrect: true,
  };
}

export interface BuzzDecision {
  shouldBuzz: boolean;
  delayMs: number;
  willBeCorrect: boolean;
  spokenAnswer: string;
}

/**
 * Plans a Bot's buzzer reaction for Khởi Động shared, Về Đích steal, or Câu Hỏi Phụ.
 */
export function planBotBuzzDecision(opts: {
  profile: OlympiaBotProfile;
  mentalEval: MentalEvaluation;
  correctAnswer: string;
  domain: BotSubjectDomain;
  difficultyDelta?: number;
  maxWindowMs: number;
  isSteal?: boolean;
  pool?: Array<{ text: string; domain: BotSubjectDomain }>;
  rng?: () => number;
}): BuzzDecision {
  const rng = opts.rng ?? Math.random;
  const prob = computeCorrectProbability({
    profile: opts.profile,
    mentalEval: opts.mentalEval,
    domain: opts.domain,
    difficultyDelta: opts.difficultyDelta,
  });

  const knows = rng() < prob;
  const boldnessNorm = clamp(opts.profile.boldness / 100, 0, 1);
  const speedNorm = clamp(opts.profile.speed / 100, 0, 1);

  // If Bot doesn't know, only buzz on a bold gamble (lower for steals since wrong steal loses half points)
  const gambleChance = opts.isSteal ? boldnessNorm * 0.14 : boldnessNorm * 0.24;
  const shouldBuzz = knows || rng() < gambleChance;

  // Reaction time: CKN (speed 92) ~ 180-520ms, Tập sự (speed 32) ~ 1100-2300ms
  const baseMs = 1950 - speedNorm * 1650;
  const jitterMs = (rng() - 0.3) * 550;
  const delayMs = Math.round(
    clamp((baseMs + jitterMs) * opts.mentalEval.delayMultiplier, 180, Math.max(450, opts.maxWindowMs - 300))
  );

  const spokenAnswer = knows
    ? opts.correctAnswer
    : generatePlausibleWrongAnswer({
        correctAnswer: opts.correctAnswer,
        domain: opts.domain,
        mode: "oral",
        pool: opts.pool,
        rng,
      });

  return {
    shouldBuzz,
    delayMs,
    willBeCorrect: knows,
    spokenAnswer,
  };
}

/**
 * Decides if a Bot should press the CNV Bell during VCNV based on opened rows,
 * revealed picture pieces, knowledge, and boldness.
 */
export function planBotCnvBell(opts: {
  profile: OlympiaBotProfile;
  mentalEval: MentalEvaluation;
  keyword: string;
  openedRowsCount: number;
  piecesRevealedCount: number;
  rng?: () => number;
}): { shouldRing: boolean; delayMs: number; willBeCorrect: boolean; spokenKeyword: string } {
  const rng = opts.rng ?? Math.random;
  const clues = opts.openedRowsCount + opts.piecesRevealedCount * 0.6;
  const knowledgeNorm = clamp(opts.profile.knowledge / 100, 0, 1);
  const boldnessNorm = clamp(opts.profile.boldness / 100, 0, 1);

  // Require at least 1 clue for bold high-tier bots, or 2+ clues for average bots
  if (clues < 1) {
    return { shouldRing: false, delayMs: 0, willBeCorrect: false, spokenKeyword: "" };
  }

  // Solve probability scales strongly with clues & knowledge
  const solveProb = clamp(
    (clues / 5.2) * (0.45 + knowledgeNorm * 0.6) + opts.mentalEval.accuracyDelta,
    0.04,
    0.94
  );

  // Willingness to ring early scales with boldness
  const ringThreshold = clues >= 3.5 ? 0.65 : clues >= 2 ? 0.35 + boldnessNorm * 0.35 : boldnessNorm * 0.22;
  const shouldRing = rng() < solveProb * ringThreshold;

  if (!shouldRing) {
    return { shouldRing: false, delayMs: 0, willBeCorrect: false, spokenKeyword: "" };
  }

  const willBeCorrect = rng() < clamp(solveProb + 0.15, 0.25, 0.96);
  const delayMs = Math.round(clamp((1800 + rng() * 3500) * opts.mentalEval.delayMultiplier, 1200, 7500));
  const spokenKeyword = willBeCorrect
    ? opts.keyword.toUpperCase()
    : generatePlausibleWrongAnswer({
        correctAnswer: opts.keyword,
        domain: "hieu_biet_chung",
        mode: "vcnv",
        rng,
      });

  return { shouldRing: true, delayMs, willBeCorrect, spokenKeyword };
}

/**
 * Chooses a valid Về Đích package strictly matching the active Olympia season ruleset
 * (O13-O14: 4q 40/60/80; O15-O19: 3q 40/60/80; O22 Q1: 2q 20/40; O20-O27: 3q 10/20/30).
 */
export function chooseBotVeDichPackage(opts: {
  profile: OlympiaBotProfile;
  mentalEval: MentalEvaluation;
  rulesetId: RulesetId;
  o22Quarter?: O22Quarter;
  seatScore: number;
  leaderScore: number;
  rng?: () => number;
}): number[] {
  const rng = opts.rng ?? Math.random;
  const rs = resolveEffectiveVeDichRules(opts.rulesetId, opts.o22Quarter ?? 1);
  const scoreGap = Math.max(0, opts.leaderScore - opts.seatScore);
  const aggression =
    (opts.profile.boldness / 100) * 0.55 +
    (opts.profile.knowledge / 100) * 0.3 +
    (scoreGap >= 30 ? 0.25 : 0) +
    (opts.mentalEval.mental.mood === "clutch" ? 0.15 : 0) -
    (opts.mentalEval.mental.mood === "nervous" ? 0.15 : 0);

  if (rs.selectionMode === "presetPackages" && rs.presetPackages) {
    const keys = Object.keys(rs.presetPackages).sort((a, b) => Number(a) - Number(b));
    if (aggression >= 0.72 && rs.presetPackages[keys[keys.length - 1]]) {
      return [...rs.presetPackages[keys[keys.length - 1]]];
    }
    if (aggression >= 0.42 && rs.presetPackages[keys[Math.min(1, keys.length - 1)]]) {
      return [...rs.presetPackages[keys[Math.min(1, keys.length - 1)]]];
    }
    return [...(rs.presetPackages[keys[0]] ?? [10, 10, 20])];
  }

  // Custom per-question points (O20-O27)
  const sortedOpts = [...rs.pointOptions].sort((a, b) => a - b);
  const low = sortedOpts[0] ?? 20;
  const mid = sortedOpts[Math.floor(sortedOpts.length / 2)] ?? low;
  const high = sortedOpts[sortedOpts.length - 1] ?? 30;
  const count = rs.questionsPerSeat;

  const picked: number[] = [];
  for (let i = 0; i < count; i++) {
    const roll = aggression + (rng() - 0.5) * 0.28;
    if (roll >= 0.68) picked.push(high);
    else if (roll >= 0.38) picked.push(mid);
    else picked.push(low);
  }
  return picked;
}

/**
 * Decides whether the Bot activates Ngôi Sao Hy Vọng on the current Về Đích question.
 */
export function shouldBotUseHopeStar(opts: {
  profile: OlympiaBotProfile;
  mentalEval: MentalEvaluation;
  qIdx: number;
  totalQuestions: number;
  questionPoints: number;
  domain: BotSubjectDomain;
  alreadyUsed: boolean;
  seatScore: number;
  leaderScore: number;
  rng?: () => number;
}): boolean {
  if (opts.alreadyUsed) return false;
  const rng = opts.rng ?? Math.random;
  const isLastQ = opts.qIdx >= opts.totalQuestions - 1;
  const scoreGap = Math.max(0, opts.leaderScore - opts.seatScore);
  const isStrong = opts.profile.strongDomains.includes(opts.domain);
  const isWeak = opts.profile.weakDomain === opts.domain;

  if (isWeak && !isLastQ) return false;

  let chance = 0.15 + (opts.profile.boldness / 100) * 0.35;
  if (isStrong) chance += 0.35;
  if (opts.questionPoints >= 30) chance += 0.18;
  if (scoreGap >= 30) chance += 0.22;
  if (isLastQ) chance += 0.25;
  if (opts.mentalEval.mental.mood === "nervous") chance -= 0.15;

  return rng() < clamp(chance, 0.05, 0.92);
}
